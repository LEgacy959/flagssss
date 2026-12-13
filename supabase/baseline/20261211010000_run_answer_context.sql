create or replace function public.get_run_answer_context(
  p_run_id uuid,
  p_user_id uuid
)
returns table (
  id uuid,
  user_id uuid,
  config jsonb,
  question_set jsonb,
  status text,
  expires_at timestamptz,
  current_index integer,
  current_combo integer,
  score_total bigint,
  best_combo integer,
  hint_count integer,
  question_started_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' or p_run_id is null or p_user_id is null then
    raise exception 'service role required';
  end if;

  perform public.consume_game_action_limit(p_user_id, 'run-answer');

  return query
  select
    rs.id,
    rs.user_id,
    rs.config,
    rs.question_set,
    rs.status,
    rs.expires_at,
    rs.current_index,
    rs.current_combo,
    rs.score_total,
    rs.best_combo,
    rs.hint_count,
    rs.question_started_at
  from public.run_sessions rs
  where rs.id = p_run_id and rs.user_id = p_user_id;
end;
$$;

revoke all on function public.get_run_answer_context(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_run_answer_context(uuid, uuid) to service_role;
