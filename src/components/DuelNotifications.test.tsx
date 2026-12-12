import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createServer } from 'vite';

it('shows, dismisses and handles incoming duels across navigation and realtime updates', async () => {
  const originals = new Map(['window', 'document', 'localStorage', 'sessionStorage'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const originalFetch = globalThis.fetch;
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const now = new Date().toISOString();
  const duel = (id: string, name: string, isChallenger = false) => ({
    id, status: 'pending', is_challenger: isChallenger, opponent_id: 'friend', opponent_name: name,
    duration: 60, region: 'EU', created_at: now, starts_at: null, ends_at: null, server_now: now,
    my_score: 0, opponent_score: 0, question_index: 0, flag: null, result: null,
  });
  let duels = [duel('a', 'Alice'), duel('b', 'Bob'), duel('outgoing', 'Clara', true)];
  let failAction = false;
  let notify: (() => void) | undefined;
  let removed = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname.endsWith('/friend_duel_list')) return Response.json(duels);
    if (url.pathname.endsWith('/friend_duel_action')) {
      if (failAction) return Response.json('unavailable');
      const body = JSON.parse(String(init?.body)) as { p_id: string };
      duels = duels.filter((item) => item.id !== body.p_id);
      return Response.json('ok');
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  };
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
    const [{ supabase }, { AuthProvider }, { StoreProvider }, { Layout }, { features }] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/store/StoreContext.tsx'), vite.ssrLoadModule('/src/components/Layout.tsx'),
      vite.ssrLoadModule('/src/lib/features.ts'),
    ]);
    Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), { setInterval, clearInterval, setTimeout, clearTimeout }) });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { classList: { toggle: () => undefined } } } });
    features.friendsBackend = true;
    const session = { user: { id: 'user-1', is_anonymous: false }, access_token: 'token' };
    supabase.auth.getSession = async () => ({ data: { session }, error: null });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe: () => undefined } } });
    const channel = {
      on: (_type: string, filter: { filter: string }, callback: () => void) => {
        assert.equal(filter.filter, 'user_id=eq.user-1');
        notify = callback;
        return channel;
      },
      subscribe: (callback: (status: string) => void) => { callback('SUBSCRIBED'); return channel; },
    };
    supabase.channel = () => channel;
    supabase.removeChannel = async () => { removed += 1; return 'ok'; };
    const mount = () => createElement(MemoryRouter, { initialEntries: ['/'] },
      createElement(StoreProvider, null, createElement(AuthProvider, null, createElement(Routes, null,
        createElement(Route, { element: createElement(Layout) },
          createElement(Route, { path: '/', element: createElement('p', null, 'Startseite') }),
          createElement(Route, { path: '/duels/:duelId', element: createElement('p', null, 'Duellseite') }))))));
    const wait = () => new Promise((resolve) => setTimeout(resolve, 30));
    const click = async (label: string) => act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes(label))!.props.onClick();
      await wait();
    });
    await act(async () => { renderer = create(mount()); await wait(); });
    assert.match(JSON.stringify(renderer!.toJSON()), /Alice.*1v1-Duell/);
    assert.equal(renderer!.root.findAllByProps({ 'aria-label': 'Offene Duelleinladung' }).length, 1);
    assert.equal(renderer!.root.findAllByType('a').filter((link) => link.props['aria-label'] === 'Freunde – offene Duelleinladung').length, 1);
    await act(async () => { renderer!.root.findByProps({ 'aria-label': 'Einladung schließen' }).props.onClick(); });
    assert.match(JSON.stringify(renderer!.toJSON()), /Bob.*1v1-Duell/);
    await act(async () => { notify!(); notify!(); await wait(); });
    assert.equal(renderer!.root.findAllByProps({ 'aria-label': 'Einladung schließen' }).length, 1);
    failAction = true;
    await click('Ablehnen');
    assert.match(JSON.stringify(renderer!.toJSON()), /Duellaktion fehlgeschlagen/);
    failAction = false;
    await click('Ablehnen');
    assert.equal(renderer!.root.findAllByProps({ 'aria-label': 'Einladung schließen' }).length, 0);
    assert.equal(renderer!.root.findAllByProps({ 'aria-label': 'Offene Duelleinladung' }).length, 1);
    duels.unshift(duel('c', 'Diana'));
    await act(async () => { notify!(); await wait(); });
    assert.match(JSON.stringify(renderer!.toJSON()), /Diana.*1v1-Duell/);
    await click('Annehmen');
    assert.match(JSON.stringify(renderer!.toJSON()), /Duellseite/);
    await act(async () => { renderer!.unmount(); renderer = create(mount()); await wait(); });
    assert.equal(renderer!.root.findAllByProps({ 'aria-label': 'Einladung schließen' }).length, 0);
    assert.equal(renderer!.root.findAllByProps({ 'aria-label': 'Offene Duelleinladung' }).length, 1);
    duels = duels.filter((item) => item.id !== 'a');
    await act(async () => { notify!(); await wait(); });
    assert.equal(renderer!.root.findAllByProps({ 'aria-label': 'Offene Duelleinladung' }).length, 0);
    const expiring = duel('expiring', 'Eva');
    expiring.created_at = new Date(Date.now() - 119900).toISOString();
    expiring.server_now = new Date().toISOString();
    duels.unshift(expiring);
    await act(async () => { notify!(); await wait(); });
    assert.equal(renderer!.root.findAllByProps({ 'aria-label': 'Offene Duelleinladung' }).length, 1);
    await act(async () => {
      duels = duels.filter((item) => item.id !== 'expiring');
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    assert.equal(renderer!.root.findAllByProps({ 'aria-label': 'Offene Duelleinladung' }).length, 0);
    assert.ok(removed >= 1);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    await vite.close();
    globalThis.fetch = originalFetch;
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});
