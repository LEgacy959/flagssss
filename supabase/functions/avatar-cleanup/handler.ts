import type { authenticate } from '../_shared/auth.ts';
import { isAvatarPathForUser, PROFILE_AVATAR_BUCKET } from '../_shared/avatar.ts';
import { jsonResponse } from '../_shared/http.ts';

type AdminClient = Awaited<ReturnType<typeof authenticate>>['admin'];

async function sameSecret(actual: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(actual)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

export function createAvatarCleanupHandler(dependencies: { secret: string | undefined; admin: AdminClient }) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') return jsonResponse({ error: 'Methode nicht erlaubt.' }, 405);
    if (!dependencies.secret || dependencies.secret.length < 32) {
      console.error('FLAGORA avatar cleanup secret is not configured');
      return jsonResponse({ error: 'Bereinigung ist nicht konfiguriert.' }, 500);
    }
    const supplied = request.headers.get('x-avatar-cleanup-secret') ?? '';
    if (!await sameSecret(supplied, dependencies.secret)) return jsonResponse({ error: 'Nicht autorisiert.' }, 401);

    try {
      const { data: claims, error: claimError } = await dependencies.admin.rpc('claim_avatar_cleanup', { p_limit: 50 });
      if (claimError) throw claimError;
      if (!Array.isArray(claims)) throw new Error('Invalid cleanup claim response');
      let failed = 0;
      for (const claim of claims) {
        if (
          typeof claim?.path !== 'string'
          || typeof claim.user_id !== 'string'
          || typeof claim.claim_token !== 'string'
          || !isAvatarPathForUser(claim.path, claim.user_id)
        ) {
          console.error('FLAGORA avatar cleanup rejected an invalid claim');
          failed += 1;
          continue;
        }
        const { error: removeError } = await dependencies.admin.storage.from(PROFILE_AVATAR_BUCKET).remove([claim.path]);
        if (removeError) {
          console.error('FLAGORA avatar cleanup failed to remove an object', removeError);
          failed += 1;
        }
        const { data: finished, error: finishError } = await dependencies.admin.rpc('finish_avatar_cleanup', {
          p_path: claim.path,
          p_claim_token: claim.claim_token,
          p_success: !removeError,
        });
        if (finishError || finished !== true) {
          console.error('FLAGORA avatar cleanup could not confirm the claim', finishError);
          failed += 1;
        }
      }
      return jsonResponse({ processed: claims.length, failed }, failed ? 503 : 200);
    } catch (error) {
      console.error('FLAGORA avatar cleanup failed', error);
      return jsonResponse({ error: 'Bereinigung fehlgeschlagen.' }, 500);
    }
  };
}
