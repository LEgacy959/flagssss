import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

// Release checks: the migration in its real place after the reconstructed baseline and all other migrations.
// PGlite is a single connection, so the locks against concurrent account deletion are not provable here.

const ANNA = '123e4567-e89b-42d3-a456-426614174000';
const BEN = '223e4567-e89b-42d3-a456-426614174000';
const CARL = '323e4567-e89b-42d3-a456-426614174000';
const GEO = '20261228120000_geo_challenge.sql';
const read = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');

async function databaseBeforeGeo() {
  const db = await PGlite.create();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema storage;
    grant usage on schema auth, storage to anon, authenticated, service_role;
    create table auth.users (id uuid primary key, is_anonymous boolean not null default false);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.role() returns text language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
    create table storage.buckets (id text primary key, name text not null, public boolean not null, file_size_limit integer, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null);
    alter table storage.objects enable row level security;
    create publication supabase_realtime;
  `);
  // The XP proposal in baseline/ was superseded by the migrations and is not part of the production history.
  const baseline = (await readdir(new URL('../baseline/', import.meta.url))).filter((f) => f.endsWith('.sql') && !f.includes('proposal')).sort();
  const migrations = (await readdir(new URL('../migrations/', import.meta.url))).filter((f) => f.endsWith('.sql')).sort();
  assert.ok(migrations.includes(GEO));
  for (const file of baseline) await db.exec(await read(`../baseline/${file}`));
  for (const file of migrations.filter((f) => f < GEO)) await db.exec(await read(`../migrations/${file}`));
  return db;
}

/** Definition of everything in public: relations, columns, constraints, indexes, policies, triggers, functions, grants. */
async function catalog(db: PGlite, includeGeo = false) {
  const { rows } = await db.query<{ item: string }>(`
    select item from (
      select 'rel ' || c.relname || ' ' || c.relkind::text || ' ' || c.relrowsecurity || ' ' || coalesce(c.relacl::text, '-') as item, c.relname as name
        from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'S', 'i')
      union all select 'col ' || c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull || ' ' || coalesce(a.attacl::text, '-'), c.relname
        from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') and a.attnum > 0 and not a.attisdropped
      union all select 'con ' || c.relname || ' ' || k.conname || ' ' || pg_get_constraintdef(k.oid), c.relname
        from pg_constraint k join pg_class c on c.oid = k.conrelid where k.connamespace = 'public'::regnamespace
      union all select 'pol ' || tablename || ' ' || policyname || ' ' || roles::text || ' ' || coalesce(qual, '-') || ' ' || coalesce(with_check, '-'), tablename
        from pg_policies where schemaname = 'public'
      union all select 'trg ' || t.tgname || ' ' || pg_get_triggerdef(t.oid) || ' ' || t.tgenabled::text, t.tgname from pg_trigger t where not t.tgisinternal
      union all select 'fun ' || p.oid::regprocedure::text || ' ' || md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proacl::text, '-'), p.proname
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
    ) x where $1 or name not like 'geo\\_%' order by item`, [includeGeo]);
  return rows.map((r) => r.item);
}

it('applies after baseline and all migrations, changes no existing object, and rolls back completely', async () => {
  const db = await databaseBeforeGeo();
  try {
    const before = await catalog(db, true);
    assert.ok(before.length > 100 && !before.some((item) => / geo_/.test(item)));
    await assert.rejects(db.exec(await read(`../rollback/${GEO.replace('.sql', '.rollback.sql')}`)), /not applied/);
    await db.exec('rollback');

    await db.exec(await read(`../migrations/${GEO}`));
    assert.deepEqual(await catalog(db), before, 'existing objects are untouched');
    await assert.rejects(db.exec(await read(`../migrations/${GEO}`)), /already installed/);

    // Rollback with data present, twice, then a clean second installation.
    await db.query('insert into auth.users(id) values ($1)', [ANNA]);
    await db.query('select public.geo_bootstrap_owner($1)', [ANNA]);
    const rollback = await read(`../rollback/${GEO.replace('.sql', '.rollback.sql')}`);
    await db.exec(rollback);
    assert.deepEqual(await catalog(db, true), before, 'the rollback leaves exactly the previous schema');
    await assert.rejects(db.exec(rollback), /not applied/);
    await db.exec('rollback');
    await db.query('delete from auth.users where id = $1', [ANNA]);
    await db.exec(await read(`../migrations/${GEO}`));
    assert.deepEqual(await catalog(db), before);
  } finally {
    await db.close();
  }
});

it('deletes accounts together with other game modes, and only blocks deletion if the trigger itself fails', async () => {
  const db = await databaseBeforeGeo();
  try {
    await db.exec(await read(`../migrations/${GEO}`));
    for (const id of [ANNA, BEN, CARL]) await db.query('insert into auth.users(id) values ($1)', [id]);
    await db.query(`insert into public.friend_relations (user_low, user_high, requested_by, status) values ($1, $2, $1, 'accepted'), ($2, $3, $2, 'accepted')`, [ANNA, BEN, CARL]);
    await db.query(`insert into public.geo_members (user_id, role) values ($1, 'member'), ($2, 'member')`, [ANNA, BEN]);
    await db.query(`insert into public.geo_games (host, guest, provider, mode, round_count, continents, status, forfeited_by, finished_at)
      values ($1, $2, 'mock', 'move', 3, array['EU'], 'finished', $1, now())`, [ANNA, BEN]);

    const profiles = async () => (await db.query<{ id: string }>('select id from public.profiles order by id')).rows.map((r) => r.id);
    const count = async (sql: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`)).rows[0].n;
    assert.deepEqual(await profiles(), [ANNA, BEN, CARL]);

    await db.query('delete from auth.users where id = $1', [ANNA]);
    assert.deepEqual(await profiles(), [BEN, CARL]);
    assert.equal(await count('public.friend_relations'), 1, 'only relations of the deleted account are gone');
    assert.equal(await count(`public.geo_games where '${BEN}' in (host, guest)`), 1);
    assert.equal(await count(`public.geo_games where '${ANNA}' in (host, guest, forfeited_by)`), 0);
    await assert.rejects(db.query(`select public.geo_consume_limit($1, 'state', 240, interval '1 minute')`, [ANNA]), /reguläres Konto/);

    // A failing trigger rolls the whole deletion back, even for accounts without Geo Challenge. Disabling it helps.
    await db.exec('alter table public.geo_rounds rename to geo_rounds_broken; alter table public.geo_games rename to geo_games_broken');
    await assert.rejects(db.query('delete from auth.users where id = $1', [CARL]), /geo_games/);
    assert.deepEqual(await profiles(), [BEN, CARL], 'nothing is half deleted');
    assert.equal(await count('public.friend_relations'), 1);
    await db.exec('alter table public.profiles disable trigger geo_forget_profile');
    await db.query('delete from auth.users where id = $1', [CARL]);
    assert.deepEqual(await profiles(), [BEN]);
  } finally {
    await db.close();
  }
});
