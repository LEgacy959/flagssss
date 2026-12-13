create table public.verified_run_xp (
  run_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  xp integer not null check (xp >= 0),
  awarded_at timestamptz not null default now()
);

create index verified_run_xp_user_id on public.verified_run_xp(user_id);

alter table public.verified_run_xp enable row level security;
revoke all on public.verified_run_xp from public, anon, authenticated, service_role;

create function public.award_verified_run_xp(p_run_id uuid) returns integer
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare
  run_row public.game_runs%rowtype;
  awarded integer;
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
    or run_row.difficulty not in ('easy', 'medium', 'hard', 'expert')
    or run_row.mode not in ('world', 'continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily') then
    raise exception 'invalid verified run' using errcode = '22023';
  end if;

  awarded := round(
    (run_row.correct * 10 + run_row.best_combo * 3 + case when run_row.mode = 'daily' then 50 else 0 end)
    * case run_row.difficulty when 'easy' then 1.0 when 'medium' then 1.3 when 'hard' then 1.7 else 2.2 end
  )::integer;

  insert into public.verified_run_xp(run_id, user_id, xp)
  values (run_row.id, run_row.user_id, awarded)
  on conflict (run_id) do nothing;

  select xp into awarded from public.verified_run_xp where run_id = run_row.id;
  return awarded;
end;
$$;

create function public.get_my_verified_run_xp() returns bigint
language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := auth.uid();
  total bigint;
begin
  if actor is null or not exists (
    select 1 from auth.users u where u.id = actor and u.is_anonymous = false
  ) then
    raise exception 'Ein reguläres Konto ist erforderlich.' using errcode = '42501';
  end if;
  select coalesce(sum(xp), 0) into total from public.verified_run_xp where user_id = actor;
  return total;
end;
$$;

revoke all on function public.award_verified_run_xp(uuid) from public, anon, authenticated;
grant execute on function public.award_verified_run_xp(uuid) to service_role;
revoke all on function public.get_my_verified_run_xp() from public, anon;
grant execute on function public.get_my_verified_run_xp() to authenticated;
