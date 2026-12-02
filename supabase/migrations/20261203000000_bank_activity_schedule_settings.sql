-- =============================================================================
-- Question bank tags, activity log, exam schedule and admin settings
--
--  1. questions.tags: free-text tags, used to search and filter the Question bank.
--  2. activity_log: who created, changed or deleted what, filled by triggers.
--     Admins read their own workspace's log; nobody can write it directly.
--  3. exams.opens_at / closes_at: optional window in which candidates may START
--     the exam (an attempt already in progress can still be finished).
--  4. admin_settings: workspace name and default settings for new exams.
--     ai_usage becomes readable by its admin (Settings shows today's usage).
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. Question tags
-- -----------------------------------------------------------------------------
alter table public.questions add column if not exists tags text[] not null default '{}';
create index if not exists questions_tags_idx on public.questions using gin (tags);

-- -----------------------------------------------------------------------------
-- 2. Activity log
-- -----------------------------------------------------------------------------
create table if not exists public.activity_log (
  id          bigint generated always as identity primary key,
  owner_id    uuid not null references auth.users (id) on delete cascade,
  -- The admin who made the change; null for candidates and server jobs.
  actor_id    uuid references auth.users (id) on delete set null,
  entity_type text not null check (entity_type in ('exam', 'question', 'candidate', 'result')),
  entity_id   uuid,
  action      text not null,
  summary     text not null,
  created_at  timestamptz not null default now()
);
create index if not exists activity_log_owner_idx on public.activity_log (owner_id, created_at desc);

alter table public.activity_log enable row level security;
drop policy if exists owner_read on public.activity_log;
create policy owner_read on public.activity_log for select to authenticated
  using (owner_id = auth.uid());
revoke insert, update, delete on public.activity_log from anon, authenticated;

create or replace function public.log_activity()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  r        record;
  v_owner  uuid;
  v_type   text;
  v_action text;
  v_title  text;
  v_name   text;
  v_summary text;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'INSERT' then v_action := 'created'; end if;
  if tg_op = 'UPDATE' then v_action := 'updated'; end if;
  if tg_op = 'DELETE' then v_action := 'deleted'; end if;

  -- Rows removed because their exam or candidate was deleted: the parent's
  -- own entry is enough.
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 and tg_table_name <> 'exams' then
    return null;
  end if;

  if tg_table_name = 'exams' then
    v_type := 'exam';
    v_owner := r.owner_id;
    if tg_op = 'UPDATE' then
      if old.is_published is distinct from new.is_published then
        v_action := case when new.is_published then 'published' else 'unpublished' end;
      elsif old.opens_at is distinct from new.opens_at or old.closes_at is distinct from new.closes_at then
        v_action := 'scheduled';
      end if;
    end if;
    v_summary := format('Exam "%s" %s', r.title, v_action);

  elsif tg_table_name = 'questions' then
    v_type := 'question';
    select owner_id, title into v_owner, v_title from public.exams where id = r.exam_id;
    v_summary := format('Question %s in "%s": %s', v_action, coalesce(v_title, 'deleted exam'),
                        left(r.question_text, 80));

  elsif tg_table_name = 'candidates' then
    v_type := 'candidate';
    v_owner := r.owner_id;
    v_summary := format('Candidate %s (@%s) %s', r.name, r.username, v_action);

  elsif tg_table_name = 'results' then
    v_type := 'result';
    select owner_id, title into v_owner, v_title from public.exams where id = r.exam_id;
    select name into v_name from public.candidates where id = r.candidate_id;
    if tg_op = 'INSERT' then
      v_action := 'submitted';
    elsif tg_op = 'UPDATE' then
      if old.review_status is distinct from new.review_status then
        v_action := 'reviewed: ' || coalesce(new.review_status, 'review reset');
      elsif old.graded_answers is distinct from new.graded_answers
         or old.is_fully_graded is distinct from new.is_fully_graded then
        v_action := 'graded';
      else
        return null;  -- AI suggestions, test runs and other bookkeeping
      end if;
    end if;
    v_summary := format('%s''s result for "%s" %s', coalesce(v_name, 'A candidate'),
                        coalesce(v_title, 'an exam'), v_action);
  end if;

  if v_owner is null then
    return null;
  end if;

  insert into public.activity_log (owner_id, actor_id, entity_type, entity_id, action, summary)
  values (v_owner, auth.uid(), v_type, r.id, v_action, left(v_summary, 300));
  return null;
end $$;

revoke all on function public.log_activity() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Exam schedule (needed by the exams trigger above, so before the triggers)
-- -----------------------------------------------------------------------------
alter table public.exams add column if not exists opens_at  timestamptz;
alter table public.exams add column if not exists closes_at timestamptz;
alter table public.exams drop constraint if exists exams_window_check;
alter table public.exams add constraint exams_window_check
  check (opens_at is null or closes_at is null or closes_at > opens_at);

drop trigger if exists log_activity on public.exams;
create trigger log_activity after insert or update or delete on public.exams
  for each row execute function public.log_activity();
drop trigger if exists log_activity on public.questions;
create trigger log_activity after insert or update or delete on public.questions
  for each row execute function public.log_activity();
drop trigger if exists log_activity on public.candidates;
create trigger log_activity after insert or update of name, username, email or delete on public.candidates
  for each row execute function public.log_activity();
drop trigger if exists log_activity on public.results;
create trigger log_activity after insert or update or delete on public.results
  for each row execute function public.log_activity();

-- Can the exam be started now? (null bounds = open)
create or replace function public.exam_window_state(e public.exams)
returns text
language sql stable
set search_path = public
as $$
  select case
    when e.opens_at is not null and now() < e.opens_at then 'not_open'
    when e.closes_at is not null and now() > e.closes_at then 'closed'
    else 'open'
  end;
$$;

revoke all on function public.exam_window_state(public.exams) from public, anon, authenticated;

-- Starting an exam respects the window. Same function as before otherwise.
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

  -- Outside the exam's window: no NEW attempts (one in progress may finish).
  if public.exam_window_state(e) <> 'open'
     and not exists (
       select 1 from public.exam_attempts t
       where t.candidate_id = v_candidate_id and t.exam_id = e.id and t.status = 'in_progress'
     ) then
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

-- "My exams" now includes the window, and the state 'closed'.
-- state: available | in_progress | completed | not_open | closed
create or replace function public.candidate_exams(p_token uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_candidate_id uuid := public.candidate_from_token(p_token);
begin
  if v_candidate_id is null then
    return jsonb_build_object('status', 'expired');
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'exams', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', e.id,
          'title', e.title,
          'description', e.description,
          'duration_minutes', e.duration_minutes,
          'pass_mark', e.pass_mark,
          'camera_required', e.camera_required,
          'max_warnings', e.max_warnings,
          'question_count', (select count(*) from public.questions q where q.exam_id = e.id),
          'opens_at', e.opens_at,
          'closes_at', e.closes_at,
          'state', case
            when exists (
              select 1 from public.exam_attempts t
              where t.candidate_id = a.candidate_id and t.exam_id = e.id and t.status = 'in_progress'
            ) then 'in_progress'
            when a.has_attempted then 'completed'
            when not e.is_published then 'not_open'
            when public.exam_window_state(e) = 'not_open' then 'not_open'
            when public.exam_window_state(e) = 'closed' then 'closed'
            else 'available'
          end
        )
        order by a.has_attempted, e.title
      )
      from public.exam_assignments a
      join public.exams e on e.id = a.exam_id
      where a.candidate_id = v_candidate_id
    ), '[]'::jsonb)
  );
end $$;

-- -----------------------------------------------------------------------------
-- 4. Admin settings
-- -----------------------------------------------------------------------------
create table if not exists public.admin_settings (
  user_id        uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  workspace_name text check (char_length(workspace_name) <= 80),
  -- Settings for new exams: pass_mark, shuffle_questions, shuffle_options,
  -- camera_required, max_warnings, snapshot_interval_seconds.
  exam_defaults  jsonb not null default '{}'::jsonb,
  updated_at     timestamptz not null default now()
);

alter table public.admin_settings enable row level security;
drop policy if exists owner_all on public.admin_settings;
create policy owner_all on public.admin_settings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Settings shows how many AI requests were used today.
drop policy if exists owner_read on public.ai_usage;
create policy owner_read on public.ai_usage for select to authenticated
  using (admin_id = auth.uid());

commit;
