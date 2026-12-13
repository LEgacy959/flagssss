/**
 * UI variants for design reviews. Variant 1 is the production design. Variants 2 and 3 are
 * alternative shells over the same pages, data and game logic. The switcher exists only in
 * development and preview builds; every other build is locked to variant 1.
 */
export type UiVariant = 1 | 2 | 3;

export const UI_VARIANTS: { id: UiVariant; name: string; desc: string }[] = [
  { id: 1, name: 'Classic', desc: 'Aktuelles Design mit Kopfnavigation' },
  { id: 2, name: 'Atlas', desc: 'Dashboard mit Seitenleiste' },
  { id: 3, name: 'Arena', desc: 'Spiele-Launcher mit Dock' },
];

export const UI_VARIANT_STORAGE_KEY = 'flagmania:ui-variant';
export const UI_VARIANT_QUERY_PARAM = 'ui';

export function parseUiVariant(value: unknown): UiVariant | null {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  return text === '1' || text === '2' || text === '3' ? (Number(text) as UiVariant) : null;
}

/** The switcher is available only in the Vite dev server and in explicitly marked preview builds. */
export function uiVariantsEnabled(env: { dev: boolean; preview: boolean }): boolean {
  return env.dev === true || env.preview === true;
}

/**
 * Variant to start with. A `?ui=` query parameter wins over the stored choice.
 * When the switcher is disabled, the result is always variant 1 and nothing stored is read.
 */
export function initialUiVariant(enabled: boolean, storage: Pick<Storage, 'getItem'> | null, search: string): UiVariant {
  if (!enabled) return 1;
  const fromQuery = parseUiVariant(new URLSearchParams(search).get(UI_VARIANT_QUERY_PARAM));
  if (fromQuery) return fromQuery;
  try {
    return parseUiVariant(storage?.getItem(UI_VARIANT_STORAGE_KEY)) ?? 1;
  } catch {
    // Storage can be unavailable (private mode, blocked cookies); fall back to the default design.
    return 1;
  }
}
