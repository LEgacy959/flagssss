-- Geo Challenge: private, invite-only location-guessing duels.
-- Fully separate from runs, XP, levels, statistics and leaderboards: no existing table or function is changed. The only
-- addition to an existing table is a delete trigger on public.profiles (geo_forget_profile, see the end of the file).
-- Every table is RLS-enabled with no policies and no client grants (deny by default). Clients only reach the
-- data through the security definer RPCs below, which check auth.uid(), membership and game participation.
-- Policies are deliberately absent: a select policy would let a participant read target coordinates and the
-- opponent's guess before the round is scored.

do $$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'Geo Challenge requires public.profiles';
  end if;
  if to_regclass('public.geo_members') is not null then
    raise exception 'Geo Challenge is already installed';
  end if;
end;
$$;

create table public.geo_settings (
  id boolean primary key default true check (id),
  invitations_enabled boolean not null default true,
  updated_at timestamptz not null default clock_timestamp()
);
insert into public.geo_settings (id) values (true);

create table public.geo_members (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  status text not null default 'active' check (status in ('active', 'removed', 'banned')),
  invited_by uuid references public.profiles(id) on delete set null,
  joined_at timestamptz not null default clock_timestamp(),
  changed_at timestamptz not null default clock_timestamp(),
  check (role = 'member' or status = 'active')
);
create unique index geo_members_single_owner on public.geo_members ((true)) where role = 'owner';

create table public.geo_invitations (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  used_by uuid references public.profiles(id) on delete set null,
  used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id) on delete set null,
  check (expires_at > created_at),
  check ((used_at is null) = (used_by is null) or used_by is null)
);
create index geo_invitations_created_by on public.geo_invitations (created_by, created_at desc);

create table public.geo_action_limits (
  user_id uuid not null references public.profiles(id) on delete cascade,
  bucket text not null,
  window_start timestamptz not null,
  request_count integer not null check (request_count > 0),
  primary key (user_id, bucket)
);

create table public.geo_locations (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('google', 'mock')),
  continent text not null check (continent in ('EU', 'AS', 'AF', 'NA', 'SA', 'OC')),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  heading double precision not null default 0 check (heading >= 0 and heading < 360),
  pitch double precision not null default 0 check (pitch between -90 and 90),
  pano_ref text not null check (
    (provider = 'google' and pano_ref ~ '^[A-Za-z0-9_-]{10,200}$')
    or (provider = 'mock' and pano_ref ~ '^mock:[a-z0-9-]{1,40}$')
  ),
  active boolean not null default true,
  added_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  unique (provider, pano_ref)
);
create index geo_locations_pool on public.geo_locations (provider, continent) where active;

create table public.geo_games (
  id uuid primary key default gen_random_uuid(),
  -- Player columns carry no foreign key: when an account is deleted, geo_forget_profile replaces its ID in finished
  -- games by a random per-game pseudonym, so the opponent keeps the result without any link to the deleted account.
  host uuid not null,
  guest uuid,
  provider text not null check (provider in ('google', 'mock')),
  mode text not null check (mode in ('move', 'no_move', 'nmpz')),
  round_count integer not null check (round_count between 1 and 25),
  continents text[] not null check (
    cardinality(continents) between 1 and 6
    and continents <@ array['EU', 'AS', 'AF', 'NA', 'SA', 'OC']::text[]
  ),
  guess_seconds integer check (guess_seconds in (30, 60, 120, 180, 300)),
  grace_seconds integer check (grace_seconds in (10, 15, 30, 60, 120)),
  status text not null default 'lobby' check (status in ('lobby', 'running', 'finished', 'cancelled')),
  guest_ready boolean not null default false,
  current_round integer not null default 0 check (current_round >= 0 and current_round <= round_count),
  forfeited_by uuid,
  -- Client-generated ID of the create request: a retry after a lost response returns the game it already created.
  create_request uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  finished_at timestamptz,
  check (guest is null or guest <> host),
  check (forfeited_by is null or forfeited_by in (host, guest))
);
create index geo_games_host on public.geo_games (host, created_at desc);
create index geo_games_guest on public.geo_games (guest, created_at desc);
create unique index geo_games_create_request on public.geo_games (host, create_request) where create_request is not null;

create table public.geo_rounds (
  game_id uuid not null references public.geo_games(id) on delete cascade,
  round_no integer not null check (round_no >= 1),
  location_id uuid not null references public.geo_locations(id),
  starts_at timestamptz,
  deadline timestamptz,
  first_guess_at timestamptz,
  closes_at timestamptz,
  ended_at timestamptz,
  scored_at timestamptz,
  ready_next uuid[] not null default '{}',
  primary key (game_id, round_no),
  unique (game_id, location_id)
);

create table public.geo_guesses (
  game_id uuid not null,
  round_no integer not null,
  user_id uuid not null, -- host or guest of the game; no foreign key, see geo_games
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  submitted_at timestamptz not null,
  distance_km double precision check (distance_km >= 0),
  points integer check (points between 0 and 5000),
  primary key (game_id, round_no, user_id),
  foreign key (game_id, round_no) references public.geo_rounds(game_id, round_no) on delete cascade
);

alter table public.geo_settings enable row level security;
alter table public.geo_members enable row level security;
alter table public.geo_invitations enable row level security;
alter table public.geo_action_limits enable row level security;
alter table public.geo_locations enable row level security;
alter table public.geo_games enable row level security;
alter table public.geo_rounds enable row level security;
alter table public.geo_guesses enable row level security;
revoke all on public.geo_settings, public.geo_members, public.geo_invitations, public.geo_action_limits,
  public.geo_locations, public.geo_games, public.geo_rounds, public.geo_guesses
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------
-- Internal helpers (not executable by clients)
-- ---------------------------------------------------------------------------------------------------------

create function public.geo_account() returns uuid
language plpgsql stable security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not exists (
    select 1 from auth.users u join public.profiles p on p.id = u.id
    where u.id = actor and u.is_anonymous = false
  ) then
    raise exception 'Ein reguläres Konto ist erforderlich.' using errcode = '42501';
  end if;
  return actor;
end;
$$;

create function public.geo_actor() returns uuid
language plpgsql stable security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := public.geo_account();
begin
  if not exists (select 1 from public.geo_members m where m.user_id = actor and m.status = 'active') then
    raise exception 'Kein Zugang zu Geo Challenge.' using errcode = '42501';
  end if;
  return actor;
end;
$$;

create function public.geo_owner() returns uuid
language plpgsql stable security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := public.geo_actor();
begin
  if not exists (select 1 from public.geo_members m where m.user_id = actor and m.role = 'owner') then
    raise exception 'Nur der Besitzer darf diese Aktion ausführen.' using errcode = '42501';
  end if;
  return actor;
