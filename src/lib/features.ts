export const features = {
  friendsBackend: true,
  /** Account XP pilot (World · Schwer). Backend live since 2026-12-13 (XP migrations, run-submit with xp). */
  accountXp: true,
  /**
   * Private Geo Challenge (invite-only). Off until migration 20261228120000_geo_challenge.sql is deployed and the
   * owner is bootstrapped. Only hides the UI: access is enforced by the geo_* RPCs on the server.
   */
  geoChallenge: false,
};
