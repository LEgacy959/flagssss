import { createClient } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { features } from '../lib/features';
import type { Database } from '../types/database';
import { requireAvatarKey } from './profileService';
import type { AvatarKey } from './profileService';

export type FriendRelationship = 'none' | 'incoming' | 'outgoing' | 'friends' | 'blocked';
export type FriendAction = 'send' | 'accept' | 'decline' | 'cancel' | 'remove' | 'block' | 'unblock';

export interface FriendProfile {
  user_id: string;
  username: string;
  avatar_key: AvatarKey;
  avatar_path: string | null;
  relationship: FriendRelationship;
}

export async function accountClient(userId: string) {
  if (!features.friendsBackend) throw new Error('Die Freunde-Funktion ist noch nicht verfügbar.');
  const url = import.meta.env.VITE_SUPABASE_URL?.trim();
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (!supabase || !url || !key) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session || data.session.user.id !== userId || data.session.user.is_anonymous) {
    throw new Error('Das angemeldete Konto hat sich geändert. Bitte melde dich erneut an.');
  }
  return createClient<Database>(url, key, {
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function parseProfiles(rows: Database['public']['Functions']['friend_search']['Returns']): FriendProfile[] {
  return rows.map((row) => {
    const relationship = row.relationship;
    if (!row.user_id || !row.username || !row.avatar_key
      || (relationship !== 'none' && relationship !== 'incoming' && relationship !== 'outgoing'
        && relationship !== 'friends' && relationship !== 'blocked')) {
      throw new Error('Der Server hat einen ungültigen Freundschaftsstatus zurückgegeben.');
    }
    return {
      user_id: row.user_id, username: row.username, avatar_key: requireAvatarKey(row.avatar_key),
      avatar_path: row.avatar_path, relationship,
    };
  });
}

export async function listFriends(userId: string, signal: AbortSignal): Promise<FriendProfile[]> {
  const client = await accountClient(userId);
  const { data, error } = await client.rpc('friend_list').abortSignal(signal);
  if (error) throw new Error(error.message);
  return parseProfiles(data);
}

export async function searchFriends(userId: string, username: string, signal: AbortSignal): Promise<FriendProfile[]> {
  const normalized = username.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(normalized)) throw new Error('Bitte gib einen gültigen Nutzernamen mit 3–20 Zeichen ein.');
  const client = await accountClient(userId);
  const { data, error } = await client.rpc('friend_search', { p_username: normalized }).abortSignal(signal);
  if (error) throw new Error(error.message);
  if (data.some((row) => row.relationship === 'rate_limited')) throw new Error('Zu viele Suchanfragen. Bitte warte eine Minute.');
  if (data.some((row) => row.relationship === 'invalid')) throw new Error('Bitte gib einen gültigen Nutzernamen mit 3–20 Zeichen ein.');
  return parseProfiles(data);
}

export async function changeFriend(userId: string, target: string, action: FriendAction, signal: AbortSignal): Promise<void> {
  const client = await accountClient(userId);
  const { data, error } = await client.rpc('friend_mutate', { p_action: action, p_target: target }).abortSignal(signal);
  if (error) throw new Error(error.message);
  if (data === 'rate_limited') throw new Error('Zu viele Aktionen. Bitte warte und versuche es später erneut.');
  if (data === 'invalid') throw new Error('Ungültige Freundschaftsaktion.');
  if (data === 'unavailable') throw new Error('Die Freundschaftsaktion ist nicht verfügbar.');
  if (data !== 'ok') throw new Error('Der Server hat eine ungültige Antwort zurückgegeben.');
}
