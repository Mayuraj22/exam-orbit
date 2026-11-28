-- =============================================================================
-- Coding questions: candidates write code, hidden test cases grade it
--
--  * New question type 'code' with allowed languages, starter code and
--    test cases. Test cases live on the question row, which only the exam's
--    owner can read; candidates receive only the sample cases.
--  * Code runs in Judge0, called by the `run-code` Edge Function. The functions
--    below are what it uses; none of them is callable from the app.
--  * A coding answer is marked correct when every test case passes; the
--    per-case results are kept on the result for the admin.
--
-- Safe to run more than once. Runs in one transaction: all or nothing.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Questions
--    test_cases: [{ "id", "input", "expected_output", "is_sample" }]
--    starter_code: { "<language>": "<code>" }
-- -----------------------------------------------------------------------------
alter table public.questions
  add column if not exists code_languages text[],
  add column if not exists starter_code jsonb,
  add column if not exists test_cases jsonb;

-- Replace the old type check, whatever it is called.
do $$
declare
  c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.questions'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%question_type%'
      and conname <> 'questions_code_fields'
  loop
    execute format('alter table public.questions drop constraint %I', c);
  end loop;
end $$;
alter table public.questions
  add constraint questions_question_type_check check (question_type in ('mcq', 'input', 'code'));

alter table public.questions drop constraint if exists questions_code_fields;
alter table public.questions
  add constraint questions_code_fields check (
    question_type <> 'code' or (
      cardinality(code_languages) > 0
      and code_languages <@ array['javascript', 'python', 'java', 'cpp', 'c']
      and jsonb_typeof(test_cases) = 'array'
      and jsonb_array_length(test_cases) between 1 and 30
    )
  );

-- -----------------------------------------------------------------------------
-- 2. Results and attempts
--    code_results: question id → { language, passed, total, all_passed,
--                                  cases: [{ id, passed, status, time, ... }], graded_at }
-- -----------------------------------------------------------------------------
alter table public.results add column if not exists code_results jsonb;

-- "Run" calls per attempt, so one candidate can't use up the Judge0 quota.
alter table public.exam_attempts add column if not exists code_runs integer not null default 0;

-- -----------------------------------------------------------------------------
-- 3. Grading on submit: coding answers wait for the test run
--    (same as before for MCQ and Input; an empty coding answer is wrong)
-- -----------------------------------------------------------------------------
create or replace function public.grade_answers(
  p_exam_id uuid, p_answers jsonb,
  out graded jsonb, out score integer, out fully_graded boolean
)
language plpgsql stable security definer
set search_path = public
as $$
declare
  q record;
  v_answer text;
  v_correct_id text;
  v_mark boolean;
begin
  graded := '{}'::jsonb;
  score := 0;
  fully_graded := true;

  for q in select * from public.questions where exam_id = p_exam_id loop
    v_answer := p_answers ->> q.id::text;

    if q.question_type = 'mcq' then
      select o ->> 'id' into v_correct_id
      from jsonb_array_elements(coalesce(q.options::jsonb, '[]'::jsonb)) o
      where o ->> 'id' = q.correct_answer or o ->> 'text' = q.correct_answer
      limit 1;
      v_mark := v_answer is not null and v_correct_id is not null and v_answer = v_correct_id;
    elsif v_answer is null or trim(v_answer) = '' then
      v_mark := false;
    elsif q.question_type = 'code' then
      v_mark := null;           -- marked by the test run (run-code Edge Function)
      fully_graded := false;
    elsif q.correct_answer is not null
      and lower(regexp_replace(trim(v_answer), '\s+', ' ', 'g'))
        = lower(regexp_replace(trim(q.correct_answer), '\s+', ' ', 'g')) then
      v_mark := true;
    else
      v_mark := null;           -- needs the admin
      fully_graded := false;
    end if;

    if v_mark is not null then
      graded := graded || jsonb_build_object(q.id::text, v_mark);
    end if;
    if v_mark then
      score := score + 1;
    end if;
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 4. Saving answers: code may be longer than a typed answer
-- -----------------------------------------------------------------------------
create or replace function public.candidate_save_answer(p_token uuid, p_question_id uuid, p_answer text)
returns jsonb
language plpgsql volatile security definer
set search_path = public
as $$
declare
  v_candidate_id uuid := public.candidate_from_token(p_token);
  a public.exam_attempts%rowtype;
  v_type text;
begin
  if v_candidate_id is null then
    return jsonb_build_object('status', 'not_in_progress');
  end if;

  a := public.current_attempt(v_candidate_id);
  if a.id is null then
    return jsonb_build_object('status', 'not_in_progress');
  end if;

  if now() > a.deadline_at + interval '30 seconds' then
    perform public.finish_attempt(a.id, false);
    return jsonb_build_object('status', 'time_up');
  end if;

  if not (p_question_id = any (a.question_order)) then
    return jsonb_build_object('status', 'invalid_question');
  end if;

  select question_type into v_type from public.questions where id = p_question_id;

  update public.exam_attempts
  set answers = case
    when p_answer is null or trim(p_answer) = '' then answers - p_question_id::text
    else answers || jsonb_build_object(
      p_question_id::text,
      left(p_answer, case when v_type = 'code' then 50000 else 2000 end)
    )
  end
  where id = a.id;

  return jsonb_build_object('status', 'ok');
