import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Image } from 'imagescript';
import {
  decodeAvatarWebp,
  isAvatarPathForUser,
  isValidAvatarFilename,
  isValidAvatarPath,
  isValidAvatarWebp,
  MAX_AVATAR_STORAGE_BYTES,
  validateAvatarUpload,
} from './avatar.ts';

const USER_ID = '123e4567-e89b-42d3-a456-426614174000';
const AVATAR_ID = '323e4567-e89b-42d3-a456-426614174000';

function makeWebp(width = 512, height = 512): Uint8Array {
  const widthMinusOne = width - 1;
  const heightMinusOne = height - 1;
  const imageChunk = new Uint8Array([
    0x2f,
    widthMinusOne & 0xff,
    ((widthMinusOne >> 8) & 0x3f) | ((heightMinusOne & 0x03) << 6),
    (heightMinusOne >> 2) & 0xff,
    (heightMinusOne >> 10) & 0x0f,
  ]);
  const bytes = new Uint8Array(26);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  bytes.set([0x56, 0x50, 0x38, 0x4c], 12);
  new DataView(bytes.buffer).setUint32(16, imageChunk.length, true);
  bytes.set(imageChunk, 20);
  return bytes;
}

describe('server-side avatar validation', () => {
  it('accepts only a bounded 512 by 512 WebP payload with matching MIME type', () => {
    const image = makeWebp();
    assert.equal(validateAvatarUpload('image/webp', image), null);
    assert.match(validateAvatarUpload('image/png', image) ?? '', /WebP/);
    assert.match(validateAvatarUpload('image/webp', makeWebp(1024, 512)) ?? '', /512/);
    assert.match(validateAvatarUpload('image/webp', new Uint8Array(MAX_AVATAR_STORAGE_BYTES + 1)) ?? '', /3 MB/);
  });

  it('rejects forged, truncated, animated, and malformed WebP containers', () => {
    const image = makeWebp();
    assert.equal(isValidAvatarWebp(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x57, 0x45, 0x42, 0x50])), false);

    const invalidRiffSize = image.slice();
    new DataView(invalidRiffSize.buffer).setUint32(4, 1, true);
    assert.equal(isValidAvatarWebp(invalidRiffSize), false);

    const animated = image.slice();
    animated.set([0x41, 0x4e, 0x49, 0x4d], 12);
    assert.equal(isValidAvatarWebp(animated), false);
  });

  it('decodes genuine WebP images and rejects forged image data after the header check', async () => {
    const decode = (bytes: Uint8Array) => Image.decode(bytes, { maxPixels: 512 * 512, threads: 1 });
    const forged = makeWebp();
    assert.equal(validateAvatarUpload('image/webp', forged), null);
    assert.equal(await decodeAvatarWebp(forged, decode), false);
    const real = await new Image(512, 512).encodeWebP({ quality: 80, threads: 1 });
    assert.equal(validateAvatarUpload('image/webp', real), null);
    assert.equal(await decodeAvatarWebp(real, decode), true);
  });

  it('accepts only a canonical avatar filename beneath the authenticated user folder', () => {
    const ownPath = `${USER_ID}/${AVATAR_ID}.webp`;
    assert.equal(isAvatarPathForUser(ownPath, USER_ID), true);
    assert.equal(isAvatarPathForUser(`${AVATAR_ID}/${AVATAR_ID}.webp`, USER_ID), false);
    assert.equal(isAvatarPathForUser(`${USER_ID}/../${AVATAR_ID}.webp`, USER_ID), false);
    assert.equal(isAvatarPathForUser(`${USER_ID}/${AVATAR_ID}.png`, USER_ID), false);
    assert.equal(isValidAvatarPath(`${USER_ID}/${AVATAR_ID}.webp`), true);
    assert.equal(isValidAvatarPath(`${USER_ID}/../${AVATAR_ID}.webp`), false);
    assert.equal(isValidAvatarFilename(`${AVATAR_ID}.webp`), true);
    assert.equal(isValidAvatarFilename('../avatar.webp'), false);
  });
});
