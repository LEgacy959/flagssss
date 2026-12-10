create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null check (username ~ '^[a-z0-9_]{3,20}$'),
  avatar_key text not null default 'indigo'
    check (avatar_key in ('indigo', 'sky', 'emerald', 'amber', 'rose', 'violet')),
  created_at timestamptz not null default now()
);

create unique index profiles_username_lower_idx on public.profiles (lower(username));

create table public.profile_stats (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  games_played bigint not null default 0 check (games_played >= 0),
  total_points bigint not null default 0 check (total_points >= 0),
  best_score bigint not null default 0 check (best_score >= 0),
  total_correct bigint not null default 0 check (total_correct >= 0),
  total_answers bigint not null default 0 check (total_answers >= total_correct),
  countries_played text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table public.run_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  client_run_id uuid not null,
  config jsonb not null,
  question_set jsonb not null check (jsonb_typeof(question_set) = 'array'),
  status text not null default 'started' check (status in ('started', 'submitted', 'expired')),
  current_index integer not null default 0 check (current_index between 0 and 500),
  current_combo integer not null default 0 check (current_combo between 0 and 500),
  score_total bigint not null default 0 check (score_total between 0 and 1000000),
  correct_total integer not null default 0 check (correct_total between 0 and 500),
  best_combo integer not null default 0 check (best_combo between 0 and 500),
  answer_ms_total bigint not null default 0 check (answer_ms_total between 0 and 7200000000),
  hint_count integer not null default 0 check (hint_count between 0 and 3),
  answer_log jsonb not null default '[]' check (jsonb_typeof(answer_log) = 'array'),
  question_started_at timestamptz not null default now(),
  question_issued boolean not null default true,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  submitted_at timestamptz,
  unique (user_id, client_run_id)
);

create index run_sessions_user_created_idx on public.run_sessions (user_id, created_at desc);

