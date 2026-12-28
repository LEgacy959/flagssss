import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createGeoDb, USERS } from './geoTestDb.ts';

// Audit of the Geo Challenge migration under Supabase's default privileges (simulated in geoTestDb.ts).
// PGlite is a single connection: "parallel" requests are modelled with explicit transactions, because the
// guess arrival time is now() (transaction start) while scoring by timeout uses clock_timestamp().

const { owner, bob, clara, dora, outsider } = USERS;

const API_FUNCTIONS = [
  'geo_access', 'geo_invitation_create', 'geo_invitation_list', 'geo_invitation_revoke', 'geo_invitation_accept',
  'geo_owner_members', 'geo_owner_member_action', 'geo_owner_settings', 'geo_owner_locations', 'geo_owner_location_add',
  'geo_owner_location_set_active', 'geo_game_create', 'geo_game_update', 'geo_game_join', 'geo_game_action',
  'geo_game_guess', 'geo_game_state', 'geo_my_games', 'geo_my_stats',
];

type Json = Record<string, unknown>;
type Round = Json & { round_no: number; scored: boolean; my_guess: null | Json };
type State = Json & { status: string; game: Json & { status: string; current_round: number }; round: Round | null; results: Json[]; summary: Json | null };

async function setup(members = [bob, clara]) {
  const env = await createGeoDb();
  const { as, admin, scalar } = env;
  await admin('select public.geo_bootstrap_owner($1)', [owner]);
  for (const user of members) {
    await as(owner);
    const { token } = await scalar<{ token: string }>('select public.geo_invitation_create() as v');
    await as(user);
    assert.equal(await scalar('select public.geo_invitation_accept($1) as v', [token]), 'ok');
  }
  const state = (game: string) => scalar<State>('select public.geo_game_state($1) as v', [game]);
  const action = (game: string, name: string) => scalar<string>('select public.geo_game_action($1, $2) as v', [game, name]);
  const guess = (game: string, round: number, lat: number, lng: number) =>
    scalar<string>('select public.geo_game_guess($1, $2, $3, $4) as v', [game, round, lat, lng]);
  const clearLimits = () => admin('delete from public.geo_action_limits');
  /** owner (host) vs bob (guest), started. */
  const startGame = async (rounds: number, guessSeconds: number | null, grace: number | null) => {
    await as(owner);
    const created = await scalar<{ status: string; game_id: string }>(
      'select public.geo_game_create($1, $2, $3, $4, $5, $6) as v', ['mock', 'move', rounds, ['EU', 'AS', 'AF', 'NA', 'SA', 'OC'], guessSeconds, grace]);
    assert.equal(created.status, 'ok');
    await as(bob);
    assert.equal(await scalar('select public.geo_game_join($1) as v', [created.game_id]), 'ok');
    assert.equal(await action(created.game_id, 'ready'), 'ok');
    await as(owner);
    assert.equal(await action(created.game_id, 'start'), 'ok');
    return created.game_id;
  };
  /** Starts the current round now; it closes after closeMs (null = no time limit). */
  const arm = (game: string, closeMs: number | null) => admin(`
    update public.geo_rounds r set starts_at = clock_timestamp() - interval '1 second',
      deadline = case when $2::integer is null then null else clock_timestamp() + make_interval(secs => $2::integer / 1000.0) end,
      closes_at = case when $2::integer is null then null else clock_timestamp() + make_interval(secs => $2::integer / 1000.0) end
    from public.geo_games g where g.id = r.game_id and r.round_no = g.current_round and g.id = $1`, [game, closeMs]);
  /** The parts of a state that must be identical for both players. */
  const shared = (s: State) => {
    const round = s.round && Object.fromEntries(Object.entries(s.round).filter(([k]) => !['ready_next', 'my_guess', 'opponent_guessed'].includes(k)));
    const game = Object.fromEntries(Object.entries(s.game).filter(([k]) => k !== 'role'));
    return { status: s.status, game, players: s.players, round, results: s.results, summary: s.summary };
  };
  return { ...env, state, action, guess, clearLimits, startGame, arm, shared };
}

