import { useId } from 'react';

/** Flagmania brand mark: a waving flag in front of a globe meridian on the theme gradient. Same artwork as public/favicon.svg. */
export function BrandMark({ className = '' }: { className?: string }) {
  const gradient = `flagmania-mark-${useId().replace(/:/g, '')}`;
  return (
    <svg viewBox="0 0 64 64" className={`shrink-0 rounded-xl ${className}`} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a5b4fc" />
          <stop offset="1" stopColor="#8bd3df" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#${gradient})`} />
      <circle cx="27" cy="35" r="16" fill="none" stroke="#080c14" strokeOpacity="0.28" strokeWidth="3" />
      <ellipse cx="27" cy="35" rx="7" ry="16" fill="none" stroke="#080c14" strokeOpacity="0.28" strokeWidth="3" />
      <path d="M38 12v40" stroke="#080c14" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M38 14c5-3 9 3 15 0v15c-6 3-10-3-15 0z" fill="#080c14" />
    </svg>
  );
}
