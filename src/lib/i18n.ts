/** Zentrale UI-Texte. Weitere Sprachen: Dictionary ergänzen und in `dictionaries` registrieren. */
const de = {
  appName: 'Flagmania',
  tagline: 'Know the world. Guess the flag.',
  playNow: 'Jetzt spielen',
  nav_home: 'Start',
  nav_play: 'Spielen',
  nav_learn: 'Lernen',
  nav_stats: 'Statistik',
  nav_ranking: 'Bestenliste',
  nav_settings: 'Einstellungen',
  loading: 'Lade …',
  error_flag: 'Flagge konnte nicht geladen werden',
  retry: 'Erneut versuchen',
} as const;

export type TKey = keyof typeof de;
const dictionaries: Record<string, Record<TKey, string>> = { de };

export function t(key: TKey, lang = 'de'): string {
  return (dictionaries[lang] ?? de)[key] ?? de[key];
}
