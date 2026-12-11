import { Crown } from 'lucide-react';
import type { AvatarKey } from '../services/profileService';
import { Avatar } from './Avatar';

const CROWN_COLORS: Record<number, { fill: string; stroke: string }> = {
  1: { fill: '#facc15', stroke: '#854d0e' },
  2: { fill: '#cbd5e1', stroke: '#475569' },
  3: { fill: '#d28a53', stroke: '#78350f' },
};

export function RankedAvatar({
  rank,
  username,
  avatarKey,
  avatarPath,
}: {
  rank: number;
  username: string;
  avatarKey: AvatarKey;
  avatarPath?: string | null;
}) {
  const crown = CROWN_COLORS[rank];

  return (
    <div className="flex shrink-0 items-center gap-2">
      <span className="relative flex h-[52px] w-10 items-end justify-center">
        <Avatar username={username} avatarKey={avatarKey} avatarPath={avatarPath} size="sm" />
        {crown && (
          <Crown
            aria-hidden="true"
            className="absolute left-1/2 top-0 z-10 -translate-x-1/2"
            size={20}
            fill={crown.fill}
            stroke={crown.stroke}
            strokeWidth={2}
          />
        )}
      </span>
      <span className="w-8 text-center font-display text-sm font-bold tabular-nums text-slate-400" aria-label={`Platz ${rank}`}>
        #{rank}
      </span>
    </div>
  );
}
