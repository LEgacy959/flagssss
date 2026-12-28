import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { act, createElement } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createServer, type ViteDevServer } from 'vite';

const A = '123e4567-e89b-42d3-a456-426614174000';
const B = '223e4567-e89b-42d3-a456-426614174000';
const GAME = '723e4567-e89b-42d3-a456-426614174000';
const TOKEN = 'ab'.repeat(32);

type Session = { user: { id: string; is_anonymous: boolean }; access_token: string } | null;
type Rpc = (body: Record<string, unknown>) => unknown;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const text = (renderer: ReactTestRenderer) => JSON.stringify(renderer.toJSON());
const byLabel = (root: ReactTestInstance, label: string) => root.findAll((n) => n.props['aria-label'] === label && typeof n.type === 'string');
const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');
const buttonByText = (root: ReactTestInstance, label: RegExp) => root.findAll((n) => n.type === 'button' && label.test(textOf(n)));

function runningState(mode: 'move' | 'no_move' | 'nmpz', overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    status: 'ok',
    server_now: new Date(now).toISOString(),
    me: A,
    game: {
      id: GAME, status: 'running', provider: 'mock', mode, round_count: 3, continents: ['EU'], guess_seconds: 60, grace_seconds: 15,
      guest_ready: true, current_round: 2, created_at: new Date(now - 60_000).toISOString(), started_at: new Date(now - 50_000).toISOString(),
      finished_at: null, role: 'host',
    },
    players: [{ user_id: A, username: 'olga', role: 'host' }, { user_id: B, username: 'bob', role: 'guest' }],
    round: {
      round_no: 2, starts_at: new Date(now - 5_000).toISOString(), deadline: new Date(now + 55_000).toISOString(),
      closes_at: new Date(now + 15_000).toISOString(), first_guess_at: new Date(now - 1_000).toISOString(), scored: false, ready_next: false,
      my_guess: null, opponent_guessed: true, scene: { pano_ref: 'mock:eu-1-1', heading: 90, pitch: 0 },
    },
    results: [{ round_no: 1, target: { lat: 52.52, lng: 13.4 }, guesses: [{ user_id: A, lat: 48, lng: 11, distance_km: 550.2, points: 3462 }], winner: A }],
    summary: null,
    ...overrides,
  };
}