end;
$$;

create function public.geo_consume_limit(p_actor uuid, p_bucket text, p_limit integer, p_window interval)
returns boolean
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  used integer;
  v_now timestamptz := clock_timestamp();
begin
  -- Every writing RPC passes through here first. The key-share lock makes it wait for a running deletion of the same
  -- account (and vice versa): otherwise a request in flight could store the raw account ID after geo_forget_profile
  -- ran, or deadlock with the deletion. It does not block ordinary profile updates.
  perform 1 from public.profiles p where p.id = p_actor for key share;
  if not found then
    raise exception 'Ein reguläres Konto ist erforderlich.' using errcode = '42501';
  end if;
  insert into public.geo_action_limits as limits (user_id, bucket, window_start, request_count)
  values (p_actor, p_bucket, v_now, 1)
  on conflict on constraint geo_action_limits_pkey do update set
    window_start = case when limits.window_start <= v_now - p_window then v_now else limits.window_start end,
    request_count = case when limits.window_start <= v_now - p_window then 1 else least(limits.request_count + 1, p_limit + 1) end
  returning limits.request_count into used;
  return used <= p_limit;
end;
$$;

-- Great-circle distance in kilometres (haversine, mean Earth radius 6371.0088 km).
create function public.geo_distance_km(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision)
returns double precision
language sql immutable strict set search_path = pg_catalog
as $$
  select 2 * 6371.0088 * asin(least(1, sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
  )));
$$;

-- Points = round(5000 * e^(-d / 1500)) for a distance d in km; 5000 within 25 m. Deterministic, 0..5000.
create function public.geo_points(p_distance_km double precision) returns integer
language sql immutable strict set search_path = pg_catalog
as $$
  select case
    when p_distance_km <= 0.025 then 5000
    else greatest(0, least(5000, round(5000 * exp(-p_distance_km / 1500.0))::integer))
  end;
$$;

-- Sets a round's start and the deadline derived from it.
create function public.geo_schedule_round(p_game uuid, p_round integer, p_starts_at timestamptz) returns void
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  seconds integer;
begin
  select g.guess_seconds into seconds from public.geo_games g where g.id = p_game;
  update public.geo_rounds r set
    starts_at = p_starts_at,
    deadline = case when seconds is null then null else p_starts_at + make_interval(secs => seconds) end,
    closes_at = case when seconds is null then null else p_starts_at + make_interval(secs => seconds) end
  where r.game_id = p_game and r.round_no = p_round;
end;
$$;

