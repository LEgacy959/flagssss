import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const A = '123e4567-e89b-42d3-a456-426614174000';
const B = '223e4567-e89b-42d3-a456-426614174000';
const C = '323e4567-e89b-42d3-a456-426614174000';
const ANONYMOUS = '423e4567-e89b-42d3-a456-426614174000';

it('enforces friendship and profile access, registered users, transitions, blocks and search limits', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table auth.users (id uuid primary key, is_anonymous boolean not null default false);
      create table public.profiles (
        id uuid primary key references auth.users(id) on delete cascade,
        username text not null, avatar_key text not null default 'indigo', avatar_path text
      );
    `);
    await db.exec(await readFile(new URL('../migrations/20261212120000_friends.sql', import.meta.url), 'utf8'));
    await db.query('insert into auth.users(id, is_anonymous) values ($1,false),($2,false),($3,false),($4,true)', [A, B, C, ANONYMOUS]);
    await db.query("insert into public.profiles(id, username) values ($1,'alice'),($2,'bob'),($3,'clara'),($4,'guest')", [A, B, C, ANONYMOUS]);
    const as = async (id: string) => {
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    };
    const change = async (action: string, target: string) =>
      (await db.query<{ result: string }>('select public.friend_mutate($1,$2) as result', [action, target])).rows[0].result;
    const clearLimits = async () => {
      await db.exec('reset role; delete from public.friend_action_limits; set role authenticated');
    };
    const list = async () => (await db.query<{ user_id: string; username: string; avatar_key: string; avatar_path: string | null; relationship: string }>('select * from public.friend_list()')).rows;
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from public.friend_list()'), /permission denied/i);
    await assert.rejects(db.query("select public.friend_mutate('send', $1)", [A]), /permission denied/i);
    await db.exec('reset role; set role authenticated');
    await as('');
    await assert.rejects(db.query('select * from public.friend_list()'), /reguläres Konto/);
    await assert.rejects(db.query("select public.friend_mutate('send', $1)", [A]), /reguläres Konto/);
    await as(ANONYMOUS);
    await assert.rejects(db.query('select * from public.friend_search($1)', ['alice']), /reguläres Konto/);
    await assert.rejects(change('send', A), /reguläres Konto/);
    await as(A);
    await assert.rejects(db.query('select * from public.friend_relations'), /permission denied/i);
    await assert.rejects(db.query("insert into public.friend_relations values ($1,$2,$1,'accepted',now())", [A, B]), /permission denied/i);
    await assert.rejects(db.query('select * from public.friend_blocks'), /permission denied/i);
    await assert.rejects(db.query('select public.friend_actor()'), /permission denied/i);
    await assert.rejects(db.query('select * from public.friend_action_limits'), /permission denied/i);
    await assert.rejects(db.query("select public.friend_consume_limit($1, 'send', 1000, interval '1 minute')", [A]), /permission denied/i);
    assert.equal(await change('send', A), 'invalid');
    assert.equal(await change('send', ANONYMOUS), 'unavailable');
    assert.equal((await db.query<{ relationship: string }>('select * from public.friend_search($1)', ['%'])).rows[0].relationship, 'invalid');
    assert.equal((await db.query('select * from public.friend_search($1)', ['alice'])).rows.length, 0);
    assert.equal((await db.query('select * from public.friend_search($1)', ['guest'])).rows.length, 0);
    const searchResult = (await db.query<{ relationship: string }>('select * from public.friend_search($1)', ['bob'])).rows;
    assert.equal(searchResult.length, 1);
    assert.equal(searchResult[0].relationship, 'none');
    assert.deepEqual(Object.keys(searchResult[0]).sort(), ['avatar_key', 'avatar_path', 'relationship', 'user_id', 'username']);

    assert.equal(await change('send', B), 'ok');
    assert.equal(await change('send', B), 'unavailable');
    assert.equal(await change('accept', B), 'unavailable');
    assert.equal((await list())[0].relationship, 'outgoing');
    await as(C);
    assert.equal(await change('accept', A), 'unavailable');
    assert.equal((await list()).length, 0);
    await as(B);
    assert.equal((await list())[0].relationship, 'incoming');
    assert.equal(await change('send', A), 'unavailable');
    assert.equal(await change('decline', A), 'ok');
    assert.equal((await list()).length, 0);

    await clearLimits();
    await as(A);
    assert.equal(await change('send', B), 'ok');
    assert.equal(await change('cancel', B), 'ok');
    assert.equal((await list()).length, 0);
    assert.equal(await change('send', B), 'ok');
    assert.equal(await change('send', B), 'unavailable');
    assert.equal(await change('send', B), 'rate_limited');
    await db.exec("reset role; update public.friend_action_limits set window_start = clock_timestamp() - interval '11 minutes' where bucket like 'target:%'; set role authenticated");
    assert.equal(await change('send', B), 'unavailable');
    await as(B);
    assert.equal(await change('accept', A), 'ok');
    assert.equal((await list())[0].relationship, 'friends');
    await as(C);
    assert.equal(await change('remove', A), 'unavailable');
    await as(A);
    assert.equal(await change('remove', B), 'ok');
    assert.equal((await list()).length, 0);
    await clearLimits();
    assert.equal(await change('send', B), 'ok');
    await as(B);
    assert.equal(await change('block', A), 'ok');
    assert.equal((await list())[0].relationship, 'blocked');
    await as(A);
    assert.equal((await list()).length, 0);
    assert.equal((await db.query('select * from public.friend_search($1)', ['bob'])).rows.length, 0);
    assert.equal(await change('send', B), 'unavailable');
    assert.equal(await change('accept', B), 'unavailable');
    assert.equal(await change('block', B), 'ok');
    assert.deepEqual((await list())[0], {
      user_id: B, username: 'Blockiertes Profil', avatar_key: 'indigo', avatar_path: null, relationship: 'blocked',
    });

    await (async () => {
      const db = await PGlite.create();
      try {
        await db.exec(`
          create role anon; create role authenticated;
          create schema auth;
          create function auth.uid() returns uuid language sql stable
            as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
          create table auth.users (id uuid primary key, is_anonymous boolean not null default false);
          create table public.profiles (
            id uuid primary key references auth.users(id),
            username text not null, avatar_key text not null default 'indigo',
            avatar_path text, created_at timestamptz not null default now()
          );
          alter table public.profiles enable row level security;
          create policy "Public profiles are readable" on public.profiles for select using (true);
          grant select on public.profiles to anon, authenticated;
          create table public.profile_stats (
            user_id uuid primary key references public.profiles(id),
            games_played bigint not null default 0, total_points bigint not null default 0,
            best_score bigint not null default 0, total_correct bigint not null default 0,
            total_answers bigint not null default 0, countries_played text[] not null default '{}'
          );
          create view public.public_profiles as
            select p.id, p.username, p.avatar_key, p.created_at, s.games_played, s.total_points,
              s.best_score, s.total_correct, s.total_answers,
              case when s.total_answers = 0 then 0::numeric
                else round(s.total_correct::numeric / s.total_answers::numeric, 4) end as accuracy,
              cardinality(s.countries_played) as countries_played, p.avatar_path
            from public.profiles p join public.profile_stats s on s.user_id = p.id;
          grant select on public.public_profiles to anon, authenticated;
          create function public.get_leaderboard_page(text, text, text, integer, integer)
            returns setof public.profiles language sql security definer as $$ select * from public.profiles $$;
          grant execute on function public.get_leaderboard_page(text, text, text, integer, integer) to anon, authenticated;
        `);
        await db.exec(await readFile(new URL('../migrations/20261212120000_friends.sql', import.meta.url), 'utf8'));
        await db.exec(await readFile(new URL('../migrations/20261212130000_friends_profile_access.sql', import.meta.url), 'utf8'));
        await db.query('insert into auth.users(id, is_anonymous) values ($1,false),($2,false),($3,false),($4,true)', [A, B, C, ANONYMOUS]);
        await db.query("insert into public.profiles(id, username) values ($1,'alice'),($2,'bob'),($3,'clara'),($4,'guest')", [A, B, C, ANONYMOUS]);
        await db.exec('insert into public.profile_stats(user_id) select id from public.profiles');
        const as = async (id: string) => {
          await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
        };
        const visible = async (...ids: string[]) =>
          (await db.query<{ id: string }>('select id from public.public_profiles where id = any($1::uuid[]) order by id', [ids])).rows.map((row) => row.id);
        const change = async (action: string, target: string) =>
          (await db.query<{ result: string }>('select public.friend_mutate($1,$2) as result', [action, target])).rows[0].result;

        await db.exec('set role anon');
        await assert.rejects(db.query('select * from public.profiles'), /permission denied/i);
        assert.deepEqual(await visible(A), []);
        assert.equal((await db.query('select * from public.public_profiles')).rows.length, 0);
        await assert.rejects(db.query("select * from public.get_leaderboard_page('overall','','',25,0)"), /permission denied/i);
        await db.exec('reset role; set role authenticated');
        await as('');
        assert.deepEqual(await visible(A), []);
        await as(ANONYMOUS);
        assert.deepEqual(await visible(A, ANONYMOUS), [ANONYMOUS]);
        await as(A);
        assert.deepEqual((await db.query<{ id: string }>('select id from public.profiles')).rows.map((row) => row.id), [A]);
        assert.deepEqual((await db.query<{ id: string }>('select id from public.public_profiles')).rows.map((row) => row.id), [A]);
        await assert.rejects(db.query("select * from public.get_leaderboard_page('overall','','bob',25,0)"), /permission denied/i);
        assert.deepEqual(await visible(A, B, C), [A]);
        assert.equal(await change('send', B), 'ok');
        assert.deepEqual(await visible(B), []);
        await as(B);
        assert.equal(await change('accept', A), 'ok');
        assert.deepEqual(await visible(A, B, C), [A, B]);
        assert.equal(await change('block', A), 'ok');
        assert.deepEqual(await visible(A, B), [B]);
        await as(A);
        assert.deepEqual(await visible(A, B), [A]);
        assert.equal((await db.query('select * from public.friend_search($1)', ['bob'])).rows.length, 0);
        assert.equal(await change('send', B), 'unavailable');
        await as(ANONYMOUS);
        assert.deepEqual(await visible(A, B), []);
      } finally {
        await db.close();
      }
    })();
    await as(B);
    assert.equal((await list())[0].username, 'Blockiertes Profil');
    await as(A);
    assert.equal(await change('unblock', B), 'ok');
    await as(B);
    assert.equal(await change('unblock', A), 'ok');
    await as(A);
    assert.equal(await change('send', B), 'ok');
    assert.equal(await change('cancel', B), 'ok');
    for (let i = 0; i < 25; i += 1) {
      assert.equal((await db.query('select * from public.friend_search($1)', ['nobody'])).rows.length, 0);
    }
    assert.equal((await db.query<{ relationship: string }>('select * from public.friend_search($1)', ['nobody'])).rows[0].relationship, 'rate_limited');
    await clearLimits();
    for (let i = 0; i < 10; i += 1) assert.equal(await change('send', '523e4567-e89b-42d3-a456-426614174000'), 'unavailable');
    assert.equal(await change('send', '523e4567-e89b-42d3-a456-426614174000'), 'rate_limited');
    await clearLimits();
    for (let i = 0; i < 30; i += 1) assert.equal(await change('accept', C), 'unavailable');
    assert.equal(await change('decline', C), 'rate_limited');
    await clearLimits();
    for (let i = 0; i < 20; i += 1) assert.equal(await change(i % 2 ? 'unblock' : 'block', C), 'ok');
    assert.equal(await change('block', C), 'rate_limited');
    await clearLimits();
    for (let i = 0; i < 60; i += 1) assert.equal(await change('bogus', C), 'invalid');
    assert.equal(await change('bogus', C), 'rate_limited');
    await db.exec('reset role');
    await assert.rejects(
      db.query("insert into public.friend_relations(user_low,user_high,requested_by,status) values ($1,$2,$1,'pending')", [B, A]),
      /check constraint/i,
    );
    await assert.rejects(
      db.query("insert into public.friend_relations(user_low,user_high,requested_by,status) values ($1,$2,$3,'accepted')", [A, B, C]),
      /check constraint/i,
    );
    await assert.rejects(
      db.query("insert into public.friend_relations(user_low,user_high,requested_by,status) values ($1,$2,$1,'forged')", [A, B]),
      /check constraint/i,
    );
    await db.query("insert into public.friend_relations(user_low,user_high,requested_by,status) values ($1,$2,$1,'pending')", [A, B]);
    await assert.rejects(
      db.query("insert into public.friend_relations(user_low,user_high,requested_by,status) values ($1,$2,$2,'pending')", [A, B]),
      /duplicate key/i,
    );
    await db.exec('reset role; grant select, insert on public.friend_relations to authenticated; set role authenticated');
    assert.equal((await db.query('select * from public.friend_relations')).rows.length, 0);
    await assert.rejects(
      db.query("insert into public.friend_relations values ($1,$2,$1,'accepted',now())", [A, C]),
      /row.level security/i,
    );
  } finally {
    await db.close();
  }
});
