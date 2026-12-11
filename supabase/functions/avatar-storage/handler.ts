import type { authenticate, enforceRateLimit } from '../_shared/auth.ts';
import {
  decodeAvatarWebp,
  isAvatarPathForUser,
  isValidAvatarFilename,
  MAX_AVATAR_REQUEST_BYTES,
  MAX_AVATAR_STORAGE_BYTES,
  PROFILE_AVATAR_BUCKET,
  validateAvatarUpload,
} from '../_shared/avatar.ts';
import { ApiError, jsonResponse } from '../_shared/http.ts';

const AVATAR_ACTION = 'avatar-update';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireCurrentAvatarPath(value: unknown, userId: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !isAvatarPathForUser(value, userId)) {
    throw new ApiError('Das gespeicherte Profilbild ist ungültig. Bitte lade dein Profil neu.', 409);
  }
  return value;
}

async function readBoundedBody(request: Request, limit: number): Promise<ArrayBuffer[]> {
  const lengthHeader = request.headers.get('content-length');
  if (lengthHeader !== null) {
    if (!/^\d+$/.test(lengthHeader) || Number(lengthHeader) > limit) {
      throw new ApiError('Die Anfrage ist zu groß.', 413);
    }
  }

  const reader = request.body?.getReader();
  if (!reader) throw new ApiError('Es wurde kein Profilbild übertragen.');

  const chunks: ArrayBuffer[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > limit) {
        await reader.cancel();
        throw new ApiError('Die Anfrage ist zu groß.', 413);
      }
      const chunk = new ArrayBuffer(value.byteLength);
      new Uint8Array(chunk).set(value);
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  return chunks;
}

async function readBoundedFormData(request: Request): Promise<FormData> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) {
    throw new ApiError('Ungültiges Upload-Format.');
  }
  const chunks = await readBoundedBody(request, MAX_AVATAR_REQUEST_BYTES);

  try {
    return await new Response(new Blob(chunks), {
      headers: { 'Content-Type': contentType },
    }).formData();
  } catch {
    throw new ApiError('Der Profilbild-Upload ist ungültig formatiert.');
  }
}

async function readBoundedJson(request: Request): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    throw new ApiError('Ungültiges Anfrageformat.');
  }
  const chunks = await readBoundedBody(request, 8192);
  let body: unknown;
  try {
    body = JSON.parse(await new Blob(chunks).text());
  } catch {
    throw new ApiError('Ungültiger JSON-Inhalt.');
  }
  if (!isRecord(body)) throw new ApiError('Ungültige Anfrage.');
  return body;
}

function validateFormFields(formData: FormData, allowedFields: string[]) {
  for (const [key] of formData.entries()) {
    if (!allowedFields.includes(key)) throw new ApiError('Die Anfrage enthält unerwartete Felder.');
  }
}

async function getProfile(admin: Awaited<ReturnType<typeof authenticate>>['admin'], userId: string) {
  const { data, error } = await admin
    .from('profiles')
    .select('id, avatar_path')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ApiError('Das Profil wurde nicht gefunden.', 404);
  return data;
}

async function uploadAvatar(
  admin: Awaited<ReturnType<typeof authenticate>>['admin'],
  userId: string,
  image: File,
  expectedPreviousPath: string | null,
  decode: (image: Uint8Array) => Promise<{ width: number; height: number }>,
): Promise<Response> {
  if (image.size > MAX_AVATAR_STORAGE_BYTES) throw new ApiError('Das Profilbild ist zu groß.', 413);
  const bytes = new Uint8Array(await image.arrayBuffer());
  const validationMessage = validateAvatarUpload(image.type, bytes);
  if (validationMessage) throw new ApiError(validationMessage);
  if (!await decodeAvatarWebp(bytes, decode)) {
    throw new ApiError('Das Profilbild konnte nicht als WebP dekodiert werden.');
  }

  const profile = await getProfile(admin, userId);
  const previousPath = requireCurrentAvatarPath(profile.avatar_path, userId);
  if (previousPath !== expectedPreviousPath) {
    throw new ApiError('Das Profilbild wurde zwischenzeitlich geändert. Lade das Profil neu.', 409);
  }

  const path = `${userId}/${crypto.randomUUID()}.webp`;
  if (!isValidAvatarFilename(path.slice(userId.length + 1))) {
    throw new Error('Could not generate a valid avatar filename.');
  }

  const bucket = admin.storage.from(PROFILE_AVATAR_BUCKET);
  const { error: uploadError } = await bucket.upload(path, bytes, {
    cacheControl: '31536000',
    contentType: 'image/webp',
    upsert: false,
  });
  if (uploadError) throw uploadError;

  let updateQuery = admin
    .from('profiles')
    .update({ avatar_path: path })
    .eq('id', userId);
  updateQuery = previousPath === null
    ? updateQuery.is('avatar_path', null)
    : updateQuery.eq('avatar_path', previousPath);
  const { data: updatedProfile, error: profileError } = await updateQuery.select('id, avatar_path').maybeSingle();

  if (profileError) {
    console.error('FLAGORA could not confirm the avatar profile update');
    throw new ApiError('Das Profilbild konnte nicht bestätigt werden. Bitte lade das Profil neu; möglicherweise ist eine spätere Speicherbereinigung nötig.', 500);
  }
  if (!updatedProfile) {
    const { error: cleanupError } = await bucket.remove([path]);
    if (cleanupError) {
      console.error('FLAGORA could not clean up an unlinked avatar upload');
      throw new ApiError('Das Profilbild wurde geändert; ein nicht verknüpftes Bild konnte nicht entfernt werden. Bitte kontaktiere den Support.', 500);
    }
    throw new ApiError('Das Profilbild wurde zwischenzeitlich geändert. Lade das Profil neu.', 409);
  }
  if (updatedProfile.avatar_path !== path) {
    console.error('FLAGORA avatar profile update returned a different path');
    throw new ApiError('Das Profilbild wurde im Profil nicht gespeichert. Bitte lade das Profil neu und kontaktiere den Support.', 500);
  }

  if (previousPath) {
    const { error: cleanupError } = await bucket.remove([previousPath]);
    if (cleanupError) {
      console.error('FLAGORA could not remove a replaced avatar');
      return jsonResponse({
        path,
        warning: 'Das neue Profilbild ist gespeichert; das alte Bild konnte nicht entfernt werden.',
      });
    }
  }

  return jsonResponse({ path });
}

