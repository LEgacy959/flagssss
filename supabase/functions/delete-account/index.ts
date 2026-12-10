import { authenticate, enforceRateLimit } from '../_shared/auth.ts';
import { ApiError, handleError, jsonResponse } from '../_shared/http.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return jsonResponse({}, 200);
  if (request.method !== 'POST') return jsonResponse({ error: 'Methode nicht erlaubt.' }, 405);

  try {
    const { admin, user } = await authenticate(request);
    await enforceRateLimit(admin, user.id, 'delete-account');
    const lastSignIn = user.last_sign_in_at ? new Date(user.last_sign_in_at).getTime() : 0;
    if (!lastSignIn || Date.now() - lastSignIn > 15 * 60 * 1000) {
      throw new ApiError('Bitte melde dich erneut an, bevor du dein Konto löschst.', 403);
    }

    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) throw error;
    return jsonResponse({ deleted: true });
  } catch (error) {
    return handleError(error);
  }
});
