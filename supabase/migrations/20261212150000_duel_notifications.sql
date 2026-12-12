create table public.friend_duel_notifications (
  duel_id uuid primary key references public.friend_duels(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  updated_at timestamptz not null default clock_timestamp()
);

alter table public.friend_duel_notifications enable row level security;
revoke all on public.friend_duel_notifications from public, anon, authenticated;
grant select on public.friend_duel_notifications to authenticated;

create policy "Users can read their own duel notifications"
  on public.friend_duel_notifications for select to authenticated
  using (user_id = auth.uid());

create function public.notify_friend_duel_change() returns trigger
language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  insert into public.friend_duel_notifications (duel_id, user_id)
  values (new.id, new.challenged)
  on conflict (duel_id) do update set updated_at = clock_timestamp();
  return new;
end;
$$;

revoke all on function public.notify_friend_duel_change() from public, anon, authenticated;

create trigger friend_duel_notification_created
  after insert on public.friend_duels
  for each row execute function public.notify_friend_duel_change();

create trigger friend_duel_notification_status
  after update of status on public.friend_duels
  for each row when (old.status is distinct from new.status)
  execute function public.notify_friend_duel_change();

alter publication supabase_realtime add table public.friend_duel_notifications;
