import { COUNTRIES, Country } from '../data/countries.ts';

export function normalize(input: string): string {
  return input
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\bst\b\.?/g, 'saint')
    .replace(/\bsankt\b/g, 'saint')
    .replace(/&/g, ' and ')
    .replace(/\bund\b/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|die|der|das)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = tmp;
    }
  }
  return prev[b.length];
}

const acceptedCache = new Map<string, string[]>();
export function acceptedNames(c: Country): string[] {
  let v = acceptedCache.get(c.iso);
  if (!v) {
    v = [...new Set([c.de, c.en, ...c.aliases].map(normalize).filter(Boolean))];
    acceptedCache.set(c.iso, v);
  }
  return v;
}

/** exact = true: nur exakte (normalisierte) Übereinstimmung; sonst 1 Tippfehler bei langen Namen erlaubt */
export function isCorrect(guess: string, c: Country, exact: boolean): boolean {
  const g = normalize(guess);
  if (!g) return false;
  const names = acceptedNames(c);
  if (names.includes(g)) return true;
  if (exact || g.length < 6) return false;
  return names.some((n) => n.length >= 6 && Math.abs(n.length - g.length) <= 1 && levenshtein(n, g) <= 1);
}

export function suggest(query: string, lang: 'de' | 'en', limit = 6): Country[] {
  const q = normalize(query);
  if (!q) return [];
  const scored: { c: Country; s: number }[] = [];
  for (const c of COUNTRIES) {
    const names = acceptedNames(c);
    const main = normalize(lang === 'de' ? c.de : c.en);
    let s = -1;
    if (main.startsWith(q)) s = 0;
    else if (names.some((n) => n.startsWith(q))) s = 1;
    else if (names.some((n) => n.split(' ').some((w) => w.startsWith(q)))) s = 2;
    else if (q.length >= 3 && names.some((n) => n.includes(q))) s = 3;
    if (s >= 0) scored.push({ c, s });
  }
  scored.sort((a, b) => a.s - b.s || (lang === 'de' ? a.c.de.localeCompare(b.c.de, 'de') : a.c.en.localeCompare(b.c.en)));
  return scored.slice(0, limit).map((x) => x.c);
}
