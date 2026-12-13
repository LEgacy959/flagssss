-- Cloud leaderboard: read-only ranking from server-verified data only.
--
-- get_leaderboard_page stays revoked (20261212130000): it allowed a username
-- prefix search and ignored friendship blocks. These replacements:
--   * require a signed-in, non-anonymous caller,
--   * have no search parameter (no username enumeration),
--   * hide players that blocked the caller or that the caller blocked,
--   * never list anonymous (guest) accounts,
--   * read only leaderboard_entries (filled by the trigger on verified
--     game_runs) or verified game_runs; nothing the client sends is used.
-- The weekly scope is computed from verified game_runs of the current UTC
-- week (Monday start), so no trigger or table change is needed.

do $$
begin
  if to_regclass('public.leaderboard_entries') is null
    or to_regclass('public.game_runs') is null
    or to_regclass('public.friend_blocks') is null
    or to_regclass('public.profiles') is null then
    raise exception 'cloud leaderboard requires leaderboard_entries, game_runs, profiles and friend_blocks';
  end if;
end;
$$;

-- Internal: the full ranking of one partition as seen by one viewer. Not callable by clients.
create or replace function public.cloud_leaderboard_ranked(p_viewer uuid, p_scope text, p_scope_key text)
returns table (
  rank bigint, user_id uuid, username text, avatar_key text, avatar_path text,
  best_score bigint, total_points bigint, games_played bigint, accuracy numeric
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  current_day text := (now() at time zone 'utc')::date::text;
  current_week text := date_trunc('week', now() at time zone 'utc')::date::text;
begin
  if p_viewer is null or p_scope is null or p_scope_key is null
    or p_scope not in ('overall', 'mode', 'continent', 'daily', 'weekly')
    or (p_scope = 'overall' and p_scope_key <> '')
    or (p_scope = 'mode' and p_scope_key not in ('world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily'))
    or (p_scope = 'continent' and p_scope_key not in ('EU', 'AS', 'AF', 'NA', 'SA', 'OC'))
    or (p_scope = 'daily' and p_scope_key <> current_day)
    or (p_scope = 'weekly' and p_scope_key <> current_week) then
    raise exception 'invalid leaderboard partition';
  end if;

  return query
  with source as (
    select entry.user_id, entry.best_score, entry.total_points, entry.games_played,
      entry.total_correct, entry.total_answers
    from public.leaderboard_entries entry
    where p_scope <> 'weekly' and entry.scope = p_scope and entry.scope_key = p_scope_key
    union all
    select run.user_id, max(run.score), sum(run.score)::bigint, count(*),
      sum(run.correct)::bigint, sum(run.total_questions)::bigint
    from public.game_runs run
    where p_scope = 'weekly' and run.verified
      and run.submitted_at >= (p_scope_key::date)::timestamp at time zone 'utc'
    group by run.user_id
  ), visible as (
    select source.*, profile.username, profile.avatar_key, profile.avatar_path
    from source
    join public.profiles profile on profile.id = source.user_id
    join auth.users account on account.id = source.user_id and account.is_anonymous = false
    where not exists (
      select 1 from public.friend_blocks block
      where (block.blocker = p_viewer and block.blocked = source.user_id)
         or (block.blocker = source.user_id and block.blocked = p_viewer)
    )
  )
  select
    row_number() over (
      order by
        case when p_scope in ('overall', 'weekly') then visible.total_points else visible.best_score end desc,
        visible.best_score desc, visible.total_points desc, visible.games_played desc, visible.user_id
    ),
    visible.user_id, visible.username, visible.avatar_key, visible.avatar_path,
    visible.best_score, visible.total_points, visible.games_played,
    case when visible.total_answers = 0 then 0::numeric
      else round(visible.total_correct::numeric / visible.total_answers, 4) end
  from visible;
end;
$$;

revoke all on function public.cloud_leaderboard_ranked(uuid, text, text) from public, anon, authenticated, service_role;

-- One page of the ranking for the signed-in caller.
create or replace function public.get_cloud_leaderboard(p_scope text, p_scope_key text, p_limit integer, p_offset integer)
returns table (
  rank bigint, user_id uuid, username text, avatar_key text, avatar_path text,
  best_score bigint, total_points bigint, games_played bigint, accuracy numeric, is_me boolean
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  viewer uuid := auth.uid();
begin
  if viewer is null or not exists (select 1 from auth.users u where u.id = viewer and u.is_anonymous = false) then
    raise exception 'Ein reguläres Konto ist erforderlich.' using errcode = '42501';
  end if;
  if p_limit is null or p_offset is null or p_limit not between 1 and 50 or p_offset not between 0 and 10000 then
    raise exception 'invalid leaderboard pagination';
  end if;
  return query
  select ranked.rank, ranked.user_id, ranked.username, ranked.avatar_key, ranked.avatar_path,
    ranked.best_score, ranked.total_points, ranked.games_played, ranked.accuracy, ranked.user_id = viewer
  from public.cloud_leaderboard_ranked(viewer, p_scope, p_scope_key) ranked
  order by ranked.rank
  limit p_limit offset p_offset;
end;
$$;

-- The caller's own row in the same ranking, or no row without verified runs.
create or replace function public.get_my_cloud_leaderboard_rank(p_scope text, p_scope_key text)
returns table (rank bigint, best_score bigint, total_points bigint, games_played bigint, accuracy numeric)
language plpgsql stable security definer set search_path = ''
as $$
declare
  viewer uuid := auth.uid();
begin
  if viewer is null or not exists (select 1 from auth.users u where u.id = viewer and u.is_anonymous = false) then
    raise exception 'Ein reguläres Konto ist erforderlich.' using errcode = '42501';
  end if;
  return query
  select ranked.rank, ranked.best_score, ranked.total_points, ranked.games_played, ranked.accuracy
  from public.cloud_leaderboard_ranked(viewer, p_scope, p_scope_key) ranked
  where ranked.user_id = viewer;
end;
$$;

revoke all on function public.get_cloud_leaderboard(text, text, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_my_cloud_leaderboard_rank(text, text) from public, anon, authenticated, service_role;
grant execute on function public.get_cloud_leaderboard(text, text, integer, integer) to authenticated;
grant execute on function public.get_my_cloud_leaderboard_rank(text, text) to authenticated;
