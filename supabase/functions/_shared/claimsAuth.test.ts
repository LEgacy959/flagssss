import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const RUN_ID = '33333333-3333-4333-8333-333333333333';
const KID = 'test-signing-key';
const HANDLER_URL = 'https://handlers.example.test';

type Claims = Record<string, unknown>;
type Call = { path: string; query: string; body: unknown; headers: Headers };
type Route = (call: Call) => Response | undefined;
type Handler = (request: Request) => Promise<Response>;
type AuthModule = {
  createClaimsAuthenticator: (config: { url: string; anonKey: string; serviceRoleKey: string; fetch?: typeof fetch }) =>
    (request: Request) => Promise<{ user: { id: string } }>;
  authenticate: (request: Request) => Promise<{ user: { id: string } }>;
};

const encoder = new TextEncoder();
const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const json64 = (value: unknown) => base64url(encoder.encode(JSON.stringify(value)));

async function signingKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { privateKey: pair.privateKey, jwk: { ...jwk, kid: KID, alg: 'ES256', use: 'sig' } };
}

async function signToken(privateKey: CryptoKey, claims: Claims, header: Record<string, unknown> = {}) {
  const head = json64({ alg: 'ES256', typ: 'JWT', kid: KID, ...header });
  const body = json64(claims);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoder.encode(`${head}.${body}`));
  return `${head}.${body}.${base64url(new Uint8Array(signature))}`;
}

function accountClaims(overrides: Claims = {}): Claims {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub: USER_ID,
    aud: 'authenticated',
    role: 'authenticated',
    is_anonymous: false,
    iat: now - 60,
    exp: now + 3600,
    session_id: '44444444-4444-4444-8444-444444444444',
    ...overrides,
  };
}

const bearer = (token: string, body: unknown = {}) => new Request('https://functions.example.test', {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/** Records every request; JWKS and the Auth server are answered here, everything else by the test's route. */
function network(jwks: () => unknown, route: () => Route) {
  const calls: Call[] = [];
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(request.url);
    const text = request.method === 'GET' ? '' : await request.text();
    const call = { path: url.pathname, query: url.search, body: text ? JSON.parse(text) : undefined, headers: request.headers };
    calls.push(call);
    if (url.pathname === '/auth/v1/.well-known/jwks.json') return Response.json(jwks());
    if (url.pathname === '/auth/v1/user') return Response.json({ code: 403, error_code: 'session_not_found', msg: 'Session not found' }, { status: 403 });
    if (url.hostname === 'flagcdn.com') {
      return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'content-type': 'image/png' } });
    }
    return route()(call) ?? Response.json({ message: `unexpected ${url.pathname}` }, { status: 500 });
  };
  return { calls, fetchStub };
}

let vite: ViteDevServer;
let key: Awaited<ReturnType<typeof signingKey>>;
let auth: AuthModule;
let route: Route = () => undefined;
const handlers = new Map<string, Handler>();
const handlerNet = network(() => ({ keys: [key.jwk] }), () => route);
const realFetch = globalThis.fetch;

before(async () => {
  key = await signingKey();
  vite = await createServer({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true },
    appType: 'custom',
    resolve: { alias: [{ find: 'npm:@supabase/supabase-js@2.120.0', replacement: '@supabase/supabase-js' }] },
  });
  auth = await vite.ssrLoadModule('/supabase/functions/_shared/auth.ts') as AuthModule;

  // The handlers use Deno.serve, Deno.env and the global fetch; stub them and capture each handler.
  const env: Record<string, string> = {
    SUPABASE_URL: HANDLER_URL,
    SUPABASE_ANON_KEY: 'anon-test-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-test-key',
  };
  globalThis.fetch = handlerNet.fetchStub as typeof fetch;
  for (const name of ['run-answer', 'run-next', 'run-hint']) {
    Object.assign(globalThis, {
      Deno: { serve: (handler: Handler) => handlers.set(name, handler), env: { get: (variable: string) => env[variable] } },
    });
    await vite.ssrLoadModule(`/supabase/functions/${name}/index.ts`);
  }
});

after(async () => {
  globalThis.fetch = realFetch;
  Reflect.deleteProperty(globalThis, 'Deno');
  await vite.close();
});

