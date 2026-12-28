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

type Rpc = (body: Record<string, unknown>) => unknown;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const textOf = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(''));
const pageText = (renderer: ReactTestRenderer) => textOf(renderer.root);
const button = (renderer: ReactTestRenderer, label: RegExp) => renderer.root.findAll((n) => n.type === 'button' && label.test(textOf(n)));
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();

const RESULTS = [
  { round_no: 1, continent: 'EU', target: { lat: 52.52, lng: 13.4 }, guess: { lat: 48, lng: 11 }, distance_km: 550.2, points: 3465 },
  { round_no: 2, continent: 'AS', target: { lat: 35, lng: 139 }, guess: { lat: 35, lng: 139 }, distance_km: 0, points: 5000 },
  { round_no: 3, continent: 'EU', target: { lat: 40, lng: -3 }, guess: null, distance_km: null, points: 0 },
];
const game = (overrides: Record<string, unknown> = {}) => ({
  id: GAME, status: 'running', provider: 'mock', mode: 'nmpz', round_count: 3, continents: ['EU', 'AS'], guess_seconds: 60, current_round: 1, ...overrides,
});
const playing = (roundNo = 1, overrides: Record<string, unknown> = {}) => ({
  status: 'ok', server_now: iso(0), game: game({ current_round: roundNo }),
  round: { round_no: roundNo, starts_at: iso(-5_000), deadline: iso(55_000), scored: false, scene: { pano_ref: 'mock:eu-1-1', heading: 90, pitch: 0 } },
  results: RESULTS.slice(0, roundNo - 1), summary: null, ...overrides,
});
const scored = (roundNo: number) => ({
  ...playing(roundNo), round: { round_no: roundNo, starts_at: iso(-9_000), deadline: iso(51_000), scored: true }, results: RESULTS.slice(0, roundNo),
});
const finished = () => ({
  ...scored(3), game: game({ current_round: 3, status: 'finished' }),
  summary: { points: 8465, average_points: 2822, distance_km: 550.2, average_distance_km: 275.1, missed_rounds: 1, best_round: 2, worst_round: 3, duration_seconds: 245 },
});
const NO_STATS = { games: 0, rounds: 0, total_points: 0, average_game_points: null, average_round_points: null, high_score: null, best_distance_km: null, high_scores: [], by_mode: [], by_continent: [] };

