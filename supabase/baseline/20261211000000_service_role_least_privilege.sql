revoke all privileges on table
  public.profiles,
  public.profile_stats,
  public.run_sessions,
  public.game_runs,
  public.legacy_imports,
  public.leaderboard_entries,
  public.game_action_rate_limits
from service_role;

grant select (
  id,
  user_id,
  config,
  question_set,
  status,
  expires_at,
  current_index,
  current_combo,
  score_total,
  best_combo,
  hint_count,
  question_started_at,
  created_at,
  correct_total,
  answer_ms_total,
  answer_log
) on table public.run_sessions to service_role;

grant select (
  id,
  submitted_at,
  score,
  correct,
  total_questions,
  duration_ms
) on table public.game_runs to service_role;

grant select (migration_id, user_id, created_at)
  on table public.legacy_imports to service_role;
grant insert (user_id, migration_id, imported_data)
  on table public.legacy_imports to service_role;
