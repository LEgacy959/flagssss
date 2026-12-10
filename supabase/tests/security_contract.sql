begin;

create extension if not exists pgtap with schema extensions;
select plan(13);

select ok(
  (select bool_and(relrowsecurity) from pg_class where oid in (
    'public.profiles'::regclass,
    'public.profile_stats'::regclass,
    'public.run_sessions'::regclass,
    'public.game_runs'::regclass,
    'public.legacy_imports'::regclass,
    'public.leaderboard_entries'::regclass,
    'public.game_action_rate_limits'::regclass
  )),
  'RLS is enabled on all user and leaderboard tables'
);

select ok(has_table_privilege('anon', 'public.profiles', 'select'), 'anonymous users can read public profile fields');
select ok(has_table_privilege('anon', 'public.public_profiles', 'select'), 'anonymous users can read the restricted public profile view');
select ok(not has_table_privilege('anon', 'public.profile_stats', 'select'), 'anonymous users cannot read raw profile statistics');
select ok(has_table_privilege('authenticated', 'public.profile_stats', 'select'), 'authenticated users can read statistics protected by owner RLS');
select ok(not has_table_privilege('anon', 'public.game_runs', 'select'), 'anonymous users cannot read private game history');
select ok(not has_table_privilege('anon', 'public.leaderboard_entries', 'select'), 'leaderboard aggregates are exposed only through restricted RPCs');
select ok(not has_table_privilege('authenticated', 'public.game_action_rate_limits', 'select'), 'users cannot inspect rate-limit records');
select ok(has_column_privilege('authenticated', 'public.profiles', 'username', 'update'), 'authenticated users can update the username column');
select ok(not has_function_privilege('anon', 'public.record_game_answer(uuid,uuid,integer,jsonb,jsonb,boolean,bigint,integer,integer,integer)', 'execute'), 'anonymous users cannot advance or alter server score state');
select ok(has_function_privilege('anon', 'public.get_leaderboard_page(text,text,text,integer,integer)', 'execute'), 'public leaderboard data is available through the scoped RPC');
select ok(not has_function_privilege('authenticated', 'public.consume_game_action_limit(uuid,text)', 'execute'), 'users cannot modify server-side rate limits');
select ok(has_function_privilege('service_role', 'public.consume_game_action_limit(uuid,text)', 'execute'), 'Edge Functions can apply server-side rate limits');

select * from finish();
rollback;
