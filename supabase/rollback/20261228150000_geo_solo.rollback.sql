-- Rollback for supabase/migrations/20261228150000_geo_solo.sql
--
-- NOT a migration: never copy this file into supabase/migrations/. Run it once, manually, as the database owner.
-- Must run before 20261228120000_geo_challenge.rollback.sql, whose tables and functions the solo mode uses.
-- Tested in supabase/tests/geoSolo.test.ts.
--
-- DESTRUCTIVE: deletes all solo games and solo statistics. Duels, members and locations stay as they are. No cascade.

begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.geo_solo_games') is null then
    raise exception 'Geo solo migration 20261228150000 is not applied; nothing to roll back';
  end if;
end;
$$;

drop function
  public.geo_solo_stats, public.geo_solo_history, public.geo_solo_state, public.geo_solo_leave, public.geo_solo_next,
  public.geo_solo_guess, public.geo_solo_create, public.geo_solo_refresh;

drop table public.geo_solo_rounds, public.geo_solo_games;

commit;
