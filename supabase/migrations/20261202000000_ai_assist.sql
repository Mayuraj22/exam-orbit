-- =============================================================================
-- AI assist: question generator and grading suggestions (ai-assist Edge Function)
--
--  * A daily request limit per admin, so nobody can run up the Claude bill.
--  * Grading suggestions are stored on the result, so reopening it doesn't
--    ask Claude again. They are suggestions only: the admin's marks decide.
--
-- Safe to run more than once. Runs in one transaction: all or nothing.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Daily usage per admin
-- -----------------------------------------------------------------------------
create table if not exists public.ai_usage (
  admin_id uuid not null references auth.users (id) on delete cascade,
  day      date not null default current_date,
  requests integer not null default 0,
  primary key (admin_id, day)
);
-- No policies: only the Edge Function (service role) touches it.
alter table public.ai_usage enable row level security;

-- Counts one request; false when the admin has reached today's limit.
create or replace function public.ai_take_quota(p_admin_id uuid, p_limit integer)
returns boolean
language plpgsql volatile security definer
set search_path = public
as $$
declare
  v_requests integer;
begin
  insert into public.ai_usage (admin_id, day, requests)
  values (p_admin_id, current_date, 1)
  on conflict (admin_id, day) do update
    set requests = public.ai_usage.requests + 1
    where public.ai_usage.requests < p_limit
  returning requests into v_requests;
  return v_requests is not null;
end $$;

revoke all on function public.ai_take_quota(uuid, integer) from public, anon, authenticated;
grant execute on function public.ai_take_quota(uuid, integer) to service_role;

-- -----------------------------------------------------------------------------
-- 2. Grading suggestions
--    ai_grading: question id → { verdict: correct | incorrect | unsure, reason, at }
-- -----------------------------------------------------------------------------
alter table public.results add column if not exists ai_grading jsonb;

commit;
