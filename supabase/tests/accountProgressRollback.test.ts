import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const USER = '123e4567-e89b-42d3-a456-426614174000';
const FINALIZE = `select * from public.finalize_game_run($1, $2, $3, null, $4, $5, $6, $7, $8, 30000, 1000, array['de'], null)`;
const sql = (file: string) => readFile(new URL(file, import.meta.url), 'utf8');
const BEFORE = [
  '../baseline/20261210210000_online_core.sql',
  '../baseline/20261210220000_leaderboards.sql',
  '../baseline/20261210230000_action_rate_limits.sql',
  '../baseline/20261211000000_service_role_least_privilege.sql',
  '../baseline/20261211010000_run_answer_context.sql',
  '../migrations/20261212161000_verified_run_xp.sql',
  '../migrations/20261213120000_account_run_xp.sql',
];
const MIGRATION = '../migrations/20261213150000_account_progress_server.sql';
const ROLLBACK = '../rollback/20261213150000_account_progress_server.rollback.sql';

async function database(files: string[]) {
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
  for (const file of files) await db.exec(await sql(file));
  await db.query('insert into auth.users(id, is_anonymous) values ($1, false)', [USER]);
  return db;
}

/** Every public function with its source (line endings ignored: CRLF/LF checkouts), settings and privileges. */
async function functions(db: PGlite) {
  await db.exec('reset role');
  const result = await db.query<{ signature: string; src: string; config: string | null; acl: string | null; definer: boolean }>(`
    select p.oid::regprocedure::text as signature, md5(replace(p.prosrc, chr(13), '')) as src, p.proconfig::text as config,
           p.proacl::text as acl, p.prosecdef as definer
    from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`);
  return result.rows;
}

let clientRun = 0;
async function playAndFinalize(db: PGlite, mode: string, difficulty: string, answered: number) {
  await db.exec("reset role; set role service_role; select set_config('request.jwt.claim.role', 'service_role', false)");
  clientRun += 1;
  const questions = JSON.stringify(Array.from({ length: answered }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, answerIso: 'de', continent: 'EU',
  })));
  const { rows } = await db.query<{ id: string }>(
    "select id from public.create_game_run($1, $2, $3::jsonb, $4::jsonb, now() + interval '1 hour')",
    [USER, `523e4567-e89b-42d3-a456-${String(clientRun).padStart(12, '0')}`, JSON.stringify({ mode, difficulty, includeTerritories: false }), questions],
  );
  const runId = rows[0].id;
  for (let i = 0; i < answered; i += 1) {
    if (i > 0) await db.query('select public.issue_game_question($1, $2, $3)', [runId, USER, i]);
    await db.query(`select public.record_game_answer($1, $2, $3, $4::jsonb, '{"correct":true}'::jsonb, true, 100, $5, $5, 1000)`,
      [runId, USER, i, JSON.stringify({ guessType: 'text', guess: `g${i}` }), i + 1]);
  }
  await db.query(FINALIZE, [runId, USER, mode, difficulty, answered * 100, answered, answered, answered]);
  const xp = await db.query<{ xp: number | null }>('select public.get_verified_run_xp($1, $2) as xp', [runId, USER]);
  return xp.rows[0].xp;
}

it('rolls the account progress migration back to the previous functions without deleting data', async () => {
  const before = await database(BEFORE);
  const after = await database([...BEFORE, MIGRATION]);
  try {
    const expected = await functions(before);

    // Data written while the migration was live.
    assert.equal(await playAndFinalize(after, 'endless', 'medium', 3), Math.round((30 + 9) * 1.3));
    assert.equal(await playAndFinalize(after, 'world', 'hard', 20), 442);
    await after.exec('reset role');
    const counts = async () => (await after.query<Record<string, number>>(`select
      (select count(*)::int from public.verified_run_xp) as ledger,
      (select count(*)::int from public.account_stats) as stats,
      (select count(*)::int from public.account_country_stats) as countries,
      (select count(*)::int from public.account_mode_bests) as modes,
      (select count(*)::int from public.account_achievements) as achievements,
      (select count(*)::int from public.account_progress_config) as config,
      (select count(*)::int from public.game_runs) as runs`)).rows[0];
    const kept = await counts();
    assert.deepEqual([kept.ledger, kept.stats, kept.modes, kept.config, kept.runs], [2, 1, 2, 1, 2]);

    await after.exec(await sql(ROLLBACK));

    // Functions are exactly as before the migration: bodies, search_path, security definer, grants.
    assert.deepEqual(await functions(after), expected);
    // No data was deleted.
    assert.deepEqual(await counts(), kept);
    // The tables stay closed to clients.
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await after.exec(`reset role; set role ${role}`);
      await assert.rejects(after.query('select * from public.account_stats'), /permission denied/, role);
    }

    // Previous behaviour is back: pilot XP only for World · Schwer, no end-of-run check.
    assert.equal(await playAndFinalize(after, 'endless', 'medium', 3), null);
    assert.equal(await playAndFinalize(after, 'world', 'hard', 20), 442);

    // A second run of the rollback fails loudly instead of changing anything.
    await after.exec('reset role');
    await assert.rejects(after.exec(await sql(ROLLBACK)), /nothing to roll back/);
    await after.exec('rollback');
    assert.deepEqual(await functions(after), expected);
  } finally {
    await before.close();
    await after.close();
  }
});
