import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const userA = '123e4567-e89b-42d3-a456-426614174000';
const userB = '223e4567-e89b-42d3-a456-426614174000';
const pathA = `${userA}/523e4567-e89b-42d3-a456-426614174000.webp`;
const pathB = `${userB}/623e4567-e89b-42d3-a456-426614174000.webp`;
const pathC = `${userA}/723e4567-e89b-42d3-a456-426614174000.webp`;

it('enforces avatar cleanup ownership, storage policies and safe claim/commit transitions', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema storage;
      create function auth.role() returns text language sql stable
        as $$ select current_setting('request.jwt.claim.role', true) $$;
      create table auth.users (id uuid primary key);
      create table public.profiles (id uuid primary key references auth.users(id), username text);
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id integer primary key, bucket_id text not null);
      alter table storage.objects enable row level security;
      create policy existing_storage_access on storage.objects for all to authenticated using (true) with check (true);
      grant usage on schema storage to authenticated;
      grant select, insert, update, delete on storage.objects to authenticated;
    `);
    for (const migration of ['20261211233000_avatar_backend.sql', '20261211234500_avatar_cleanup.sql']) {
      await db.exec(await readFile(new URL(`../baseline/${migration}`, import.meta.url), 'utf8'));
    }
    await db.query('insert into auth.users(id) values ($1), ($2)', [userA, userB]);
    await db.query("insert into public.profiles(id, username) values ($1, 'a'), ($2, 'b')", [userA, userB]);
    await db.query('insert into storage.objects(id, bucket_id) values (3, $1)', ['flagora-profile-avatars']);
    await db.exec("set role authenticated; select set_config('request.jwt.claim.role', 'authenticated', false)");
    await assert.rejects(db.query('insert into storage.objects(id, bucket_id) values (1, $1)', ['flagora-profile-avatars']), /row-level security/i);
    await db.query('insert into storage.objects(id, bucket_id) values (2, $1)', ['another-bucket']);
    await db.query('delete from storage.objects where id = 3');
    await db.query("update storage.objects set bucket_id = 'another-bucket' where id = 3");
    await assert.rejects(db.query('select public.register_avatar_upload($1, $2)', [userA, pathA]), /permission denied/i);
    await assert.rejects(db.query('select public.claim_avatar_cleanup(1)'), /permission denied/i);

    await db.exec("reset role; select set_config('request.jwt.claim.role', 'service_role', false)");
    assert.equal((await db.query('select * from storage.objects where id = 3')).rows.length, 1);
    await db.exec('set role service_role');
    await assert.rejects(db.query('select public.register_avatar_upload($1, $2)', [userA, pathB]), /avatar_cleanup_owner_check/i);
    await db.query('select public.register_avatar_upload($1, $2)', [userA, pathA]);
    await db.query('select public.register_avatar_upload($1, $2)', [userB, pathB]);
    assert.equal((await db.query<{ ok: boolean }>('select public.commit_avatar_change($1, null, $2) as ok', [userA, pathA])).rows[0].ok, true);
    assert.equal((await db.query<{ ok: boolean }>('select public.commit_avatar_change($1, null, $2) as ok', [userB, pathB])).rows[0].ok, true);
    assert.equal((await db.query('select * from public.claim_avatar_cleanup(10)')).rows.length, 0);

    assert.equal((await db.query<{ ok: boolean }>('select public.commit_avatar_change($1, $2, null) as ok', [userA, pathA])).rows[0].ok, true);
    const first = (await db.query<{ path: string; user_id: string; claim_token: string }>('select * from public.claim_avatar_cleanup(10)')).rows;
    await db.exec('reset role');
    assert.equal(first.length, 1);
    assert.equal(first[0].path, pathA);
    assert.equal(first[0].user_id, userA);
    await assert.rejects(db.query('update public.profiles set avatar_path = $1 where id = $2', [pathA, userA]), /avatar_path_pending_cleanup/);
    assert.equal((await db.query<{ ok: boolean }>('select public.commit_avatar_change($1, null, $2) as ok', [userA, pathA])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>('select public.finish_avatar_cleanup($1, $2, false) as ok', [pathA, first[0].claim_token])).rows[0].ok, true);
    await db.query("update public.avatar_cleanup_queue set available_at = now() where path = $1", [pathA]);
    const retry = (await db.query<{ path: string; claim_token: string }>('select * from public.claim_avatar_cleanup(10)')).rows;
    assert.equal(retry[0].path, pathA);
    assert.notEqual(retry[0].claim_token, first[0].claim_token);
    assert.equal((await db.query<{ ok: boolean }>('select public.finish_avatar_cleanup($1, $2, true) as ok', [pathA, first[0].claim_token])).rows[0].ok, false);
    assert.equal((await db.query<{ ok: boolean }>('select public.finish_avatar_cleanup($1, $2, true) as ok', [pathA, retry[0].claim_token])).rows[0].ok, true);
    const other = await db.query<{ avatar_path: string }>('select avatar_path from public.profiles where id = $1', [userB]);
    assert.equal(other.rows[0].avatar_path, pathB);
    assert.equal((await db.query('select * from public.avatar_cleanup_queue where path = $1', [pathA])).rows.length, 1);
    await db.query('select public.register_avatar_upload($1, $2)', [userA, pathC]);
    await db.query('update public.avatar_cleanup_queue set available_at = now() where path = $1', [pathC]);
    const claimedUpload = (await db.query<{ path: string }>('select * from public.claim_avatar_cleanup(10)')).rows;
    assert.equal(claimedUpload[0].path, pathC);
    assert.equal((await db.query<{ ok: boolean }>('select public.commit_avatar_change($1, null, $2) as ok', [userA, pathC])).rows[0].ok, false);
    assert.equal((await db.query<{ avatar_path: string }>('select avatar_path from public.profiles where id = $1', [userB])).rows[0].avatar_path, pathB);
    await db.query('delete from public.profiles where id = $1', [userB]);
    assert.equal((await db.query('select * from public.avatar_cleanup_queue where path = $1', [pathB])).rows.length, 1);
  } finally {
    await db.close();
  }
});

it('stops safely on invalid legacy paths without blocking profile updates or weakening ownership', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema storage;
      create function auth.role() returns text language sql stable
        as $$ select current_setting('request.jwt.claim.role', true) $$;
      create table auth.users (id uuid primary key);
      create table public.profiles (id uuid primary key, username text, avatar_path text);
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id integer primary key, bucket_id text not null);
    `);
    const invalid = `${userA}/legacy.webp`;
    await db.query('insert into public.profiles values ($1, $2, $3), ($4, $5, $6)', [userA, 'a', invalid, userB, 'b', pathB]);
    const migration = await readFile(new URL('../baseline/20261211233000_avatar_backend.sql', import.meta.url), 'utf8');
    await assert.rejects(db.transaction(async (tx) => { await tx.exec(migration); }), /Invalid existing avatar paths/);
    assert.equal((await db.query('select * from storage.buckets')).rows.length, 0);
    await db.query("update public.profiles set username = 'updated' where id = $1", [userA]);
    assert.equal((await db.query<{ avatar_path: string }>('select avatar_path from public.profiles where id = $1', [userA])).rows[0].avatar_path, invalid);

    await db.query('update public.profiles set avatar_path = $1 where id = $2', [pathA, userA]);
    await db.transaction(async (tx) => { await tx.exec(migration); });
    const profiles = await db.query<{ id: string; username: string; avatar_path: string }>('select id, username, avatar_path from public.profiles order by id');
    assert.deepEqual(profiles.rows.map((row) => row.avatar_path), [pathA, pathB]);
    assert.equal(profiles.rows[0].username, 'updated');
    assert.equal((await db.query<{ convalidated: boolean }>("select convalidated from pg_constraint where conname = 'profiles_avatar_path_owner_check'")).rows[0].convalidated, true);
    await assert.rejects(db.query('update public.profiles set avatar_path = $1 where id = $2', [pathB, userA]), /profiles_avatar_path_owner_check/);
  } finally {
    await db.close();
  }
});
