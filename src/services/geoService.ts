import { createClient } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { features } from '../lib/features';
import type { Database, Json } from '../types/database';
import { isGeoContinent, isGeoMode } from '../lib/geo/config';
import type { GeoContinent, GeoMode, GeoProvider, GeoSettings } from '../lib/geo/config';

/**
 * Geo Challenge RPCs. The server is the authority for access, timing, hidden targets and scoring; this layer only
 * forwards requests with the initiating account's token and validates the shape of the responses.
 */

export type GeoRole = 'owner' | 'member';

export interface GeoAccess {
  member: boolean;
  role: GeoRole | null;
  invitationsEnabled: boolean;
}

export interface GeoInvitation {
  id: string;
  createdAt: string;
  expiresAt: string;
  createdBy: string;
  createdByName: string | null;
  usedByName: string | null;
  usedAt: string | null;
  state: 'open' | 'used' | 'expired' | 'revoked';
}

export interface GeoLatLng { lat: number; lng: number }

export interface GeoGuessResult extends GeoLatLng {
  userId: string;
  distanceKm: number | null;
  points: number;
}

export interface GeoRoundResult {
  roundNo: number;
  target: GeoLatLng;
  guesses: GeoGuessResult[];
  winner: string | null;
}

export interface GeoScene { panoRef: string; heading: number; pitch: number }

export interface GeoRoundState {
  roundNo: number;
  startsAt: string | null;
  deadline: string | null;
  closesAt: string | null;
  firstGuessAt: string | null;
  scored: boolean;
  readyNext: boolean;
  myGuess: (GeoLatLng & { submittedAt: string }) | null;
  opponentGuessed: boolean;
  scene: GeoScene | null;
}

export interface GeoPlayer { userId: string; username: string; role: 'host' | 'guest' }

export interface GeoSummaryPlayer {
  userId: string;
  points: number;
  roundsWon: number;
  roundsLost: number;
  roundsDrawn: number;
  missedRounds: number;
  distanceKm: number | null;
}

export interface GeoGameState {
  serverNow: string;
  me: string;
  game: {
    id: string;
    status: 'lobby' | 'running' | 'finished' | 'cancelled';
    provider: GeoProvider;
    mode: GeoMode;
    roundCount: number;
    continents: GeoContinent[];
    guessSeconds: number | null;
    graceSeconds: number | null;
    guestReady: boolean;
    currentRound: number;
    role: 'host' | 'guest' | 'visitor';
  };
  players: GeoPlayer[];
  round: GeoRoundState | null;
  results: GeoRoundResult[];
  summary: { winner: string | null; forfeitedBy: string | null; players: GeoSummaryPlayer[] } | null;
}

export interface GeoGameListItem {
  id: string;
  status: 'lobby' | 'running' | 'finished';
  mode: GeoMode;
  roundCount: number;
  createdAt: string;
  opponentName: string | null;
  /** The opponent deleted their account: the game is kept, the name is gone. */
  opponentDeleted: boolean;
}

export interface GeoStats {
  games: number;
  wins: number;
  losses: number;
  draws: number;
  roundsGuessed: number;
  totalPoints: number;
  averagePoints: number | null;
  averageDistanceKm: number | null;
  bestPoints: number | null;
  perfectRounds: number;
}

export interface GeoMember {
  userId: string;
  username: string;
  role: GeoRole;
  status: 'active' | 'removed' | 'banned';
  invitedByName: string | null;
  joinedAt: string;
}

export interface GeoLocationOverview {
  counts: { provider: GeoProvider; continent: GeoContinent; active: number; total: number }[];
  recent: { id: string; continent: GeoContinent; lat: number; lng: number; heading: number; panoRef: string; active: boolean }[];
}

export const INVALID_RESPONSE = 'Der Server hat eine ungültige Antwort zurückgegeben.';
const STATUS_MESSAGES: Record<string, string> = {
  rate_limited: 'Zu viele Anfragen. Bitte warte einen Moment und versuche es erneut.',
  invalid: 'Die Eingabe ist ungültig.',
  unavailable: 'Diese Aktion ist nicht (mehr) möglich.',
  busy: 'Du hast bereits ein offenes Geo-Challenge-Spiel. Beende oder verlasse es zuerst.',
  disabled: 'Einladungen sind derzeit deaktiviert.',
  too_many_open: 'Du hast bereits 20 offene Einladungen. Widerrufe zuerst eine davon.',
  not_ready: 'Dein Mitspieler hat seine Teilnahme noch nicht bestätigt.',
  not_enough_locations: 'Für die gewählten Kontinente gibt es nicht genug Standorte. Wähle weitere Kontinente oder weniger Runden.',
  not_started: 'Die Runde hat noch nicht begonnen.',
  too_late: 'Die Zeit ist abgelaufen. Dein Tipp wurde nicht mehr gewertet.',
  already_guessed: 'Du hast in dieser Runde bereits getippt.',
  duplicate: 'Dieser Standort ist bereits gespeichert.',
};

