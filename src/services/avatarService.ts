import { supabase } from '../lib/supabase';
import {
  isAvatarPathForUser,
  isValidAvatarPath,
  MAX_AVATAR_STORAGE_BYTES,
  PROFILE_AVATAR_BUCKET,
} from '../../supabase/functions/_shared/avatar.ts';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { getMyProfile } from './profileService';

export { PROFILE_AVATAR_BUCKET };

function requireSupabase() {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  return supabase;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function getFunctionError(error: Error): Promise<Error> {
  if (!(error instanceof FunctionsHttpError)) return error;
  let body: unknown;
  try {
    body = await error.context.clone().json();
  } catch {
    return error;
  }
  return isRecord(body) && typeof body.error === 'string' ? new Error(body.error) : error;
}

export function getPublicAvatarUrl(path: string | null): string | null {
  if (!path || !isValidAvatarPath(path) || !supabase) return null;
  return supabase.storage.from(PROFILE_AVATAR_BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function uploadProfileAvatar(
  userId: string,
  image: Blob,
  previousPath: string | null,
): Promise<{ path: string; warning?: string }> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(userId)) {
    throw new Error('Ungültiges Benutzerkonto.');
  }
  if (image.type !== 'image/webp' || image.size <= 0 || image.size > MAX_AVATAR_STORAGE_BYTES) {
    throw new Error('Das zugeschnittene Bild muss WebP sein und darf höchstens 3 MB groß sein.');
  }

  const client = requireSupabase();
  if (previousPath !== null && !isAvatarPathForUser(previousPath, userId)) {
    throw new Error('Das Profilbild gehört nicht zu diesem Benutzerkonto.');
  }

  const formData = new FormData();
  formData.set('action', 'upload');
  formData.set('image', image, 'avatar.webp');
  formData.set('previousPath', previousPath ?? '');

  const { data, error } = await client.functions.invoke('avatar-storage', { body: formData });
  if (error) throw await getFunctionError(error);
  if (!isRecord(data) || typeof data.path !== 'string' || !isAvatarPathForUser(data.path, userId)) {
    throw new Error('Der Server hat keinen gültigen Profilbildpfad zurückgegeben.');
  }
  let profile;
  try {
    profile = await getMyProfile(userId);
  } catch {
    throw new Error('Das Profilbild wurde hochgeladen, aber das gespeicherte Profil konnte nicht überprüft werden. Bitte lade die Seite neu.');
  }
  if (!profile || profile.avatar_path !== data.path) {
    throw new Error('Das Profilbild wurde hochgeladen, aber nicht im Profil bestätigt. Bitte lade die Seite neu.');
  }
  return {
    path: data.path,
    ...(typeof data.warning === 'string' ? { warning: data.warning } : {}),
  };
}

export async function removeProfileAvatar(
  userId: string,
  path: string,
): Promise<{ warning?: string }> {
  if (!isAvatarPathForUser(path, userId)) {
    throw new Error('Das Profilbild gehört nicht zu diesem Benutzerkonto.');
  }

  const client = requireSupabase();
  const { data, error } = await client.functions.invoke('avatar-storage', { body: { action: 'delete', path } });
  if (error) throw await getFunctionError(error);
  if (!isRecord(data) || data.removed !== true) throw new Error('Der Server hat das Entfernen nicht bestätigt.');
  return typeof data.warning === 'string' ? { warning: data.warning } : {};
}
