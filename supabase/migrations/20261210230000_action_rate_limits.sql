create table public.game_action_rate_limits (
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null,
  window_start timestamptz not null,
  request_count integer not null check (request_count > 0),
  primary key (user_id, action, window_start)
);

create index game_action_rate_limits_window_idx on public.game_action_rate_limits (window_start);
alter table public.game_action_rate_limits enable row level security;
revoke all on public.game_action_rate_limits from public, anon, authenticated;
grant all on public.game_action_rate_limits to service_role;

create or replace function public.consume_game_action_limit(p_user_id uuid, p_action text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  bucket_seconds integer;
  max_requests integer;
  current_bucket timestamptz;
  current_count integer;
begin
  if auth.role() is distinct from 'service_role' or p_user_id is null then
    raise exception 'service role required';
  end if;

  case p_action
    when 'run-answer' then bucket_seconds := 60; max_requests := 120;
    when 'run-next' then bucket_seconds := 60; max_requests := 130;
    when 'run-hint' then bucket_seconds := 60; max_requests := 30;
    when 'run-submit' then bucket_seconds := 60; max_requests := 10;
    when 'legacy-import' then bucket_seconds := 3600; max_requests := 20;
    when 'delete-account' then bucket_seconds := 86400; max_requests := 3;
    else raise exception 'invalid rate limit action';
  end case;

  current_bucket := to_timestamp(
    floor(extract(epoch from now()) / bucket_seconds) * bucket_seconds
  );
  insert into public.game_action_rate_limits as limits (user_id, action, window_start, request_count)
  values (p_user_id, p_action, current_bucket, 1)
  on conflict (user_id, action, window_start)
  do update set request_count = limits.request_count + 1
  returning request_count into current_count;

  if current_count > max_requests then
    raise exception 'rate limit exceeded';
  end if;

  delete from public.game_action_rate_limits
  where window_start < now() - interval '1 day';
end;
$$;

revoke all on function public.consume_game_action_limit(uuid, text) from public, anon, authenticated;
grant execute on function public.consume_game_action_limit(uuid, text) to service_role;