create table public.game_runs (
  id uuid primary key references public.run_sessions (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  client_run_id uuid not null,
  mode text not null check (mode in ('world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily')),
  continent text check (continent is null or continent in ('EU', 'AS', 'AF', 'NA', 'SA', 'OC')),
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard', 'expert')),
  score bigint not null check (score between 0 and 1000000),
  correct integer not null check (correct >= 0),
  total_questions integer not null check (total_questions between 1 and 500 and correct <= total_questions),
  best_combo integer not null check (best_combo >= 0),
  duration_ms integer not null check (duration_ms between 1 and 7200000),
  avg_answer_ms integer not null check (avg_answer_ms >= 0),
  countries_played text[] not null default '{}',
  daily_date date,
  verified boolean not null default true,
  submitted_at timestamptz not null default now(),
  unique (user_id, client_run_id),
  check ((mode = 'daily' and daily_date is not null) or (mode <> 'daily' and daily_date is null))
);

create index game_runs_user_history_idx on public.game_runs (user_id, submitted_at desc);
create index game_runs_mode_rank_idx on public.game_runs (mode, score desc, submitted_at desc) where verified;
create index game_runs_daily_rank_idx on public.game_runs (daily_date, score desc, submitted_at desc) where verified and mode = 'daily';
create index game_runs_continent_rank_idx on public.game_runs (continent, score desc, submitted_at desc) where verified;
create index profile_stats_points_rank_idx on public.profile_stats (total_points desc, best_score desc) where games_played > 0;

create table public.legacy_imports (
  user_id uuid not null references public.profiles (id) on delete cascade,
  migration_id text not null check (migration_id ~ '^[a-f0-9]{64}$'),
  imported_data jsonb not null check (jsonb_typeof(imported_data) = 'object'),
  created_at timestamptz not null default now(),
  primary key (user_id, migration_id)
);
create index legacy_imports_user_created_idx on public.legacy_imports (user_id, created_at desc);

alter table public.profiles enable row level security;
alter table public.profile_stats enable row level security;
alter table public.run_sessions enable row level security;
alter table public.game_runs enable row level security;
alter table public.legacy_imports enable row level security;

create policy "Public profiles are readable" on public.profiles
  for select to anon, authenticated using (true);
create policy "Users can update their own public profile" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy "Users can read their own profile statistics" on public.profile_stats
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users can read their own game history" on public.game_runs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users can read their own legacy import" on public.legacy_imports
  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.profiles, public.profile_stats, public.run_sessions, public.game_runs, public.legacy_imports from anon, authenticated;
grant select on public.profiles to anon, authenticated;
grant select on public.profile_stats to authenticated;
grant update (username, avatar_key) on public.profiles to authenticated;
grant select on public.game_runs, public.legacy_imports to authenticated;

create view public.public_profiles as
select
  p.id,
  p.username,
  p.avatar_key,
  p.created_at,
  s.games_played,
  s.total_points,
  s.best_score,
  s.total_correct,
  s.total_answers,
  case when s.total_answers = 0 then 0 else round(s.total_correct::numeric / s.total_answers, 4) end as accuracy,
  cardinality(s.countries_played) as countries_played
from public.profiles p
join public.profile_stats s on s.user_id = p.id;

grant select on public.public_profiles to anon, authenticated;

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  generated_username text := 'player_' || left(replace(new.id::text, '-', ''), 12);
begin
  insert into public.profiles (id, username)
  values (new.id, generated_username);
  insert into public.profile_stats (user_id)
  values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.create_profile_for_new_user();

create or replace function public.create_game_run(
  p_user_id uuid,
  p_client_run_id uuid,
  p_config jsonb,
  p_question_set jsonb,
  p_expires_at timestamptz
)
returns table (id uuid, question_set jsonb, created_at timestamptz, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.run_sessions%rowtype;
  new_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;
  if p_user_id is null or p_client_run_id is null
    or jsonb_typeof(p_config) <> 'object'
    or jsonb_typeof(p_question_set) <> 'array'
    or jsonb_array_length(p_question_set) not between 1 and 500
    or p_expires_at <= now()
    or p_expires_at > now() + interval '2 hours 15 minutes' then
    raise exception 'invalid run session';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  select rs.* into existing
  from public.run_sessions rs
  where rs.user_id = p_user_id and rs.client_run_id = p_client_run_id;
  if found then
    if existing.status <> 'started' or existing.expires_at <= now() then
      raise exception 'run id already used';
    end if;
    return query select existing.id, existing.question_set, existing.created_at, existing.expires_at;
    return;
  end if;

  if (select count(*) from public.run_sessions rs
      where rs.user_id = p_user_id and rs.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'run start rate limit exceeded';
  end if;

  insert into public.run_sessions (user_id, client_run_id, config, question_set, expires_at)
  values (p_user_id, p_client_run_id, p_config, p_question_set, p_expires_at)
  returning run_sessions.id into new_id;

  return query
  select rs.id, rs.question_set, rs.created_at, rs.expires_at
  from public.run_sessions rs where rs.id = new_id;
end;
$$;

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
    or p_avg_answer_ms <> case when session_row.current_index = 0 then 0 else round(session_row.answer_ms_total::numeric / session_row.current_index)::integer end then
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

  return query select run_row.id, run_row.submitted_at, run_row.score, run_row.correct, run_row.total_questions, run_row.duration_ms;
end;
$$;

revoke all on function public.create_game_run(uuid, uuid, jsonb, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.finalize_game_run(uuid, uuid, text, text, text, bigint, integer, integer, integer, integer, integer, text[], date) from public, anon, authenticated;
grant execute on function public.create_game_run(uuid, uuid, jsonb, jsonb, timestamptz) to service_role;
grant execute on function public.finalize_game_run(uuid, uuid, text, text, text, bigint, integer, integer, integer, integer, integer, text[], date) to service_role;
