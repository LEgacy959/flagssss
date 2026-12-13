-- Nicht auf Produktion angewendet! Vorbereiteter Funktionsvorschlag für:
-- 1. Vollständigkeitsprüfung fester Spielmodi (world, continent, choice, daily) im gesperrten Serverzustand.
-- 2. Transaktionale, idempotente XP-Vergabe nur für reguläre (nicht anonyme) Konten.
-- Voraussetzung: supabase/migrations/20261212161000_verified_run_xp.sql sowie Abgleich
-- mit dem tatsächlichen Produktionsstand von public.finalize_game_run.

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