describe('Geo Challenge solo UI', () => {
  let vite: ViteDevServer;
  let modules: Record<string, Record<string, unknown>>;
  let session: { user: { id: string; is_anonymous: boolean }; access_token: string } | null = null;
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
      menu: '/src/pages/GeoMenu.tsx', duel: '/src/pages/GeoChallenge.tsx', solo: '/src/pages/GeoSolo.tsx', game: '/src/pages/GeoSoloGame.tsx',
      access: '/src/components/geo/useGeoAccess.ts', service: '/src/services/geoSoloService.ts',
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
    rpc = {
      geo_access: () => ({ member: true, role: 'member', invitations_enabled: true }),
      geo_solo_history: () => [],
      geo_solo_stats: () => NO_STATS,
    };
    session = { user: { id: A, is_anonymous: false }, access_token: 'token-a' };
    (modules.access.invalidateGeoAccess as () => void)();
  });

  const render = async (path: string) => {
    const AuthProvider = modules.auth.AuthProvider as ComponentType<{ children: ReactNode }>;
    const routes: [string, ComponentType][] = [
      ['/geo', modules.menu.default as ComponentType], ['/geo/duel', modules.duel.default as ComponentType],
      ['/geo/solo', modules.solo.default as ComponentType], ['/geo/solo/:gameId', modules.game.default as ComponentType],
    ];
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
      renderer = create(createElement(MemoryRouter, { initialEntries: [path] },
        createElement(AuthProvider, null, createElement(Routes, null, ...routes.map(([p, C]) => createElement(Route, { key: p, path: p, element: createElement(C) }))))));
      await sleep(30);
    });
    return renderer!;
  };
  const click = (target: ReactTestInstance) => act(async () => { target.props.onClick({ preventDefault: () => undefined }); await sleep(30); });
  const placeMarker = (renderer: ReactTestRenderer) => act(async () => {
    renderer.root.find((n) => typeof n.type === 'string' && String(n.props['aria-label'] ?? '').startsWith('Weltkarte für deinen Tipp'))
      .props.onKeyDown({ key: 'Enter', preventDefault: () => undefined });
  });
  const soloCalls = () => requests.filter((r) => r.name.startsWith('geo_solo_')).map((r) => r.name);

  it('offers solo and duel to members', async () => {
    const renderer = await render('/geo');
    const links = renderer.root.findAll((n) => n.type === 'a').map((n) => n.props.href as string);
    assert.deepEqual(links, ['/geo/solo', '/geo/duel']);
    assert.match(pageText(renderer), /Solo spielen.*Duell spielen/s);
    await act(async () => renderer.unmount());
  });

  it('keeps non-members and guests out of every solo page without a solo request', async () => {
    rpc.geo_access = () => ({ member: false, role: null });
    for (const path of ['/geo', '/geo/solo', `/geo/solo/${GAME}`]) {
      const renderer = await render(path);
      assert.match(pageText(renderer), /Kein Zugang/, path);
      assert.doesNotMatch(pageText(renderer), /Solo spielen/);
      await act(async () => renderer.unmount());
    }
    session = null;
    const guest = await render('/geo/solo');
    assert.match(pageText(guest), /Melde dich mit einem regulären Konto an/);
    await act(async () => guest.unmount());
    assert.deepEqual(soloCalls(), []);
  });

  it('configures a game without grace period and starts it, reusing the request ID after a lost response', async () => {
    let calls = 0;
    rpc.geo_solo_create = () => (++calls === 1 ? new Response('', { status: 503 }) : { status: 'ok', game_id: GAME });
    rpc.geo_solo_state = () => playing();
    const renderer = await render('/geo/solo');
    const text = pageText(renderer);
    assert.doesNotMatch(text, /Zeit nach dem ersten Tipp|Eigene Zahl|Lobby/);
    assert.equal(renderer.root.findAll((n) => n.type === 'select').length, 1);
    for (const label of ['3', '5', '10', '15', '25', 'Europa', 'Asien', 'Afrika', 'Nordamerika', 'Südamerika', 'Ozeanien']) {
      assert.equal(button(renderer, new RegExp(`^${label}$`)).length, 1, label);
    }
    assert.deepEqual(renderer.root.findAll((n) => n.type === 'option').map(textOf), ['30 s', '1 min', '2 min', '3 min', '5 min', 'Unbegrenzt']);

    // At least one continent is required.
    await click(button(renderer, /Alle abwählen/)[0]);
    assert.equal(button(renderer, /Solo-Spiel starten/)[0].props.disabled, true);
    assert.match(pageText(renderer), /mindestens einen Kontinent/);
    await click(button(renderer, /^Ozeanien$/)[0]);
    await click(button(renderer, /^Europa$/)[0]);
    await click(button(renderer, /^NMPZ/)[0]);
    await click(button(renderer, /^10$/)[0]);
    await act(async () => { renderer.root.find((n) => n.type === 'select').props.onChange({ target: { value: 'none' } }); });

    await click(button(renderer, /Solo-Spiel starten/)[0]);
    assert.match(pageText(renderer), /fehlgeschlagen/);
    await click(button(renderer, /Solo-Spiel starten/)[0]);
    const [first, second] = requests.filter((r) => r.name === 'geo_solo_create');
    const { p_request, ...settings } = first.body;
    assert.deepEqual(settings, { p_provider: 'mock', p_mode: 'nmpz', p_rounds: 10, p_continents: ['EU', 'OC'], p_guess_seconds: null });
    assert.match(String(p_request), /^[0-9a-f-]{36}$/);
    assert.deepEqual(second.body, first.body);
    assert.equal(second.authorization, 'Bearer token-a');
    assert.match(pageText(renderer), /Runde 1\/3/, 'opens the game');
    assert.ok(requests.every((r) => !/^geo_(game|my)_/.test(r.name)), 'the solo mode uses no duel endpoint');
    await act(async () => renderer.unmount());
  });

  it('plays guess → result → next round → last result → overview', async () => {
    let state: unknown = playing(2);
    rpc.geo_solo_state = () => state;
    rpc.geo_solo_guess = () => { state = scored(2); return 'ok'; };
    rpc.geo_solo_next = () => { state = playing(3); return 'ok'; };
    const renderer = await render(`/geo/solo/${GAME}`);
    assert.equal(renderer.root.find((n) => n.props['data-testid'] === 'mock-panorama').props['data-mode'], 'nmpz');
    assert.match(textOf(renderer.root.find((n) => n.props.role === 'timer')), /0:5[45]/);
    assert.match(pageText(renderer), /3\.465 Punkte/);
    assert.doesNotMatch(pageText(renderer), /Gegner|Mitspieler/);

    await placeMarker(renderer);
    await click(button(renderer, /Tipp abgeben/)[0]);
    assert.deepEqual(requests.find((r) => r.name === 'geo_solo_guess')!.body, { p_game: GAME, p_round: 2, p_lat: 0, p_lng: 0 });
    assert.match(pageText(renderer), /Runde 2Asien.*5\.000.*Entfernung0 m/s);
    assert.match(pageText(renderer), /Tatsächlicher Standort.*Dein Tipp/s);
    assert.equal(renderer.root.findAll((n) => n.props.role === 'timer').length, 0);

    await click(button(renderer, /Nächste Runde/)[0]);
    assert.deepEqual(requests.find((r) => r.name === 'geo_solo_next')!.body, { p_game: GAME, p_round: 2 });
    assert.match(pageText(renderer), /Runde 3\/3/);
    assert.ok(button(renderer, /Setze einen Punkt/)[0].props.disabled, 'the marker is reset');

    // Time runs out while the player hesitates; the server ends the game.
    rpc.geo_solo_guess = () => { state = finished(); return 'too_late'; };
    await placeMarker(renderer);
    await click(button(renderer, /Tipp abgeben/)[0]);
    assert.match(pageText(renderer), /Die Zeit ist abgelaufen/);
    await click(button(renderer, /Zur Gesamtübersicht/)[0]);
    const summary = pageText(renderer);
    for (const part of [/8\.465 Punkte/, /15\.000 möglichen/, /Ø Punkte pro Runde2\.822/, /Gesamtdistanz550 km/, /Ø Entfernung275 km/, /Dauer4 min 5 s/,
      /Beste RundeRunde 2 · 5\.000 Punkte · 0 m/, /Schlechteste RundeRunde 3 · 0 Punkte · Kein Tipp/, /1 Runde ohne Tipp/]) assert.match(summary, part);
    await click(button(renderer, /^Runde 1550 km3\.465$/)[0]);
    assert.ok(renderer.root.findAll((n) => String(n.props['aria-label'] ?? '').startsWith('Ergebnis von Runde 1')).length > 0);
    await act(async () => renderer.unmount());
  });

  it('opens a finished game directly in the overview', async () => {
    rpc.geo_solo_state = () => finished();
    const renderer = await render(`/geo/solo/${GAME}`);
    assert.match(pageText(renderer), /Endergebnis/);
    assert.deepEqual(soloCalls(), ['geo_solo_state'], 'no polling after the end');
    await act(async () => renderer.unmount());
  });

  it('reconnects after a dropped connection and treats a repeated guess as stored', async () => {
    let offline = true;
    let state: unknown = playing(1);
    rpc.geo_solo_state = () => (offline ? new Response('', { status: 503 }) : state);
    const renderer = await render(`/geo/solo/${GAME}`);
    assert.match(pageText(renderer), /Verbindung unterbrochen/);
    offline = false;
    await act(async () => { await sleep(3_200); });
    assert.doesNotMatch(pageText(renderer), /Verbindung unterbrochen/);
    assert.match(pageText(renderer), /Runde 1\/3/);
    // The first attempt was stored, but its response got lost.
    rpc.geo_solo_guess = () => { state = scored(1); return 'already_guessed'; };
    await placeMarker(renderer);
    await click(button(renderer, /Tipp abgeben/)[0]);
    assert.match(pageText(renderer), /3\.465/);
    assert.equal(renderer.root.findAll((n) => n.props.role === 'alert').length, 0);
    await act(async () => renderer.unmount());
  });

  it('asks before ending a game early', async () => {
    let state: Record<string, unknown> = playing(1);
    rpc.geo_solo_state = () => state;
    rpc.geo_solo_leave = () => { state = { ...state, game: game({ status: 'aborted' }) }; return 'ok'; };
    const renderer = await render(`/geo/solo/${GAME}`);
    await click(button(renderer, /^\s*Beenden$/)[0]);
    assert.ok(!soloCalls().includes('geo_solo_leave'));
    await click(button(renderer, /Wirklich beenden/)[0]);
    assert.match(pageText(renderer), /zählt nicht für deine Statistik/);
    await act(async () => renderer.unmount());
  });

  it('shows solo statistics, resumes a running game and explains a missing migration', async () => {
    rpc.geo_solo_history = () => [
      { id: GAME, status: 'running', mode: 'move', round_count: 5, created_at: iso(0), points: 4200 },
    ];
    rpc.geo_solo_stats = () => ({
      games: 3, rounds: 11, total_points: 33000, average_game_points: 11000, average_round_points: 3000, high_score: 14321, best_distance_km: 0.4,
      high_scores: [{ round_count: 3, points: 9001 }, { round_count: 5, points: 14321 }],
      by_mode: [{ mode: 'move', games: 2, average_round_points: 3100 }, { mode: 'nmpz', games: 1, average_round_points: 2500 }],
      by_continent: [{ continent: 'OC', rounds: 11, average_round_points: 3000 }],
    });
    const renderer = await render('/geo/solo');
    const text = pageText(renderer);
    for (const part of [/Highscore14\.321/, /33\.000/, /Beste Entfernung400 m/, /3 Runden9\.001 Punkte/, /NMPZ1 Spiel · Ø 2\.500/, /Ozeanien11 Runden/, /bisher 4\.200 Punkte/]) assert.match(text, part);
    assert.equal(button(renderer, /Solo-Spiel starten/).length, 0);
    assert.ok(renderer.root.findAll((n) => n.type === 'a' && n.props.href === `/geo/solo/${GAME}`).length >= 1);
    await act(async () => renderer.unmount());

    const missing = () => Response.json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 });
    rpc.geo_solo_history = missing;
    rpc.geo_solo_stats = missing;
    const broken = await render('/geo/solo');
    assert.match(pageText(broken), /Solo-Modus ist auf dem Server noch nicht eingerichtet/);
    await act(async () => broken.unmount());
  });

  it('polls only around server deadlines, and rejects account switches and malformed state', async () => {
    const { nextSoloPoll } = modules.game as { nextSoloPoll: (state: unknown) => number };
    const service = modules.service as { parseSoloState: (value: unknown) => unknown; fetchSoloState: (userId: string, id: string, signal: AbortSignal) => Promise<unknown> };
    const now = Date.now();
    const at = (ms: number) => new Date(now + ms).toISOString();
    const delay = (round: Record<string, unknown>) => nextSoloPoll(service.parseSoloState({ ...playing(), server_now: at(0), round: { round_no: 1, ...round } }));
    const scene = playing().round.scene;
    assert.equal(delay({ starts_at: at(3_000), deadline: at(33_000), scored: false }), 3_100);
    assert.equal(delay({ starts_at: at(-1_000), deadline: at(4_000), scored: false, scene }), 5_200);
    assert.equal(delay({ starts_at: at(-1_000), deadline: at(90_000), scored: false, scene }), 15_000);
    assert.equal(delay({ starts_at: at(-1_000), deadline: null, scored: false, scene }), 15_000);
    assert.equal(delay({ starts_at: at(-90_000), deadline: at(-1_190), scored: false, scene }), 300, 'never a tight loop');
    assert.equal(delay({ starts_at: at(-90_000), deadline: at(-30_000), scored: true }), 15_000);

    assert.throws(() => service.parseSoloState({ ...playing(), game: game({ mode: 'fly' }) }), /ungültige Antwort/);
    assert.throws(() => service.parseSoloState({ status: 'unavailable' }), /nicht \(mehr\) möglich/);
    session = { user: { id: B, is_anonymous: false }, access_token: 'token-b' };
    await assert.rejects(service.fetchSoloState(A, GAME, new AbortController().signal), /Konto hat sich geändert/);
    assert.equal(requests.length, 0);
  });
});