async function removeAvatar(
  admin: Awaited<ReturnType<typeof authenticate>>['admin'],
  userId: string,
  pathValue: unknown,
): Promise<Response> {
  if (typeof pathValue !== 'string' || !isAvatarPathForUser(pathValue, userId)) {
    throw new ApiError('Das Profilbild gehört nicht zu diesem Benutzerkonto.', 403);
  }

  const profile = await getProfile(admin, userId);
  const currentPath = requireCurrentAvatarPath(profile.avatar_path, userId);
  if (currentPath !== pathValue) {
    throw new ApiError('Das Profilbild wurde zwischenzeitlich geändert. Lade das Profil neu.', 409);
  }

  const { data: clearedProfile, error: clearError } = await admin
    .from('profiles')
    .update({ avatar_path: null })
    .eq('id', userId)
    .eq('avatar_path', pathValue)
    .select('id')
    .maybeSingle();
  if (clearError) throw clearError;
  if (!clearedProfile) {
    throw new ApiError('Das Profilbild wurde zwischenzeitlich geändert. Lade das Profil neu.', 409);
  }

  const { error: removeError } = await admin.storage.from(PROFILE_AVATAR_BUCKET).remove([pathValue]);
  if (removeError) {
    console.error('FLAGORA could not confirm removal of an unlinked avatar');
    return jsonResponse({
      removed: true,
      warning: 'Das Profilbild wurde aus dem Profil entfernt, aber die Löschung der öffentlichen Datei konnte nicht bestätigt werden. Bitte kontaktiere den Support.',
    });
  }

  return jsonResponse({ removed: true });
}

export function createAvatarHandler(dependencies: {
  authenticate: typeof authenticate;
  enforceRateLimit: typeof enforceRateLimit;
  decode: (image: Uint8Array) => Promise<{ width: number; height: number }>;
}) {
  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return jsonResponse({}, 200);
    if (request.method !== 'POST') return jsonResponse({ error: 'Methode nicht erlaubt.' }, 405);

    try {
      const { admin, user } = await dependencies.authenticate(request);
      await dependencies.enforceRateLimit(admin, user.id, AVATAR_ACTION);

      const contentType = request.headers.get('content-type') ?? '';
      if (contentType.toLowerCase().startsWith('multipart/form-data')) {
        const formData = await readBoundedFormData(request);
        validateFormFields(formData, ['action', 'image', 'previousPath']);
        if (formData.getAll('action').length !== 1 || formData.get('action') !== 'upload') {
          throw new ApiError('Ungültige Avatar-Aktion.');
        }
        if (formData.getAll('image').length !== 1 || formData.getAll('previousPath').length !== 1) {
          throw new ApiError('Der Profilbild-Upload ist unvollständig.');
        }
        const image = formData.get('image');
        const previousPathValue = formData.get('previousPath');
        if (!(image instanceof File) || typeof previousPathValue !== 'string') {
          throw new ApiError('Der Profilbild-Upload ist ungültig.');
        }
        const previousPath = previousPathValue === ''
          ? null
          : requireCurrentAvatarPath(previousPathValue, user.id);
        return await uploadAvatar(admin, user.id, image, previousPath, dependencies.decode);
      }

      const body = await readBoundedJson(request);
      if (body.action !== 'delete' || typeof body.path !== 'string') {
        throw new ApiError('Ungültige Avatar-Aktion.');
      }
      if (Object.keys(body).some((key) => key !== 'action' && key !== 'path')) {
        throw new ApiError('Die Anfrage enthält unerwartete Felder.');
      }
      return await removeAvatar(admin, user.id, body.path);
    } catch (error) {
      if (error instanceof ApiError) return jsonResponse({ error: error.message }, error.status);
      console.error('FLAGORA avatar request failed');
      return jsonResponse({ error: 'Das Profilbild konnte nicht verarbeitet werden. Bitte versuche es erneut.' }, 500);
    }
  };
}
