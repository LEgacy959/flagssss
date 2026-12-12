import assert from 'node:assert/strict';
import { it, mock } from 'node:test';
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
    const result = await getLeaderboardPage('overall', '', '', 25, 0);
    assert.equal(result.rows[0].avatar_path, path);
    assert.equal(result.rows[0].total_points, 100);
    assert.equal(result.avatarWarning, false);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

it('preserves leaderboard values if profile access is denied or a profile disappears', async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  console.warn = () => {};
  let deny = true;
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname === '/rest/v1/rpc/get_leaderboard_page') {
      return Response.json([{ rank: 7, user_id: 'user-a', username: 'spieler', avatar_key: 'sky', best_score: 50, total_points: 100, games_played: 2, accuracy: 1 }]);
    }
    if (url.pathname === '/rest/v1/profiles') {
      return deny ? Response.json({ message: 'permission denied' }, { status: 403 }) : Response.json([]);
    }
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
    const { supabase } = await vite.ssrLoadModule('/src/lib/supabase.ts');
    for (const blocked of [true, false]) {
      deny = blocked;
      const result = await getLeaderboardPage('overall', '', '', 25, 0);
      assert.equal(result.avatarWarning, true);
      assert.equal(result.rows[0].avatar_path, null);
      assert.equal(result.rows[0].rank, 7);
      assert.equal(result.rows[0].total_points, 100);
    }
    supabase.from = () => { throw new Error('Profilabfrage nicht erreichbar'); };
    const result = await getLeaderboardPage('overall', '', '', 25, 0);
    assert.equal(result.avatarWarning, true);
    assert.equal(result.rows[0].rank, 7);
    assert.equal(result.rows[0].total_points, 100);
  } finally {
    console.warn = originalWarn;
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

it('keeps the back button on an empty page after exactly 25 entries', async () => {
  const originalFetch = globalThis.fetch;
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { p_offset: number };
    return Response.json(body.p_offset ? [] : Array.from({ length: 25 }, (_, index) => ({
      rank: index + 1, user_id: `user-${index}`, username: `spieler${index}`, avatar_key: 'sky',
      avatar_path: null, best_score: 50, total_points: 100, games_played: 2, accuracy: 1,
    })));
  };
  const vite = await createServer({
    configFile: false, envFile: false, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
    define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'), 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key') },
  });
  let renderer: ReactTestRenderer | undefined;
  try {
    const [{ AuthProvider }, { supabase }, { OnlineLeaderboard }] = await Promise.all([
      vite.ssrLoadModule('/src/context/AuthContext.tsx'), vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/components/OnlineLeaderboard.tsx'),
    ]);
    supabase.auth.getSession = async () => ({ data: { session: null }, error: null });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe: () => {} } } });
    await act(async () => {
      renderer = create(createElement(MemoryRouter, null, createElement(AuthProvider, null, createElement(OnlineLeaderboard))));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const next = () => renderer!.root.findAllByType('button').find((button) => button.props['aria-label'] === 'Nächste Seite')!;
    assert.equal(next().props.disabled, false);
    await act(async () => { next().props.onClick(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    assert.match(JSON.stringify(renderer!.toJSON()), /Noch keine Einträge/);
    const back = renderer!.root.findAllByType('button').find((button) => button.props['aria-label'] === 'Vorherige Seite')!;
    assert.equal(back.props.disabled, false);
    await act(async () => { back.props.onClick(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    assert.match(JSON.stringify(renderer!.toJSON()), /spieler0/);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = originalFetch;
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
    await vite.close();
  }
});

it('refreshes the daily key on retry and automatically after a UTC day change', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const dailyKeys: string[] = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { p_scope: string; p_scope_key: string };
    if (body.p_scope === 'daily') {
      dailyKeys.push(body.p_scope_key);
      if (dailyKeys.length === 1) return Response.json({ message: 'expired date' }, { status: 400 });
    }
    return Response.json([]);
  };
  const vite = await createServer({
    configFile: false, envFile: false, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
    define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'), 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key') },
  });
  let renderer: ReactTestRenderer | undefined;
  try {
    const [{ AuthProvider }, { supabase }, { OnlineLeaderboard }] = await Promise.all([
      vite.ssrLoadModule('/src/context/AuthContext.tsx'), vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/components/OnlineLeaderboard.tsx'),
    ]);
    supabase.auth.getSession = async () => ({ data: { session: null }, error: null });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe: () => {} } } });
    const fakeWindow = new EventTarget();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });
    mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 10, 23, 59, 59) });
    await act(async () => {
      renderer = create(createElement(MemoryRouter, null, createElement(AuthProvider, null, createElement(OnlineLeaderboard))));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await act(async () => {
      renderer!.root.findByType('select').props.onChange({ target: { value: 'daily' } });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.deepEqual(dailyKeys, ['2026-12-10']);
    mock.timers.setTime(Date.UTC(2026, 11, 11, 0, 0, 1));
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('Erneut versuchen'))!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.equal(dailyKeys.at(-1), '2026-12-11');
    mock.timers.setTime(Date.UTC(2026, 11, 12, 23, 59, 59));
    await act(async () => { fakeWindow.dispatchEvent(new Event('focus')); await new Promise((resolve) => setTimeout(resolve, 20)); });
    assert.equal(dailyKeys.at(-1), '2026-12-12');
    mock.timers.setTime(Date.UTC(2026, 11, 13, 0, 0, 1));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1200)); });
    assert.equal(dailyKeys.at(-1), '2026-12-13');
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    mock.timers.reset();
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    globalThis.fetch = originalFetch;
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
    await vite.close();
  }
});
