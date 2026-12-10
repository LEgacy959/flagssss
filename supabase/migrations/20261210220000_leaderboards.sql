create table public.leaderboard_entries (
  scope text not null check (scope in ('overall', 'mode', 'continent', 'daily')),
  scope_key text not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  best_score bigint not null default 0 check (best_score >= 0),
  total_points bigint not null default 0 check (total_points >= 0),
  games_played bigint not null default 0 check (games_played >= 0),
  total_correct bigint not null default 0 check (total_correct >= 0),
  total_answers bigint not null default 0 check (total_answers >= total_correct),
  updated_at timestamptz not null default now(),
  primary key (scope, scope_key, user_id),
  check (
    (scope = 'overall' and scope_key = '')
    or (scope = 'mode' and scope_key in ('world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily'))
    or (scope = 'continent' and scope_key in ('EU', 'AS', 'AF', 'NA', 'SA', 'OC'))
    or (scope = 'daily' and scope_key ~ '^\d{4}-\d{2}-\d{2}$')
  )
);

create index leaderboard_entries_rank_idx
  on public.leaderboard_entries (scope, scope_key, total_points desc, best_score desc, games_played desc, user_id);

alter table public.leaderboard_entries enable row level security;
revoke all on public.leaderboard_entries from public, anon, authenticated;
grant all on public.leaderboard_entries to service_role;

