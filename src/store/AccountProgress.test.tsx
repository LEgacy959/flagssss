import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import TestRenderer from 'react-test-renderer';
import { createServer } from 'vite';

const USER_A = '123e4567-e89b-42d3-a456-426614174000';
const USER_B = '223e4567-e89b-42d3-a456-426614174000';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, String(value)),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
  };
}

function accessToken(userId: string) {
  const payload = Buffer.from(JSON.stringify({
    sub: userId,
    email: `${userId === USER_A ? 'a' : 'b'}@example.test`,
    role: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString('base64url');
  return `eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.${payload}.c2lnbmF0dXJl`;
}

function tokenUserId(input: RequestInfo | URL, init?: RequestInit) {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const authorization = headers.get('authorization') ?? '';
  const token = authorization.replace(/^Bearer\s+/i, '');
  const encoded = token.split('.')[1];
  if (!encoded) return null;
  return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')).sub as string;
}

it('isolates cloud progress by user, preserves guests, reloads accounts, and ignores stale loads', async () => {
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

  const accounts = new Map<string, { progress: any; revision: number }>();
  const remoteA = {
    version: 1,
    settings: { sound: true, animations: true, lang: 'de', difficulty: 'medium', includeTerritories: false },
    profile: {
      name: 'Spieler A', xp: 5000, title: 'Neuling',
      totals: { questions: 0, correct: 0, wrong: 0, bestStreak: 0, bestScore: 0, timeSum: 0, timeCount: 0 },
      perContinent: { EU: { correct: 0, wrong: 0 }, AS: { correct: 0, wrong: 0 }, AF: { correct: 0, wrong: 0 }, NA: { correct: 0, wrong: 0 }, SA: { correct: 0, wrong: 0 }, OC: { correct: 0, wrong: 0 } },
      perCountry: {}, perMode: {}, bests: {}, history: [], achievements: [], dayStreak: 0, lastPlayedDay: '', mistakes: [],
    },
  };
  accounts.set(USER_A, { progress: remoteA, revision: 3 });
  const guestStore = { ...remoteA, profile: { ...remoteA.profile, name: 'Gast', xp: 321 } };
  storage.setItem('flagora:v1', JSON.stringify(guestStore));

  let delayUserId: string | null = null;
  let signalDelayedLoad: (() => void) | null = null;
  let finishDelayedLoad: ((response: Response) => void) | null = null;
  let failNextSave = true;
  let legacyImportRequests = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const requestUserId = tokenUserId(input, init);
    if (url.pathname === '/auth/v1/user') {
      return new Response(JSON.stringify({
        id: requestUserId,
        email: `${requestUserId === USER_A ? 'a' : 'b'}@example.test`,
      }), { headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
    if (url.pathname === '/rest/v1/rpc/load_my_account_progress') {
      const body = JSON.parse(String(init?.body)) as { p_user_id: string };
      if (body.p_user_id !== requestUserId) {
        return new Response(JSON.stringify({ code: '42501', message: 'account_progress_user_mismatch' }), { status: 403 });
      }
      if (requestUserId === delayUserId) {
        signalDelayedLoad?.();
        return new Promise((resolve) => {
          finishDelayedLoad = resolve;
        });
      }
      const row = accounts.get(requestUserId ?? '');
      return new Response(JSON.stringify(row ? { progress: row.progress, revision: row.revision } : null), {
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.pathname === '/rest/v1/rpc/save_my_account_progress') {
      const body = JSON.parse(String(init?.body)) as { p_user_id: string; p_progress: any; p_expected_revision: number };
      if (body.p_user_id !== requestUserId) {
        return new Response(JSON.stringify({ code: '42501', message: 'account_progress_user_mismatch' }), { status: 403 });
      }
      if (failNextSave) {
        failNextSave = false;
        return new Response(JSON.stringify({ code: '503', message: 'temporarily unavailable' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      const current = accounts.get(body.p_user_id);
      if ((current?.revision ?? 0) !== body.p_expected_revision) {
        if (current && body.p_expected_revision < current.revision
          && JSON.stringify(current.progress) === JSON.stringify(body.p_progress)) {
          return new Response(JSON.stringify(current.revision), { headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ code: '40001', message: 'account_progress_conflict' }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        });
      }
      const revision = (current?.revision ?? 0) + 1;
      accounts.set(body.p_user_id, { progress: body.p_progress, revision });
      return new Response(JSON.stringify(revision), { headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname === '/functions/v1/legacy-import') legacyImportRequests += 1;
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
    const [{ supabase }, { AuthProvider, useAuth }, { StoreProvider, useStore }, { CloudSyncProvider }, { defaultStore }, { saveMyAccountProgress }] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'),
      vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/store/StoreContext.tsx'),
      vite.ssrLoadModule('/src/context/CloudSyncContext.tsx'),
      vite.ssrLoadModule('/src/lib/storage.ts'),
      vite.ssrLoadModule('/src/services/accountProgressService.ts'),
    ]);

    function Probe() {
      const { user } = useAuth();
      const { store, loading, syncStatus, setName, retrySync } = useStore();
      return createElement('div', null,
        createElement('output', null, loading ? 'loading' : `${user?.id ?? 'guest'}:${store.profile.xp}:${store.profile.name}:${syncStatus}`),
        createElement('button', { onClick: () => setName('B saved') }, 'rename'),
        createElement('button', { onClick: () => setName('B saved') }, 'conflict'),
        createElement('button', { onClick: retrySync }, 'retry'),
      );
    }

    const mount = () => TestRenderer.create(
      createElement(
        AuthProvider,
        null,
        createElement(
          StoreProvider,
          null,
          createElement(CloudSyncProvider, null, createElement(Probe)),
        ),
      ),
    );
    const output = () => renderer!.root.findByType('output').children.join('');
    const waitFor = async (matches: () => boolean) => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (matches()) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.fail(`Timed out waiting for state; current output: ${output()}`);
    };
    const session = (userId: string) => supabase.auth.setSession({ access_token: accessToken(userId), refresh_token: `refresh-${userId}` });

    assert.ok(supabase);
    await session(USER_A);
    await act(async () => {
      renderer = mount();
    });
    assert.ok(renderer!.toJSON(), `Expected a mounted account inspector, got ${JSON.stringify(renderer!.toJSON())}`);
    await waitFor(() => output().startsWith(`${USER_A}:5000:`));

    await act(async () => {
      await supabase.auth.signOut({ scope: 'local' });
    });
    await waitFor(() => output().startsWith('guest:321:'));
    assert.deepEqual(accounts.get(USER_A)?.progress.profile.xp, 5000);

    await act(async () => {
      await session(USER_B);
    });
    await waitFor(() => output().startsWith(`${USER_B}:0:`));
    assert.equal(accounts.has(USER_B), false);
    assert.equal(legacyImportRequests, 0);

    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('rename'))!.props.onClick();
    });
    await waitFor(() => output().includes(':B saved:failed'));
    assert.equal(accounts.has(USER_B), false);
    assert.equal(storage.getItem(`flagora:v1:account:${USER_B}`) !== null, true);

    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('retry'))!.props.onClick();
    });
    await waitFor(() => output().includes(':B saved:synced'));
    assert.equal(accounts.get(USER_B)?.progress.profile.name, 'B saved');

    const bProgress = accounts.get(USER_B)!;
    accounts.set(USER_B, {
      progress: { ...bProgress.progress, settings: { ...bProgress.progress.settings, sound: false } },
      revision: bProgress.revision + 1,
    });
    await act(async () => {
      renderer!.root.findAllByType('button').find((button) => button.children.includes('conflict'))!.props.onClick();
    });
    await waitFor(() => output().includes(':B saved:conflict'));
    assert.equal(accounts.get(USER_B)?.progress.settings.sound, false);
    assert.equal(
      await saveMyAccountProgress(USER_B, accounts.get(USER_B)!.progress, accounts.get(USER_B)!.revision - 1),
      accounts.get(USER_B)!.revision,
    );

    delayUserId = USER_A;
    let delayedStarted!: () => void;
    const started = new Promise<void>((resolve) => { delayedStarted = resolve; });
    signalDelayedLoad = delayedStarted;
    await act(async () => {
      await session(USER_A);
    });
    await waitFor(() => finishDelayedLoad !== null);
    assert.equal(output(), 'loading');
    await started;
    await act(async () => {
      await session(USER_B);
    });
    await waitFor(() => output().startsWith(`${USER_B}:0:B saved:conflict`));
    finishDelayedLoad!(new Response(JSON.stringify({ progress: remoteA, revision: 3 }), {
      headers: { 'content-type': 'application/json' },
    }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.ok(output().startsWith(`${USER_B}:0:B saved:`));

    delayUserId = null;
    await act(async () => {
      await session(USER_A);
    });
    await waitFor(() => output().startsWith(`${USER_A}:5000:`));
    assert.equal(legacyImportRequests, 0);

    await act(async () => {
      renderer!.unmount();
      renderer = mount();
    });
    await waitFor(() => output().startsWith(`${USER_A}:5000:`));
    await assert.rejects(
      saveMyAccountProgress(USER_B, defaultStore(), 0),
      (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '42501',
    );
    assert.equal(accounts.get(USER_A)?.progress.profile.xp, 5000);
    assert.equal(accounts.get(USER_B)?.progress.profile.name, 'B saved');
    assert.equal(JSON.parse(storage.getItem('flagora:v1')!).profile.xp, 321);
    assert.equal(legacyImportRequests, 0);
  } finally {
    if (renderer) {
      await act(async () => renderer!.unmount());
    }
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    if (originalActEnvironment === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
  }
});
