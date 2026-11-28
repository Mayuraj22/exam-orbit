// Supabase Edge Function: run candidates' code in Judge0.
//
//   { action: 'run',   token, question_id, language, code }
//       During the exam: runs the SAMPLE test cases and returns the output.
//   { action: 'grade', result_id, token?, force? }
//       After submit: runs ALL test cases of every coding answer and stores
//       the marks. Called by the candidate's browser right after the exam ends
//       (token) and by the admin's "Run tests" button (signed-in admin).
//
// Deploy with `supabase functions deploy run-code --no-verify-jwt`: candidates
// have no Supabase account, so this function checks access itself (session
// token or admin sign-in) through database functions only it may call.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   JUDGE0_URL            e.g. https://judge0-ce.p.rapidapi.com or your own server
//   JUDGE0_RAPIDAPI_KEY   when using Judge0 through RapidAPI
//   JUDGE0_AUTH_TOKEN     when your own Judge0 server has AUTHN_TOKEN set

import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

/** Judge0 CE language ids. */
const LANGUAGE_IDS: Record<string, number> = {
  javascript: 63, // Node.js 12
  python: 71, // Python 3.8
  java: 62, // OpenJDK 13 (class must be named Main)
  cpp: 54, // GCC 9.2
  c: 50, // GCC 9.2
};

const CPU_TIME_LIMIT_S = 2;
const MEMORY_LIMIT_KB = 128_000;
const MAX_CODE_LENGTH = 50_000;
const BATCH_SIZE = 20;
const POLL_INTERVAL_MS = 700;
const POLL_TIMEOUT_MS = 25_000;
/** Output kept per case (what the candidate sees after Run, or the admin in the review). */
const MAX_OUTPUT = 2_000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface TestCase {
  id?: string;
  input: string;
  expected_output: string;
}

interface CaseResult {
  id?: string;
  passed: boolean;
  /** Judge0 status, e.g. "Accepted", "Wrong Answer", "Time Limit Exceeded". */
  status: string;
  time: number | null;
  stdout: string;
  /** Compile or runtime error output, if any. */
  error: string;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ status: 'error', error: 'POST only' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SECRET_KEY');
  if (!url || !key) return json({ status: 'error', error: 'Missing Supabase service key' }, 500);
  if (!Deno.env.get('JUDGE0_URL')) return json({ status: 'not_configured' }, 503);

  const db = createClient(url, key, { auth: { persistSession: false } });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ status: 'error', error: 'Invalid JSON' }, 400);
  }

  try {
    if (body.action === 'run') return await run(db, body);
    if (body.action === 'grade') return await grade(db, req, body);
    return json({ status: 'error', error: 'Unknown action' }, 400);
  } catch (error) {
    console.error(error);
    return json({ status: 'error', error: 'Code runner failed. Try again.' }, 502);
  }
});

// -----------------------------------------------------------------------------
// Run: sample cases only, during the exam
// -----------------------------------------------------------------------------
async function run(db: SupabaseClient, body: Record<string, unknown>): Promise<Response> {
  const { token, question_id, language, code } = body;
  if (typeof token !== 'string' || typeof question_id !== 'string') {
    return json({ status: 'invalid_request' }, 400);
  }
  if (typeof language !== 'string' || typeof code !== 'string' || !code.trim()) {
    return json({ status: 'invalid_request' }, 400);
  }
  if (code.length > MAX_CODE_LENGTH) return json({ status: 'too_long' }, 400);

  const { data, error } = await db.rpc('code_run_context', {
    p_token: token,
    p_question_id: question_id,
  });
  if (error) throw error;
  const ctx = data as { status: string; languages?: string[]; cases?: TestCase[] };
  if (ctx.status !== 'ok') return json({ status: ctx.status });
  if (!ctx.languages?.includes(language) || !LANGUAGE_IDS[language]) {
    return json({ status: 'invalid_language' }, 400);
  }

  // No sample cases: run once with empty input so the candidate still sees output.
  const cases = ctx.cases?.length ? ctx.cases : [{ input: '', expected_output: '' }];
  const results = await judge(language, code, cases);
  const hasSamples = !!ctx.cases?.length;
  return json({
    status: 'ok',
    cases: results.map((r, i) => ({
      input: cases[i].input,
      expected_output: cases[i].expected_output,
      stdout: r.stdout,
      error: r.error,
      status: r.status,
      time: r.time,
      passed: hasSamples ? r.passed : null,
    })),
  });
}

