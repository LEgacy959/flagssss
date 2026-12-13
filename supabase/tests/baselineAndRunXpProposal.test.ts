import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const USER_REG = '123e4567-e89b-42d3-a456-426614174000';
const USER_ANON = '223e4567-e89b-42d3-a456-426614174000';

it('applies reconstructed baseline + all migrations and enforces complete fixed-mode XP awards in finalize_game_run', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create schema storage;
      grant usage on schema auth to anon, authenticated, service_role;
      grant usage on schema storage to anon, authenticated, service_role;
      create table auth.users (id uuid primary key, is_anonymous boolean not null default false);
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.role() returns text language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
      create table storage.buckets (
        id text primary key, name text not null, public boolean not null,
        file_size_limit integer, allowed_mime_types text[]
      );
      create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null);
      alter table storage.objects enable row level security;
      create publication supabase_realtime;
    `);

    const baselineFiles = [
      '../baseline/20261210210000_online_core.sql',
      '../baseline/20261210220000_leaderboards.sql',
      '../baseline/20261210230000_action_rate_limits.sql',
      '../baseline/20261211000000_service_role_least_privilege.sql',
      '../baseline/20261211010000_run_answer_context.sql',
    ];
    const migrationFiles = [
      '../baseline/20261211233000_avatar_backend.sql',
      '../baseline/20261211234500_avatar_cleanup.sql',
      '../migrations/20261212120000_friends.sql',
      '../migrations/20261212130000_friends_profile_access.sql',
      '../migrations/20261212140000_friend_duels.sql',
      '../migrations/20261212150000_duel_notifications.sql',
      '../migrations/20261212161000_verified_run_xp.sql',
      '../baseline/20261212170000_finalize_run_xp_proposal.sql',
    ];

    for (const file of [...baselineFiles, ...migrationFiles]) {
      const sql = await readFile(new URL(file, import.meta.url), 'utf8');
      await db.exec(sql);
    }

    await db.query('insert into auth.users(id, is_anonymous) values ($1, false), ($2, true)', [USER_REG, USER_ANON]);

    const questionSet20 = Array.from({ length: 20 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      answerIso: 'de',
      continent: 'EU',
    }));

    await db.exec("set role service_role; select set_config('request.jwt.claim.role', 'service_role', false)");
    const created = await db.query<{ id: string }>(
      `select id from public.create_game_run($1, $2, $3::jsonb, $4::jsonb, now() + interval '1 hour')`,
      [USER_REG, '323e4567-e89b-42d3-a456-426614174000', JSON.stringify({ mode: 'world', difficulty: 'hard', includeTerritories: false }), JSON.stringify(questionSet20)],
    );
    const runId = created.rows[0].id;

    // Answer only 1 question out of 20
    await db.query(
      `select public.issue_game_question($1, $2, 0)`,
      [runId, USER_REG],
    );
    await db.query(
      `select public.record_game_answer($1, $2, 0, '{"guessType":"text","guess":"Deutschland"}'::jsonb, '{"index":0,"correct":true}'::jsonb, true, 150, 1, 1, 1000)`,
      [runId, USER_REG],
    );

    // Incomplete fixed-mode run must be rejected
    await assert.rejects(
      db.query(
        `select * from public.finalize_game_run($1, $2, 'world', null, 'hard', 150, 1, 1, 1, 5000, 1000, array['de'], null)`,
        [runId, USER_REG],
      ),
      /incomplete fixed run/i,
    );

    // Complete remaining 19 questions
    for (let i = 1; i < 20; i += 1) {
      await db.query(`select public.issue_game_question($1, $2, $3)`, [runId, USER_REG, i]);
      await db.query(
        `select public.record_game_answer($1, $2, $3, '{"guessType":"text","guess":"Deutschland"}'::jsonb, $4::jsonb, true, 100, $5, $5, 1000)`,
        [runId, USER_REG, i, JSON.stringify({ index: i, correct: true }), i + 1],
      );
    }

    const totalScore = 150 + 19 * 100;
    await db.query(
      `select * from public.finalize_game_run($1, $2, 'world', null, 'hard', $3, 20, 20, 20, 25000, 1000, array['de'], null)`,
      [runId, USER_REG, totalScore],
    );
    // Idempotent retry must not fail or double-award XP
    await db.query(
      `select * from public.finalize_game_run($1, $2, 'world', null, 'hard', $3, 20, 20, 20, 25000, 1000, array['de'], null)`,
      [runId, USER_REG, totalScore],
    );

    await db.exec("reset role");
    const regXp = await db.query<{ run_id: string; xp: number }>('select run_id, xp from public.verified_run_xp where user_id = $1', [USER_REG]);
    assert.equal(regXp.rows.length, 1);
    assert.equal(regXp.rows[0].run_id, runId);
    assert.ok(regXp.rows[0].xp > 0);

    // Anonymous user completes a short endless run -> run finishes, zero XP persisted
    await db.exec("set role service_role; select set_config('request.jwt.claim.role', 'service_role', false)");
    const anonRun = await db.query<{ id: string }>(
      `select id from public.create_game_run($1, $2, '{"mode":"endless","difficulty":"easy","includeTerritories":false}'::jsonb, $3::jsonb, now() + interval '1 hour')`,
      [USER_ANON, '423e4567-e89b-42d3-a456-426614174000', JSON.stringify(questionSet20)],
    );
    const anonRunId = anonRun.rows[0].id;
    await db.query(`select public.issue_game_question($1, $2, 0)`, [anonRunId, USER_ANON]);
    await db.query(
      `select public.record_game_answer($1, $2, 0, '{"guessType":"skip","guess":null}'::jsonb, '{"index":0,"correct":false}'::jsonb, false, 0, 0, 0, 1000)`,
      [anonRunId, USER_ANON],
    );
    await db.query(
      `select * from public.finalize_game_run($1, $2, 'endless', null, 'easy', 0, 0, 1, 0, 1500, 1000, array['de'], null)`,
      [anonRunId, USER_ANON],
    );

    await db.exec("reset role");
    const anonXp = await db.query('select * from public.verified_run_xp where user_id = $1', [USER_ANON]);
    assert.equal(anonXp.rows.length, 0);
  } finally {
    await db.close();
  }
});
