import { COUNTRIES } from '../data/countries';

export const HERO_FLAG_COUNT = 3;
const STORAGE_KEY = 'flagmania-hero-flags';

/** Sovereign countries only, so the hero shows well-defined national flags. */
const POOL = COUNTRIES.filter((country) => !country.territory).map((country) => country.iso);

/**
 * Picks `count` different ISO codes at random, none of them from `previous`.
 * Falls back to the full pool only if excluding `previous` would leave too few codes.
 */
export function pickHeroFlags(previous: readonly string[] = [], random: () => number = Math.random, pool: readonly string[] = POOL, count = HERO_FLAG_COUNT): string[] {
  const unique = [...new Set(pool)];
  const fresh = unique.filter((iso) => !previous.includes(iso));
  const candidates = fresh.length >= count ? fresh : unique;
  if (candidates.length < count) throw new Error('Not enough flags for the hero.');
  // Partial Fisher–Yates shuffle: the first `count` entries are a uniform random sample without repetition.
  const items = [...candidates];
  for (let i = 0; i < count; i += 1) {
    const j = i + Math.floor(random() * (items.length - i));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items.slice(0, count);
}

function readPrevious(): string[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    // Storage unavailable or corrupt: just pick without exclusion.
    return [];
  }
}

/** New set for each visit of the home page; never repeats a flag of the previously shown set in this tab. */
export function nextHeroFlags(): string[] {
  const flags = pickHeroFlags(typeof sessionStorage === 'undefined' ? [] : readPrevious());
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(flags));
  } catch {
    // Without storage the next visit is still random, only without the exclusion.
  }
  return flags;
}
