import { isGeoContinent, isGeoMode } from '../lib/geo/config';
import type { GeoContinent, GeoMode, GeoProvider, GeoSettings } from '../lib/geo/config';
import type { Database, Json } from '../types/database';
import {
  GeoActionError, INVALID_RESPONSE, arr, bool, call, expectOk, latLng, num, obj, oneOf, optNum, optStr, statusError, statusOf, str,
} from './geoService';
import type { GeoLatLng, GeoScene } from './geoService';

/** Geo Challenge solo RPCs. As in duels, the server decides access, timing, targets and points. */

export interface GeoSoloResult {
  roundNo: number;
  continent: GeoContinent;
  target: GeoLatLng;
  guess: GeoLatLng | null;
  distanceKm: number | null;
  points: number;
}

export interface GeoSoloSummary {
  points: number;
  averagePoints: number;
  distanceKm: number | null;
  averageDistanceKm: number | null;
  missedRounds: number;
  bestRound: number;
  worstRound: number;
  durationSeconds: number;
}

export interface GeoSoloState {
  serverNow: string;
  game: {
    id: string;
    status: 'running' | 'finished' | 'aborted';
    provider: GeoProvider;
    mode: GeoMode;
    roundCount: number;
    continents: GeoContinent[];
    guessSeconds: number | null;
    currentRound: number;
  };
  round: { roundNo: number; startsAt: string | null; deadline: string | null; scored: boolean; scene: GeoScene | null };
  results: GeoSoloResult[];
  summary: GeoSoloSummary | null;
}

export interface GeoSoloListItem {
  id: string;
  status: 'running' | 'finished';
  mode: GeoMode;
  roundCount: number;
  createdAt: string;
  points: number;
}

export interface GeoSoloStats {
  games: number;
  rounds: number;
  totalPoints: number;
  averageGamePoints: number | null;
  averageRoundPoints: number | null;
  highScore: number | null;
  bestDistanceKm: number | null;
  highScores: { roundCount: number; points: number }[];
  byMode: { mode: GeoMode; games: number; averageRoundPoints: number }[];
  byContinent: { continent: GeoContinent; rounds: number; averageRoundPoints: number }[];
}

type SoloRpc = Extract<keyof Database['public']['Functions'], `geo_solo_${string}`>;

/** The duel mode may already be installed while the solo migration is not: say which part is missing. */
async function soloCall<Name extends SoloRpc>(userId: string, name: Name, args: Database['public']['Functions'][Name]['Args'], signal: AbortSignal) {
  try {
    return await call(userId, name, args, signal);
  } catch (error) {
    if (error instanceof GeoActionError && error.status === 'not_installed') {
      throw new GeoActionError('Der Solo-Modus ist auf dem Server noch nicht eingerichtet.', error.status);
    }
    throw error;
  }
}

function geoMode(value: Json | undefined): GeoMode {
  if (!isGeoMode(value)) throw new Error(INVALID_RESPONSE);
  return value;
}
function geoContinent(value: Json | undefined): GeoContinent {
  if (!isGeoContinent(value)) throw new Error(INVALID_RESPONSE);
  return value;
}

export function parseSoloState(value: unknown): GeoSoloState {
  const root = obj(value);
  const status = str(root.status);
  if (status !== 'ok') throw statusError(status);
  const game = obj(root.game);
  const round = obj(root.round);
  let scene: GeoScene | null = null;
  if (round.scene !== undefined && round.scene !== null) {
    const s = obj(round.scene);
    scene = { panoRef: str(s.pano_ref), heading: num(s.heading), pitch: num(s.pitch) };
  }
  let summary: GeoSoloSummary | null = null;
  if (root.summary !== null && root.summary !== undefined) {
    const s = obj(root.summary);
    summary = {
      points: num(s.points), averagePoints: num(s.average_points), distanceKm: optNum(s.distance_km),
      averageDistanceKm: optNum(s.average_distance_km), missedRounds: num(s.missed_rounds),
      bestRound: num(s.best_round), worstRound: num(s.worst_round), durationSeconds: num(s.duration_seconds),
    };
  }
  return {
    serverNow: str(root.server_now),
    game: {
      id: str(game.id),
      status: oneOf(game.status, ['running', 'finished', 'aborted'] as const),
      provider: oneOf(game.provider, ['google', 'mock'] as const),
      mode: geoMode(game.mode),
      roundCount: num(game.round_count),
      continents: arr(game.continents).map(geoContinent),
      guessSeconds: optNum(game.guess_seconds),
      currentRound: num(game.current_round),
    },
    round: { roundNo: num(round.round_no), startsAt: optStr(round.starts_at), deadline: optStr(round.deadline), scored: bool(round.scored), scene },
    results: arr(root.results).map((item) => {
      const r = obj(item);
      return {
        roundNo: num(r.round_no), continent: geoContinent(r.continent), target: latLng(r.target),
        guess: r.guess === null || r.guess === undefined ? null : latLng(r.guess),
        distanceKm: optNum(r.distance_km), points: num(r.points),
      };
    }),
    summary,
  };
}