end $$;

-- -----------------------------------------------------------------------------
-- 5. Starting an exam: coding questions include languages, starter code and
--    the SAMPLE test cases only. (Same function as before otherwise.)
-- -----------------------------------------------------------------------------
create or replace function public.candidate_start_exam(p_token uuid, p_exam_id uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = public
as $$
declare
  v_candidate_id uuid := public.candidate_from_token(p_token);
  asg public.exam_assignments%rowtype;
  e public.exams%rowtype;
  a public.exam_attempts%rowtype;
  v_order uuid[];
  v_option_orders jsonb := '{}'::jsonb;
  v_number integer;
begin
  if v_candidate_id is null then
    return jsonb_build_object('status', 'expired');
  end if;

  select * into asg from public.exam_assignments
  where candidate_id = v_candidate_id and exam_id = p_exam_id;
  if not found then
    return jsonb_build_object('status', 'not_assigned');
  end if;

  select * into e from public.exams where id = p_exam_id;
  if not e.is_published then
    return jsonb_build_object('status', 'not_published');
  end if;

  a := public.current_attempt(v_candidate_id);

  -- One exam at a time.
  if a.id is not null and a.exam_id <> p_exam_id then
    if now() > a.deadline_at + interval '30 seconds' then
      perform public.finish_attempt(a.id, false);
      a := null;
    else
      return jsonb_build_object('status', 'other_in_progress', 'exam_id', a.exam_id);
    end if;
  end if;

  if a.id is not null and now() > a.deadline_at + interval '30 seconds' then
    perform public.finish_attempt(a.id, false);
    return jsonb_build_object('status', 'time_up');
  end if;

  if a.id is null then
    if asg.has_attempted then
      return jsonb_build_object('status', 'already_attempted');
    end if;

    select coalesce(max(n), 0) + 1 into v_number from (
      select attempt_number as n from public.results
        where candidate_id = v_candidate_id and exam_id = p_exam_id
      union all
      select attempt_number from public.exam_attempts
        where candidate_id = v_candidate_id and exam_id = p_exam_id
    ) x;

    if e.shuffle_questions then
      select array_agg(id order by random()) into v_order from public.questions where exam_id = e.id;
    else
      select array_agg(id order by order_index, id) into v_order from public.questions where exam_id = e.id;
    end if;

    if e.shuffle_options then
      select coalesce(jsonb_object_agg(
        q.id::text,
        (select jsonb_agg(o ->> 'id' order by random()) from jsonb_array_elements(q.options::jsonb) o)
      ), '{}'::jsonb)
      into v_option_orders
      from public.questions q
      where q.exam_id = e.id and q.question_type = 'mcq' and q.options is not null;
    end if;

    insert into public.exam_attempts (
      candidate_id, exam_id, attempt_number, deadline_at, question_order, option_orders
    ) values (
      v_candidate_id, e.id, v_number,
      now() + make_interval(mins => e.duration_minutes),
      coalesce(v_order, '{}'::uuid[]), v_option_orders
    ) returning * into a;

    insert into public.proctoring_events (exam_id, candidate_id, attempt_number, event_type)
    values (e.id, v_candidate_id, v_number, 'exam_started');
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'attempt', jsonb_build_object(
      'attempt_number', a.attempt_number,
      'deadline_at', a.deadline_at,
      'server_now', now(),
      'answers', a.answers,
      'violation_count', a.violation_count
    ),
    'settings', jsonb_build_object(
      'camera_required', e.camera_required,
      'max_warnings', e.max_warnings,
      'snapshot_interval_seconds', e.snapshot_interval_seconds
    ),
    'questions', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'id', q.id,
          'text', q.question_text,
          'type', q.question_type,
          'options', case when q.question_type = 'mcq' then (
            select jsonb_agg(
              jsonb_build_object('id', t.o ->> 'id', 'text', t.o ->> 'text')
              order by coalesce(
                array_position(
                  array(select jsonb_array_elements_text(a.option_orders -> q.id::text)),
                  t.o ->> 'id'
                )::bigint,
                t.ord
              )
            )
            from jsonb_array_elements(q.options::jsonb) with ordinality as t(o, ord)
          ) end,
          'code', case when q.question_type = 'code' then jsonb_build_object(
            'languages', to_jsonb(q.code_languages),
            'starter_code', coalesce(q.starter_code, '{}'::jsonb),
            'samples', (
              select coalesce(jsonb_agg(
                jsonb_build_object('input', c ->> 'input', 'expected_output', c ->> 'expected_output')
              ), '[]'::jsonb)
              from jsonb_array_elements(coalesce(q.test_cases, '[]'::jsonb)) c
              where (c ->> 'is_sample')::boolean
            )
          ) end
        )
        order by array_position(a.question_order, q.id)
      ), '[]'::jsonb)
      from public.questions q
      where q.id = any (a.question_order)
    )
  );
