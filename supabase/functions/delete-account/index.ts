import { authenticate, enforceRateLimit } from '../_shared/auth.ts';
import { isValidAvatarFilename, PROFILE_AVATAR_BUCKET } from '../_shared/avatar.ts';
import { ApiError, handleError, jsonResponse } from '../_shared/http.ts';

type AdminClient = Awaited<ReturnType<typeof authenticate>>['admin'];

async function removeProfileAvatars(admin: AdminClient, userId: string) {
  const bucket = admin.storage.from(PROFILE_AVATAR_BUCKET);
  while (true) {
    const { data, error } = await bucket.list(userId, { limit: 100 });
    if (error) throw error;
    if (!data?.length) return;

    if (data.some((item: { id: string | null; name: string }) => item.id === null || !isValidAvatarFilename(item.name))) {
      throw new Error('Der Avatar-Speicher enthält einen unerwarteten Ordner und konnte nicht sicher gelöscht werden.');
    }

    const paths = data.map((item: { id: string | null; name: string }) => `${userId}/${item.name}`);
    const { error: removeError } = await bucket.remove(paths);
    if (removeError) throw removeError;
  }
}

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

    await removeProfileAvatars(admin, user.id);
    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) throw error;
    try {
      await removeProfileAvatars(admin, user.id);
    } catch (cleanupError) {
      console.error('FLAGORA could not remove avatars after account deletion', { userId: user.id, cleanupError });
      throw new ApiError('Das Konto wurde gelöscht, aber die abschließende Profilbild-Bereinigung ist fehlgeschlagen. Bitte kontaktiere den Support.', 500);
    }
    return jsonResponse({ deleted: true });
  } catch (error) {
    return handleError(error);
  }
});
