-- Requires the existing public.profiles table and Supabase Storage.
-- Restrictive policies below prevent existing permissive policies from
-- granting browser writes to this bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('flagora-profile-avatars', 'flagora-profile-avatars', true, 3145728, array['image/webp'])
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'flagora-profile-avatars'
      and name = 'flagora-profile-avatars'
      and public
      and file_size_limit = 3145728
      and allowed_mime_types = array['image/webp']::text[]
  ) then
    raise exception 'Existing avatar bucket has incompatible settings';
  end if;
end;
$$;

create policy "Avatar bucket: deny direct inserts"
  on storage.objects as restrictive for insert to anon, authenticated
  with check (bucket_id <> 'flagora-profile-avatars');
create policy "Avatar bucket: deny direct updates"
  on storage.objects as restrictive for update to anon, authenticated
  using (bucket_id <> 'flagora-profile-avatars')
  with check (bucket_id <> 'flagora-profile-avatars');
create policy "Avatar bucket: deny direct deletes"
  on storage.objects as restrictive for delete to anon, authenticated
  using (bucket_id <> 'flagora-profile-avatars');

alter table public.profiles add column if not exists avatar_path text;

do $$
begin
  lock table public.profiles in access exclusive mode;
  if exists (
    select 1 from public.profiles
    where avatar_path is not null and avatar_path !~ (
      '^' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$'
    )
  ) then
    raise exception 'Invalid existing avatar paths; review and reconcile them before applying this migration';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_avatar_path_owner_check'
  ) then
    alter table public.profiles add constraint profiles_avatar_path_owner_check
      check (avatar_path is null or avatar_path ~ (
        '^' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$'
      ));
  end if;
end;
$$;

revoke update (avatar_path) on public.profiles from public, anon, authenticated;
grant select (id, avatar_path) on public.profiles to service_role;
grant update (avatar_path) on public.profiles to service_role;

do $$
begin
  if has_column_privilege('anon', 'public.profiles', 'avatar_path', 'update')
    or has_column_privilege('authenticated', 'public.profiles', 'avatar_path', 'update') then
    raise exception 'Existing grants permit direct avatar_path updates; review them before applying';
  end if;
end;
$$;

create table public.avatar_action_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  request_count integer not null check (request_count > 0)
);
alter table public.avatar_action_limits enable row level security;
revoke all on public.avatar_action_limits from public, anon, authenticated;

create function public.consume_avatar_action_limit(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_bucket timestamptz := to_timestamp(floor(extract(epoch from now()) / 60) * 60);
  current_count integer;
begin
  if auth.role() is distinct from 'service_role' or p_user_id is null then
    raise exception 'service role required';
  end if;

  insert into public.avatar_action_limits as limits (user_id, window_start, request_count)
  values (p_user_id, current_bucket, 1)
  on conflict (user_id) do update
  set request_count = case when limits.window_start = excluded.window_start then limits.request_count + 1 else 1 end,
      window_start = excluded.window_start
  returning request_count into current_count;
  if current_count > 10 then
    raise exception 'rate limit exceeded';
  end if;
end;
$$;

revoke all on function public.consume_avatar_action_limit(uuid) from public, anon, authenticated;
grant execute on function public.consume_avatar_action_limit(uuid) to service_role;
notify pgrst, 'reload schema';