-- Advances a game according to server time. The caller must hold the game row lock (select ... for update).
-- A round is scored when both players guessed, or one second after closes_at. A guess that reached the database
-- before closes_at but got the lock only after that scoring is still added by geo_game_guess (arrival time decides).
create function public.geo_refresh(p_game uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  g public.geo_games%rowtype;
  r public.geo_rounds%rowtype;
  v_clock timestamptz := clock_timestamp();
  guess_count integer;
  ended timestamptz;
begin
  select * into g from public.geo_games where id = p_game;
  if not found then return; end if;
  if g.status = 'lobby' and g.updated_at <= v_clock - interval '2 hours' then
    update public.geo_games set status = 'cancelled', finished_at = v_clock, updated_at = v_clock where id = p_game;
    return;
  end if;
  while g.status = 'running' loop
    select * into r from public.geo_rounds where game_id = p_game and round_no = g.current_round;
    exit when not found or r.scored_at is not null or r.starts_at is null;
    select count(*) into guess_count from public.geo_guesses where game_id = p_game and round_no = r.round_no;
    if guess_count >= 2 then
      select max(submitted_at) into ended from public.geo_guesses where game_id = p_game and round_no = r.round_no;
    elsif r.closes_at is not null and v_clock >= r.closes_at + interval '1 second' then
      ended := r.closes_at;
    else
      exit;
    end if;

    update public.geo_guesses gu set
      distance_km = public.geo_distance_km(gu.lat, gu.lng, l.lat, l.lng),
      points = public.geo_points(public.geo_distance_km(gu.lat, gu.lng, l.lat, l.lng))
    from public.geo_locations l
    where l.id = r.location_id and gu.game_id = p_game and gu.round_no = r.round_no;
    update public.geo_rounds set scored_at = v_clock, ended_at = ended where game_id = p_game and round_no = r.round_no;

    if r.round_no >= g.round_count then
      update public.geo_games set status = 'finished', finished_at = v_clock, updated_at = v_clock where id = p_game;
    else
      -- 12 s result view; if nobody refreshed for a while, the next round still gets a fresh 3 s countdown.
      perform public.geo_schedule_round(p_game, r.round_no + 1, greatest(ended + interval '12 seconds', v_clock + interval '3 seconds'));
      update public.geo_games set current_round = r.round_no + 1, updated_at = v_clock where id = p_game;
    end if;
    select * into g from public.geo_games where id = p_game;
  end loop;
end;
$$;

-- Ends every open game of a member who loses access.
create function public.geo_close_games_of(p_user uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  update public.geo_games set status = 'cancelled', finished_at = clock_timestamp(), updated_at = clock_timestamp()
  where status = 'lobby' and host = p_user;
  update public.geo_games set guest = null, guest_ready = false, updated_at = clock_timestamp()
  where status = 'lobby' and guest = p_user;
  update public.geo_games set status = 'finished', forfeited_by = p_user, finished_at = clock_timestamp(), updated_at = clock_timestamp()
  where status = 'running' and p_user in (host, guest);
end;
$$;

create function public.geo_has_open_game(p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public
as $$
  select exists (select 1 from public.geo_games g where g.status in ('lobby', 'running') and p_user in (g.host, g.guest));
$$;

create function public.geo_valid_settings(p_mode text, p_rounds integer, p_continents text[], p_guess_seconds integer, p_grace_seconds integer)
returns boolean
language sql immutable set search_path = pg_catalog
as $$
  select p_mode in ('move', 'no_move', 'nmpz')
    and p_rounds between 1 and 25
    and p_continents is not null
    and cardinality(p_continents) between 1 and 6
    and array_position(p_continents, null) is null
    and p_continents <@ array['EU', 'AS', 'AF', 'NA', 'SA', 'OC']::text[]
    and (select count(distinct c) from unnest(p_continents) c) = cardinality(p_continents)
    and (p_guess_seconds is null or p_guess_seconds in (30, 60, 120, 180, 300))
    and (p_grace_seconds is null or p_grace_seconds in (10, 15, 30, 60, 120));
$$;

revoke all on function public.geo_account(), public.geo_actor(), public.geo_owner(),
  public.geo_consume_limit(uuid, text, integer, interval),
  public.geo_distance_km(double precision, double precision, double precision, double precision),
  public.geo_points(double precision), public.geo_schedule_round(uuid, integer, timestamptz),
  public.geo_refresh(uuid), public.geo_close_games_of(uuid), public.geo_has_open_game(uuid),
  public.geo_valid_settings(text, integer, text[], integer, integer)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------
-- Owner bootstrap: run once as the database owner (SQL editor); never callable by clients.
-- ---------------------------------------------------------------------------------------------------------

create function public.geo_bootstrap_owner(p_user uuid) returns text
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
begin
  if exists (select 1 from public.geo_members where role = 'owner') then
    raise exception 'Geo Challenge already has an owner';
  end if;
  if not exists (
    select 1 from auth.users u join public.profiles p on p.id = u.id where u.id = p_user and u.is_anonymous = false
  ) then
    raise exception 'Owner must be a regular account with a profile';
  end if;
  insert into public.geo_members (user_id, role, status) values (p_user, 'owner', 'active')
  on conflict (user_id) do update set role = 'owner', status = 'active', changed_at = clock_timestamp();
  return 'ok';
end;
$$;
revoke all on function public.geo_bootstrap_owner(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------
-- Access and invitations
-- ---------------------------------------------------------------------------------------------------------

-- Never raises: used by the client to decide whether the menu entry is shown.
create function public.geo_access() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := auth.uid();
  member public.geo_members%rowtype;
begin
  if actor is null or not exists (select 1 from auth.users u where u.id = actor and u.is_anonymous = false) then
    return jsonb_build_object('member', false, 'role', null);
  end if;
  select * into member from public.geo_members m where m.user_id = actor and m.status = 'active';
  if not found then
    return jsonb_build_object('member', false, 'role', null);
  end if;
  return jsonb_build_object(
    'member', true,
    'role', member.role,
    'invitations_enabled', (select s.invitations_enabled from public.geo_settings s)
  );
end;
$$;

create function public.geo_invitation_create() returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  token text;
  invitation public.geo_invitations%rowtype;
begin
  if not public.geo_consume_limit(actor, 'invite-create', 10, interval '1 hour') then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  if not (select s.invitations_enabled from public.geo_settings s) then
    return jsonb_build_object('status', 'disabled');
  end if;
  if (select count(*) from public.geo_invitations i
      where i.created_by = actor and i.used_at is null and i.revoked_at is null and i.expires_at > clock_timestamp()) >= 20 then
    return jsonb_build_object('status', 'too_many_open');
  end if;
  -- 2 x 122 random bits from gen_random_uuid(); only the SHA-256 hash is stored.
  token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.geo_invitations (token_hash, created_by, expires_at)
  values (encode(sha256(convert_to(token, 'UTF8')), 'hex'), actor, clock_timestamp() + interval '7 days')
  returning * into invitation;
  return jsonb_build_object('status', 'ok', 'token', token, 'id', invitation.id, 'expires_at', invitation.expires_at);
end;
$$;

create function public.geo_invitation_list() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  is_owner boolean := exists (select 1 from public.geo_members m where m.user_id = actor and m.role = 'owner');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', i.id,
      'created_at', i.created_at,
      'expires_at', i.expires_at,
      'created_by', i.created_by,
      'created_by_name', creator.username,
      'used_by_name', used.username,
      'used_at', i.used_at,
      'revoked_at', i.revoked_at,
      'state', case
        when i.revoked_at is not null then 'revoked'
        when i.used_at is not null then 'used'
        when i.expires_at <= clock_timestamp() then 'expired'
        else 'open'
      end
    ) order by i.created_at desc)
    from (
      select * from public.geo_invitations x
      where is_owner or x.created_by = actor
      order by x.created_at desc
      limit 100
    ) i
    left join public.profiles creator on creator.id = i.created_by
    left join public.profiles used on used.id = i.used_by
  ), '[]'::jsonb);
end;
$$;

create function public.geo_invitation_revoke(p_id uuid) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  is_owner boolean := exists (select 1 from public.geo_members m where m.user_id = actor and m.role = 'owner');
  invitation public.geo_invitations%rowtype;
begin
  if not public.geo_consume_limit(actor, 'manage', 60, interval '1 minute') then
    return 'rate_limited';
  end if;
  select * into invitation from public.geo_invitations i where i.id = p_id for update;
  if not found or (invitation.created_by <> actor and not is_owner) then
    return 'unavailable';
  end if;
  if invitation.used_at is not null or invitation.revoked_at is not null then
    return 'unavailable';
  end if;
  update public.geo_invitations set revoked_at = clock_timestamp(), revoked_by = actor where id = p_id;
  return 'ok';
end;
$$;

-- Returns a status instead of raising, so rejected attempts stay counted by the rate limit.
create function public.geo_invitation_accept(p_token text) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_account();
  invitation public.geo_invitations%rowtype;
  member public.geo_members%rowtype;
begin
  if not public.geo_consume_limit(actor, 'invite-accept', 5, interval '10 minutes') then
    return 'rate_limited';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return 'invalid';
  end if;
  -- Serialises concurrent acceptances by the same account (two different invitations at once).
  perform pg_advisory_xact_lock(hashtextextended('geo-member:' || actor::text, 0));
  select * into invitation from public.geo_invitations i
  where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  for update;
  if not found then return 'invalid'; end if;
  select * into member from public.geo_members m where m.user_id = actor;
  if found and member.status = 'active' then return 'already_member'; end if;
  if found and member.status = 'banned' then return 'banned'; end if;
  if invitation.revoked_at is not null then return 'revoked'; end if;
  if invitation.used_at is not null then return 'used'; end if;
  if invitation.expires_at <= clock_timestamp() then return 'expired'; end if;
  if not (select s.invitations_enabled from public.geo_settings s) then return 'disabled'; end if;
  if not exists (select 1 from public.geo_members m where m.user_id = invitation.created_by and m.status = 'active') then
    return 'revoked';
  end if;
  update public.geo_invitations set used_by = actor, used_at = clock_timestamp() where id = invitation.id;
  insert into public.geo_members (user_id, role, status, invited_by)
  values (actor, 'member', 'active', invitation.created_by)
  on conflict (user_id) do update set status = 'active', invited_by = excluded.invited_by,
    joined_at = clock_timestamp(), changed_at = clock_timestamp();
  return 'ok';
end;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Owner administration
-- ---------------------------------------------------------------------------------------------------------

