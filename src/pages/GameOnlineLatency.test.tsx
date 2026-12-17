import assert from 'node:assert/strict';
import { it } from 'node:test';
import { act, createElement } from 'react';
import TestRenderer from 'react-test-renderer';
import { createServer } from 'vite';

const USER = '123e4567-e89b-42d3-a456-426614174000';
const SESSION = '223e4567-e89b-42d3-a456-426614174000';
const FLAG = 'data:image/png;base64,iVBORw0KGgo=';
const question = (index: number) => ({ id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, flagData: FLAG, continent: 'EU' });
/**
 * framer-motion never finishes exit animations without a DOM, so AnimatePresence would keep the answer
 * panel forever. The stub renders the current children directly; timing logic is unaffected.
 */
const MOTION_STUB = `
import { createElement, forwardRef, Fragment } from 'react';
const omit = ({ initial, animate, exit, transition, layout, whileHover, whileTap, variants, ...rest }) => rest;
const tags = new Map();
export const motion = new Proxy({}, { get: (_, tag) => {
  if (!tags.has(tag)) tags.set(tag, forwardRef((props, ref) => createElement(tag, { ...omit(props), ref })));
  return tags.get(tag);
} });
export const AnimatePresence = ({ children }) => createElement(Fragment, null, children);
export const MotionConfig = ({ children }) => createElement(Fragment, null, children);
`;

const answerReply = (index: number, correct: boolean, score = correct ? 150 : 0) => Response.json({
  index, correct, gained: correct ? 150 : 0, score, combo: correct ? 1 : 0, bestCombo: correct ? 1 : 0, answerMs: 800,
  answerCountry: { de: 'Deutschland', en: 'Germany' },
});

interface Request { path: string; body: Record<string, unknown> | null; resolve: (response: Response | Promise<Response>) => void; answeredAt: number | null; uiText: string }

/**
 * Online rounds with slow and failing server answers: immediate feedback only where it is certain,
 * the server's result decides, no double answers, retries resend the same answer, the next question
 * is requested during the feedback, and the run is submitted only after the last answer settled.
 */
