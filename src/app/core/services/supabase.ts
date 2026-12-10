import { Injectable } from '@angular/core';
import { createClient, PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { from, map, Observable, switchMap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { DEFAULT_EXAM_SETTINGS, Exam, NewExam } from '../../shared/models/exam.model';
import { Question } from '../../shared/models/question.model';
import { Candidate, NewCandidate } from '../../shared/models/candidate.model';
import { DEFAULT_RESULT_FIELDS, Result, ReviewStatus } from '../../shared/models/result.model';
import { ProctoringEvent } from '../../shared/models/proctoring-event.model';
import {
  ActivityEntity,
  ActivityEntry,
  AdminSettings,
  BankQuestion,
  EMPTY_ADMIN_SETTINGS,
} from '../../shared/models/workspace.model';
import {
  AI_ERROR_MESSAGES,
  AiGradeSuggestion,
  GenerateQuestionsRequest,
  QuestionDraft,
} from '../../shared/models/ai.model';

type ExamInput = Omit<Exam, 'id' | 'created_at'>;
type QuestionInput = Omit<Question, 'id'>;
type ResultInput = Omit<Result, 'id' | 'submitted_at'>;

/**
 * Rows read before the Phase 6 migration lack the new columns; fill in the
 * database defaults so the rest of the app can rely on them.
 */
const normalizeExam = (row: Exam): Exam => ({ ...DEFAULT_EXAM_SETTINGS, ...row });
const normalizeResult = (row: Result): Result => ({ ...DEFAULT_RESULT_FIELDS, ...row });

/** Candidate columns the admin app reads. Never the passcode hash. */
const CANDIDATE_COLUMNS =
  'id, name, username, email, assignments:exam_assignments(exam_id, has_attempted, assigned_at)';

/** Shape of every Supabase query response we await. */
interface QueryResponse<T> {
  data: T | null;
  error: PostgrestError | null;
}

@Injectable({ providedIn: 'root' })
export class SupabaseService {
  private readonly supabase: SupabaseClient = createClient(
    environment.supabaseUrl,
    environment.supabaseKey,
  );

  get client(): SupabaseClient {
    return this.supabase;
  }

  /**
   * Turns a Supabase query into an Observable that emits the data,
   * or errors with the PostgrestError. Every method below goes through this.
   */
  private run<T>(query: PromiseLike<QueryResponse<unknown>>): Observable<T> {
    return from(this.unwrap<T>(query));
  }

  /** Promise version of run(), for multi-step operations written with async/await. */
  private async unwrap<T>(query: PromiseLike<QueryResponse<unknown>>): Promise<T> {
    const { data, error } = await query;
    if (error) throw error;
    return data as T;
  }

  // Exams
  getExams(): Observable<Exam[]> {
    return this.run<Exam[]>(
      this.supabase.from('exams').select('*').order('created_at', { ascending: false }),
    ).pipe(map((rows) => rows.map(normalizeExam)));
  }

  getExamById(id: string): Observable<Exam> {
    return this.run<Exam>(this.supabase.from('exams').select('*').eq('id', id).single()).pipe(
      map(normalizeExam),
    );
  }

  /**
   * Accepts just the basics. Settings not given come from the admin's defaults
   * (Settings page), then from the database defaults.
   */
  createExam(exam: NewExam): Observable<Exam> {
    return from(this.getAdminSettings().catch(() => EMPTY_ADMIN_SETTINGS)).pipe(
      switchMap(({ exam_defaults }) =>
        this.run<Exam>(
          this.supabase
            .from('exams')
            .insert({ ...exam_defaults, ...exam })
            .select()
            .single(),
        ),
      ),
      map(normalizeExam),
    );
  }

  updateExam(id: string, changes: Partial<ExamInput>): Observable<Exam> {
    return this.run<Exam>(
      this.supabase.from('exams').update(changes).eq('id', id).select().single(),
    ).pipe(map(normalizeExam));
  }

  deleteExam(id: string): Observable<void> {
    return this.run(this.supabase.from('exams').delete().eq('id', id));
  }

  publishExam(id: string): Observable<Exam> {
    return this.updateExam(id, { is_published: true });
  }

  unpublishExam(id: string): Observable<Exam> {
    return this.updateExam(id, { is_published: false });
  }

  /**
   * Copies an exam and all its questions into a new draft titled "<title> (copy)".
   * Option ids are kept, so MCQ correct answers stay valid in the copy.
   */
  duplicateExam(id: string): Observable<Exam> {
    return from(
      (async () => {
        const source = await this.unwrap<Exam>(
          this.supabase.from('exams').select('*').eq('id', id).single(),
        );
        const questions = await this.unwrap<Question[]>(
          this.supabase.from('questions').select('*').eq('exam_id', id).order('order_index'),
        );

        // Copy everything except identity fields; the copy starts as a draft.
        const { id: sourceId, created_at, ...fields } = source;
        void sourceId;
        void created_at;
        const copy = normalizeExam(
          await this.unwrap<Exam>(
            this.supabase
              .from('exams')
              .insert({ ...fields, title: `${source.title} (copy)`, is_published: false })
              .select()
              .single(),
          ),
        );

        if (questions.length) {
          const rows = questions.map((q) => {
            const { id, ...rest } = q;
            void id; // dropped so the database assigns a new id
            return { ...rest, exam_id: copy.id };
          });
          await this.unwrap(this.supabase.from('questions').insert(rows));
        }
        return copy;
      })(),
    );
  }

  // Questions
  getQuestionsByExamId(examId: string): Observable<Question[]> {
    return this.run(
      this.supabase
        .from('questions')
        .select('*')
        .eq('exam_id', examId)
        .order('order_index', { ascending: true }),
    );
  }

  createQuestion(question: QuestionInput): Observable<Question> {
    return this.run(this.supabase.from('questions').insert(question).select().single());
  }

  updateQuestion(id: string, changes: Partial<QuestionInput>): Observable<Question> {
    return this.run(this.supabase.from('questions').update(changes).eq('id', id).select().single());
  }

  deleteQuestion(id: string): Observable<void> {
    return this.run(this.supabase.from('questions').delete().eq('id', id));
  }

  /** Saves a new question order: order_index = position in the given list. */
  reorderQuestions(orderedIds: string[]): Observable<void> {
    return from(
      Promise.all(
        orderedIds.map((id, index) =>
          this.unwrap(this.supabase.from('questions').update({ order_index: index }).eq('id', id)),
        ),
      ).then(() => undefined),
    );
  }

  // Candidates (people) and their exam assignments

  /** Every candidate with their assigned exams. */
  getAllCandidates(): Observable<Candidate[]> {
    return this.run(this.supabase.from('candidates').select(CANDIDATE_COLUMNS).order('name'));
  }

  private async fetchCandidates(ids: string[]): Promise<Candidate[]> {
    if (!ids.length) return [];
    return this.unwrap<Candidate[]>(
      this.supabase.from('candidates').select(CANDIDATE_COLUMNS).in('id', ids),
    );
  }

  /** Bulk insert (one request: all succeed or none), then assign them to exams. */
  createCandidates(people: NewCandidate[], examIds: string[] = []): Observable<Candidate[]> {
    return from(
      (async () => {
        // Usernames are unique app-wide; other workspaces' candidates aren't visible.
        const { data: taken } = await this.supabase.rpc('usernames_taken', {
          p_usernames: people.map((p) => p.username),
        });
        if (Array.isArray(taken) && taken.length) {
          throw new Error(`Username already taken: ${taken.join(', ')}. Choose another.`);
        }
        const created = await this.unwrap<{ id: string }[]>(
          this.supabase.from('candidates').insert(people).select('id'),
        );
        const ids = created.map((c) => c.id);
        await this.insertAssignments(ids, examIds);
        return this.fetchCandidates(ids);
      })(),
    );
  }

  /** Assigns every candidate to every exam; existing assignments are left as they are. */
  assignCandidates(candidateIds: string[], examIds: string[]): Observable<Candidate[]> {
    return from(
      (async () => {
        await this.insertAssignments(candidateIds, examIds);
        return this.fetchCandidates(candidateIds);
      })(),
    );
  }

  private async insertAssignments(candidateIds: string[], examIds: string[]): Promise<void> {
    const rows = candidateIds.flatMap((candidate_id) =>
      examIds.map((exam_id) => ({ candidate_id, exam_id })),
    );
    if (!rows.length) return;
    await this.unwrap(
      this.supabase
        .from('exam_assignments')
        .upsert(rows, { onConflict: 'candidate_id,exam_id', ignoreDuplicates: true }),
    );
  }

  /** Removes the exam from these candidates (their past results are kept). */
  unassignCandidates(candidateIds: string[], examId: string): Observable<Candidate[]> {
    return from(
      (async () => {
        await this.unwrap(
          this.supabase
            .from('exam_assignments')
            .delete()
            .eq('exam_id', examId)
            .in('candidate_id', candidateIds),
        );
        return this.fetchCandidates(candidateIds);
      })(),
    );
  }

  /** Lets the candidate take this exam again. */
  resetAttempt(candidateId: string, examId: string): Observable<Candidate> {
    return from(
      (async () => {
        await this.unwrap(
          this.supabase
            .from('exam_assignments')
            .update({ has_attempted: false })
            .eq('candidate_id', candidateId)
            .eq('exam_id', examId),
        );
        const [candidate] = await this.fetchCandidates([candidateId]);
        return candidate;
      })(),
    );
  }

  /** New passcodes (hashed by the database). */
  resetPasscodes(items: { id: string; passcode: string }[]): Observable<Candidate[]> {
    return from(
      (async () => {
        for (const { id, passcode } of items) {
          await this.unwrap(this.supabase.from('candidates').update({ passcode }).eq('id', id));
        }
        return this.fetchCandidates(items.map((i) => i.id));
      })(),
    );
  }

  updateCandidate(
    id: string,
    changes: Partial<Pick<NewCandidate, 'name' | 'email'>>,
  ): Observable<Candidate> {
    return from(
      (async () => {
        await this.unwrap(this.supabase.from('candidates').update(changes).eq('id', id));
        const [candidate] = await this.fetchCandidates([id]);
        return candidate;
      })(),
    );
  }

  deleteCandidates(ids: string[]): Observable<void> {
    return this.run(this.supabase.from('candidates').delete().in('id', ids));
  }

  // Results
  submitResult(result: ResultInput): Observable<Result> {
    return this.run(this.supabase.from('results').insert(result).select().single());
  }

  getResultsByExamId(examId: string): Observable<Result[]> {
    return this.run<Result[]>(this.supabase.from('results').select('*').eq('exam_id', examId)).pipe(
      map((rows) => rows.map(normalizeResult)),
    );
  }

  getResultById(id: string): Observable<Result> {
    return this.run<Result>(this.supabase.from('results').select('*').eq('id', id).single()).pipe(
      map(normalizeResult),
    );
  }

  /** The admin's proctoring decision. Reviewer and time are recorded by the database. */
  updateResultReview(
    id: string,
    review_status: ReviewStatus | null,
    review_note: string | null,
  ): Observable<Result> {
    return this.run<Result>(
      this.supabase
        .from('results')
        .update({ review_status, review_note })
        .eq('id', id)
        .select()
        .single(),
    ).pipe(map(normalizeResult));
  }

  /**
   * Runs every test case of the result's coding answers again (run-code Edge
   * Function → Judge0) and stores the marks. Returns how many answers were graded.
   */
  async runCodeTests(resultId: string): Promise<number> {
    const { data, error } = await this.supabase.functions.invoke('run-code', {
      body: { action: 'grade', result_id: resultId, force: true },
    });
    if (error) {
      const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
      throw new Error(
        body?.status === 'not_configured'
          ? 'The code runner is not set up. Add the Judge0 secrets to the run-code function.'
          : "Couldn't run the tests. Try again.",
      );
    }
    return (data as { graded?: number }).graded ?? 0;
  }

  /** Drafts questions with Gemini (ai-assist Edge Function). Nothing is saved. */
  async generateQuestions(request: GenerateQuestionsRequest): Promise<QuestionDraft[]> {
    const data = await this.invokeAi<{ questions: QuestionDraft[] }>({
      action: 'generate_questions',
      exam_id: request.examId,
      topic: request.topic,
      count: request.count,
      difficulty: request.difficulty,
      types: request.types,
    });
    return data.questions;
  }

  /** AI suggestions for typed answers that still need marking (stored on the result). */
  async suggestGrades(resultId: string): Promise<Record<string, AiGradeSuggestion>> {
    const data = await this.invokeAi<{ suggestions: Record<string, AiGradeSuggestion> }>({
      action: 'suggest_grades',
      result_id: resultId,
    });
    return data.suggestions;
  }

  /** Calls ai-assist and turns its statuses into readable errors. */
  private async invokeAi<T>(body: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.supabase.functions.invoke('ai-assist', { body });
    const payload = error
      ? await (error as { context?: Response }).context?.json?.().catch(() => null)
      : data;
    if (payload?.status === 'ok') return payload as T;
    throw new Error(
      AI_ERROR_MESSAGES[payload?.status as string] ??
        payload?.error ??
        "The AI request didn't work. Try again.",
    );
  }

  /** Every proctoring event of one attempt, oldest first. */
  async getProctoringEvents(result: Result): Promise<ProctoringEvent[]> {
    return this.unwrap<ProctoringEvent[]>(
      this.supabase
        .from('proctoring_events')
        .select('*')
        .eq('candidate_id', result.candidate_id)
        .eq('exam_id', result.exam_id)
        .eq('attempt_number', result.attempt_number)
        .order('occurred_at', { ascending: true }),
    );
  }

  /** Short-lived (1 hour) links to view private snapshots. Path to URL. */
  async signSnapshotUrls(paths: string[]): Promise<Record<string, string>> {
    if (!paths.length) return {};
    const { data, error } = await this.supabase.storage
      .from('proctoring-snapshots')
      .createSignedUrls(paths, 3600);
    if (error) throw error;
    const urls: Record<string, string> = {};
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) urls[item.path] = item.signedUrl;
    }
    return urls;
  }

  /** Every result across all exams, newest first (sidebar Results page). */
  getAllResults(): Observable<Result[]> {
    return this.run<Result[]>(
      this.supabase.from('results').select('*').order('submitted_at', { ascending: false }),
    ).pipe(map((rows) => rows.map(normalizeResult)));
  }

  /** The candidate's latest attempt, or null when they have not submitted yet. */
  getResultByCandidateId(candidateId: string): Observable<Result | null> {
    return this.run<Result | null>(
      this.supabase
        .from('results')
        .select('*')
        .eq('candidate_id', candidateId)
        .order('submitted_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ).pipe(map((row) => (row ? normalizeResult(row) : null)));
  }

  updateResultGrading(
    resultId: string,
    gradedAnswers: Record<string, boolean>,
    newScore: number,
    isFullyGraded: boolean,
  ): Observable<Result> {
    return this.run<Result>(
      this.supabase
        .from('results')
        .update({ graded_answers: gradedAnswers, score: newScore, is_fully_graded: isFullyGraded })
        .eq('id', resultId)
        .select()
        .single(),
    ).pipe(map(normalizeResult));
  }

  // Question bank -------------------------------------------------------------
  /** Every question in the admin's exams, newest exams first. */
  async getBankQuestions(): Promise<BankQuestion[]> {
    return this.unwrap<BankQuestion[]>(
      this.supabase
        .from('questions')
        .select('*, exam:exams(id, title, created_at)')
        .order('exam_id')
        .order('order_index'),
    );
  }

  async setQuestionTags(id: string, tags: string[]): Promise<void> {
    await this.unwrap(this.supabase.from('questions').update({ tags }).eq('id', id));
  }

  /** Copies questions to the end of another exam. Option ids are kept, so MCQ answers stay valid. */
  async copyQuestionsToExam(questions: Question[], examId: string): Promise<number> {
    const last = await this.unwrap<{ order_index: number }[]>(
      this.supabase
        .from('questions')
        .select('order_index')
        .eq('exam_id', examId)
        .order('order_index', { ascending: false })
        .limit(1),
    );
    const start = (last[0]?.order_index ?? -1) + 1;
    const rows = questions.map((q, i) => {
      const { id, exam, ...fields } = q as BankQuestion;
      void id;
      void exam;
      return { ...fields, exam_id: examId, order_index: start + i };
    });
    await this.unwrap(this.supabase.from('questions').insert(rows));
    return rows.length;
  }

  // Activity log --------------------------------------------------------------
  /** Newest first; pass the last entry's created_at as `before` to load older ones. */
  async getActivity(
    options: { before?: string; type?: ActivityEntity | null; limit?: number } = {},
  ): Promise<ActivityEntry[]> {
    let query = this.supabase
      .from('activity_log')
      .select('id, actor_id, entity_type, entity_id, action, summary, created_at')
      .order('created_at', { ascending: false })
      .limit(options.limit ?? 50);
    if (options.before) query = query.lt('created_at', options.before);
    if (options.type) query = query.eq('entity_type', options.type);
    return this.unwrap<ActivityEntry[]>(query);
  }

  // Settings ------------------------------------------------------------------
  async getAdminSettings(): Promise<AdminSettings> {
    const row = await this.unwrap<AdminSettings | null>(
      this.supabase.from('admin_settings').select('workspace_name, exam_defaults').maybeSingle(),
    );
    return row ?? EMPTY_ADMIN_SETTINGS;
  }

  async saveAdminSettings(settings: AdminSettings): Promise<AdminSettings> {
    return this.unwrap<AdminSettings>(
      this.supabase
        .from('admin_settings')
        .upsert({ ...settings, updated_at: new Date().toISOString() })
        .select('workspace_name, exam_defaults')
        .single(),
    );
  }

  /** AI requests used today by the signed-in admin. */
  async getAiUsageToday(): Promise<number> {
    const today = new Date().toISOString().slice(0, 10);
    const row = await this.unwrap<{ requests: number } | null>(
      this.supabase.from('ai_usage').select('requests').eq('day', today).maybeSingle(),
    );
    return row?.requests ?? 0;
  }

  /** Number of questions in each of the admin's exams (exam id → count). */
  async getQuestionCounts(): Promise<Record<string, number>> {
    const rows = await this.unwrap<{ exam_id: string }[]>(
      this.supabase.from('questions').select('exam_id'),
    );
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.exam_id] = (counts[r.exam_id] ?? 0) + 1;
    return counts;
  }
}