describe('createClaimsAuthenticator', () => {
  function setup(host: string, jwks: () => unknown = () => ({ keys: [key.jwk] })) {
    const net = network(jwks, () => () => undefined);
    const verify = auth.createClaimsAuthenticator({
      url: `https://${host}.example.test`, anonKey: 'anon-test-key', serviceRoleKey: 'service-test-key', fetch: net.fetchStub as typeof fetch,
    });
    const status = async (token: string) => {
      try {
        await verify(bearer(token));
        return 200;
      } catch (error) {
        return (error as { status?: number }).status;
      }
    };
    return { net, verify, status };
  }

  it('accepts a valid account token locally and caches the signing keys', async () => {
    const { net, verify } = setup('valid');
    const token = await signToken(key.privateKey, accountClaims());
    assert.equal((await verify(bearer(token))).user.id, USER_ID);
    assert.equal((await verify(bearer(token))).user.id, USER_ID);
    assert.deepEqual(net.calls.map((call) => call.path), ['/auth/v1/.well-known/jwks.json']);
  });

  it('accepts an audience list that contains authenticated', async () => {
    const { status } = setup('audience-list');
    assert.equal(await status(await signToken(key.privateKey, accountClaims({ aud: ['authenticated', 'other'] }))), 200);
  });

  it('rejects anonymous accounts and tokens without the anonymous flag', async () => {
    const { status } = setup('anonymous');
    assert.equal(await status(await signToken(key.privateKey, accountClaims({ is_anonymous: true }))), 403);
    const withoutFlag = accountClaims();
    delete withoutFlag.is_anonymous;
    assert.equal(await status(await signToken(key.privateKey, withoutFlag)), 401);
  });

  it('rejects expired tokens and tokens without expiry', async () => {
    const { status } = setup('expired');
    const now = Math.floor(Date.now() / 1000);
    assert.equal(await status(await signToken(key.privateKey, accountClaims({ exp: now - 1 }))), 401);
    assert.equal(await status(await signToken(key.privateKey, accountClaims({ exp: now }))), 401);
    const withoutExpiry = accountClaims();
    delete withoutExpiry.exp;
    assert.equal(await status(await signToken(key.privateKey, withoutExpiry)), 401);
  });

  it('rejects invalid signatures, foreign keys and tampered claims', async () => {
    const { net, status } = setup('signature');
    const foreign = await signingKey();
    assert.equal(await status(await signToken(foreign.privateKey, accountClaims())), 401);

    const valid = await signToken(key.privateKey, accountClaims());
    const [head, , signature] = valid.split('.');
    assert.equal(await status(`${head}.${json64(accountClaims({ sub: OTHER_USER_ID }))}.${signature}`), 401);
    assert.equal(await status(`${head}.${valid.split('.')[1]}.${base64url(new Uint8Array(64))}`), 401);
    assert.equal(net.calls.some((call) => call.path === '/auth/v1/user'), false);
  });

  it('rejects wrong audience, role and user ids', async () => {
    const { status } = setup('claims');
    for (const claims of [
      accountClaims({ aud: 'service' }),
      accountClaims({ aud: ['service'] }),
      accountClaims({ aud: undefined }),
      accountClaims({ role: 'service_role' }),
      accountClaims({ role: 'anon' }),
      accountClaims({ sub: 'not-a-uuid' }),
      accountClaims({ sub: undefined }),
    ]) {
      assert.equal(await status(await signToken(key.privateKey, claims)), 401, JSON.stringify(claims));
    }
  });

  it('rejects other algorithms before any verification request', async () => {
    const { net, status } = setup('algorithms');
    const payload = json64(accountClaims());
    assert.equal(await status(`${json64({ alg: 'HS256', typ: 'JWT' })}.${payload}.${base64url(new Uint8Array(32))}`), 401);
    assert.equal(await status(`${json64({ alg: 'none', typ: 'JWT' })}.${payload}.`), 401);
    assert.equal(await status(`${json64({ alg: 'none', typ: 'JWT' })}.${payload}.x`), 401);
    assert.equal(await status('not-a-token'), 401);
    assert.equal(await status('a.b.c.d'), 401);
    await assert.rejects(
      auth.createClaimsAuthenticator({ url: 'https://none.example.test', anonKey: 'a', serviceRoleKey: 's' })(new Request('https://x.test', { method: 'POST' })),
      (error: { status?: number; message: string }) => error.status === 401 && error.message === 'Anmeldung erforderlich.',
    );
    assert.deepEqual(net.calls, []);
  });

  it('leaves an unknown signing key to the Auth server, which rejects it', async () => {
    const { net, status } = setup('unknown-kid');
    assert.equal(await status(await signToken(key.privateKey, accountClaims(), { kid: 'unknown-key' })), 401);
    assert.ok(net.calls.some((call) => call.path === '/auth/v1/user'));
  });

  it('answers 503 instead of signing the player out when the signing keys cannot be loaded', async () => {
    const net = network(() => ({}), () => () => undefined);
    const failingFetch = async (input: RequestInfo | URL, init?: RequestInit) => (
      String(input).endsWith('/jwks.json') ? new Response('unavailable', { status: 503 }) : net.fetchStub(input, init)
    );
    const verify = auth.createClaimsAuthenticator({
      url: 'https://jwks-down.example.test', anonKey: 'a', serviceRoleKey: 's', fetch: failingFetch as typeof fetch,
    });
    await assert.rejects(verify(bearer(await signToken(key.privateKey, accountClaims()))), (error: { status?: number }) => error.status === 503);
  });

  it('documents the limitation: a revoked session stays accepted until expiry, getUser() rejects it', async () => {
    // The fetch stub's Auth server reports every session as revoked (403 session_not_found).
    const { net, status } = setup('revoked');
    const token = await signToken(key.privateKey, accountClaims());
    assert.equal(await status(token), 200);
    assert.equal(net.calls.some((call) => call.path === '/auth/v1/user'), false);

    // The Deno.env stub from before() serves the handler configuration.
    await assert.rejects(auth.authenticate(bearer(token)), (error: { status?: number }) => error.status === 401);
    assert.ok(handlerNet.calls.some((call) => call.path === '/auth/v1/user'));
  });

  it('keeps getUser() for run-start and run-submit, claims only for in-run requests', async () => {
    const source = (name: string) => readFile(new URL(`../${name}/index.ts`, import.meta.url), 'utf8');
    for (const name of ['run-start', 'run-submit']) {
      const code = await source(name);
      assert.match(code, /\bauthenticate\b/);
      assert.doesNotMatch(code, /authenticateClaims/);
    }
    for (const name of ['run-answer', 'run-next', 'run-hint']) {
      const code = await source(name);
      assert.match(code, /await authenticateClaims\(request\)/);
      assert.doesNotMatch(code, /await authenticate\(request\)/);
    }
  });
});

