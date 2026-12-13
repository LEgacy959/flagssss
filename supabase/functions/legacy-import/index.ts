import { legacySnapshotHash, sanitizeLegacySnapshot, stableJson } from '../../../src/lib/legacySnapshot.ts';
import { authenticate, enforceRateLimit } from '../_shared/auth.ts';
import { ApiError, handleError, jsonResponse, readJson } from '../_shared/http.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return jsonResponse({}, 200);
  if (request.method !== 'POST') return jsonResponse({ error: 'Methode nicht erlaubt.' }, 405);

  try {
    const { admin, user } = await authenticate(request);
    if (user.is_anonymous) throw new ApiError('Für den Cloud-Import ist ein reguläres Konto erforderlich.', 403);
    await enforceRateLimit(admin, user.id, 'legacy-import');
    const body = await readJson(request);
    const snapshot = sanitizeLegacySnapshot(body.snapshot);
    const serialized = stableJson(snapshot);
    if (new TextEncoder().encode(serialized).length > 196_608) throw new ApiError('Das lokale Profil ist zu groß für den Import.', 413);

    const migrationId = await legacySnapshotHash(snapshot);
    const { data: existing, error: existingError } = await admin
      .from('legacy_imports')
      .select('migration_id')
      .eq('user_id', user.id)
      .eq('migration_id', migrationId)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existing) return jsonResponse({ synced: true, duplicate: true, migrationId, historyCount: snapshot.history.length });

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count, error: rateError } = await admin
      .from('legacy_imports')
      .select('migration_id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .gte('created_at', since);
    if (rateError) throw rateError;
    if ((count ?? 0) >= 5) throw new ApiError('Zu viele Profil-Synchronisierungen. Bitte versuche es morgen erneut.', 429);

    const { error: insertError } = await admin.from('legacy_imports').insert({
      user_id: user.id,
      migration_id: migrationId,
      imported_data: snapshot,
    });
    if (insertError) {
      if (insertError.code === '23505') return jsonResponse({ synced: true, duplicate: true, migrationId, historyCount: snapshot.history.length });
      throw insertError;
    }

    return jsonResponse({ synced: true, duplicate: false, migrationId, historyCount: snapshot.history.length });
  } catch (error) {
    return handleError(error);
  }
});
