-- Rollback for supabase/migrations/20261213150000_account_progress_server.sql
--
-- NOT a migration: never copy this file into supabase/migrations/. Run it once, manually, as the
-- database owner, only after the frontend and the run-* Edge Functions were rolled back
-- (see docs/konto-fortschritt-deployment.md). Tested in supabase/tests/accountProgressRollback.test.ts.
--
-- Deletes no data: the progress tables, the limits row, the ledger index and all ledger rows stay.
-- It restores the previous function bodies (pilot award: World · Schwer only; run functions without
-- the end-of-run check) and removes the new read functions, so nothing reads or writes the new tables.

begin;

do $$
begin
  if to_regclass('public.account_progress_config') is null
    or to_regprocedure('public.run_session_end_reason(text, text, timestamptz, integer, integer)') is null then
    raise exception 'account progress migration 20261213150000 is not applied; nothing to roll back';
  end if;
end;
$$;

-- 1. Previous award (20261213120000_account_run_xp.sql), unchanged.
create or replace function public.award_verified_run_xp(p_run_id uuid) returns integer
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare
  run_row public.game_runs%rowtype;
  awarded integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select r.* into run_row
  from public.game_runs r
  join auth.users u on u.id = r.user_id and u.is_anonymous = false
  where r.id = p_run_id and r.verified is true;
  if not found then
    raise exception 'verified run unavailable' using errcode = '22023';
  end if;
  if run_row.correct < 0 or run_row.correct > run_row.total_questions
    or run_row.total_questions not between 1 and 500
    or run_row.best_combo < 0 or run_row.best_combo > run_row.correct
    or run_row.difficulty not in ('easy', 'medium', 'hard', 'expert')
    or run_row.mode not in ('world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily') then
    raise exception 'invalid verified run' using errcode = '22023';
  end if;

  if run_row.mode <> 'world' or run_row.difficulty <> 'hard' then
    return null;
  end if;
  if not exists (
    select 1 from public.run_sessions rs
    where rs.id = run_row.id
      and rs.user_id = run_row.user_id
      and rs.status = 'submitted'
      and rs.current_index = jsonb_array_length(rs.question_set)
      and rs.current_index = run_row.total_questions
  ) then
    raise exception 'incomplete verified run' using errcode = '22023';
  end if;

  awarded := round(
    (run_row.correct * 10 + run_row.best_combo * 3 + case when run_row.mode = 'daily' then 50 else 0 end)
    * case run_row.difficulty when 'easy' then 1.0 when 'medium' then 1.3 when 'hard' then 1.7 else 2.2 end
  )::integer;

  insert into public.verified_run_xp(run_id, user_id, xp)
  values (run_row.id, run_row.user_id, awarded)
  on conflict (run_id) do nothing;

  select xp into awarded from public.verified_run_xp where run_id = run_row.id;
  return awarded;
end;
$$;

revoke all on function public.award_verified_run_xp(uuid) from public, anon, authenticated;
grant execute on function public.award_verified_run_xp(uuid) to service_role;

-- 2. Previous run functions (supabase/baseline/20261210220000_leaderboards.sql), unchanged.
create or replace function public.issue_game_question(
  p_run_id uuid,
  p_user_id uuid,
  p_question_index integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  session_row public.run_sessions%rowtype;
  question jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;

  select rs.* into session_row
  from public.run_sessions rs
  where rs.id = p_run_id and rs.user_id = p_user_id
  for update;
  if not found or session_row.status <> 'started' or session_row.expires_at <= now() then
    raise exception 'run session expired';
  end if;
  if p_question_index <> session_row.current_index
    or p_question_index < 0
    or p_question_index >= jsonb_array_length(session_row.question_set) then
    raise exception 'unexpected question index';
  end if;
  if not session_row.question_issued then
    update public.run_sessions
    set question_issued = true, question_started_at = now()
    where id = p_run_id;
  end if;
  question := session_row.question_set -> p_question_index;
  return jsonb_build_object('index', p_question_index, 'question', question);
end;
$$;

create or replace function public.record_game_answer(
  p_run_id uuid,
  p_user_id uuid,
  p_answer_index integer,
  p_input jsonb,
  p_result jsonb,
  p_correct boolean,
  p_score_gain bigint,
  p_combo integer,
  p_best_combo integer,
  p_answer_ms integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  session_row public.run_sessions%rowtype;
  previous jsonb;
  next_index integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;
  if p_input is null or jsonb_typeof(p_input) <> 'object'
    or p_result is null or jsonb_typeof(p_result) <> 'object'
    or p_correct is null
    or p_score_gain not between 0 and 1000000
    or p_combo not between 0 and 500
    or p_best_combo not between p_combo and 500
    or p_answer_ms not between 0 and 7200000 then
    raise exception 'invalid verified answer';
  end if;

  select rs.* into session_row
  from public.run_sessions rs
  where rs.id = p_run_id and rs.user_id = p_user_id
  for update;
  if not found then raise exception 'run session not found'; end if;
  if session_row.status <> 'started' or session_row.expires_at <= now() then
    raise exception 'run session expired';
  end if;

  if p_answer_index < session_row.current_index then
    previous := session_row.answer_log -> p_answer_index;
    if previous -> 'input' = p_input then return previous -> 'result'; end if;
    raise exception 'answer index already used';
  end if;
  if p_answer_index <> session_row.current_index
    or p_answer_index >= jsonb_array_length(session_row.question_set) then
    raise exception 'unexpected question index';
  end if;
  if not session_row.question_issued then raise exception 'question not issued'; end if;
  if p_answer_ms > greatest(0, floor(extract(epoch from (now() - session_row.question_started_at)) * 1000)::integer) + 5000 then
    raise exception 'answer time exceeds server elapsed time';
  end if;

  next_index := session_row.current_index + 1;
  update public.run_sessions
  set current_index = next_index,
      current_combo = p_combo,
      score_total = score_total + p_score_gain,
      correct_total = correct_total + case when p_correct then 1 else 0 end,
      best_combo = greatest(best_combo, p_best_combo),
      answer_ms_total = answer_ms_total + p_answer_ms,
      hint_count = 0,
      question_started_at = now(),
      question_issued = false,
      answer_log = answer_log || jsonb_build_array(jsonb_build_object('input', p_input, 'result', p_result))
  where id = p_run_id;

  return p_result;
end;
$$;

revoke all on function public.issue_game_question(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.record_game_answer(uuid, uuid, integer, jsonb, jsonb, boolean, bigint, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.issue_game_question(uuid, uuid, integer) to service_role;
grant execute on function public.record_game_answer(uuid, uuid, integer, jsonb, jsonb, boolean, bigint, integer, integer, integer) to service_role;

-- 3. Functions added by the migration. Tables and data stay untouched.
drop function public.get_my_account_progress();
drop function public.get_my_run_history(integer, timestamptz);
drop function public.account_level_info(bigint);
drop function public.run_session_end_reason(text, text, timestamptz, integer, integer);

commit;
