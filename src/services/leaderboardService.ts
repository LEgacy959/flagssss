import { supabase } from '../lib/supabase';
import { requireAvatarKey } from './profileService';
import type { AvatarKey } from './profileService';

export type LeaderboardScope = 'overall' | 'mode' | 'continent' | 'daily';

export interface LeaderboardRow {
  rank: number;
  user_id: string;
  username: string;
  avatar_key: AvatarKey;
  best_score: number;
  total_points: number;
  games_played: number;
  accuracy: number;
}

export interface PlayerRank {
  rank: number;
  best_score: number;
  total_points: number;
  games_played: number;
}

function requireSupabase() {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  return supabase;
}

export async function getLeaderboardPage(
  scope: LeaderboardScope,
  scopeKey: string,
  search: string,
  limit: number,
  offset: number,
): Promise<LeaderboardRow[]> {
  const { data, error } = await requireSupabase().rpc('get_leaderboard_page', {
    p_scope: scope,
    p_scope_key: scopeKey,
    p_search: search,
    p_limit: limit,
    p_offset: offset,
  });
  if (error) throw error;
  return data.map((row) => ({ ...row, avatar_key: requireAvatarKey(row.avatar_key) }));
}

export async function getMyLeaderboardRank(scope: LeaderboardScope, scopeKey: string): Promise<PlayerRank | null> {
  const { data, error } = await requireSupabase().rpc('get_my_leaderboard_rank', {
    p_scope: scope,
    p_scope_key: scopeKey,
  });
  if (error) throw error;
  return data[0] ?? null;
}
