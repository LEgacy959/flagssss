import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

it('publishes only recipient-scoped duel change signals', async () => {
  const db = await PGlite.create();
  const recipient = '223e4567-e89b-42d3-a456-426614174000';
  const stranger = '323e4567-e89b-42d3-a456-426614174000';
  const duel = '423e4567-e89b-42d3-a456-426614174000';
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.profiles (id uuid primary key);
      create table public.friend_duels (
        id uuid primary key, challenged uuid not null references public.profiles(id),
        status text not null, questions text[] not null
      );
      create publication supabase_realtime;
    `);
    await db.exec(await readFile(new URL('../migrations/20261212150000_duel_notifications.sql', import.meta.url), 'utf8'));
    await db.query('insert into public.profiles values ($1), ($2)', [recipient, stranger]);
    await db.query("insert into public.friend_duels values ($1,$2,'pending',array['de','fr'])", [duel, recipient]);
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [recipient]);
    const first = await db.query<{ duel_id: string; user_id: string; updated_at: Date }>(
      'select * from public.friend_duel_notifications',
    );
    assert.equal(first.rows.length, 1);
    assert.deepEqual(Object.keys(first.rows[0]).sort(), ['duel_id', 'updated_at', 'user_id']);
    assert.equal(first.rows[0].duel_id, duel);
    await assert.rejects(db.query('delete from public.friend_duel_notifications'), /permission denied/i);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [stranger]);
    assert.equal((await db.query('select * from public.friend_duel_notifications')).rows.length, 0);
    await db.exec("reset role; select pg_sleep(0.01); update public.friend_duels set status='declined'");
    const updated = await db.query<{ updated_at: Date }>('select updated_at from public.friend_duel_notifications');
    assert.ok(new Date(updated.rows[0].updated_at).getTime() > new Date(first.rows[0].updated_at).getTime());
    const publication = await db.query("select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='friend_duel_notifications'");
    assert.equal(publication.rows.length, 1);
  } finally {
    await db.close();
  }
});
