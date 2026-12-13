import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import TestRenderer from 'react-test-renderer';
import { createServer } from 'vite';

const USER = '123e4567-e89b-42d3-a456-426614174000';
const SESSION = '223e4567-e89b-42d3-a456-426614174000';
const FLAG = 'data:image/png;base64,iVBORw0KGgo=';
const question = (index: number) => ({ id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, flagData: FLAG, continent: 'EU' });

type Scenario = 'account-complete' | 'guest' | 'anonymous' | 'account-quit' | 'account-endless' | 'account-training' | 'account-run-over' | 'account-time';

/** Progress as get_my_account_progress returns it; the level is computed by the server. */
const serverProgress = (xp: number, achievements: { id: string; runId: string; unlockedAt: string }[]) => {
  let level = 1;
  let rest = xp;
  while (rest >= Math.round(100 * level ** 1.5)) { rest -= Math.round(100 * level ** 1.5); level += 1; }
  return {
    xp, level, levelXp: rest, levelNeed: Math.round(100 * level ** 1.5), xpToday: 0, xpDayLimit: 10000, xpRunLimit: 1500, games: 0, correct: 0, answers: 0, answerMs: 0,
    bestScore: 0, bestCombo: 0, perfectRuns: 0, dailyRuns: 0, dayStreak: 0, bestDayStreak: 0, lastPlayDate: null,
    dailyDoneToday: false, today: '2026-12-13', countries: [], modes: [], achievements,
  };
};

