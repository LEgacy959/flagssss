import { AccountProgress, AccountRun, parseAccountProgress, parseRunHistory } from '../lib/accountProgress';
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

/**
 * Server-side progress and the latest counted runs of the signed-in regular account
 * (get_my_account_progress, get_my_run_history). Never reads or sends local progress.
 */
export async function fetchAccountProgress(userId: string): Promise<{ progress: AccountProgress; history: AccountRun[] }> {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const user = sessionData.session?.user;
  if (!user || user.id !== userId || user.is_anonymous) {
    throw new Error('Das angemeldete Konto hat sich geändert. Bitte melde dich erneut an.');
  }
  const [progressResult, historyResult] = await Promise.all([
    supabase.rpc('get_my_account_progress'),
    supabase.rpc('get_my_run_history', { p_limit: 50, p_before: null }),
  ]);
  if (progressResult.error) throw progressResult.error;
  if (historyResult.error) throw historyResult.error;
  return { progress: parseAccountProgress(progressResult.data), history: parseRunHistory(historyResult.data) };
}