it('keeps online rounds responsive and consistent with delayed server answers', async () => {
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
    plugins: [{
      name: 'motion-stub',
      enforce: 'pre',
      resolveId: (id: string) => (id === 'framer-motion' ? '\0motion-stub' : null),
      load: (id: string) => (id === '\0motion-stub' ? MOTION_STUB : null),
    }],
    ssr: { noExternal: ['framer-motion'] },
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
    // Feedback and prefetch timers run 20 times faster; their order stays the same.
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      setTimeout: (callback: () => void, delay?: number) => setTimeout(callback, Math.ceil((delay ?? 0) / 20)),
      clearTimeout, setInterval, clearInterval,
      addEventListener: () => undefined, removeEventListener: () => undefined,
    } });
    assert.ok(supabase);
    features.accountXp = true;
    supabase.auth.getSession = async () => ({ data: { session: { access_token: 'token-a', user: { id: USER, is_anonymous: false } } }, error: null });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe: () => undefined } } });

    type Node = string | { children?: Node[] | null } | Node[] | null;
    const flatten = (node: Node): string => typeof node === 'string' ? node
      : Array.isArray(node) ? node.map(flatten).join(' ')
      : node?.children ? node.children.map(flatten).join('') : '';
    const text = () => (renderer ? flatten(renderer.toJSON() as Node) : '');
    const button = (label: string) => renderer!.root.findAllByType('button').find((candidate) =>
      candidate.children.some((child) => typeof child === 'string' && child.includes(label)));
    const settle = async () => {
      for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    };
    const waitFor = async (predicate: () => boolean, label: string) => {
      for (let i = 0; i < 300 && !predicate(); i += 1) await settle();
      assert.ok(predicate(), `${label}; text: ${text().slice(0, 400)}`);
    };
    const click = async (label: string) => {
      const target = button(label);
      assert.ok(target, `button ${label}`);
      await act(async () => { target!.props.onClick(); });
      await settle();
    };
    const type = async (value: string) => {
      const field = renderer!.root.findByProps({ 'aria-label': 'Antwort' });
      await act(async () => { field.props.onChange({ target: { value } }); });
      await act(async () => { renderer!.root.findByProps({ 'aria-label': 'Antwort' }).props.onKeyDown({ key: 'Enter', preventDefault: () => undefined }); });
    };

    let requests: Request[] = [];
    /** Returns the server reply for a request, or undefined to hold it until the test resolves it. */
    let route: (request: Request) => Response | Promise<Response> | undefined = () => undefined;
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const rawBody = init?.body ?? (input instanceof Request ? await input.clone().text() : null);
      let resolve!: (response: Response | Promise<Response>) => void;
      const reply = new Promise<Response>((done) => { resolve = done; });
      const request: Request = {
        path: url.pathname, body: rawBody ? JSON.parse(String(rawBody)) : null, answeredAt: null, uiText: text(),
        resolve: (response) => { request.answeredAt = Date.now(); resolve(response); },
      };
      requests.push(request);
      if (url.pathname === '/rest/v1/rpc/get_my_account_progress') return Response.json(null, { status: 404 });
      if (url.pathname === '/rest/v1/rpc/get_my_run_history') return Response.json([]);
      if (url.pathname === '/functions/v1/run-start') {
        const config = (request.body as { config: { mode: string } }).config;
        return Response.json({
          sessionId: SESSION, expiresAt: new Date(Date.now() + 3_600_000).toISOString(), config,
          questionCount: config.mode === 'time' ? null : 3, endsInMs: config.mode === 'time' ? 600 : null, question: question(0),
        });
      }
      const routed = route(request);
      if (routed !== undefined) request.resolve(routed);
      return reply;
    };
    const calls = (name: string) => requests.filter((request) => request.path === `/functions/v1/${name}`);
    const held = async (name: string, count: number) => {
      await waitFor(() => calls(name).length >= count, `${name} #${count}`);
      return calls(name)[count - 1];
    };

    const start = async (config: Record<string, unknown>) => {
      requests = [];
      const store = defaultStore();
      store.settings.sound = false;
      values.set('flagora:v1', JSON.stringify(store));
      function GameWhenReady() {
        const { loading } = useAuth();
        return loading ? null : createElement(Game);
      }
      await act(async () => {
        renderer = TestRenderer.create(createElement(StoreProvider, null, createElement(AuthProvider, null,
          createElement(AccountXpProvider, null, createElement(MemoryRouter, { initialEntries: [{ pathname: '/game', state: { config } }] },
            createElement(GameWhenReady))))));
      });
      await waitFor(() => text().includes('Frage 1 / 3') || text().includes('Frage 1'), 'round started');
    };
    const stop = async () => {
      await act(async () => renderer!.unmount());
      renderer = undefined;
    };
    const world = { mode: 'world', difficulty: 'hard', includeTerritories: false };

    // 1. Skipping is wrong for certain: feedback at once, the server's answer completes it.
    route = (request) => request.path.endsWith('run-next') ? Response.json({ index: request.body!.index, question: question(request.body!.index as number) }) : undefined;
    await start(world);
    await click('Überspringen');
    // The server reply is held: the feedback can only come from the client.
    await waitFor(() => /Übersprungen/.test(text()), 'shown before the server answered');
    assert.match(text(), /Richtig wäre: …/);
    assert.equal(calls('run-answer').length, 1);
    assert.equal(calls('run-next').length, 0, 'no next question before the answer is recorded');
    // "Weiter" before the confirmation waits for the server instead of skipping the answer.
    await click('Weiter');
    assert.match(text(), /Übersprungen/);
    assert.equal(calls('run-next').length, 0);
    (await held('run-answer', 1)).resolve(answerReply(0, false));
    await waitFor(() => text().includes('Frage 2 / 3'), 'moves on right after the confirmation');
    assert.equal(calls('run-next').length, 1);
    assert.deepEqual(calls('run-answer')[0].body, { sessionId: SESSION, index: 0, guessType: 'skip', guess: null });
    await stop();

    // 2. A possible answer waits for the server; double submits send one request; the next question is
    //    requested while the feedback is still shown and appears without a further request.
    route = () => undefined;
    await start(world);
    await type('Frankreich');
    await type('Frankreich');
    await click('Prüfen');
    await settle();
    assert.match(text(), /Antwort wird geprüft/);
    assert.doesNotMatch(text(), /Richtig!|Leider falsch/, 'no guess about a possible answer');
    assert.equal(calls('run-answer').length, 1, 'exactly one answer request');
    (await held('run-answer', 1)).resolve(answerReply(0, true));
    await waitFor(() => text().includes('Richtig! +150'), 'server result shown');
    const next = await held('run-next', 1);
    assert.match(next.uiText, /Richtig! \+150/, 'next question requested during the feedback');
    assert.deepEqual(next.body, { sessionId: SESSION, index: 1 });
    next.resolve(Response.json({ index: 1, question: question(1) }));
    await waitFor(() => text().includes('Frage 2 / 3'), 'prefetched question shown');
    assert.equal(calls('run-next').length, 1);
    assert.match(text(), /Punkte\s*150/);
    await stop();

    // 3. Data skew: the client thought the answer impossible, the server counts it as correct.
    await start(world);
    await type('Brasilien');
    await waitFor(() => /Leider falsch/.test(text()), 'certainly wrong: shown before the server answered');
    assert.equal(calls('run-answer')[0].answeredAt, null);
    (await held('run-answer', 1)).resolve(answerReply(0, true));
    await waitFor(() => text().includes('Richtig! +150'), 'server decides');
    await stop();

    // 4. Network failures: one automatic retry, then only the identical answer can be sent again.
    route = (request) => {
      if (request.path.endsWith('run-answer') && calls('run-answer').length <= 2) return Promise.reject(new TypeError('Failed to fetch'));
      if (request.path.endsWith('run-next')) return Response.json({ index: request.body!.index, question: question(request.body!.index as number) });
      return undefined;
    };
    await start(world);
    await type('Frankreich');
    await waitFor(() => text().includes('Die Antwort konnte nicht übermittelt werden.'), 'error shown');
    assert.equal(calls('run-answer').length, 2, 'one automatic retry');
    assert.equal(button('Überspringen')!.props.disabled, true, 'no different answer for this question');
    await type('Deutschland');
    await act(async () => { button('Überspringen')!.props.onClick(); });
    assert.equal(calls('run-answer').length, 2);
    await click('Antwort erneut senden');
    const retried = await held('run-answer', 3);
    assert.deepEqual(retried.body, calls('run-answer')[0].body, 'the retry resends the same answer');
    retried.resolve(answerReply(0, false));
    await waitFor(() => text().includes('Frage 2 / 3'), 'round continues after the retry');
    await stop();

    // 5. The next question fails twice (one automatic retry): "Weiter" asks again.
    route = (request) => {
      if (request.path.endsWith('run-answer')) return answerReply(request.body!.index as number, true);
      if (request.path.endsWith('run-next') && calls('run-next').length <= 2) return Response.json({ error: 'x' }, { status: 503 });
      if (request.path.endsWith('run-next')) return Response.json({ index: request.body!.index, question: question(request.body!.index as number) });
      return undefined;
    };
    await start(world);
    await type('Frankreich');
    await waitFor(() => text().includes('Die nächste Frage konnte nicht geladen werden'), 'next question error');
    assert.equal(calls('run-next').length, 2);
    await click('Weiter');
    await waitFor(() => text().includes('Frage 2 / 3'), 'loaded on request');
    assert.equal(calls('run-next').length, 3);
    await stop();

    // 6. Time Attack: the time runs out while an answer is in flight. The run is submitted only after
    //    the answer settled, so the server has every answer it accepted.
    route = (request) => request.path.endsWith('run-submit')
      ? Response.json({ verified: true, duplicate: false, result: { runId: SESSION, score: 150 }, xp: 9 })
      : undefined;
    await start({ mode: 'time', difficulty: 'medium', includeTerritories: false, duration: 60 });
    await type('Frankreich');
    const late = await held('run-answer', 1);
    await waitFor(() => /Runde beendet/.test(text()), 'time is up');
    await settle();
    assert.equal(calls('run-submit').length, 0, 'not submitted while the answer is in flight');
    assert.match(text(), /Konto-XP werden vom Server bestätigt/);
    late.resolve(answerReply(0, true));
    await waitFor(() => calls('run-submit').length === 1, 'submitted after the answer');
    assert.ok(calls('run-submit')[0] && late.answeredAt !== null);
    await waitFor(() => /\+9 Konto-XP/.test(text()), 'XP from the server');
    assert.match(text(), /150/, 'the late answer counts');
    await stop();

    // 7. Stale responses: quitting while the next question loads ignores the late reply.
    route = (request) => request.path.endsWith('run-answer') ? answerReply(0, true) : undefined;
    await start(world);
    await type('Frankreich');
    const pendingNext = await held('run-next', 1);
    await act(async () => { renderer!.root.findByProps({ 'aria-label': 'Spiel beenden' }).props.onClick(); });
    await waitFor(() => /Runde beendet/.test(text()), 'quit');
    pendingNext.resolve(Response.json({ index: 1, question: question(1) }));
    await settle();
    assert.match(text(), /Runde beendet/);
    assert.match(text(), /Nur vollständig gespielte Runden werden gewertet/);
    assert.equal(calls('run-submit').length, 0);
    await stop();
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