/** Creates and starts a game. Send the same requestId again when the response of an attempt was lost. */
export async function createSoloGame(userId: string, provider: GeoProvider, settings: GeoSettings, requestId: string, signal: AbortSignal): Promise<string> {
  const o = obj(await soloCall(userId, 'geo_solo_create', {
    p_provider: provider, p_mode: settings.mode, p_rounds: settings.rounds, p_continents: settings.continents,
    p_guess_seconds: settings.guessSeconds, p_request: requestId,
  }, signal));
  if (o.status === 'busy') throw new GeoActionError('Du hast bereits ein laufendes Solo-Spiel. Spiele es zu Ende oder beende es zuerst.', 'busy');
  expectOk(o);
  return str(o.game_id);
}

export async function submitSoloGuess(userId: string, gameId: string, round: number, guess: GeoLatLng, signal: AbortSignal): Promise<void> {
  if (!Number.isFinite(guess.lat) || !Number.isFinite(guess.lng) || Math.abs(guess.lat) > 90 || Math.abs(guess.lng) > 180) {
    throw statusError('invalid');
  }
  const status = statusOf(await soloCall(userId, 'geo_solo_guess', { p_game: gameId, p_round: round, p_lat: guess.lat, p_lng: guess.lng }, signal));
  // A retry after a lost response finds the first guess stored: that is success, and the next state shows it.
  if (status !== 'ok' && status !== 'already_guessed') throw statusError(status);
}

/** Starts the round after finishedRound. Repeating the request is harmless. */
export async function startNextSoloRound(userId: string, gameId: string, finishedRound: number, signal: AbortSignal): Promise<void> {
  expectOk(await soloCall(userId, 'geo_solo_next', { p_game: gameId, p_round: finishedRound }, signal));
}

export async function leaveSoloGame(userId: string, gameId: string, signal: AbortSignal): Promise<void> {
  expectOk(await soloCall(userId, 'geo_solo_leave', { p_game: gameId }, signal));
}

export async function fetchSoloState(userId: string, gameId: string, signal: AbortSignal): Promise<GeoSoloState> {
  return parseSoloState(await soloCall(userId, 'geo_solo_state', { p_game: gameId }, signal));
}

export async function listSoloGames(userId: string, signal: AbortSignal): Promise<GeoSoloListItem[]> {
  return arr(await soloCall(userId, 'geo_solo_history', {}, signal)).map((item) => {
    const o = obj(item);
    return {
      id: str(o.id), status: oneOf(o.status, ['running', 'finished'] as const), mode: geoMode(o.mode),
      roundCount: num(o.round_count), createdAt: str(o.created_at), points: num(o.points),
    };
  });
}

export async function fetchSoloStats(userId: string, signal: AbortSignal): Promise<GeoSoloStats> {
  const o = obj(await soloCall(userId, 'geo_solo_stats', {}, signal));
  return {
    games: num(o.games), rounds: num(o.rounds), totalPoints: num(o.total_points),
    averageGamePoints: optNum(o.average_game_points), averageRoundPoints: optNum(o.average_round_points),
    highScore: optNum(o.high_score), bestDistanceKm: optNum(o.best_distance_km),
    highScores: arr(o.high_scores).map((item) => {
      const h = obj(item);
      return { roundCount: num(h.round_count), points: num(h.points) };
    }),
    byMode: arr(o.by_mode).map((item) => {
      const m = obj(item);
      return { mode: geoMode(m.mode), games: num(m.games), averageRoundPoints: num(m.average_round_points) };
    }),
    byContinent: arr(o.by_continent).map((item) => {
      const c = obj(item);
      return { continent: geoContinent(c.continent), rounds: num(c.rounds), averageRoundPoints: num(c.average_round_points) };
    }),
  };
}
