-- Geo Challenge solo mode: one member plays alone against the location pool of the duel mode.
-- Purely additive. No existing table, function, trigger or grant is changed, so duels keep their exact behaviour.
-- Reused from 20261228120000_geo_challenge.sql: geo_actor (account and active membership), geo_consume_limit,
-- geo_valid_settings, geo_distance_km, geo_points (scoring formula) and geo_locations.
-- Separate tables, because the duel functions all assume two players (second guess ends a round, forfeits, wins) and
-- because duel and solo statistics must not mix. Nothing here touches runs, XP, levels or leaderboards.
-- Like all geo_* tables: RLS without policies and no client grants; access only through the RPCs below.

do $$
begin
  if to_regclass('public.geo_locations') is null or to_regprocedure('public.geo_actor()') is null
    or to_regprocedure('public.geo_consume_limit(uuid,text,integer,interval)') is null
    or to_regprocedure('public.geo_points(double precision)') is null
    or to_regprocedure('public.geo_distance_km(double precision,double precision,double precision,double precision)') is null
    or to_regprocedure('public.geo_valid_settings(text,integer,text[],integer,integer)') is null then
    raise exception 'Geo solo mode requires migration 20261228120000_geo_challenge';
  end if;
  if to_regclass('public.geo_solo_games') is not null then
    raise exception 'Geo solo mode is already installed';
  end if;
end;
$$;

create table public.geo_solo_games (
  id uuid primary key default gen_random_uuid(),
  -- Solo games belong to exactly one account and are deleted with it.
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider in ('google', 'mock')),
  mode text not null check (mode in ('move', 'no_move', 'nmpz')),
  round_count integer not null check (round_count in (3, 5, 10, 15, 25)),
  continents text[] not null check (
    cardinality(continents) between 1 and 6
    and continents <@ array['EU', 'AS', 'AF', 'NA', 'SA', 'OC']::text[]
  ),
  guess_seconds integer check (guess_seconds in (30, 60, 120, 180, 300)),
  status text not null default 'running' check (status in ('running', 'finished', 'aborted')),
  current_round integer not null default 1 check (current_round between 1 and round_count),
  -- Client-generated ID of the create request, see geo_solo_create.
  create_request uuid,
  created_at timestamptz not null default clock_timestamp(),
  started_at timestamptz not null, -- start of round 1
  finished_at timestamptz,         -- end of the last round, or time of the abort
  check ((status = 'running') = (finished_at is null))
);
create index geo_solo_games_user on public.geo_solo_games (user_id, created_at desc);
create unique index geo_solo_games_one_running on public.geo_solo_games (user_id) where status = 'running';
create unique index geo_solo_games_create_request on public.geo_solo_games (user_id, create_request) where create_request is not null;

create table public.geo_solo_rounds (
  game_id uuid not null references public.geo_solo_games(id) on delete cascade,
  round_no integer not null check (round_no >= 1),
  location_id uuid not null references public.geo_locations(id),
  starts_at timestamptz, -- null until the player moves on to this round
  deadline timestamptz,  -- null = unlimited
  guess_lat double precision check (guess_lat between -90 and 90),
  guess_lng double precision check (guess_lng between -180 and 180),
  guessed_at timestamptz,
  distance_km double precision check (distance_km >= 0),
  points integer check (points between 0 and 5000),
  ended_at timestamptz,
  scored_at timestamptz,
  primary key (game_id, round_no),
  unique (game_id, location_id),
  check (num_nulls(guess_lat, guess_lng, guessed_at, distance_km) in (0, 4)),
  check ((scored_at is null) = (points is null))
);

alter table public.geo_solo_games enable row level security;
alter table public.geo_solo_rounds enable row level security;
revoke all on public.geo_solo_games, public.geo_solo_rounds from public, anon, authenticated, service_role;

