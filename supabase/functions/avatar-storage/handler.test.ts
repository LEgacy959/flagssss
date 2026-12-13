import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createClient, type User } from '@supabase/supabase-js';
import { Image } from 'imagescript';
import { ApiError } from '../_shared/http.ts';
import { createAvatarHandler } from './handler.ts';
import { createAvatarCleanupHandler } from '../avatar-cleanup/handler.ts';

const USER_ID = '123e4567-e89b-42d3-a456-426614174000';
const OTHER_ID = '323e4567-e89b-42d3-a456-426614174000';
const FILE_ID = '523e4567-e89b-42d3-a456-426614174000';
const user: User = { id: USER_ID, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };

function setup(options: { failDelete?: boolean; failUpload?: boolean; uploadThenFail?: boolean; failCommit?: boolean; commitThenFail?: boolean; failFinish?: boolean } = {}) {
  let avatarPath: string | null = null;
  let failDelete = options.failDelete ?? false;
  let failFinish = options.failFinish ?? false;
  const files = new Set<string>();
  const queue = new Map<string, { userId: string; token: string }>();
  const bucketNames: string[] = [];
  let requests = 0;
  const fetchMock: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const method = init?.method ?? 'GET';
    const headers = { 'content-type': 'application/json' };
    if (url.pathname === '/rest/v1/profiles') {
      assert.equal(url.searchParams.get('id'), `eq.${USER_ID}`);
      if (method === 'GET') return new Response(JSON.stringify([{ id: USER_ID, avatar_path: avatarPath }]), { headers });
    }
    if (url.pathname === '/rest/v1/rpc/register_avatar_upload') {
      const body = JSON.parse(String(init?.body)) as { p_user_id: string; p_path: string };
      assert.equal(body.p_user_id, USER_ID);
      queue.set(body.p_path, { userId: body.p_user_id, token: FILE_ID });
      return Response.json(null);
    }
    if (url.pathname === '/rest/v1/rpc/commit_avatar_change') {
      const body = JSON.parse(String(init?.body)) as { p_user_id: string; p_expected_path: string | null; p_new_path: string | null };
      assert.equal(body.p_user_id, USER_ID);
      if (options.failCommit) return Response.json({ message: 'database unavailable' }, { status: 503 });
      if (body.p_expected_path !== avatarPath || (body.p_new_path && !queue.has(body.p_new_path))) return Response.json(false);
      if (avatarPath) queue.set(avatarPath, { userId: USER_ID, token: FILE_ID });
      avatarPath = body.p_new_path;
      if (avatarPath) queue.delete(avatarPath);
      if (options.commitThenFail) return Response.json({ message: 'response lost' }, { status: 503 });
      return Response.json(true);
    }
    if (url.pathname === '/rest/v1/rpc/claim_avatar_cleanup') {
      return Response.json([...queue].filter(([path]) => path !== avatarPath).map(([path, item]) => ({
        path, user_id: item.userId, claim_token: item.token,
      })));
    }
    if (url.pathname === '/rest/v1/rpc/finish_avatar_cleanup') {
      if (failFinish) return Response.json({ message: 'database unavailable' }, { status: 503 });
      return Response.json(true);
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
        if (options.uploadThenFail) {
          return new Response(JSON.stringify({ message: 'upload response lost' }), { status: 503, headers });
        }
        return new Response(JSON.stringify({ Key: suffix }), { headers });
      }
      if (method === 'DELETE' && slash === -1) {
        if (failDelete) {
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
  return {
    admin, handler, files, queue, bucketNames, getAvatarPath: () => avatarPath,
    setFailDelete: (value: boolean) => { failDelete = value; },
    setFailFinish: (value: boolean) => { failFinish = value; },
  };
}

async function cleanup(context: ReturnType<typeof setup>) {
  const secret = 'a'.repeat(32);
  const handler = createAvatarCleanupHandler({ secret, admin: context.admin });
  return handler(new Request('https://example.test/avatar-cleanup', {
    method: 'POST', headers: { 'x-avatar-cleanup-secret': secret },
  }));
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
    assert.equal(context.queue.has(firstPath), true);
    assert.equal(context.files.has(nextPath), true);
    assert.equal((await cleanup(context)).status, 200);
    assert.equal(context.files.has(firstPath), false);
    assert.equal(context.files.has(nextPath), true);

    const removed = await context.handler(deleteRequest(nextPath));
    assert.equal(removed.status, 200);
    assert.equal(context.getAvatarPath(), null);
    assert.equal(context.queue.has(nextPath), true);
    assert.equal((await cleanup(context)).status, 200);
    assert.equal(context.files.size, 0);
    assert.deepEqual(new Set(context.bucketNames), new Set(['flagora-profile-avatars']));
  });

  it('retains the upload in the cleanup queue if the profile update fails', async () => {
    const context = setup({ failCommit: true });
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    const response = await context.handler(uploadRequest(new Blob([bytes], { type: 'image/webp' })));
    assert.equal(response.status, 500);
    assert.match((await response.json()).error, /Bereinigung/);
    assert.equal(context.getAvatarPath(), null);
    assert.equal(context.files.size, 1);
    assert.equal(context.queue.size, 1);
    assert.equal((await cleanup(context)).status, 200);
    assert.equal(context.files.size, 0);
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

  it('cleans an upload stored before its response was lost', async () => {
    const context = setup({ uploadThenFail: true });
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    const response = await context.handler(uploadRequest(new Blob([bytes], { type: 'image/webp' })));
    assert.equal(response.status, 500);
    assert.equal(context.getAvatarPath(), null);
    assert.equal(context.files.size, 1);
    assert.equal(context.queue.size, 1);
    assert.equal((await cleanup(context)).status, 200);
    assert.equal(context.files.size, 0);
  });

  it('reports an unconfirmed cleanup and permits a later retry', async () => {
    const context = setup({ uploadThenFail: true, failFinish: true });
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    await context.handler(uploadRequest(new Blob([bytes], { type: 'image/webp' })));
    assert.equal((await cleanup(context)).status, 503);
    assert.equal(context.files.size, 0);
    assert.equal(context.queue.size, 1);
    context.setFailFinish(false);
    assert.equal((await cleanup(context)).status, 200);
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

  it('retries failed deletions without deleting the current avatar', async () => {
    const context = setup({ failDelete: true });
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    const uploaded = await context.handler(uploadRequest(new Blob([bytes], { type: 'image/webp' })));
    const path = (await uploaded.json()).path as string;
    const response = await context.handler(deleteRequest(path));
    const result = await response.json() as { removed: boolean; warning: string };
    assert.equal(result.removed, true);
    assert.match(result.warning, /Hintergrund/);
    assert.equal(context.getAvatarPath(), null);
    assert.equal(context.files.has(path), true);
    assert.equal((await cleanup(context)).status, 503);
    assert.equal(context.files.has(path), true);
    context.setFailDelete(false);
    assert.equal((await cleanup(context)).status, 200);
    assert.equal(context.files.has(path), false);
  });

  it('does not queue a successfully committed avatar when the response is lost', async () => {
    const context = setup({ commitThenFail: true });
    const bytes = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    const response = await context.handler(uploadRequest(new Blob([bytes], { type: 'image/webp' })));
    assert.equal(response.status, 500);
    const path = context.getAvatarPath();
    assert.ok(path);
    assert.equal(context.queue.has(path), false);
    assert.equal((await cleanup(context)).status, 200);
    assert.equal(context.files.has(path), true);
  });

  it('requires the cleanup secret and rejects paths not owned by the queued user', async () => {
    const context = setup();
    const secret = 'a'.repeat(32);
    const handler = createAvatarCleanupHandler({ secret, admin: context.admin });
    const unauthorized = await handler(new Request('https://example.test/avatar-cleanup', { method: 'POST' }));
    assert.equal(unauthorized.status, 401);
    const foreign = `${OTHER_ID}/${FILE_ID}.webp`;
    context.files.add(foreign);
    context.queue.set(foreign, { userId: USER_ID, token: FILE_ID });
    assert.equal((await cleanup(context)).status, 503);
    assert.equal(context.files.has(foreign), true);
  });
});