// -----------------------------------------------------------------------------
// Grade: every case of every coding answer, after submit
// -----------------------------------------------------------------------------
async function grade(
  db: SupabaseClient,
  req: Request,
  body: Record<string, unknown>,
): Promise<Response> {
  const { result_id, token } = body;
  if (typeof result_id !== 'string' && typeof token !== 'string') {
    return json({ status: 'invalid_request' }, 400);
  }

  // A signed-in admin (their access token in the Authorization header).
  let adminId: string | null = null;
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (jwt && jwt.split('.').length === 3) {
    const { data } = await db.auth.getUser(jwt);
    adminId = data.user?.id ?? null;
  }
  const candidateToken = typeof token === 'string' ? token : null;
  // Admins may re-run everything; candidates only grade what isn't graded yet.
  const force = !!adminId && body.force === true;

  // The candidate's browser may not know the result id: use their latest result.
  let resultId = typeof result_id === 'string' ? result_id : null;
  if (!resultId && candidateToken) {
    resultId = await latestResultFor(db, candidateToken, body.exam_id);
    if (!resultId) return json({ status: 'not_found' }, 404);
  }

  const { data, error } = await db.rpc('code_grading_context', {
    p_result_id: resultId,
    p_token: candidateToken,
    p_admin_id: adminId,
    p_only_ungraded: !force,
  });
  if (error) throw error;
  const ctx = data as {
    status: string;
    questions?: { id: string; languages: string[]; cases: TestCase[]; answer: string | null }[];
  };
  if (ctx.status !== 'ok')
    return json({ status: ctx.status }, ctx.status === 'forbidden' ? 403 : 404);

  const grades: Record<string, unknown> = {};
  for (const q of ctx.questions ?? []) {
    const answer = parseAnswer(q.answer);
    const valid = answer && q.languages.includes(answer.language) && LANGUAGE_IDS[answer.language];
    const results: CaseResult[] = valid
      ? await judge(answer.language, answer.code, q.cases)
      : q.cases.map((c) => ({
          id: c.id,
          passed: false,
          status: 'Language not allowed',
          time: null,
          stdout: '',
          error: '',
        }));
    const passed = results.filter((r) => r.passed).length;
    grades[q.id] = {
      language: answer?.language ?? null,
      passed,
      total: results.length,
      all_passed: results.length > 0 && passed === results.length,
      cases: results.map((r, i) => ({ ...r, id: q.cases[i].id ?? String(i) })),
      graded_at: new Date().toISOString(),
    };
  }

  if (Object.keys(grades).length) {
    const { error: applyError } = await db.rpc('apply_code_grades', {
      p_result_id: resultId,
      p_grades: grades,
    });
    if (applyError) throw applyError;
  }

  // The candidate learns only that grading finished, never the hidden results.
  return json(adminId ? { status: 'ok', graded: Object.keys(grades).length } : { status: 'ok' });
}

/** The candidate's most recent result (optionally for one exam). */
async function latestResultFor(
  db: SupabaseClient,
  token: string,
  examId: unknown,
): Promise<string | null> {
  const { data: session } = await db
    .from('candidate_sessions')
    .select('candidate_id')
    .eq('token', token)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();
  if (!session) return null;
  let query = db
    .from('results')
    .select('id')
    .eq('candidate_id', session.candidate_id)
    .order('submitted_at', { ascending: false })
    .limit(1);
  if (typeof examId === 'string') query = query.eq('exam_id', examId);
  const { data } = await query.maybeSingle();
  return data?.id ?? null;
}