-- Scores the current round with 0 points once its time ran out without a guess (one second after the deadline, as in
-- duels). The caller must hold the game row lock. The next round does not start by itself: after a lost connection
-- at most the round being played is lost, and the game waits for the player.
create function public.geo_solo_refresh(p_game uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  g public.geo_solo_games%rowtype;
  r public.geo_solo_rounds%rowtype;
  v_clock timestamptz := clock_timestamp();
begin
  select * into g from public.geo_solo_games where id = p_game;
  if not found or g.status <> 'running' then return; end if;
  select * into r from public.geo_solo_rounds where game_id = p_game and round_no = g.current_round;
  if not found or r.scored_at is not null or r.deadline is null or v_clock < r.deadline + interval '1 second' then
    return;
  end if;
  update public.geo_solo_rounds set points = 0, ended_at = r.deadline, scored_at = v_clock
  where game_id = p_game and round_no = r.round_no;
  if r.round_no >= g.round_count then
    update public.geo_solo_games set status = 'finished', finished_at = r.deadline where id = p_game;
  end if;
end;
$$;

-- Creates and starts a game. p_request: client-generated ID per attempt; a retry after a lost response returns the
-- game the first call created instead of 'busy'.
create function public.geo_solo_create(
  p_provider text, p_mode text, p_rounds integer, p_continents text[], p_guess_seconds integer, p_request uuid default null
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  v_game uuid;
  v_start timestamptz := clock_timestamp() + interval '3 seconds';
  picked integer;
begin
  if not public.geo_consume_limit(actor, 'solo-create', 30, interval '1 hour') then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  if p_provider is null or p_provider not in ('google', 'mock')
    or p_rounds is null or p_rounds not in (3, 5, 10, 15, 25)
    or not coalesce(public.geo_valid_settings(p_mode, p_rounds, p_continents, p_guess_seconds, null), false) then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('geo-solo:' || actor::text, 0));
  if p_request is not null then
    select x.id into v_game from public.geo_solo_games x where x.user_id = actor and x.create_request = p_request;
    if found then
      return jsonb_build_object('status', 'ok', 'game_id', v_game, 'replayed', true);
    end if;
  end if;
  -- An open game whose last round ran out in the meantime is over and must not block a new one.
  select x.id into v_game from public.geo_solo_games x where x.user_id = actor and x.status = 'running' for update;
  if found then
    perform public.geo_solo_refresh(v_game);
    if exists (select 1 from public.geo_solo_games x where x.id = v_game and x.status = 'running') then
      return jsonb_build_object('status', 'busy');
    end if;
  end if;

  insert into public.geo_solo_games (user_id, provider, mode, round_count, continents, guess_seconds, create_request, started_at)
  values (actor, p_provider, p_mode, p_rounds, p_continents, p_guess_seconds, p_request, v_start)
  returning id into v_game;
  insert into public.geo_solo_rounds (game_id, round_no, location_id)
  select v_game, row_number() over (), picked_location.id
  from (
    select l.id from public.geo_locations l
    where l.active and l.provider = p_provider and l.continent = any(p_continents)
    order by random()
    limit p_rounds
  ) picked_location;
  get diagnostics picked = row_count;
  if picked < p_rounds then
    delete from public.geo_solo_games where id = v_game;
    return jsonb_build_object('status', 'not_enough_locations');
  end if;
  update public.geo_solo_rounds set starts_at = v_start, deadline = v_start + make_interval(secs => p_guess_seconds)
  where game_id = v_game and round_no = 1;
  return jsonb_build_object('status', 'ok', 'game_id', v_game);
end;
$$;

create function public.geo_solo_guess(p_game uuid, p_round integer, p_lat double precision, p_lng double precision) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  g public.geo_solo_games%rowtype;
  r public.geo_solo_rounds%rowtype;
  -- Transaction start = arrival at the database; the client cannot influence it and lock waits do not count.
  arrived timestamptz := now();
  v_distance double precision;
begin
  if not public.geo_consume_limit(actor, 'solo-guess', 30, interval '1 minute') then
    return 'rate_limited';
  end if;
  if p_round is null or p_lat is null or p_lng is null or p_lat <> p_lat or p_lng <> p_lng
    or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    return 'invalid';
  end if;
  select * into g from public.geo_solo_games where id = p_game and user_id = actor for update;
  if not found or g.status = 'aborted' then return 'unavailable'; end if;
  select * into r from public.geo_solo_rounds where game_id = p_game and round_no = p_round;
  if not found then return 'invalid'; end if;
  if r.starts_at is null or arrived < r.starts_at then return 'not_started'; end if;
  if r.guessed_at is not null then return 'already_guessed'; end if;
  if r.deadline is not null and arrived >= r.deadline then
    perform public.geo_solo_refresh(p_game);
    return 'too_late';
  end if;

  -- In time. This also replaces a timeout scoring that overtook the guess while it waited for the lock.
  select public.geo_distance_km(p_lat, p_lng, l.lat, l.lng) into strict v_distance
  from public.geo_locations l where l.id = r.location_id;
  update public.geo_solo_rounds set guess_lat = p_lat, guess_lng = p_lng, guessed_at = arrived,
    distance_km = v_distance, points = public.geo_points(v_distance), ended_at = arrived, scored_at = clock_timestamp()
  where game_id = p_game and round_no = p_round;
  if p_round >= g.round_count then
    update public.geo_solo_games set status = 'finished', finished_at = arrived where id = p_game;
  end if;
  return 'ok';
end;
$$;

-- Starts the round after p_round (3 s countdown). Naming the round makes a repeated request harmless.
create function public.geo_solo_next(p_game uuid, p_round integer) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  g public.geo_solo_games%rowtype;
  v_start timestamptz;
begin
  if not public.geo_consume_limit(actor, 'solo-manage', 60, interval '1 minute') then
    return 'rate_limited';
  end if;
  select * into g from public.geo_solo_games where id = p_game and user_id = actor for update;
  if not found then return 'unavailable'; end if;
  perform public.geo_solo_refresh(p_game);
  select * into g from public.geo_solo_games where id = p_game;
  if p_round is null or g.status <> 'running' then return 'unavailable'; end if;
  if g.current_round = p_round + 1 then return 'ok'; end if;
  if g.current_round <> p_round or not exists (
    select 1 from public.geo_solo_rounds r where r.game_id = p_game and r.round_no = p_round and r.scored_at is not null
  ) then
    return 'unavailable';
  end if;
  v_start := clock_timestamp() + interval '3 seconds';
  update public.geo_solo_rounds set starts_at = v_start, deadline = v_start + make_interval(secs => g.guess_seconds)
  where game_id = p_game and round_no = p_round + 1;
  update public.geo_solo_games set current_round = p_round + 1 where id = p_game;
  return 'ok';
end;
$$;

-- Ends a running game early. Aborted games do not count in the statistics.
create function public.geo_solo_leave(p_game uuid) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  g public.geo_solo_games%rowtype;
begin
  if not public.geo_consume_limit(actor, 'solo-manage', 60, interval '1 minute') then
    return 'rate_limited';
  end if;
  select * into g from public.geo_solo_games where id = p_game and user_id = actor for update;
  if not found then return 'unavailable'; end if;
  perform public.geo_solo_refresh(p_game);
  update public.geo_solo_games set status = 'aborted', finished_at = clock_timestamp() where id = p_game and status = 'running';
  return 'ok';
end;
$$;

create function public.geo_solo_state(p_game uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  g public.geo_solo_games%rowtype;
  r public.geo_solo_rounds%rowtype;
  l public.geo_locations%rowtype;
  v_clock timestamptz;
  round_json jsonb;
  results jsonb;
  summary jsonb := null;
begin
  if not public.geo_consume_limit(actor, 'solo-state', 120, interval '1 minute') then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  select * into g from public.geo_solo_games where id = p_game and user_id = actor for update;
  if not found then return jsonb_build_object('status', 'unavailable'); end if;
  perform public.geo_solo_refresh(p_game);
  select * into g from public.geo_solo_games where id = p_game;
  v_clock := clock_timestamp();

  select * into r from public.geo_solo_rounds where game_id = p_game and round_no = g.current_round;
  round_json := jsonb_build_object(
    'round_no', r.round_no, 'starts_at', r.starts_at, 'deadline', r.deadline, 'scored', r.scored_at is not null
  );
  -- As in duels: the scene only while the round is being played, target coordinates only in scored results.
  if g.status = 'running' and v_clock >= r.starts_at and r.scored_at is null then
    select * into l from public.geo_locations where id = r.location_id;
    round_json := round_json || jsonb_build_object('scene', jsonb_build_object('pano_ref', l.pano_ref, 'heading', l.heading, 'pitch', l.pitch));
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'round_no', sr.round_no,
    'continent', loc.continent,
    'target', jsonb_build_object('lat', loc.lat, 'lng', loc.lng),
    'guess', case when sr.guessed_at is null then null else jsonb_build_object('lat', sr.guess_lat, 'lng', sr.guess_lng) end,
    'distance_km', sr.distance_km,
    'points', sr.points
  ) order by sr.round_no), '[]'::jsonb)
  into results
  from public.geo_solo_rounds sr
  join public.geo_locations loc on loc.id = sr.location_id
  where sr.game_id = p_game and sr.scored_at is not null;

  if g.status = 'finished' then
    select jsonb_build_object(
      'points', sum(sr.points),
      'average_points', round(avg(sr.points)),
      'distance_km', sum(sr.distance_km),
      'average_distance_km', avg(sr.distance_km), -- rounds with a guess only
      'missed_rounds', count(*) filter (where sr.guessed_at is null),
      'best_round', (array_agg(sr.round_no order by sr.points desc, sr.distance_km nulls last, sr.round_no))[1],
      'worst_round', (array_agg(sr.round_no order by sr.points, sr.distance_km desc nulls first, sr.round_no desc))[1],
      'duration_seconds', greatest(0, round(extract(epoch from g.finished_at - g.started_at)))
    ) into summary
    from public.geo_solo_rounds sr where sr.game_id = p_game;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'server_now', v_clock,
    'game', jsonb_build_object(
      'id', g.id, 'status', g.status, 'provider', g.provider, 'mode', g.mode, 'round_count', g.round_count,
      'continents', to_jsonb(g.continents), 'guess_seconds', g.guess_seconds, 'current_round', g.current_round
    ),
    'round', round_json,
    'results', results,
    'summary', summary
  );
