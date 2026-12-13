import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { levelInfo, xpForRun } from '../../src/lib/progress';

const USER_A = '123e4567-e89b-42d3-a456-426614174000';
const USER_B = '223e4567-e89b-42d3-a456-426614174000';
const ANONYMOUS = '323e4567-e89b-42d3-a456-426614174000';
const ISOS = ['de', 'fr', 'it', 'es', 'pl'];
const CONTINENT_OF: Record<string, string> = { de: 'EU', fr: 'EU', it: 'EU', es: 'EU', pl: 'EU', jp: 'AS' };

const FINALIZE = `select * from public.finalize_game_run($1, $2, $3, null, $4, $5, $6, $7, $8, 30000, 1000, $9::text[], $10::date)`;

const sql = (file: string) => readFile(new URL(file, import.meta.url), 'utf8');
const questionSet = (length: number, isos = ISOS) => JSON.stringify(Array.from({ length }, (_, i) => {
  const iso = isos[i % isos.length];
  return { id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, answerIso: iso, continent: CONTINENT_OF[iso] };
}));

interface Progress {
  xp: number; level: number; levelXp: number; levelNeed: number;
  games: number; correct: number; answers: number; bestScore: number; bestCombo: number;
  perfectRuns: number; dailyRuns: number; dayStreak: number; bestDayStreak: number; dailyDoneToday: boolean;
  answerMs: number;
  countries: { iso: string; continent: string; seen: number; correct: number; lastCorrect: boolean }[];
  modes: { key: string; questions: number; correct: number; mode: string; difficulty: string; runs: number; bestScore: number; bestCorrect: number; bestCombo: number }[];
  achievements: { id: string; runId: string }[];
}