create or replace function public.use_game_hint(
  p_run_id uuid,
  p_user_id uuid,
  p_answer_index integer,
  p_max_hints integer
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  session_row public.run_sessions%rowtype;
  next_hint integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;
  if p_max_hints not between 0 and 3 then raise exception 'invalid hint limit'; end if;

  select rs.* into session_row
  from public.run_sessions rs
  where rs.id = p_run_id and rs.user_id = p_user_id
  for update;
  if not found or session_row.status <> 'started' or session_row.expires_at <= now() then
    raise exception 'run session expired';
  end if;
  if session_row.current_index <> p_answer_index then raise exception 'unexpected question index'; end if;
  if not session_row.question_issued then raise exception 'question not issued'; end if;
  if session_row.hint_count >= p_max_hints then raise exception 'hint limit reached'; end if;

  next_hint := session_row.hint_count + 1;
  update public.run_sessions set hint_count = next_hint where id = p_run_id;
  return next_hint;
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

revoke all on function public.use_game_hint(uuid, uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.record_game_answer(uuid, uuid, integer, jsonb, jsonb, boolean, bigint, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.issue_game_question(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.use_game_hint(uuid, uuid, integer, integer) to service_role;
grant execute on function public.record_game_answer(uuid, uuid, integer, jsonb, jsonb, boolean, bigint, integer, integer, integer) to service_role;
grant execute on function public.issue_game_question(uuid, uuid, integer) to service_role;

create or replace function public.aggregate_verified_game_run()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  day_key text;
begin
  if new.verified is distinct from true then
    return new;
  end if;

  insert into public.leaderboard_entries (
    scope, scope_key, user_id, best_score, total_points, games_played, total_correct, total_answers
  )
  values ('overall', '', new.user_id, new.score, new.score, 1, new.correct, new.total_questions)
  on conflict (scope, scope_key, user_id) do update
  set best_score = greatest(public.leaderboard_entries.best_score, excluded.best_score),
      total_points = public.leaderboard_entries.total_points + excluded.total_points,
      games_played = public.leaderboard_entries.games_played + 1,
      total_correct = public.leaderboard_entries.total_correct + excluded.total_correct,
      total_answers = public.leaderboard_entries.total_answers + excluded.total_answers,
      updated_at = now();

  insert into public.leaderboard_entries (
    scope, scope_key, user_id, best_score, total_points, games_played, total_correct, total_answers
  )
  values ('mode', new.mode, new.user_id, new.score, new.score, 1, new.correct, new.total_questions)
  on conflict (scope, scope_key, user_id) do update
  set best_score = greatest(public.leaderboard_entries.best_score, excluded.best_score),
      total_points = public.leaderboard_entries.total_points + excluded.total_points,
      games_played = public.leaderboard_entries.games_played + 1,
      total_correct = public.leaderboard_entries.total_correct + excluded.total_correct,
      total_answers = public.leaderboard_entries.total_answers + excluded.total_answers,
      updated_at = now();

  if new.mode = 'continent' and new.continent is not null then
    insert into public.leaderboard_entries (
      scope, scope_key, user_id, best_score, total_points, games_played, total_correct, total_answers
    )
    values ('continent', new.continent, new.user_id, new.score, new.score, 1, new.correct, new.total_questions)
    on conflict (scope, scope_key, user_id) do update
    set best_score = greatest(public.leaderboard_entries.best_score, excluded.best_score),
        total_points = public.leaderboard_entries.total_points + excluded.total_points,
        games_played = public.leaderboard_entries.games_played + 1,
        total_correct = public.leaderboard_entries.total_correct + excluded.total_correct,
        total_answers = public.leaderboard_entries.total_answers + excluded.total_answers,
        updated_at = now();
  end if;

  if new.mode = 'daily' then
    day_key := new.daily_date::text;
    insert into public.leaderboard_entries (
      scope, scope_key, user_id, best_score, total_points, games_played, total_correct, total_answers
    )
    values ('daily', day_key, new.user_id, new.score, new.score, 1, new.correct, new.total_questions)
    on conflict (scope, scope_key, user_id) do update
    set best_score = greatest(public.leaderboard_entries.best_score, excluded.best_score),
        total_points = public.leaderboard_entries.total_points + excluded.total_points,
        games_played = public.leaderboard_entries.games_played + 1,
        total_correct = public.leaderboard_entries.total_correct + excluded.total_correct,
        total_answers = public.leaderboard_entries.total_answers + excluded.total_answers,
        updated_at = now();
  end if;
  return new;
end;
$$;

create trigger aggregate_verified_game_run_after_insert
  after insert on public.game_runs
  for each row execute procedure public.aggregate_verified_game_run();

revoke all on function public.aggregate_verified_game_run() from public, anon, authenticated;

create or replace function public.get_leaderboard_page(
  p_scope text,
  p_scope_key text default '',
  p_search text default '',
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (
  rank bigint,
  user_id uuid,
  username text,
  avatar_key text,
  best_score bigint,
  total_points bigint,
  games_played bigint,
  accuracy numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  search_prefix text := lower(regexp_replace(coalesce(p_search, ''), '[^a-zA-Z0-9_]+', '', 'g'));
  current_day text := (now() at time zone 'utc')::date::text;
begin
  if p_scope is null or p_scope_key is null or p_limit is null or p_offset is null then
    raise exception 'invalid leaderboard request';
  end if;
  if p_scope not in ('overall', 'mode', 'continent', 'daily') then
    raise exception 'invalid leaderboard scope';
  end if;
  if (p_scope = 'overall' and p_scope_key <> '')
    or (p_scope = 'mode' and p_scope_key not in ('world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily'))
    or (p_scope = 'continent' and p_scope_key not in ('EU', 'AS', 'AF', 'NA', 'SA', 'OC'))
    or (p_scope = 'daily' and p_scope_key <> current_day) then
    raise exception 'invalid leaderboard partition';
  end if;
  if p_limit not between 1 and 50 or p_offset not between 0 and 10000 or length(search_prefix) > 20 then
    raise exception 'invalid leaderboard pagination';
  end if;

  return query
  with ranked as (
    select
      row_number() over (
        order by
          case when p_scope = 'overall' then entry.total_points else entry.best_score end desc,
          entry.best_score desc,
          entry.total_points desc,
          entry.games_played desc,
          entry.user_id
      ) as player_rank,
      entry.user_id,
      profile.username,
      profile.avatar_key,
      entry.best_score,
      entry.total_points,
      entry.games_played,
      case when entry.total_answers = 0 then 0::numeric
        else round(entry.total_correct::numeric / entry.total_answers, 4)
      end as player_accuracy
    from public.leaderboard_entries entry
    join public.profiles profile on profile.id = entry.user_id
    where entry.scope = p_scope and entry.scope_key = p_scope_key
  )
  select ranked.player_rank, ranked.user_id, ranked.username, ranked.avatar_key,
    ranked.best_score, ranked.total_points, ranked.games_played, ranked.player_accuracy
  from ranked
  where search_prefix = '' or lower(ranked.username) like search_prefix || '%'
  order by ranked.player_rank
  limit p_limit offset p_offset;
end;
$$;

create or replace function public.get_my_leaderboard_rank(p_scope text, p_scope_key text default '')
returns table (rank bigint, best_score bigint, total_points bigint, games_played bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_day text := (now() at time zone 'utc')::date::text;
  my_entry public.leaderboard_entries%rowtype;
  my_rank bigint;
begin
  if auth.uid() is null then
    raise exception 'authentication required';
  end if;
  if p_scope is null or p_scope_key is null
    or p_scope not in ('overall', 'mode', 'continent', 'daily')
    or (p_scope = 'overall' and p_scope_key <> '')
    or (p_scope = 'mode' and p_scope_key not in ('world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily'))
    or (p_scope = 'continent' and p_scope_key not in ('EU', 'AS', 'AF', 'NA', 'SA', 'OC'))
    or (p_scope = 'daily' and p_scope_key <> current_day) then
    raise exception 'invalid leaderboard partition';
  end if;

  select entry.* into my_entry
  from public.leaderboard_entries entry
  where entry.scope = p_scope and entry.scope_key = p_scope_key and entry.user_id = auth.uid();
  if not found then return; end if;

  select count(*) + 1 into my_rank
  from public.leaderboard_entries entry
  where entry.scope = p_scope and entry.scope_key = p_scope_key
    and (
      case when p_scope = 'overall' then entry.total_points else entry.best_score end
        > case when p_scope = 'overall' then my_entry.total_points else my_entry.best_score end
      or (
        case when p_scope = 'overall' then entry.total_points else entry.best_score end
          = case when p_scope = 'overall' then my_entry.total_points else my_entry.best_score end
        and (
          entry.best_score > my_entry.best_score
          or (entry.best_score = my_entry.best_score and entry.total_points > my_entry.total_points)
          or (entry.best_score = my_entry.best_score and entry.total_points = my_entry.total_points and entry.games_played > my_entry.games_played)
          or (entry.best_score = my_entry.best_score and entry.total_points = my_entry.total_points and entry.games_played = my_entry.games_played and entry.user_id < my_entry.user_id)
        )
      )
    );
  return query select my_rank, my_entry.best_score, my_entry.total_points, my_entry.games_played;
end;
$$;

revoke all on function public.get_leaderboard_page(text, text, text, integer, integer) from public;
revoke all on function public.get_my_leaderboard_rank(text, text) from public;
grant execute on function public.get_leaderboard_page(text, text, text, integer, integer) to anon, authenticated;
grant execute on function public.get_my_leaderboard_rank(text, text) to authenticated;
