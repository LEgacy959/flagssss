import { accountClient } from './friendsService';
import type { Json } from '../types/database';

export type DuelRegion = 'ALL' | 'EU' | 'AS' | 'AF' | 'AM' | 'OC';
export type DuelStatus = 'pending' | 'running' | 'finished' | 'declined' | 'cancelled' | 'expired' | 'forfeited';
export type DuelAction = 'accept' | 'decline' | 'cancel' | 'forfeit';

export interface DuelState {
  id: string;
  status: DuelStatus;
  is_challenger: boolean;
  opponent_id: string | null;
  opponent_name: string;
  duration: number;
  region: DuelRegion;
  created_at: string;
  starts_at: string | null;
  ends_at: string | null;
  server_now: string;
  my_score: number;
  opponent_score: number;
  question_index: number;
  flag: string | null;
  result: 'won' | 'lost' | null;
}

function parseDuel(value: Json): DuelState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ungültige Duellantwort vom Server.');
  const { id, status, is_challenger, opponent_id, opponent_name, duration, region, created_at, starts_at, ends_at,
    server_now, my_score, opponent_score, question_index, flag, result } = value;
  if (typeof id !== 'string' || (status !== 'pending' && status !== 'running' && status !== 'finished'
    && status !== 'declined' && status !== 'cancelled' && status !== 'expired' && status !== 'forfeited')
    || typeof is_challenger !== 'boolean' || (opponent_id !== null && typeof opponent_id !== 'string')
    || typeof opponent_name !== 'string' || typeof duration !== 'number'
    || (region !== 'ALL' && region !== 'EU' && region !== 'AS' && region !== 'AF' && region !== 'AM' && region !== 'OC')
    || typeof created_at !== 'string' || (starts_at !== null && typeof starts_at !== 'string')
    || (ends_at !== null && typeof ends_at !== 'string') || typeof server_now !== 'string'
    || typeof my_score !== 'number' || typeof opponent_score !== 'number' || typeof question_index !== 'number'
    || (flag !== null && (typeof flag !== 'string' || !/^[a-z]{2}$/.test(flag)))
    || (result !== null && result !== 'won' && result !== 'lost')) {
    throw new Error('Ungültige Duellantwort vom Server.');
  }
  return { id, status, is_challenger, opponent_id, opponent_name, duration, region, created_at, starts_at, ends_at,
    server_now, my_score, opponent_score, question_index, flag, result };
}

export async function listDuels(userId: string, signal: AbortSignal): Promise<DuelState[]> {
  const client = await accountClient(userId);
  return listDuelsWithClient(client, signal);
}

export async function listDuelsWithClient(client: Awaited<ReturnType<typeof accountClient>>, signal: AbortSignal): Promise<DuelState[]> {
  const { data, error } = await client.rpc('friend_duel_list').abortSignal(signal);
  if (error) throw new Error(error.message);
  return data.map(parseDuel);
}

export async function getDuel(userId: string, id: string, signal: AbortSignal): Promise<DuelState> {
  const client = await accountClient(userId);
  const { data, error } = await client.rpc('friend_duel_state', { p_id: id }).abortSignal(signal);
  if (error) throw new Error(error.message);
  return parseDuel(data);
}

export async function createDuel(userId: string, target: string, duration: number, region: DuelRegion, signal: AbortSignal): Promise<string> {
  const client = await accountClient(userId);
  const { data, error } = await client.rpc('friend_duel_create', { p_target: target, p_duration: duration, p_region: region }).abortSignal(signal);
  if (error) throw new Error(error.message);
  return data;
}

export async function actOnDuel(userId: string, id: string, action: DuelAction, signal: AbortSignal): Promise<void> {
  const client = await accountClient(userId);
  const { data, error } = await client.rpc('friend_duel_action', { p_id: id, p_action: action }).abortSignal(signal);
  if (error) throw new Error(error.message);
  if (data !== 'ok') throw new Error('Diese Duellaktion ist nicht mehr verfügbar. Bitte lade das Duell erneut.');
}

export async function answerDuel(userId: string, id: string, index: number, answer: string, signal: AbortSignal): Promise<boolean> {
  const client = await accountClient(userId);
  const { data, error } = await client.rpc('friend_duel_answer', { p_id: id, p_index: index, p_answer: answer }).abortSignal(signal);
  if (error) throw new Error(error.message);
  if (data === 'correct') return true;
  if (data === 'incorrect') return false;
  if (data === 'too_fast') throw new Error('Bitte warte einen kurzen Moment vor der nächsten Antwort.');
  throw new Error('Die Antwort ist nicht mehr aktuell. Bitte prüfe die Verbindung.');
}
