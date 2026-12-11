import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const USER_ID = '123e4567-e89b-42d3-a456-426614174000';
const PATH = `${USER_ID}/523e4567-e89b-42d3-a456-426614174000.webp`;

it('confirms the saved avatar, reloads it from the profile, and renders the same public image', async () => {
  const originalFetch = globalThis.fetch;
  let persistedPath: string | null = PATH;
  let profileWrites = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const headers = { 'content-type': 'application/json' };
    if (url.pathname === '/functions/v1/avatar-storage') {
      return new Response(JSON.stringify({ path: PATH }), { headers });
    }
    if (url.pathname === '/rest/v1/profiles') {
      if (init?.method === 'PATCH') {
        profileWrites += 1;
        const update = JSON.parse(String(init.body)) as Record<string, unknown>;
        assert.deepEqual(Object.keys(update).sort(), ['avatar_key', 'username']);
        return new Response(JSON.stringify({
          id: USER_ID, username: 'test_player', avatar_key: 'indigo',
          avatar_path: persistedPath, created_at: '2026-01-01T00:00:00Z',
        }), { headers });
      }
      return new Response(JSON.stringify([{
        id: USER_ID, username: 'test_player', avatar_key: 'indigo',
        avatar_path: persistedPath, created_at: '2026-01-01T00:00:00Z',
      }]), { headers });
    }
    throw new Error(`Unexpected mock request: ${url.pathname}`);
  };
  const vite = await createServer({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://example.test'),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('anon-test-key'),
    },
  });
  try {
    const { uploadProfileAvatar } = await vite.ssrLoadModule('/src/services/avatarService.ts');
    const { getMyProfile, updateMyProfile } = await vite.ssrLoadModule('/src/services/profileService.ts');
    const { Avatar } = await vite.ssrLoadModule('/src/components/Avatar.tsx');
    const image = new Blob(['image'], { type: 'image/webp' });

    const uploaded = await uploadProfileAvatar(USER_ID, image, null);
    assert.equal(uploaded.path, PATH);
    const reloaded = await getMyProfile(USER_ID);
    assert.equal(reloaded?.avatar_path, PATH);
    await updateMyProfile(USER_ID, 'test_player', 'indigo');
    assert.equal(profileWrites, 1);
    assert.equal((await getMyProfile(USER_ID))?.avatar_path, PATH);
    const markup = renderToStaticMarkup(createElement(Avatar, {
      username: reloaded.username, avatarKey: reloaded.avatar_key, avatarPath: reloaded.avatar_path,
    }));
    assert.match(markup, /<img/);
    assert.ok(markup.includes(`https://example.test/storage/v1/object/public/flagora-profile-avatars/${PATH}`));

    persistedPath = null;
    await assert.rejects(uploadProfileAvatar(USER_ID, image, null), /nicht im Profil bestätigt/);
    const fallback = renderToStaticMarkup(createElement(Avatar, {
      username: 'test_player', avatarKey: 'indigo', avatarPath: null,
    }));
    assert.doesNotMatch(fallback, /<img/);
  } finally {
    await vite.close();
    globalThis.fetch = originalFetch;
  }
});
