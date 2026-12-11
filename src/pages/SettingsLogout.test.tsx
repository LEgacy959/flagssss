import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import TestRenderer from 'react-test-renderer';
import { createServer } from 'vite';

const USER_ID = '123e4567-e89b-42d3-a456-426614174000';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, String(value)),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
  };
}

function accessToken() {
  const payload = Buffer.from(JSON.stringify({
    sub: USER_ID,
    email: 'player@example.test',
    role: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString('base64url');
  return `eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.${payload}.c2lnbmF0dXJl`;
}

it('logs out from settings, returns home, and preserves local game data', async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalActEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  const storage = memoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { documentElement: { classList: { toggle: () => undefined } } },
  });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let gameData = '';
  let logoutScope: string | null = null;
  let logoutAttempts = 0;
  let finishLogout: ((response: Response) => void) | undefined;
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname === '/auth/v1/user') {
      return new Response(JSON.stringify({ id: USER_ID, email: 'player@example.test' }), {
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.pathname === '/auth/v1/logout') {
      logoutScope = url.searchParams.get('scope');
      logoutAttempts += 1;
      if (logoutAttempts > 1) return new Response(null, { status: 204 });
      return new Promise((resolve) => {
        finishLogout = resolve;
      });
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  };

  const vite = await createServer({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key'),
    },
  });

  let renderer: TestRenderer.ReactTestRenderer | undefined;
  try {
    const [{ supabase }, { AuthProvider }, { StoreProvider }, { default: SettingsPage }, router] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'),
      vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/store/StoreContext.tsx'),
      vite.ssrLoadModule('/src/pages/SettingsPage.tsx'),
      vite.ssrLoadModule('react-router-dom'),
    ]);
    const { defaultStore } = await vite.ssrLoadModule('/src/lib/storage.ts');
    const localStore = defaultStore();
    localStore.profile.xp = 42;
    gameData = JSON.stringify(localStore);
    storage.setItem('flagora:v1', gameData);
    assert.ok(supabase);
    const { data: sessionData, error: setSessionError } = await supabase.auth.setSession({ access_token: accessToken(), refresh_token: 'refresh-token' });
    assert.ifError(setSessionError);
    assert.equal(sessionData.session?.user.id, USER_ID);

    function CurrentPath() {
      return createElement('output', null, router.useLocation().pathname);
    }

    await act(async () => {
      renderer = TestRenderer.create(
        createElement(
          router.MemoryRouter,
          { initialEntries: ['/settings'], future: { v7_startTransition: true, v7_relativeSplatPath: true } },
          createElement(
            StoreProvider,
            null,
            createElement(
              AuthProvider,
              null,
              createElement(CurrentPath),
              createElement(
                router.Routes,
                null,
                createElement(router.Route, { path: '/settings', element: createElement(SettingsPage) }),
                createElement(router.Route, { path: '/', element: createElement('div') }),
              ),
            ),
          ),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    const logoutButton = renderer!.root.findAllByType('button').find((button) => button.children.includes('Abmelden'));
    assert.ok(logoutButton, `the authenticated settings page should show the logout button: ${JSON.stringify(renderer!.toJSON())}`);

    await act(async () => {
      logoutButton.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    assert.equal(logoutScope, 'local');
    const pendingButton = renderer!.root.findAllByType('button').find((button) => button.children.includes('Wird abgemeldet …'));
    assert.ok(pendingButton);
    assert.equal(pendingButton.props.disabled, true);

    await act(async () => {
      finishLogout!(new Response(JSON.stringify({ message: 'Failed to fetch' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      }));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    assert.match(renderer!.root.findByProps({ role: 'alert' }).children.join(''), /Verbindung zum Konto-Dienst ist fehlgeschlagen/);
    assert.equal(renderer!.root.findByType('output').children[0], '/settings');
    assert.equal((await supabase.auth.getSession()).data.session, null);

    await act(async () => {
      await supabase.auth.setSession({ access_token: accessToken(), refresh_token: 'refresh-token' });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    const retryButton = renderer!.root.findAllByType('button').find((button) => button.children.includes('Abmelden'));
    assert.ok(retryButton);

    await act(async () => {
      retryButton.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.equal(logoutAttempts, 2);

    assert.equal(renderer!.root.findByType('output').children[0], '/');
    assert.equal((await supabase.auth.getSession()).data.session, null);
    assert.equal(storage.getItem('flagora:v1'), gameData);
  } finally {
    if (renderer) {
      await act(async () => renderer!.unmount());
    }
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete (globalThis as { localStorage?: Storage }).localStorage;
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    if (originalActEnvironment === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
  }
});