it('counts server-verified rounds of every mode for signed-in accounts and stores nothing locally', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalFetch = globalThis.fetch;
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, String(value)),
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
  let renderer: TestRenderer.ReactTestRenderer | undefined;
  try {
    const [{ supabase }, { AuthProvider, useAuth }, { AccountXpProvider }, { StoreProvider }, { default: Game },
      { defaultStore }, { MemoryRouter }, { features }] = await Promise.all([
      vite.ssrLoadModule('/src/lib/supabase.ts'), vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/context/AccountXpContext.tsx'), vite.ssrLoadModule('/src/store/StoreContext.tsx'),
      vite.ssrLoadModule('/src/pages/Game.tsx'), vite.ssrLoadModule('/src/lib/storage.ts'),
      vite.ssrLoadModule('react-router-dom'), vite.ssrLoadModule('/src/lib/features.ts'),
    ]);
    // The round advances by its own feedback timer; shorten it so 20 questions run quickly.
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      setTimeout: (callback: () => void, delay?: number) => setTimeout(callback, Math.min(delay ?? 0, 5)),
      clearTimeout, setInterval, clearInterval,
      addEventListener: () => undefined, removeEventListener: () => undefined,
    } });
    assert.ok(supabase);
    features.accountXp = true;

    type Node = string | { children?: Node[] | null } | Node[] | null;
    const flatten = (node: Node): string => typeof node === 'string' ? node
      : Array.isArray(node) ? node.map(flatten).join(' ')
      : node?.children ? node.children.map(flatten).join('') : '';
    const text = () => flatten(renderer!.toJSON() as Node);
    const button = (label: string) => renderer!.root.findAllByType('button').find((candidate) =>
      candidate.children.some((child) => typeof child === 'string' && child.includes(label)));
    const settle = async () => {
      for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    };
    let requestLog: () => string = () => '';
    const waitFor = async (predicate: () => boolean, label: string) => {
      for (let i = 0; i < 200 && !predicate(); i += 1) await settle();
      assert.ok(predicate(), `${label}; requests: ${requestLog()}; alerts: ${(text().match(/Die [^"]+versuche es erneut\./g) ?? []).join(' | ')}`);
    };
    const click = async (label: string) => {
      const target = button(label);
      assert.ok(target, `button ${label}`);
      await act(async () => { target!.props.onClick(); });
      await settle();
    };

    for (const scenario of ['account-complete', 'guest', 'anonymous', 'account-quit', 'account-endless', 'account-training', 'account-run-over', 'account-time'] as Scenario[]) {
      const store = defaultStore();
      store.settings.sound = false;
      // Old local XP must never be imported, shown or sent.
      values.set('flagora:v1', JSON.stringify({ ...store, profile: { ...store.profile, xp: 5000, title: 'Altlast' } }));
      const session = scenario === 'guest' ? null : {
        access_token: 'token-a', user: { id: USER, is_anonymous: scenario === 'anonymous' },
      };
      supabase.auth.getSession = async () => ({ data: { session }, error: null });
      supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe: () => undefined } } });

      let accountTotal = 100;
      let achievements: { id: string; runId: string; unlockedAt: string }[] = [];
      let score = 0;
      const endless = scenario === 'account-endless';
      const runOver = scenario === 'account-run-over';
      const timed = scenario === 'account-time';
      const stream = endless || runOver || timed;
      const requests: { path: string; body: unknown; authorization: string | null }[] = [];
      requestLog = () => requests.map((request) => request.path.split('/').pop()).join(',');
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        const rawBody = init?.body ?? (input instanceof Request ? await input.clone().text() : null);
        const body = rawBody ? JSON.parse(String(rawBody)) : null;
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        requests.push({ path: url.pathname, body, authorization: headers.get('authorization') });
        if (url.pathname === '/rest/v1/rpc/get_my_account_progress') return Response.json(serverProgress(accountTotal, achievements));
        if (url.pathname === '/rest/v1/rpc/get_my_run_history') return Response.json([]);
        if (url.pathname === '/functions/v1/run-start') {
          return Response.json({ sessionId: SESSION, expiresAt: new Date(Date.now() + 3_600_000).toISOString(), config: body.config, questionCount: stream ? null : 20, endsInMs: timed ? 1500 : null, question: question(0) });
        }
        if (url.pathname === '/functions/v1/run-answer') {
          // The server decides correctness and score; the client only displays them.
          const correct = body.index % 2 === 0;
          if (correct) score += 150;
          return Response.json({ index: body.index, correct, gained: correct ? 150 : 0, score, combo: correct ? 1 : 0, bestCombo: 1, answerMs: 1200, answerCountry: { de: 'Deutschland', en: 'Germany' } });
        }
        if (url.pathname === '/functions/v1/run-next') {
          // The server ended the run (e.g. lives out of sync): 409 with code run-over.
          if (runOver) return Response.json({ error: 'Die Runde ist beendet: Du hast keine Leben mehr.', code: 'run-over' }, { status: 409 });
          return Response.json({ index: body.index, question: question(body.index) });
        }
        if (url.pathname === '/functions/v1/run-submit') {
          const xp = endless ? 13 : runOver ? 7 : timed ? 5 : 442;
          accountTotal += xp;
          achievements = [{ id: 'first', runId: SESSION, unlockedAt: new Date().toISOString() }];
          return Response.json({ verified: true, duplicate: false, result: { runId: SESSION, score, correct: 10, totalQuestions: 20 }, xp });
        }
        return Response.json({ message: `unexpected ${url.pathname}` }, { status: 500 });
      };

      const config = endless
        ? { mode: 'endless', difficulty: 'medium', includeTerritories: false }
        : runOver
          ? { mode: 'survival', difficulty: 'medium', includeTerritories: false }
          : timed
            ? { mode: 'time', difficulty: 'medium', includeTerritories: false, duration: 60 }
            : scenario === 'account-training'
          ? { mode: 'world', difficulty: 'hard', includeTerritories: false, fixedIsos: ['de', 'fr'] }
          : { mode: 'world', difficulty: 'hard', includeTerritories: false };
      function GameWhenReady() {
        const { loading } = useAuth();
        return loading ? null : createElement(Game);
      }
      await act(async () => {
        renderer = TestRenderer.create(createElement(StoreProvider, null, createElement(AuthProvider, null,
          createElement(AccountXpProvider, null, createElement(MemoryRouter, { initialEntries: [{ pathname: '/game', state: { config } }] },
            createElement(GameWhenReady))))));
      });
      await settle();

      const online = scenario === 'account-complete' || scenario === 'account-quit';
      const count = (path: string) => requests.filter((request) => request.path === path).length;
      if (runOver || timed) {
        await waitFor(() => text().includes('Frage 1') && !!button('Überspringen'), `${scenario}: question 0`);
        await click('Überspringen');
        // Time Attack ends on the server clock (1.5 s left here), not after the full 60 s.
        for (let i = 0; i < 100 && !/Runde beendet/.test(text()); i += 1) {
          await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
        }
      } else if (endless) {
        // Endless has one life: a correct first answer, then a miss ends the round on its own.
        await waitFor(() => text().includes('Frage 1') && !!button('Überspringen'), 'endless: question 0');
        await click('Überspringen');
        await waitFor(() => text().includes('Frage 2') && !!button('Überspringen'), 'endless: question 1');
        await click('Überspringen');
      } else if (online) {
        const answers = scenario === 'account-complete' ? 20 : 1;
        for (let i = 0; i < answers; i += 1) {
          await waitFor(() => text().includes(`Frage ${i + 1} / 20`) && !!button('Überspringen'), `${scenario}: question ${i}`);
          await click('Überspringen');
          await waitFor(() => count('/functions/v1/run-answer') === i + 1, `${scenario}: answer ${i}`);
        }
        if (scenario === 'account-quit') {
          await waitFor(() => text().includes('Frage 2 / 20'), `${scenario}: next question`);
          await act(async () => { renderer!.root.findByProps({ 'aria-label': 'Spiel beenden' }).props.onClick(); });
        }
      } else {
        await click('Überspringen');
        await act(async () => { renderer!.root.findByProps({ 'aria-label': 'Spiel beenden' }).props.onClick(); });
      }
      await settle();
      await waitFor(() => /Runde beendet/.test(text()), `${scenario}: result`);

      const paths = requests.map((request) => request.path);
      const functionCalls = paths.filter((path) => path.startsWith('/functions/'));
      const output = text();
      assert.doesNotMatch(output, /5\.000|5000|Altlast/, `${scenario}: local XP must not appear`);
      assert.equal(paths.includes('/functions/v1/legacy-import'), false, scenario);

      if (scenario === 'account-complete') {
        await waitFor(() => /Level 3 ·/.test(text()), 'account XP shown');
        const done = text();
        assert.match(done, /\+442 Konto-XP/);
        assert.match(done, /Level 3 erreicht/);
        assert.match(done, /Erste Schritte/);
        assert.doesNotMatch(done, /Konto: |542/, 'no numeric account total');
        assert.match(done, /Level 3 · Bronze/);
        // 542 total: 100 (level 1) + 283 (level 2) reached, 159 of 520 in level 3.
        assert.match(done, /Noch 361 XP bis Level 4/);
        assert.equal(functionCalls.filter((path) => path === '/functions/v1/run-start').length, 1);
        assert.equal(functionCalls.filter((path) => path === '/functions/v1/run-answer').length, 20);
        assert.equal(functionCalls.filter((path) => path === '/functions/v1/run-next').length, 19);
        assert.equal(functionCalls.filter((path) => path === '/functions/v1/run-submit').length, 1);
        const submit = requests.find((request) => request.path === '/functions/v1/run-submit')!;
        assert.deepEqual(submit.body, { sessionId: SESSION });
        assert.equal(submit.authorization, 'Bearer token-a');
        const start = requests.find((request) => request.path === '/functions/v1/run-start')!.body as { config: Record<string, unknown> };
        assert.equal('xp' in start, false);
        assert.deepEqual(start.config, config);
        for (const request of requests.filter((item) => item.path === '/rest/v1/rpc/get_my_account_progress')) {
          assert.deepEqual(request.body ?? {}, {}, 'no local data is sent with the progress request');
        }
        assert.ok(paths.filter((path) => path === '/rest/v1/rpc/get_my_account_progress').length >= 2, 'progress is reloaded after the round');
      } else if (runOver) {
        await waitFor(() => /\+7 Konto-XP/.test(text()), 'run-over XP shown');
        assert.match(text(), /Du hast keine Leben mehr\. Gewertet werden die Antworten bis dahin\./);
        assert.equal(count('/functions/v1/run-submit'), 1, 'a run ended by the server is still submitted');
      } else if (timed) {
        await waitFor(() => /\+5 Konto-XP/.test(text()), 'time attack XP shown');
        assert.equal(count('/functions/v1/run-submit'), 1);
        assert.equal((requests.find((request) => request.path === '/functions/v1/run-start')!.body as { config: { duration: number } }).config.duration, 60);
      } else if (scenario === 'account-endless') {
        await waitFor(() => /\+13 Konto-XP/.test(text()), 'endless XP shown');
        assert.equal(count('/functions/v1/run-answer'), 2);
        assert.equal(count('/functions/v1/run-submit'), 1, 'a round without a fixed length is submitted when the last life is lost');
        assert.equal(count('/functions/v1/run-next'), 1, 'no further question after the last life');
      } else if (scenario === 'account-quit') {
        assert.equal(functionCalls.includes('/functions/v1/run-submit'), false);
        assert.match(output, /Nur vollständig gespielte Runden werden gewertet/);
        assert.doesNotMatch(output, /\+442/);
      } else {
        assert.deepEqual(functionCalls, [], `${scenario}: local round without server calls`);
        assert.match(output, /XP sind für diese Runde nicht verfügbar/);
        assert.match(output, scenario === 'account-training' ? /Trainingsrunden werden nicht gewertet/ : /nur mit einem angemeldeten Konto/);
        if (scenario !== 'account-training') {
          assert.equal(paths.includes('/rest/v1/rpc/get_my_account_progress'), false, `${scenario}: no progress lookup`);
        }
      }
      const saved = JSON.parse(values.get('flagora:v1')!);
      // Old local progress stays untouched in this browser, but is never shown, sent or extended.
      assert.equal(paths.some((path) => path.includes('legacy')), false, `${scenario}: local XP not uploaded`);
      assert.equal(saved.profile.history.length, 0, `${scenario}: no local statistics recorded`);
      assert.equal(saved.profile.xp, 5000, `${scenario}: old local data not modified`);
      await act(async () => renderer!.unmount());
      renderer = undefined;
    }
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    await vite.close();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalAct === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
  }
});