create function public.geo_owner_members() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
begin
  perform public.geo_owner();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', m.user_id, 'username', p.username, 'role', m.role, 'status', m.status,
      'invited_by_name', inviter.username, 'joined_at', m.joined_at, 'changed_at', m.changed_at
    ) order by m.role, p.username)
    from public.geo_members m
    join public.profiles p on p.id = m.user_id
    left join public.profiles inviter on inviter.id = m.invited_by
  ), '[]'::jsonb);
end;
$$;

create function public.geo_owner_member_action(p_user uuid, p_action text) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_owner();
  member public.geo_members%rowtype;
begin
  if not public.geo_consume_limit(actor, 'owner', 60, interval '1 minute') then
    return 'rate_limited';
  end if;
  if p_user is null or p_user = actor or p_action is null or p_action not in ('remove', 'ban', 'unban') then
    return 'invalid';
  end if;
  -- Waits for a running deletion of that account instead of deadlocking with it (see geo_consume_limit).
  perform 1 from public.profiles p where p.id = p_user for key share;
  if not found then return 'unavailable'; end if;
  perform pg_advisory_xact_lock(hashtextextended('geo-member:' || p_user::text, 0));
  select * into member from public.geo_members m where m.user_id = p_user for update;
  if p_action = 'ban' and not found then
    -- Allows banning an account before it ever joined (e.g. a leaked invitation link).
    if not exists (select 1 from public.profiles p where p.id = p_user) then return 'unavailable'; end if;
    insert into public.geo_members (user_id, role, status) values (p_user, 'member', 'banned');
    return 'ok';
  end if;
  if not found or member.role = 'owner' then return 'unavailable'; end if;
  if p_action = 'unban' then
    if member.status <> 'banned' then return 'unavailable'; end if;
    update public.geo_members set status = 'removed', changed_at = clock_timestamp() where user_id = p_user;
    return 'ok';
  end if;
  if p_action = 'remove' and member.status <> 'active' then return 'unavailable'; end if;
  update public.geo_members
  set status = case when p_action = 'ban' then 'banned' else 'removed' end, changed_at = clock_timestamp()
  where user_id = p_user;
  update public.geo_invitations set revoked_at = clock_timestamp(), revoked_by = actor
  where created_by = p_user and used_at is null and revoked_at is null;
  perform public.geo_close_games_of(p_user);
  return 'ok';
end;
$$;

create function public.geo_owner_settings(p_invitations_enabled boolean, p_revoke_open boolean) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_owner();
begin
  if not public.geo_consume_limit(actor, 'owner', 60, interval '1 minute') then
    return 'rate_limited';
  end if;
  if p_invitations_enabled is null then return 'invalid'; end if;
  update public.geo_settings set invitations_enabled = p_invitations_enabled, updated_at = clock_timestamp() where id;
  if coalesce(p_revoke_open, false) then
    update public.geo_invitations set revoked_at = clock_timestamp(), revoked_by = actor
    where used_at is null and revoked_at is null;
  end if;
  return 'ok';
end;
$$;

create function public.geo_owner_locations() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
begin
  perform public.geo_owner();
  return jsonb_build_object(
    'counts', coalesce((
      select jsonb_agg(jsonb_build_object('provider', c.provider, 'continent', c.continent, 'active', c.active_count, 'total', c.total))
      from (
        select l.provider, l.continent, count(*) filter (where l.active) as active_count, count(*) as total
        from public.geo_locations l group by l.provider, l.continent order by l.provider, l.continent
      ) c
    ), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'provider', l.provider, 'continent', l.continent, 'lat', l.lat, 'lng', l.lng,
        'heading', l.heading, 'pano_ref', l.pano_ref, 'active', l.active, 'created_at', l.created_at
      ) order by l.created_at desc)
      from (select * from public.geo_locations x where x.provider = 'google' order by x.created_at desc limit 50) l
    ), '[]'::jsonb)
  );
end;
$$;

create function public.geo_owner_location_add(
  p_provider text, p_continent text, p_lat double precision, p_lng double precision,
  p_heading double precision, p_pitch double precision, p_pano_ref text
) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_owner();
begin
  if not public.geo_consume_limit(actor, 'owner', 60, interval '1 minute') then
    return 'rate_limited';
  end if;
  if p_provider is null or p_provider not in ('google', 'mock')
    or p_continent is null or p_continent not in ('EU', 'AS', 'AF', 'NA', 'SA', 'OC')
    or p_lat is null or p_lat <> p_lat or p_lat not between -90 and 90
    or p_lng is null or p_lng <> p_lng or p_lng not between -180 and 180
    or p_heading is null or p_heading <> p_heading or p_heading < 0 or p_heading >= 360
    or p_pitch is null or p_pitch <> p_pitch or p_pitch not between -90 and 90
    or p_pano_ref is null
    or not ((p_provider = 'google' and p_pano_ref ~ '^[A-Za-z0-9_-]{10,200}$')
      or (p_provider = 'mock' and p_pano_ref ~ '^mock:[a-z0-9-]{1,40}$')) then
    return 'invalid';
  end if;
  insert into public.geo_locations (provider, continent, lat, lng, heading, pitch, pano_ref, added_by)
  values (p_provider, p_continent, p_lat, p_lng, p_heading, p_pitch, p_pano_ref, actor)
  on conflict (provider, pano_ref) do nothing;
  if not found then return 'duplicate'; end if;
  return 'ok';
end;
$$;

create function public.geo_owner_location_set_active(p_id uuid, p_active boolean) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_owner();
begin
  if not public.geo_consume_limit(actor, 'owner', 60, interval '1 minute') then
    return 'rate_limited';
  end if;
  if p_id is null or p_active is null then return 'invalid'; end if;
  update public.geo_locations set active = p_active where id = p_id;
  if not found then return 'unavailable'; end if;
  return 'ok';
end;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Games
-- ---------------------------------------------------------------------------------------------------------

-- p_request: a client-generated ID per create attempt. A retry with the same ID (e.g. after a lost response)
-- returns the game created by the first call instead of reporting 'busy'.
create function public.geo_game_create(
  p_provider text, p_mode text, p_rounds integer, p_continents text[], p_guess_seconds integer, p_grace_seconds integer,
  p_request uuid default null
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  game_id uuid;
begin
  if not public.geo_consume_limit(actor, 'game-create', 20, interval '1 hour') then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  if p_provider is null or p_provider not in ('google', 'mock')
    or not coalesce(public.geo_valid_settings(p_mode, p_rounds, p_continents, p_guess_seconds, p_grace_seconds), false) then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('geo-player:' || actor::text, 0));
  if p_request is not null then
    select g.id into game_id from public.geo_games g where g.host = actor and g.create_request = p_request;
    if found then
      return jsonb_build_object('status', 'ok', 'game_id', game_id, 'replayed', true);
    end if;
  end if;
  if public.geo_has_open_game(actor) then
    return jsonb_build_object('status', 'busy');
  end if;
  insert into public.geo_games (host, provider, mode, round_count, continents, guess_seconds, grace_seconds, create_request)
  values (actor, p_provider, p_mode, p_rounds, p_continents, p_guess_seconds, p_grace_seconds, p_request)
  returning id into game_id;
  return jsonb_build_object('status', 'ok', 'game_id', game_id);
