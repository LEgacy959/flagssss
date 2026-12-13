import { supabase } from '../lib/supabase';
import { requireAvatarKey } from './profileService';
import type { AvatarKey } from './profileService';

/** Ranking partitions served by the cloud leaderboard RPCs (server-verified runs only). */
export type LeaderboardScope = 'overall' | 'mode' | 'continent' | 'daily' | 'weekly';

export const LEADERBOARD_PAGE_SIZE = 25;

export interface LeaderboardRow {
  rank: number;
  user_id: string;
  username: string;
  avatar_key: AvatarKey;
  avatar_path: string | null;
  best_score: number;
  total_points: number;
  games_played: number;
  accuracy: number;
  is_me: boolean;
}

export interface PlayerRank {
  rank: number;
  best_score: number;
  total_points: number;
  games_played: number;
  accuracy: number;
}

/** Start of the current UTC week (Monday) as YYYY-MM-DD, matching the server's weekly partition. */
export function utcWeekKey(date = new Date()): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

const toNumber = (value: unknown): number => {
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) throw new Error('Der Server hat eine ungültige Rangliste zurückgegeben.');
  return parsed;
};

/** Ensures the request runs for the expected regular account; a changed session must not show another account's ranking. */
async function accountSession(userId: string) {
  if (!supabase) throw new Error('Die Rangliste ist ohne Online-Verbindung nicht verfügbar.');
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error('Die Anmeldung konnte nicht geprüft werden.');
  const user = data.session?.user;
  if (!user || user.id !== userId || user.is_anonymous) throw new Error('Das angemeldete Konto hat sich geändert. Bitte lade die Rangliste neu.');
  return supabase;
}

export async function getLeaderboardPage(
  userId: string,
  scope: LeaderboardScope,
  scopeKey: string,
  offset: number,
  signal: AbortSignal,
): Promise<LeaderboardRow[]> {
  const client = await accountSession(userId);
  const { data, error } = await client
    .rpc('get_cloud_leaderboard', { p_scope: scope, p_scope_key: scopeKey, p_limit: LEADERBOARD_PAGE_SIZE, p_offset: offset })
    .abortSignal(signal);
  if (error) throw new Error('Die Rangliste konnte nicht geladen werden.');
  if (!Array.isArray(data)) throw new Error('Der Server hat eine ungültige Rangliste zurückgegeben.');
  return data.map((row) => {
    if (typeof row.user_id !== 'string' || typeof row.username !== 'string' || typeof row.is_me !== 'boolean') {
      throw new Error('Der Server hat eine ungültige Rangliste zurückgegeben.');
    }
    return {
      rank: toNumber(row.rank),
      user_id: row.user_id,
      username: row.username,
      avatar_key: requireAvatarKey(row.avatar_key),
      avatar_path: row.avatar_path ?? null,
      best_score: toNumber(row.best_score),
      total_points: toNumber(row.total_points),
      games_played: toNumber(row.games_played),
      accuracy: toNumber(row.accuracy),
      is_me: row.is_me,
    };
  });
}

export async function getMyLeaderboardRank(userId: string, scope: LeaderboardScope, scopeKey: string, signal: AbortSignal): Promise<PlayerRank | null> {
  const client = await accountSession(userId);
  const { data, error } = await client
    .rpc('get_my_cloud_leaderboard_rank', { p_scope: scope, p_scope_key: scopeKey })
    .abortSignal(signal);
  if (error) throw new Error('Dein Rang konnte nicht geladen werden.');
  if (!Array.isArray(data)) throw new Error('Der Server hat einen ungültigen Rang zurückgegeben.');
  const row = data[0];
  if (!row) return null;
  return {
    rank: toNumber(row.rank),
    best_score: toNumber(row.best_score),
    total_points: toNumber(row.total_points),
    games_played: toNumber(row.games_played),
    accuracy: toNumber(row.accuracy),
  };
}
