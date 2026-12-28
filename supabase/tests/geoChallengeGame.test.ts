import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createGeoDb, USERS } from './geoTestDb.ts';

const { owner, bob, clara, outsider } = USERS;

type State = {
  status: string;
  server_now: string;
  game: { status: string; mode: string; current_round: number; role: string; guest_ready: boolean; round_count: number; continents: string[] };
  players: { user_id: string; username: string; role: string }[];
  round: null | {
    round_no: number; starts_at: string | null; deadline: string | null; closes_at: string | null; first_guess_at: string | null;
    scored: boolean; my_guess: null | { lat: number; lng: number }; opponent_guessed: boolean;
    scene?: { pano_ref: string; heading: number; pitch: number };
  };
  results: { round_no: number; target: { lat: number; lng: number }; guesses: { user_id: string; lat: number; lng: number; distance_km: number; points: number }[]; winner: string | null }[];
  summary: null | { winner: string | null; forfeited_by: string | null; players: { user_id: string; points: number; rounds_won: number; rounds_lost: number; rounds_drawn: number; missed_rounds: number; distance_km: number | null }[] };
};

async function setup() {
  const env = await createGeoDb();
  const { as, admin, scalar } = env;
  await admin('select public.geo_bootstrap_owner($1)', [owner]);
  for (const user of [bob, clara]) {
    await as(owner);
    const { token } = await scalar<{ token: string }>('select public.geo_invitation_create() as v');
    await as(user);
    assert.equal(await scalar('select public.geo_invitation_accept($1) as v', [token]), 'ok');
  }
  const state = (game: string) => scalar<State>('select public.geo_game_state($1) as v', [game]);
  const action = (game: string, name: string) => scalar<string>('select public.geo_game_action($1, $2) as v', [game, name]);
  const guess = (game: string, round: number, lat: number, lng: number) =>
    scalar<string>('select public.geo_game_guess($1, $2, $3, $4) as v', [game, round, lat, lng]);
  const create = (mode: string, rounds: number, continents: string[] | null, guessSeconds: number | null, grace: number | null, provider = 'mock') =>
    scalar<{ status: string; game_id?: string }>('select public.geo_game_create($1, $2, $3, $4, $5, $6) as v', [provider, mode, rounds, continents, guessSeconds, grace]);
  /** Moves the current round's start into the past, as if the 3 s countdown had elapsed. */
  const beginRound = (game: string) => admin(`
    update public.geo_rounds r set starts_at = starts_at - interval '5 seconds', deadline = deadline - interval '5 seconds',
      closes_at = closes_at - interval '5 seconds'
    from public.geo_games g where g.id = r.game_id and r.round_no = g.current_round and g.id = $1`, [game]);
  /** Lets the current round's time run out (deadline and close one minute ago). */
  const expireRound = (game: string) => admin(`
    update public.geo_rounds r set starts_at = clock_timestamp() - interval '10 minutes',
      deadline = clock_timestamp() - interval '1 minute', closes_at = clock_timestamp() - interval '1 minute'
    from public.geo_games g where g.id = r.game_id and r.round_no = g.current_round and g.id = $1`, [game]);
  /** Creates owner(host) vs bob(guest) and starts it. */
  const startGame = async (mode: string, rounds: number, continents: string[], guessSeconds: number | null, grace: number | null) => {
    await as(owner);
    const created = await create(mode, rounds, continents, guessSeconds, grace);
    assert.equal(created.status, 'ok', JSON.stringify(created));
    await as(bob);
    assert.equal(await scalar('select public.geo_game_join($1) as v', [created.game_id]), 'ok');
    assert.equal(await action(created.game_id!, 'ready'), 'ok');
    await as(owner);
    assert.equal(await action(created.game_id!, 'start'), 'ok');
    return created.game_id!;
  };
  const clearLimits = () => admin('delete from public.geo_action_limits');
  return { ...env, state, action, guess, create, beginRound, expireRound, startGame, clearLimits };
}

