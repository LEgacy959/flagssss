import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { xpForRun } from '../../src/lib/progress';

const A = '123e4567-e89b-42d3-a456-426614174000';
const B = '223e4567-e89b-42d3-a456-426614174000';
const GUEST = '323e4567-e89b-42d3-a456-426614174000';
const RUN_A = '423e4567-e89b-42d3-a456-426614174000';
const RUN_DAILY = '523e4567-e89b-42d3-a456-426614174000';
const RUN_GUEST = '623e4567-e89b-42d3-a456-426614174000';
const RUN_UNVERIFIED = '723e4567-e89b-42d3-a456-426614174000';
const RUN_INVALID = '823e4567-e89b-42d3-a456-426614174000';

it('awards verified account runs once without trusting client XP or changing legacy progress', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      grant usage on schema auth to anon, authenticated, service_role;
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.role() returns text language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
      create table auth.users (id uuid primary key, is_anonymous boolean not null);
      create table public.game_runs (
        id uuid primary key, user_id uuid not null references auth.users(id), verified boolean not null,
        mode text not null, difficulty text not null, correct integer not null,
        total_questions integer not null, best_combo integer not null
      );
      create table public.account_progress (user_id uuid primary key, progress jsonb not null);
    `);
    await db.exec(await readFile(new URL('../migrations/20261212161000_verified_run_xp.sql', import.meta.url), 'utf8'));
    await db.query('insert into auth.users values ($1,false),($2,false),($3,true)', [A, B, GUEST]);
    await db.query(`insert into public.game_runs values
      ($1,$6,true,'world','hard',10,20,5),
      ($2,$6,true,'daily','expert',2,10,1),
      ($3,$7,true,'world','easy',1,20,1),
      ($4,$6,false,'world','easy',1,20,1),
      ($5,$6,true,'world','easy',1,20,2)`,
    [RUN_A, RUN_DAILY, RUN_GUEST, RUN_UNVERIFIED, RUN_INVALID, A, GUEST]);
    await db.query("insert into public.account_progress values ($1, '{\"profile\":{\"xp\":4321,\"level\":7}}')", [A]);
    await db.exec("set role authenticated; select set_config('request.jwt.claim.role','authenticated',false)");
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [A]);
    await assert.rejects(db.query('select public.award_verified_run_xp($1)', [RUN_A]), /permission denied/i);
    await assert.rejects(db.query('select * from public.verified_run_xp'), /permission denied/i);
    await assert.rejects(db.query('insert into public.verified_run_xp values ($1,$2,999,now())', [RUN_A, A]), /permission denied/i);
    assert.equal((await db.query<{ xp: number }>('select public.get_my_verified_run_xp() as xp')).rows[0].xp, 0);

    await db.exec("reset role; set role service_role; select set_config('request.jwt.claim.role','authenticated',false)");
    await assert.rejects(db.query('select public.award_verified_run_xp($1)', [RUN_A]), /service role required/i);
    await db.exec("select set_config('request.jwt.claim.role','service_role',false)");
    const award = async (id: string) => (await db.query<{ xp: number }>('select public.award_verified_run_xp($1) as xp', [id])).rows[0].xp;
    const expected = xpForRun({ correct: 10, bestCombo: 5, difficulty: 'hard' });
    assert.equal(await award(RUN_A), expected);
    assert.equal(await award(RUN_A), expected);
    assert.equal(await award(RUN_DAILY), xpForRun({ correct: 2, bestCombo: 1, difficulty: 'expert', daily: '2026-12-12' }));
    await assert.rejects(award(RUN_GUEST), /verified run unavailable/i);
    await assert.rejects(award(RUN_UNVERIFIED), /verified run unavailable/i);
    await assert.rejects(award(RUN_INVALID), /invalid verified run/i);
    await assert.rejects(award(B), /verified run unavailable/i);
    await assert.rejects(db.query('delete from public.verified_run_xp'), /permission denied/i);

    await db.exec("reset role; delete from public.game_runs where id = '" + RUN_A + "'; set role authenticated; select set_config('request.jwt.claim.role','authenticated',false)");
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [A]);
    assert.equal((await db.query<{ xp: number }>('select public.get_my_verified_run_xp() as xp')).rows[0].xp,
      expected + xpForRun({ correct: 2, bestCombo: 1, difficulty: 'expert', daily: '2026-12-12' }));
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [B]);
    assert.equal((await db.query<{ xp: number }>('select public.get_my_verified_run_xp() as xp')).rows[0].xp, 0);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [GUEST]);
    await assert.rejects(db.query('select public.get_my_verified_run_xp()'), /reguläres Konto/i);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select public.get_my_verified_run_xp()'), /permission denied/i);
    await db.exec('reset role');
    const original = await db.query<{ progress: { profile: { xp: number; level: number } } }>('select progress from public.account_progress');
    assert.deepEqual(original.rows[0].progress.profile, { xp: 4321, level: 7 });
    assert.equal((await db.query('select * from public.verified_run_xp')).rows.length, 2);
  } finally {
    await db.close();
  }
});
