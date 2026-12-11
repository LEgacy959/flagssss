export const MAX_AVATAR_SOURCE_BYTES = 10 * 1024 * 1024;
export const MAX_AVATAR_STORAGE_BYTES = 3 * 1024 * 1024;
export const MAX_AVATAR_IMAGE_SIDE = 12_000;
export const AVATAR_ZOOM_MIN = 1;
export const AVATAR_ZOOM_MAX = 3;

const ACCEPTED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface AvatarCropRect {
  x: number;
  y: number;
  size: number;
}

export function validateAvatarFile(file: Pick<File, 'type' | 'size'>): string | null {
  if (!ACCEPTED_IMAGE_TYPES.has(file.type.toLowerCase())) {
    return 'Bitte wähle ein JPEG-, PNG- oder WebP-Bild aus.';
  }
  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_AVATAR_SOURCE_BYTES) {
    return 'Das Bild darf höchstens 10 MB groß sein.';
  }
  return null;
}

export function isAvatarImageDimensionsSupported(width: number, height: number): boolean {
  return (
    Number.isFinite(width)
    && Number.isFinite(height)
    && width > 0
    && height > 0
    && Math.max(width, height) <= MAX_AVATAR_IMAGE_SIDE
    && width * height <= 40_000_000
    && Math.max(width, height) / Math.min(width, height) <= 20
  );
}

export function getAvatarCropRect(
  width: number,
  height: number,
  zoom: number,
  positionX: number,
  positionY: number,
): AvatarCropRect {
  if (![width, height, zoom, positionX, positionY].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error('Das Bild konnte nicht zugeschnitten werden.');
  }

  const safeZoom = Math.max(AVATAR_ZOOM_MIN, Math.min(AVATAR_ZOOM_MAX, zoom));
  const size = Math.min(width, height) / safeZoom;
  return {
    x: (width - size) * (Math.max(0, Math.min(100, positionX)) / 100),
    y: (height - size) * (Math.max(0, Math.min(100, positionY)) / 100),
    size,
  };
}
