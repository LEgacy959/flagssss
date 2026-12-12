import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const A = '123e4567-e89b-42d3-a456-426614174000';
const B = '223e4567-e89b-42d3-a456-426614174000';
const target = '323e4567-e89b-42d3-a456-426614174000';

it('gates guests, ignores stale account results, and sends actions with the initiating account token', async () => {
  const originalFetch = globalThis.fetch;
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let finishA: ((response: Response) => void) | undefined;
  let failList = false;
  let mutationResult = 'ok';
  let searchLimited = false;
  let blockedProfile = false;
  const requests: { path: string; authorization: string; body: string }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
    const authorization = headers.get('authorization') ?? '';
    requests.push({ path: url.pathname, authorization, body: String(init?.body ?? '') });
    if (url.pathname.endsWith('/friend_list')) {
      if (authorization === 'Bearer token-a') return new Promise((resolve) => { finishA = resolve; });
      if (failList) return Response.json({ message: 'Datenbank nicht erreichbar' }, { status: 500 });
      if (blockedProfile) return Response.json([{ user_id: target, username: 'Blockiertes Profil', avatar_key: 'indigo', avatar_path: null, relationship: 'blocked' }]);
      return Response.json([]);
    }
    if (url.pathname.endsWith('/friend_search')) {
      if (searchLimited) return Response.json([{ user_id: null, username: null, avatar_key: null, avatar_path: null, relationship: 'rate_limited' }]);
      return Response.json([{ user_id: target, username: 'clara', avatar_key: 'indigo', avatar_path: null, relationship: 'none' }]);
    }
    if (url.pathname.endsWith('/friend_mutate')) {
      if (mutationResult === 'ok' && JSON.parse(String(init?.body)).p_action === 'unblock') blockedProfile = false;
      return Response.json(mutationResult);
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
    const [{ supabase }, { AuthProvider }, { default: Friends }, { features }] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/pages/Friends.tsx'), vite.ssrLoadModule('/src/lib/features.ts'),
    ]);
    features.friendsBackend = true;
    assert.ok(supabase);
    let session: { user: { id: string; is_anonymous: boolean }; access_token: string } | null = null;
    let emit: ((event: string, value: typeof session) => void) | undefined;
    supabase.auth.getSession = async () => ({ data: { session }, error: null });
    supabase.auth.onAuthStateChange = (callback: typeof emit) => {
      emit = callback;
      return { data: { subscription: { unsubscribe: () => undefined } } };
    };
    await act(async () => {
      renderer = create(createElement(MemoryRouter, null, createElement(AuthProvider, null, createElement(Friends))));
    });

    assert.match(JSON.stringify(renderer!.toJSON()), /Anmelden oder registrieren/);
    assert.equal(requests.length, 0);
    await act(async () => {
      session = { user: { id: A, is_anonymous: true }, access_token: 'anonymous-token' };
      emit!('SIGNED_IN', session);
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /Anmelden oder registrieren/);
    assert.equal(requests.length, 0);
    await act(async () => {
      session = { user: { id: A, is_anonymous: false }, access_token: 'token-a' };
      emit!('SIGNED_IN', session);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.ok(finishA);
    await act(async () => {
      session = { user: { id: B, is_anonymous: false }, access_token: 'token-b' };
      emit!('SIGNED_IN', session);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await act(async () => {
      finishA!(Response.json([{ user_id: target, username: 'stale', avatar_key: 'indigo', avatar_path: null, relationship: 'friends' }]));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /stale/);
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('Nutzer suchen'))!.props.onClick();
    });
    await act(async () => {
      renderer!.root.findByProps({ id: 'friend-search' }).props.onChange({ target: { value: 'Clara' } });
    });
    await act(async () => {
      renderer!.root.findByType('form').props.onSubmit({ preventDefault: () => undefined });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /clara/);
    assert.equal(requests.find((request) => request.path.endsWith('/friend_search'))?.body, '{"p_username":"clara"}');
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('Anfrage senden'))!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const mutation = requests.find((request) => request.path.endsWith('/friend_mutate'));
    assert.equal(mutation?.authorization, 'Bearer token-b');
    assert.deepEqual(JSON.parse(mutation!.body), { p_action: 'send', p_target: target });
    mutationResult = 'rate_limited';
    await act(async () => {
      renderer!.root.findByType('form').props.onSubmit({ preventDefault: () => undefined });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('Anfrage senden'))!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /Zu viele Aktionen/);
    searchLimited = true;
    await act(async () => {
      renderer!.root.findByType('form').props.onSubmit({ preventDefault: () => undefined });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /Zu viele Suchanfragen/);
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /clara/);
    failList = true;
    await act(async () => {
      session = { user: { id: target, is_anonymous: false }, access_token: 'token-c' };
      emit!('SIGNED_IN', session);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /Datenbank nicht erreichbar/);
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /Du hast noch keine Freunde/);
    failList = false;
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('Erneut laden'))!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /Du hast noch keine Freunde/);
    mutationResult = 'ok';
    blockedProfile = true;
    await act(async () => {
      session = { user: { id: B, is_anonymous: false }, access_token: 'token-b' };
      emit!('SIGNED_IN', session);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /Blockiertes Profil/);
    assert.equal(renderer!.root.findAllByType('a').filter((link) => link.props.href === `/players/${target}`).length, 0);
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('Blockierung aufheben'))!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /Blockiertes Profil/);
    assert.ok(requests.some((request) => request.path.endsWith('/friend_mutate') && JSON.parse(request.body).p_action === 'unblock'));
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});

