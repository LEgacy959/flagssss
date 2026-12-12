import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createServer } from 'vite';

it('gates anonymous accounts and submits typed answers with the signed-in account', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const calls: { path: string; body: string; authorization: string }[] = [];
  const now = Date.now();
  const duel = {
    id: 'duel-1', status: 'running', is_challenger: false, opponent_id: 'friend-1', opponent_name: 'Alice',
    duration: 60, region: 'EU', created_at: new Date(now - 10000).toISOString(),
    starts_at: new Date(now - 1000).toISOString(), ends_at: new Date(now + 60000).toISOString(),
    server_now: new Date(now).toISOString(), my_score: 0, opponent_score: 0, question_index: 0, flag: 'de', result: null,
  };
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
    calls.push({ path: url.pathname, body: String(init?.body ?? ''), authorization: headers.get('authorization') ?? '' });
    if (url.pathname.endsWith('/friend_duel_state')) return Response.json(duel);
    if (url.pathname.endsWith('/friend_duel_answer')) {
      duel.my_score = 1;
      duel.question_index = 1;
      duel.flag = 'fr';
      return Response.json('incorrect');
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
    const [{ supabase }, { AuthProvider }, { default: Duels }, { features }] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/pages/Duels.tsx'), vite.ssrLoadModule('/src/lib/features.ts'),
    ]);
    features.friendsBackend = true;
    let session: { user: { id: string; is_anonymous: boolean }; access_token: string } | null = null;
    let emit: ((event: string, value: typeof session) => void) | undefined;
    supabase.auth.getSession = async () => ({ data: { session }, error: null });
    supabase.auth.onAuthStateChange = (callback: typeof emit) => {
      emit = callback;
      return { data: { subscription: { unsubscribe: () => undefined } } };
    };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setInterval, clearInterval } });
    await act(async () => {
      renderer = create(createElement(MemoryRouter, { initialEntries: ['/duels/duel-1'] },
        createElement(AuthProvider, null, createElement(Routes, null,
          createElement(Route, { path: '/duels/:duelId', element: createElement(Duels) })))));
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /Anmelden oder registrieren/);
    await act(async () => {
      session = { user: { id: 'user-1', is_anonymous: true }, access_token: 'guest' };
      emit!('SIGNED_IN', session);
    });
    assert.equal(calls.length, 0);
    await act(async () => {
      session = { user: { id: 'user-1', is_anonymous: false }, access_token: 'token' };
      emit!('SIGNED_IN', session);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /Alice/);
    assert.match(renderer!.root.findByType('img').props.src, /\/de\.png$/);
    await act(async () => {
      renderer!.root.findByProps({ id: 'duel-answer' }).props.onChange({ target: { value: 'Deut' } });
    });
    assert.equal(renderer!.root.findByProps({ id: 'duel-answer' }).props['aria-expanded'], true);
    assert.match(renderer!.root.findByType('img').props.src, /\/de\.png$/);
    assert.equal(renderer!.root.findByProps({ role: 'listbox' }).findAllByType('img').length, 0);
    const option = renderer!.root.findAllByProps({ role: 'option' }).find((item) => item.findByType('button').children.includes('Deutschland'));
    assert.ok(option);
    await act(async () => {
      option!.findByType('button').props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const answer = calls.find((call) => call.path.endsWith('/friend_duel_answer'));
    assert.equal(answer?.authorization, 'Bearer token');
    assert.deepEqual(JSON.parse(answer!.body), { p_id: 'duel-1', p_index: 0, p_answer: 'deutschland' });
    assert.match(JSON.stringify(renderer!.toJSON()), /Leider falsch\./);
    assert.equal(renderer!.root.findAllByProps({ role: 'option' }).length, 0);
    assert.match(renderer!.root.findByType('img').props.src, /\/fr\.png$/);
    await act(async () => {
      renderer!.root.findByProps({ id: 'duel-answer' }).props.onFocus();
    });
    assert.equal(renderer!.root.findAllByProps({ role: 'option' }).length, 0);
    await act(async () => {
      renderer!.root.findByProps({ id: 'duel-answer' }).props.onChange({ target: { value: 'Deut' } });
    });
    await act(async () => {
      renderer!.root.findByProps({ id: 'duel-answer' }).props.onKeyDown({ key: 'ArrowUp', preventDefault: () => undefined });
    });
    const count = renderer!.root.findAllByProps({ role: 'option' }).length;
    assert.equal(renderer!.root.findByProps({ id: 'duel-answer' }).props['aria-activedescendant'], `duel-suggestion-${count - 1}`);
    await act(async () => {
      renderer!.root.findByProps({ id: 'duel-answer' }).props.onKeyDown({ key: 'ArrowDown', preventDefault: () => undefined });
    });
    assert.equal(renderer!.root.findByProps({ id: 'duel-answer' }).props['aria-activedescendant'], 'duel-suggestion-0');
    await act(async () => {
      renderer!.root.findByType('form').props.onSubmit({ preventDefault: () => undefined });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.deepEqual(JSON.parse(calls.filter((call) => call.path.endsWith('/friend_duel_answer'))[1].body),
      { p_id: 'duel-1', p_index: 1, p_answer: 'deutschland' });
    assert.ok(calls.filter((call) => call.path.endsWith('/friend_duel_state')).length >= 2);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});

it('releases the challenger input after navigation and keeps it editable during an answer', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let resolveAnswer: ((response: Response) => void) | undefined;
  const now = Date.now();
  const state = {
    id: 'duel-1', status: 'running', is_challenger: true, opponent_id: 'friend-1', opponent_name: 'Alice',
    duration: 60, region: 'EU', created_at: new Date(now - 10000).toISOString(),
    starts_at: new Date(now - 1000).toISOString(), ends_at: new Date(now + 60000).toISOString(),
    server_now: new Date(now).toISOString(), my_score: 0, opponent_score: 0, question_index: 0, flag: 'de', result: null,
  };
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname.endsWith('/friend_list')) return Response.json([{ user_id: 'friend-1', username: 'Alice', avatar_key: 'indigo', avatar_path: null, relationship: 'friends' }]);
    if (url.pathname.endsWith('/friend_duel_list')) return Response.json([]);
    if (url.pathname.endsWith('/friend_duel_create')) return Response.json('duel-1');
    if (url.pathname.endsWith('/friend_duel_state')) return Response.json(state);
    if (url.pathname.endsWith('/friend_duel_answer')) return new Promise((resolve) => { resolveAnswer = resolve; });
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
    const [{ supabase }, { AuthProvider }, { default: Duels }, { features }] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/pages/Duels.tsx'), vite.ssrLoadModule('/src/lib/features.ts'),
    ]);
    features.friendsBackend = true;
    const session = { user: { id: 'user-1', is_anonymous: false }, access_token: 'token' };
    supabase.auth.getSession = async () => ({ data: { session }, error: null });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe: () => undefined } } });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setInterval, clearInterval } });
    await act(async () => {
      renderer = create(createElement(MemoryRouter, { initialEntries: ['/duels?friend=friend-1'] },
        createElement(AuthProvider, null, createElement(Routes, null,
          createElement(Route, { path: '/duels', element: createElement(Duels) }),
          createElement(Route, { path: '/duels/:duelId', element: createElement(Duels) })))));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    await act(async () => {
      renderer!.root.findByType('form').props.onSubmit({ preventDefault: () => undefined });
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    const input = renderer!.root.findByProps({ id: 'duel-answer' });
    assert.notEqual(input.props.disabled, true);
    await act(async () => { input.props.onChange({ target: { value: 'Deutschland' } }); });
    assert.ok(renderer!.root.findAllByProps({ role: 'option' }).length > 0);
    await act(async () => {
      renderer!.root.findByType('form').props.onSubmit({ preventDefault: () => undefined });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.ok(resolveAnswer);
    assert.notEqual(renderer!.root.findByProps({ id: 'duel-answer' }).props.disabled, true);
    assert.equal(renderer!.root.findAllByProps({ role: 'option' }).length, 0);
    assert.match(renderer!.root.findByType('img').props.src, /\/de\.png$/);
    await act(async () => {
      renderer!.root.findByProps({ id: 'duel-answer' }).props.onFocus();
    });
    assert.equal(renderer!.root.findAllByProps({ role: 'option' }).length, 0);
    await act(async () => { renderer!.root.findByProps({ id: 'duel-answer' }).props.onChange({ target: { value: 'Frankreich' } }); });
    assert.equal(renderer!.root.findAllByProps({ role: 'option' }).length, 0);
    await act(async () => {
      resolveAnswer!(Response.json('incorrect'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.equal(renderer!.root.findByProps({ id: 'duel-answer' }).props.value, 'Frankreich');
    assert.equal(renderer!.root.findAllByProps({ role: 'option' }).length, 0);
    assert.match(renderer!.root.findByType('img').props.src, /\/de\.png$/);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});
