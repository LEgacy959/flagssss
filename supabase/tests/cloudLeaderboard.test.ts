import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const A = '123e4567-e89b-42d3-a456-426614174000';
const B = '223e4567-e89b-42d3-a456-426614174000';
const C = '323e4567-e89b-42d3-a456-426614174000';
const D = '523e4567-e89b-42d3-a456-426614174000';
const GUEST = '423e4567-e89b-42d3-a456-426614174000';

const sql = (file: string) => readFile(new URL(file, import.meta.url), 'utf8');

it('ranks only verified server data for regular accounts, without search, guests or blocked players', async () => {
  const db = await PGlite.create();
  type Row = { rank: number; user_id: string; username: string; best_score: number; total_points: number; games_played: number; accuracy: string; is_me: boolean };
  const as = async (id: string) => {
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  };
  const page = async (scope: string, key: string, limit = 50, offset = 0) =>
    (await db.query<Row>('select * from public.get_cloud_leaderboard($1, $2, $3, $4)', [scope, key, limit, offset])).rows;
  const mine = async (scope: string, key: string) =>
    (await db.query<{ rank: number; total_points: number }>('select * from public.get_my_cloud_leaderboard_rank($1, $2)', [scope, key])).rows;
  const names = (rows: Row[]) => rows.map((row) => row.username);

  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table auth.users (id uuid primary key, is_anonymous boolean not null default false);
      create table public.profiles (
        id uuid primary key references auth.users(id) on delete cascade,
        username text not null, avatar_key text not null default 'indigo', avatar_path text
      );
      -- Shapes as in production (baseline 20261210210000 / 20261210220000).
      create table public.game_runs (
        id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id),
        mode text not null, continent text, difficulty text not null default 'hard', score bigint not null,
        correct integer not null, total_questions integer not null, verified boolean not null default true,
        submitted_at timestamptz not null default now()
      );
      create table public.leaderboard_entries (
        scope text not null, scope_key text not null default '', user_id uuid not null references public.profiles(id),
        best_score bigint not null default 0, total_points bigint not null default 0, games_played bigint not null default 0,
        total_correct bigint not null default 0, total_answers bigint not null default 0,
        updated_at timestamptz not null default now(), primary key (scope, scope_key, user_id)
      );
      alter table public.game_runs enable row level security;
      alter table public.leaderboard_entries enable row level security;
      revoke all on public.game_runs, public.leaderboard_entries from public, anon, authenticated;
    `);
    await db.exec(await sql('../migrations/20261212120000_friends.sql'));

    // The migration refuses to run without the friendship tables it relies on.
    const fresh = await PGlite.create();
    try {
      await assert.rejects(fresh.exec(await sql('../migrations/20261213140000_cloud_leaderboard.sql')), /requires leaderboard_entries/);
    } finally {
      await fresh.close();
    }
    await db.exec(await sql('../migrations/20261213140000_cloud_leaderboard.sql'));
    // Re-applying is harmless.
    await db.exec(await sql('../migrations/20261213140000_cloud_leaderboard.sql'));

    await db.query('insert into auth.users(id, is_anonymous) values ($1,false),($2,false),($3,false),($4,false),($5,true)', [A, B, C, D, GUEST]);
    await db.query("insert into public.profiles(id, username) values ($1,'alice'),($2,'bob'),($3,'clara'),($4,'dora'),($5,'guest')", [A, B, C, D, GUEST]);
    // Server-side aggregates (as written by the trigger on verified game_runs).
    await db.query(`insert into public.leaderboard_entries(scope, scope_key, user_id, best_score, total_points, games_played, total_correct, total_answers) values
      ('overall', '', $1, 900, 1500, 3, 30, 40),
      ('overall', '', $2, 1200, 1200, 1, 20, 20),
      ('overall', '', $3, 500, 2500, 6, 10, 60),
      ('overall', '', $4, 100, 100, 1, 1, 10),
      ('overall', '', $5, 9999, 99999, 9, 9, 9),
      ('mode', 'world', $1, 900, 900, 1, 10, 20),
      ('mode', 'world', $2, 1200, 1200, 1, 20, 20),
      ('continent', 'EU', $3, 500, 500, 1, 5, 10)`, [A, B, C, D, GUEST]);
    // Weekly comes from verified runs of the current UTC week only.
    await db.query(`insert into public.game_runs(user_id, mode, score, correct, total_questions, verified, submitted_at) values
      ($1, 'world', 300, 10, 20, true, now()),
      ($1, 'time', 200, 5, 10, true, now()),
      ($2, 'world', 800, 20, 20, true, date_trunc('week', now() at time zone 'utc') at time zone 'utc' - interval '1 day'),
      ($3, 'world', 700, 15, 20, false, now()),
      ($4, 'world', 5000, 20, 20, true, now())`, [A, B, C, GUEST]);

    const day = (await db.query<{ d: string }>("select (now() at time zone 'utc')::date::text as d")).rows[0].d;
    const week = (await db.query<{ w: string }>("select date_trunc('week', now() at time zone 'utc')::date::text as w")).rows[0].w;

    // Signed-out (anon role) and guest accounts cannot read rankings.
    await db.exec('set role anon');
    await assert.rejects(db.query("select * from public.get_cloud_leaderboard('overall', '', 10, 0)"), /permission denied/i);
    await assert.rejects(db.query("select * from public.get_my_cloud_leaderboard_rank('overall', '')"), /permission denied/i);
    await as('');
    await assert.rejects(page('overall', ''), /reguläres Konto/);
    await as(GUEST);
    await assert.rejects(page('overall', ''), /reguläres Konto/);
    await assert.rejects(mine('overall', ''), /reguläres Konto/);

    // Overall: ordered by total points; guests never listed; is_me marks the caller.
    await as(A);
    const overall = await page('overall', '');
    assert.deepEqual(names(overall), ['clara', 'alice', 'bob', 'dora']);
    assert.deepEqual(overall.map((row) => Number(row.rank)), [1, 2, 3, 4]);
    assert.deepEqual(overall.filter((row) => row.is_me).map((row) => row.username), ['alice']);
    assert.equal(Number(overall[1].accuracy), 0.75);
    assert.deepEqual((await mine('overall', '')).map((row) => [Number(row.rank), Number(row.total_points)]), [[2, 1500]]);

    // Pagination.
    assert.deepEqual(names(await page('overall', '', 2, 0)), ['clara', 'alice']);
    assert.deepEqual(names(await page('overall', '', 2, 2)), ['bob', 'dora']);
    assert.deepEqual(await page('overall', '', 2, 4), []);
    for (const [limit, offset] of [[0, 0], [51, 0], [10, -1], [10, 10001]]) {
      await assert.rejects(page('overall', '', limit, offset), /invalid leaderboard pagination/);
    }

    // Categories: mode and continent rank by best score; daily only for today; weekly from verified runs this week.
    assert.deepEqual(names(await page('mode', 'world')), ['bob', 'alice']);
    assert.deepEqual(names(await page('continent', 'EU')), ['clara']);
    assert.deepEqual(await page('daily', day), []);
    const weekly = await page('weekly', week);
    assert.deepEqual(weekly.map((row) => [row.username, Number(row.total_points), Number(row.games_played)]), [['alice', 500, 2]]);
    assert.deepEqual(await mine('weekly', week).then((rows) => rows.length), 1);
    for (const [scope, key] of [['overall', 'x'], ['mode', 'chess'], ['continent', 'XX'], ['daily', '2000-01-01'], ['weekly', '2000-01-03'], ['friends', ''], ['overall', null]]) {
      await assert.rejects(page(scope as string, key as string), /invalid leaderboard partition/);
    }

    // No row of my own without verified runs in that partition.
    await as(D);
    assert.deepEqual(await mine('mode', 'world'), []);

    // Blocks hide players in both directions; ranks are computed after hiding.
    await db.exec('reset role');
    await db.query('insert into public.friend_blocks(blocker, blocked) values ($1, $2)', [A, C]);
    await as(A);
    assert.deepEqual(names(await page('overall', '')), ['alice', 'bob', 'dora']);
    assert.deepEqual((await mine('overall', '')).map((row) => Number(row.rank)), [1]);
    await as(C);
    assert.deepEqual(names(await page('overall', '')), ['clara', 'bob', 'dora']);
    await as(B);
    assert.deepEqual(names(await page('overall', '')), ['clara', 'alice', 'bob', 'dora']);

    // Clients cannot use the internal ranking, the old search RPC (absent here) or the tables directly.
    await as(A);
    await assert.rejects(db.query("select * from public.cloud_leaderboard_ranked($1, 'overall', '')", [B]), /permission denied/i);
    await assert.rejects(db.query('select * from public.leaderboard_entries'), /permission denied/i);
    await assert.rejects(db.query("insert into public.leaderboard_entries(scope, scope_key, user_id, best_score, total_points) values ('overall', '', $1, 1, 999999)", [A]), /permission denied/i);
    await assert.rejects(db.query("update public.leaderboard_entries set total_points = 999999"), /permission denied/i);
    await assert.rejects(db.query("insert into public.game_runs(user_id, mode, score, correct, total_questions) values ($1, 'world', 999999, 20, 20)", [A]), /permission denied/i);
    const signature = await db.query<{ args: string }>("select pg_get_function_identity_arguments('public.get_cloud_leaderboard'::regproc) as args");
    assert.doesNotMatch(signature.rows[0].args, /search/, 'no username search parameter');
  } finally {
    await db.close();
  }
});
