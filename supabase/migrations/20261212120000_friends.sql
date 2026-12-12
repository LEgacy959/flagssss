create table public.friend_relations (
  user_low uuid not null references public.profiles(id) on delete cascade,
  user_high uuid not null references public.profiles(id) on delete cascade,
  requested_by uuid not null references public.profiles(id) on delete cascade,
  status text not null check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  primary key (user_low, user_high),
  check (user_low < user_high),
  check (requested_by in (user_low, user_high))
);

create table public.friend_blocks (
  blocker uuid not null references public.profiles(id) on delete cascade,
  blocked uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);

create index friend_relations_user_high_idx on public.friend_relations (user_high);

create table public.friend_search_limits (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  window_start timestamptz not null,
  request_count integer not null check (request_count > 0)
);

create table public.friend_action_limits (
  user_id uuid not null references public.profiles(id) on delete cascade,
  bucket text not null,
  window_start timestamptz not null,
  request_count integer not null check (request_count > 0),
  primary key (user_id, bucket)
);

alter table public.friend_relations enable row level security;
alter table public.friend_blocks enable row level security;
alter table public.friend_search_limits enable row level security;
alter table public.friend_action_limits enable row level security;
revoke all on public.friend_relations, public.friend_blocks, public.friend_search_limits, public.friend_action_limits from public, anon, authenticated;

create function public.friend_actor() returns uuid
language plpgsql security definer set search_path = pg_catalog, public, auth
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
revoke all on function public.friend_actor() from public, anon, authenticated;

create function public.friend_consume_limit(p_actor uuid, p_bucket text, p_limit integer, p_window interval)
returns boolean
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  used integer;
  v_now timestamptz := clock_timestamp();
begin
  insert into public.friend_action_limits as limits (user_id, bucket, window_start, request_count)
  values (p_actor, p_bucket, v_now, 1)
  on conflict on constraint friend_action_limits_pkey do update set
    window_start = case when limits.window_start <= v_now - p_window then v_now else limits.window_start end,
    request_count = case when limits.window_start <= v_now - p_window then 1 else least(limits.request_count + 1, p_limit + 1) end
  returning limits.request_count into used;
  return used <= p_limit;
end;
$$;
revoke all on function public.friend_consume_limit(uuid, text, integer, interval) from public, anon, authenticated;

create function public.friend_search(p_username text)
returns table (user_id uuid, username text, avatar_key text, avatar_path text, relationship text)
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := public.friend_actor();
  used integer;
begin
  -- Return error statuses instead of raising, so rejected attempts remain counted.
  insert into public.friend_search_limits as limits (user_id, window_start, request_count)
  values (actor, now(), 1)
  on conflict on constraint friend_search_limits_pkey do update set
    window_start = case when limits.window_start <= now() - interval '1 minute' then now() else limits.window_start end,
    request_count = case when limits.window_start <= now() - interval '1 minute' then 1 else least(limits.request_count + 1, 31) end
  returning limits.request_count into used;
  if used > 30 then
    return query select null::uuid, null::text, null::text, null::text, 'rate_limited'::text;
    return;
  end if;
  if p_username is null or octet_length(p_username) > 20 or p_username !~ '^[a-z0-9_]{3,20}$' then
    return query select null::uuid, null::text, null::text, null::text, 'invalid'::text;
    return;
  end if;
  return query
    select p.id, p.username, p.avatar_key, p.avatar_path,
      case
        when b.blocker is not null then 'blocked'
        when r.status = 'accepted' then 'friends'
        when r.requested_by = actor then 'outgoing'
        when r.status = 'pending' then 'incoming'
        else 'none'
      end
    from public.profiles p
    join auth.users u on u.id = p.id and u.is_anonymous = false
    left join public.friend_relations r on r.user_low = least(actor, p.id) and r.user_high = greatest(actor, p.id)
    left join public.friend_blocks b on b.blocker = actor and b.blocked = p.id
    where lower(p.username) = p_username and p.id <> actor
      and not exists (select 1 from public.friend_blocks x where x.blocker = p.id and x.blocked = actor)
    limit 1;
end;
$$;

