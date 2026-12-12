import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';

const endpoint = process.env.FLAGORA_FRIENDS_TEST_URL;
const anonKey = process.env.FLAGORA_FRIENDS_TEST_ANON_KEY;
const serviceKey = process.env.FLAGORA_FRIENDS_TEST_SERVICE_KEY;

test('isolated Supabase friendship security and concurrency', async (t) => {
  if (process.env.FLAGORA_FRIENDS_TEST_LOCAL !== 'yes' || !endpoint || !anonKey || !serviceKey) {
    throw new Error('Set the documented local test opt-in, URL and local keys before running this suite.');
  }
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Integration tests require a plain HTTP loopback Supabase URL.');
  }
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const admin = createClient(url.origin, serviceKey, options);
  const guest = createClient(url.origin, anonKey, options);
  const createdIds: string[] = [];
  const password = `${randomBytes(24).toString('hex')}Aa1!`;
  const run = randomBytes(5).toString('hex');
  const createUser = async (label: string) => {
    const username = `f${label}${run}`;
    const email = `${username}@example.invalid`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw new Error('Could not create an isolated test user.');
    const id = created.data.user.id;
    createdIds.push(id);
    const profile = await admin.from('profiles').upsert({ id, username, avatar_key: 'indigo' });
    if (profile.error) throw new Error('Could not provision an isolated test profile.');
    const client = createClient(url.origin, anonKey, options);
    const login = await client.auth.signInWithPassword({ email, password });
    if (login.error) throw new Error('Could not sign in an isolated test user.');
    return { client, id, username };
  };
  try {
    const a = await createUser('a');
    const b = await createUser('b');
    const c = await createUser('c');
    await t.test('rejects unauthenticated and anonymous-auth requests', async () => {
      assert.ok((await guest.rpc('friend_list')).error);
      assert.ok((await guest.rpc('friend_search', { p_username: a.username })).error);
      assert.ok((await guest.rpc('friend_mutate', { p_action: 'send', p_target: a.id })).error);
      const anonymous = createClient(url.origin, anonKey, options);
      const signedIn = await anonymous.auth.signInAnonymously();
      assert.ok(!signedIn.error && signedIn.data.user, 'Enable Anonymous Auth in the isolated test environment.');
      createdIds.push(signedIn.data.user.id);
      const anonymousProfile = await admin.from('profiles').upsert({
        id: signedIn.data.user.id, username: `fx${run}`, avatar_key: 'indigo',
      });
      assert.ifError(anonymousProfile.error);
      assert.ok((await anonymous.rpc('friend_list')).error);
      assert.ok((await anonymous.rpc('friend_search', { p_username: a.username })).error);
      assert.ok((await anonymous.rpc('friend_mutate', { p_action: 'send', p_target: a.id })).error);
      const visible = await anonymous.from('public_profiles').select('id').eq('id', a.id);
      assert.ifError(visible.error);
      assert.deepEqual(visible.data, []);
    });
    await t.test('exposes only the exact matching friendship profile', async () => {
      const result = await a.client.rpc('friend_search', { p_username: b.username });
      assert.ifError(result.error);
      assert.equal(result.data.length, 1);
      assert.deepEqual(Object.keys(result.data[0]).sort(), ['avatar_key', 'avatar_path', 'relationship', 'user_id', 'username']);
      assert.equal(result.data[0].user_id, b.id);
      assert.equal((await a.client.rpc('friend_search', { p_username: '%' })).data[0].relationship, 'invalid');
      const profile = await a.client.from('public_profiles').select('id').eq('id', b.id);
      assert.ifError(profile.error);
      assert.deepEqual(profile.data, []);
    });
    await t.test('serializes competing requests from separate authenticated clients', async () => {
      const [ab, ba] = await Promise.all([
        a.client.rpc('friend_mutate', { p_action: 'send', p_target: b.id }),
        b.client.rpc('friend_mutate', { p_action: 'send', p_target: a.id }),
      ]);
      assert.ifError(ab.error);
      assert.ifError(ba.error);
      assert.deepEqual([ab.data, ba.data].sort(), ['ok', 'unavailable']);
      const listA = await a.client.rpc('friend_list');
      assert.ifError(listA.error);
      assert.deepEqual(Object.keys(listA.data[0]).sort(), ['avatar_key', 'avatar_path', 'relationship', 'user_id', 'username']);
      const recipient = listA.data[0].relationship === 'incoming' ? a : b;
      const sender = recipient === a ? b : a;
      assert.equal((await sender.client.rpc('friend_mutate', { p_action: 'accept', p_target: recipient.id })).data, 'unavailable');
      assert.equal((await c.client.rpc('friend_mutate', { p_action: 'accept', p_target: a.id })).data, 'unavailable');
      assert.equal((await recipient.client.rpc('friend_mutate', { p_action: 'accept', p_target: sender.id })).data, 'ok');
      const friendProfile = await a.client.from('public_profiles').select('id').eq('id', b.id);
      assert.ifError(friendProfile.error);
      assert.deepEqual(friendProfile.data, [{ id: b.id }]);
      const duplicates = await Promise.all([
        a.client.rpc('friend_mutate', { p_action: 'send', p_target: c.id }),
        a.client.rpc('friend_mutate', { p_action: 'send', p_target: c.id }),
      ]);
      assert.deepEqual(duplicates.map((item) => item.data).sort(), ['ok', 'unavailable']);
      assert.equal((await a.client.rpc('friend_mutate', { p_action: 'send', p_target: c.id })).data, 'unavailable');
      assert.equal((await a.client.rpc('friend_mutate', { p_action: 'send', p_target: c.id })).data, 'rate_limited');
    });
    await t.test('enforces friendship blocking', async () => {
      assert.equal((await b.client.rpc('friend_mutate', { p_action: 'block', p_target: a.id })).data, 'ok');
      assert.equal((await a.client.rpc('friend_search', { p_username: b.username })).data.length, 0);
      assert.equal((await a.client.rpc('friend_mutate', { p_action: 'send', p_target: b.id })).data, 'unavailable');
      assert.equal((await a.client.rpc('friend_mutate', { p_action: 'block', p_target: b.id })).data, 'ok');
      const reciprocal = await a.client.rpc('friend_list');
      assert.ifError(reciprocal.error);
      assert.equal(reciprocal.data.find((item: { user_id: string }) => item.user_id === b.id)?.username, 'Blockiertes Profil');
      assert.equal((await a.client.rpc('friend_mutate', { p_action: 'unblock', p_target: b.id })).data, 'ok');
    });
    await t.test('denies direct relationship access', async () => {
      assert.ok((await a.client.from('friend_relations').select('*')).error);
      assert.ok((await a.client.from('friend_blocks').insert({ blocker: a.id, blocked: b.id })).error);
      assert.ok((await a.client.rpc('friend_consume_limit', { p_actor: b.id, p_bucket: 'send', p_limit: 999, p_window: '1 minute' })).error);
    });
    await t.test('release gate: blocking cannot be bypassed through profiles', async () => {
      for (const table of ['profiles', 'public_profiles']) {
        const control = await b.client.from(table).select('id').eq('id', b.id).maybeSingle();
        assert.ifError(control.error);
        assert.ok(control.data, `The ${table} test profile is missing; the block check would be inconclusive.`);
        const profile = await a.client.from(table).select('id').eq('id', b.id).maybeSingle();
        assert.ok(profile.error || !profile.data, `Blocked profiles remain visible through the ${table} endpoint.`);
      }
    });
    await t.test('limits rejected requests as well as successful actions', async () => {
      const missing = randomUUID();
      const results = [];
      for (let i = 0; i < 12; i += 1) {
        const result = await a.client.rpc('friend_mutate', { p_action: 'send', p_target: missing });
        assert.ifError(result.error);
        results.push(result.data);
      }
      assert.ok(results.includes('rate_limited'));
    });
    await t.test('serializes the search limit across concurrent HTTP requests', async () => {
      const responses = await Promise.all(Array.from({ length: 35 }, () =>
        c.client.rpc('friend_search', { p_username: '%' })));
      for (const response of responses) assert.ifError(response.error);
      assert.equal(responses.filter((response) => response.data[0].relationship === 'invalid').length, 30);
      assert.equal(responses.filter((response) => response.data[0].relationship === 'rate_limited').length, 5);
      const bypass = await c.client.from('public_profiles').select('id').eq('id', a.id);
      assert.ifError(bypass.error);
      assert.deepEqual(bypass.data, []);
    });
    await t.test('release gate: direct listings expose only the caller and accepted friends', async () => {
      for (const table of ['profiles', 'public_profiles']) {
        const anonymous = await guest.from(table).select('id, username');
        assert.ok(anonymous.error || anonymous.data.length === 0, `${table} exposes profiles to guests.`);
        const own = await a.client.from(table).select('id, username');
        assert.ifError(own.error);
        assert.deepEqual(own.data.map((row: { id: string }) => row.id), [a.id]);
      }
      assert.ok((await guest.rpc('get_leaderboard_page', { p_scope: 'overall' })).error);
      assert.ok((await a.client.rpc('get_leaderboard_page', { p_scope: 'overall' })).error);
    });
  } finally {
    let cleanupFailed = false;
    for (const id of createdIds) {
      const result = await admin.auth.admin.deleteUser(id);
      if (result.error) cleanupFailed = true;
    }
    if (cleanupFailed) throw new Error('Could not delete all isolated test users; inspect the local test instance.');
  }
});
