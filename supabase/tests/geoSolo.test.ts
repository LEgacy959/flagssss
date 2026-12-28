import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { createGeoDb, USERS } from './geoTestDb.ts';

// PGlite is a single connection: real lock contention, JWTs and the Supabase gateway are not provable here.

const { owner, bob, outsider, anonymous } = USERS;
const ALL = ['EU', 'AS', 'AF', 'NA', 'SA', 'OC'];
const REQUEST = '923e4567-e89b-42d3-a456-426614174000';

type Result = { round_no: number; continent: string; target: { lat: number; lng: number }; guess: null | { lat: number; lng: number }; distance_km: number | null; points: number };
type State = {
  status: string;
  server_now: string;
  game: { status: string; mode: string; round_count: number; continents: string[]; guess_seconds: number | null; current_round: number };
  round: { round_no: number; starts_at: string; deadline: string | null; scored: boolean; scene?: { pano_ref: string } };
  results: Result[];
  summary: null | { points: number; average_points: number; distance_km: number | null; average_distance_km: number | null; missed_rounds: number; best_round: number; worst_round: number; duration_seconds: number };
};
type Stats = {
  games: number; rounds: number; total_points: number; average_game_points: number | null; average_round_points: number | null; high_score: number | null; best_distance_km: number | null;
  high_scores: { round_count: number; points: number }[]; by_mode: { mode: string; games: number; average_round_points: number }[];
  by_continent: { continent: string; rounds: number; average_round_points: number }[];
};

async function setup() {
  const env = await createGeoDb();
  const { as, admin, scalar } = env;
  await admin('select public.geo_bootstrap_owner($1)', [owner]);
  await admin(`insert into public.geo_members (user_id, role) values ($1, 'member')`, [bob]);
  await as(owner);
  const create = (mode = 'move', rounds: number | null = 3, continents: (string | null)[] | null = ['EU'], seconds: number | null = 60, provider = 'mock', request: string | null = null) =>
    scalar<{ status: string; game_id?: string; replayed?: boolean }>('select public.geo_solo_create($1, $2, $3, $4, $5, $6) as v', [provider, mode, rounds, continents, seconds, request]);
  const start = async (...args: Parameters<typeof create>) => {
    const created = await create(...args);
    assert.equal(created.status, 'ok', JSON.stringify(created));
    return created.game_id!;
  };
  const state = (game: string) => scalar<State>('select public.geo_solo_state($1) as v', [game]);
  const guess = (game: string, round: number, lat = 0, lng = 0) => scalar<string>('select public.geo_solo_guess($1, $2, $3, $4) as v', [game, round, lat, lng]);
  const next = (game: string, round: number | null) => scalar<string>('select public.geo_solo_next($1, $2) as v', [game, round]);
  const leave = (game: string) => scalar<string>('select public.geo_solo_leave($1) as v', [game]);
  const stats = () => scalar<Stats>('select public.geo_solo_stats() as v');
  /** Time travel: moves the running round (and the game start) into the past. */
  const elapse = (game: string, seconds: number) => admin(`
    with shifted as (update public.geo_solo_games set started_at = started_at - make_interval(secs => $2) where id = $1 returning current_round)
    update public.geo_solo_rounds r set starts_at = starts_at - make_interval(secs => $2), deadline = deadline - make_interval(secs => $2)
    from shifted where r.game_id = $1 and r.round_no = shifted.current_round`, [game, seconds]);
  const target = async (game: string, round: number) =>
    (await admin<{ lat: number; lng: number }>('select l.lat, l.lng from public.geo_solo_rounds r join public.geo_locations l on l.id = r.location_id where r.game_id = $1 and r.round_no = $2', [game, round]))[0];
  /** Plays all rounds; offsets are degrees of latitude next to the target, null lets the time run out. */
  const play = async (game: string, offsets: (number | null)[]) => {
    for (const [index, offset] of offsets.entries()) {
      const round = index + 1;
      if (offset === null) {
        await elapse(game, 1_000);
        await state(game);
      } else {
        await elapse(game, 5);
        const t = await target(game, round);
        assert.equal(await guess(game, round, t.lat + offset, t.lng), 'ok');
      }
      if (round < offsets.length) assert.equal(await next(game, round), 'ok');
    }
  };
  const clearLimits = () => admin('delete from public.geo_action_limits');
  return { ...env, create, start, state, guess, next, leave, stats, elapse, target, play, clearLimits };
}

