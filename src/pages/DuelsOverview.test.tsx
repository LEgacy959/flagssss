import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import { create, ReactTestInstance, ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createServer } from 'vite';

const FRIEND_ID = '123e4567-e89b-42d3-a456-426614174001';

it('shows the duel overview from real duel data and runs invitation actions with the signed-in account', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const now = Date.now();
  const iso = (offset: number) => new Date(now + offset).toISOString();
  const base = {
    is_challenger: true, opponent_id: FRIEND_ID, opponent_name: 'Alice', duration: 60, region: 'EU', created_at: iso(-60000),
    server_now: iso(0), question_index: 0, flag: null,
  };
  const duels = [
    { ...base, id: 'running-1', status: 'running', starts_at: iso(-30000), ends_at: iso(30000), my_score: 4, opponent_score: 3, result: null },
    { ...base, id: 'invite-1', status: 'pending', is_challenger: false, starts_at: null, ends_at: null, my_score: 0, opponent_score: 0, result: null },
    { ...base, id: 'done-1', status: 'finished', starts_at: iso(-200000), ends_at: iso(-140000), my_score: 7, opponent_score: 2, result: 'won' },
  ];
  const calls: { path: string; body: string; authorization: string }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
    calls.push({ path: url.pathname, body: String(init?.body ?? ''), authorization: headers.get('authorization') ?? '' });
    if (url.pathname.endsWith('/friend_duel_list')) return Response.json(duels);
    if (url.pathname.endsWith('/friend_list')) {
      return Response.json([{ user_id: FRIEND_ID, username: 'Alice', avatar_key: 'sky', avatar_path: null, relationship: 'friends' }]);
    }
    if (url.pathname.endsWith('/friend_duel_action')) return Response.json('ok');
    if (url.pathname.endsWith('/friend_duel_state')) return Response.json({ ...duels[1], status: 'running', starts_at: iso(3000), ends_at: iso(63000) });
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
  const text = () => JSON.stringify(renderer!.toJSON());
  const buttonWith = (label: string) => renderer!.root.findAll((node: ReactTestInstance) => node.type === 'button' && node.findAll((child) => child.children.some((item) => typeof item === 'string' && item.includes(label))).length > 0);
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
  try {
    const [{ supabase }, { AuthProvider }, { default: Duels }, { features }] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/pages/Duels.tsx'), vite.ssrLoadModule('/src/lib/features.ts'),
    ]);
    features.friendsBackend = true;
    const session = { user: { id: 'user-1', is_anonymous: false }, access_token: 'token' };
    supabase.auth.getSession = async () => ({ data: { session }, error: null });
    supabase.auth.onAuthStateChange = (callback: (event: string, value: typeof session) => void) => {
      queueMicrotask(() => callback('SIGNED_IN', session));
      return { data: { subscription: { unsubscribe: () => undefined } } };
    };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setInterval, clearInterval, setTimeout, clearTimeout } });

    await act(async () => {
      renderer = create(createElement(MemoryRouter, { initialEntries: ['/duels'] },
        createElement(AuthProvider, null, createElement(Routes, null,
          createElement(Route, { path: '/duels', element: createElement(Duels) }),
          createElement(Route, { path: '/duels/:duelId', element: createElement(Duels) })))));
    });
    await settle();
    await settle();

    // Balance and tab counts come from the duel list only.
    assert.match(text(), /Duelle gespielt/);
    const stats = renderer!.root.findByProps({ 'aria-label': 'Duellbilanz' });
    assert.deepEqual(stats.findAll((node) => node.type === 'span' && String(node.props.className ?? '').includes('text-3xl')).map((node) => node.children.join('')), ['1', '1', '0']);
    // The running duel is the one being played: a resume banner, not a tab.
    const tabs = renderer!.root.findAllByProps({ role: 'tab' });
    assert.equal(tabs.length, 2, 'only invitations and finished duels are tabs');
    assert.equal(text().includes('Aktive Duelle'), false);
    assert.deepEqual(tabs.map((tab) => tab.props['aria-selected']), [true, false]);
    const playing = renderer!.root.findByProps({ 'aria-labelledby': 'duel-playing-title' });
    assert.ok(playing.findByProps({ 'aria-label': 'Du 4, Alice 3' }));
    assert.ok(JSON.stringify(playing.findAllByType('a').map((link) => link.props.href)).includes('/duels/running-1'));

    await act(async () => { tabs[1].props.onClick(); });
    assert.match(text(), /Gewonnen/);

    await act(async () => { tabs[0].props.onClick(); });
    assert.match(text(), /Einladung erhalten/);
    const accept = buttonWith('Annehmen')[0];
    assert.ok(accept, 'a received invitation can be accepted from the overview');
    await act(async () => { accept.props.onClick(); });
    await settle();
    const action = calls.find((call) => call.path.endsWith('/friend_duel_action'));
    assert.equal(action?.authorization, 'Bearer token');
    assert.deepEqual(JSON.parse(action!.body), { p_id: 'invite-1', p_action: 'accept' });
    await settle();
    assert.ok(calls.some((call) => call.path.endsWith('/friend_duel_state')), 'accepting opens the duel');
  } finally {
    act(() => renderer?.unmount());
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete (globalThis as { window?: unknown }).window;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});

