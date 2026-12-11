import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createElement, act } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

it('loads global results, ignores stale responses, and distinguishes failures from empty results', async () => {
  const originalFetch = globalThis.fetch;
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let resolveFirst: ((response: Response) => void) | undefined;
  let requests = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname !== '/rest/v1/rpc/get_leaderboard_page') throw new Error(`Unexpected request: ${url.pathname}`);
    requests += 1;
    if (requests === 1) return new Promise<Response>((resolve) => { resolveFirst = resolve; });
    if (requests === 2) return Response.json({ message: 'Datenbank nicht erreichbar' }, { status: 503 });
    return Response.json([]);
  };
  const vite = await createServer({
    configFile: false, envFile: false, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key'),
    },
  });

  let renderer: ReactTestRenderer | undefined;
  try {
    const [{ AuthProvider }, { supabase }, { OnlineLeaderboard }] = await Promise.all([
      vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/lib/supabase.ts'),
      vite.ssrLoadModule('/src/components/OnlineLeaderboard.tsx'),
    ]);
    supabase.auth.getSession = async () => ({ data: { session: null }, error: null });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe: () => {} } } });
    await act(async () => {
      renderer = create(createElement(MemoryRouter, null, createElement(AuthProvider, null, createElement(OnlineLeaderboard))));
    });

    const output = () => JSON.stringify(renderer!.toJSON());
    assert.match(output(), /Rangliste wird geladen/);
    await act(async () => {
      renderer!.root.findByType('select').props.onChange({ target: { value: 'mode:world' } });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.match(output(), /Die globale Rangliste konnte nicht geladen werden/);
    assert.doesNotMatch(output(), /Noch keine Einträge/);
    await act(async () => {
      resolveFirst!(Response.json([{
        rank: 1, user_id: 'old', username: 'alter_spieler', avatar_key: 'indigo',
        avatar_path: null, best_score: 100, total_points: 100, games_played: 1, accuracy: 1,
      }]));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.doesNotMatch(output(), /alter_spieler/);
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('Erneut versuchen'))!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.match(output(), /Noch keine Einträge/);
    assert.doesNotMatch(output(), /Die globale Rangliste konnte nicht geladen werden/);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = originalFetch;
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
    await vite.close();
  }
});

it('uses public profile paths when the historical leaderboard RPC omits avatar_path', async () => {
  const originalFetch = globalThis.fetch;
  const userId = '123e4567-e89b-42d3-a456-426614174000';
  const path = `${userId}/523e4567-e89b-42d3-a456-426614174000.webp`;
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname === '/rest/v1/rpc/get_leaderboard_page') {
      return Response.json([{ rank: 1, user_id: userId, username: 'spieler', avatar_key: 'sky', best_score: 50, total_points: 100, games_played: 2, accuracy: 1 }]);
    }
    if (url.pathname === '/rest/v1/profiles') return Response.json([{ id: userId, avatar_path: path }]);
    throw new Error(`Unexpected request: ${url.pathname}`);
  };
  const vite = await createServer({
    configFile: false, envFile: false, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key'),
    },
  });
  try {
    const { getLeaderboardPage } = await vite.ssrLoadModule('/src/services/leaderboardService.ts');
    const rows = await getLeaderboardPage('overall', '', '', 25, 0);
    assert.equal(rows[0].avatar_path, path);
    assert.equal(rows[0].total_points, 100);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});