end;
$$;

create function public.geo_game_update(
  p_game uuid, p_mode text, p_rounds integer, p_continents text[], p_guess_seconds integer, p_grace_seconds integer
) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  g public.geo_games%rowtype;
begin
  if not public.geo_consume_limit(actor, 'game-manage', 60, interval '1 minute') then
    return 'rate_limited';
  end if;
  if not coalesce(public.geo_valid_settings(p_mode, p_rounds, p_continents, p_guess_seconds, p_grace_seconds), false) then
    return 'invalid';
  end if;
  select * into g from public.geo_games where id = p_game for update;
  if not found or g.host <> actor then return 'unavailable'; end if;
  perform public.geo_refresh(p_game);
  select * into g from public.geo_games where id = p_game;
  if g.status <> 'lobby' then return 'unavailable'; end if;
  update public.geo_games set mode = p_mode, round_count = p_rounds, continents = p_continents,
    guess_seconds = p_guess_seconds, grace_seconds = p_grace_seconds,
    guest_ready = false, updated_at = clock_timestamp()
  where id = p_game;
  return 'ok';
end;
$$;

create function public.geo_game_join(p_game uuid) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  g public.geo_games%rowtype;
begin
  if not public.geo_consume_limit(actor, 'game-manage', 60, interval '1 minute') then
    return 'rate_limited';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('geo-player:' || actor::text, 0));
  select * into g from public.geo_games where id = p_game for update;
  if not found then return 'unavailable'; end if;
  if g.guest = actor or g.host = actor then return 'ok'; end if;
  perform public.geo_refresh(p_game);
  select * into g from public.geo_games where id = p_game;
  if g.status <> 'lobby' or g.guest is not null then return 'unavailable'; end if;
  if public.geo_has_open_game(actor) then return 'busy'; end if;
  update public.geo_games set guest = actor, guest_ready = false, updated_at = clock_timestamp() where id = p_game;
  return 'ok';
end;
$$;

-- p_action: ready | unready | start | leave | next
create function public.geo_game_action(p_game uuid, p_action text) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  g public.geo_games%rowtype;
  r public.geo_rounds%rowtype;
  v_clock timestamptz := clock_timestamp();
  picked integer;
begin
  if not public.geo_consume_limit(actor, 'game-manage', 60, interval '1 minute') then
    return 'rate_limited';
  end if;
  if p_action is null or p_action not in ('ready', 'unready', 'start', 'leave', 'next') then
    return 'invalid';
  end if;
  select * into g from public.geo_games where id = p_game for update;
  if not found or actor not in (g.host, coalesce(g.guest, g.host)) then return 'unavailable'; end if;
  perform public.geo_refresh(p_game);
  select * into g from public.geo_games where id = p_game;

  if p_action in ('ready', 'unready') then
    if g.status <> 'lobby' or g.guest is distinct from actor then return 'unavailable'; end if;
    update public.geo_games set guest_ready = (p_action = 'ready'), updated_at = v_clock where id = p_game;
    return 'ok';
  end if;

  if p_action = 'start' then
    if g.status <> 'lobby' or g.host <> actor then return 'unavailable'; end if;
    if g.guest is null or not g.guest_ready then return 'not_ready'; end if;
    insert into public.geo_rounds (game_id, round_no, location_id)
    select p_game, row_number() over (), picked_location.id
    from (
      select l.id from public.geo_locations l
      where l.active and l.provider = g.provider and l.continent = any(g.continents)
      order by random()
      limit g.round_count
    ) picked_location;
    get diagnostics picked = row_count;
    if picked < g.round_count then
      delete from public.geo_rounds where game_id = p_game;
      return 'not_enough_locations';
    end if;
    update public.geo_games set status = 'running', started_at = v_clock, current_round = 1, updated_at = v_clock where id = p_game;
    perform public.geo_schedule_round(p_game, 1, v_clock + interval '3 seconds');
    return 'ok';
  end if;

  if p_action = 'next' then
    if g.status <> 'running' then return 'unavailable'; end if;
    select * into r from public.geo_rounds where game_id = p_game and round_no = g.current_round for update;
    if not found or r.starts_at is null or r.starts_at <= v_clock then return 'unavailable'; end if;
    if not (actor = any(r.ready_next)) then
      update public.geo_rounds set ready_next = array_append(ready_next, actor) where game_id = p_game and round_no = r.round_no;
    end if;
    if (select cardinality(ready_next) from public.geo_rounds where game_id = p_game and round_no = r.round_no) >= 2
      and r.starts_at > v_clock + interval '2 seconds' then
      perform public.geo_schedule_round(p_game, r.round_no, v_clock + interval '2 seconds');
    end if;
    return 'ok';
  end if;

  -- leave
  if g.status = 'lobby' then
    if g.host = actor then
      update public.geo_games set status = 'cancelled', finished_at = v_clock, updated_at = v_clock where id = p_game;
    else
      update public.geo_games set guest = null, guest_ready = false, updated_at = v_clock where id = p_game;
    end if;
    return 'ok';
  end if;
  if g.status = 'running' then
    update public.geo_games set status = 'finished', forfeited_by = actor, finished_at = v_clock, updated_at = v_clock where id = p_game;
    return 'ok';
  end if;
  return 'unavailable';
end;
$$;

create function public.geo_game_guess(p_game uuid, p_round integer, p_lat double precision, p_lng double precision) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  g public.geo_games%rowtype;
  r public.geo_rounds%rowtype;
  -- now() is the transaction start, i.e. when the request reached the database; waiting for the lock does
  -- not count against the player, and the client cannot influence it.
  arrived timestamptz := now();
  grace interval;