it('refreshes incoming requests, outgoing requests and friendships after actions', async () => {
  const originalFetch = globalThis.fetch;
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let rows = [
    { user_id: 'incoming-1', username: 'Alice', avatar_key: 'indigo', avatar_path: null, relationship: 'incoming' },
    { user_id: 'incoming-2', username: 'Bella', avatar_key: 'indigo', avatar_path: null, relationship: 'incoming' },
    { user_id: 'outgoing-1', username: 'Clara', avatar_key: 'indigo', avatar_path: null, relationship: 'outgoing' },
  ];
  const actions: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname.endsWith('/friend_list')) return Response.json(rows);
    if (url.pathname.endsWith('/friend_mutate')) {
      const { p_action, p_target } = JSON.parse(String(init?.body)) as { p_action: string; p_target: string };
      actions.push(p_action);
      if (p_action === 'accept') rows = rows.map((row) => row.user_id === p_target ? { ...row, relationship: 'friends' } : row);
      else rows = rows.filter((row) => row.user_id !== p_target);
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
    const [{ supabase }, { AuthProvider }, { default: Friends }, { features }] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/pages/Friends.tsx'), vite.ssrLoadModule('/src/lib/features.ts'),
    ]);
    features.friendsBackend = true;
    const session = { user: { id: A, is_anonymous: false }, access_token: 'token-a' };
    supabase.auth.getSession = async () => ({ data: { session }, error: null });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe: () => undefined } } });
    await act(async () => {
      renderer = create(createElement(MemoryRouter, null, createElement(AuthProvider, null, createElement(Friends))));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('Anfragen'))!.props.onClick();
    });
    const perform = async (username: string, label: string) => {
      const row = renderer!.root.findAllByType('li').find((item) =>
        item.findAll((node) => (node.type === 'a' || node.type === 'span') && node.children.includes(username)).length > 0);
      assert.ok(row);
      await act(async () => {
        row.findAllByType('button').find((button) => button.children.includes(label))!.props.onClick();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    };
    await perform('Alice', 'Annehmen');
    await perform('Bella', 'Ablehnen');
    await perform('Clara', 'Zurückziehen');
    assert.match(JSON.stringify(renderer!.toJSON()), /Keine eingehenden Anfragen/);
    assert.match(JSON.stringify(renderer!.toJSON()), /Keine ausgehenden Anfragen/);
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('Freunde'))!.props.onClick();
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /Alice/);
    assert.ok(renderer!.root.findAllByType('a').some((link) => link.children.includes('Alice')));
    await perform('Alice', 'Entfernen');
    assert.match(JSON.stringify(renderer!.toJSON()), /Du hast noch keine Freunde/);
    assert.deepEqual(actions, ['accept', 'decline', 'cancel', 'remove']);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});

it('shows a disabled preview without backend requests for guests, anonymous and registered accounts', async () => {
  const originalFetch = globalThis.fetch;
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    throw new Error('The disabled friends preview must not access the backend');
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
    const [{ supabase }, { AuthProvider }, { default: Friends }, { features }, friendsService] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/pages/Friends.tsx'), vite.ssrLoadModule('/src/lib/features.ts'),
      vite.ssrLoadModule('/src/services/friendsService.ts'),
    ]);
    features.friendsBackend = false;
    assert.equal(features.friendsBackend, false);
    const signal = new AbortController().signal;
    await assert.rejects(friendsService.listFriends(B, signal), /noch nicht verfügbar/);
    await assert.rejects(friendsService.searchFriends(B, 'clara', signal), /noch nicht verfügbar/);
    await assert.rejects(friendsService.changeFriend(B, target, 'send', signal), /noch nicht verfügbar/);
    let session: { user: { id: string; is_anonymous: boolean }; access_token: string } | null = null;
    let emit: ((event: string, value: typeof session) => void) | undefined;
    supabase.auth.getSession = async () => ({ data: { session }, error: null });
    supabase.auth.onAuthStateChange = (callback: typeof emit) => {
      emit = callback;
      return { data: { subscription: { unsubscribe: () => undefined } } };
    };
    await act(async () => {
      renderer = create(createElement(MemoryRouter, null, createElement(AuthProvider, null, createElement(Friends))));
    });
    for (const next of [null, { user: { id: A, is_anonymous: true }, access_token: 'anonymous-token' }, { user: { id: B, is_anonymous: false }, access_token: 'token-b' }]) {
      await act(async () => {
        session = next;
        emit!('SIGNED_IN', session);
      });
      assert.match(JSON.stringify(renderer!.toJSON()), /noch nicht verfügbar/);
      if (!next || next.user.is_anonymous) assert.match(JSON.stringify(renderer!.toJSON()), /Anmelden oder registrieren/);
      for (const label of ['Anfragen', 'Nutzer suchen', 'Freunde']) {
        await act(async () => {
          renderer!.root.findAllByType('button').find((button) => button.props.role === 'tab' && button.children.includes(label))!.props.onClick();
        });
        if (label === 'Nutzer suchen') {
          assert.equal(renderer!.root.findByProps({ id: 'friend-search-preview' }).props.disabled, true);
          assert.equal(renderer!.root.findAllByType('button').filter((button) => button.props.disabled).length, 1);
        }
      }
    }
    assert.equal(requests, 0);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});
