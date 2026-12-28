import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

/** Fixed account IDs for the Geo Challenge SQL tests. */
export const USERS = {
  owner: '123e4567-e89b-42d3-a456-426614174000',
  bob: '223e4567-e89b-42d3-a456-426614174000',
  clara: '323e4567-e89b-42d3-a456-426614174000',
  dora: '423e4567-e89b-42d3-a456-426614174000',
  outsider: '523e4567-e89b-42d3-a456-426614174000',
  anonymous: '623e4567-e89b-42d3-a456-426614174000',
} as const;

/**
 * PGlite with stub auth (auth.uid() from a session setting), the profiles table the migration needs, and the
 * Geo Challenge migrations (duel and solo). PGlite runs a single connection: it proves grants, RLS, validation and the state
 * machine, not real concurrency, the Supabase gateway or JWT handling.
 */
export async function createGeoDb() {
  const db = await PGlite.create();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table auth.users (id uuid primary key, is_anonymous boolean not null default false);
    create table public.profiles (id uuid primary key references auth.users(id) on delete cascade, username text not null);
    -- Supabase grants everything new in public to the API roles by default; the migration must revoke it.
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  await db.exec(await readFile(new URL('../migrations/20261228120000_geo_challenge.sql', import.meta.url), 'utf8'));
  // The duel suites run with the solo mode installed, which proves that it leaves duels alone.
  await db.exec(await readFile(new URL('../migrations/20261228150000_geo_solo.sql', import.meta.url), 'utf8'));
  const names: Record<string, string> = { owner: 'olga', bob: 'bob', clara: 'clara', dora: 'dora', outsider: 'otto', anonymous: 'guest' };
  for (const [key, id] of Object.entries(USERS)) {
    await db.query('insert into auth.users (id, is_anonymous) values ($1, $2)', [id, key === 'anonymous']);
    await db.query('insert into public.profiles (id, username) values ($1, $2)', [id, names[key]]);
  }
  await db.exec('set role authenticated');

  const as = async (id: string) => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  };
  /** Runs SQL as the database owner (test setup, time travel), then returns to the authenticated role. */
  const admin = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
    await db.exec('reset role');
    try {
      return (await db.query<T>(sql, params)).rows;
    } finally {
      await db.exec('set role authenticated');
    }
  };
  const scalar = async <T>(sql: string, params: unknown[] = []): Promise<T> =>
    (await db.query<{ v: T }>(sql, params)).rows[0].v;
  return { db, as, admin, scalar };
}
