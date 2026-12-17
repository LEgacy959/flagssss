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

const CLAIMS_ALGORITHM = 'ES256';
const ACCOUNT_ROLE = 'authenticated';
const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVALID_LOGIN = 'Anmeldung ist ungültig oder abgelaufen.';

export type ClaimsAuthConfig = {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
  /** Tests only: replaces the network for the JWKS request and the admin client. */
  fetch?: typeof fetch;
};

/** Reads the JWT header without trusting it, so that non-ES256 tokens never reach getClaims' getUser() fallback. */
function tokenAlgorithm(token: string): unknown {
  const [header, payload, signature, ...rest] = token.split('.');
  if (!header || !payload || !signature || rest.length) return undefined;
  try {
    const base64 = header.replace(/-/g, '+').replace(/_/g, '/');
    const parsed: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>).alg : undefined;
  } catch {
    return undefined;
  }
}

function hasAccountAudience(aud: unknown): boolean {
  return aud === ACCOUNT_ROLE || (Array.isArray(aud) && aud.includes(ACCOUNT_ROLE));
}

/**
 * Verifies the access token locally instead of asking the Auth server (one gateway round trip less):
 * ES256 signature against the project's JWKS (cached by supabase-js for 10 minutes), expiry, role,
 * audience and a regular (non-anonymous) account.
 *
 * Limitation: a token stays accepted until it expires even after sign-out or session revocation
 * (at most the JWT lifetime, 1 hour by default), and bans are not seen. Use it only for in-run
 * requests whose SQL functions check run ownership; run-start and run-submit (XP) keep authenticate().
 */
export function createClaimsAuthenticator(config: ClaimsAuthConfig) {
  const clientOptions = config.fetch ? { global: { fetch: config.fetch } } : {};
  const verifier = createClient(config.url, config.anonKey, {
    ...clientOptions,
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  return async (request: Request) => {
    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) throw new ApiError('Anmeldung erforderlich.', 401);
    const token = authorization.slice('Bearer '.length).trim();
    if (tokenAlgorithm(token) !== CLAIMS_ALGORITHM) throw new ApiError(INVALID_LOGIN, 401);

    const { data, error } = await verifier.auth.getClaims(token);
    if (error) {
      if (error.name === 'AuthRetryableFetchError' || (error.status ?? 0) >= 500) {
        throw new ApiError('Die Anmeldung konnte gerade nicht geprüft werden. Bitte versuche es erneut.', 503);
      }
      throw new ApiError(INVALID_LOGIN, 401);
    }
    if (!data || data.header.alg !== CLAIMS_ALGORITHM) throw new ApiError(INVALID_LOGIN, 401);

    const { claims } = data;
    if (
      typeof claims.sub !== 'string'
      || !USER_ID_PATTERN.test(claims.sub)
      || claims.role !== ACCOUNT_ROLE
      || !hasAccountAudience(claims.aud)
      || typeof claims.exp !== 'number'
      || claims.exp * 1000 <= Date.now()
    ) throw new ApiError(INVALID_LOGIN, 401);
    if (claims.is_anonymous === true) throw new ApiError('Für Online-Runden ist ein reguläres Konto erforderlich.', 403);
    if (claims.is_anonymous !== false) throw new ApiError(INVALID_LOGIN, 401);

    const admin = createClient(config.url, config.serviceRoleKey, {
      ...clientOptions,
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return { admin, user: { id: claims.sub } };
  };
}

let claimsAuthenticator: ReturnType<typeof createClaimsAuthenticator> | undefined;

/** authenticate() with local JWT verification for run-answer, run-next and run-hint; see createClaimsAuthenticator. */
export async function authenticateClaims(request: Request) {
  if (!claimsAuthenticator) {
    const url = Deno.env.get('SUPABASE_URL');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !anonKey || !serviceRoleKey) throw new ApiError('Supabase-Funktionen sind nicht vollständig konfiguriert.', 500);
    claimsAuthenticator = createClaimsAuthenticator({ url, anonKey, serviceRoleKey });
  }
  return claimsAuthenticator(request);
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
