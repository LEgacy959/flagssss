import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const USER = '123e4567-e89b-42d3-a456-426614174000';
const FINALIZE = `select * from public.finalize_game_run($1, $2, $3, null, $4, $5, $6, $7, $8, 30000, 1000, array['de'], null)`;
const sql = (file: string) => readFile(new URL(file, import.meta.url), 'utf8');
const questionSet = (length: number) => JSON.stringify(Array.from({ length }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, answerIso: 'de', continent: 'EU',
})));

async function setup() {
  const db = await PGlite.create();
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
    '../migrations/20261212161000_verified_run_xp.sql',
    '../migrations/20261213120000_account_run_xp.sql',
    '../migrations/20261213150000_account_progress_server.sql',
  ]) await db.exec(await sql(file));
  await db.query('insert into auth.users(id, is_anonymous) values ($1, false)', [USER]);

  let clientRun = 0;
  const asService = () => db.exec("reset role; set role service_role; select set_config('request.jwt.claim.role', 'service_role', false), set_config('request.jwt.claim.sub', '', false)");
  const asOwner = () => db.exec('reset role');
  const start = async (mode: string, difficulty: string, length: number, extra: Record<string, unknown> = {}) => {
    await asService();
    clientRun += 1;
    const created = await db.query<{ id: string }>(
      "select id from public.create_game_run($1, $2, $3::jsonb, $4::jsonb, now() + interval '1 hour')",
      [USER, `523e4567-e89b-42d3-a456-${String(clientRun).padStart(12, '0')}`, JSON.stringify({ mode, difficulty, includeTerritories: false, ...extra }), questionSet(length)],
    );
    return created.rows[0].id;
  };
  /** Issues question i (if i > 0) and records a correct answer, as run-next and run-answer do. */
  const answer = async (runId: string, i: number) => {
    await asService();
    if (i > 0) await db.query('select public.issue_game_question($1, $2, $3)', [runId, USER, i]);
    await db.query(
      `select public.record_game_answer($1, $2, $3, $4::jsonb, '{"correct":true}'::jsonb, true, 100, $5, $5, 1000)`,
      [runId, USER, i, JSON.stringify({ guessType: 'text', guess: `g${i}` }), i + 1],
    );
  };
  const play = async (mode: string, difficulty: string, answered: number, length = answered) => {
    const runId = await start(mode, difficulty, length);
    for (let i = 0; i < answered; i += 1) await answer(runId, i);
    return { runId, mode, difficulty, answered };
  };
  const finalize = async (run: { runId: string; mode: string; difficulty: string; answered: number }) => {
    await asService();
    return db.query(FINALIZE, [run.runId, USER, run.mode, run.difficulty, run.answered * 100, run.answered, run.answered, run.answered]);
  };
  const runXp = async (runId: string) => {
    await asService();
    return (await db.query<{ xp: number | null }>('select public.get_verified_run_xp($1, $2) as xp', [runId, USER])).rows[0].xp;
  };
  const progress = async () => {
    await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.role', 'authenticated', false), set_config('request.jwt.claim.sub', '${USER}', false)`);
    return (await db.query<{ p: { xp: number; xpToday: number; xpDayLimit: number; xpRunLimit: number } }>('select public.get_my_account_progress() as p')).rows[0].p;
  };
  const configure = async (values: string) => {
    await asOwner();
    await db.exec(`update public.account_progress_config set ${values}, updated_at = now()`);
  };
  return { db, start, answer, play, finalize, runXp, progress, configure, asService, asOwner };
}

