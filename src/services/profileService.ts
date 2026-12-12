import { supabase } from '../lib/supabase';

export const AVATAR_STYLES = [
  { key: 'indigo', className: 'bg-indigo-500/80' },
  { key: 'sky', className: 'bg-sky-500/80' },
  { key: 'emerald', className: 'bg-emerald-500/80' },
  { key: 'amber', className: 'bg-amber-500/80' },
  { key: 'rose', className: 'bg-rose-500/80' },
  { key: 'violet', className: 'bg-violet-500/80' },
] as const;

export type AvatarKey = (typeof AVATAR_STYLES)[number]['key'];

export interface PublicProfile {
  id: string;
  username: string;
  avatar_key: AvatarKey;
  avatar_path: string | null;
  created_at: string;
  games_played: number;
  total_points: number;
  best_score: number;
  total_correct: number;
  total_answers: number;
  accuracy: number;
  countries_played: number;
}

export interface Profile {
  id: string;
  username: string;
  avatar_key: AvatarKey;
  avatar_path: string | null;
  created_at: string;
}

function requireSupabase() {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  return supabase;
}

export function requireAvatarKey(value: string): AvatarKey {
  const style = AVATAR_STYLES.find((item) => item.key === value);
  if (!style) throw new Error('Das Profil enthält eine ungültige Avatar-Auswahl.');
  return style.key;
}

export async function getPublicAvatarPaths(userIds: string[], signal?: AbortSignal): Promise<{ paths: Map<string, string | null>; warning: boolean }> {
  const paths = new Map<string, string | null>();
  try {
    const query = requireSupabase()
      .from('profiles')
      .select('id, avatar_path')
      .in('id', userIds);
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) throw error;
    for (const profile of data) paths.set(profile.id, profile.avatar_path);
    if (userIds.some((id) => !paths.has(id))) {
      console.warn('FLAGORA: Einige Profilbilder sind nicht verfügbar.');
      return { paths, warning: true };
    }
    return { paths, warning: false };
  } catch (error) {
    if (!signal?.aborted) console.warn('FLAGORA: Profilbilder konnten nicht geladen werden.', error);
    return { paths, warning: true };
  }
}

export async function getMyProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await requireSupabase()
    .from('profiles')
    .select('id, username, avatar_key, avatar_path, created_at')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data ? { ...data, avatar_key: requireAvatarKey(data.avatar_key) } : null;
}

export async function getPublicProfile(userId: string): Promise<PublicProfile | null> {
  const { data, error } = await requireSupabase()
    .from('public_profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  if (data.avatar_path === undefined) {
    let avatarPath: string | null = null;
    try {
      const { data: profile, error: profileError } = await requireSupabase()
        .from('profiles')
        .select('avatar_path')
        .eq('id', userId)
        .single();
      if (profileError) throw profileError;
      avatarPath = profile.avatar_path;
    } catch (profileError) {
      console.warn('FLAGORA: Das öffentliche Profilbild konnte nicht geladen werden.', profileError);
    }
    return { ...data, avatar_path: avatarPath, avatar_key: requireAvatarKey(data.avatar_key) };
  }
  return { ...data, avatar_path: data.avatar_path, avatar_key: requireAvatarKey(data.avatar_key) };
}

export async function updateMyProfile(userId: string, username: string, avatarKey: AvatarKey): Promise<Profile> {
  const normalized = username.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(normalized)) {
    throw new Error('Der Nutzername muss 3–20 Zeichen haben und darf nur Buchstaben, Zahlen und _ enthalten.');
  }
  const { data, error } = await requireSupabase()
    .from('profiles')
    .update({ username: normalized, avatar_key: avatarKey })
    .eq('id', userId)
    .select('id, username, avatar_key, avatar_path, created_at')
    .single();
  if (error) throw error;
  return { ...data, avatar_key: requireAvatarKey(data.avatar_key) };
}
