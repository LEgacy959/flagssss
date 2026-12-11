import { ChangeEvent, useEffect, useState } from 'react';
import { ImagePlus, LoaderCircle, Trash2, Upload } from 'lucide-react';
import {
  AVATAR_ZOOM_MAX,
  AVATAR_ZOOM_MIN,
  getAvatarCropRect,
  isAvatarImageDimensionsSupported,
  MAX_AVATAR_STORAGE_BYTES,
  validateAvatarFile,
} from '../lib/avatarImage';
import { AvatarKey } from '../services/profileService';
import { removeProfileAvatar, uploadProfileAvatar } from '../services/avatarService';
import { Avatar } from './Avatar';

interface AvatarEditorProps {
  userId: string;
  username: string;
  avatarKey: AvatarKey;
  avatarPath: string | null;
  onAvatarPathChange: (path: string | null) => void;
}

type BusyState = 'processing' | 'uploading' | 'removing' | null;

async function createCroppedAvatar(previewUrl: string, zoom: number, x: number, y: number): Promise<Blob> {
  const image = new Image();
  image.src = previewUrl;
  await image.decode();

  if (!isAvatarImageDimensionsSupported(image.naturalWidth, image.naturalHeight)) {
    throw new Error('Das Bild hat eine zu hohe Auflösung oder ein ungeeignetes Seitenverhältnis.');
  }

  const crop = getAvatarCropRect(image.naturalWidth, image.naturalHeight, zoom, x, y);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Der Bildeditor konnte nicht gestartet werden.');
  context.drawImage(image, crop.x, crop.y, crop.size, crop.size, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('Das Bild konnte nicht exportiert werden.'));
    }, 'image/webp', 0.88);
  });
  if (blob.type !== 'image/webp') throw new Error('Dieser Browser kann keine WebP-Profilbilder erstellen.');
  if (blob.size > MAX_AVATAR_STORAGE_BYTES) throw new Error('Das zugeschnittene Bild ist größer als 3 MB.');
  return blob;
}

