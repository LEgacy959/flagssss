import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

it('shows a disabled preview without backend requests for all account states', async () => {
  const originalFetch = globalThis.fetch;
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    throw new Error('The friends preview must not access the backend');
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
    assert.equal(features.friendsBackend, false);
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
    for (const next of [null, { user: { id: 'anonymous', is_anonymous: true }, access_token: 'anonymous-token' }, { user: { id: 'registered', is_anonymous: false }, access_token: 'registered-token' }]) {
      await act(async () => {
        session = next;
        emit!('SIGNED_IN', session);
      });
      assert.match(JSON.stringify(renderer!.toJSON()), /noch nicht verfügbar/);
      if (!next || next.user.is_anonymous) assert.match(JSON.stringify(renderer!.toJSON()), /Anmelden oder registrieren/);
      else assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /Anmelden oder registrieren/);
      for (const label of ['Anfragen', 'Nutzer suchen', 'Freunde']) {
        await act(async () => {
          renderer!.root.findAllByType('button').find((button) => button.props.role === 'tab' && button.children.includes(label))!.props.onClick();
        });
        if (label === 'Nutzer suchen') {
          assert.equal(renderer!.root.findByProps({ id: 'friend-search-preview' }).props.disabled, true);
          assert.equal(renderer!.root.findAllByType('button').find((button) => button.children.includes(' Suchen'))!.props.disabled, true);
        }
      }
    }
    features.friendsBackend = true;
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.props.role === 'tab' && button.children.includes('Nutzer suchen'))!.props.onClick();
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /noch nicht eingerichtet/);
    assert.equal(renderer!.root.findByProps({ id: 'friend-search-preview' }).props.disabled, true);
    assert.equal(requests, 0);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});
