import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const ids = [
  '123e4567-e89b-42d3-a456-426614174000',
  '123e4567-e89b-42d3-a456-426614174001',
  '123e4567-e89b-42d3-a456-426614174002',
];
const path = `${ids[0]}/523e4567-e89b-42d3-a456-426614174000.webp`;
const colors = ['#facc15', '#cbd5e1', '#d28a53'];

function assertRank(row: ReactTestInstance, rank: number, image: boolean) {
  assert.equal(row.findAll((node) => node.props['aria-label'] === `Platz ${rank}`).length, 1);
  const crowns = row.findAll((node) => node.type === 'svg' && colors.includes(node.props.fill));
  assert.equal(crowns.length, rank <= 3 ? 1 : 0);
  if (rank <= 3) assert.equal(crowns[0].props.fill, colors[rank - 1]);
  assert.equal(row.findAllByType('img').length, image ? 1 : 0);
  const avatar = row.find((node) => node.props.role === 'img');
  if (!image) assert.equal(typeof avatar.children[0], 'string');
}

it('renders online ranks using server positions and preserves avatar fallbacks', async () => {
  const vite = await createServer({
    configFile: false, envFile: false, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
    define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'), 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key') },
  });
  try {
    const { OnlineLeaderboardRows } = await vite.ssrLoadModule('/src/components/OnlineLeaderboard.tsx');
    const rows = [3, 1, 4, 2].map((rank) => ({
      rank, user_id: String(rank), username: `Spieler${rank}`, avatar_key: 'sky',
      avatar_path: rank === 1 ? path : null, best_score: rank, total_points: rank, games_played: 1, accuracy: 1,
    }));
    for (const scope of ['overall', 'daily', 'continent', 'mode']) {
      const renderer = create(createElement(MemoryRouter, null, createElement(OnlineLeaderboardRows, { rows, scope })));
      const items = renderer.root.findAllByType('li');
      rows.forEach((row, index) => assertRank(items[index], row.rank, row.rank === 1));
      renderer.unmount();
    }
  } finally {
    await vite.close();
  }
});

it('shows linked local avatars and reranks filtered results without guessing legacy identities', async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    documentElement: { classList: { toggle: () => {} } }, addEventListener: () => {}, removeEventListener: () => {},
  } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname === '/rest/v1/rpc/get_leaderboard_page') return Response.json([]);
    if (url.pathname === '/rest/v1/public_profiles') return Response.json(ids.map((id) => ({ id, avatar_key: 'sky' })));
    if (url.pathname === '/rest/v1/profiles') return Response.json(ids.map((id, index) => ({ id, avatar_path: index === 0 ? path : null })));
    throw new Error(`Unexpected request: ${url.pathname}`);
  };
  const vite = await createServer({
    configFile: false, envFile: false, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
    define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'), 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key') },
  });

  let renderer: ReactTestRenderer | undefined;
  try {
    const [{ default: Ranking }, { StoreProvider }, { AuthProvider }, { supabase }, { defaultStore }] = await Promise.all([
      vite.ssrLoadModule('/src/pages/Ranking.tsx'), vite.ssrLoadModule('/src/store/StoreContext.tsx'),
      vite.ssrLoadModule('/src/context/AuthContext.tsx'), vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/lib/storage.ts'),
    ]);
    supabase.auth.getSession = async () => ({ data: { session: null }, error: null });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe: () => {} } } });
    const store = defaultStore();
    const date = new Date().toISOString();
    store.profile.history = ['Zara', 'Anna', 'Bella', 'Diana'].map((player, index) => ({
      id: String(index), player, date, mode: index === 1 ? 'daily' : 'world', modeLabel: 'World',
      continent: index % 2 === 0 ? 'EU' : 'AS', difficulty: 'medium', score: 100 - index * 10,
      correct: 1, wrong: 0, bestCombo: 1, avgTime: 1, userId: ids[index],
    }));
    values.set('flagora:v1', JSON.stringify(store));
    await act(async () => {
      renderer = create(createElement(MemoryRouter, null, createElement(StoreProvider, null, createElement(AuthProvider, null, createElement(Ranking)))));
    });
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('Lokal'))!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    let items = renderer!.root.findAllByType('li');
    assert.equal(items.length, 4);
    items.forEach((row, index) => assertRank(row, index + 1, index === 0));
    for (const tab of ['Daily', 'Woche', 'Kontinent', 'Gesamt']) {
      await act(async () => {
        renderer!.root.findAllByType('button').find((button) => button.children.includes(tab))!.props.onClick();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      items = renderer!.root.findAllByType('li');
      assert.equal(items.length, tab === 'Daily' ? 1 : tab === 'Kontinent' ? 2 : 4);
      items.forEach((row, index) => {
        const hasZara = row.findAll((node) => node.props['aria-label'] === 'Avatar von Zara').length > 0;
        assertRank(row, index + 1, hasZara);
      });
    }
    await act(async () => renderer!.unmount());
    renderer = undefined;
    store.profile.history.push({ ...store.profile.history[0], id: 'legacy', userId: undefined });
    values.set('flagora:v1', JSON.stringify(store));
    await act(async () => {
      renderer = create(createElement(MemoryRouter, null, createElement(StoreProvider, null, createElement(AuthProvider, null, createElement(Ranking)))));
    });
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('Lokal'))!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    assertRank(renderer!.root.findAllByType('li')[0], 1, false);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage); else Reflect.deleteProperty(globalThis, 'localStorage');
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument); else Reflect.deleteProperty(globalThis, 'document');
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
    await vite.close();
  }
});