export function AvatarEditor({ userId, username, avatarKey, avatarPath, onAvatarPathChange }: AvatarEditorProps) {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [positionX, setPositionX] = useState(50);
  const [positionY, setPositionY] = useState(50);
  const [busy, setBusy] = useState<BusyState>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = '';
    if (!selected) return;

    const validationMessage = validateAvatarFile(selected);
    setError(validationMessage);
    setMessage(null);
    setDimensions(null);
    if (validationMessage) {
      setFile(null);
      return;
    }

    setPositionX(50);
    setPositionY(50);
    setZoom(AVATAR_ZOOM_MIN);
    setFile(selected);
  }

  async function saveImage() {
    if (!file || !previewUrl || busy) return;
    setError(null);
    setMessage(null);
    setBusy('processing');
    try {
      const image = await createCroppedAvatar(previewUrl, zoom, positionX, positionY);
      setBusy('uploading');
      const result = await uploadProfileAvatar(userId, image, avatarPath);
      onAvatarPathChange(result.path);
      setFile(null);
      setMessage(result.warning ?? 'Profilbild gespeichert.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Das Profilbild konnte nicht gespeichert werden.');
    } finally {
      setBusy(null);
    }
  }

  async function removeImage() {
    if (!avatarPath || busy) return;
    setError(null);
    setMessage(null);
    setBusy('removing');
    try {
      const result = await removeProfileAvatar(userId, avatarPath);
      onAvatarPathChange(null);
      setFile(null);
      setMessage(result.warning ?? 'Profilbild entfernt. Dein Farb-Avatar wird wieder angezeigt.');
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Das Profilbild konnte nicht entfernt werden.');
    } finally {
      setBusy(null);
    }
  }

  const previewStyle = dimensions
    ? (() => {
        const fitScale = Math.max(100 / dimensions.width, 100 / dimensions.height) * zoom;
        const width = dimensions.width * fitScale;
        const height = dimensions.height * fitScale;
        return {
          width: `${width}%`,
          height: `${height}%`,
          left: `${((100 - width) * positionX) / 100}%`,
          top: `${((100 - height) * positionY) / 100}%`,
          maxWidth: 'none',
        };
      })()
    : undefined;

  return (
    <div className="space-y-4">
      <div className="grid gap-5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-start">
        <div className="mx-auto w-full max-w-48">
          <div className="relative aspect-square overflow-hidden rounded-2xl border border-white/10 bg-ink-900">
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="Vorschau des zugeschnittenen Profilbilds"
                className="absolute max-w-none"
                style={previewStyle}
                onLoad={(event) => {
                  const image = event.currentTarget;
                  if (!isAvatarImageDimensionsSupported(image.naturalWidth, image.naturalHeight)) {
                    setError('Das Bild hat eine zu hohe Auflösung oder ein ungeeignetes Seitenverhältnis.');
                    setDimensions(null);
                    return;
                  }
                  setDimensions({ width: image.naturalWidth, height: image.naturalHeight });
                  setError(null);
                }}
                onError={() => setError('Die Bildvorschau konnte nicht geladen werden.')}
              />
            ) : (
              <div className="grid h-full place-items-center">
                <Avatar username={username} avatarKey={avatarKey} avatarPath={avatarPath} size="lg" />
              </div>
            )}
          </div>
          <p className="mt-2 text-center text-xs text-slate-400">{previewUrl ? 'Vorschau' : 'Aktuelles Profilbild'}</p>
        </div>

        <div className="space-y-4">
          <div>
            <label className={`btn btn-secondary w-fit ${busy ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
              <ImagePlus size={16} /> Bild auswählen
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={busy !== null}
                onChange={chooseFile}
                aria-label="Profilbild auswählen"
              />
            </label>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              JPEG, PNG oder WebP · maximal 10 MB. Das Bild wird quadratisch zugeschnitten und als WebP gespeichert.
            </p>
          </div>

          {previewUrl && dimensions && (
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium text-white">Bild zuschneiden</legend>
              <label className="block space-y-1 text-xs text-slate-400">
                Zoom · {zoom.toFixed(1)}×
                <input
                  type="range"
                  min={AVATAR_ZOOM_MIN}
                  max={AVATAR_ZOOM_MAX}
                  step="0.05"
                  value={zoom}
                  onChange={(event) => setZoom(Number(event.target.value))}
                  className="w-full accent-neon-violet"
                  disabled={busy !== null}
                  aria-label="Profilbild-Zoom"
                />
              </label>
              <label className="block space-y-1 text-xs text-slate-400">
                Horizontal positionieren
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={positionX}
                  onChange={(event) => setPositionX(Number(event.target.value))}
                  className="w-full accent-neon-violet"
                  disabled={busy !== null}
                  aria-label="Profilbild horizontal positionieren"
                />
              </label>
              <label className="block space-y-1 text-xs text-slate-400">
                Vertikal positionieren
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={positionY}
                  onChange={(event) => setPositionY(Number(event.target.value))}
                  className="w-full accent-neon-violet"
                  disabled={busy !== null}
                  aria-label="Profilbild vertikal positionieren"
                />
              </label>
            </fieldset>
          )}

          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" onClick={() => void saveImage()} disabled={!file || !previewUrl || !dimensions || busy !== null}>
              {busy === 'processing' || busy === 'uploading' ? <LoaderCircle size={16} className="animate-spin" /> : <Upload size={16} />}
              {busy === 'processing' ? 'Bild wird zugeschnitten …' : busy === 'uploading' ? 'Bild wird gespeichert …' : 'Profilbild speichern'}
            </button>
            {avatarPath && (
              <button type="button" className="btn btn-secondary" onClick={() => void removeImage()} disabled={busy !== null}>
                {busy === 'removing' ? <LoaderCircle size={16} className="animate-spin" /> : <Trash2 size={16} />}
                {busy === 'removing' ? 'Wird entfernt …' : 'Profilbild entfernen'}
              </button>
            )}
          </div>
        </div>
      </div>

      {error && <p role="alert" className="rounded-xl border border-rose-300/15 bg-rose-300/[0.06] p-3 text-sm text-rose-200">{error}</p>}
      {message && <p role="status" className="rounded-xl border border-emerald-300/15 bg-emerald-300/[0.06] p-3 text-sm text-emerald-200">{message}</p>}
    </div>
  );
}
