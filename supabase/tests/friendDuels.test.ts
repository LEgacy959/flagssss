import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { COUNTRIES } from '../../src/data/countries';
import { acceptedNames } from '../../src/lib/match';

const A = '123e4567-e89b-42d3-a456-426614174000';
const B = '223e4567-e89b-42d3-a456-426614174000';
const C = '323e4567-e89b-42d3-a456-426614174000';
const GUEST = '423e4567-e89b-42d3-a456-426614174000';

it('enforces duel membership, transitions, server scoring, deadlines and blocks', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table auth.users (id uuid primary key, is_anonymous boolean not null default false);
      create table public.profiles (
        id uuid primary key references auth.users(id), username text not null,
        avatar_key text not null default 'indigo', avatar_path text
      );
    `);
    await db.exec(await readFile(new URL('../migrations/20261212120000_friends.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/20261212140000_friend_duels.sql', import.meta.url), 'utf8'));
    const answers = (await db.query<{ answers: Record<string, string[]> }>('select public.friend_duel_answers() as answers')).rows[0].answers;
    assert.deepEqual(answers, Object.fromEntries(COUNTRIES.filter((country) => !country.territory)
      .map((country) => [country.iso, acceptedNames(country)])));
    for (const [region, continents] of Object.entries({
      ALL: ['EU', 'AS', 'AF', 'NA', 'SA', 'OC'], EU: ['EU'], AS: ['AS'], AF: ['AF'], AM: ['NA', 'SA'], OC: ['OC'],
    })) {
      const pool = (await db.query<{ codes: string[] }>('select public.friend_duel_pool($1) as codes', [region])).rows[0].codes;
      assert.deepEqual([...pool].sort(), COUNTRIES.filter((country) => !country.territory && continents.includes(country.continent)).map((country) => country.iso).sort());
    }
    await db.query('insert into auth.users(id,is_anonymous) values ($1,false),($2,false),($3,false),($4,true)', [A, B, C, GUEST]);
    await db.query("insert into public.profiles(id,username) values ($1,'alice'),($2,'bob'),($3,'clara'),($4,'guest')", [A, B, C, GUEST]);
    await db.query("insert into public.friend_relations(user_low,user_high,requested_by,status) values ($1,$2,$1,'accepted')", [A, B]);
    const as = async (id: string) => { await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]); };
    const create = async () => (await db.query<{ id: string }>("select public.friend_duel_create($1,30,'EU') as id", [B])).rows[0].id;
    const action = async (id: string, value: string) => (await db.query<{ result: string }>('select public.friend_duel_action($1,$2) as result', [id, value])).rows[0].result;
    const answer = async (id: string, index: number, value: string) => (await db.query<{ result: string }>('select public.friend_duel_answer($1,$2,$3) as result', [id, index, value])).rows[0].result;
    const state = async (id: string) => (await db.query<{ result: { status: string; flag: string | null; my_score: number; opponent_score: number; result: string | null; opponent_id: string | null; opponent_name: string } }>('select public.friend_duel_state($1) as result', [id])).rows[0].result;

    await db.exec('set role anon');
    await assert.rejects(db.query('select * from public.friend_duel_list()'), /permission denied/i);
    await db.exec('reset role; set role authenticated');
    await as('');
    await assert.rejects(create(), /reguläres Konto/);
    await as(GUEST);
    await assert.rejects(create(), /reguläres Konto/);
    await as(A);
    await assert.rejects(db.query('select * from public.friend_duels'), /permission denied/i);
    await assert.rejects(db.query('update public.friend_duel_players set score=999'), /permission denied/i);
    await assert.rejects(db.query('select public.friend_duel_answers()'), /permission denied/i);
    const id = await create();
    await assert.rejects(create(), /bereits ein offenes Duell/);
    assert.equal((await state(id)).flag, null);
    assert.equal(await action(id, 'accept'), 'unavailable');
    await as(C);
    await assert.rejects(state(id), /nicht verfügbar/);
    await as(B);
    assert.equal(await action(id, 'accept'), 'ok');
    assert.equal(await answer(id, 0, 'de'), 'unavailable');

    await db.exec("reset role; update public.friend_duels set starts_at=clock_timestamp()-interval '1 second', ends_at=clock_timestamp()+interval '30 seconds'; set role authenticated");
    const first = await state(id);
    assert.ok(first.flag);
    assert.equal(await answer(id, 1, answers[first.flag][0]), 'invalid');
    assert.equal(await answer(id, 0, answers[first.flag][0]), 'correct');
    assert.equal(await answer(id, 0, answers[first.flag][0]), 'invalid');
    await as(A);
    assert.equal((await state(id)).flag, first.flag);
    assert.equal(await answer(id, 0, first.flag), 'incorrect');
    assert.equal((await state(id)).opponent_score, 1);
    await db.exec("reset role; update public.friend_duels set ends_at=clock_timestamp()-interval '1 second'; set role authenticated");
    assert.equal((await state(id)).status, 'finished');
    assert.equal((await state(id)).result, 'lost');
    assert.equal(await answer(id, 1, 'de'), 'unavailable');
    const next = await create();
    await as(B);
    assert.equal(await action(next, 'decline'), 'ok');
    await as(A);
    const forfeited = await create();
    await as(B);
    assert.equal(await action(forfeited, 'accept'), 'ok');
    assert.equal(await action(forfeited, 'forfeit'), 'ok');
    await as(A);
    assert.equal((await state(forfeited)).result, 'won');
    const expired = await create();
    await db.exec("reset role; update public.friend_duels set created_at=clock_timestamp()-interval '3 minutes' where status='pending'; set role authenticated");
    assert.equal((await state(expired)).status, 'expired');
    const blocked = await create();
    await as(B);
    assert.equal((await db.query<{ result: string }>("select public.friend_mutate('block',$1) as result", [A])).rows[0].result, 'ok');
    assert.equal((await state(blocked)).status, 'cancelled');
    await as(A);
    assert.equal((await state(blocked)).opponent_id, null);
    assert.equal((await state(blocked)).opponent_name, 'Profil nicht verfügbar');
    await assert.rejects(create(), /nicht blockierte Freunde/);
  } finally {
    await db.close();
  }
});