end $$;

-- -----------------------------------------------------------------------------
-- 6. Used by the run-code Edge Function (service role only)
-- -----------------------------------------------------------------------------

-- "Run" during an exam: checks the session, the attempt and the run limit,
-- then returns the question's languages and SAMPLE cases.
-- status: ok | not_in_progress | invalid_question | too_many_runs
create or replace function public.code_run_context(p_token uuid, p_question_id uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = public
as $$
declare
  v_candidate_id uuid := public.candidate_from_token(p_token);
  a public.exam_attempts%rowtype;
  q public.questions%rowtype;
begin
  if v_candidate_id is null then
    return jsonb_build_object('status', 'not_in_progress');
  end if;
  a := public.current_attempt(v_candidate_id);
  if a.id is null or now() > a.deadline_at then
    return jsonb_build_object('status', 'not_in_progress');
  end if;
  if not (p_question_id = any (a.question_order)) then
    return jsonb_build_object('status', 'invalid_question');
  end if;
  select * into q from public.questions where id = p_question_id;
  if q.question_type <> 'code' then
    return jsonb_build_object('status', 'invalid_question');
  end if;
  if a.code_runs >= 200 then
    return jsonb_build_object('status', 'too_many_runs');
  end if;

  update public.exam_attempts set code_runs = code_runs + 1 where id = a.id;

  return jsonb_build_object(
    'status', 'ok',
    'languages', to_jsonb(q.code_languages),
    'cases', (
      select coalesce(jsonb_agg(c), '[]'::jsonb)
      from jsonb_array_elements(coalesce(q.test_cases, '[]'::jsonb)) c
      where (c ->> 'is_sample')::boolean
    )
  );
end $$;

-- Grading after submit. Allowed for the candidate who submitted (session
-- token) or the admin who owns the exam (user id from their sign-in).
-- Returns the coding answers with ALL test cases; with p_only_ungraded,
-- answers that already have test results are left out.
-- status: ok | not_found | forbidden
create or replace function public.code_grading_context(
  p_result_id uuid, p_token uuid, p_admin_id uuid, p_only_ungraded boolean
)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  r public.results%rowtype;
begin
  select * into r from public.results where id = p_result_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  if not (
    (p_token is not null and public.candidate_from_token(p_token) = r.candidate_id)
    or (p_admin_id is not null
        and exists (select 1 from public.exams where id = r.exam_id and owner_id = p_admin_id))
  ) then
    return jsonb_build_object('status', 'forbidden');
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'questions', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', q.id,
        'languages', to_jsonb(q.code_languages),
        'cases', coalesce(q.test_cases, '[]'::jsonb),
        'answer', r.answers ->> q.id::text
      )), '[]'::jsonb)
      from public.questions q
      where q.exam_id = r.exam_id
        and q.question_type = 'code'
        and r.answers ? q.id::text
        and not (p_only_ungraded and coalesce(r.code_results ? q.id::text, false))
    )
  );
end $$;

-- Stores test results and marks each coding answer (correct = every case
-- passed), then recounts the score and whether everything is marked.
create or replace function public.apply_code_grades(p_result_id uuid, p_grades jsonb)
returns void
language plpgsql volatile security definer
set search_path = public
as $$
declare
  r public.results%rowtype;
  v_graded jsonb;
  k text;
begin
  select * into r from public.results where id = p_result_id for update;
  if not found then
    return;
  end if;

  v_graded := coalesce(r.graded_answers, '{}'::jsonb);
  for k in select jsonb_object_keys(p_grades) loop
    v_graded := v_graded || jsonb_build_object(k, coalesce((p_grades -> k ->> 'all_passed')::boolean, false));
  end loop;

  update public.results
  set code_results = coalesce(code_results, '{}'::jsonb) || p_grades,
      graded_answers = v_graded,
      score = (
        select count(*) from public.questions q
        where q.exam_id = r.exam_id and (v_graded ->> q.id::text)::boolean
      ),
      is_fully_graded = not exists (
        select 1 from public.questions q
        where q.exam_id = r.exam_id and not v_graded ? q.id::text
      )
  where id = p_result_id;
end $$;

revoke all on function public.code_run_context(uuid, uuid) from public, anon, authenticated;
revoke all on function public.code_grading_context(uuid, uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.apply_code_grades(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.code_run_context(uuid, uuid) to service_role;
grant execute on function public.code_grading_context(uuid, uuid, uuid, boolean) to service_role;
grant execute on function public.apply_code_grades(uuid, jsonb) to service_role;

-- candidate_from_token is called inside the functions above (security definer,
-- so no extra grant is needed); the candidate-facing functions keep their grants.
grant execute on function public.candidate_save_answer(uuid, uuid, text) to anon, authenticated;
grant execute on function public.candidate_start_exam(uuid, uuid) to anon, authenticated;

commit;
