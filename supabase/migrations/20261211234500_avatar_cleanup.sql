create table public.avatar_cleanup_queue (
  path text primary key,
  user_id uuid not null,
  state text not null check (state in ('pending', 'deleting')),
  available_at timestamptz not null default now(),
  last_success_at timestamptz,
  claim_token uuid,
  claim_until timestamptz,
  constraint avatar_cleanup_owner_check check (
    path ~ ('^' || user_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$')
  )
);
alter table public.avatar_cleanup_queue enable row level security;
revoke all on public.avatar_cleanup_queue from public, anon, authenticated;

create function public.guard_avatar_cleanup_path()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_state text;
begin
  if new.avatar_path is not null and (tg_op = 'INSERT' or new.avatar_path is distinct from old.avatar_path) then
    select state into v_state from public.avatar_cleanup_queue
      where path = new.avatar_path for update;
    if v_state = 'deleting' then
      raise exception 'avatar_path_pending_cleanup';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard_avatar_cleanup_path
  before insert or update of avatar_path on public.profiles
  for each row execute function public.guard_avatar_cleanup_path();
revoke all on function public.guard_avatar_cleanup_path() from public, anon, authenticated;

create function public.queue_deleted_profile_avatar()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.avatar_path is not null then
    if old.avatar_path ~ ('^' || old.id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$') then
      insert into public.avatar_cleanup_queue (path, user_id, state)
        values (old.avatar_path, old.id, 'pending') on conflict (path) do nothing;
    else
      raise warning 'Deleted profile had an invalid avatar path; manual review required';
    end if;
  end if;
  return old;
end;
$$;
create trigger queue_deleted_profile_avatar
  before delete on public.profiles
  for each row execute function public.queue_deleted_profile_avatar();
revoke all on function public.queue_deleted_profile_avatar() from public, anon, authenticated;

create function public.register_avatar_upload(p_user_id uuid, p_path text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' or p_user_id is null or p_path is null then
    raise exception 'service role required';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'profile not found';
  end if;
  insert into public.avatar_cleanup_queue (path, user_id, state, available_at)
    values (p_path, p_user_id, 'pending', now() + interval '15 minutes');
end;
$$;

create function public.commit_avatar_change(p_user_id uuid, p_expected_path text, p_new_path text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_current text;
begin
  if auth.role() is distinct from 'service_role' or p_user_id is null then
    raise exception 'service role required';
  end if;
  select avatar_path into v_current from public.profiles where id = p_user_id for update;
  if not found or v_current is distinct from p_expected_path then
    return false;
  end if;
  if p_new_path is not null then
    perform 1 from public.avatar_cleanup_queue
      where path = p_new_path and user_id = p_user_id and state = 'pending' for update;
    if not found then return false; end if;
  end if;
  if p_expected_path is not null then
    insert into public.avatar_cleanup_queue (path, user_id, state)
      values (p_expected_path, p_user_id, 'pending')
      on conflict (path) do nothing;
  end if;
  update public.profiles set avatar_path = p_new_path where id = p_user_id;
  if p_new_path is not null then
    delete from public.avatar_cleanup_queue where path = p_new_path and user_id = p_user_id and state = 'pending';
  end if;
  return true;
end;
$$;

create function public.claim_avatar_cleanup(p_limit integer)
returns table (path text, user_id uuid, claim_token uuid)
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' or p_limit is null or p_limit not between 1 and 50 then
    raise exception 'invalid cleanup request';
  end if;
  return query
    with candidates as (
      select q.path from public.avatar_cleanup_queue q
      where q.available_at <= now()
        and (q.claim_until is null or q.claim_until <= now())
        and not exists (select 1 from public.profiles p where p.avatar_path = q.path)
      order by case when q.last_success_at is null then 0 else 1 end, q.available_at, q.path
      limit p_limit for update of q skip locked
    )
    update public.avatar_cleanup_queue q
    set state = 'deleting', claim_token = gen_random_uuid(), claim_until = now() + interval '5 minutes'
    from candidates c where q.path = c.path
    returning q.path, q.user_id, q.claim_token;
end;
$$;

create function public.finish_avatar_cleanup(p_path text, p_claim_token uuid, p_success boolean)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' or p_path is null or p_claim_token is null or p_success is null then
    raise exception 'invalid cleanup request';
  end if;
  update public.avatar_cleanup_queue
    set claim_token = null, claim_until = null,
        available_at = now() + case when p_success then interval '1 day' else interval '5 minutes' end,
        last_success_at = case when p_success then now() else last_success_at end
    where path = p_path and state = 'deleting' and claim_token = p_claim_token;
  return found;
end;
$$;

revoke all on function public.register_avatar_upload(uuid, text) from public, anon, authenticated;
revoke all on function public.commit_avatar_change(uuid, text, text) from public, anon, authenticated;
revoke all on function public.claim_avatar_cleanup(integer) from public, anon, authenticated;
revoke all on function public.finish_avatar_cleanup(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.register_avatar_upload(uuid, text) to service_role;
grant execute on function public.commit_avatar_change(uuid, text, text) to service_role;
grant execute on function public.claim_avatar_cleanup(integer) to service_role;
grant execute on function public.finish_avatar_cleanup(text, uuid, boolean) to service_role;
notify pgrst, 'reload schema';
