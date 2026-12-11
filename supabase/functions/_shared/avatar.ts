export const PROFILE_AVATAR_BUCKET = 'flagora-profile-avatars';
export const MAX_AVATAR_STORAGE_BYTES = 3 * 1024 * 1024;
export const MAX_AVATAR_REQUEST_BYTES = MAX_AVATAR_STORAGE_BYTES + 64 * 1024;

const UUID_V4_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const UUID_V4_REGEX = new RegExp(`^${UUID_V4_PATTERN}$`);
const AVATAR_FILENAME_REGEX = new RegExp(`^${UUID_V4_PATTERN}[.]webp$`);

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset]
    | (bytes[offset + 1] << 8)
    | (bytes[offset + 2] << 16)
    | (bytes[offset + 3] << 24)
  ) >>> 0;
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function hasExpectedDimensions(width: number, height: number): boolean {
  return width === 512 && height === 512;
}

export function isValidAvatarFilename(filename: string): boolean {
  return AVATAR_FILENAME_REGEX.test(filename);
}

export function isValidAvatarPath(path: string): boolean {
  const separator = path.indexOf('/');
  return separator > 0
    && path.indexOf('/', separator + 1) === -1
    && UUID_V4_REGEX.test(path.slice(0, separator))
    && isValidAvatarFilename(path.slice(separator + 1));
}

export function isAvatarPathForUser(path: string, userId: string): boolean {
  return UUID_V4_REGEX.test(userId) && isValidAvatarPath(path) && path.startsWith(`${userId}/`);
}

export function isValidAvatarWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 20 || readFourCC(bytes, 0) !== 'RIFF' || readFourCC(bytes, 8) !== 'WEBP') {
    return false;
  }
  if (readUint32LE(bytes, 4) + 8 !== bytes.length) return false;

  let offset = 12;
  let imageFound = false;
  let extendedDimensions: { width: number; height: number } | null = null;

  while (offset + 8 <= bytes.length) {
    const chunkType = readFourCC(bytes, offset);
    const chunkSize = readUint32LE(bytes, offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;
    if (dataEnd > bytes.length) return false;

    if (chunkType === 'ANIM' || chunkType === 'ANMF') return false;

    if (chunkType === 'VP8X') {
      if (chunkSize !== 10 || (bytes[dataStart] & 0x02) !== 0 || extendedDimensions !== null || imageFound) return false;
      extendedDimensions = {
        width: readUint24LE(bytes, dataStart + 4) + 1,
        height: readUint24LE(bytes, dataStart + 7) + 1,
      };
      if (!hasExpectedDimensions(extendedDimensions.width, extendedDimensions.height)) return false;
    } else if (chunkType === 'VP8 ') {
      if (
        imageFound
        || chunkSize < 10
        || (bytes[dataStart] & 1) !== 0
        || bytes[dataStart + 3] !== 0x9d
        || bytes[dataStart + 4] !== 0x01
        || bytes[dataStart + 5] !== 0x2a
      ) {
        return false;
      }
      const width = readUint16LE(bytes, dataStart + 6) & 0x3fff;
      const height = readUint16LE(bytes, dataStart + 8) & 0x3fff;
      if (!hasExpectedDimensions(width, height)) return false;
      imageFound = true;
    } else if (chunkType === 'VP8L') {
      if (imageFound || chunkSize < 5 || bytes[dataStart] !== 0x2f || (bytes[dataStart + 4] & 0xe0) !== 0) return false;
      const width = 1 + (bytes[dataStart + 1] | ((bytes[dataStart + 2] & 0x3f) << 8));
      const height = 1
        + ((bytes[dataStart + 2] & 0xc0) >> 6)
        + (bytes[dataStart + 3] << 2)
        + ((bytes[dataStart + 4] & 0x0f) << 10);
      if (!hasExpectedDimensions(width, height)) return false;
      imageFound = true;
    }

    offset = dataEnd + (chunkSize & 1);
    if (offset > bytes.length) return false;
  }

  return offset === bytes.length && imageFound && (
    extendedDimensions === null || hasExpectedDimensions(extendedDimensions.width, extendedDimensions.height)
  );
}

export function validateAvatarUpload(type: string, bytes: Uint8Array): string | null {
  if (type !== 'image/webp') return 'Das zugeschnittene Profilbild muss als WebP übertragen werden.';
  if (bytes.length === 0 || bytes.length > MAX_AVATAR_STORAGE_BYTES) {
    return 'Das Profilbild muss kleiner als 3 MB sein.';
  }
  if (!isValidAvatarWebp(bytes)) {
    return 'Die Datei ist kein gültiges 512 × 512 WebP-Profilbild.';
  }
  return null;
}

export async function decodeAvatarWebp(
  bytes: Uint8Array,
  decode: (image: Uint8Array) => Promise<{ width: number; height: number }>,
): Promise<boolean> {
  try {
    const image = await decode(bytes);
    return hasExpectedDimensions(image.width, image.height);
  } catch {
    return false;
  }
}