export class GeoActionError extends Error {
  constructor(message: string, readonly status: string) {
    super(message);
  }
}

export function statusError(status: string): GeoActionError {
  return new GeoActionError(STATUS_MESSAGES[status] ?? INVALID_RESPONSE, status);
}

/** Maps a PostgREST error to a German message without leaking internals. */
function rpcError(error: { message?: string; code?: string }): Error {
  const message = error.message ?? '';
  if (message.includes('Kein Zugang zu Geo Challenge')) return new GeoActionError('Du hast keinen Zugang zu Geo Challenge.', 'forbidden');
  if (message.includes('Nur der Besitzer')) return new GeoActionError('Nur der Besitzer darf diese Aktion ausführen.', 'forbidden');
  if (message.includes('reguläres Konto')) return new GeoActionError('Für Geo Challenge ist ein reguläres Konto erforderlich.', 'forbidden');
  if (error.code === 'PGRST202' || message.includes('Could not find the function')) {
    return new GeoActionError('Geo Challenge ist auf dem Server noch nicht eingerichtet.', 'not_installed');
  }
  return new Error('Die Geo-Challenge-Anfrage ist fehlgeschlagen. Bitte versuche es erneut.');
}

/** A client bound to the account that started the request; rejects if the session changed meanwhile. */
async function accountClient(userId: string) {
  if (!features.geoChallenge) throw new GeoActionError('Geo Challenge ist noch nicht freigeschaltet.', 'feature_disabled');
  const url = import.meta.env.VITE_SUPABASE_URL?.trim();
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (!supabase || !url || !key) throw new GeoActionError('Online-Funktionen sind nicht eingerichtet.', 'offline');
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error('Die Anmeldung konnte nicht geprüft werden.');
  if (!data.session || data.session.user.id !== userId || data.session.user.is_anonymous) {
    throw new GeoActionError('Das angemeldete Konto hat sich geändert. Bitte lade die Seite neu.', 'account_changed');
  }
  return createClient<Database>(url, key, {
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

type Functions = Database['public']['Functions'];
type GeoRpc = Extract<keyof Functions, `geo_${string}`>;

export async function call<Name extends GeoRpc>(userId: string, name: Name, args: Functions[Name]['Args'], signal: AbortSignal): Promise<Functions[Name]['Returns']> {
  const client = await accountClient(userId);
  // supabase-js overloads cannot narrow a generic function name; args and result are typed by the signature above.
  const { data, error } = await (client.rpc as (fn: string, params: unknown) => { abortSignal(s: AbortSignal): PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }> })(name, args).abortSignal(signal);
  if (error) throw rpcError(error);
  return data as Functions[Name]['Returns'];
}

// ----- parsing ----------------------------------------------------------------------------------------------

type Obj = Record<string, Json | undefined>;

export function obj(value: unknown): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(INVALID_RESPONSE);
  return value as Obj;
}
export function arr(value: unknown): Json[] {
  if (!Array.isArray(value)) throw new Error(INVALID_RESPONSE);
  return value;
}
export function str(value: unknown): string {
  if (typeof value !== 'string') throw new Error(INVALID_RESPONSE);
  return value;
}
export function optStr(value: unknown): string | null {
  return value === null || value === undefined ? null : str(value);
}
export function num(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(INVALID_RESPONSE);
  return value;
}
export function optNum(value: unknown): number | null {
  return value === null || value === undefined ? null : num(value);
}
export function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error(INVALID_RESPONSE);
  return value;
}
export function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) throw new Error(INVALID_RESPONSE);
  return value as T;
}
export function latLng(value: unknown): GeoLatLng {
  const o = obj(value);
  return { lat: num(o.lat), lng: num(o.lng) };
}
export function statusOf(value: unknown): string {
  return typeof value === 'string' ? value : str(obj(value).status);
}
export function expectOk(value: unknown): void {
  const status = statusOf(value);
  if (status !== 'ok') throw statusError(status);
}

