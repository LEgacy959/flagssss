import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createClient, type User } from '@supabase/supabase-js';
import { Image } from 'imagescript';
import { ApiError } from '../_shared/http.ts';
import { createAvatarHandler } from './handler.ts';

const USER_ID = '123e4567-e89b-42d3-a456-426614174000';
const OTHER_ID = '323e4567-e89b-42d3-a456-426614174000';
const FILE_ID = '523e4567-e89b-42d3-a456-426614174000';
const user: User = { id: USER_ID, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };

function setup(options: { failDelete?: boolean; failUpload?: boolean; discardProfileUpdate?: boolean } = {}) {
  let avatarPath: string | null = null;
  const files = new Set<string>();
  const bucketNames: string[] = [];
  let requests = 0;
  const fetchMock: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const method = init?.method ?? 'GET';
    const headers = { 'content-type': 'application/json' };
    if (url.pathname === '/rest/v1/profiles') {
      assert.equal(url.searchParams.get('id'), `eq.${USER_ID}`);
      if (method === 'GET') return new Response(JSON.stringify([{ id: USER_ID, avatar_path: avatarPath }]), { headers });
      if (method === 'PATCH') {
        const condition = url.searchParams.get('avatar_path');
        if (condition !== (avatarPath === null ? 'is.null' : `eq.${avatarPath}`)) {
          return new Response('[]', { headers });
        }
        const payload = JSON.parse(String(init?.body)) as { avatar_path: string | null };
        if (!options.discardProfileUpdate) avatarPath = payload.avatar_path;
        return new Response(JSON.stringify([{ id: USER_ID, avatar_path: avatarPath }]), { headers });
      }
    }
    if (url.pathname.startsWith('/storage/v1/object/')) {
      const suffix = decodeURIComponent(url.pathname.slice('/storage/v1/object/'.length));
      const slash = suffix.indexOf('/');
      const bucket = slash === -1 ? suffix : suffix.slice(0, slash);
      bucketNames.push(bucket);
      if (method === 'POST' && slash !== -1) {
        if (options.failUpload) {
          return new Response(JSON.stringify({ message: 'storage unavailable' }), { status: 503, headers });
        }
        files.add(suffix.slice(slash + 1));
        return new Response(JSON.stringify({ Key: suffix }), { headers });
      }
      if (method === 'DELETE' && slash === -1) {
        if (options.failDelete) {
          return new Response(JSON.stringify({ message: 'storage unavailable' }), { status: 503, headers });
        }
        const body = JSON.parse(String(init?.body)) as { prefixes: string[] };
        for (const path of body.prefixes) files.delete(path);
        return new Response('[]', { headers });
      }
    }
    throw new Error(`Unexpected request: ${method} ${url.pathname}`);
  };
  const admin = createClient('https://example.test', 'server-only-test-key', {
    global: { fetch: fetchMock },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const handler = createAvatarHandler({
    authenticate: async (request) => {
      if (request.headers.get('authorization') !== 'Bearer valid-user-token') throw new ApiError('Anmeldung erforderlich.', 401);
      return { admin, user };
    },
    enforceRateLimit: async (_admin, userId, action) => {
      assert.equal(userId, USER_ID);
      assert.equal(action, 'avatar-update');
      requests += 1;
      if (requests > 10) throw new ApiError('Zu viele Anfragen.', 429);
    },
    decode: (image) => Image.decode(image, { maxPixels: 512 * 512, threads: 1 }),
  });
  return { admin, handler, files, bucketNames, getAvatarPath: () => avatarPath };
}

function uploadRequest(image: Blob, previousPath = ''): Request {
  const form = new FormData();
  form.set('action', 'upload');
  form.set('image', image, 'avatar.webp');
  form.set('previousPath', previousPath);
  return new Request('https://example.test/avatar-storage', {
    method: 'POST',
    headers: { authorization: 'Bearer valid-user-token' },
    body: form,
  });
}

function deleteRequest(path: string): Request {
  return new Request('https://example.test/avatar-storage', {
    method: 'POST',
    headers: { authorization: 'Bearer valid-user-token', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'delete', path }),
  });
}

