import { supabase } from '../lib/supabase';

/**
 * Total XP of the signed-in regular account, read from the server ledger
 * (get_my_verified_run_xp). Local XP is never read, sent or merged.
 */
export async function fetchAccountXp(userId: string): Promise<number> {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const user = sessionData.session?.user;
  if (!user || user.id !== userId || user.is_anonymous) {
    throw new Error('Das angemeldete Konto hat sich geändert. Bitte melde dich erneut an.');
  }
  const { data, error } = await supabase.rpc('get_my_verified_run_xp');
  if (error) throw error;
  const total = typeof data === 'string' ? Number(data) : data;
  if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) {
    throw new Error('Der Server hat ungültige Konto-XP zurückgegeben.');
  }
  return total;
}
