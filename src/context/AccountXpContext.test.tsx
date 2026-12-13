import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createServer } from 'vite';

const USER_A = '123e4567-e89b-42d3-a456-426614174000';
const USER_B = '223e4567-e89b-42d3-a456-426614174000';

it('shows only the current regular account XP, level, progress and rank, never for guests or other accounts', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalFetch = globalThis.fetch;
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    documentElement: { classList: { toggle: () => undefined } },
    addEventListener: () => undefined, removeEventListener: () => undefined,
  } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const vite = await createServer({
    configFile: false, envFile: false, logLevel: 'silent', optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true }, appType: 'custom',
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key'),
    },
  });
  let renderer: ReactTestRenderer | undefined;
  try {
    const [{ supabase }, { AuthProvider }, { AccountXpProvider }, { StoreProvider }, { defaultStore }, { Layout }, { default: Home }, { features }] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/context/AccountXpContext.tsx'), vite.ssrLoadModule('/src/store/StoreContext.tsx'),
      vite.ssrLoadModule('/src/lib/storage.ts'), vite.ssrLoadModule('/src/components/Layout.tsx'),
      vite.ssrLoadModule('/src/pages/Home.tsx'), vite.ssrLoadModule('/src/lib/features.ts'),
    ]);
    features.accountXp = true;
    features.friendsBackend = false;

    const store = defaultStore();
    // Old local XP must never be shown as account XP.
    values.set('flagora:v1', JSON.stringify({ ...store, profile: { ...store.profile, xp: 5000, title: 'Altlast' } }));

    type Session = { access_token: string; user: { id: string; is_anonymous: boolean } } | null;
    const sessionA: Session = { access_token: 'token-a', user: { id: USER_A, is_anonymous: false } };
    const sessionB: Session = { access_token: 'token-b', user: { id: USER_B, is_anonymous: false } };
    const anonymous: Session = { access_token: 'token-anon', user: { id: USER_A, is_anonymous: true } };
    let current: Session = sessionA;
    let emit: ((event: string, session: Session) => void) | undefined;
    supabase.auth.getSession = async () => ({ data: { session: current }, error: null });
    supabase.auth.onAuthStateChange = (callback: typeof emit) => {
      emit = callback;
      return { data: { subscription: { unsubscribe: () => undefined } } };
    };

    /** Progress as get_my_account_progress returns it; the level is computed by the server. */
    const serverProgress = (xp: number) => {
      let level = 1;
      let rest = xp;
      while (rest >= Math.round(100 * level ** 1.5)) { rest -= Math.round(100 * level ** 1.5); level += 1; }
      return {
        xp, level, levelXp: rest, levelNeed: Math.round(100 * level ** 1.5), xpToday: 0, xpDayLimit: 10000, xpRunLimit: 1500, games: 1, correct: 1, answers: 1, answerMs: 1000,
        bestScore: 100, bestCombo: 1, perfectRuns: 0, dailyRuns: 0, dayStreak: 1, bestDayStreak: 1, lastPlayDate: '2026-12-13',
        dailyDoneToday: false, today: '2026-12-13', countries: [], modes: [], achievements: [],
      };
    };
    // Server totals per token; a token can be held back to simulate slow responses.
    const totals: Record<string, number> = { 'token-a': 100, 'token-b': 7 };
    const held = new Map<string, (response: Response) => void>();
    const hold = new Set<string>();
    let failing = false;
    const lookups: { token: string; body: unknown }[] = [];
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      const token = (headers.get('authorization') ?? '').replace('Bearer ', '');
      if (url.pathname === '/rest/v1/rpc/get_my_run_history') return failing ? Response.json({ message: 'database unavailable' }, { status: 503 }) : Response.json([]);
      if (url.pathname !== '/rest/v1/rpc/get_my_account_progress') return Response.json({ message: 'unexpected' }, { status: 500 });
      lookups.push({ token, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (failing) return Response.json({ message: 'database unavailable' }, { status: 503 });
      if (hold.has(token)) return new Promise<Response>((resolve) => held.set(token, resolve));
      return Response.json(serverProgress(totals[token]));
    };

    type Node = string | { children?: Node[] | null } | Node[] | null;
    const flatten = (node: Node): string => typeof node === 'string' ? node
      : Array.isArray(node) ? node.map(flatten).join(' ')
      : node?.children ? node.children.map(flatten).join('') : '';
    const text = () => flatten(renderer!.toJSON() as Node);
    const settle = async () => {
      for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    };
    const switchTo = async (session: Session) => {
      current = session;
      await act(async () => { emit!(session ? 'SIGNED_IN' : 'SIGNED_OUT', session); });
      await settle();
    };

    await act(async () => {
      renderer = create(createElement(MemoryRouter, null,
        createElement(StoreProvider, null, createElement(AuthProvider, null, createElement(AccountXpProvider, null,
          createElement(Routes, null, createElement(Route, { element: createElement(Layout) },
            createElement(Route, { path: '/', element: createElement(Home) }))))))));
    });
    await settle();

    // Account A: 100 XP = level 2, 0 of 283 XP into level 2, rank Bronze.
    assert.match(text(), /Level 2 · Bronze/);
    assert.match(text(), /Noch 283 XP bis Level 3/);
    assert.doesNotMatch(text(), /\d Konto-XP|100 XP/, 'no numeric account total');
    assert.doesNotMatch(text(), /5\.000|5000|Altlast/);
    assert.ok(lookups.every((lookup) => lookup.body === null || Object.keys(lookup.body as object).length === 0), 'no local data is sent');

    // Switch to B while B's total is still loading: A's XP must disappear immediately.
    hold.add('token-b');
    await switchTo(sessionB);
    assert.doesNotMatch(text(), /Level 2 ·|Noch 283 XP/);
    assert.match(text(), /Konto-XP werden geladen …/);
    await act(async () => { held.get('token-b')!(Response.json(serverProgress(totals['token-b']))); });
    hold.delete('token-b');
    await settle();
    assert.match(text(), /Level 1 · Bronze/);
    assert.match(text(), /Noch 93 XP bis Level 2/);

    // A slow response for A that arrives after switching back to B is ignored.
    hold.add('token-a');
    await switchTo(sessionA);
    await switchTo(sessionB);
    totals['token-a'] = 999;
    await act(async () => { held.get('token-a')!(Response.json(serverProgress(999))); });
    hold.delete('token-a');
    await settle();
    assert.match(text(), /Noch 93 XP bis Level 2/);
    assert.doesNotMatch(text(), /999|Level [2-9] ·/);

    // Logout and anonymous sessions: no account XP, no level, no lookup.
    for (const session of [null, anonymous]) {
      const before = lookups.length;
      await switchTo(session);
      assert.doesNotMatch(text(), /Konto-XP ·|Level \d/, `${session ? 'anonymous' : 'signed out'}: no account level`);
      assert.match(text(), /Für Konto-XP anmelden/);
      assert.equal(lookups.length, before, 'no XP lookup for guests');
    }

    // Server error: no total, no level from any other source.
    failing = true;
    await switchTo(sessionA);
    assert.match(text(), /Konto-XP nicht verfügbar/);
    assert.doesNotMatch(text(), /Level \d|999|5000/);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});
