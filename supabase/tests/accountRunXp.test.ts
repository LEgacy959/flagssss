import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const REGISTERED = '123e4567-e89b-42d3-a456-426614174000';
const OTHER = '223e4567-e89b-42d3-a456-426614174000';
const ANONYMOUS = '323e4567-e89b-42d3-a456-426614174000';
const FINALIZE = 'select * from public.finalize_game_run($1, $2, $3, null, $4, $5, $6, $7, $8, 30000, 1000, array[\'de\'], null)';

const sql = (file: string) => readFile(new URL(file, import.meta.url), 'utf8');
const questionSet = (length: number) => JSON.stringify(Array.from({ length }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
  answerIso: 'de',
  continent: 'EU',
})));

it('awards account XP only for complete verified World hard runs of regular accounts, exactly once', async () => {
  const db = await PGlite.create();
  let clientRun = 0;
  const asService = () => db.exec("reset role; set role service_role; select set_config('request.jwt.claim.role', 'service_role', false), set_config('request.jwt.claim.sub', '', false)");
  const asUser = (id: string) => db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.role', 'authenticated', false), set_config('request.jwt.claim.sub', '${id}', false)`);
  const ledger = async () => {
    await db.exec('reset role');
    return (await db.query<{ run_id: string; user_id: string; xp: number }>('select run_id, user_id, xp from public.verified_run_xp order by awarded_at')).rows;
  };
  /** Starts a run and records `answered` correct answers through the server-side RPCs. */
  const play = async (user: string, mode: string, difficulty: string, answered: number, length = 20) => {
    await asService();
    clientRun += 1;
    const created = await db.query<{ id: string }>(
      "select id from public.create_game_run($1, $2, $3::jsonb, $4::jsonb, now() + interval '1 hour')",
      [user, `523e4567-e89b-42d3-a456-${String(clientRun).padStart(12, '0')}`, JSON.stringify({ mode, difficulty, includeTerritories: false }), questionSet(length)],
    );
    const runId = created.rows[0].id;
    for (let i = 0; i < answered; i += 1) {
      if (i > 0) await db.query('select public.issue_game_question($1, $2, $3)', [runId, user, i]);
      await db.query(
        `select public.record_game_answer($1, $2, $3, '{"guessType":"text","guess":"Deutschland"}'::jsonb, $4::jsonb, true, 100, $5, $5, 1000)`,
        [runId, user, i, JSON.stringify({ index: i, correct: true }), i + 1],
      );
    }
    return runId;
  };
  const finalize = async (runId: string, user: string, mode: string, difficulty: string, answered: number, score = answered * 100) => {
    await asService();
    return db.query(FINALIZE, [runId, user, mode, difficulty, score, answered, answered, answered]);
  };
  const runXp = async (runId: string, user: string) => {
    await asService();
    return (await db.query<{ xp: number | null }>('select public.get_verified_run_xp($1, $2) as xp', [runId, user])).rows[0].xp;
  };
  const myTotal = async (user: string) => {
    await asUser(user);
    return Number((await db.query<{ xp: string | number }>('select public.get_my_verified_run_xp() as xp')).rows[0].xp);
  };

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
    await db.query('insert into auth.users(id, is_anonymous) values ($1, false), ($2, false), ($3, true)', [REGISTERED, OTHER, ANONYMOUS]);

    // A complete World/hard run finalized with the previous production function, before the migration.
    const legacyRun = await play(REGISTERED, 'world', 'hard', 20);
    await finalize(legacyRun, REGISTERED, 'world', 'hard', 20);

    // The migration refuses to run without the XP ledger migration.
    await db.exec('reset role');
    await assert.rejects(db.exec(await sql('../migrations/20261213120000_account_run_xp.sql')), /requires migration 20261212161000_verified_run_xp/);
    await db.exec(await sql('../migrations/20261212161000_verified_run_xp.sql'));
    await db.exec(await sql('../migrations/20261213120000_account_run_xp.sql'));

    // Already submitted legacy runs never receive XP, also not on a repeated submit.
    await finalize(legacyRun, REGISTERED, 'world', 'hard', 20);
    assert.equal(await runXp(legacyRun, REGISTERED), null);

    // Incomplete fixed run: rejected, no XP.
    const incomplete = await play(REGISTERED, 'world', 'hard', 1);
    await assert.rejects(finalize(incomplete, REGISTERED, 'world', 'hard', 1), /incomplete fixed run/);

    // Manipulated totals or a claimed difficulty that differs from the session: rejected, no XP.
    const valid = await play(REGISTERED, 'world', 'hard', 20);
    await assert.rejects(finalize(valid, REGISTERED, 'world', 'hard', 20, 999_999), /do not match verified answers/);
    const medium = await play(REGISTERED, 'world', 'medium', 20);
    await assert.rejects(finalize(medium, REGISTERED, 'world', 'hard', 20), /do not match verified answers/);
    assert.deepEqual(await ledger(), []);

    // Regular account, complete World/hard run: XP from server state only (20 correct, best combo 20).
    const expected = Math.round((20 * 10 + 20 * 3) * 1.7);
    await finalize(valid, REGISTERED, 'world', 'hard', 20);
    assert.equal(await runXp(valid, REGISTERED), expected);
    // Repeated finalization and a direct repeated award do not add XP.
    await finalize(valid, REGISTERED, 'world', 'hard', 20);
    await asService();
    assert.equal((await db.query<{ xp: number }>('select public.award_verified_run_xp($1) as xp', [valid])).rows[0].xp, expected);
    assert.deepEqual((await ledger()).map(({ run_id, xp }) => ({ run_id, xp })), [{ run_id: valid, xp: expected }]);
    assert.equal(await myTotal(REGISTERED), expected);
    assert.equal(await runXp(valid, OTHER), null);

    // Other pilot-external modes stay verified runs but earn no XP.
    await finalize(medium, REGISTERED, 'world', 'medium', 20);
    assert.equal(await runXp(medium, REGISTERED), null);
    const endless = await play(REGISTERED, 'endless', 'hard', 3);
    await finalize(endless, REGISTERED, 'endless', 'hard', 3);
    assert.equal(await runXp(endless, REGISTERED), null);
    for (const difficulty of ['easy', 'expert']) {
      const run = await play(REGISTERED, 'world', difficulty, 20);
      await finalize(run, REGISTERED, 'world', difficulty, 20);
      assert.equal(await runXp(run, REGISTERED), null, `world/${difficulty} earns no XP`);
    }
    for (const mode of ['time', 'survival', 'hardcore', 'choice']) {
      const run = await play(REGISTERED, mode, 'hard', 20);
      await finalize(run, REGISTERED, mode, 'hard', 20);
      assert.equal(await runXp(run, REGISTERED), null, `${mode}/hard earns no XP`);
    }
    // Other modes still accept partially played rounds where the mode allows it.
    const shortTime = await play(REGISTERED, 'time', 'hard', 4);
    await finalize(shortTime, REGISTERED, 'time', 'hard', 4);
    assert.equal((await ledger()).length, 1);

    // Anonymous accounts complete runs without XP and cannot read an account total.
    const anonymous = await play(ANONYMOUS, 'world', 'hard', 20);
    await finalize(anonymous, ANONYMOUS, 'world', 'hard', 20);
    assert.equal(await runXp(anonymous, ANONYMOUS), null);
    await asService();
    await assert.rejects(db.query('select public.award_verified_run_xp($1)', [anonymous]), /verified run unavailable/);
    await asUser(ANONYMOUS);
    await assert.rejects(db.query('select public.get_my_verified_run_xp()'), /reguläres Konto/);

    // The account total is the sum of awarded runs.
    const second = await play(REGISTERED, 'world', 'hard', 20);
    await finalize(second, REGISTERED, 'world', 'hard', 20);
    assert.equal(await myTotal(REGISTERED), expected * 2);
    assert.equal(await myTotal(OTHER), 0);
    assert.equal((await ledger()).length, 2);

    // Clients cannot award, look up, write or finalize XP themselves.
    await asUser(REGISTERED);
    await assert.rejects(db.query('select public.award_verified_run_xp($1)', [second]), /permission denied/);
    await assert.rejects(db.query('select public.get_verified_run_xp($1, $2)', [second, REGISTERED]), /permission denied/);
    await assert.rejects(db.query('select * from public.verified_run_xp'), /permission denied/);
    await assert.rejects(db.query('insert into public.verified_run_xp(run_id, user_id, xp) values ($1, $2, 5000)', [incomplete, REGISTERED]), /permission denied/);
    await assert.rejects(db.query(FINALIZE, [incomplete, REGISTERED, 'world', 'hard', 100, 1, 1, 1]), /permission denied/);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select public.get_my_verified_run_xp()'), /permission denied/);
    await assert.rejects(db.query('select public.get_verified_run_xp($1, $2)', [second, REGISTERED]), /permission denied/);
    await assert.rejects(db.query('select public.award_verified_run_xp($1)', [second]), /permission denied/);
    assert.equal((await ledger()).length, 2);

    // Re-applying the account migration is harmless: same functions, ledger untouched, no new XP.
    await db.exec('reset role');
    await db.exec(await sql('../migrations/20261213120000_account_run_xp.sql'));
    await finalize(second, REGISTERED, 'world', 'hard', 20);
    assert.equal((await ledger()).length, 2);
    assert.equal(await myTotal(REGISTERED), expected * 2);
  } finally {
    await db.close();
  }
});