export function parseGameState(value: unknown): GeoGameState {
  const root = obj(value);
  const status = str(root.status);
  if (status !== 'ok') throw statusError(status);
  const game = obj(root.game);
  const continents = arr(game.continents).map((c) => {
    if (!isGeoContinent(c)) throw new Error(INVALID_RESPONSE);
    return c;
  });
  if (!isGeoMode(game.mode)) throw new Error(INVALID_RESPONSE);
  let round: GeoRoundState | null = null;
  if (root.round !== null && root.round !== undefined) {
    const r = obj(root.round);
    const myGuess = r.my_guess === null || r.my_guess === undefined ? null : { ...latLng(r.my_guess), submittedAt: str(obj(r.my_guess).submitted_at) };
    let scene: GeoScene | null = null;
    if (r.scene !== undefined && r.scene !== null) {
      const s = obj(r.scene);
      scene = { panoRef: str(s.pano_ref), heading: num(s.heading), pitch: num(s.pitch) };
    }
    round = {
      roundNo: num(r.round_no),
      startsAt: optStr(r.starts_at),
      deadline: optStr(r.deadline),
      closesAt: optStr(r.closes_at),
      firstGuessAt: optStr(r.first_guess_at),
      scored: bool(r.scored),
      readyNext: r.ready_next === true,
      myGuess,
      opponentGuessed: bool(r.opponent_guessed),
      scene,
    };
  }
  const results = arr(root.results).map((item) => {
    const r = obj(item);
    return {
      roundNo: num(r.round_no),
      target: latLng(r.target),
      guesses: arr(r.guesses).map((g) => {
        const o = obj(g);
        return { userId: str(o.user_id), lat: num(o.lat), lng: num(o.lng), distanceKm: optNum(o.distance_km), points: num(o.points) };
      }),
      winner: optStr(r.winner),
    };
  });
  let summary: GeoGameState['summary'] = null;
  if (root.summary !== null && root.summary !== undefined) {
    const s = obj(root.summary);
    summary = {
      winner: optStr(s.winner),
      forfeitedBy: optStr(s.forfeited_by),
      players: arr(s.players).filter((p) => obj(p).user_id !== null).map((p) => {
        const o = obj(p);
        return {
          userId: str(o.user_id), points: num(o.points), roundsWon: num(o.rounds_won), roundsLost: num(o.rounds_lost),
          roundsDrawn: num(o.rounds_drawn), missedRounds: num(o.missed_rounds), distanceKm: optNum(o.distance_km),
        };
      }),
    };
  }
  return {
    serverNow: str(root.server_now),
    me: str(root.me),
    game: {
      id: str(game.id),
      status: oneOf(game.status, ['lobby', 'running', 'finished', 'cancelled'] as const),
      provider: oneOf(game.provider, ['google', 'mock'] as const),
      mode: game.mode,
      roundCount: num(game.round_count),
      continents,
      guessSeconds: optNum(game.guess_seconds),
      graceSeconds: optNum(game.grace_seconds),
      guestReady: bool(game.guest_ready),
      currentRound: num(game.current_round),
      role: oneOf(game.role, ['host', 'guest', 'visitor'] as const),
    },
    players: arr(root.players).map((p) => {
      const o = obj(p);
      return { userId: str(o.user_id), username: str(o.username), role: oneOf(o.role, ['host', 'guest'] as const) };
    }),
    round,
    results,
    summary,
  };
}

// ----- access and invitations -------------------------------------------------------------------------------

export async function fetchGeoAccess(userId: string, signal: AbortSignal): Promise<GeoAccess> {
  const o = obj(await call(userId, 'geo_access', {}, signal));
  const member = bool(o.member);
  return {
    member,
    role: member ? oneOf(o.role, ['owner', 'member'] as const) : null,
    invitationsEnabled: o.invitations_enabled === true,
  };
}

export async function createInvitation(userId: string, signal: AbortSignal): Promise<{ token: string; expiresAt: string }> {
  const o = obj(await call(userId, 'geo_invitation_create', {}, signal));
  expectOk(o);
  const token = str(o.token);
  if (!/^[0-9a-f]{64}$/.test(token)) throw new Error(INVALID_RESPONSE);
  return { token, expiresAt: str(o.expires_at) };
}

