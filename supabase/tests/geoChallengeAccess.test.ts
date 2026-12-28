import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createGeoDb, USERS } from './geoTestDb.ts';

const { owner, bob, clara, dora, outsider, anonymous } = USERS;

const CLIENT_RPCS = [
  "select public.geo_invitation_create()",
  "select public.geo_invitation_list()",
  `select public.geo_invitation_revoke('${owner}')`,
  "select public.geo_owner_members()",
  `select public.geo_owner_member_action('${bob}', 'remove')`,
  "select public.geo_owner_settings(true, false)",
  "select public.geo_owner_locations()",
  "select public.geo_game_create('mock', 'move', 3, array['EU'], 60, 15)",
  `select public.geo_game_state('${owner}')`,
  `select public.geo_game_join('${owner}')`,
  `select public.geo_game_action('${owner}', 'start')`,
  `select public.geo_game_guess('${owner}', 1, 0, 0)`,
  "select public.geo_my_games()",
  "select public.geo_my_stats()",
];

describe('Geo Challenge access and invitations', () => {
  it('denies anon, guests and non-members on every endpoint and keeps tables and helpers private', async () => {
    const { db, as, admin } = await createGeoDb();
    try {
      await db.exec('reset role; set role anon');
      await assert.rejects(db.query('select public.geo_access()'), /permission denied/i);
      for (const sql of CLIENT_RPCS) await assert.rejects(db.query(sql), /permission denied/i, sql);
      await assert.rejects(db.query("select public.geo_invitation_accept('x')"), /permission denied/i);
      await db.exec('reset role; set role authenticated');

      for (const id of ['', anonymous]) {
        await as(id);
        assert.deepEqual((await db.query<{ v: unknown }>('select public.geo_access() as v')).rows[0].v, { member: false, role: null });
        for (const sql of CLIENT_RPCS) await assert.rejects(db.query(sql), /reguläres Konto/, sql);
        await assert.rejects(db.query("select public.geo_invitation_accept('x')"), /reguläres Konto/);
      }

      await as(outsider);
      assert.deepEqual((await db.query<{ v: unknown }>('select public.geo_access() as v')).rows[0].v, { member: false, role: null });
      for (const sql of CLIENT_RPCS) await assert.rejects(db.query(sql), /Kein Zugang zu Geo Challenge/, sql);

      for (const table of ['geo_settings', 'geo_members', 'geo_invitations', 'geo_action_limits', 'geo_locations', 'geo_games', 'geo_rounds', 'geo_guesses']) {
        await assert.rejects(db.query(`select * from public.${table}`), /permission denied/i, table);
      }
      await assert.rejects(db.query("insert into public.geo_members (user_id, role) values ($1, 'member')", [outsider]), /permission denied/i);
      for (const helper of [
        `select public.geo_bootstrap_owner('${outsider}')`,
        'select public.geo_actor()', 'select public.geo_owner()', 'select public.geo_account()',
        `select public.geo_refresh('${owner}')`, 'select public.geo_points(1)', 'select public.geo_distance_km(0,0,0,0)',
        `select public.geo_consume_limit('${outsider}', 'guess', 999, interval '1 minute')`,
        `select public.geo_close_games_of('${owner}')`,
      ]) {
        await assert.rejects(db.query(helper), /permission denied/i, helper);
      }

      // Geo Challenge never needs the service role: tables, helpers and the bootstrap are closed to it as well.
      await db.exec('reset role; set role service_role');
      await assert.rejects(db.query('select * from public.geo_guesses'), /permission denied/i);
      await assert.rejects(db.query('select * from public.geo_locations'), /permission denied/i);
      await assert.rejects(db.query(`select public.geo_bootstrap_owner('${outsider}')`), /permission denied/i);
      await assert.rejects(db.query(`select public.geo_refresh('${owner}')`), /permission denied/i);
      await db.exec('reset role; set role authenticated');

      // Bootstrap is a one-time, database-owner-only step.
      assert.equal((await admin<{ v: string }>('select public.geo_bootstrap_owner($1) as v', [owner]))[0].v, 'ok');
      await assert.rejects(admin('select public.geo_bootstrap_owner($1)', [bob]), /already has an owner/);
      await assert.rejects(admin('select public.geo_bootstrap_owner($1)', [anonymous]), /already has an owner/);
      await as(owner);
      assert.deepEqual((await db.query<{ v: unknown }>('select public.geo_access() as v')).rows[0].v, { member: true, role: 'owner', invitations_enabled: true });
    } finally {
      await db.close();
    }
  });

  it('handles single-use, expiring, revocable, hashed invitations and member invites', async () => {
    const { db, as, admin, scalar } = await createGeoDb();
    try {
      await admin('select public.geo_bootstrap_owner($1)', [owner]);
      const create = async () => scalar<{ status: string; token?: string; id?: string; expires_at?: string }>('select public.geo_invitation_create() as v');
      const accept = async (token: string) => scalar<string>('select public.geo_invitation_accept($1) as v', [token]);
      const clearLimits = () => admin('delete from public.geo_action_limits');

      await as(owner);
      const first = await create();
      assert.equal(first.status, 'ok');
      assert.match(first.token!, /^[0-9a-f]{64}$/);
      const days = (Date.parse(first.expires_at!) - Date.now()) / 86_400_000;
      assert.ok(days > 6.99 && days <= 7, `expires in ${days} days`);
      // Only the hash is stored; the token never appears in the table or in list results.
      const stored = await admin<{ token_hash: string }>('select token_hash from public.geo_invitations');
      assert.equal(stored.length, 1);
      assert.notEqual(stored[0].token_hash, first.token);
      assert.doesNotMatch(JSON.stringify(await admin('select * from public.geo_invitations')), new RegExp(first.token!));
      assert.doesNotMatch(JSON.stringify(await scalar('select public.geo_invitation_list() as v')), new RegExp(first.token!));

      await as(bob);
      assert.equal(await accept('not-a-token'), 'invalid');
      assert.equal(await accept('0'.repeat(64)), 'invalid');
      assert.equal(await accept(first.token!), 'ok');
      assert.equal((await scalar<{ member: boolean }>('select public.geo_access() as v')).member, true);
      assert.equal(await accept(first.token!), 'already_member');
      await as(clara);
      assert.equal(await accept(first.token!), 'used');
      await clearLimits();

      // A member may invite; invitees may invite in turn.
      await as(bob);
      const fromBob = await create();
      assert.equal(fromBob.status, 'ok');
      await as(clara);
      assert.equal(await accept(fromBob.token!), 'ok');
      const fromClara = await create();
      assert.equal(fromClara.status, 'ok');

      // Lists: members see their own invitations only, the owner sees all.
      await as(bob);
      const bobList = await scalar<{ created_by: string; state: string }[]>('select public.geo_invitation_list() as v');
      assert.deepEqual(bobList.map((i) => [i.created_by, i.state]), [[bob, 'used']]);
      await assert.rejects(db.query('select public.geo_owner_members()'), /Nur der Besitzer/);
      await as(owner);
      assert.equal((await scalar<unknown[]>('select public.geo_invitation_list() as v')).length, 3);

      // Expired.
      await as(owner);
      const expiring = await create();
      await admin("update public.geo_invitations set created_at = created_at - interval '8 days', expires_at = clock_timestamp() - interval '1 second' where id = $1", [expiring.id]);
      await as(dora);
      assert.equal(await accept(expiring.token!), 'expired');

      // Revoked: only by the creator or the owner.
      await as(bob);
      const revocable = await create();
      await as(clara);
      assert.equal(await scalar('select public.geo_invitation_revoke($1) as v', [revocable.id]), 'unavailable');
      await as(bob);
      assert.equal(await scalar('select public.geo_invitation_revoke($1) as v', [revocable.id]), 'ok');
      assert.equal(await scalar('select public.geo_invitation_revoke($1) as v', [revocable.id]), 'unavailable');
      await as(dora);
      assert.equal(await accept(revocable.token!), 'revoked');
      await as(owner);
      assert.equal(await scalar('select public.geo_invitation_revoke($1) as v', [fromClara.id]), 'ok');
      await as(dora);
      assert.equal(await accept(fromClara.token!), 'revoked');

      // Rate limit counts every attempt, including invalid ones, and blocks even a valid token.
      await clearLimits();
      await as(owner);
      const valid = await create();
      await as(dora);
      for (let i = 0; i < 5; i += 1) assert.equal(await accept('f'.repeat(64)), 'invalid');
      assert.equal(await accept(valid.token!), 'rate_limited');
      await clearLimits();
      assert.equal(await accept(valid.token!), 'ok');

      // Creation limit: 10 per hour per account.
      await clearLimits();
      await as(bob);
      for (let i = 0; i < 10; i += 1) assert.equal((await create()).status, 'ok');
      assert.equal((await create()).status, 'rate_limited');
    } finally {
      await db.close();
    }
  });

  it('lets the owner disable invitations, remove, ban and unban members', async () => {
    const { db, as, admin, scalar } = await createGeoDb();
    try {
      await admin('select public.geo_bootstrap_owner($1)', [owner]);
      const invite = async (from: string, to: string) => {
        await as(from);
        const { token } = await scalar<{ token: string }>('select public.geo_invitation_create() as v');
        await as(to);
        return scalar<string>('select public.geo_invitation_accept($1) as v', [token]);
      };
      assert.equal(await invite(owner, bob), 'ok');
      assert.equal(await invite(bob, clara), 'ok');

      // Members cannot use owner functions.
      await as(bob);
      await assert.rejects(db.query('select public.geo_owner_settings(false, true)'), /Nur der Besitzer/);
      await assert.rejects(db.query('select public.geo_owner_member_action($1, $2)', [clara, 'remove']), /Nur der Besitzer/);

      // Disabling invitations blocks creation and acceptance; open ones can be revoked in bulk.
      await as(clara);
      const pending = await scalar<{ token: string }>('select public.geo_invitation_create() as v');
      await as(owner);
      assert.equal(await scalar('select public.geo_owner_settings(false, false) as v'), 'ok');
      assert.equal((await scalar<{ invitations_enabled: boolean }>('select public.geo_access() as v')).invitations_enabled, false);
      await as(bob);
      assert.equal((await scalar<{ status: string }>('select public.geo_invitation_create() as v')).status, 'disabled');
      await as(dora);
      assert.equal(await scalar('select public.geo_invitation_accept($1) as v', [pending.token]), 'disabled');
      await as(owner);
      assert.equal(await scalar('select public.geo_owner_settings(true, true) as v'), 'ok');
      await as(dora);
      assert.equal(await scalar('select public.geo_invitation_accept($1) as v', [pending.token]), 'revoked');
      await admin('delete from public.geo_action_limits');

      // Removing a member revokes their open invitations and ends their games; they lose all access.
      await as(clara);
      const claraInvite = await scalar<{ token: string }>('select public.geo_invitation_create() as v');
      const lobby = await scalar<{ game_id: string }>("select public.geo_game_create('mock', 'move', 3, array['EU'], 60, 15) as v");
      await as(owner);
      assert.equal(await scalar('select public.geo_owner_member_action($1, $2) as v', [owner, 'remove']), 'invalid');
      assert.equal(await scalar('select public.geo_owner_member_action($1, $2) as v', [clara, 'remove']), 'ok');
      assert.equal(await scalar('select public.geo_owner_member_action($1, $2) as v', [clara, 'remove']), 'unavailable');
      assert.equal((await admin<{ status: string }>('select status from public.geo_games where id = $1', [lobby.game_id]))[0].status, 'cancelled');
      await as(clara);
      assert.equal((await scalar<{ member: boolean }>('select public.geo_access() as v')).member, false);
      await assert.rejects(db.query('select public.geo_game_state($1)', [lobby.game_id]), /Kein Zugang/);
      await assert.rejects(db.query('select public.geo_my_stats()'), /Kein Zugang/);
      await assert.rejects(db.query("select public.geo_game_create('mock', 'move', 3, array['EU'], 60, 15)"), /Kein Zugang/);
      await as(dora);
      assert.equal(await scalar('select public.geo_invitation_accept($1) as v', [claraInvite.token]), 'revoked');

      // A removed member may be invited again; a banned one may not until unbanned.
      assert.equal(await invite(bob, clara), 'ok');
      await as(owner);
      assert.equal(await scalar('select public.geo_owner_member_action($1, $2) as v', [clara, 'ban']), 'ok');
      assert.equal(await scalar('select public.geo_owner_member_action($1, $2) as v', [dora, 'ban']), 'ok');
      await admin('delete from public.geo_action_limits');
      assert.equal(await invite(bob, clara), 'banned');
      assert.equal(await invite(bob, dora), 'banned');
      await as(owner);
      assert.equal(await scalar('select public.geo_owner_member_action($1, $2) as v', [clara, 'unban']), 'ok');
      assert.equal(await invite(bob, clara), 'ok');

      await as(owner);
      const members = await scalar<{ username: string; role: string; status: string }[]>('select public.geo_owner_members() as v');
      assert.deepEqual(members.map((m) => [m.username, m.role, m.status]), [
        ['bob', 'member', 'active'], ['clara', 'member', 'active'], ['dora', 'member', 'banned'], ['olga', 'owner', 'active'],
      ]);
    } finally {
      await db.close();
    }
  });
});
