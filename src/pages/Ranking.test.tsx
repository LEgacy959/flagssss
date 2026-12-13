import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { createServer, type ViteDevServer } from 'vite';

const USER_A = '123e4567-e89b-42d3-a456-426614174000';
const USER_B = '223e4567-e89b-42d3-a456-426614174000';

type Node = string | { children?: Node[] | null } | Node[] | null;
const flatten = (node: Node): string => typeof node === 'string' ? node
  : Array.isArray(node) ? node.map(flatten).join(' ')
  : node?.children ? node.children.map(flatten).join('') : '';

async function viteServer(env: Record<string, string>) {
  return createServer({
    configFile: false, envFile: false, logLevel: 'silent', optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true }, appType: 'custom',
    define: Object.fromEntries(Object.entries(env).map(([key, value]) => [`import.meta.env.${key}`, JSON.stringify(value)])),
  });
}

function installBrowserStubs(values: Map<string, string>) {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    documentElement: { classList: { toggle: () => undefined } },
    addEventListener: () => undefined, removeEventListener: () => undefined,
  } });
}

it('computes the UTC week partition like the server (Monday start)', async () => {
  const vite = await viteServer({});
  try {
    const { utcWeekKey } = await vite.ssrLoadModule('/src/services/leaderboardService.ts');
    assert.equal(utcWeekKey(new Date('2026-12-13T23:30:00Z')), '2026-12-07');
    assert.equal(utcWeekKey(new Date('2026-12-14T00:00:00Z')), '2026-12-14');
    assert.equal(utcWeekKey(new Date('2027-01-01T12:00:00Z')), '2026-12-28');
  } finally {
    await vite.close();
  }
});