it('records the player identity and drops it when the account changes mid-game', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { classList: { toggle: () => {} } } } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const vite = await createServer({
    configFile: false, envFile: false, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom',
    define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'), 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key') },
  });
  let renderer: ReactTestRenderer | undefined;
  try {
    const [{ default: Game }, { StoreProvider }, { AuthProvider }, { supabase }, { defaultStore }] = await Promise.all([
      vite.ssrLoadModule('/src/pages/Game.tsx'), vite.ssrLoadModule('/src/store/StoreContext.tsx'),
      vite.ssrLoadModule('/src/context/AuthContext.tsx'), vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/lib/storage.ts'),
    ]);
    Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), {
      setTimeout, clearTimeout, setInterval, clearInterval,
    }) });
    let changeSession: ((event: string, session: object) => void) | undefined;
    supabase.auth.getSession = async () => ({ data: { session: { user: { id: ids[0] } } }, error: null });
    supabase.auth.onAuthStateChange = (callback: typeof changeSession) => {
      changeSession = callback;
      return { data: { subscription: { unsubscribe: () => {} } } };
    };
    const store = defaultStore();
    store.settings.sound = false;
    values.set('flagora:v1', JSON.stringify(store));
    for (const changeAccount of [false, true]) {
      await act(async () => {
        renderer = create(createElement(MemoryRouter, null, createElement(StoreProvider, null, createElement(AuthProvider, null, createElement(Game)))));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      if (changeAccount) {
        await act(async () => changeSession!('SIGNED_IN', { user: { id: ids[1] } }));
        await act(async () => changeSession!('SIGNED_IN', { user: { id: ids[0] } }));
      }
      await act(async () => {
        renderer!.root.findAllByType('button').find((button) => button.children.some((child) => typeof child === 'string' && child.includes('Überspringen')))!.props.onClick();
        renderer!.root.findAllByType('button').find((button) => button.props['aria-label'] === 'Spiel beenden')!.props.onClick();
      });
      const saved = JSON.parse(values.get('flagora:v1')!);
      assert.equal(saved.profile.history[0].userId, changeAccount ? undefined : ids[0]);
      await act(async () => renderer!.unmount());
      renderer = undefined;
    }
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage); else Reflect.deleteProperty(globalThis, 'localStorage');
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument); else Reflect.deleteProperty(globalThis, 'document');
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
    await vite.close();
  }
});