function parseAnswer(raw: string | null): { language: string; code: string } | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return typeof value?.language === 'string' && typeof value?.code === 'string' ? value : null;
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Judge0
// -----------------------------------------------------------------------------
async function judge(language: string, code: string, cases: TestCase[]): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (let i = 0; i < cases.length; i += BATCH_SIZE) {
    results.push(...(await judgeBatch(language, code, cases.slice(i, i + BATCH_SIZE))));
  }
  return results;
}

async function judgeBatch(
  language: string,
  code: string,
  cases: TestCase[],
): Promise<CaseResult[]> {
  const base = Deno.env.get('JUDGE0_URL')!.replace(/\/+$/, '');
  const submissions = cases.map((c) => ({
    language_id: LANGUAGE_IDS[language],
    source_code: toBase64(code),
    stdin: toBase64(c.input ?? ''),
    cpu_time_limit: CPU_TIME_LIMIT_S,
    memory_limit: MEMORY_LIMIT_KB,
  }));

  const created = await judge0(`${base}/submissions/batch?base64_encoded=true`, {
    method: 'POST',
    body: JSON.stringify({ submissions }),
  });
  const tokens = (created as { token?: string }[]).map((s) => s.token);
  if (tokens.some((t) => !t))
    throw new Error(`Judge0 rejected a submission: ${JSON.stringify(created)}`);

  const fields = 'token,status,stdout,stderr,compile_output,message,time';
  const started = Date.now();
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    const polled = (await judge0(
      `${base}/submissions/batch?tokens=${tokens.join(',')}&base64_encoded=true&fields=${fields}`,
      { method: 'GET' },
    )) as { submissions: Judge0Submission[] };
    const done = polled.submissions.every((s) => s.status.id > 2); // 1 queued, 2 processing
    if (done || Date.now() - started > POLL_TIMEOUT_MS) {
      return polled.submissions.map((s, i) => toCaseResult(s, cases[i], done));
    }
  }
}

interface Judge0Submission {
  status: { id: number; description: string };
  stdout: string | null;
  stderr: string | null;
  compile_output: string | null;
  message: string | null;
  time: string | null;
}

function toCaseResult(s: Judge0Submission, c: TestCase, finished: boolean): CaseResult {
  if (!finished && s.status.id <= 2) {
    return {
      id: c.id,
      passed: false,
      status: 'Timed out waiting for the runner',
      time: null,
      stdout: '',
      error: '',
    };
  }
  const stdout = fromBase64(s.stdout);
  const error = [fromBase64(s.compile_output), fromBase64(s.stderr), fromBase64(s.message)]
    .filter(Boolean)
    .join('\n');
  // 3 = ran without errors; the output is compared here, not by Judge0.
  const passed = s.status.id === 3 && sameOutput(stdout, c.expected_output ?? '');
  const status = s.status.id === 3 && !passed ? 'Wrong Answer' : s.status.description;
  return {
    id: c.id,
    passed,
    status,
    time: s.time ? Number(s.time) : null,
    stdout: stdout.slice(0, MAX_OUTPUT),
    error: error.slice(0, MAX_OUTPUT),
  };
}

/** Same output, ignoring Windows line endings, trailing spaces and trailing blank lines. */
function sameOutput(actual: string, expected: string): boolean {
  const clean = (text: string) =>
    text
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/\s+$/, ''))
      .join('\n')
      .replace(/\n+$/, '');
  return clean(actual) === clean(expected);
}

async function judge0(url: string, init: RequestInit): Promise<unknown> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const rapidKey = Deno.env.get('JUDGE0_RAPIDAPI_KEY');
  const authToken = Deno.env.get('JUDGE0_AUTH_TOKEN');
  if (rapidKey) {
    headers['X-RapidAPI-Key'] = rapidKey;
    headers['X-RapidAPI-Host'] = new URL(url).host;
  }
  if (authToken) headers['X-Auth-Token'] = authToken;

  const response = await fetch(url, { ...init, headers });
  if (!response.ok) {
    throw new Error(`Judge0 ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  return response.json();
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(value: string | null): string {
  if (!value) return '';
  const binary = atob(value.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0)));
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}