it('keeps account progress fully server-side, once per run, scoped to the account, for all modes', async () => {
  const db = await PGlite.create();
  let clientRun = 0;
  const asService = () => db.exec("reset role; set role service_role; select set_config('request.jwt.claim.role', 'service_role', false), set_config('request.jwt.claim.sub', '', false)");
  const asUser = (id: string) => db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.role', 'authenticated', false), set_config('request.jwt.claim.sub', '${id}', false)`);
  const asAnonRole = () => db.exec("reset role; set role anon; select set_config('request.jwt.claim.role', 'anon', false), set_config('request.jwt.claim.sub', '', false)");
  const today = new Date().toISOString().slice(0, 10);

  /** Plays a run through the server RPCs; `pattern[i]` says whether answer i is correct. */
  const play = async (user: string, mode: string, difficulty: string, pattern: boolean[], length = pattern.length, isos = ISOS) => {
    await asService();
    clientRun += 1;
    const config: Record<string, unknown> = { mode, difficulty, includeTerritories: false };
    if (mode === 'daily') config.daily = today;
    const created = await db.query<{ id: string }>(
      "select id from public.create_game_run($1, $2, $3::jsonb, $4::jsonb, now() + interval '1 hour')",
      [user, `523e4567-e89b-42d3-a456-${String(clientRun).padStart(12, '0')}`, JSON.stringify(config), questionSet(length, isos)],
    );
    const runId = created.rows[0].id;
    let combo = 0;
    let best = 0;
    let score = 0;
    for (let i = 0; i < pattern.length; i += 1) {
      if (i > 0) await db.query('select public.issue_game_question($1, $2, $3)', [runId, user, i]);
      combo = pattern[i] ? combo + 1 : 0;
      best = Math.max(best, combo);
      const gain = pattern[i] ? 100 : 0;
      score += gain;
      await db.query(
        `select public.record_game_answer($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9, 1000)`,
        [runId, user, i, JSON.stringify({ guessType: 'text', guess: `g${i}` }), JSON.stringify({ index: i, correct: pattern[i] }), pattern[i], gain, combo, best],
      );
    }
    const correct = pattern.filter(Boolean).length;
    return { runId, user, mode, difficulty, score, correct, total: pattern.length, best, countries: [...new Set(isos)] };
  };
  type Run = Awaited<ReturnType<typeof play>>;
  const finalize = async (run: Run, overrides: Partial<{ score: number; correct: number; total: number }> = {}) => {
    await asService();
    return db.query(FINALIZE, [
      run.runId, run.user, run.mode, run.difficulty,
      overrides.score ?? run.score, overrides.correct ?? run.correct, overrides.total ?? run.total, run.best,
      run.countries, run.mode === 'daily' ? today : null,
    ]);
  };
  const runXp = async (runId: string, user: string) => {
    await asService();
    return (await db.query<{ xp: number | null }>('select public.get_verified_run_xp($1, $2) as xp', [runId, user])).rows[0].xp;
  };
  const progress = async (user: string): Promise<Progress> => {
    await asUser(user);
    return (await db.query<{ p: Progress }>('select public.get_my_account_progress() as p')).rows[0].p;
  };
  const history = async (user: string, limit = 50) => {
    await asUser(user);
    return (await db.query<{ run_id: string; mode: string; xp: number }>('select * from public.get_my_run_history($1, null)', [limit])).rows;
  };
  const expectedXp = (run: Run, daily = false) => xpForRun({ correct: run.correct, difficulty: run.difficulty, bestCombo: run.best, daily: daily ? today : undefined });

  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      grant usage on schema auth to anon, authenticated, service_role;
      create table auth.users (id uuid primary key, is_anonymous boolean not null default false);
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.role() returns text language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
    `);
    for (const file of [
      '../baseline/20261210210000_online_core.sql',
      '../baseline/20261210220000_leaderboards.sql',
      '../baseline/20261210230000_action_rate_limits.sql',
      '../baseline/20261211000000_service_role_least_privilege.sql',
      '../baseline/20261211010000_run_answer_context.sql',
    ]) await db.exec(await sql(file));
    await db.query('insert into auth.users(id, is_anonymous) values ($1, false), ($2, false), ($3, true)', [USER_A, USER_B, ANONYMOUS]);

    // Guard: refuses to run without the XP ledger migrations.
    await assert.rejects(db.exec(await sql('../migrations/20261213150000_account_progress_server.sql')), /requires migrations/);
    await db.exec(await sql('../migrations/20261212161000_verified_run_xp.sql'));
    await db.exec(await sql('../migrations/20261213120000_account_run_xp.sql'));

    // Cutover: a run finalized before the new system never counts.
    const before = await play(USER_A, 'world', 'medium', Array(20).fill(true));
    await finalize(before);
    await db.exec('reset role');
    await db.exec(await sql('../migrations/20261213150000_account_progress_server.sql'));
    await db.exec('reset role');
    await assert.rejects(db.exec(await sql('../migrations/20261213150000_account_progress_server.sql')), /already exist/);

    // A new account starts at Level 1 with 0 XP and empty progress.
    const fresh = await progress(USER_A);
    assert.deepEqual(
      { xp: fresh.xp, level: fresh.level, levelXp: fresh.levelXp, levelNeed: fresh.levelNeed, games: fresh.games, dayStreak: fresh.dayStreak },
      { xp: 0, level: 1, levelXp: 0, levelNeed: 100, games: 0, dayStreak: 0 },
    );
    assert.deepEqual([fresh.countries, fresh.modes, fresh.achievements], [[], [], []]);
    assert.deepEqual(await history(USER_A), []);

    // Guests and the anon role get nothing.
    await assert.rejects(progress(ANONYMOUS), /reguläres Konto/);
    await assert.rejects(history(ANONYMOUS), /reguläres Konto/);
    await asAnonRole();
    await assert.rejects(db.query('select public.get_my_account_progress()'), /permission denied/);
    await assert.rejects(db.query('select * from public.get_my_run_history(10, null)'), /permission denied/);

    // World / hard, 20 of 20: XP from the server formula, level derived on the server.
    const world = await play(USER_A, 'world', 'hard', Array(20).fill(true));
    await finalize(world);
    const worldXp = expectedXp(world);
    assert.equal(worldXp, 442);
    assert.equal(await runXp(world.runId, USER_A), worldXp);
    let a = await progress(USER_A);
    const lvl = levelInfo(worldXp);
    assert.deepEqual([a.xp, a.level, a.levelXp, a.levelNeed], [worldXp, lvl.level, lvl.current, lvl.need]);
    assert.deepEqual([a.games, a.correct, a.answers, a.bestScore, a.bestCombo, a.perfectRuns, a.dayStreak], [1, 20, 20, 2000, 20, 1, 1]);
    assert.deepEqual(a.countries.map((c) => [c.iso, c.seen, c.correct]), ISOS.slice().sort().map((iso) => [iso, 4, 4]));
    assert.deepEqual(new Set(a.achievements.map((x) => x.id)), new Set(['first', 'streak10', 'perfect']));
    assert.ok(a.achievements.every((x) => x.runId === world.runId));

    // Replays never award twice: finalize again, and the award function directly.
    await finalize(world);
    await asService();
    assert.equal((await db.query<{ xp: number }>('select public.award_verified_run_xp($1) as xp', [world.runId])).rows[0].xp, worldXp);
    a = await progress(USER_A);
    assert.deepEqual([a.xp, a.games, a.answers], [worldXp, 1, 20]);

    // Manipulated totals and incomplete fixed runs are rejected and change nothing.
    const cheat = await play(USER_A, 'world', 'expert', Array(20).fill(true));
    await assert.rejects(finalize(cheat, { score: 999_999 }), /do not match verified answers/);
    await assert.rejects(finalize(cheat, { correct: 19 }), /do not match verified answers/);
    const short = await play(USER_A, 'continent', 'easy', [true, true], 10);
    await assert.rejects(finalize(short), /incomplete fixed run/);
    assert.equal(await runXp(cheat.runId, USER_A), null);
    // Game over is enforced while playing: no further question and no answer after the last life.
    for (const [mode, pattern] of [['endless', [false]], ['survival', [false, false, false]], ['hardcore', [true, false, false]]] as const) {
      const run = await play(USER_A, mode, 'medium', [...pattern], 10);
      const next = pattern.length;
      await asService();
      await assert.rejects(db.query('select public.issue_game_question($1, $2, $3)', [run.runId, USER_A, next]), /game over: no lives left/, `${mode}: next question`);
      await assert.rejects(
        db.query(`select public.record_game_answer($1, $2, $3, '{"guessType":"skip","guess":null}'::jsonb, '{"correct":true}'::jsonb, true, 100, 1, 1, 500)`, [run.runId, USER_A, next]),
        /game over: no lives left/, `${mode}: answer`,
      );
      // Retrying the last, already recorded answer stays idempotent.
      const retry = await db.query<{ r: { correct: boolean } }>(
        `select public.record_game_answer($1, $2, $3, $4::jsonb, '{}'::jsonb, false, 0, 0, 0, 0) as r`,
        [run.runId, USER_A, next - 1, JSON.stringify({ guessType: 'text', guess: `g${next - 1}` })],
      );
      assert.equal(retry.rows[0].r.correct, pattern[next - 1]);
    }
    // Second barrier: a log with an answer after the last life (written around the RPCs) is never finalized.
    const tampered = await play(USER_A, 'endless', 'medium', [false], 10);
    await db.exec('reset role');
    await db.query(`update public.run_sessions set answer_log = answer_log || '[{"input":{},"result":{"correct":true}}]'::jsonb,
      current_index = 2, correct_total = 1, score_total = 100, answer_ms_total = 2000 where id = $1`, [tampered.runId]);
    await assert.rejects(finalize(tampered, { score: 100, correct: 1, total: 2 }), /answers after the last life/);
    assert.equal(await runXp(tampered.runId, USER_A), null);
    await db.exec('reset role');
    assert.equal((await db.query('select 1 from public.game_runs where id = $1', [tampered.runId])).rows.length, 0);
    assert.equal((await progress(USER_A)).games, 1);

    // Every mode yields a validated result and XP: per-country correctness follows the server log.
    const mixed = [true, false, true, true, false, true, true, true, true, true];
    const modeRuns: Run[] = [];
    // Modes with lives end at the last lost life (endless 1, survival 3, hardcore 2).
    const patterns: Record<string, boolean[]> = {
      continent: mixed, choice: mixed, time: mixed, survival: mixed,
      endless: [true, true, true, false],
      hardcore: [true, false, true, true, false],
    };
    for (const [mode, pattern] of Object.entries(patterns)) {
      const run = await play(USER_A, mode, 'medium', pattern);
      await finalize(run);
      assert.equal(await runXp(run.runId, USER_A), expectedXp(run), `${mode} XP`);
      modeRuns.push(run);
    }
    await finalize(cheat);
    const daily = await play(USER_A, 'daily', 'medium', mixed);
    await finalize(daily);
    assert.equal(await runXp(daily.runId, USER_A), expectedXp(daily, true));
    // A second Daily Challenge on the same day is recorded but earns no XP.
    const dailyAgain = await play(USER_A, 'daily', 'medium', mixed);
    await finalize(dailyAgain);
    assert.equal(await runXp(dailyAgain.runId, USER_A), 0);

    a = await progress(USER_A);
    const expectedTotal = worldXp + expectedXp(cheat) + modeRuns.reduce((sum, run) => sum + expectedXp(run), 0) + expectedXp(daily, true);
    assert.equal(a.xp, expectedTotal);
    assert.equal(a.level, levelInfo(expectedTotal).level);
    assert.deepEqual([a.games, a.dailyRuns, a.dailyDoneToday, a.dayStreak], [10, 1, true, 1]);
    // world 20 + expert 20 + six mixed runs of 10 + endless 4 + hardcore 5.
    assert.equal(a.answers, 20 + 20 + 6 * 10 + 4 + 5);
    assert.equal(a.correct, 20 + 20 + 6 * 8 + 3 + 3);
    const de = a.countries.find((c) => c.iso === 'de')!;
    // de: 4 + 4, questions 0 and 5 of each mixed run (correct), question 0 of endless and hardcore (correct).
    assert.deepEqual([de.seen, de.correct], [4 + 4 + 6 * 2 + 2, 4 + 4 + 6 * 2 + 2]);
    const fr = a.countries.find((c) => c.iso === 'fr')!;
    // fr: question 1 (wrong) and 6 (correct) of each mixed run, endless question 1 (correct), hardcore question 1 (wrong).
    assert.deepEqual([fr.seen, fr.correct], [4 + 4 + 6 * 2 + 2, 4 + 4 + 6 + 1]);
    assert.equal(a.answerMs, a.answers * 1000);
    assert.ok(a.countries.every((c) => c.lastCorrect));
    assert.deepEqual(a.modes.map((m) => m.key).sort(), [
      'choice:::medium', 'continent:::medium', 'daily:::', 'endless:::medium', 'hardcore:::medium',
      'survival:::medium', 'time:::medium', 'world:::expert', 'world:::hard',
    ]);
    const dailyBest = a.modes.find((m) => m.key === 'daily:::')!;
    assert.deepEqual([dailyBest.runs, dailyBest.questions, dailyBest.correct], [2, 20, 16]);
    assert.ok(a.achievements.some((x) => x.id === 'expert' && x.runId === cheat.runId));
    assert.ok(a.achievements.some((x) => x.id === 'daily'));
    assert.ok(a.achievements.some((x) => x.id === 'q100'));

    // History: only counted runs of this account, with their XP; the pre-cutover run is absent.
    const runsA = await history(USER_A);
    assert.equal(runsA.length, 10);
    assert.ok(!runsA.some((r) => r.run_id === before.runId));
    assert.equal(runsA.find((r) => r.run_id === world.runId)!.xp, worldXp);
    assert.ok(runsA.every((r) => (r as unknown as { avg_answer_ms: number }).avg_answer_ms === 1000));
    assert.equal((await history(USER_A, 3)).length, 3);
    await assert.rejects(history(USER_A, 0), /invalid history limit/);
    await assert.rejects(history(USER_A, 51), /invalid history limit/);

    // Account switch: another account sees only its own (empty) data, on any device.
    const b = await progress(USER_B);
    assert.deepEqual([b.xp, b.level, b.games, b.countries.length, b.achievements.length], [0, 1, 0, 0, 0]);
    assert.deepEqual(await history(USER_B), []);
    assert.deepEqual(await progress(USER_A), a, 'same data on every read (device independent)');

    // Anonymous runs are verified but earn nothing.
    const guest = await play(ANONYMOUS, 'world', 'hard', Array(20).fill(true));
    await finalize(guest);
    assert.equal(await runXp(guest.runId, ANONYMOUS), null);
    await db.exec('reset role');
    assert.equal(Number((await db.query<{ n: number }>('select count(*) as n from public.account_stats where user_id = $1', [ANONYMOUS])).rows[0].n), 0);

    // Day streak: consecutive UTC days count up, a gap resets, the stored best stays.
    await db.query("update public.account_stats set last_play_date = (now() at time zone 'utc')::date - 1, day_streak = 2, best_day_streak = 2 where user_id = $1", [USER_A]);
    const streakRun = await play(USER_A, 'endless', 'easy', [true]);
    await finalize(streakRun);
    a = await progress(USER_A);
    assert.deepEqual([a.dayStreak, a.bestDayStreak], [3, 3]);
    assert.ok(a.achievements.some((x) => x.id === 'dayStreak3'));
    await db.exec('reset role');
    await db.query("update public.account_stats set last_play_date = (now() at time zone 'utc')::date - 3 where user_id = $1", [USER_A]);
    assert.equal((await progress(USER_A)).dayStreak, 0, 'a broken streak reads as 0');
    const afterGap = await play(USER_A, 'endless', 'easy', [true]);
    await finalize(afterGap);
    a = await progress(USER_A);
    assert.deepEqual([a.dayStreak, a.bestDayStreak], [1, 3]);
    // The last result per country drives the server-side mistake list.
    const miss = await play(USER_A, 'endless', 'easy', [false]);
    await finalize(miss);
    a = await progress(USER_A);
    assert.equal(a.countries.find((c) => c.iso === 'de')!.lastCorrect, false);
    assert.equal(a.countries.find((c) => c.iso === 'fr')!.lastCorrect, true);

    // Permissions: no direct table access for clients or the service role; award is service-only.
    for (const role of [() => asUser(USER_A), asAnonRole, asService]) {
      await role();
      for (const table of ['account_stats', 'account_country_stats', 'account_mode_bests', 'account_achievements']) {
        await assert.rejects(db.query(`select * from public.${table}`), /permission denied/, table);
      }
      await assert.rejects(db.query('insert into public.verified_run_xp(run_id, user_id, xp) values ($1, $2, 5000)', [cheat.runId, USER_A]), /permission denied/);
    }
    await asUser(USER_A);
    await assert.rejects(db.query('select public.award_verified_run_xp($1)', [world.runId]), /permission denied/);
    await assert.rejects(db.query('select public.consume_game_action_limit($1, $2)', [USER_A, 'run-submit']), /permission denied/);
    await assert.rejects(db.query(FINALIZE, [world.runId, USER_A, 'world', 'hard', 1, 1, 1, 1, ['de'], null]), /permission denied/);
    await asUser(USER_A);
    await assert.rejects(db.query('select * from public.account_level_info(-1)'), /invalid xp/);

    // Level curve matches the client curve.
    for (const xp of [0, 99, 100, 382, 383, 10_000, 250_000]) {
      const row = (await db.query<{ level: number; level_xp: string; level_need: string }>('select * from public.account_level_info($1)', [xp])).rows[0];
      const expected = levelInfo(xp);
      assert.deepEqual([row.level, Number(row.level_xp), Number(row.level_need)], [expected.level, expected.current, expected.need], `level at ${xp}`);
    }
  } finally {
    await db.close();
  }
});