/** The token travels in the URL fragment, which browsers never send to servers or in Referer headers. */
export function invitationLink(token: string, origin = window.location.origin): string {
  return `${origin}/geo/invite#${token}`;
}

export function readInvitationToken(hash: string): string | null {
  const token = hash.replace(/^#/, '').trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(token) ? token : null;
}

export async function listInvitations(userId: string, signal: AbortSignal): Promise<GeoInvitation[]> {
  return arr(await call(userId, 'geo_invitation_list', {}, signal)).map((item) => {
    const o = obj(item);
    return {
      id: str(o.id), createdAt: str(o.created_at), expiresAt: str(o.expires_at), createdBy: str(o.created_by),
      createdByName: optStr(o.created_by_name), usedByName: optStr(o.used_by_name), usedAt: optStr(o.used_at),
      state: oneOf(o.state, ['open', 'used', 'expired', 'revoked'] as const),
    };
  });
}

export async function revokeInvitation(userId: string, id: string, signal: AbortSignal): Promise<void> {
  expectOk(await call(userId, 'geo_invitation_revoke', { p_id: id }, signal));
}

const ACCEPT_MESSAGES: Record<string, string> = {
  invalid: 'Dieser Einladungslink ist ungültig.',
  expired: 'Diese Einladung ist abgelaufen. Bitte frage nach einem neuen Link.',
  used: 'Diese Einladung wurde bereits verwendet.',
  revoked: 'Diese Einladung wurde widerrufen.',
  disabled: 'Einladungen sind derzeit deaktiviert.',
  banned: 'Dein Konto ist für Geo Challenge gesperrt.',
  rate_limited: 'Zu viele Versuche. Bitte warte zehn Minuten.',
};

/** Returns 'joined' or 'already_member'; throws a German message for every rejection. */
export async function acceptInvitation(userId: string, token: string, signal: AbortSignal): Promise<'joined' | 'already_member'> {
  const status = statusOf(await call(userId, 'geo_invitation_accept', { p_token: token }, signal));
  if (status === 'ok') return 'joined';
  if (status === 'already_member') return 'already_member';
  throw new GeoActionError(ACCEPT_MESSAGES[status] ?? INVALID_RESPONSE, status);
}

// ----- games --------------------------------------------------------------------------------------------------

/**
 * Creates a lobby. requestId identifies one create attempt: send the same ID again when the previous response was
 * lost (timeout, connection drop), and the server returns the game it already created instead of 'busy'.
 */
export async function createGame(userId: string, provider: GeoProvider, settings: GeoSettings, requestId: string, signal: AbortSignal): Promise<string> {
  const o = obj(await call(userId, 'geo_game_create', {
    p_provider: provider, p_mode: settings.mode, p_rounds: settings.rounds, p_continents: settings.continents,
    p_guess_seconds: settings.guessSeconds, p_grace_seconds: settings.graceSeconds, p_request: requestId,
  }, signal));
  expectOk(o);
  return str(o.game_id);
}

export async function updateGame(userId: string, gameId: string, settings: GeoSettings, signal: AbortSignal): Promise<void> {
  expectOk(await call(userId, 'geo_game_update', {
    p_game: gameId, p_mode: settings.mode, p_rounds: settings.rounds, p_continents: settings.continents,
    p_guess_seconds: settings.guessSeconds, p_grace_seconds: settings.graceSeconds,
  }, signal));
}

export async function joinGame(userId: string, gameId: string, signal: AbortSignal): Promise<void> {
  expectOk(await call(userId, 'geo_game_join', { p_game: gameId }, signal));
}

export type GeoGameAction = 'ready' | 'unready' | 'start' | 'leave' | 'next';

export async function gameAction(userId: string, gameId: string, action: GeoGameAction, signal: AbortSignal): Promise<void> {
  expectOk(await call(userId, 'geo_game_action', { p_game: gameId, p_action: action }, signal));
}

export async function submitGuess(userId: string, gameId: string, round: number, guess: GeoLatLng, signal: AbortSignal): Promise<void> {
  if (!Number.isFinite(guess.lat) || !Number.isFinite(guess.lng) || Math.abs(guess.lat) > 90 || Math.abs(guess.lng) > 180) {
    throw statusError('invalid');
  }
  const status = statusOf(await call(userId, 'geo_game_guess', { p_game: gameId, p_round: round, p_lat: guess.lat, p_lng: guess.lng }, signal));
  // A retry after a lost response finds the first guess stored: that is success, and the next state shows it.
  if (status !== 'ok' && status !== 'already_guessed') throw statusError(status);
}

export async function fetchGameState(userId: string, gameId: string, signal: AbortSignal): Promise<GeoGameState> {
  return parseGameState(await call(userId, 'geo_game_state', { p_game: gameId }, signal));
}

export async function listMyGames(userId: string, signal: AbortSignal): Promise<GeoGameListItem[]> {
  return arr(await call(userId, 'geo_my_games', {}, signal)).map((item) => {
    const o = obj(item);
    if (!isGeoMode(o.mode)) throw new Error(INVALID_RESPONSE);
    return {
      id: str(o.id), status: oneOf(o.status, ['lobby', 'running', 'finished'] as const), mode: o.mode,
      roundCount: num(o.round_count), createdAt: str(o.created_at), opponentName: optStr(o.opponent_name),
      opponentDeleted: bool(o.has_opponent) && o.opponent_name === null,
    };
  });
}

export async function fetchMyStats(userId: string, signal: AbortSignal): Promise<GeoStats> {
  const o = obj(await call(userId, 'geo_my_stats', {}, signal));
  return {
    games: num(o.games), wins: num(o.wins), losses: num(o.losses), draws: num(o.draws),
    roundsGuessed: num(o.rounds_guessed), totalPoints: num(o.total_points), averagePoints: optNum(o.average_points),
    averageDistanceKm: optNum(o.average_distance_km), bestPoints: optNum(o.best_points), perfectRounds: num(o.perfect_rounds),
  };
}

// ----- owner ------------------------------------------------------------------------------------------------

export async function listMembers(userId: string, signal: AbortSignal): Promise<GeoMember[]> {
  return arr(await call(userId, 'geo_owner_members', {}, signal)).map((item) => {
    const o = obj(item);
    return {
      userId: str(o.user_id), username: str(o.username), role: oneOf(o.role, ['owner', 'member'] as const),
      status: oneOf(o.status, ['active', 'removed', 'banned'] as const), invitedByName: optStr(o.invited_by_name),
      joinedAt: str(o.joined_at),
    };
  });
}

export async function memberAction(userId: string, target: string, action: 'remove' | 'ban' | 'unban', signal: AbortSignal): Promise<void> {
  expectOk(await call(userId, 'geo_owner_member_action', { p_user: target, p_action: action }, signal));
}

export async function updateOwnerSettings(userId: string, invitationsEnabled: boolean, revokeOpen: boolean, signal: AbortSignal): Promise<void> {
  expectOk(await call(userId, 'geo_owner_settings', { p_invitations_enabled: invitationsEnabled, p_revoke_open: revokeOpen }, signal));
}

export async function fetchLocations(userId: string, signal: AbortSignal): Promise<GeoLocationOverview> {
  const o = obj(await call(userId, 'geo_owner_locations', {}, signal));
  return {
    counts: arr(o.counts).map((item) => {
      const c = obj(item);
      if (!isGeoContinent(c.continent)) throw new Error(INVALID_RESPONSE);
      return { provider: oneOf(c.provider, ['google', 'mock'] as const), continent: c.continent, active: num(c.active), total: num(c.total) };
    }),
    recent: arr(o.recent).map((item) => {
      const l = obj(item);
      if (!isGeoContinent(l.continent)) throw new Error(INVALID_RESPONSE);
      return { id: str(l.id), continent: l.continent, lat: num(l.lat), lng: num(l.lng), heading: num(l.heading), panoRef: str(l.pano_ref), active: bool(l.active) };
    }),
  };
}

export async function addLocation(
  userId: string,
  location: { continent: GeoContinent; lat: number; lng: number; heading: number; pitch: number; panoRef: string },
  signal: AbortSignal,
): Promise<void> {
  expectOk(await call(userId, 'geo_owner_location_add', {
    p_provider: 'google', p_continent: location.continent, p_lat: location.lat, p_lng: location.lng,
    p_heading: location.heading, p_pitch: location.pitch, p_pano_ref: location.panoRef,
  }, signal));
}

export async function setLocationActive(userId: string, id: string, active: boolean, signal: AbortSignal): Promise<void> {
  expectOk(await call(userId, 'geo_owner_location_set_active', { p_id: id, p_active: active }, signal));
}