end;
$$;

create function public.geo_solo_history() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', g.id, 'status', g.status, 'mode', g.mode, 'round_count', g.round_count, 'created_at', g.created_at,
      'points', (select coalesce(sum(r.points), 0) from public.geo_solo_rounds r where r.game_id = g.id)
    ) order by g.created_at desc)
    from (
      select * from public.geo_solo_games x
      where x.user_id = actor and x.status <> 'aborted'
      order by x.created_at desc limit 20
    ) g
  ), '[]'::jsonb);
end;
$$;

-- Statistics over finished solo games only. Rounds without a guess count with 0 points.
create function public.geo_solo_stats() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  result jsonb;
begin
  with games as (
    select g.id, g.mode, g.round_count, sum(r.points) as points
    from public.geo_solo_games g join public.geo_solo_rounds r on r.game_id = g.id
    where g.user_id = actor and g.status = 'finished'
    group by g.id
  ), rounds as (
    select ga.mode, r.points, r.distance_km, l.continent
    from games ga
    join public.geo_solo_rounds r on r.game_id = ga.id
    join public.geo_locations l on l.id = r.location_id
  )
  select jsonb_build_object(
    'games', (select count(*) from games),
    'rounds', (select count(*) from rounds),
    'total_points', (select coalesce(sum(points), 0) from games),
    'average_game_points', (select round(avg(points)) from games),
    'average_round_points', (select round(avg(points)) from rounds),
    'high_score', (select max(points) from games),
    'best_distance_km', (select min(distance_km) from rounds),
    -- Totals of 3 and 25 rounds are not comparable, so the high score is also listed per game length.
    'high_scores', coalesce((
      select jsonb_agg(jsonb_build_object('round_count', x.round_count, 'points', x.points) order by x.round_count)
      from (select round_count, max(points) as points from games group by round_count) x
    ), '[]'::jsonb),
    'by_mode', coalesce((
      select jsonb_agg(jsonb_build_object('mode', x.mode, 'games', x.games, 'average_round_points', (
        select round(avg(r.points)) from rounds r where r.mode = x.mode)) order by x.mode)
      from (select mode, count(*) as games from games group by mode) x
    ), '[]'::jsonb),
    'by_continent', coalesce((
      select jsonb_agg(jsonb_build_object('continent', x.continent, 'rounds', x.rounds, 'average_round_points', x.average) order by x.continent)
      from (select continent, count(*) as rounds, round(avg(points)) as average from rounds group by continent) x
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function public.geo_solo_refresh(uuid),
  public.geo_solo_create(text, text, integer, text[], integer, uuid),
  public.geo_solo_guess(uuid, integer, double precision, double precision),
  public.geo_solo_next(uuid, integer), public.geo_solo_leave(uuid), public.geo_solo_state(uuid),
  public.geo_solo_history(), public.geo_solo_stats()
  from public, anon, authenticated, service_role;
grant execute on function
  public.geo_solo_create(text, text, integer, text[], integer, uuid),
  public.geo_solo_guess(uuid, integer, double precision, double precision),
  public.geo_solo_next(uuid, integer), public.geo_solo_leave(uuid), public.geo_solo_state(uuid),
  public.geo_solo_history(), public.geo_solo_stats()
  to authenticated;
