-- Account XP pilot: only complete, server-verified World runs on difficulty "hard"
-- earn XP, and only for regular (non-anonymous) accounts.
--
-- Requires 20261212161000_verified_run_xp.sql (ledger and award function).
-- public.finalize_game_run was compared read-only with production on 2026-12-13:
-- its body matches supabase/baseline/20261210210000_online_core.sql. This migration
-- keeps that body and adds (1) a completeness check for fixed-length modes and
-- (2) the idempotent XP award inside the same transaction, under the session's
-- FOR UPDATE lock. Runs finalized before this migration never receive XP: XP is
-- only awarded on the first, successful finalization.

do $$
begin
  if to_regclass('public.verified_run_xp') is null
    or to_regprocedure('public.award_verified_run_xp(uuid)') is null then
    raise exception 'account run xp requires migration 20261212161000_verified_run_xp';
  end if;
  if to_regprocedure('public.finalize_game_run(uuid, uuid, text, text, text, bigint, integer, integer, integer, integer, integer, text[], date)') is null then
    raise exception 'finalize_game_run with the expected signature is missing';
  end if;
end;
$$;

-- Award: unchanged validation and formula, plus pilot eligibility and a completeness
-- check against the locked, submitted session. Returns null for runs that are not
-- eligible for account XP.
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

create or replace function public.finalize_game_run(
  p_run_id uuid,
  p_user_id uuid,
  p_mode text,
  p_continent text,
  p_difficulty text,
  p_score bigint,
  p_correct integer,
  p_total_questions integer,
  p_best_combo integer,
  p_duration_ms integer,
  p_avg_answer_ms integer,
  p_countries_played text[],
  p_daily_date date
)
returns table (run_id uuid, submitted_at timestamptz, score bigint, correct integer, total_questions integer, duration_ms integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  session_row public.run_sessions%rowtype;
  run_row public.game_runs%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;

  select rs.* into session_row
  from public.run_sessions rs
  where rs.id = p_run_id and rs.user_id = p_user_id
  for update;
  if not found then
    raise exception 'run session not found';
  end if;

  if session_row.status = 'submitted' then
    select gr.* into run_row from public.game_runs gr where gr.id = p_run_id;
    return query select run_row.id, run_row.submitted_at, run_row.score, run_row.correct, run_row.total_questions, run_row.duration_ms;
    return;
  end if;
  if session_row.status <> 'started' or session_row.expires_at <= now() then
    raise exception 'run session expired';
  end if;
  if p_total_questions <> session_row.current_index
    or p_score <> session_row.score_total
    or p_correct <> session_row.correct_total
    or p_best_combo <> session_row.best_combo
    or p_avg_answer_ms <> (
      case
        when session_row.current_index = 0 then 0
        else round(session_row.answer_ms_total::numeric / session_row.current_index)::integer
      end
    ) then
    raise exception 'run totals do not match verified answers';
  end if;
  if p_mode not in ('world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily')
    or p_difficulty not in ('easy', 'medium', 'hard', 'expert')
    or p_score not between 0 and 1000000
    or p_total_questions not between 1 and 500
    or p_correct not between 0 and p_total_questions
    or p_best_combo not between 0 and p_total_questions
    or p_duration_ms not between 1 and 7200000
    or p_avg_answer_ms < 0
    or (p_mode = 'daily' and p_daily_date is distinct from (now() at time zone 'utc')::date)
    or (p_mode <> 'daily' and p_daily_date is not null) then
    raise exception 'invalid verified run';
  end if;
  if p_mode is distinct from session_row.config ->> 'mode'
    or p_difficulty is distinct from session_row.config ->> 'difficulty' then
    raise exception 'run totals do not match verified answers';
  end if;
  if p_mode in ('world', 'continent', 'choice', 'daily')
    and session_row.current_index <> jsonb_array_length(session_row.question_set) then
    raise exception 'incomplete fixed run';
  end if;
  if p_mode = 'daily' and jsonb_array_length(session_row.question_set) <> 10 then
    raise exception 'invalid daily question set';
  end if;

  insert into public.game_runs (
    id, user_id, client_run_id, mode, continent, difficulty, score, correct,
    total_questions, best_combo, duration_ms, avg_answer_ms, countries_played, daily_date
  )
  values (
    p_run_id, p_user_id, session_row.client_run_id, p_mode, p_continent, p_difficulty, p_score, p_correct,
    p_total_questions, p_best_combo, p_duration_ms, p_avg_answer_ms, p_countries_played, p_daily_date
  )
  returning * into run_row;

  update public.profile_stats ps
  set games_played = ps.games_played + 1,
      total_points = ps.total_points + p_score,
      best_score = greatest(ps.best_score, p_score),
      total_correct = ps.total_correct + p_correct,
      total_answers = ps.total_answers + p_total_questions,
      countries_played = (
        select coalesce(array_agg(distinct country_iso order by country_iso), '{}')
        from unnest(ps.countries_played || p_countries_played) as country_iso
      ),
      updated_at = now()
  where ps.user_id = p_user_id;

  update public.run_sessions
  set status = 'submitted', submitted_at = now()
  where id = p_run_id;

  if exists (
    select 1 from auth.users u
    where u.id = p_user_id and u.is_anonymous = false
  ) then
    perform public.award_verified_run_xp(p_run_id);
  end if;

  return query select run_row.id, run_row.submitted_at, run_row.score, run_row.correct, run_row.total_questions, run_row.duration_ms;
end;
$$;

revoke all on function public.finalize_game_run(uuid, uuid, text, text, text, bigint, integer, integer, integer, integer, integer, text[], date) from public, anon, authenticated;
grant execute on function public.finalize_game_run(uuid, uuid, text, text, text, bigint, integer, integer, integer, integer, integer, text[], date) to service_role;

-- Read-only lookup for run-submit: the XP stored for one run of one user, or null.
-- Never awards anything; the award happens only inside finalize_game_run.
create or replace function public.get_verified_run_xp(p_run_id uuid, p_user_id uuid) returns integer
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare
  stored integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  select x.xp into stored from public.verified_run_xp x where x.run_id = p_run_id and x.user_id = p_user_id;
  return stored;
end;
$$;

revoke all on function public.get_verified_run_xp(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_verified_run_xp(uuid, uuid) to service_role;
