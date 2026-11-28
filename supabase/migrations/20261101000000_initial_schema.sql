-- =============================================================================
-- Initial schema: the four tables the admin app was built on (phases 1-5)
--
-- Run this first on a new Supabase project, then every later migration in
-- order. Later migrations build on these exact tables, so some columns here
-- are later moved or removed:
--   * candidates.exam_id / has_attempted  → exam_assignments (candidate_assignments)
--   * candidates.passcode                 → hashed into passcode_hash (phase 7)
--
-- Row-level security is turned on with no policies, so nothing is reachable
-- through the API until phase 7 adds admin login and admin-only policies.
--
-- Safe to run more than once. Runs in one transaction: all or nothing.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Exams
-- -----------------------------------------------------------------------------
create table if not exists public.exams (
  id               uuid primary key default gen_random_uuid(),
  title            text not null,
  description      text,
  duration_minutes integer not null check (duration_minutes > 0),
  is_published     boolean not null default false,
  created_at       timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 2. Questions
--    options: [{ "id": "...", "text": "..." }] for MCQ, null for typed answers.
--    correct_answer: the correct option's id (MCQ) or the expected text (input).
-- -----------------------------------------------------------------------------
create table if not exists public.questions (
  id             uuid primary key default gen_random_uuid(),
  exam_id        uuid not null references public.exams (id) on delete cascade,
  question_text  text not null,
  question_type  text not null check (question_type in ('mcq', 'input')),
  options        jsonb,
  correct_answer text,
  order_index    integer not null default 0
);
create index if not exists questions_exam_order_idx on public.questions (exam_id, order_index);

-- -----------------------------------------------------------------------------
-- 3. Candidates (originally one candidate per exam)
-- -----------------------------------------------------------------------------
create table if not exists public.candidates (
  id            uuid primary key default gen_random_uuid(),
  exam_id       uuid references public.exams (id) on delete cascade,
  name          text not null,
  username      text not null,
  passcode      text not null,
  has_attempted boolean not null default false
);

-- -----------------------------------------------------------------------------
-- 4. Results
--    answers:        question id → chosen option id (MCQ) or typed text
--    graded_answers: question id → marked correct?
-- -----------------------------------------------------------------------------
create table if not exists public.results (
  id              uuid primary key default gen_random_uuid(),
  candidate_id    uuid not null references public.candidates (id) on delete cascade,
  exam_id         uuid not null references public.exams (id) on delete cascade,
  answers         jsonb not null default '{}'::jsonb,
  score           integer,
  graded_answers  jsonb,
  is_fully_graded boolean not null default false,
  submitted_at    timestamptz not null default now()
);
create index if not exists results_exam_idx on public.results (exam_id);

-- -----------------------------------------------------------------------------
-- 5. Locked by default (phase 7 adds the admin policies)
-- -----------------------------------------------------------------------------
alter table public.exams      enable row level security;
alter table public.questions  enable row level security;
alter table public.candidates enable row level security;
alter table public.results    enable row level security;

commit;