begin
  if not public.geo_consume_limit(actor, 'guess', 30, interval '1 minute') then
    return 'rate_limited';
  end if;
  if p_round is null or p_lat is null or p_lng is null or p_lat <> p_lat or p_lng <> p_lng
    or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    return 'invalid';
  end if;
  select * into g from public.geo_games where id = p_game for update;
  if not found or actor not in (g.host, coalesce(g.guest, g.host)) then return 'unavailable'; end if;
  perform public.geo_refresh(p_game);
  select * into g from public.geo_games where id = p_game;
  if g.status not in ('running', 'finished') then return 'too_late'; end if;
  select * into r from public.geo_rounds where game_id = p_game and round_no = p_round for update;
  if not found then return 'invalid'; end if;
  if r.starts_at is null or arrived < r.starts_at then return 'not_started'; end if;
  if exists (select 1 from public.geo_guesses x where x.game_id = p_game and x.round_no = p_round and x.user_id = actor) then
    return 'already_guessed';
  end if;
  if r.closes_at is not null and arrived >= r.closes_at then return 'too_late'; end if;

  if r.scored_at is not null then
    -- The guess reached the database before the round closed, but waited for the game lock while another request
    -- (or the refresh above) scored the round by timeout. Arrival time decides, so it still counts: it is scored
    -- on its own and appears in the results with the next state. A round scored with both guesses never gets
    -- here (already_guessed), and a forfeited game takes no more guesses.
    if g.forfeited_by is not null then return 'too_late'; end if;
    insert into public.geo_guesses (game_id, round_no, user_id, lat, lng, submitted_at, distance_km, points)
    select p_game, p_round, actor, p_lat, p_lng, arrived,
      public.geo_distance_km(p_lat, p_lng, l.lat, l.lng), public.geo_points(public.geo_distance_km(p_lat, p_lng, l.lat, l.lng))
    from public.geo_locations l where l.id = r.location_id;
    return 'ok';
  end if;
  if g.status <> 'running' or g.current_round <> p_round then return 'too_late'; end if;

  insert into public.geo_guesses (game_id, round_no, user_id, lat, lng, submitted_at)
  values (p_game, p_round, actor, p_lat, p_lng, arrived);
  grace := case when g.grace_seconds is null then null else make_interval(secs => g.grace_seconds) end;
  update public.geo_rounds set
    first_guess_at = least(coalesce(first_guess_at, arrived), arrived),
    closes_at = least(deadline, least(coalesce(first_guess_at, arrived), arrived) + grace)
  where game_id = p_game and round_no = p_round;
  perform public.geo_refresh(p_game);
  return 'ok';
end;
$$;

create function public.geo_game_state(p_game uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  g public.geo_games%rowtype;
  r public.geo_rounds%rowtype;
  l public.geo_locations%rowtype;
  v_clock timestamptz;
  opponent uuid;
  round_json jsonb := null;
  results jsonb;
  summary jsonb := null;
begin
  if not public.geo_consume_limit(actor, 'state', 240, interval '1 minute') then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  select * into g from public.geo_games where id = p_game for update;
  if not found then return jsonb_build_object('status', 'unavailable'); end if;
  -- A lobby without a guest may be opened by any member (join link); everything else only by participants.
  if actor not in (g.host, coalesce(g.guest, g.host)) and not (g.status = 'lobby' and g.guest is null) then
    return jsonb_build_object('status', 'unavailable');
  end if;
  perform public.geo_refresh(p_game);
  select * into g from public.geo_games where id = p_game;
  v_clock := clock_timestamp();
  opponent := case when actor = g.host then g.guest else g.host end;

  if g.status in ('running', 'finished') and g.current_round >= 1 then
    select * into r from public.geo_rounds where game_id = p_game and round_no = g.current_round;
    round_json := jsonb_build_object(
      'round_no', r.round_no,
      'starts_at', r.starts_at,
      'deadline', r.deadline,
      'closes_at', r.closes_at,
      'first_guess_at', r.first_guess_at,
      'scored', r.scored_at is not null,
      'ready_next', actor = any(r.ready_next),
      'my_guess', (select jsonb_build_object('lat', x.lat, 'lng', x.lng, 'submitted_at', x.submitted_at)
        from public.geo_guesses x where x.game_id = p_game and x.round_no = r.round_no and x.user_id = actor),
      'opponent_guessed', exists (select 1 from public.geo_guesses x where x.game_id = p_game and x.round_no = r.round_no and x.user_id = opponent)
    );
    -- The scene (panorama reference and start heading) is only handed out once the round has started and
    -- only while it is being played; target coordinates are only part of scored results below.
    if g.status = 'running' and r.starts_at is not null and v_clock >= r.starts_at and r.scored_at is null then
      select * into l from public.geo_locations where id = r.location_id;
      round_json := round_json || jsonb_build_object('scene', jsonb_build_object('pano_ref', l.pano_ref, 'heading', l.heading, 'pitch', l.pitch));
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'round_no', sr.round_no,
    'target', jsonb_build_object('lat', loc.lat, 'lng', loc.lng),
    'guesses', coalesce((select jsonb_agg(jsonb_build_object(
        'user_id', x.user_id, 'lat', x.lat, 'lng', x.lng, 'distance_km', x.distance_km, 'points', x.points
      ) order by x.user_id) from public.geo_guesses x where x.game_id = p_game and x.round_no = sr.round_no), '[]'::jsonb),
    'winner', (
      select case when coalesce(max(x.points) filter (where x.user_id = g.host), 0) > coalesce(max(x.points) filter (where x.user_id = g.guest), 0) then g.host
                  when coalesce(max(x.points) filter (where x.user_id = g.host), 0) < coalesce(max(x.points) filter (where x.user_id = g.guest), 0) then g.guest
                  else null end
      from public.geo_guesses x where x.game_id = p_game and x.round_no = sr.round_no
    )
  ) order by sr.round_no), '[]'::jsonb)
  into results
  from public.geo_rounds sr
  join public.geo_locations loc on loc.id = sr.location_id
  where sr.game_id = p_game and sr.scored_at is not null;

  if g.status = 'finished' then
    with per_round as (
      select sr.round_no,
        coalesce((select x.points from public.geo_guesses x where x.game_id = p_game and x.round_no = sr.round_no and x.user_id = g.host), 0) as host_points,
        coalesce((select x.points from public.geo_guesses x where x.game_id = p_game and x.round_no = sr.round_no and x.user_id = g.guest), 0) as guest_points
      from public.geo_rounds sr where sr.game_id = p_game and sr.scored_at is not null
    ), totals as (
      select coalesce(sum(host_points), 0) as host_total, coalesce(sum(guest_points), 0) as guest_total,
        count(*) filter (where host_points > guest_points) as host_won,
        count(*) filter (where guest_points > host_points) as guest_won,
        count(*) filter (where host_points = guest_points) as drawn
      from per_round
    )
    select jsonb_build_object(
      'players', jsonb_build_array(
        jsonb_build_object('user_id', g.host, 'points', t.host_total, 'rounds_won', t.host_won, 'rounds_lost', t.guest_won, 'rounds_drawn', t.drawn,
          'distance_km', (select sum(x.distance_km) from public.geo_guesses x where x.game_id = p_game and x.user_id = g.host and x.distance_km is not null),
          'missed_rounds', (select count(*) from public.geo_rounds sr where sr.game_id = p_game and sr.scored_at is not null
            and not exists (select 1 from public.geo_guesses x where x.game_id = p_game and x.round_no = sr.round_no and x.user_id = g.host))),
        jsonb_build_object('user_id', g.guest, 'points', t.guest_total, 'rounds_won', t.guest_won, 'rounds_lost', t.host_won, 'rounds_drawn', t.drawn,
          'distance_km', (select sum(x.distance_km) from public.geo_guesses x where x.game_id = p_game and x.user_id = g.guest and x.distance_km is not null),
          'missed_rounds', (select count(*) from public.geo_rounds sr where sr.game_id = p_game and sr.scored_at is not null
            and not exists (select 1 from public.geo_guesses x where x.game_id = p_game and x.round_no = sr.round_no and x.user_id = g.guest)))
      ),
      'winner', case
        when g.forfeited_by is not null then case when g.forfeited_by = g.host then g.guest else g.host end
        when t.host_total > t.guest_total then g.host
        when t.guest_total > t.host_total then g.guest
        else null end,
      'forfeited_by', g.forfeited_by
    ) into summary
    from totals t;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'server_now', v_clock,
    'me', actor,
    'game', jsonb_build_object(
      'id', g.id, 'status', g.status, 'provider', g.provider, 'mode', g.mode, 'round_count', g.round_count,
      'continents', to_jsonb(g.continents), 'guess_seconds', g.guess_seconds, 'grace_seconds', g.grace_seconds,
      'guest_ready', g.guest_ready, 'current_round', g.current_round, 'created_at', g.created_at,
      'started_at', g.started_at, 'finished_at', g.finished_at,
      'role', case when actor = g.host then 'host' when actor = g.guest then 'guest' else 'visitor' end
    ),
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object('user_id', p.id, 'username', p.username, 'role', case when p.id = g.host then 'host' else 'guest' end)
        order by p.id = g.host desc), '[]'::jsonb)
      from public.profiles p where p.id in (g.host, g.guest)
    ),
    'round', round_json,
    'results', results,
    'summary', summary
  );
