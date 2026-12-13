-- Server-side account progress for all game modes.
--
-- Every complete, server-verified run of a regular (non-anonymous) account earns XP
-- exactly once and updates the account's statistics, country progress, mode bests,
-- day streak and achievements. Everything is derived from server state only:
-- game_runs (written by finalize_game_run from the verified session totals) and the
-- locked run_sessions row (question_set and the answer_log written by run-answer
-- through the service role). Nothing in here reads values sent by a browser.
--
-- XP total stays in the existing ledger public.verified_run_xp (one row per run,
-- primary key run_id). Level is derived from that total on the server.
--
-- Cutover: no backfill. Runs that were finalized before this migration never pass
-- through award_verified_run_xp again, so they never count. Old game_runs stay
-- untouched for the existing leaderboards.
--
-- Requires 20261212161000_verified_run_xp.sql and 20261213120000_account_run_xp.sql
-- (finalize_game_run calls award_verified_run_xp for regular accounts inside its
-- transaction, after the session was marked submitted under FOR UPDATE).

do $$
begin
  if to_regclass('public.verified_run_xp') is null
    or to_regclass('public.game_runs') is null
    or to_regclass('public.run_sessions') is null
    or to_regprocedure('public.award_verified_run_xp(uuid)') is null
    or to_regprocedure('public.finalize_game_run(uuid, uuid, text, text, text, bigint, integer, integer, integer, integer, integer, text[], date)') is null then
    raise exception 'account progress requires migrations 20261212161000_verified_run_xp and 20261213120000_account_run_xp';
  end if;
  if to_regprocedure('public.issue_game_question(uuid, uuid, integer)') is null
    or to_regprocedure('public.record_game_answer(uuid, uuid, integer, jsonb, jsonb, boolean, bigint, integer, integer, integer)') is null then
    raise exception 'issue_game_question or record_game_answer with the expected signature is missing';
  end if;
  if to_regclass('public.account_stats') is not null
    or to_regclass('public.account_country_stats') is not null
    or to_regclass('public.account_mode_bests') is not null
    or to_regclass('public.account_achievements') is not null
    or to_regclass('public.account_progress_config') is not null then
    raise exception 'account progress tables already exist';
  end if;
end;
$$;

create table public.account_stats (
  user_id uuid primary key references auth.users(id) on delete cascade,
  games integer not null default 0 check (games >= 0),
  correct bigint not null default 0 check (correct >= 0),
  answers bigint not null default 0 check (answers >= correct),
  answer_ms bigint not null default 0 check (answer_ms >= 0),
  best_score bigint not null default 0 check (best_score >= 0),
  best_combo integer not null default 0 check (best_combo >= 0),
  perfect_runs integer not null default 0 check (perfect_runs >= 0),
  daily_runs integer not null default 0 check (daily_runs >= 0),
  day_streak integer not null default 0 check (day_streak >= 0),
  best_day_streak integer not null default 0 check (best_day_streak >= day_streak),
  last_play_date date,
  last_daily_date date,
  updated_at timestamptz not null default now()
);

create table public.account_country_stats (
  user_id uuid not null references auth.users(id) on delete cascade,
  iso text not null check (iso ~ '^[a-z]{2}(-[a-z]{2,3})?$'),
  continent text not null check (continent in ('EU', 'AS', 'AF', 'NA', 'SA', 'OC')),
  seen integer not null check (seen > 0),
  correct integer not null check (correct between 0 and seen),
  last_correct boolean not null,
  last_seen_at timestamptz not null default now(),
  primary key (user_id, iso)
);

-- mode_key is built like modeKey() in src/lib/game.ts: mode:continent:duration:difficulty.
create table public.account_mode_bests (
  user_id uuid not null references auth.users(id) on delete cascade,
  mode_key text not null check (mode_key ~ '^[a-z]+:[A-Z]{0,2}:(60|120)?:[a-z]*$'),
  mode text not null check (mode in ('world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily')),
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard', 'expert')),
  runs integer not null check (runs > 0),
  questions bigint not null check (questions >= runs),
  correct bigint not null check (correct between 0 and questions),
  best_score bigint not null check (best_score >= 0),
  best_correct integer not null check (best_correct >= 0),
  best_combo integer not null check (best_combo >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, mode_key)
);

