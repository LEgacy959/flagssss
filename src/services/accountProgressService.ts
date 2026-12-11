import { defaultStore, sanitizeStore, Store } from '../lib/storage';
import { supabase } from '../lib/supabase';

export interface AccountProgress {
  store: Store;
  revision: number;
}

export class AccountProgressConflictError extends Error {
  constructor() {
    super('Ein anderes Gerät hat den Kontospielstand geändert. Die lokale Änderung wurde nicht überschrieben.');
    this.name = 'AccountProgressConflictError';
  }
}

function client() {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  return supabase;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isConflict(error: { code?: string; message?: string }) {
  return error.code === '40001' || error.message?.includes('account_progress_conflict');
}

export async function loadMyAccountProgress(userId: string): Promise<AccountProgress> {
  const { data, error } = await client().rpc('load_my_account_progress', { p_user_id: userId });
  if (error) throw error;
  if (data === null) return { store: defaultStore(), revision: 0 };
  if (!isRecord(data) || !('progress' in data) || typeof data.revision !== 'number' || !Number.isSafeInteger(data.revision) || data.revision < 1) {
    throw new Error('Der Server hat keinen gültigen Kontospielstand zurückgegeben.');
  }
  return { store: sanitizeStore(data.progress), revision: data.revision };
}

export async function saveMyAccountProgress(userId: string, store: Store, expectedRevision: number): Promise<number> {
  const { data, error } = await client().rpc('save_my_account_progress', {
    p_user_id: userId,
    p_progress: JSON.parse(JSON.stringify(store)),
    p_expected_revision: expectedRevision,
  });
  if (error) {
    if (isConflict(error)) throw new AccountProgressConflictError();
    throw error;
  }
  if (typeof data !== 'number' || !Number.isSafeInteger(data) || data < 1) {
    throw new Error('Der Server hat das Speichern des Kontospielstands nicht bestätigt.');
  }
  return data;
}