end;
$$;

create function public.geo_my_games() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', g.id, 'status', g.status, 'mode', g.mode, 'round_count', g.round_count, 'created_at', g.created_at,
      'finished_at', g.finished_at,
      'opponent_name', (select p.username from public.profiles p where p.id = case when g.host = actor then g.guest else g.host end),
      -- An opponent without a name is a deleted account (its ID is a pseudonym, see geo_forget_profile).
      'has_opponent', (case when g.host = actor then g.guest else g.host end) is not null
    ) order by g.created_at desc)
    from (
      select * from public.geo_games x
      where actor in (x.host, x.guest) and x.status <> 'cancelled'
      order by x.created_at desc limit 20
    ) g
  ), '[]'::jsonb);
end;
$$;

create function public.geo_my_stats() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare
  actor uuid := public.geo_actor();
  result jsonb;
begin
  with games as (
    select g.*, case when g.host = actor then g.guest else g.host end as opponent
    from public.geo_games g
    where g.status = 'finished' and actor in (g.host, g.guest) and g.guest is not null
  ), game_totals as (
    select ga.id, ga.forfeited_by, ga.opponent,
      coalesce((select sum(x.points) from public.geo_guesses x where x.game_id = ga.id and x.user_id = actor), 0) as mine,
      coalesce((select sum(x.points) from public.geo_guesses x where x.game_id = ga.id and x.user_id = ga.opponent), 0) as theirs
    from games ga
  ), outcomes as (
    select case
      when forfeited_by = actor then 'loss'
      when forfeited_by is not null then 'win'
      when mine > theirs then 'win'
      when mine < theirs then 'loss'
      else 'draw' end as outcome
    from game_totals
  ), my_guesses as (
    select x.* from public.geo_guesses x join games ga on ga.id = x.game_id
    where x.user_id = actor and x.points is not null
  )
  select jsonb_build_object(
    'games', (select count(*) from outcomes),
    'wins', (select count(*) from outcomes where outcome = 'win'),
    'losses', (select count(*) from outcomes where outcome = 'loss'),
    'draws', (select count(*) from outcomes where outcome = 'draw'),
    'rounds_guessed', (select count(*) from my_guesses),
    'total_points', (select coalesce(sum(points), 0) from my_guesses),
    'average_points', (select round(avg(points)) from my_guesses),
    'average_distance_km', (select round(avg(distance_km)::numeric, 1) from my_guesses),
    'best_points', (select max(points) from my_guesses),
    'perfect_rounds', (select count(*) from my_guesses where points = 5000)
  ) into result;
  return result;
end;
$$;

revoke all on function public.geo_access(), public.geo_invitation_create(), public.geo_invitation_list(),
  public.geo_invitation_revoke(uuid), public.geo_invitation_accept(text),
  public.geo_owner_members(), public.geo_owner_member_action(uuid, text), public.geo_owner_settings(boolean, boolean),
  public.geo_owner_locations(),
  public.geo_owner_location_add(text, text, double precision, double precision, double precision, double precision, text),
  public.geo_owner_location_set_active(uuid, boolean),
  public.geo_game_create(text, text, integer, text[], integer, integer, uuid),
  public.geo_game_update(uuid, text, integer, text[], integer, integer),
  public.geo_game_join(uuid), public.geo_game_action(uuid, text),
  public.geo_game_guess(uuid, integer, double precision, double precision),
  public.geo_game_state(uuid), public.geo_my_games(), public.geo_my_stats()
  from public, anon;
grant execute on function public.geo_access(), public.geo_invitation_create(), public.geo_invitation_list(),
  public.geo_invitation_revoke(uuid), public.geo_invitation_accept(text),
  public.geo_owner_members(), public.geo_owner_member_action(uuid, text), public.geo_owner_settings(boolean, boolean),
  public.geo_owner_locations(),
  public.geo_owner_location_add(text, text, double precision, double precision, double precision, double precision, text),
  public.geo_owner_location_set_active(uuid, boolean),
  public.geo_game_create(text, text, integer, text[], integer, integer, uuid),
  public.geo_game_update(uuid, text, integer, text[], integer, integer),
  public.geo_game_join(uuid), public.geo_game_action(uuid, text),
  public.geo_game_guess(uuid, integer, double precision, double precision),
  public.geo_game_state(uuid), public.geo_my_games(), public.geo_my_stats()
  to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Test pool for the mock provider (no imagery; coordinates of city centres, three nearby points each).