create table public.account_achievements (
  user_id uuid not null references auth.users(id) on delete cascade,
  achievement_id text not null check (achievement_id in (
    'first', 'q100', 'q1000', 'streak10', 'streak25', 'perfect', 'known25', 'known100',
    'daily', 'dayStreak3', 'dayStreak7', 'expert', 'score5000'
  )),
  run_id uuid not null,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, achievement_id)
);

alter table public.account_stats enable row level security;
alter table public.account_country_stats enable row level security;
alter table public.account_mode_bests enable row level security;
alter table public.account_achievements enable row level security;
-- No policies and no grants: only the security definer functions below read or write.
revoke all on public.account_stats, public.account_country_stats, public.account_mode_bests, public.account_achievements
  from public, anon, authenticated, service_role;

-- Central, server-only limits. Change them with SQL as the database owner, e.g.
--   update public.account_progress_config set xp_per_day_max = 12000, updated_at = now();
-- xp_per_run_max / xp_per_day_max: account XP cap per run and per UTC day (award_verified_run_xp).
-- time_grace_seconds: latency allowance after the Time Attack window for answers in flight.
create table public.account_progress_config (
  id boolean primary key default true check (id),
  xp_per_run_max integer not null check (xp_per_run_max between 0 and 1000000),
  xp_per_day_max integer not null check (xp_per_day_max between 0 and 10000000),
  time_grace_seconds integer not null check (time_grace_seconds between 0 and 60),
  updated_at timestamptz not null default now()
);
insert into public.account_progress_config (id, xp_per_run_max, xp_per_day_max, time_grace_seconds)
values (true, 1500, 10000, 10);
alter table public.account_progress_config enable row level security;
revoke all on public.account_progress_config from public, anon, authenticated, service_role;

-- Daily XP total per account (award_verified_run_xp, get_my_account_progress).
create index verified_run_xp_user_awarded on public.verified_run_xp (user_id, awarded_at);

-- Why a started run may take no further question or answer: no lives left (endless 1,
-- survival 3, hardcore 2 misses, as in rulesFor) or the Time Attack window plus the configured
-- grace is over, measured from the server-side session start. Null while the run may go on.
create function public.run_session_end_reason(
  p_mode text, p_duration text, p_created_at timestamptz, p_answers integer, p_correct integer
) returns text
language sql stable set search_path = ''
as $fn$
  select case
    when p_mode in ('endless', 'survival', 'hardcore')
      and p_answers - p_correct >= case p_mode when 'endless' then 1 when 'survival' then 3 else 2 end
      then 'game over: no lives left'
    when p_mode = 'time'
      and now() > p_created_at + pg_catalog.make_interval(secs => (coalesce(p_duration, '60')::integer
        + (select c.time_grace_seconds from public.account_progress_config c))::double precision)
      then 'time limit reached'
  end
$fn$;

revoke all on function public.run_session_end_reason(text, text, timestamptz, integer, integer) from public, anon, authenticated;

-- issue_game_question and record_game_answer: production bodies (supabase/baseline/
-- 20261210220000_leaderboards.sql) plus the end-of-run check above, under the session lock.
-- A retried, already recorded answer is still answered idempotently.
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
  end_reason text;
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
  end_reason := public.run_session_end_reason(session_row.config ->> 'mode', session_row.config ->> 'duration',
    session_row.created_at, session_row.current_index, session_row.correct_total);
  if end_reason is not null then
    raise exception '%', end_reason using errcode = 'P0001';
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
  end_reason text;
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
  end_reason := public.run_session_end_reason(session_row.config ->> 'mode', session_row.config ->> 'duration',
    session_row.created_at, session_row.current_index, session_row.correct_total);
  if end_reason is not null then
    raise exception '%', end_reason using errcode = 'P0001';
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

-- Level from total XP. Same curve as src/lib/progress.ts: level n needs round(100 * n^1.5) XP.
create function public.account_level_info(p_xp bigint)
returns table (level integer, level_xp bigint, level_need bigint)
language plpgsql immutable set search_path = ''
as $$
declare
  lvl integer := 1;
  rest bigint := p_xp;
  need bigint;
begin
  if p_xp is null or p_xp < 0 then
    raise exception 'invalid xp' using errcode = '22023';
  end if;
  loop
    need := round(100 * power(lvl::numeric, 1.5))::bigint;
    exit when rest < need or lvl >= 10000;
    rest := rest - need;
    lvl := lvl + 1;
  end loop;
  return query select lvl, rest, need;
end;
$$;

