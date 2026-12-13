import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { createServer } from 'vite';

it('uses the dedicated avatar rate limit while preserving the game rate limit', async () => {
  const calls: { path: string; body: unknown }[] = [];
  let limited = false;
  const admin = createClient('https://example.test', 'server-test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        calls.push({ path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)) });
        return limited
          ? Response.json({ message: 'rate limit exceeded' }, { status: 429 })
          : Response.json(null);
      },
    },
  });
  const vite = await createServer({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true },
    appType: 'custom',
    resolve: { alias: [{ find: 'npm:@supabase/supabase-js@2.120.0', replacement: '@supabase/supabase-js' }] },
  });
  try {
    const { enforceRateLimit } = await vite.ssrLoadModule('/supabase/functions/_shared/auth.ts');
    await enforceRateLimit(admin, 'user-id', 'avatar-update');
    await enforceRateLimit(admin, 'user-id', 'run-answer');
    assert.deepEqual(calls, [
      { path: '/rest/v1/rpc/consume_avatar_action_limit', body: { p_user_id: 'user-id' } },
      { path: '/rest/v1/rpc/consume_game_action_limit', body: { p_user_id: 'user-id', p_action: 'run-answer' } },
    ]);
    limited = true;
    await assert.rejects(enforceRateLimit(admin, 'user-id', 'avatar-update'), /Zu viele Anfragen/);
  } finally {
    await vite.close();
  }
});