-- Real Street View locations are added by the owner through geo_owner_location_add with Google pano IDs.
-- ---------------------------------------------------------------------------------------------------------

insert into public.geo_locations (provider, continent, lat, lng, heading, pano_ref)
select 'mock', c.continent, c.lat + o.dlat, c.lng + o.dlng,
  ((c.idx * 47 + o.n * 113) % 360)::double precision,
  'mock:' || lower(c.continent) || '-' || c.idx || '-' || o.n
from (values
  ('EU', 1, 52.52, 13.405), ('EU', 2, 48.8566, 2.3522), ('EU', 3, 40.4168, -3.7038), ('EU', 4, 41.9028, 12.4964),
  ('EU', 5, 52.2297, 21.0122), ('EU', 6, 59.3293, 18.0686), ('EU', 7, 38.7223, -9.1393), ('EU', 8, 48.2082, 16.3738),
  ('EU', 9, 53.3498, -6.2603), ('EU', 10, 37.9838, 23.7275), ('EU', 11, 59.9139, 10.7522), ('EU', 12, 44.4268, 26.1025),
  ('AS', 1, 35.6762, 139.6503), ('AS', 2, 37.5665, 126.978), ('AS', 3, 13.7563, 100.5018), ('AS', 4, -6.2088, 106.8456),
  ('AS', 5, 28.6139, 77.209), ('AS', 6, 14.5995, 120.9842), ('AS', 7, 3.139, 101.6869), ('AS', 8, 25.033, 121.5654),
  ('AS', 9, 43.222, 76.8512), ('AS', 10, 47.8864, 106.9057), ('AS', 11, 39.9334, 32.8597), ('AS', 12, 25.2048, 55.2708),
  ('AF', 1, 30.0444, 31.2357), ('AF', 2, -1.2921, 36.8219), ('AF', 3, 6.5244, 3.3792), ('AF', 4, -33.9249, 18.4241),
  ('AF', 5, 33.5731, -7.5898), ('AF', 6, 5.6037, -0.187), ('AF', 7, 9.03, 38.74), ('AF', 8, 14.7167, -17.4677),
  ('AF', 9, 0.3476, 32.5825), ('AF', 10, -22.5609, 17.0658), ('AF', 11, 36.8065, 10.1815), ('AF', 12, -26.2041, 28.0473),
  ('NA', 1, 40.7128, -74.006), ('NA', 2, 34.0522, -118.2437), ('NA', 3, 41.8781, -87.6298), ('NA', 4, 43.6532, -79.3832),
  ('NA', 5, 19.4326, -99.1332), ('NA', 6, 49.2827, -123.1207), ('NA', 7, 39.7392, -104.9903), ('NA', 8, 25.7617, -80.1918),
  ('NA', 9, 14.6349, -90.5069), ('NA', 10, 45.5017, -73.5673), ('NA', 11, 61.2181, -149.9003), ('NA', 12, 8.9824, -79.5199),
  ('SA', 1, -34.6037, -58.3816), ('SA', 2, -23.5505, -46.6333), ('SA', 3, -22.9068, -43.1729), ('SA', 4, -33.4489, -70.6693),
  ('SA', 5, -12.0464, -77.0428), ('SA', 6, 4.711, -74.0721), ('SA', 7, -0.1807, -78.4678), ('SA', 8, -34.9011, -56.1645),
  ('SA', 9, -16.4897, -68.1193), ('SA', 10, -25.2637, -57.5759), ('SA', 11, 10.4806, -66.9036), ('SA', 12, 6.2442, -75.5812),
  ('OC', 1, -33.8688, 151.2093), ('OC', 2, -37.8136, 144.9631), ('OC', 3, -36.8485, 174.7633), ('OC', 4, -31.9505, 115.8605),
  ('OC', 5, -27.4698, 153.0251), ('OC', 6, -41.2865, 174.7762), ('OC', 7, -34.9285, 138.6007), ('OC', 8, -43.532, 172.6306),
  ('OC', 9, -18.1248, 178.4501), ('OC', 10, -9.4438, 147.1803), ('OC', 11, -42.8821, 147.3272), ('OC', 12, -12.4634, 130.8456)
) as c(continent, idx, lat, lng)
cross join (values (1, 0.0, 0.0), (2, 0.05, 0.07), (3, -0.06, 0.04)) as o(n, dlat, dlng);

-- ---------------------------------------------------------------------------------------------------------
-- Account deletion
-- ---------------------------------------------------------------------------------------------------------

-- Runs when a profile is deleted (directly or by the cascade from auth.users that delete-account triggers).
-- Open games of the account end (lobbies closed, running games forfeited). In finished games its ID is replaced by
-- a fresh random pseudonym per game: the opponent keeps the result and statistics, nothing links the games to
-- the deleted account or to each other, and its name disappears with the profile. Games without any remaining
-- account are deleted. Membership, invitations and rate-limit rows go by their foreign keys (on delete cascade).
create function public.geo_forget_profile() returns trigger
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_game uuid;
  alias uuid;
  touched uuid[] := '{}';
begin
  perform public.geo_close_games_of(old.id);
  delete from public.geo_games g where g.status = 'cancelled' and old.id in (g.host, g.guest);
  for v_game in select g.id from public.geo_games g where old.id in (g.host, g.guest) order by g.id for update loop
    alias := gen_random_uuid();
    touched := touched || v_game;
    update public.geo_guesses set user_id = alias where geo_guesses.game_id = v_game and user_id = old.id;
    update public.geo_rounds set ready_next = array_replace(ready_next, old.id, alias) where geo_rounds.game_id = v_game;
    update public.geo_games g set
      host = case when g.host = old.id then alias else g.host end,
      guest = case when g.guest = old.id then alias else g.guest end,
      forfeited_by = case when g.forfeited_by = old.id then alias else g.forfeited_by end,
      create_request = case when g.host = old.id then null else g.create_request end
    where g.id = v_game;
  end loop;
  delete from public.geo_games g
  where g.id = any(touched)
    and not exists (select 1 from public.profiles p where p.id in (g.host, g.guest) and p.id <> old.id);
  return old;
end;
$$;
revoke all on function public.geo_forget_profile() from public, anon, authenticated, service_role;

create trigger geo_forget_profile before delete on public.profiles
for each row execute function public.geo_forget_profile();