it('caps account XP per run and per UTC day, centrally configured and exact under concurrent submissions', async () => {
  const t = await setup();
  try {
    // Defaults come from the central config row and are reported to the account.
    let p = await t.progress();
    assert.deepEqual([p.xpRunLimit, p.xpDayLimit, p.xpToday], [1500, 10000, 0]);

    // Per run: 60 correct expert endless answers would be (600 + 180) * 2.2 = 1716 XP.
    const long = await t.play('endless', 'expert', 60, 60);
    await t.finalize(long);
    assert.equal(await t.runXp(long.runId), 1500);

    // Changed limits take effect for the next award; the daily sum is exact.
    await t.configure('xp_per_run_max = 500, xp_per_day_max = 2200');
    const w1 = await t.play('world', 'hard', 20);
    await t.finalize(w1);
    assert.equal(await t.runXp(w1.runId), 442);
    const w2 = await t.play('world', 'hard', 20);
    await t.finalize(w2);
    assert.equal(await t.runXp(w2.runId), 258, '2200 - 1500 - 442');
    const w3 = await t.play('world', 'hard', 20);
    await t.finalize(w3);
    assert.equal(await t.runXp(w3.runId), 0, 'daily limit reached: the run counts, without XP');
    p = await t.progress();
    assert.deepEqual([p.xp, p.xpToday, p.xpRunLimit, p.xpDayLimit], [2200, 2200, 500, 2200]);

    // XP from earlier UTC days does not count against today.
    await t.asOwner();
    await t.db.exec("update public.verified_run_xp set awarded_at = now() - interval '1 day'");
    assert.equal((await t.progress()).xpToday, 0);

    // Concurrent submissions (PGlite serializes them; the per-account lock does the same in Postgres):
    // two different runs never exceed the daily limit, one run never earns twice.
    await t.configure('xp_per_run_max = 1500, xp_per_day_max = 600');
    const a = await t.play('world', 'hard', 20);
    const b = await t.play('world', 'hard', 20);
    await Promise.all([t.finalize(a), t.finalize(b), t.finalize(a), t.finalize(b)]);
    const awarded = [await t.runXp(a.runId), await t.runXp(b.runId)];
    assert.equal(awarded[0]! + awarded[1]!, 600);
    assert.deepEqual(awarded.slice().sort((x, y) => x! - y!), [158, 442]);
    await t.asOwner();
    assert.equal(Number((await t.db.query<{ n: number }>('select count(*) as n from public.verified_run_xp where run_id in ($1, $2)', [a.runId, b.runId])).rows[0].n), 2);
    assert.equal((await t.progress()).xpToday, 600);

    // Clients can neither read nor change the limits.
    for (const role of ['authenticated', 'anon', 'service_role']) {
      await t.db.exec(`reset role; set role ${role}`);
      await assert.rejects(t.db.query('select * from public.account_progress_config'), /permission denied/, role);
      await assert.rejects(t.db.query('update public.account_progress_config set xp_per_day_max = 999999'), /permission denied/, role);
      await assert.rejects(t.db.query("select public.run_session_end_reason('time', '60', now(), 0, 0)"), /permission denied/, role);
    }
    await t.asOwner();
    await assert.rejects(t.db.exec('update public.account_progress_config set xp_per_run_max = -1'), /check constraint/);
    await assert.rejects(t.db.exec('insert into public.account_progress_config (id, xp_per_run_max, xp_per_day_max, time_grace_seconds) values (false, 1, 1, 1)'), /check constraint/);
  } finally {
    await t.db.close();
  }
});

it('measures Time Attack from the server session start with a latency grace, and keeps other modes unaffected', async () => {
  const t = await setup();
  const age = async (runId: string, seconds: number) => {
    await t.asOwner();
    await t.db.query(`update public.run_sessions set created_at = now() - make_interval(secs => $2) where id = $1`, [runId, seconds]);
  };
  try {
    // 60 s window + 10 s grace: an answer that arrives 65 s after the start still counts.
    const late = await t.start('time', 'medium', 50, { duration: 60 });
    await t.answer(late, 0);
    await age(late, 65);
    await t.answer(late, 1);
    // After 71 s neither a new question nor an answer is accepted.
    await age(late, 71);
    await t.asService();
    await assert.rejects(t.db.query('select public.issue_game_question($1, $2, 2)', [late, USER]), /time limit reached/);
    // The run is still submitted and rewarded with the answers given in time.
    await t.finalize({ runId: late, mode: 'time', difficulty: 'medium', answered: 2 });
    assert.equal(await t.runXp(late), Math.round((2 * 10 + 2 * 3) * 1.3));

    // An answer to an issued question that arrives after the window is rejected.
    const slow = await t.start('time', 'medium', 50, { duration: 60 });
    await t.answer(slow, 0);
    await t.asService();
    await t.db.query('select public.issue_game_question($1, $2, 1)', [slow, USER]);
    await age(slow, 75);
    await assert.rejects(t.answer(slow, 1), /time limit reached/);

    // The 120 s variant uses its own window.
    const long = await t.start('time', 'medium', 50, { duration: 120 });
    await age(long, 125);
    await t.answer(long, 0);

    // The grace is configured centrally.
    await t.configure('time_grace_seconds = 0');
    const strict = await t.start('time', 'medium', 50, { duration: 60 });
    await age(strict, 61);
    await assert.rejects(t.answer(strict, 0), /time limit reached/);

    // Modes without a time limit ignore the session age.
    for (const mode of ['world', 'endless', 'survival', 'hardcore', 'choice', 'continent']) {
      const runId = await t.start(mode, 'medium', 20);
      await age(runId, 3600);
      await t.answer(runId, 0);
    }
  } finally {
    await t.db.close();
  }
});
