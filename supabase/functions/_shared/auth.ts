import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { ApiError } from './http.ts';

export async function authenticate(request: Request) {
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const authorization = request.headers.get('Authorization');
  if (!url || !anonKey || !serviceRoleKey) throw new ApiError('Supabase-Funktionen sind nicht vollständig konfiguriert.', 500);
  if (!authorization?.startsWith('Bearer ')) throw new ApiError('Anmeldung erforderlich.', 401);

  const authClient = createClient(url, anonKey, { global: { headers: { Authorization: authorization } } });
  const { data: { user }, error } = await authClient.auth.getUser();
  if (error || !user) throw new ApiError('Anmeldung ist ungültig oder abgelaufen.', 401);

  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return { admin, user };
}

export type RateLimitedAction = 'run-answer' | 'run-next' | 'run-hint' | 'run-submit' | 'legacy-import' | 'delete-account' | 'avatar-update';

export async function enforceRateLimit(
  admin: ReturnType<typeof createClient>,
  userId: string,
  action: RateLimitedAction,
): Promise<void> {
  const { error } = action === 'avatar-update'
    ? await admin.rpc('consume_avatar_action_limit', { p_user_id: userId })
    : await admin.rpc('consume_game_action_limit', { p_user_id: userId, p_action: action });
  if (!error) return;
  if (error.message.includes('rate limit exceeded')) {
    throw new ApiError('Zu viele Anfragen. Bitte warte einen Moment und versuche es erneut.', 429);
  }
  throw error;
}

export function requireUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new ApiError(`${label} ist ungültig.`);
  }
  return value;
}