it('opens the challenge form for a new duel and for a random friend', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname.endsWith('/friend_duel_list')) return Response.json([]);
    if (url.pathname.endsWith('/friend_list')) {
      return Response.json([{ user_id: FRIEND_ID, username: 'Alice', avatar_key: 'sky', avatar_path: null, relationship: 'friends' }]);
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
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
  try {
    const [{ supabase }, { AuthProvider }, { default: Duels }, { features }] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/pages/Duels.tsx'), vite.ssrLoadModule('/src/lib/features.ts'),
    ]);
    features.friendsBackend = true;
    const session = { user: { id: 'user-1', is_anonymous: false }, access_token: 'token' };
    supabase.auth.getSession = async () => ({ data: { session }, error: null });
    supabase.auth.onAuthStateChange = (callback: (event: string, value: typeof session) => void) => {
      queueMicrotask(() => callback('SIGNED_IN', session));
      return { data: { subscription: { unsubscribe: () => undefined } } };
    };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setInterval, clearInterval, setTimeout, clearTimeout } });
    await act(async () => {
      renderer = create(createElement(MemoryRouter, { initialEntries: ['/duels'] },
        createElement(AuthProvider, null, createElement(Routes, null, createElement(Route, { path: '/duels', element: createElement(Duels) })))));
    });
    await settle();
    await settle();

    assert.match(JSON.stringify(renderer!.toJSON()), /Keine offenen Einladungen/);
    assert.equal(renderer!.root.findAllByProps({ id: 'new-duel' }).length, 0);
    const random = renderer!.root.findByProps({ 'aria-label': 'Zufallsduell vorbereiten' });
    assert.equal(random.props.disabled, false);
    await act(async () => { random.props.onClick(); });
    const form = renderer!.root.findByProps({ id: 'new-duel' });
    assert.equal(form.findAllByType('select')[0].props.value, FRIEND_ID, 'the random duel preselects a real friend');

    await act(async () => { renderer!.root.findByProps({ 'aria-label': 'Neues Duell schließen' }).props.onClick(); });
    assert.equal(renderer!.root.findAllByProps({ id: 'new-duel' }).length, 0);
    const start = renderer!.root.findByProps({ 'aria-controls': 'new-duel' });
    await act(async () => { start.props.onClick(); });
    assert.equal(renderer!.root.findAllByProps({ id: 'new-duel' }).length, 1);
  } finally {
    act(() => renderer?.unmount());
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete (globalThis as { window?: unknown }).window;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});
