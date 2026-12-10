import { supabase } from '../lib/supabase';
import type { Database } from '../types/database';
import { sanitizeLegacySnapshot } from '../lib/legacySnapshot.ts';
import type { LegacySnapshot } from '../lib/legacySnapshot.ts';

export type GameRun = Database['public']['Tables']['game_runs']['Row'];

export async function getMyGameHistory(userId: string, limit = 25): Promise<GameRun[]> {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase
    .from('game_runs')
    .select('*')
    .eq('user_id', userId)
    .order('submitted_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}

export async function getLatestLegacyHistory(userId: string): Promise<LegacySnapshot['history']> {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase
    .from('legacy_imports')
    .select('imported_data')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? sanitizeLegacySnapshot(data.imported_data).history : [];
}
