import { useState } from 'react';
import { AVATAR_STYLES, AvatarKey } from '../services/profileService';
import { getPublicAvatarUrl } from '../services/avatarService';

export function Avatar({
  username,
  avatarKey,
  avatarPath = null,
  size = 'md',
  onLoadError,
}: {
  username: string;
  avatarKey: AvatarKey;
  avatarPath?: string | null;
  size?: 'sm' | 'md' | 'lg';
  onLoadError?: (path: string) => void;
}) {
  const style = AVATAR_STYLES.find((item) => item.key === avatarKey) ?? AVATAR_STYLES[0];
  const sizeClass = size === 'lg' ? 'h-20 w-20 text-2xl' : size === 'sm' ? 'h-9 w-9 text-xs' : 'h-12 w-12 text-sm';
  const imageUrl = getPublicAvatarUrl(avatarPath);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = imageUrl !== null && failedUrl !== imageUrl;
  return (
    <span
      className={`avatar relative grid shrink-0 place-items-center overflow-hidden rounded-2xl border border-white/10 font-display font-semibold text-white ${style.className} ${sizeClass}`}
      role="img"
      aria-label={`Avatar von ${username}`}
    >
      {showImage && imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full object-cover"
          onError={() => {
            console.error('FLAGORA: Profilbild konnte nicht geladen werden.');
            setFailedUrl(imageUrl);
            if (avatarPath) onLoadError?.(avatarPath);
          }}
        />
      ) : (
        username.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}
