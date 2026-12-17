/** FLAGMANIA brand artwork. Transparent SVGs live in public/brand, icons in public/. */
const ARTWORK = {
  horizontal: { src: '/brand/flagmania-horizontal.svg', width: 762, height: 200 },
  shield: { src: '/brand/flagmania-shield.svg', width: 772, height: 720 },
} as const;

/** Set the size with one height class; the width follows the artwork. `alt` stays empty where a label or text already names the brand. */
export function BrandLogo({ variant, alt = '', className = '' }: { variant: keyof typeof ARTWORK; alt?: string; className?: string }) {
  return <img {...ARTWORK[variant]} alt={alt} draggable={false} className={`w-auto max-w-none shrink-0 select-none ${className}`} />;
}