revoke all on function public.account_level_info(bigint) from public, anon;
grant execute on function public.account_level_info(bigint) to authenticated, service_role;

-- Award: all modes, exactly once per run, plus all derived account progress.
-- Returns the XP stored for the run (0 for a repeated Daily Challenge on the same day).
create or replace function public.award_verified_run_xp(p_run_id uuid) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  run_row public.game_runs%rowtype;
  session_row public.run_sessions%rowtype;
  stats public.account_stats%rowtype;
  awarded integer;
  stored uuid;
  known integer;
  wrong integer;
  first_daily boolean;
  max_lives integer;
  log_correct integer;
  early_misses integer;
  run_cap integer;
  day_cap integer;
  earned_today bigint;
  key text;
  today date := (now() at time zone 'utc')::date;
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
    or run_row.score < 0
    or run_row.difficulty not in ('easy', 'medium', 'hard', 'expert')
    or run_row.mode not in ('world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily')
    or (run_row.mode = 'daily') <> (run_row.daily_date is not null) then
    raise exception 'invalid verified run' using errcode = '22023';
  end if;

  select rs.* into session_row
  from public.run_sessions rs
  where rs.id = run_row.id
    and rs.user_id = run_row.user_id
    and rs.status = 'submitted'
    and rs.current_index = run_row.total_questions
    and rs.current_index <= jsonb_array_length(rs.question_set)
    and jsonb_array_length(rs.answer_log) = rs.current_index;
  if not found
    or (run_row.mode in ('world', 'continent', 'choice', 'daily')
      and session_row.current_index <> jsonb_array_length(session_row.question_set)) then
    raise exception 'incomplete verified run' using errcode = '22023';
  end if;

  -- The server answer log must agree with the verified totals, and modes with lives end at
  -- the last lost life: no answer may follow it.
  wrong := run_row.total_questions - run_row.correct;
  select count(*) filter (where a.value -> 'result' ->> 'correct' = 'true')::integer,
         count(*) filter (where a.ord < session_row.current_index
           and a.value -> 'result' ->> 'correct' is distinct from 'true')::integer
  into log_correct, early_misses
  from jsonb_array_elements(session_row.answer_log) with ordinality as a(value, ord);
  if log_correct <> run_row.correct then
    raise exception 'answer log does not match verified run' using errcode = '22023';
  end if;
  max_lives := case run_row.mode when 'endless' then 1 when 'survival' then 3 when 'hardcore' then 2 end;
  if max_lives is not null and (wrong > max_lives or early_misses >= max_lives) then
    raise exception 'answers after the last life' using errcode = '22023';
  end if;

  -- One award per account at a time: streak and achievements depend on the previous state.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('account_progress:' || run_row.user_id::text, 0));

  select x.xp into awarded from public.verified_run_xp x where x.run_id = run_row.id;
  if found then
    return awarded;
  end if;

  insert into public.account_stats (user_id) values (run_row.user_id) on conflict (user_id) do nothing;
  select s.* into stats from public.account_stats s where s.user_id = run_row.user_id for update;

  first_daily := run_row.mode = 'daily' and stats.last_daily_date is distinct from run_row.daily_date;
  awarded := round(
    (run_row.correct * 10 + run_row.best_combo * 3 + case when run_row.mode = 'daily' then 50 else 0 end)
    * case run_row.difficulty when 'easy' then 1.0 when 'medium' then 1.3 when 'hard' then 1.7 else 2.2 end
  )::integer;
  if run_row.mode = 'daily' and not first_daily then
    awarded := 0;
  end if;
  -- Caps per run and per UTC day; the per-account lock above makes the daily sum exact.
  select c.xp_per_run_max, c.xp_per_day_max into run_cap, day_cap from public.account_progress_config c;
  if not found then
    raise exception 'account progress config missing';
  end if;
  select coalesce(sum(x.xp), 0) into earned_today
  from public.verified_run_xp x
  where x.user_id = run_row.user_id and x.awarded_at >= (today::timestamp at time zone 'utc');
  awarded := least(awarded, run_cap, greatest(0, day_cap - earned_today))::integer;

  insert into public.verified_run_xp (run_id, user_id, xp)
  values (run_row.id, run_row.user_id, awarded)
  on conflict (run_id) do nothing
  returning run_id into stored;
  if stored is null then
    select x.xp into awarded from public.verified_run_xp x where x.run_id = run_row.id;
    return awarded;
  end if;

  update public.account_stats s
  set games = s.games + 1,
      correct = s.correct + run_row.correct,
      answers = s.answers + run_row.total_questions,
      answer_ms = s.answer_ms + session_row.answer_ms_total,
      best_score = greatest(s.best_score, run_row.score),
      best_combo = greatest(s.best_combo, run_row.best_combo),
      perfect_runs = s.perfect_runs + case when wrong = 0 and run_row.correct >= 10 then 1 else 0 end,
      daily_runs = s.daily_runs + case when first_daily then 1 else 0 end,
      last_daily_date = case when run_row.mode = 'daily' then run_row.daily_date else s.last_daily_date end,
      day_streak = case
        when s.last_play_date = today then s.day_streak
        when s.last_play_date = today - 1 then s.day_streak + 1
        else 1
      end,
      best_day_streak = greatest(s.best_day_streak, case
        when s.last_play_date = today then s.day_streak
        when s.last_play_date = today - 1 then s.day_streak + 1
        else 1
      end),
      last_play_date = today,
      updated_at = now()
  where s.user_id = run_row.user_id
  returning s.* into stats;

  -- Per-country progress from the server-built question list and the server-verified answers.
  insert into public.account_country_stats as c (user_id, iso, continent, seen, correct, last_correct, last_seen_at)
  select run_row.user_id, a.iso, a.continent, count(*)::integer,
         (count(*) filter (where a.ok))::integer,
         (array_agg(a.ok order by a.ord desc))[1],
         now()
  from (
    select q.value ->> 'answerIso' as iso, q.value ->> 'continent' as continent, q.ord,
           coalesce(session_row.answer_log -> (q.ord::integer - 1) -> 'result' ->> 'correct' = 'true', false) as ok
    from jsonb_array_elements(session_row.question_set) with ordinality as q(value, ord)
    where q.ord <= session_row.current_index
  ) a
  group by a.iso, a.continent
  on conflict (user_id, iso) do update
  set seen = c.seen + excluded.seen,
      correct = c.correct + excluded.correct,
      last_correct = excluded.last_correct,
      continent = excluded.continent,
      last_seen_at = excluded.last_seen_at;

  key := run_row.mode || ':' || coalesce(run_row.continent, '') || ':'
    || case when run_row.mode = 'time' then coalesce(session_row.config ->> 'duration', '') else '' end || ':'
    || case when run_row.mode = 'daily' then '' else run_row.difficulty end;
  insert into public.account_mode_bests as m (user_id, mode_key, mode, difficulty, runs, questions, correct, best_score, best_correct, best_combo, updated_at)
  values (run_row.user_id, key, run_row.mode, run_row.difficulty, 1, run_row.total_questions, run_row.correct,
          run_row.score, run_row.correct, run_row.best_combo, now())
  on conflict (user_id, mode_key) do update
  set runs = m.runs + 1,
      questions = m.questions + excluded.questions,
      correct = m.correct + excluded.correct,
      best_score = greatest(m.best_score, excluded.best_score),
      best_correct = greatest(m.best_correct, excluded.best_correct),
      best_combo = greatest(m.best_combo, excluded.best_combo),
      updated_at = excluded.updated_at;

  select count(*)::integer into known
  from public.account_country_stats c
  where c.user_id = run_row.user_id and c.correct > 0;

  insert into public.account_achievements (user_id, achievement_id, run_id)
  select run_row.user_id, a.id, run_row.id
  from (values
    ('first', stats.games >= 1),
    ('q100', stats.answers >= 100),
    ('q1000', stats.answers >= 1000),
    ('streak10', stats.best_combo >= 10),
    ('streak25', stats.best_combo >= 25),
    ('perfect', wrong = 0 and run_row.correct >= 10),
    ('known25', known >= 25),
    ('known100', known >= 100),
    ('daily', stats.daily_runs >= 1),
    ('dayStreak3', stats.day_streak >= 3),
    ('dayStreak7', stats.day_streak >= 7),
    ('expert', run_row.difficulty = 'expert' and run_row.correct >= 10),
    ('score5000', stats.best_score >= 5000)
  ) as a(id, ok)
  where a.ok
  on conflict (user_id, achievement_id) do nothing;

  return awarded;