describe('avatar-storage Edge Function handler', () => {
  it('accepts the authenticated Supabase client upload and delete request contracts', async () => {
    const context = setup();
    const client = createClient('https://example.test', 'anon-test-key', {
      accessToken: async () => 'valid-user-token',
      global: {
        fetch: async (input, init) => {
          const request = new Request(input, init);
          assert.equal(request.method, 'POST');
          assert.equal(request.headers.get('authorization'), 'Bearer valid-user-token');
          return context.handler(request);
        },
      },
    });
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    const form = new FormData();
    form.set('action', 'upload');
    form.set('image', new Blob([bytes], { type: 'image/webp' }), 'avatar.webp');
    form.set('previousPath', '');

    const upload = await client.functions.invoke<{ path: string }>('avatar-storage', { body: form });
    assert.equal(upload.error, null);
    assert.ok(upload.data?.path);
    assert.equal(context.getAvatarPath(), upload.data.path);

    const deletion = await client.functions.invoke<{ removed: boolean }>('avatar-storage', {
      body: { action: 'delete', path: upload.data.path },
    });
    assert.equal(deletion.error, null);
    assert.equal(deletion.data?.removed, true);
    assert.equal(context.getAvatarPath(), null);
  });

  it('accepts a browser multipart upload with a case-sensitive boundary', async () => {
    const context = setup();
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    const boundary = '----WebKitFormBoundaryAbC123xYz';
    const body = new Blob([
      `--${boundary}\r\nContent-Disposition: form-data; name="action"\r\n\r\nupload\r\n`,
      `--${boundary}\r\nContent-Disposition: form-data; name="previousPath"\r\n\r\n\r\n`,
      `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="avatar.webp"\r\nContent-Type: image/webp\r\n\r\n`,
      bytes,
      `\r\n--${boundary}--\r\n`,
    ]);
    const response = await context.handler(new Request('https://example.test/avatar-storage', {
      method: 'POST',
      headers: {
        authorization: 'Bearer valid-user-token',
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      body,
    }));

    assert.equal(response.status, 200, await response.clone().text());
    const { path } = await response.json() as { path: string };
    assert.equal(context.getAvatarPath(), path);
    assert.equal(context.files.has(path), true);
  });

  it('rejects invalid actions instead of weakening action validation', async () => {
    const context = setup();
    const form = new FormData();
    form.set('action', 'delete');
    form.set('image', new Blob(['not an image'], { type: 'image/webp' }), 'avatar.webp');
    form.set('previousPath', '');
    const invalidMultipart = await context.handler(new Request('https://example.test/avatar-storage', {
      method: 'POST',
      headers: { authorization: 'Bearer valid-user-token' },
      body: form,
    }));
    assert.equal(invalidMultipart.status, 400);
    assert.deepEqual(await invalidMultipart.json(), { error: 'Ungültige Avatar-Aktion.' });

    const invalidJson = await context.handler(new Request('https://example.test/avatar-storage', {
      method: 'POST',
      headers: { authorization: 'Bearer valid-user-token', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'upload' }),
    }));
    assert.equal(invalidJson.status, 400);
    assert.deepEqual(await invalidJson.json(), { error: 'Ungültige Avatar-Aktion.' });
    assert.equal(context.files.size, 0);
  });

  it('uploads, replaces, and deletes only the authenticated user’s avatar', async () => {
    const context = setup();
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    const image = new Blob([bytes], { type: 'image/webp' });

    const first = await context.handler(uploadRequest(image));
    assert.equal(first.status, 200);
    const firstPath = (await first.json()).path as string;
    assert.equal(context.getAvatarPath(), firstPath);
    assert.equal(context.files.has(firstPath), true);
    const reloaded = await context.admin.from('profiles').select('id, avatar_path').eq('id', USER_ID).maybeSingle();
    assert.equal(reloaded.error, null);
    assert.equal(reloaded.data?.avatar_path, firstPath);

    const replacement = await context.handler(uploadRequest(image, firstPath));
    assert.equal(replacement.status, 200);
    const nextPath = (await replacement.json()).path as string;
    assert.notEqual(nextPath, firstPath);
    assert.equal(context.getAvatarPath(), nextPath);
    assert.equal(context.files.has(firstPath), false);
    assert.equal(context.files.has(nextPath), true);

    const removed = await context.handler(deleteRequest(nextPath));
    assert.equal(removed.status, 200);
    assert.equal(context.getAvatarPath(), null);
    assert.equal(context.files.size, 0);
    assert.deepEqual(new Set(context.bucketNames), new Set(['flagora-profile-avatars']));
  });

  it('does not report success when the database did not persist the uploaded avatar path', async () => {
    const context = setup({ discardProfileUpdate: true });
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    const response = await context.handler(uploadRequest(new Blob([bytes], { type: 'image/webp' })));
    assert.equal(response.status, 500);
    assert.match((await response.json()).error, /nicht.*gespeichert/i);
    assert.equal(context.getAvatarPath(), null);
  });

  it('does not update the profile when storage upload fails', async () => {
    const context = setup({ failUpload: true });
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    const response = await context.handler(uploadRequest(new Blob([bytes], { type: 'image/webp' })));
    assert.equal(response.status, 500);
    assert.match((await response.json()).error, /Profilbild/);
    assert.equal(context.getAvatarPath(), null);
    assert.equal(context.files.size, 0);
  });

  it('rejects unauthenticated, foreign, traversal, invalid image, and rate-limited requests', async () => {
    const context = setup();
    const unauthorized = await context.handler(new Request('https://example.test/avatar-storage', { method: 'POST' }));
    assert.equal(unauthorized.status, 401);
    assert.equal((await context.handler(deleteRequest(`${OTHER_ID}/${FILE_ID}.webp`))).status, 403);
    assert.equal((await context.handler(deleteRequest(`${USER_ID}/../${FILE_ID}.webp`))).status, 403);
    const invalid = new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], { type: 'image/webp' });
    assert.equal((await context.handler(uploadRequest(invalid))).status, 400);
    for (let i = 0; i < 7; i += 1) await context.handler(deleteRequest(`${OTHER_ID}/${FILE_ID}.webp`));
    assert.equal((await context.handler(deleteRequest(`${OTHER_ID}/${FILE_ID}.webp`))).status, 429);
    assert.equal(context.files.size, 0);
    assert.equal(context.getAvatarPath(), null);
  });

  it('rejects attempts to supply a foreign owner or previous avatar', async () => {
    const context = setup();
    const foreign = `${OTHER_ID}/${FILE_ID}.webp`;
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    const response = await context.handler(uploadRequest(new Blob([bytes], { type: 'image/webp' }), foreign));
    assert.equal(response.status, 409);
    const spoof = await context.handler(new Request('https://example.test/avatar-storage', {
      method: 'POST',
      headers: { authorization: 'Bearer valid-user-token', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'delete', path: foreign, user_id: OTHER_ID }),
    }));
    assert.equal(spoof.status, 400);
    assert.equal(context.files.size, 0);
    assert.equal(context.getAvatarPath(), null);
  });

  it('warns when the profile was cleared but storage deletion cannot be confirmed', async () => {
    const context = setup({ failDelete: true });
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    const uploaded = await context.handler(uploadRequest(new Blob([bytes], { type: 'image/webp' })));
    const path = (await uploaded.json()).path as string;
    const response = await context.handler(deleteRequest(path));
    const result = await response.json() as { removed: boolean; warning: string };
    assert.equal(result.removed, true);
    assert.match(result.warning, /Löschung.*nicht bestätigt/);
    assert.equal(context.getAvatarPath(), null);
    assert.equal(context.files.has(path), true);
  });
});