describe('Geo Challenge games', () => {
  it('scores distances deterministically with at most 5000 points', async () => {
    const { db, admin } = await createGeoDb();
    try {
      const points = async (km: number) => (await admin<{ v: number }>('select public.geo_points($1) as v', [km]))[0].v;
      const expected = (km: number) => (km <= 0.025 ? 5000 : Math.round(5000 * Math.exp(-km / 1500)));
      for (const km of [0, 0.01, 0.025, 0.026, 1, 10, 100, 500, 1000, 2000, 5000, 10000, 20037]) {
        assert.equal(await points(km), expected(km), `${km} km`);
      }
      assert.equal(await points(0), 5000);
      assert.equal(await points(100), 4678);
      assert.equal(await points(1000), 2567);
      assert.equal(await points(20037), 0);
      const distance = async (a: [number, number], b: [number, number]) =>
        (await admin<{ v: number }>('select public.geo_distance_km($1, $2, $3, $4) as v', [...a, ...b]))[0].v;
      const berlinParis = await distance([52.52, 13.405], [48.8566, 2.3522]);
      assert.ok(berlinParis > 876 && berlinParis < 879, `Berlin–Paris ${berlinParis}`);
      assert.equal(await distance([10, 20], [10, 20]), 0);
      const antipodes = await distance([0, 0], [0, 180]);
      assert.ok(Math.abs(antipodes - Math.PI * 6371.0088) < 0.001);
      assert.ok(Math.abs((await distance([0, 179.9], [0, -179.9])) - 22.24) < 0.1, 'date line');
    } finally {
      await db.close();
    }
  });

  it('validates the lobby configuration and limits players to one open game', async () => {
    const { db, as, scalar, create, action } = await setup();
    try {
      await as(owner);
      for (const [mode, rounds, continents, guessSeconds, grace, provider] of [
        ['fly', 3, ['EU'], 60, 15, 'mock'],
        ['move', 0, ['EU'], 60, 15, 'mock'],
        ['move', 26, ['EU'], 60, 15, 'mock'],
        ['move', 3, [], 60, 15, 'mock'],
        ['move', 3, null, 60, 15, 'mock'],
        ['move', 3, ['EU', 'EU'], 60, 15, 'mock'],
        ['move', 3, ['EU', 'AN'], 60, 15, 'mock'],
        ['move', 3, ['EU'], 45, 15, 'mock'],
        ['move', 3, ['EU'], 60, 20, 'mock'],
        ['move', 3, ['EU'], 60, 15, 'bing'],
      ] as const) {
        assert.equal((await create(mode, rounds, continents as unknown as string[] | null, guessSeconds, grace, provider)).status, 'invalid', `${mode} ${rounds} ${continents} ${guessSeconds} ${grace} ${provider}`);
      }
      for (const mode of ['move', 'no_move', 'nmpz']) {
        const created = await create(mode, 7, ['EU', 'AS', 'AF', 'NA', 'SA', 'OC'], null, null);
        assert.equal(created.status, 'ok');
        const game = (await scalar<State>('select public.geo_game_state($1) as v', [created.game_id])).game;
        assert.equal(game.mode, mode);
        assert.equal(game.round_count, 7);
        assert.equal((await create('move', 3, ['EU'], 60, 15)).status, 'busy');
        assert.equal(await action(created.game_id!, 'leave'), 'ok');
      }

      const created = await create('move', 5, ['EU'], 120, 30);
      const id = created.game_id!;
      await as(bob);
      assert.equal(await scalar('select public.geo_game_update($1, $2, $3, $4, $5, $6) as v', [id, 'nmpz', 3, ['EU'], 60, 15]), 'unavailable');
      assert.equal(await scalar('select public.geo_game_join($1) as v', [id]), 'ok');
      assert.equal(await action(id, 'start'), 'unavailable');
      assert.equal(await action(id, 'ready'), 'ok');
      await as(clara);
      assert.equal(await scalar('select public.geo_game_join($1) as v', [id]), 'unavailable');
      assert.equal((await scalar<State>('select public.geo_game_state($1) as v', [id])).status, 'unavailable');
      await as(outsider);
      await assert.rejects(db.query('select public.geo_game_state($1)', [id]), /Kein Zugang/);
      await assert.rejects(db.query('select public.geo_game_join($1)', [id]), /Kein Zugang/);

      // Changing the rules resets the guest's confirmation.
      await as(owner);
      assert.equal(await scalar('select public.geo_game_update($1, $2, $3, $4, $5, $6) as v', [id, 'nmpz', 3, ['EU', 'OC'], 60, 15]), 'ok');
      assert.equal(await scalar('select public.geo_game_update($1, $2, $3, $4, $5, $6) as v', [id, 'nmpz', 3, [], 60, 15]), 'invalid');
      assert.equal(await action(id, 'start'), 'not_ready');
      const lobby = await scalar<State>('select public.geo_game_state($1) as v', [id]);
      assert.equal(lobby.game.guest_ready, false);
      assert.deepEqual(lobby.game.continents, ['EU', 'OC']);
      assert.deepEqual(lobby.players.map((p) => [p.username, p.role]), [['olga', 'host'], ['bob', 'guest']]);
    } finally {
      await db.close();
    }
  });

  it('runs a synchronous duel with hidden targets, grace period, timeouts, stale requests and a summary', async () => {
    const { db, as, admin, scalar, state, action, guess, startGame, beginRound, expireRound } = await setup();
    try {
      const id = await startGame('no_move', 3, ['EU'], 60, 15);

      // Rounds come only from the chosen continents, without repeats.
      const picked = await admin<{ continent: string; provider: string }>(
        'select l.continent, l.provider from public.geo_rounds r join public.geo_locations l on l.id = r.location_id where r.game_id = $1', [id]);
      assert.equal(picked.length, 3);
      assert.ok(picked.every((l) => l.continent === 'EU' && l.provider === 'mock'));
      const targets = await admin<{ round_no: number; lat: number; lng: number; pano_ref: string }>(
        'select r.round_no, l.lat, l.lng, l.pano_ref from public.geo_rounds r join public.geo_locations l on l.id = r.location_id where r.game_id = $1 order by r.round_no', [id]);

      // Countdown: no scene, no guesses yet.
      await as(bob);
      let s = await state(id);
      assert.equal(s.game.status, 'running');
      assert.equal(s.round!.round_no, 1);
      assert.equal(s.round!.scene, undefined);
      assert.equal(await guess(id, 1, 52, 13), 'not_started');

      await beginRound(id);
      s = await state(id);
      // Both players get the same scene and heading; target coordinates are never part of the live state.
      assert.equal(s.round!.scene!.pano_ref, targets[0].pano_ref);
      await as(owner);
      const hostView = await state(id);
      assert.deepEqual(hostView.round!.scene, s.round!.scene);
      for (const view of [s, hostView]) {
        const json = JSON.stringify(view);
        for (const t of targets) {
          assert.ok(!json.includes(String(t.lat)) && !json.includes(String(t.lng)), 'target coordinates leaked');
        }
        assert.deepEqual(view.results, []);
      }
      const deadline = Date.parse(hostView.round!.deadline!);
      assert.ok(Math.abs(deadline - Date.parse(hostView.round!.starts_at!) - 60_000) < 5);

      // Invalid and wrong-round guesses are rejected; the first guess locks and starts the grace period.
      assert.equal(await guess(id, 1, 91, 0), 'invalid');
      assert.equal(await guess(id, 1, 0, 181), 'invalid');
      assert.equal(await guess(id, 1, Number.NaN, 0), 'invalid');
      assert.equal(await guess(id, 2, 50, 10), 'not_started');
      assert.equal(await guess(id, 1, 48.1, 11.5), 'ok');
      assert.equal(await guess(id, 1, 0, 0), 'already_guessed');
      s = await state(id);
      assert.deepEqual(s.round!.my_guess && [s.round!.my_guess.lat, s.round!.my_guess.lng], [48.1, 11.5]);
      const closesAt = Date.parse(s.round!.closes_at!);
      assert.ok(Math.abs(closesAt - Date.parse(s.round!.first_guess_at!) - 15_000) < 5, 'grace period of 15 s');
      assert.ok(closesAt < Date.parse(s.round!.deadline!), 'grace replaces the longer regular time');

      // The opponent only learns that a guess exists, not where.
      await as(bob);
      s = await state(id);
      assert.equal(s.round!.opponent_guessed, true);
      assert.equal(s.round!.my_guess, null);
      assert.ok(!JSON.stringify(s).includes('48.1'), 'opponent guess leaked');
      // A third member cannot see or act on the game.
      await as(clara);
      assert.equal((await state(id)).status, 'unavailable');
      assert.equal(await guess(id, 1, 0, 0), 'unavailable');
      assert.equal(await action(id, 'leave'), 'unavailable');

      // Second guess scores the round immediately; results reveal target, both guesses, distances and points.
      await as(bob);
      assert.equal(await guess(id, 1, targets[0].lat, targets[0].lng), 'ok');
      s = await state(id);
      assert.equal(s.game.current_round, 2);
      assert.equal(s.results.length, 1);
      const r1 = s.results[0];
      assert.deepEqual(r1.target, { lat: targets[0].lat, lng: targets[0].lng });
      const bobResult = r1.guesses.find((g) => g.user_id === bob)!;
      const hostResult = r1.guesses.find((g) => g.user_id === owner)!;
      assert.equal(bobResult.points, 5000);
      assert.equal(bobResult.distance_km, 0);
      assert.ok(hostResult.points < 5000 && hostResult.distance_km > 0);
      assert.equal(r1.winner, bob);
      // Next round waits for the result view; both "next" presses shorten it to 2 s.
      assert.ok(Date.parse(s.round!.starts_at!) - Date.parse(s.server_now) > 10_000);
      assert.equal(await guess(id, 2, 0, 0), 'not_started');
      assert.equal(await action(id, 'next'), 'ok');
      await as(owner);
      assert.equal(await action(id, 'next'), 'ok');
      s = await state(id);
      assert.ok(Date.parse(s.round!.starts_at!) - Date.parse(s.server_now) <= 2_100);

      // Round 2: the host guesses, then time runs out (browser closed); bob gets 0 points and cannot guess late.
      await beginRound(id);
      assert.equal(await guess(id, 2, 40, -3), 'ok');
      await expireRound(id);
      await as(bob);
      assert.equal(await guess(id, 2, 41, -3), 'too_late');
      s = await state(id);
      assert.equal(s.results.length, 2);
      assert.equal(s.results[1].guesses.length, 1);
      assert.equal(s.results[1].winner, owner);
      assert.equal(s.game.current_round, 3);
      // A delayed request for round 2 never counts for round 3.
      await beginRound(id);
      assert.equal(await guess(id, 2, 41, -3), 'too_late');

      // Round 3: nobody guesses; whichever player polls next scores it and the game ends.
      await expireRound(id);
      await as(owner);
      s = await state(id);
      assert.equal(s.game.status, 'finished');
      assert.equal(s.results.length, 3);
      assert.equal(s.results[2].winner, null);
      assert.equal(s.round!.scene, undefined);
      const summary = s.summary!;
      const host = summary.players.find((p) => p.user_id === owner)!;
      const guest = summary.players.find((p) => p.user_id === bob)!;
      assert.deepEqual([host.rounds_won, host.rounds_lost, host.rounds_drawn, host.missed_rounds], [1, 1, 1, 1]);
      assert.deepEqual([guest.rounds_won, guest.rounds_lost, guest.rounds_drawn, guest.missed_rounds], [1, 1, 1, 2]);
      assert.equal(guest.points, 5000);
      assert.equal(host.points, hostResult.points + s.results[1].guesses[0].points);
      assert.equal(summary.winner, host.points > guest.points ? owner : bob);
      assert.ok(host.distance_km! > 0);
      assert.equal(await guess(id, 3, 0, 0), 'too_late');

      // Own statistics only, no XP or run tables touched.
      const stats = await scalar<{ games: number; wins: number; losses: number; draws: number; rounds_guessed: number; best_points: number; perfect_rounds: number }>('select public.geo_my_stats() as v');
      assert.equal(stats.games, 1);
      assert.equal(stats.rounds_guessed, 2);
      await as(bob);
      const bobStats = await scalar<typeof stats>('select public.geo_my_stats() as v');
      assert.equal(bobStats.perfect_rounds, 1);
      assert.equal(bobStats.wins + bobStats.losses + bobStats.draws, 1);
      assert.equal(bobStats.wins, stats.losses);
      const tables = await admin<{ table_name: string }>("select table_name from information_schema.tables where table_schema = 'public' order by 1");
      assert.ok(tables.every((t) => t.table_name === 'profiles' || t.table_name.startsWith('geo_')), JSON.stringify(tables));
    } finally {
      await db.close();
    }
  });

  it('handles unlimited time, no grace limit, forfeits, member removal, missing locations and rate limits', async () => {
    const { db, as, admin, scalar, state, action, guess, startGame, beginRound, create, clearLimits } = await setup();
    try {
      // Unlimited time and no grace: the round only ends when both guessed.
      let id = await startGame('nmpz', 2, ['OC'], null, null);
      await beginRound(id);
      await as(owner);
      let s = await state(id);
      assert.equal(s.round!.deadline, null);
      assert.equal(await guess(id, 1, -33, 151), 'ok');
      s = await state(id);
      assert.equal(s.round!.closes_at, null);
      await admin("update public.geo_rounds set starts_at = starts_at - interval '2 days', first_guess_at = first_guess_at - interval '2 days' where game_id = $1", [id]);
      s = await state(id);
      assert.equal(s.round!.scored, false);
      const picked = await admin<{ continent: string }>('select l.continent from public.geo_rounds r join public.geo_locations l on l.id = r.location_id where r.game_id = $1', [id]);
      assert.ok(picked.every((l) => l.continent === 'OC'));
      // Leaving a running game forfeits it.
      await as(bob);
      assert.equal(await action(id, 'leave'), 'ok');
      s = await state(id);
      assert.equal(s.game.status, 'finished');
      assert.equal(s.summary!.winner, owner);
      assert.equal(s.summary!.forfeited_by, bob);

      // Unlimited regular time with a grace limit: the first guess starts the only clock.
      id = await startGame('move', 1, ['SA'], null, 30);
      await beginRound(id);
      await as(owner);
      assert.equal(await guess(id, 1, -34, -58), 'ok');
      s = await state(id);
      assert.ok(Math.abs(Date.parse(s.round!.closes_at!) - Date.parse(s.round!.first_guess_at!) - 30_000) < 5);
      // Simultaneous guesses: the request that reached the database first may be processed second (it waited
      // for the row lock). Simulate that by moving the host's guess 10 s later; the grace period and "first
      // guess" must then follow bob's earlier arrival, and both guesses count.
      await admin("update public.geo_guesses set submitted_at = submitted_at + interval '10 seconds' where game_id = $1", [id]);
      await admin(`update public.geo_rounds set first_guess_at = first_guess_at + interval '10 seconds', closes_at = closes_at + interval '10 seconds' where game_id = $1`, [id]);
      await as(bob);
      assert.equal(await guess(id, 1, -33, -70), 'ok');
      const [round] = await admin<{ first_guess_at: string; closes_at: string; ended_at: string; bob_at: string; host_at: string }>(`
        select r.first_guess_at::text, r.closes_at::text, r.ended_at::text,
          (select submitted_at::text from public.geo_guesses where game_id = r.game_id and user_id = $2) as bob_at,
          (select submitted_at::text from public.geo_guesses where game_id = r.game_id and user_id = $3) as host_at
        from public.geo_rounds r where r.game_id = $1`, [id, bob, owner]);
      assert.equal(round.first_guess_at, round.bob_at);
      assert.equal(round.ended_at, round.host_at);
      assert.equal((await state(id)).game.status, 'finished');
      // Regular time shorter than the grace period: the regular deadline still applies (never extended).
      id = await startGame('move', 1, ['SA'], 30, 60);
      await beginRound(id);
      await as(owner);
      assert.equal(await guess(id, 1, -34, -58), 'ok');
      s = await state(id);
      assert.equal(s.round!.closes_at, s.round!.deadline);

      // Removing a player ends the running game as a forfeit and locks them out.
      await as(owner);
      assert.equal(await scalar('select public.geo_owner_member_action($1, $2) as v', [bob, 'remove']), 'ok');
      s = await state(id);
      assert.equal(s.game.status, 'finished');
      assert.equal(s.summary!.forfeited_by, bob);
      await as(bob);
      await assert.rejects(db.query('select public.geo_game_state($1)', [id]), /Kein Zugang/);
      await assert.rejects(db.query('select public.geo_game_guess($1, 1, 0, 0)', [id]), /Kein Zugang/);

      // Not enough active locations in the selected continents.
      await admin("update public.geo_locations set active = false where provider = 'mock' and continent = 'AF' and pano_ref not in ('mock:af-1-1', 'mock:af-2-1')");
      await as(owner);
      const lobby = await create('move', 3, ['AF'], 60, 15);
      await as(clara);
      assert.equal(await scalar('select public.geo_game_join($1) as v', [lobby.game_id]), 'ok');
      assert.equal(await action(lobby.game_id!, 'ready'), 'ok');
      await as(owner);
      assert.equal(await action(lobby.game_id!, 'start'), 'not_enough_locations');
      assert.equal((await admin('select * from public.geo_rounds where game_id = $1', [lobby.game_id])).length, 0);
      assert.equal((await state(lobby.game_id!)).game.status, 'lobby');
      // The Google pool is empty until the owner adds real panoramas.
      const google = await create('move', 1, ['EU'], 60, 15, 'google');
      assert.equal(google.status, 'busy');
      assert.equal(await action(lobby.game_id!, 'leave'), 'ok');
      const googleGame = await create('move', 1, ['EU'], 60, 15, 'google');
      await as(clara);
      await scalar('select public.geo_game_join($1) as v', [googleGame.game_id]);
      await action(googleGame.game_id!, 'ready');
      await as(owner);
      assert.equal(await action(googleGame.game_id!, 'start'), 'not_enough_locations');
      // Owner adds a validated panorama; members cannot.
      assert.equal(await scalar('select public.geo_owner_location_add($1,$2,$3,$4,$5,$6,$7) as v', ['google', 'EU', 48.85, 2.29, 90, 0, 'AbCdEfGhIjKlMnOpQrStUv']), 'ok');
      assert.equal(await scalar('select public.geo_owner_location_add($1,$2,$3,$4,$5,$6,$7) as v', ['google', 'EU', 48.85, 2.29, 90, 0, 'AbCdEfGhIjKlMnOpQrStUv']), 'duplicate');
      assert.equal(await scalar('select public.geo_owner_location_add($1,$2,$3,$4,$5,$6,$7) as v', ['google', 'EU', 48.85, 2.29, 360, 0, 'ZyXwVuTsRqPoNmLkJiHgFe']), 'invalid');
      assert.equal(await scalar('select public.geo_owner_location_add($1,$2,$3,$4,$5,$6,$7) as v', ['google', 'EU', 48.85, 2.29, 0, 0, 'bad id!']), 'invalid');
      assert.equal(await action(googleGame.game_id!, 'start'), 'ok');
      await as(clara);
      await assert.rejects(db.query('select public.geo_owner_location_add($1,$2,$3,$4,$5,$6,$7)', ['google', 'EU', 1, 1, 0, 0, 'AbCdEfGhIjKlMnOpQrStXx']), /Nur der Besitzer/);
      await assert.rejects(db.query('select public.geo_owner_locations()'), /Nur der Besitzer/);

      // Guess rate limit per account.
      await clearLimits();
      await beginRound(googleGame.game_id!);
      for (let i = 0; i < 30; i += 1) await guess(googleGame.game_id!, 9, 0, 0);
      assert.equal(await guess(googleGame.game_id!, 1, 0, 0), 'rate_limited');
      await clearLimits();
      assert.equal(await guess(googleGame.game_id!, 1, 48.85, 2.29), 'ok');

      // Stale lobbies expire after two hours.
      await as(owner);
      await action(googleGame.game_id!, 'leave');
      const stale = await create('move', 1, ['EU'], 60, 15);
      await admin("update public.geo_games set updated_at = clock_timestamp() - interval '3 hours' where id = $1", [stale.game_id]);
      assert.equal((await state(stale.game_id!)).game.status, 'cancelled');
      assert.equal((await create('move', 1, ['EU'], 60, 15)).status, 'ok');
    } finally {
      await db.close();
    }
  });
});