create function public.friend_list()
returns table (user_id uuid, username text, avatar_key text, avatar_path text, relationship text)
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := public.friend_actor();
begin
  return query
    select p.id, p.username, p.avatar_key, p.avatar_path,
      case when r.status = 'accepted' then 'friends' when r.requested_by = actor then 'outgoing' else 'incoming' end
    from public.friend_relations r
    join public.profiles p on p.id = case when r.user_low = actor then r.user_high else r.user_low end
    where actor in (r.user_low, r.user_high)
    union all
    select p.id,
      case when x.blocker is not null then 'Blockiertes Profil' else p.username end,
      case when x.blocker is not null then 'indigo' else p.avatar_key end,
      case when x.blocker is not null then null else p.avatar_path end,
      'blocked'::text
    from public.friend_blocks b join public.profiles p on p.id = b.blocked
    left join public.friend_blocks x on x.blocker = b.blocked and x.blocked = actor
    where b.blocker = actor
    order by 2;
end;
$$;

create function public.friend_mutate(p_action text, p_target uuid) returns text
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := public.friend_actor();
  low_id uuid;
  high_id uuid;
  relation public.friend_relations%rowtype;
begin
  if not public.friend_consume_limit(actor, 'all', 60, interval '1 minute') then
    return 'rate_limited';
  end if;
  if p_target is null or p_target = actor or p_action is null
    or p_action not in ('send', 'accept', 'decline', 'cancel', 'remove', 'block', 'unblock') then
    return 'invalid';
  end if;
  if p_action = 'send' then
    if not public.friend_consume_limit(actor, 'send', 10, interval '1 minute') then
      return 'rate_limited';
    end if;
  elsif p_action in ('block', 'unblock') then
    if not public.friend_consume_limit(actor, 'block', 20, interval '1 minute') then
      return 'rate_limited';
    end if;
  elsif not public.friend_consume_limit(actor, 'manage', 30, interval '1 minute') then
    return 'rate_limited';
  end if;
  low_id := least(actor, p_target);
  high_id := greatest(actor, p_target);
  perform pg_advisory_xact_lock(hashtextextended(low_id::text || ':' || high_id::text, 0));
  if not exists (
    select 1 from public.profiles p join auth.users u on u.id = p.id
    where p.id = p_target and u.is_anonymous = false
  ) then
    return 'unavailable';
  end if;
  if p_action = 'send' then
    delete from public.friend_action_limits l
    where l.user_id = actor and l.bucket like 'target:%'
      and l.window_start <= clock_timestamp() - interval '10 minutes';
  end if;
  if p_action = 'send'
    and not public.friend_consume_limit(actor, 'target:' || p_target::text, 3, interval '10 minutes') then
    return 'rate_limited';
  end if;
  select * into relation from public.friend_relations r where r.user_low = low_id and r.user_high = high_id;
  if p_action = 'block' then
    insert into public.friend_blocks (blocker, blocked) values (actor, p_target) on conflict do nothing;
    delete from public.friend_relations r where r.user_low = low_id and r.user_high = high_id;
  elsif p_action = 'unblock' then
    delete from public.friend_blocks b where b.blocker = actor and b.blocked = p_target;
  elsif p_action = 'send' then
    if relation.user_low is not null or exists (
      select 1 from public.friend_blocks b where (b.blocker = actor and b.blocked = p_target) or (b.blocker = p_target and b.blocked = actor)
    ) then
      return 'unavailable';
    end if;
    insert into public.friend_relations (user_low, user_high, requested_by, status) values (low_id, high_id, actor, 'pending');
  elsif p_action = 'accept' and relation.status = 'pending' and relation.requested_by = p_target then
    update public.friend_relations r set status = 'accepted' where r.user_low = low_id and r.user_high = high_id;
  elsif p_action = 'decline' and relation.status = 'pending' and relation.requested_by = p_target
     or p_action = 'cancel' and relation.status = 'pending' and relation.requested_by = actor
     or p_action = 'remove' and relation.status = 'accepted' then
    delete from public.friend_relations r where r.user_low = low_id and r.user_high = high_id;
  else
    return 'unavailable';
  end if;
  return 'ok';
end;
$$;

revoke all on function public.friend_search(text), public.friend_list(), public.friend_mutate(text, uuid) from public, anon;
grant execute on function public.friend_search(text), public.friend_list(), public.friend_mutate(text, uuid) to authenticated;