describe('Geo Challenge UI', () => {
  let vite: ViteDevServer;
  let modules: Record<string, Record<string, unknown>>;
  let session: Session = null;
  let rpc: Record<string, Rpc> = {};
  let requests: { name: string; authorization: string; body: Record<string, unknown> }[] = [];
  const originalFetch = globalThis.fetch;
  const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;

  before(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const name = url.pathname.split('/').pop() ?? '';
      const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
      requests.push({ name, authorization: headers.get('authorization') ?? '', body });
      const handler = rpc[name];
      if (!handler) return Response.json({ message: `unexpected ${name}` }, { status: 500 });
      const result = handler(body);
      return result instanceof Response ? result : Response.json(result);
    };
    vite = await createServer({
      configFile: false, envFile: false, logLevel: 'silent', optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true }, appType: 'custom',
      define: {
        'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'),
        'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key'),
      },
    });
    const paths = {
      supabase: '/src/lib/supabase.ts', auth: '/src/context/AuthContext.tsx', features: '/src/lib/features.ts',
      hub: '/src/pages/GeoChallenge.tsx', game: '/src/pages/GeoGame.tsx', invite: '/src/pages/GeoInvite.tsx',
      layout: '/src/components/Layout.tsx', access: '/src/components/geo/useGeoAccess.ts', panorama: '/src/components/geo/MockPanorama.tsx',
      service: '/src/services/geoService.ts',
    };
    modules = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, path]) => [key, await vite.ssrLoadModule(path)] as const)));
    (modules.features.features as { geoChallenge: boolean }).geoChallenge = true;
    const supabase = modules.supabase.supabase as { auth: Record<string, unknown> };
    supabase.auth.getSession = async () => ({ data: { session }, error: null });
    supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe: () => undefined } } });
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct;
    await vite.close();
  });

  beforeEach(() => {
    requests = [];
    rpc = {};
    session = { user: { id: A, is_anonymous: false }, access_token: 'token-a' };
    (modules.access.invalidateGeoAccess as () => void)();
  });

  const render = async (path: string, routes: [string, ComponentType][], extra?: ReactNode) => {
    const AuthProvider = modules.auth.AuthProvider as ComponentType<{ children: ReactNode }>;
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
      renderer = create(createElement(MemoryRouter, { initialEntries: [path] },
        createElement(AuthProvider, null,
          extra,
          createElement(Routes, null, ...routes.map(([p, C]) => createElement(Route, { key: p, path: p, element: createElement(C) }))))));
      await sleep(30);
    });
    return renderer!;
  };

  it('shows non-members a locked page, never the menu entry, and makes no further requests', async () => {
    rpc.geo_access = () => ({ member: false, role: null });
    const useGeoNavVisible = modules.layout.useGeoNavVisible as () => boolean;
    const Probe = () => createElement('span', null, useGeoNavVisible() ? 'NAV:GEO' : 'NAV:NONE');
    const renderer = await render('/geo', [['/geo', modules.hub.default as ComponentType]], createElement(Probe));
    assert.match(text(renderer), /Kein Zugang/);
    assert.match(text(renderer), /NAV:NONE/);
    assert.deepEqual([...new Set(requests.map((r) => r.name))], ['geo_access']);
    assert.equal(requests.length, 1, 'access is fetched once for nav and page');
    await act(async () => renderer.unmount());
  });

  it('asks guests to sign in without calling the server', async () => {
    session = null;
    const renderer = await render('/geo', [['/geo', modules.hub.default as ComponentType]]);
    assert.match(text(renderer), /Melde dich mit einem regulären Konto an/);
    assert.equal(requests.length, 0);
    await act(async () => renderer.unmount());
  });

  it('shows members the hub and the menu entry, with the account token on every request', async () => {
    rpc.geo_access = () => ({ member: true, role: 'member', invitations_enabled: true });
    rpc.geo_my_games = () => [];
    rpc.geo_my_stats = () => ({ games: 2, wins: 1, losses: 1, draws: 0, rounds_guessed: 9, total_points: 31000, average_points: 3444, average_distance_km: 512.3, best_points: 4990, perfect_rounds: 0 });
    rpc.geo_invitation_list = () => [];
    const useGeoNavVisible = modules.layout.useGeoNavVisible as () => boolean;
    const Probe = () => createElement('span', null, useGeoNavVisible() ? 'NAV:GEO' : 'NAV:NONE');
    const renderer = await render('/geo', [['/geo', modules.hub.default as ComponentType]], createElement(Probe));
    const output = text(renderer);
    assert.match(output, /NAV:GEO/);
    assert.match(output, /Neues Spiel/);
    assert.match(output, /31.000/);
    assert.match(output, /Testmodus/);
    assert.ok(requests.every((r) => r.authorization === 'Bearer token-a'));
    assert.doesNotMatch(output, /Verwaltung/, 'members do not see the owner link');
    await act(async () => renderer.unmount());
  });

  it('plays an NMPZ round: frozen view, opponent status, server timer and a guess for the current round', async () => {
    let state: Record<string, unknown> = runningState('nmpz');
    rpc.geo_access = () => ({ member: true, role: 'member', invitations_enabled: true });
    rpc.geo_game_state = () => state;
    rpc.geo_game_guess = () => 'ok';
    const renderer = await render(`/geo/game/${GAME}`, [['/geo/game/:gameId', modules.game.default as ComponentType]]);
    const root = renderer.root;
    const panorama = root.find((n) => n.props['data-testid'] === 'mock-panorama');
    assert.equal(panorama.props['data-mode'], 'nmpz');
    assert.equal(panorama.findAll((n) => n.type === 'button').length, 0, 'NMPZ offers no controls');
    assert.equal(panorama.findAll((n) => typeof n.props.onKeyDown === 'function' || typeof n.props.onPointerDown === 'function').length, 0, 'NMPZ has no input handlers');
    const output = text(renderer);
    assert.match(output, /Gegner: getippt/);
    assert.match(output, /Dein Tipp: offen/);
    assert.match(output, /"Runde ","2","\/","3"/);
    assert.match(output, /"role":"timer".*?"0:1[45]"/, 'timer follows the server closes_at (grace), not the regular 60 s');

    // Place the marker with the keyboard (Enter = map centre) and submit.
    const map = byLabel(root, 'Weltkarte für deinen Tipp. Pfeiltasten verschieben, Plus und Minus zoomen, Eingabetaste setzt die Markierung in die Kartenmitte.')[0];
    await act(async () => { map.props.onKeyDown({ key: 'Enter', preventDefault: () => undefined }); });
    const submit = buttonByText(root, /Tipp abgeben/)[0];
    await act(async () => {
      submit.props.onClick();
      await sleep(30);
    });
    const guess = requests.find((r) => r.name === 'geo_game_guess')!;
    assert.deepEqual(guess.body, { p_game: GAME, p_round: 2, p_lat: 0, p_lng: 0 });
    assert.equal(guess.authorization, 'Bearer token-a');

    // Server locks the guess: the map becomes read-only.
    state = runningState('nmpz', {});
    (state.round as Record<string, unknown>).my_guess = { lat: 0, lng: 0, submitted_at: new Date().toISOString() };
    await act(async () => { await sleep(1_700); });
    assert.match(text(renderer), /Tipp gesperrt/);
    assert.equal(buttonByText(renderer.root, /Tipp abgeben/).length, 0);
    await act(async () => renderer.unmount());
  });

  it('recovers from a dropped connection and treats a repeated guess as stored', async () => {
    let offline = true;
    const state: Record<string, unknown> = runningState('move');
    rpc.geo_access = () => ({ member: true, role: 'member', invitations_enabled: true });
    rpc.geo_game_state = () => (offline ? new Response('', { status: 503 }) : state);
    rpc.geo_game_guess = () => 'already_guessed';
    const renderer = await render(`/geo/game/${GAME}`, [['/geo/game/:gameId', modules.game.default as ComponentType]]);
    assert.match(text(renderer), /Verbindung unterbrochen/);
    assert.equal(requests.filter((r) => r.name === 'geo_game_state').length, 1);

    // The connection comes back: the next retry (3 s after a failure) loads the same server state.
    offline = false;
    await act(async () => { await sleep(3_200); });
    assert.doesNotMatch(text(renderer), /Verbindung unterbrochen/);
    assert.match(text(renderer), /"Runde ","2","\/","3"/);

    // The first guess reached the server but its response was lost; the retry must not show an error.
    const root = renderer.root;
    const map = root.find((n) => typeof n.props['aria-label'] === 'string' && n.props['aria-label'].startsWith('Weltkarte für deinen Tipp') && typeof n.type === 'string');
    await act(async () => { map.props.onKeyDown({ key: 'Enter', preventDefault: () => undefined }); });
    await act(async () => {
      buttonByText(root, /Tipp abgeben/)[0].props.onClick();
      await sleep(30);
    });
    assert.doesNotMatch(text(renderer), /bereits getippt/);
    assert.equal(root.findAll((n) => n.props.role === 'alert' && typeof n.type === 'string').length, 0);
    await act(async () => renderer.unmount());
  });

  it('retries a lost create with the same request ID and opens the game the server already created', async () => {
    rpc.geo_access = () => ({ member: true, role: 'member', invitations_enabled: true });
    rpc.geo_my_games = () => [];
    rpc.geo_my_stats = () => ({ games: 0, wins: 0, losses: 0, draws: 0, rounds_guessed: 0, total_points: 0, average_points: null, average_distance_km: null, best_points: null, perfect_rounds: 0 });
    rpc.geo_invitation_list = () => [];
    let calls = 0;
    // Calls 1 and 2 lose their response (e.g. timeout after the server committed); call 3 gets through.
    rpc.geo_game_create = () => (++calls < 3 ? new Response('', { status: 503 }) : { status: 'ok', game_id: GAME });
    const GamePage = () => createElement('span', null, 'GAME-PAGE');
    const renderer = await render('/geo', [['/geo', modules.hub.default as ComponentType], ['/geo/game/:gameId', GamePage]]);
    const createButton = () => buttonByText(renderer.root, /Lobby erstellen/)[0];
    const click = async (button: ReactTestInstance) => act(async () => { button.props.onClick(); await sleep(30); });

    await click(createButton());
    assert.match(text(renderer), /"role":"alert"/);
    assert.doesNotMatch(text(renderer), /bereits ein offenes/);
    // New settings start a new attempt with a new ID; a plain retry keeps it.
    await click(buttonByText(renderer.root, /^10$/)[0]);
    await click(createButton());
    await click(createButton());
    assert.match(text(renderer), /GAME-PAGE/);
    const ids = requests.filter((r) => r.name === 'geo_game_create').map((r) => r.body.p_request as string);
    assert.equal(ids.length, 3);
    assert.ok(ids.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)), ids.join());
    assert.notEqual(ids[1], ids[0], 'changed settings get a new request ID');
    assert.equal(ids[2], ids[1], 'the retry reuses the request ID');
    await act(async () => renderer.unmount());
  });

  it('names an opponent who deleted their account in the summary and the game list', async () => {
    const ALIAS = '823e4567-e89b-42d3-a456-426614174000';
    const base = runningState('move');
    rpc.geo_access = () => ({ member: true, role: 'member', invitations_enabled: true });
    rpc.geo_game_state = () => ({
      ...base,
      game: { ...(base.game as Record<string, unknown>), status: 'finished', current_round: 1, round_count: 1, finished_at: new Date().toISOString() },
      players: [{ user_id: A, username: 'olga', role: 'host' }],
      round: { ...(base.round as Record<string, unknown>), round_no: 1, scored: true, scene: undefined },
      results: [{ round_no: 1, target: { lat: 52.52, lng: 13.4 }, winner: ALIAS, guesses: [
        { user_id: A, lat: 48, lng: 11, distance_km: 550.2, points: 3462 },
        { user_id: ALIAS, lat: 52, lng: 13, distance_km: 60.1, points: 4805 },
      ] }],
      summary: { winner: ALIAS, forfeited_by: null, players: [
        { user_id: A, points: 3462, rounds_won: 0, rounds_lost: 1, rounds_drawn: 0, distance_km: 550.2, missed_rounds: 0 },
        { user_id: ALIAS, points: 4805, rounds_won: 1, rounds_lost: 0, rounds_drawn: 0, distance_km: 60.1, missed_rounds: 0 },
      ] },
    });
    const game = await render(`/geo/game/${GAME}`, [['/geo/game/:gameId', modules.game.default as ComponentType]]);
    const output = text(game);
    assert.match(output, /Gelöschtes Konto/);
    assert.match(output, /4\.805/);
    assert.doesNotMatch(output, /Mitspieler/);
    await act(async () => game.unmount());

    rpc.geo_my_games = () => [{ id: GAME, status: 'finished', mode: 'move', round_count: 1, created_at: new Date().toISOString(), finished_at: new Date().toISOString(), opponent_name: null, has_opponent: true }];
    rpc.geo_my_stats = () => ({ games: 1, wins: 0, losses: 1, draws: 0, rounds_guessed: 1, total_points: 3462, average_points: 3462, average_distance_km: 550.2, best_points: 3462, perfect_rounds: 0 });
    rpc.geo_invitation_list = () => [];
    const hub = await render('/geo', [['/geo', modules.hub.default as ComponentType]]);
    assert.match(text(hub), /gegen ein gelöschtes Konto/);
    await act(async () => hub.unmount());
  });

  it('gives Move and No Move the controls their mode allows', async () => {
    const MockPanorama = modules.panorama.MockPanorama as ComponentType<{ scene: unknown; mode: string }>;
    const scene = { panoRef: 'mock:eu-1-1', heading: 0, pitch: 0 };
    for (const [mode, forward, zoom] of [['move', 1, 1], ['no_move', 0, 1], ['nmpz', 0, 0]] as const) {
      let renderer: ReactTestRenderer | undefined;
      await act(async () => { renderer = create(createElement(MockPanorama, { scene, mode })); });
      assert.equal(byLabel(renderer!.root, 'Vorwärts bewegen').length, forward, `${mode} forward`);
      assert.equal(byLabel(renderer!.root, 'Hineinzoomen').length, zoom, `${mode} zoom`);
      await act(async () => renderer!.unmount());
    }
  });

  it('lets the guest confirm participation in the lobby', async () => {
    rpc.geo_access = () => ({ member: true, role: 'member', invitations_enabled: true });
    const base = runningState('move', { round: null, results: [] });
    const lobby = { ...base, game: { ...base.game, status: 'lobby', role: 'guest', guest_ready: false, current_round: 0 } };
    rpc.geo_game_state = () => lobby;
    rpc.geo_game_action = () => 'ok';
    const renderer = await render(`/geo/game/${GAME}`, [['/geo/game/:gameId', modules.game.default as ComponentType]]);
    assert.match(text(renderer), /Spielregeln/);
    assert.match(text(renderer), /Europa/);
    await act(async () => {
      buttonByText(renderer.root, /Teilnahme bestätigen/)[0].props.onClick();
      await sleep(30);
    });
    assert.deepEqual(requests.find((r) => r.name === 'geo_game_action')!.body, { p_game: GAME, p_action: 'ready' });
    await act(async () => renderer.unmount());
  });

  it('accepts an invitation from the link fragment and explains rejected ones', async () => {
    rpc.geo_invitation_accept = () => 'used';
    const renderer = await render(`/geo/invite#${TOKEN}`, [['/geo/invite', modules.invite.default as ComponentType]]);
    await act(async () => {
      buttonByText(renderer.root, /Einladung annehmen/)[0].props.onClick();
      await sleep(30);
    });
    assert.deepEqual(requests.find((r) => r.name === 'geo_invitation_accept')!.body, { p_token: TOKEN });
    assert.match(text(renderer), /bereits verwendet/);
    rpc.geo_invitation_accept = () => 'ok';
    await act(async () => {
      buttonByText(renderer.root, /Einladung annehmen/)[0].props.onClick();
      await sleep(30);
    });
    assert.match(text(renderer), /jetzt freigeschaltet/);
    await act(async () => renderer.unmount());

    const broken = await render('/geo/invite#nope', [['/geo/invite', modules.invite.default as ComponentType]]);
    assert.match(text(broken), /unvollständig oder ungültig/);
    await act(async () => broken.unmount());
  });

  it('rejects requests after an account switch and malformed server state', async () => {
    const service = modules.service as {
      fetchGameState: (userId: string, gameId: string, signal: AbortSignal) => Promise<unknown>;
      parseGameState: (value: unknown) => unknown;
    };
    rpc.geo_game_state = () => runningState('move');
    session = { user: { id: B, is_anonymous: false }, access_token: 'token-b' };
    await assert.rejects(service.fetchGameState(A, GAME, new AbortController().signal), /Konto hat sich geändert/);
    assert.equal(requests.length, 0);
    session = { user: { id: A, is_anonymous: true }, access_token: 'anon' };
    await assert.rejects(service.fetchGameState(A, GAME, new AbortController().signal), /Konto hat sich geändert/);
    assert.throws(() => service.parseGameState({ ...runningState('move'), game: { ...runningState('move').game, mode: 'fly' } }), /ungültige Antwort/);
    assert.throws(() => service.parseGameState({ status: 'unavailable' }), /nicht \(mehr\) möglich/);
    session = { user: { id: A, is_anonymous: false }, access_token: 'token-a' };
    rpc.geo_game_state = () => Response.json({ message: 'Kein Zugang zu Geo Challenge.', code: '42501' }, { status: 403 });
    await assert.rejects(service.fetchGameState(A, GAME, new AbortController().signal), /keinen Zugang/);
  });
});