it('shows an error state instead of a local leaderboard without Supabase', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  installBrowserStubs(new Map());
  const vite = await viteServer({ VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' });
  let renderer: ReactTestRenderer | undefined;
  try {
    const [{ AuthProvider }, { default: Ranking }] = await Promise.all([
      vite.ssrLoadModule('/src/context/AuthContext.tsx'), vite.ssrLoadModule('/src/pages/Ranking.tsx'),
    ]);
    await act(async () => {
      renderer = create(createElement(MemoryRouter, null, createElement(AuthProvider, null, createElement(Ranking))));
    });
    const text = flatten(renderer!.toJSON() as Node);
    assert.match(text, /Rangliste nicht verfügbar/);
    assert.match(text, /ohne Online-Verbindung nicht verfügbar/);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    await vite.close();
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete (globalThis as { document?: unknown }).document;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});

it('loads the leaderboard only from the cloud RPCs, per account, with pagination, categories, empty and error states', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalFetch = globalThis.fetch;
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const values = new Map<string, string>();
  installBrowserStubs(values);
  let vite: ViteDevServer | undefined;
  let renderer: ReactTestRenderer | undefined;
  try {
    vite = await viteServer({ VITE_SUPABASE_URL: 'https://example.test', VITE_SUPABASE_ANON_KEY: 'anon-test-key' });
    const [{ supabase }, { AuthProvider }, { StoreProvider }, { defaultStore }, { default: Ranking }, { utcWeekKey }, { utcDayKey }] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/store/StoreContext.tsx'), vite.ssrLoadModule('/src/lib/storage.ts'),
      vite.ssrLoadModule('/src/pages/Ranking.tsx'), vite.ssrLoadModule('/src/services/leaderboardService.ts'),
      vite.ssrLoadModule('/src/lib/storage.ts'),
    ]);

    // A local history with a high score must never appear in the cloud ranking.
    const store = defaultStore();
    values.set('flagora:v1', JSON.stringify({ ...store, profile: { ...store.profile, name: 'LokalerHeld', history: [{
      id: 'local-1', date: new Date().toISOString(), mode: 'world', difficulty: 'hard', score: 999999, correct: 20, wrong: 0,
      total: 20, bestCombo: 20, durationMs: 1000, player: 'LokalerHeld', countries: [],
    }] } }));

    type Session = { access_token: string; user: { id: string; is_anonymous: boolean } } | null;
    const sessionA: Session = { access_token: 'token-a', user: { id: USER_A, is_anonymous: false } };
    const sessionB: Session = { access_token: 'token-b', user: { id: USER_B, is_anonymous: false } };
    const guest: Session = { access_token: 'token-guest', user: { id: USER_A, is_anonymous: true } };
    let current: Session = null;
    let emit: ((event: string, session: Session) => void) | undefined;
    supabase.auth.getSession = async () => ({ data: { session: current }, error: null });
    supabase.auth.onAuthStateChange = (callback: typeof emit) => {
      emit = callback;
      return { data: { subscription: { unsubscribe: () => undefined } } };
    };

    const row = (rank: number, name: string, me = false) => ({
      rank, user_id: `00000000-0000-4000-8000-${String(rank).padStart(12, '0')}`, username: name, avatar_key: 'indigo', avatar_path: null,
      best_score: 1000 - rank, total_points: 5000 - rank, games_played: 3, accuracy: 0.75, is_me: me,
    });
    const requests: { path: string; token: string; body: Record<string, unknown> }[] = [];
    const held: { token: string; path: string; resolve: (response: Response) => void }[] = [];
    const hold = new Set<string>();
    let failing = false;
    let empty = false;
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      const token = (headers.get('authorization') ?? '').replace('Bearer ', '');
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
      requests.push({ path: url.pathname, token, body });
      if (failing) return Response.json({ message: 'database unavailable' }, { status: 503 });
      if (hold.has(token)) return new Promise<Response>((resolve) => held.push({ token, path: url.pathname, resolve }));
      if (url.pathname === '/rest/v1/rpc/get_cloud_leaderboard') {
        if (empty) return Response.json([]);
        const offset = Number(body.p_offset);
        const prefix = token === 'token-b' ? 'bea' : 'ali';
        const count = offset === 0 ? 25 : 3;
        return Response.json(Array.from({ length: count }, (_, i) => row(offset + i + 1, `${prefix}${offset + i + 1}`, token === 'token-a' && offset + i + 1 === 2)));
      }
      if (url.pathname === '/rest/v1/rpc/get_my_cloud_leaderboard_rank') {
        if (empty) return Response.json([]);
        return Response.json([{ rank: 2, best_score: 998, total_points: 4998, games_played: 3, accuracy: 0.75 }]);
      }
      return Response.json({ message: `unexpected ${url.pathname}` }, { status: 500 });
    };

    const text = () => flatten(renderer!.toJSON() as Node);
    const settle = async () => {
      for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    };
    const switchTo = async (session: Session) => {
      current = session;
      await act(async () => { emit!(session ? 'SIGNED_IN' : 'SIGNED_OUT', session); });
      await settle();
    };
    const click = async (label: RegExp) => {
      const button = renderer!.root.findAll((node: ReactTestInstance) => node.type === 'button'
        && label.test(flatten(node.children as unknown as Node))).at(0);
      assert.ok(button, `button ${label}`);
      await act(async () => { button.props.onClick(); });
      await settle();
    };
    const rpcs = () => requests.filter((request) => request.path.startsWith('/rest/v1/rpc/'));

    await act(async () => {
      renderer = create(createElement(MemoryRouter, null,
        createElement(StoreProvider, null, createElement(AuthProvider, null, createElement(Ranking)))));
    });
    await settle();

    // Signed out: sign-in prompt, no request, no local fallback.
    assert.match(text(), /Anmelden, um die Rangliste zu sehen/);
    assert.equal(rpcs().length, 0);
    assert.doesNotMatch(text(), /LokalerHeld|999/);

    // Guest (anonymous) session: same prompt, no request.
    await switchTo(guest);
    assert.match(text(), /Anmelden, um die Rangliste zu sehen/);
    assert.equal(rpcs().length, 0);

    // Account A: overall partition from the cloud RPCs only.
    await switchTo(sessionA);
    assert.match(text(), /ali1/);
    assert.match(text(), /ali2 \(Du\)/);
    assert.match(text(), /#2 · 4\.998 Punkte/);
    assert.doesNotMatch(text(), /LokalerHeld|999\.999/);
    const first = rpcs().filter((request) => request.path.endsWith('get_cloud_leaderboard'));
    assert.deepEqual(first.map((request) => request.body), [{ p_scope: 'overall', p_scope_key: '', p_limit: 25, p_offset: 0 }]);
    assert.ok(rpcs().every((request) => request.token === 'token-a'));
    assert.ok(rpcs().every((request) => !('p_search' in request.body)), 'no username search');
    assert.ok(requests.every((request) => request.path.startsWith('/rest/v1/rpc/get_cloud_leaderboard') || request.path.startsWith('/rest/v1/rpc/get_my_cloud_leaderboard_rank')),
      'no other data source');

    // Pagination appends the next page.
    await click(/Mehr laden/);
    assert.match(text(), /ali28/);
    assert.deepEqual(rpcs().filter((request) => request.path.endsWith('get_cloud_leaderboard')).at(-1)!.body.p_offset, 25);
    assert.doesNotMatch(text(), /Mehr laden/);

    // Categories map to server partitions.
    await click(/^Woche$/);
    assert.deepEqual(rpcs().at(-2)!.body, { p_scope: 'weekly', p_scope_key: utcWeekKey(), p_limit: 25, p_offset: 0 });
    await click(/^Daily$/);
    assert.deepEqual(rpcs().at(-2)!.body, { p_scope: 'daily', p_scope_key: utcDayKey(), p_limit: 25, p_offset: 0 });
    await click(/^Kontinent$/);
    assert.deepEqual(rpcs().at(-2)!.body, { p_scope: 'continent', p_scope_key: 'EU', p_limit: 25, p_offset: 0 });
    await click(/^Asien$/);
    assert.deepEqual(rpcs().at(-2)!.body, { p_scope: 'continent', p_scope_key: 'AS', p_limit: 25, p_offset: 0 });
    assert.match(text(), /Bestwert/);

    // Empty partition.
    empty = true;
    await click(/^Gesamt$/);
    assert.match(text(), /Noch keine gewerteten Ergebnisse/);
    assert.match(text(), /Noch nicht gewertet/);
    empty = false;

    // Server unreachable: error state with retry, never local data.
    failing = true;
    await click(/^Woche$/);
    assert.match(text(), /Die Rangliste konnte nicht geladen werden/);
    assert.doesNotMatch(text(), /LokalerHeld|ali1/);
    failing = false;
    await click(/Erneut versuchen/);
    assert.match(text(), /ali1/);

    // Account switch: A's slow response arriving after the switch to B is ignored.
    hold.add('token-a');
    await click(/^Gesamt$/);
    await switchTo(sessionB);
    assert.match(text(), /bea1/);
    await act(async () => {
      assert.equal(held.length, 2, 'page and rank of A were held');
      for (const { path, resolve } of held) {
        resolve(Response.json(path.endsWith('get_cloud_leaderboard') ? [row(1, 'stale-a', true)] : [{ rank: 77, best_score: 1, total_points: 1, games_played: 1, accuracy: 1 }]));
      }
    });
    hold.delete('token-a');
    await settle();
    assert.doesNotMatch(text(), /stale-a|ali\d|#77/);
    assert.match(text(), /bea1/);

    // Sign out clears the ranking immediately.
    await switchTo(null);
    assert.match(text(), /Anmelden, um die Rangliste zu sehen/);
    assert.doesNotMatch(text(), /bea1/);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    await vite?.close();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete (globalThis as { document?: unknown }).document;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});
