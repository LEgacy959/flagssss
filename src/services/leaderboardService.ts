import { supabase } from '../lib/supabase';
import { requireAvatarKey } from './profileService';
import type { AvatarKey } from './profileService';

export type LeaderboardScope = 'overall' | 'mode' | 'continent' | 'daily';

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
}

export interface PlayerRank {
  rank: number;
  best_score: number;
  total_points: number;
  games_played: number;
}

export interface LeaderboardPage {
  rows: LeaderboardRow[];
  avatarWarning: boolean;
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
): Promise<LeaderboardPage> {
  const { data, error } = await requireSupabase().rpc('get_leaderboard_page', {
    p_scope: scope,
    p_scope_key: scopeKey,
    p_search: search,
    p_limit: limit,
    p_offset: offset,
  });
  if (error) throw error;
  const missingPaths = data.filter((row) => row.avatar_path === undefined);
  let avatarPaths = new Map<string, string | null>();
  let avatarWarning = false;
  if (missingPaths.length) {
    try {
      const { data: profiles, error: profileError } = await requireSupabase()
        .from('profiles')
        .select('id, avatar_path')
        .in('id', missingPaths.map((row) => row.user_id));
      if (profileError) throw profileError;
      avatarPaths = new Map(profiles.map((profile) => [profile.id, profile.avatar_path]));
      if (missingPaths.some((row) => !avatarPaths.has(row.user_id))) {
        console.warn('FLAGORA: Einige Ranglistenprofile sind nicht verfügbar.');
        avatarWarning = true;
      }
    } catch (profileError) {
      console.warn('FLAGORA: Profilbilder der Rangliste konnten nicht geladen werden.', profileError);
      avatarWarning = true;
    }
  }
  return {
    rows: data.map((row) => ({
      ...row,
      avatar_path: row.avatar_path === undefined ? avatarPaths.get(row.user_id) ?? null : row.avatar_path,
      avatar_key: requireAvatarKey(row.avatar_key),
    })),
    avatarWarning,
  };
}

export async function getMyLeaderboardRank(scope: LeaderboardScope, scopeKey: string): Promise<PlayerRank | null> {
  const { data, error } = await requireSupabase().rpc('get_my_leaderboard_rank', {
    p_scope: scope,
    p_scope_key: scopeKey,
  });
  if (error) throw error;
  return data[0] ?? null;
}