describe('in-run handlers with local claims', () => {
  const question = { id: '55555555-5555-4555-8555-555555555555', answerIso: 'de', continent: 'EU' };
  const session = (overrides: Record<string, unknown> = {}) => ({
    id: RUN_ID,
    user_id: USER_ID,
    status: 'started',
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    question_started_at: new Date(Date.now() - 2_000).toISOString(),
    current_index: 0,
    config: { mode: 'world', difficulty: 'hard', includeTerritories: false },
    question_set: [question, { ...question, id: '66666666-6666-4666-8666-666666666666' }],
    hint_count: 0,
    current_combo: 0,
    score_total: 0,
    best_combo: 0,
    ...overrides,
  });

  async function call(name: string, body: Record<string, unknown>, claims: Claims = accountClaims()) {
    handlerNet.calls.length = 0;
    const response = await handlers.get(name)!(bearer(await signToken(key.privateKey, claims), body));
    const paths = handlerNet.calls.map((entry) => entry.path);
    assert.equal(paths.includes('/auth/v1/user'), false, 'no Auth server round trip');
    return { status: response.status, body: await response.json(), headers: response.headers, calls: [...handlerNet.calls] };
  }
  const rpc = (calls: Call[], name: string) => calls.filter((entry) => entry.path === `/rest/v1/rpc/${name}`);

  it('run-answer scores a valid answer for the token user and sends Server-Timing', async () => {
    route = ({ path, body }) => {
      if (path === '/rest/v1/rpc/get_run_answer_context') return Response.json([session()]);
      if (path === '/rest/v1/rpc/record_game_answer') return Response.json((body as { p_result: unknown }).p_result);
      return undefined;
    };
    const result = await call('run-answer', { sessionId: RUN_ID, index: 0, guessType: 'text', guess: 'Deutschland' });
    assert.equal(result.status, 200);
    assert.equal(result.body.correct, true);
    assert.match(result.headers.get('server-timing') ?? '', /auth;dur=.*total;dur=/);
    assert.deepEqual(rpc(result.calls, 'get_run_answer_context').map((entry) => entry.body), [{ p_run_id: RUN_ID, p_user_id: USER_ID }]);
    const recorded = rpc(result.calls, 'record_game_answer')[0].body as Record<string, unknown>;
    assert.equal(recorded.p_user_id, USER_ID);
    assert.equal(recorded.p_correct, true);
    assert.equal(result.calls.find((entry) => entry.path.startsWith('/rest/'))?.headers.get('apikey'), 'service-test-key');
  });

  it('run-answer keeps the rate limit and run checks', async () => {
    route = ({ path }) => path === '/rest/v1/rpc/get_run_answer_context'
      ? Response.json({ message: 'rate limit exceeded' }, { status: 400 })
      : undefined;
    let result = await call('run-answer', { sessionId: RUN_ID, index: 0, guessType: 'skip', guess: null });
    assert.equal(result.status, 429);
    assert.equal(rpc(result.calls, 'record_game_answer').length, 0);

    route = ({ path }) => path === '/rest/v1/rpc/get_run_answer_context' ? Response.json([]) : undefined;
    result = await call('run-answer', { sessionId: RUN_ID, index: 0, guessType: 'skip', guess: null }, accountClaims({ sub: OTHER_USER_ID }));
    assert.equal(result.status, 404, 'another account does not see the run');
    assert.equal((rpc(result.calls, 'get_run_answer_context')[0].body as Record<string, unknown>).p_user_id, OTHER_USER_ID);

    route = ({ path }) => path === '/rest/v1/rpc/get_run_answer_context' ? Response.json([session({ status: 'expired' })]) : undefined;
    assert.equal((await call('run-answer', { sessionId: RUN_ID, index: 0, guessType: 'skip', guess: null })).status, 410);

    route = ({ path }) => path === '/rest/v1/rpc/get_run_answer_context' ? Response.json([session({ current_index: 1 })]) : undefined;
    assert.equal((await call('run-answer', { sessionId: RUN_ID, index: 2, guessType: 'skip', guess: null })).status, 409);

    route = ({ path }) => path === '/rest/v1/rpc/consume_game_action_limit' ? new Response(null, { status: 204 }) : undefined;
    result = await call('run-answer', { sessionId: 'bad', index: 0, guessType: 'skip', guess: null });
    assert.equal(result.status, 400);
    assert.equal(rpc(result.calls, 'consume_game_action_limit').length, 1, 'invalid input still consumes the limit');
  });

  it('run-answer rejects anonymous, expired and foreign tokens before any database call', async () => {
    route = () => undefined;
    const now = Math.floor(Date.now() / 1000);
    for (const [claims, status] of [
      [accountClaims({ is_anonymous: true }), 403],
      [accountClaims({ exp: now - 5 }), 401],
      [accountClaims({ role: 'anon' }), 401],
      [accountClaims({ aud: 'other' }), 401],
    ] as const) {
      const result = await call('run-answer', { sessionId: RUN_ID, index: 0, guessType: 'skip', guess: null }, claims);
      assert.equal(result.status, status);
      assert.equal(result.calls.some((entry) => entry.path.startsWith('/rest/')), false);
    }
  });

  it('run-next keeps the rate limit and issues questions for the token user', async () => {
    route = ({ path }) => path === '/rest/v1/rpc/consume_game_action_limit'
      ? Response.json({ message: 'rate limit exceeded' }, { status: 400 })
      : undefined;
    let result = await call('run-next', { sessionId: RUN_ID, index: 1 });
    assert.equal(result.status, 429);
    assert.equal(rpc(result.calls, 'issue_game_question').length, 0);

    route = ({ path }) => {
      if (path === '/rest/v1/rpc/consume_game_action_limit') return new Response(null, { status: 204 });
      if (path === '/rest/v1/rpc/issue_game_question') return Response.json({ index: 1, question });
      return undefined;
    };
    result = await call('run-next', { sessionId: RUN_ID, index: 1 });
    assert.equal(result.status, 200);
    assert.deepEqual(rpc(result.calls, 'consume_game_action_limit')[0].body, { p_user_id: USER_ID, p_action: 'run-next' });
    assert.equal((rpc(result.calls, 'issue_game_question')[0].body as Record<string, unknown>).p_user_id, USER_ID);

    route = ({ path }) => path === '/rest/v1/rpc/consume_game_action_limit'
      ? new Response(null, { status: 204 })
      : path === '/rest/v1/rpc/issue_game_question' ? Response.json({ message: 'run expired' }, { status: 400 }) : undefined;
    assert.equal((await call('run-next', { sessionId: RUN_ID, index: 1 })).status, 410);
    assert.equal((await call('run-next', { sessionId: RUN_ID, index: 1 }, accountClaims({ is_anonymous: true }))).status, 403);
  });

  it('run-hint keeps the rate limit and reads only the token user\'s run', async () => {
    route = ({ path }) => path === '/rest/v1/rpc/consume_game_action_limit'
      ? Response.json({ message: 'rate limit exceeded' }, { status: 400 })
      : undefined;
    assert.equal((await call('run-hint', { sessionId: RUN_ID, index: 0 })).status, 429);

    route = ({ path }) => {
      if (path === '/rest/v1/rpc/consume_game_action_limit') return new Response(null, { status: 204 });
      if (path === '/rest/v1/run_sessions') return Response.json([]);
      return undefined;
    };
    const result = await call('run-hint', { sessionId: RUN_ID, index: 0 });
    assert.equal(result.status, 404);
    const query = new URLSearchParams(result.calls.find((entry) => entry.path === '/rest/v1/run_sessions')!.query);
    assert.equal(query.get('user_id'), `eq.${USER_ID}`);
    assert.equal(query.get('id'), `eq.${RUN_ID}`);
    assert.equal((await call('run-hint', { sessionId: RUN_ID, index: 0 }, accountClaims({ exp: 1 }))).status, 401);
  });
});