describe('Geo Challenge audit', () => {
  // The solo mode has its own inventory in geoSolo.test.ts.
  it('keeps every geo table RLS-locked and every helper private despite Supabase default grants', async () => {
    const { db, admin } = await createGeoDb();
    try {
      const tables = await admin<{ name: string; rls: boolean; policies: number }>(`
        select c.relname as name, c.relrowsecurity as rls,
          (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'geo\\_%' and c.relname not like 'geo\\_solo\\_%' order by 1`);
      assert.deepEqual(tables.map((t) => t.name), [
        'geo_action_limits', 'geo_games', 'geo_guesses', 'geo_invitations', 'geo_locations', 'geo_members', 'geo_rounds', 'geo_settings',
      ]);
      for (const table of tables) {
        assert.equal(table.rls, true, `${table.name} has RLS`);
        assert.equal(table.policies, 0, `${table.name} has no policies (deny by default)`);
        for (const role of ['anon', 'authenticated', 'service_role']) {
          for (const privilege of ['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) {
            const [{ v }] = await admin<{ v: boolean }>('select has_table_privilege($1, $2, $3) as v', [role, `public.${table.name}`, privilege]);
            assert.equal(v, false, `${role} ${privilege} on ${table.name}`);
          }
        }
      }

      const functions = await admin<{ name: string; signature: string; definer: boolean; config: string[] | null }>(`
        select p.proname as name, p.oid::regprocedure::text as signature, p.prosecdef as definer, p.proconfig as config
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname like 'geo\\_%' and p.proname not like 'geo\\_solo\\_%' order by 1`);
      assert.equal(functions.length, API_FUNCTIONS.length + 13, functions.map((f) => f.name).join(', '));
      for (const fn of functions) {
        assert.ok(fn.config?.some((c) => c.startsWith('search_path=')), `${fn.name} pins search_path`);
        const can = async (role: string) =>
          (await admin<{ v: boolean }>('select has_function_privilege($1, $2, \'execute\') as v', [role, fn.signature]))[0].v;
        const api = API_FUNCTIONS.includes(fn.name);
        assert.equal(await can('anon'), false, `anon executes ${fn.name}`);
        assert.equal(await can('authenticated'), api, `authenticated executes ${fn.name}`);
        // service_role keeps EXECUTE on API functions through Supabase's default privileges; they still reject it
        // below, because they require auth.uid() of a member and the service key carries no user.
        assert.equal(await can('service_role'), api, `service_role executes ${fn.name}`);
        if (api) assert.equal(fn.definer, true, `${fn.name} is security definer`);
      }
      await db.exec('set role service_role');
      try {
        assert.deepEqual((await db.query<{ v: unknown }>('select public.geo_access() as v')).rows[0].v, { member: false, role: null });
        await assert.rejects(db.query('select public.geo_my_games()'), /reguläres Konto/);
        await assert.rejects(db.query("select public.geo_game_create('mock', 'move', 3, array['EU'], 60, null)"), /reguläres Konto/);
      } finally {
        await db.exec('reset role');
      }
    } finally {
      await db.close();
    }
  });

  it('cuts removed and banned members off every endpoint, including a game they were playing', async () => {
    const { db, as, admin, scalar, state, startGame, clearLimits } = await setup([bob, clara, dora]);
    try {
      const game = await startGame(3, 60, null);
      await as(bob);
      const { token, id: invitationId } = await scalar<{ token: string; id: string }>('select public.geo_invitation_create() as v');
      await as(owner);
      assert.equal(await scalar('select public.geo_owner_member_action($1, $2) as v', [bob, 'remove']), 'ok');
      assert.equal(await scalar('select public.geo_owner_member_action($1, $2) as v', [clara, 'ban']), 'ok');
      assert.equal((await state(game)).game.status, 'finished', 'running game ends by forfeit');
      assert.equal((await state(game)).summary?.forfeited_by, bob);
      const [{ revoked }] = await admin<{ revoked: boolean }>('select revoked_at is not null as revoked from public.geo_invitations where id = $1', [invitationId]);
      assert.equal(revoked, true, 'open invitations of a removed member are revoked');

      await clearLimits();
      for (const user of [bob, clara]) {
        await as(user);
        assert.deepEqual(await scalar('select public.geo_access() as v'), { member: false, role: null });
        const calls: [string, unknown[]][] = [
          ['select public.geo_game_state($1) as v', [game]],
          ['select public.geo_game_guess($1, 1, 0, 0) as v', [game]],
          ['select public.geo_game_action($1, \'leave\') as v', [game]],
          ['select public.geo_game_join($1) as v', [game]],
          ['select public.geo_game_update($1, \'move\', 3, array[\'EU\'], 60, null) as v', [game]],
          ['select public.geo_game_create(\'mock\', \'move\', 3, array[\'EU\'], 60, null) as v', []],
          ['select public.geo_my_games() as v', []],
          ['select public.geo_my_stats() as v', []],
          ['select public.geo_invitation_create() as v', []],
          ['select public.geo_invitation_list() as v', []],
          ['select public.geo_invitation_revoke($1) as v', [invitationId]],
          ['select public.geo_owner_members() as v', []],
          ['select public.geo_owner_locations() as v', []],
        ];
        for (const [sql, params] of calls) {
          await assert.rejects(db.query(sql, params), /Kein Zugang zu Geo Challenge/, `${user === bob ? 'removed' : 'banned'}: ${sql}`);
        }
      }
      // The invitation bob created before removal no longer admits anyone; a banned account cannot rejoin.
      await as(outsider);
      assert.equal(await scalar('select public.geo_invitation_accept($1) as v', [token]), 'revoked');
      await as(owner);
      const fresh = await scalar<{ token: string }>('select public.geo_invitation_create() as v');
      await as(clara);
      assert.equal(await scalar('select public.geo_invitation_accept($1) as v', [fresh.token]), 'banned');
    } finally {
      await db.close();
    }
  });

  it('answers duplicate requests idempotently or with a harmless status', async () => {
    const { db, as, admin, scalar, state, action, guess, arm } = await setup([bob]);
    try {
      // Invitation accepted twice (lost response): second answer is already_member, token stays single-use.
      await as(owner);
      const { token } = await scalar<{ token: string }>('select public.geo_invitation_create() as v');
      await as(clara);
      assert.equal(await scalar('select public.geo_invitation_accept($1) as v', [token]), 'ok');
      assert.equal(await scalar('select public.geo_invitation_accept($1) as v', [token]), 'already_member');
      await as(dora);
      assert.equal(await scalar('select public.geo_invitation_accept($1) as v', [token]), 'used');

      await as(owner);
      const create = (request: string | null = null) => scalar<{ status: string; game_id?: string; replayed?: boolean }>(
        'select public.geo_game_create(\'mock\', \'move\', 2, array[\'EU\'], 60, 15, $1) as v', [request]);
      // Create retried after a lost response: the same request ID returns the game of the first call.
      const REQUEST = '923e4567-e89b-42d3-a456-426614174000';
      await as(clara);
      const original = await create(REQUEST);
      assert.equal(original.status, 'ok');
      const replay = await create(REQUEST);
      assert.deepEqual([replay.status, replay.game_id, replay.replayed], ['ok', original.game_id, true]);
      assert.equal((await create('a23e4567-e89b-42d3-a456-426614174000')).status, 'busy', 'a new request still sees the open game');
      assert.equal((await create()).status, 'busy');
      assert.equal((await admin<{ n: number }>('select count(*)::int as n from public.geo_games where host = $1', [clara]))[0].n, 1);
      assert.equal(await action(original.game_id!, 'leave'), 'ok');
      // The request ID is scoped to its account: the same ID from another member creates that member's own game.
      await as(owner);
      const first = await create(REQUEST);
      assert.equal(first.status, 'ok');
      assert.notEqual(first.game_id, original.game_id);
      assert.equal(first.replayed, undefined);
      assert.equal((await create()).status, 'busy', 'a repeated create without request ID does not open a second game');
      const game = first.game_id!;
      await as(bob);
      assert.equal(await scalar('select public.geo_game_join($1) as v', [game]), 'ok');
      assert.equal(await scalar('select public.geo_game_join($1) as v', [game]), 'ok');
      assert.equal(await action(game, 'ready'), 'ok');
      assert.equal(await action(game, 'ready'), 'ok');
      await as(owner);
      assert.equal(await action(game, 'start'), 'ok');
      assert.equal(await action(game, 'start'), 'unavailable', 'a repeated start does not create new rounds');
      assert.equal((await admin<{ n: number }>('select count(*)::int as n from public.geo_rounds where game_id = $1', [game]))[0].n, 2);

      await arm(game, 60_000);
      assert.equal(await guess(game, 1, 10, 10), 'ok');
      assert.equal(await guess(game, 1, -20, 40), 'already_guessed');
      const kept = (await state(game)).round?.my_guess;
      assert.deepEqual([kept?.lat, kept?.lng], [10, 10], 'the first guess is kept');
      await as(bob);
      assert.equal(await guess(game, 1, 11, 11), 'ok');
      // Round 1 is scored; both press "next" twice during the result view.
      assert.equal(await action(game, 'next'), 'ok');
      assert.equal(await action(game, 'next'), 'ok');
      await as(owner);
      assert.equal(await action(game, 'next'), 'ok');
      const [{ ready, starts }] = await admin<{ ready: string[]; starts: number }>(`
        select ready_next as ready, extract(epoch from starts_at - clock_timestamp())::float as starts
        from public.geo_rounds where game_id = $1 and round_no = 2`, [game]);
      assert.equal(ready.length, 2, 'each player is counted once');
      assert.ok(starts > 0 && starts <= 2.1, `round 2 starts in ~2 s (${starts})`);
      assert.equal(await guess(game, 1, 0, 0), 'already_guessed', 'a late duplicate for the previous round changes nothing');
    } finally {
      await db.close();
    }
  });

  it('gives both players the same state in every phase and after a reconnect', async () => {
    const { db, as, state, guess, arm, shared, admin, startGame } = await setup([bob]);
    try {
      const game = await startGame(3, 60, 15);
      const both = async (label: string) => {
        await as(owner);
        const a = await state(game);
        await as(bob);
        const b = await state(game);
        assert.deepEqual(shared(b), shared(a), label);
        return { a, b };
      };

      const countdown = await both('countdown');
      assert.equal(countdown.a.round?.scene, undefined, 'no scene before the start');
      await arm(game, 60_000);
      const playing = await both('round 1 running');
      assert.ok(playing.a.round?.scene);
      await as(owner);
      assert.equal(await guess(game, 1, 50, 10), 'ok');
      const graced = await both('after the first guess (grace running)');
      assert.equal(graced.b.round?.opponent_guessed, true);
      assert.equal(graced.b.results.length, 0, 'opponent guess stays hidden');
      await as(bob);
      assert.equal(await guess(game, 1, 51, 11), 'ok');
      const scored = await both('round 1 scored');
      assert.equal(scored.a.results.length, 1);

      // Bob disconnects. Owner plays round 2 alone; it closes by timeout while bob is away.
      await arm(game, 60_000);
      await as(owner);
      assert.equal(await guess(game, 2, 48, 2), 'ok');
      await admin(`update public.geo_rounds set closes_at = clock_timestamp() - interval '2 seconds' where game_id = $1 and round_no = 2`, [game]);
      // Bob reconnects: he sees round 2 scored without his guess and round 3 counting down, like the owner.
      const reconnect = await both('after reconnect');
      assert.equal(reconnect.b.game.current_round, 3);
      assert.equal(reconnect.b.results.length, 2);
      assert.equal(reconnect.b.round?.my_guess, null);

      await arm(game, 60_000);
      await as(bob);
      assert.equal(await guess(game, 3, 40, 20), 'ok');
      await as(owner);
      assert.equal(await guess(game, 3, 41, 21), 'ok');
      const finished = await both('finished');
      assert.equal(finished.a.game.status, 'finished');
      const players = (finished.a.summary as { players: { user_id: string; missed_rounds: number }[] }).players;
      assert.equal(players.find((p) => p.user_id === bob)?.missed_rounds, 1);
    } finally {
      await db.close();
    }
  });

  it('times guesses by arrival, also when the lock wait outlasts the round', async () => {
    const { db, as, admin, state, guess, arm, startGame, scalar } = await setup([bob]);
    try {
      const game = await startGame(3, 30, 10);
      await as(owner);

      // Round 1: the guess reached the database before closes_at and waited ~0.6 s for the lock: accepted.
      await arm(game, 200);
      await db.exec('begin');
      await db.query('select pg_sleep(0.6)');
      assert.equal(await guess(game, 1, 1, 1), 'ok');
      await db.exec('commit');

      // Round 2: the wait exceeds the 1 s settling margin, so the timeout is scored first (here by the refresh inside
      // the guess itself). The guess arrived in time, so it is still added and scored.
      await admin(`update public.geo_rounds set closes_at = clock_timestamp() - interval '2 seconds' where game_id = $1 and round_no = 1`, [game]);
      assert.equal((await state(game)).game.current_round, 2);
      await arm(game, 200);
      await db.exec('begin');
      await db.query('select pg_sleep(1.5)');
      assert.equal(await guess(game, 2, 10, 10), 'ok');
      await db.exec('commit');
      let s = await state(game);
      assert.equal(s.game.current_round, 3, 'round 2 was closed by timeout');
      const round2 = s.results.find((r) => r.round_no === 2) as { guesses: { user_id: string; points: number | null }[] };
      assert.equal(round2.guesses.length, 1);
      assert.equal(round2.guesses[0].user_id, owner);
      assert.ok(typeof round2.guesses[0].points === 'number', 'the late-processed guess is scored');
      await as(bob);
      assert.deepEqual((await state(game)).results, s.results, 'the opponent sees the same result');
      // A guess that really arrived after the close stays rejected, also for an already scored round.
      assert.equal(await guess(game, 2, 0, 0), 'too_late');
      await as(owner);
      assert.equal(await guess(game, 2, 0, 0), 'already_guessed');

      // Round 3: arrival exactly at closes_at is late, one millisecond earlier is in time.
      await arm(game, 60_000);
      await db.exec('begin');
      await admin(`update public.geo_rounds set closes_at = now(), deadline = now() where game_id = $1 and round_no = 3`, [game]);
      assert.equal(await guess(game, 3, 1, 1), 'too_late');
      await db.exec('commit');
      await db.exec('begin');
      await admin(`update public.geo_rounds set closes_at = now() + interval '1 millisecond', deadline = now() + interval '1 millisecond' where game_id = $1 and round_no = 3`, [game]);
      assert.equal(await guess(game, 3, 1, 1), 'ok');
      await db.exec('commit');
      const [{ ok }] = await admin<{ ok: boolean }>(`select closes_at <= deadline as ok from public.geo_rounds where game_id = $1 and round_no = 3`, [game]);
      assert.equal(ok, true, 'the grace period never extends the regular deadline');

      // Last round: bob's guess arrives in time but waits until the timeout has finished the game. It still counts.
      await admin(`update public.geo_rounds set closes_at = clock_timestamp() + interval '200 milliseconds' where game_id = $1 and round_no = 3`, [game]);
      await as(bob);
      await db.exec('begin');
      await db.query('select pg_sleep(1.5)');
      assert.equal(await guess(game, 3, 2, 2), 'ok');
      await db.exec('commit');
      s = await state(game);
      assert.equal(s.game.status, 'finished');
      const summary = s.summary as { players: { user_id: string; missed_rounds: number; points: number }[] };
      const bobTotal = summary.players.find((p) => p.user_id === bob)!;
      assert.equal(bobTotal.missed_rounds, 2);
      const round3 = s.results.find((r) => r.round_no === 3) as { guesses: { user_id: string; points: number | null }[] };
      assert.equal(typeof round3.guesses.find((g) => g.user_id === bob)?.points, 'number', 'the last-round guess is scored');
      assert.equal(bobTotal.points, round3.guesses.find((g) => g.user_id === bob)?.points);

      // A forfeited game takes no late guesses.
      await as(owner);
      const second = await startGame(2, 30, null);
      await arm(second, 200);
      // The owner's guess arrives in time; while it waits, bob gives up (same transaction models the ordering).
      await db.exec('begin');
      await db.query('select pg_sleep(0.1)');
      await as(bob);
      assert.equal(await scalar('select public.geo_game_action($1, \'leave\') as v', [second]), 'ok');
      await as(owner);
      assert.equal(await guess(second, 1, 1, 1), 'too_late');
      await db.exec('commit');
    } finally {
      await db.close();
    }
  });

  it('keeps finished results for the opponent when an account is deleted, without a link to that account', async () => {
    const { db, as, admin, state, guess, arm, startGame, scalar, clearLimits } = await setup([bob, clara, dora]);
    try {
      // Two finished one-round games owner vs bob.
      const finished: string[] = [];
      for (const [a, b] of [[10, 10], [20, 20]]) {
        const id = await startGame(1, 60, null);
        await arm(id, 60_000);
        await as(owner);
        assert.equal(await guess(id, 1, a, a), 'ok');
        await as(bob);
        assert.equal(await guess(id, 1, b, b), 'ok');
        finished.push(id);
      }
      // clara hosts a running game against bob; dora hosts an open lobby.
      await as(clara);
      const running = (await scalar<{ game_id: string }>('select public.geo_game_create(\'mock\', \'move\', 3, array[\'EU\'], 60, null) as v')).game_id;
      await as(bob);
      assert.equal(await scalar('select public.geo_game_join($1) as v', [running]), 'ok');
      assert.equal(await scalar('select public.geo_game_action($1, \'ready\') as v', [running]), 'ok');
      await as(clara);
      assert.equal(await scalar('select public.geo_game_action($1, \'start\') as v', [running]), 'ok');
      await as(dora);
      const lobby = (await scalar<{ game_id: string }>('select public.geo_game_create(\'mock\', \'move\', 3, array[\'EU\'], 60, null) as v')).game_id;
      await as(bob);
      const { id: bobInvitation } = await scalar<{ id: string }>('select public.geo_invitation_create() as v');

      await as(owner);
      const statsBefore = await scalar('select public.geo_my_stats() as v');
      const before = await state(finished[0]);

      // delete-account deletes auth.users; the profile cascades and the trigger rewrites bob's game data.
      await admin('delete from auth.users where id = $1', [bob]);
      const [left] = await admin<{ games: number; guesses: number; rounds: number; members: number; invitations: number }>(`
        select (select count(*)::int from public.geo_games where $1 in (host, guest, forfeited_by)) as games,
          (select count(*)::int from public.geo_guesses where user_id = $1) as guesses,
          (select count(*)::int from public.geo_rounds where $1 = any(ready_next)) as rounds,
          (select count(*)::int from public.geo_members where user_id = $1) as members,
          (select count(*)::int from public.geo_invitations where id = $2) as invitations`, [bob, bobInvitation]);
      assert.deepEqual(left, { games: 0, guesses: 0, rounds: 0, members: 0, invitations: 0 }, 'no trace of the deleted account ID');

      await clearLimits();
      await as(owner);
      assert.deepEqual(await scalar('select public.geo_my_stats() as v'), statsBefore, 'the opponent keeps the statistics');
      const after = await state(finished[0]);
      assert.equal(after.status, 'ok');
      assert.equal((after.players as unknown[]).length, 1, 'the deleted name is gone');
      const alias = (after.results[0] as { guesses: { user_id: string }[] }).guesses.map((g) => g.user_id).find((id) => id !== owner)!;
      assert.ok(alias && alias !== bob);
      // Guesses are ordered by user ID, so the random pseudonym may sort before the owner: compare them owner first.
      const ownerFirst = (x: State) => x.results.map((r) => ({
        ...r, guesses: [...(r.guesses as { user_id: string }[])].sort((m, n) => Number(n.user_id === owner) - Number(m.user_id === owner)),
      }));
      const strip = (x: State) => JSON.stringify({ results: ownerFirst(x), summary: x.summary }).split(bob).join('X').split(alias).join('X');
      assert.equal(strip(after), strip(before), 'results and summary are unchanged apart from the pseudonym');
      const other = await state(finished[1]);
      const alias2 = (other.results[0] as { guesses: { user_id: string }[] }).guesses.map((g) => g.user_id).find((id) => id !== owner)!;
      assert.notEqual(alias2, alias, 'each game gets its own pseudonym');
      const games = await scalar<{ opponent_name: string | null; has_opponent: boolean }[]>('select public.geo_my_games() as v');
      assert.ok(games.every((g) => g.opponent_name === null && g.has_opponent));

      // The running game ended as a forfeit by the deleted account; the lobby of dora is untouched.
      await as(clara);
      const forfeited = await state(running);
      assert.equal(forfeited.game.status, 'finished');
      assert.equal((forfeited.summary as { winner: string }).winner, clara);
      assert.equal((await scalar<{ wins: number }>('select public.geo_my_stats() as v')).wins, 1);

      // Games in which no remaining account took part are deleted; a lobby of a deleted host is removed.
      await admin('delete from auth.users where id = $1', [owner]);
      await admin('delete from auth.users where id = $1', [dora]);
      const [{ remaining }] = await admin<{ remaining: string[] }>('select coalesce(array_agg(id), \'{}\') as remaining from public.geo_games');
      assert.deepEqual(remaining, [running]);
      assert.equal((await admin<{ n: number }>('select count(*)::int as n from public.geo_games where id = $1', [lobby]))[0].n, 0);
      await admin('delete from auth.users where id = $1', [clara]);
      const [{ games: g, guesses: gu }] = await admin<{ games: number; guesses: number }>(
        'select (select count(*)::int from public.geo_games) as games, (select count(*)::int from public.geo_guesses) as guesses');
      assert.deepEqual([g, gu], [0, 0], 'nothing is left once every player is gone');
    } finally {
      await db.close();
    }
  });

  it('measures the state payload of a long game', async (t) => {
    const { db, as, guess, arm, startGame, clearLimits, scalar } = await setup([bob]);
    try {
      const game = await startGame(25, null, null);
      let running = 0;
      for (let round = 1; round <= 25; round += 1) {
        await clearLimits();
        await arm(game, null);
        if (round === 13) {
          await as(owner);
          running = (await scalar<string>('select public.geo_game_state($1)::text as v', [game])).length;
        }
        await as(owner);
        assert.equal(await guess(game, round, round, round), 'ok');
        await as(bob);
        assert.equal(await guess(game, round, -round, round), 'ok');
      }
      await clearLimits();
      const finished = (await scalar<string>('select public.geo_game_state($1)::text as v', [game])).length;
      const started = performance.now();
      for (let i = 0; i < 50; i += 1) await db.query('select public.geo_game_state($1)', [game]);
      const perCall = (performance.now() - started) / 50;
      t.diagnostic(`state JSON: round 13 of 25 ≈ ${running} B, finished 25 rounds ≈ ${finished} B; PGlite ≈ ${perCall.toFixed(1)} ms/call`);
      assert.ok(finished < 20_000, `finished state stays small (${finished} B)`);
    } finally {
      await db.close();
    }
  });
});
