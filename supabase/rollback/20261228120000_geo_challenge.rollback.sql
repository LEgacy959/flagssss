-- Rollback for supabase/migrations/20261228120000_geo_challenge.sql
--
-- NOT a migration: never copy this file into supabase/migrations/. Run it once, manually, as the database owner,
-- only after the frontend flag geoChallenge is off (see docs/geo-challenge-deployment.md).
-- Tested in supabase/tests/geoChallengeRelease.test.ts.
--
-- DESTRUCTIVE: deletes all Geo Challenge data (members, invitations, locations, games). Nothing outside geo_* is
-- touched except the trigger geo_forget_profile on public.profiles, which this migration added. No cascade: if
-- anything else depends on a geo object, the script fails and changes nothing.

begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.geo_members') is null then
    raise exception 'Geo Challenge migration 20261228120000 is not applied; nothing to roll back';
  end if;
end;
$$;

drop trigger geo_forget_profile on public.profiles;

drop function
  public.geo_forget_profile, public.geo_my_stats, public.geo_my_games, public.geo_game_state, public.geo_game_guess,
  public.geo_game_action, public.geo_game_join, public.geo_game_update, public.geo_game_create,
  public.geo_owner_location_set_active, public.geo_owner_location_add, public.geo_owner_locations,
  public.geo_owner_settings, public.geo_owner_member_action, public.geo_owner_members,
  public.geo_invitation_accept, public.geo_invitation_revoke, public.geo_invitation_list, public.geo_invitation_create,
  public.geo_access, public.geo_bootstrap_owner, public.geo_valid_settings, public.geo_has_open_game,
  public.geo_close_games_of, public.geo_refresh, public.geo_schedule_round, public.geo_points, public.geo_distance_km,
  public.geo_consume_limit, public.geo_owner, public.geo_actor, public.geo_account;

drop table
  public.geo_guesses, public.geo_rounds, public.geo_games, public.geo_locations, public.geo_action_limits,
  public.geo_invitations, public.geo_members, public.geo_settings;

commit;
