import { LegacySnapshot } from '../lib/legacySnapshot.ts';
import { supabase } from '../lib/supabase';

export interface LegacyImportResult {
  synced: true;
  duplicate: boolean;
  migrationId: string;
  historyCount: number;
}

export async function importLegacySnapshot(snapshot: LegacySnapshot): Promise<LegacyImportResult> {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase.functions.invoke('legacy-import', { body: { snapshot } });
  if (error) throw error;
  if (
    typeof data !== 'object' ||
    data === null ||
    !('synced' in data) ||
    data.synced !== true ||
    !('duplicate' in data) ||
    typeof data.duplicate !== 'boolean' ||
    !('migrationId' in data) ||
    typeof data.migrationId !== 'string' ||
    !('historyCount' in data) ||
    typeof data.historyCount !== 'number'
  ) {
    throw new Error('Der Server hat den Importstatus nicht bestätigt.');
  }
  return {
    synced: true,
    duplicate: data.duplicate,
    migrationId: data.migrationId,
    historyCount: data.historyCount,
  };
}