describe('Geo Challenge solo games', () => {
  it('creates games for every documented setting and rejects everything else', async () => {
    const { db, admin, create, start, state, leave, clearLimits } = await setup();
    try {
      for (const [mode, rounds, continents, seconds] of [
        ['move', 3, ['EU'], 30], ['no_move', 5, ['AS', 'AF'], 60], ['nmpz', 10, ['NA'], 120],
        ['move', 15, ['SA', 'OC'], 180], ['no_move', 25, ALL, 300], ['nmpz', 3, ['OC'], null],
      ] as const) {
        const id = await start(mode, rounds, [...continents], seconds);
        const { game, round } = await state(id);
        assert.deepEqual([game.status, game.mode, game.round_count, game.continents, game.guess_seconds, game.current_round],
          ['running', mode, rounds, [...continents], seconds, 1]);
        assert.equal(round.deadline === null ? null : (Date.parse(round.deadline) - Date.parse(round.starts_at)) / 1000, seconds, 'deadline = start + guess time');
        const picked = await admin<{ id: string; continent: string; provider: string }>(
          'select l.id, l.continent, l.provider from public.geo_solo_rounds r join public.geo_locations l on l.id = r.location_id where r.game_id = $1', [id]);
        assert.equal(new Set(picked.map((p) => p.id)).size, rounds, 'no repeated location');
        assert.ok(picked.every((p) => (continents as readonly string[]).includes(p.continent) && p.provider === 'mock'));
        assert.equal(await leave(id), 'ok');
      }
      await clearLimits();
      for (const args of [
        ['fly'], [null], ['move', 0], ['move', 1], ['move', 7], ['move', 26], ['move', null],
        ['move', 3, []], ['move', 3, null], ['move', 3, ['EU', 'EU']], ['move', 3, ['EU', null]], ['move', 3, ['AN']],
        ['move', 3, ['EU'], 45], ['move', 3, ['EU'], 0], ['move', 3, ['EU'], 60, 'bing'],
      ] as unknown as Parameters<typeof create>[]) {
        assert.equal((await create(...args)).status, 'invalid', JSON.stringify(args));
      }
    } finally {
      await db.close();
    }
  });

  it('uses the Google pool for Google games and starts nothing without enough locations', async () => {
    const { db, as, admin, create, start, state, elapse } = await setup();
    try {
      assert.equal((await create('move', 3, ['EU'], 60, 'google')).status, 'not_enough_locations');
      assert.equal((await admin('select 1 from public.geo_solo_games')).length, 0);
      await admin(`insert into public.geo_locations (provider, continent, lat, lng, pano_ref)
        select 'google', 'EU', 48, n, 'GooglePanorama' || n from generate_series(1, 3) n`);
      await admin("update public.geo_locations set active = false where pano_ref = 'GooglePanorama3'");
      await as(bob);
      assert.equal((await create('move', 3, ['EU'], 60, 'google')).status, 'not_enough_locations', 'inactive locations are not used');
      await admin("update public.geo_locations set active = true where pano_ref = 'GooglePanorama3'");
      const id = await start('move', 3, ['EU'], 60, 'google');
      await elapse(id, 5);
      assert.match((await state(id)).round.scene!.pano_ref, /^GooglePanorama[123]$/);
    } finally {
      await db.close();
    }
  });

  it('hides scenes and targets until allowed, scores on the server and sums the game up', async () => {
    const { db, admin, start, state, guess, next, elapse, target } = await setup();
    try {
      const id = await start('no_move', 3, ['EU'], 60);
      let s = await state(id);
      assert.equal(s.round.scene, undefined, 'no scene during the countdown');
      assert.equal(await guess(id, 1), 'not_started');
      assert.equal(await next(id, 1), 'unavailable', 'a round cannot be skipped');

      await elapse(id, 5);
      s = await state(id);
      assert.match(s.round.scene!.pano_ref, /^mock:eu-/);
      const raw = JSON.stringify(s);
      assert.doesNotMatch(raw, /"(lat|lng|target|continent)"/, 'no coordinates before the round is scored');
      assert.deepEqual(s.results, []);
      for (const [lat, lng] of [[91, 0], [0, 181], [NaN, 0], [0, NaN], [Infinity, 0]]) assert.equal(await guess(id, 1, lat, lng), 'invalid');
      assert.equal(await guess(id, 9), 'invalid');
      assert.equal(await guess(id, 2), 'not_started');

      // Exact hit.
      const first = await target(id, 1);
      assert.equal(await guess(id, 1, first.lat, first.lng), 'ok');
      assert.equal(await guess(id, 1, 0, 0), 'already_guessed');
      s = await state(id);
      assert.deepEqual([s.round.scored, s.round.scene, s.game.status, s.results.length], [true, undefined, 'running', 1]);
      assert.deepEqual(s.results[0], { round_no: 1, continent: 'EU', target: first, guess: first, distance_km: 0, points: 5000 });

      // The next round only starts on request; repeating the request changes nothing.
      assert.equal(await next(id, 1), 'ok');
      s = await state(id);
      assert.equal(s.round.round_no, 2);
      const startsAt = s.round.starts_at;
      assert.equal(await next(id, 1), 'ok');
      assert.equal((await state(id)).round.starts_at, startsAt);
      assert.equal(await next(id, 2), 'unavailable');

      await elapse(id, 5);
      const second = await target(id, 2);
      assert.equal(await guess(id, 2, second.lat - 10, second.lng), 'ok');
      await next(id, 2);
      await elapse(id, 5);
      const third = await target(id, 3);
      assert.equal(await guess(id, 3, third.lat - 30, third.lng), 'ok');

      s = await state(id);
      assert.equal(s.game.status, 'finished');
      const [far, farther] = [10, 30].map((deg) => (deg * Math.PI * 6371.0088) / 180);
      const points = [5000, Math.round(5000 * Math.exp(-far / 1500)), Math.round(5000 * Math.exp(-farther / 1500))];
      assert.deepEqual(s.results.map((r) => r.points), points);
      assert.ok(Math.abs(s.results[1].distance_km! - far) < 0.001);
      const sum = s.summary!;
      assert.equal(sum.points, points[0] + points[1] + points[2]);
      assert.equal(sum.average_points, Math.round(sum.points / 3));
      assert.ok(Math.abs(sum.distance_km! - far - farther) < 0.001);
      assert.ok(Math.abs(sum.average_distance_km! - (far + farther) / 3) < 0.001);
      assert.deepEqual([sum.best_round, sum.worst_round, sum.missed_rounds], [1, 3, 0]);
      const [length] = await admin<{ v: number }>('select extract(epoch from finished_at - started_at)::float8 as v from public.geo_solo_games where id = $1', [id]);
      assert.equal(sum.duration_seconds, Math.round(length.v));
      assert.equal(await guess(id, 3), 'already_guessed');
      assert.equal(await next(id, 3), 'unavailable');
    } finally {
      await db.close();
    }
  });

  it('enforces the server deadline and never ends an unlimited round by itself', async () => {
    const { db, start, state, guess, next, elapse, leave, admin } = await setup();
    try {
      const id = await start('move', 3, ['EU'], 30);
      await elapse(id, 33.2); // 0.2 s after the deadline (3 s countdown + 30 s)
      assert.equal(await guess(id, 1), 'too_late');
      assert.equal((await state(id)).round.scored, false, 'scored one second after the deadline');
      await elapse(id, 1);
      let s = await state(id);
      assert.deepEqual([s.round.scored, s.game.status, s.results[0].points, s.results[0].guess, s.results[0].distance_km], [true, 'running', 0, null, null]);
      assert.equal(await guess(id, 1), 'too_late');

      // A guess that arrived in time but waited for the lock while the timeout was scored still counts.
      await admin("update public.geo_solo_rounds set deadline = clock_timestamp() + interval '1 minute' where game_id = $1 and round_no = 1", [id]);
      assert.equal(await guess(id, 1, 50, 10), 'ok');
      s = await state(id);
      assert.ok(s.results[0].points > 0 && s.results[0].guess);
      assert.equal(await leave(id), 'ok');

      const unlimited = await start('move', 3, ['EU'], null);
      await elapse(unlimited, 2 * 86_400);
      s = await state(unlimited);
      assert.deepEqual([s.round.scored, s.round.deadline], [false, null]);
      assert.equal(await guess(unlimited, 1), 'ok');
      assert.equal(await next(unlimited, 1), 'ok');
      assert.equal((await state(unlimited)).round.deadline, null);
    } finally {
      await db.close();
    }
  });

  it('survives lost connections: at most the running round is lost, and retries are harmless', async () => {
    const { db, admin, create, start, state, guess, next, leave, elapse, play } = await setup();
    try {
      // Lost response of the create request.
      const first = await create('move', 3, ['EU'], 60, 'mock', REQUEST);
      const again = await create('move', 3, ['EU'], 60, 'mock', REQUEST);
      assert.deepEqual([again.game_id, again.replayed], [first.game_id, true]);
      assert.equal((await create()).status, 'busy');
      const id = first.game_id!;

      // Away for a day in round 1: the game waits after that round.
      await elapse(id, 86_400);
      let s = await state(id);
      assert.deepEqual([s.round.round_no, s.round.scored, s.results.length, s.game.status], [1, true, 1, 'running']);
      assert.equal(await next(id, 1), 'ok');
      s = await state(id);
      assert.ok(Date.parse(s.round.starts_at) > Date.parse(s.server_now), 'fresh countdown');

      // A pending request of the finished round cannot affect the new one.
      assert.equal(await guess(id, 1), 'too_late');
      await elapse(id, 5);
      assert.equal(await guess(id, 2), 'ok');
      assert.equal(await next(id, 2), 'ok');

      // Browser closed in the last round: the game ended at the deadline and does not block a new one.
      await elapse(id, 5_000);
      const second = await create();
      assert.equal(second.status, 'ok');
      s = await state(id);
      assert.equal(s.game.status, 'finished');
      assert.equal(s.summary!.missed_rounds, 2);
      assert.deepEqual([s.summary!.best_round, s.summary!.worst_round], [2, 3]);
      const [{ ok }] = await admin<{ ok: boolean }>('select g.finished_at = r.deadline as ok from public.geo_solo_games g join public.geo_solo_rounds r on r.game_id = g.id and r.round_no = 3 where g.id = $1', [id]);
      assert.equal(ok, true, 'the time away after the last deadline is not part of the duration');

      // Leaving twice (lost response) is harmless; an aborted game takes no guesses.
      assert.equal(await leave(second.game_id!), 'ok');
      assert.equal(await leave(second.game_id!), 'ok');
      assert.equal((await state(second.game_id!)).game.status, 'aborted');
      assert.equal(await guess(second.game_id!, 1), 'unavailable');
      assert.equal(await next(second.game_id!, 1), 'unavailable');

      // All rounds missed.
      const missed = await start();
      await play(missed, [null, null, null]);
      const { summary } = await state(missed);
      assert.deepEqual([summary!.points, summary!.distance_km, summary!.average_distance_km, summary!.missed_rounds], [0, null, null, 3]);
    } finally {
      await db.close();
    }
  });

  it('is private: members only, own games only, no table access', async () => {
    const { db, as, admin, start, state, guess, next, leave, scalar } = await setup();
    try {
      const id = await start();
      const calls = [
        `select public.geo_solo_create('mock', 'move', 3, array['EU'], 60)`, `select public.geo_solo_guess('${id}', 1, 0, 0)`,
        `select public.geo_solo_next('${id}', 1)`, `select public.geo_solo_leave('${id}')`, `select public.geo_solo_state('${id}')`,
        'select public.geo_solo_history()', 'select public.geo_solo_stats()',
      ];
      const rejected = async (reason: RegExp) => { for (const sql of calls) await assert.rejects(db.query(sql), reason, sql); };

      // Another active member learns nothing about the game and cannot change it.
      await as(bob);
      assert.deepEqual(await state(id), { status: 'unavailable' });
      assert.deepEqual([await guess(id, 1), await next(id, 1), await leave(id)], ['unavailable', 'unavailable', 'unavailable']);
      assert.deepEqual(await scalar('select public.geo_solo_history() as v'), []);

      await as(outsider);
      await rejected(/Kein Zugang/);
      await as(anonymous);
      await rejected(/reguläres Konto/);
      await as('');
      await rejected(/reguläres Konto/);
      for (const role of ['anon', 'service_role']) {
        await db.exec(`reset role; set role ${role}`);
        await rejected(/permission denied/);
      }
      await db.exec('reset role; set role authenticated');

      // Removed and banned members lose access at once, also to a running game.
      await as(bob);
      const own = await start();
      for (const action of ['remove', 'ban']) {
        await as(owner);
        assert.equal(await scalar('select public.geo_owner_member_action($1, $2) as v', [bob, action]), 'ok');
        await as(bob);
        await rejected(/Kein Zugang/);
        await assert.rejects(db.query('select public.geo_solo_state($1)', [own]), /Kein Zugang/);
      }

      await as(owner);
      for (const table of ['geo_solo_games', 'geo_solo_rounds']) {
        for (const sql of [`select * from public.${table}`, `delete from public.${table}`, `insert into public.${table} default values`]) {
          await assert.rejects(db.query(sql), /permission denied/, sql);
        }
      }
      await assert.rejects(db.query('select public.geo_solo_refresh($1)', [id]), /permission denied/);
      const tables = await admin<{ relrowsecurity: boolean; policies: number }>(`select relrowsecurity,
        (select count(*)::int from pg_policies p where p.tablename = c.relname) as policies from pg_class c where relname in ('geo_solo_games', 'geo_solo_rounds')`);
      const [{ granted }] = await admin<{ granted: number }>(`select count(*)::int as granted from unnest(array['anon', 'authenticated', 'service_role']) r,
        unnest(array['public.geo_solo_games', 'public.geo_solo_rounds']) t where has_table_privilege(r, t, 'select, insert, update, delete, truncate, references, trigger')`);
      assert.equal(granted, 0);
      assert.deepEqual(tables, [{ relrowsecurity: true, policies: 0 }, { relrowsecurity: true, policies: 0 }]);
      const functions = await admin<{ prosecdef: boolean; proconfig: string[] | null }>(`select prosecdef, proconfig from pg_proc where proname like 'geo\\_solo\\_%'`);
      assert.equal(functions.length, 8);
      assert.ok(functions.every((f) => f.prosecdef && f.proconfig?.[0] === 'search_path=pg_catalog, public'));
    } finally {
      await db.close();
    }
  });

  it('limits requests per account without touching the limits of duels', async () => {
    const { db, admin, create, start, state, guess, next, clearLimits } = await setup();
    try {
      const id = await start();
      const duel = await admin<{ bucket: string }>("select bucket from public.geo_action_limits where bucket not like 'solo-%'");
      assert.deepEqual(duel, []);
      const last = async (times: number, run: () => Promise<unknown>) => {
        await clearLimits();
        for (let i = 0; i < times; i += 1) assert.notEqual(await run(), 'rate_limited');
        return run();
      };
      assert.equal(await last(30, () => guess(id, 9)), 'rate_limited');
      assert.equal(await last(60, () => next(id, 9)), 'rate_limited');
      assert.equal(await last(30, async () => (await create('fly')).status), 'rate_limited');
      assert.equal(await last(120, async () => (await state(id)).status), 'rate_limited');
    } finally {
      await db.close();
    }
  });

  it('keeps solo and duel statistics apart and counts finished solo games only', async () => {
    const { db, as, admin, scalar, start, state, stats, play, leave } = await setup();
    try {
      assert.deepEqual(await stats(), {
        games: 0, rounds: 0, total_points: 0, average_game_points: null, average_round_points: null, high_score: null,
        best_distance_km: null, high_scores: [], by_mode: [], by_continent: [],
      });
      // A finished duel with bob, and an open duel lobby at the same time as solo games.
      const [duel] = await admin<{ id: string }>(`insert into public.geo_games (host, guest, provider, mode, round_count, continents, status, current_round, finished_at)
        values ($1, $2, 'mock', 'move', 1, array['EU'], 'finished', 1, now()) returning id`, [owner, bob]);
      await admin(`insert into public.geo_rounds (game_id, round_no, location_id, scored_at) select $1, 1, id, now() from public.geo_locations limit 1`, [duel.id]);
      await admin(`insert into public.geo_guesses values ($1, 1, $2, 0, 0, now(), 100, 4678), ($1, 1, $3, 0, 0, now(), 200, 4376)`, [duel.id, owner, bob]);
      const duelStats = await scalar('select public.geo_my_stats() as v');
      const duelGames = await scalar('select public.geo_my_games() as v');
      assert.equal((duelStats as { games: number }).games, 1);
      assert.equal((await stats()).games, 0, 'duels do not appear in solo statistics');

      const move = await start('move', 3, ['EU']);
      await play(move, [0, 5, null]);
      const nmpz = await start('nmpz', 5, ['OC']);
      await play(nmpz, [1, 1, 1, 1, 1]);
      const aborted = await start('no_move', 3, ['AF']);
      await play(aborted, [0]);
      await leave(aborted);

      const [a, b] = [(await state(move)).summary!, (await state(nmpz)).summary!];
      const s = await stats();
      assert.deepEqual([s.games, s.rounds, s.total_points, s.high_score, s.best_distance_km], [2, 8, a.points + b.points, Math.max(a.points, b.points), 0]);
      assert.equal(s.average_game_points, Math.round((a.points + b.points) / 2));
      assert.equal(s.average_round_points, Math.round((a.points + b.points) / 8));
      assert.deepEqual(s.high_scores, [{ round_count: 3, points: a.points }, { round_count: 5, points: b.points }]);
      assert.deepEqual(s.by_mode, [{ mode: 'move', games: 1, average_round_points: a.average_points }, { mode: 'nmpz', games: 1, average_round_points: b.average_points }]);
      assert.deepEqual(s.by_continent, [{ continent: 'EU', rounds: 3, average_round_points: a.average_points }, { continent: 'OC', rounds: 5, average_round_points: b.average_points }]);
      const history = await scalar<{ id: string; points: number }[]>('select public.geo_solo_history() as v');
      assert.deepEqual(history.map((h) => [h.id, h.points]), [[nmpz, b.points], [move, a.points]]);

      assert.deepEqual(await scalar('select public.geo_my_stats() as v'), duelStats, 'solo games do not appear in duel statistics');
      assert.deepEqual(await scalar('select public.geo_my_games() as v'), duelGames);
      // A running solo game does not block a duel, and vice versa.
      await start();
      assert.equal((await scalar<{ status: string }>(`select public.geo_game_create('mock', 'move', 3, array['EU'], 60, 15) as v`)).status, 'ok');
      await as(bob);
      assert.equal((await stats()).games, 0);
    } finally {
      await db.close();
    }
  });

  it('changes nothing outside its own tables: no XP, levels, leaderboards or duels', async () => {
    const { db, admin, start, play } = await setup();
    try {
      await admin('create table public.account_progress as select 0 as xp, 1 as level');
      const tables = (await admin<{ name: string }>(`select c.relname as name from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
        and c.relname not in ('geo_solo_games', 'geo_solo_rounds', 'geo_action_limits') order by 1`)).map((t) => t.name);
      assert.ok(tables.includes('geo_games') && tables.includes('profiles') && tables.includes('account_progress'));
      const snapshot = async () => {
        const out: Record<string, unknown> = {};
        for (const table of tables) out[table] = await admin(`select to_jsonb(t) as row from public.${table} t order by 1`);
        return out;
      };
      const before = await snapshot();
      await play(await start('move', 3, ALL), [0, 10, null]);
      assert.deepEqual(await snapshot(), before);
      const [{ n }] = await admin<{ n: number }>(`select count(*)::int as n from pg_trigger where not tgisinternal and tgrelid in ('public.geo_solo_games'::regclass, 'public.geo_solo_rounds'::regclass)`);
      assert.equal(n, 0, 'no trigger carries solo results elsewhere');
      const sources = await admin<{ prosrc: string }>(`select prosrc from pg_proc where proname like 'geo\\_solo\\_%'`);
      for (const { prosrc } of sources) assert.doesNotMatch(prosrc, /\b(xp|level|leaderboard|game_runs|account_progress)\b|geo_(games|rounds|guesses)\b/i);
    } finally {
      await db.close();
    }
  });

  it('deletes solo games with the account and rolls back without touching duels', async () => {
    const { db, as, admin, start, play } = await setup();
    const sql = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');
    // Stays the database owner, unlike admin().
  const functions = async () => (await db.query(`select p.oid::regprocedure::text as name, md5(prosrc) as body, proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace and proname not like 'geo\\_solo\\_%' order by 1`)).rows;
    try {
      const mine = await start();
      await as(bob);
      await play(await start(), [0, 0, 0]);
      await start();
      await admin('delete from auth.users where id = $1', [bob]);
      assert.deepEqual(await admin('select id from public.geo_solo_games'), [{ id: mine }]);
      assert.equal((await admin('select distinct game_id from public.geo_solo_rounds')).length, 1);

      await db.exec('reset role');
      await assert.rejects(db.exec(await sql('../migrations/20261228150000_geo_solo.sql')), /already installed/);
      const before = await functions();
      await db.exec(await sql('../rollback/20261228150000_geo_solo.rollback.sql'));
      assert.deepEqual(await functions(), before);
      assert.deepEqual(await admin(`select relname from pg_class where relname like 'geo\\_solo%'`), []);
      await db.exec('reset role');
      await assert.rejects(db.exec(await sql('../rollback/20261228150000_geo_solo.rollback.sql')), /not applied/);
      await db.exec('rollback');
      await db.exec(await sql('../migrations/20261228150000_geo_solo.sql'));
      assert.deepEqual(await functions(), before, 'installing changes no existing function');
      // Without the duel migration there is nothing to build on.
      await db.exec(await sql('../rollback/20261228150000_geo_solo.rollback.sql'));
      await db.exec(await sql('../rollback/20261228120000_geo_challenge.rollback.sql'));
      await assert.rejects(db.exec(await sql('../migrations/20261228150000_geo_solo.sql')), /requires migration/);
    } finally {
      await db.close();
    }
  });
});