end;
$$;

revoke all on function public.award_verified_run_xp(uuid) from public, anon, authenticated;
grant execute on function public.award_verified_run_xp(uuid) to service_role;

-- The caller's own progress. Regular accounts only; a new account gets Level 1 and 0 XP.
create function public.get_my_account_progress() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  stats public.account_stats%rowtype;
  total bigint;
  lvl record;
  earned_today bigint;
  run_cap integer;
  day_cap integer;
  today date := (now() at time zone 'utc')::date;
begin
  if actor is null or not exists (
    select 1 from auth.users u where u.id = actor and u.is_anonymous = false
  ) then
    raise exception 'Ein reguläres Konto ist erforderlich.' using errcode = '42501';
  end if;

  select coalesce(sum(x.xp), 0), coalesce(sum(x.xp) filter (where x.awarded_at >= (today::timestamp at time zone 'utc')), 0)
  into total, earned_today
  from public.verified_run_xp x where x.user_id = actor;
  select c.xp_per_run_max, c.xp_per_day_max into run_cap, day_cap from public.account_progress_config c;
  select * into lvl from public.account_level_info(total);
  select s.* into stats from public.account_stats s where s.user_id = actor;

  return jsonb_build_object(
    'xp', total,
    'level', lvl.level,
    'levelXp', lvl.level_xp,
    'levelNeed', lvl.level_need,
    'xpToday', earned_today,
    'xpDayLimit', day_cap,
    'xpRunLimit', run_cap,
    'games', coalesce(stats.games, 0),
    'correct', coalesce(stats.correct, 0),
    'answers', coalesce(stats.answers, 0),
    'answerMs', coalesce(stats.answer_ms, 0),
    'bestScore', coalesce(stats.best_score, 0),
    'bestCombo', coalesce(stats.best_combo, 0),
    'perfectRuns', coalesce(stats.perfect_runs, 0),
    'dailyRuns', coalesce(stats.daily_runs, 0),
    'dayStreak', case when stats.last_play_date >= today - 1 then stats.day_streak else 0 end,
    'bestDayStreak', coalesce(stats.best_day_streak, 0),
    'lastPlayDate', stats.last_play_date,
    'dailyDoneToday', coalesce(stats.last_daily_date = today, false),
    'today', today,
    'countries', coalesce((
      select jsonb_agg(jsonb_build_object('iso', c.iso, 'continent', c.continent, 'seen', c.seen, 'correct', c.correct, 'lastCorrect', c.last_correct) order by c.iso)
      from public.account_country_stats c where c.user_id = actor
    ), '[]'::jsonb),
    'modes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', m.mode_key, 'mode', m.mode, 'difficulty', m.difficulty, 'runs', m.runs,
        'questions', m.questions, 'correct', m.correct,
        'bestScore', m.best_score, 'bestCorrect', m.best_correct, 'bestCombo', m.best_combo
      ) order by m.mode_key)
      from public.account_mode_bests m where m.user_id = actor
    ), '[]'::jsonb),
    'achievements', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.achievement_id, 'runId', a.run_id, 'unlockedAt', a.unlocked_at) order by a.unlocked_at, a.achievement_id)
      from public.account_achievements a where a.user_id = actor
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_my_account_progress() from public, anon;
grant execute on function public.get_my_account_progress() to authenticated;

-- The caller's own counted runs (only runs that went through the award), newest first.
create function public.get_my_run_history(p_limit integer, p_before timestamptz)
returns table (
  run_id uuid, mode text, continent text, difficulty text, score bigint, correct integer,
  total_questions integer, best_combo integer, duration_ms integer, avg_answer_ms integer, daily_date date,
  submitted_at timestamptz, xp integer
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not exists (
    select 1 from auth.users u where u.id = actor and u.is_anonymous = false
  ) then
    raise exception 'Ein reguläres Konto ist erforderlich.' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'invalid history limit' using errcode = '22023';
  end if;

  return query
  select r.id, r.mode, r.continent, r.difficulty, r.score, r.correct, r.total_questions, r.best_combo,
         r.duration_ms, r.avg_answer_ms, r.daily_date, r.submitted_at, x.xp
  from public.game_runs r
  join public.verified_run_xp x on x.run_id = r.id and x.user_id = actor
  where r.user_id = actor
    and (p_before is null or r.submitted_at < p_before)
  order by r.submitted_at desc, r.id desc
  limit p_limit;
end;
$$;

revoke all on function public.get_my_run_history(integer, timestamptz) from public, anon;
grant execute on function public.get_my_run_history(integer, timestamptz) to authenticated;
