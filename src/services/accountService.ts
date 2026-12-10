import { supabase } from '../lib/supabase';

export async function deleteMyAccount(): Promise<void> {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase.functions.invoke('delete-account', { body: {} });
  if (error) throw error;
  if (typeof data !== 'object' || data === null || !('deleted' in data) || data.deleted !== true) {
    throw new Error('Der Server hat die Kontolöschung nicht bestätigt.');
  }
  const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
  if (signOutError) throw new Error('Das Konto wurde gelöscht, aber die lokale Sitzung konnte nicht beendet werden.');
}
