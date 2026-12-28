/** Geo Challenge rules shared by the lobby UI and the service layer. The server validates the same values. */

export type GeoMode = 'move' | 'no_move' | 'nmpz';
export type GeoContinent = 'EU' | 'AS' | 'AF' | 'NA' | 'SA' | 'OC';
export type GeoProvider = 'google' | 'mock';

export const GEO_MODES: { id: GeoMode; label: string; short: string; description: string }[] = [
  { id: 'move', label: 'Move', short: 'Move', description: 'Frei bewegen: Straßen entlang, umsehen und zoomen.' },
  { id: 'no_move', label: 'No Move', short: 'No Move', description: 'Am Startpunkt bleiben, Kamera frei um 360° drehen und zoomen.' },
  { id: 'nmpz', label: 'NMPZ', short: 'NMPZ', description: 'Kein Bewegen, kein Drehen, kein Zoomen: feste Blickrichtung.' },
];

export const GEO_CONTINENTS: { id: GeoContinent; label: string }[] = [
  { id: 'EU', label: 'Europa' },
  { id: 'AS', label: 'Asien' },
  { id: 'AF', label: 'Afrika' },
  { id: 'NA', label: 'Nordamerika' },
  { id: 'SA', label: 'Südamerika' },
  { id: 'OC', label: 'Ozeanien' },
];

export const ROUND_PRESETS = [3, 5, 10, 15, 25] as const;
export const MIN_ROUNDS = 1;
export const MAX_ROUNDS = 25;
/** null = unbegrenzt */
export const GUESS_SECONDS = [30, 60, 120, 180, 300, null] as const;
/** null = keine zusätzliche Begrenzung */
export const GRACE_SECONDS = [10, 15, 30, 60, 120, null] as const;

export interface GeoSettings {
  mode: GeoMode;
  rounds: number;
  continents: GeoContinent[];
  guessSeconds: number | null;
  graceSeconds: number | null;
}

export const DEFAULT_GEO_SETTINGS: GeoSettings = {
  mode: 'move',
  rounds: 5,
  continents: GEO_CONTINENTS.map((c) => c.id),
  guessSeconds: 120,
  graceSeconds: 30,
};

const CONTINENT_IDS = new Set<string>(GEO_CONTINENTS.map((c) => c.id));

export function isGeoMode(value: unknown): value is GeoMode {
  return value === 'move' || value === 'no_move' || value === 'nmpz';
}

export function isGeoContinent(value: unknown): value is GeoContinent {
  return typeof value === 'string' && CONTINENT_IDS.has(value);
}

/** Returns a German error message, or null when the settings may be sent to the server. */
export function validateGeoSettings(settings: GeoSettings): string | null {
  if (!isGeoMode(settings.mode)) return 'Bitte wähle einen Spielmodus.';
  if (!Number.isInteger(settings.rounds) || settings.rounds < MIN_ROUNDS || settings.rounds > MAX_ROUNDS) {
    return `Die Rundenzahl muss zwischen ${MIN_ROUNDS} und ${MAX_ROUNDS} liegen.`;
  }
  if (settings.continents.length === 0) return 'Wähle mindestens einen Kontinent aus.';
  if (!settings.continents.every(isGeoContinent) || new Set(settings.continents).size !== settings.continents.length) {
    return 'Die Kontinentauswahl ist ungültig.';
  }
  if (!(GUESS_SECONDS as readonly (number | null)[]).includes(settings.guessSeconds)) return 'Die Ratezeit ist ungültig.';
  if (!(GRACE_SECONDS as readonly (number | null)[]).includes(settings.graceSeconds)) return 'Die Nachfrist ist ungültig.';
  return null;
}

/**
 * Solo rules: the same settings without a grace period, and only the round presets, so that high scores stay
 * comparable per game length.
 */
export function validateSoloSettings(settings: GeoSettings): string | null {
  if (!(ROUND_PRESETS as readonly number[]).includes(settings.rounds)) return 'Die Rundenzahl muss 3, 5, 10, 15 oder 25 sein.';
  return validateGeoSettings({ ...settings, graceSeconds: null });
}

/** Toggles one continent, keeping the canonical order. */
export function toggleContinent(selected: GeoContinent[], continent: GeoContinent): GeoContinent[] {
  const next = new Set(selected);
  if (next.has(continent)) next.delete(continent);
  else next.add(continent);
  return GEO_CONTINENTS.map((c) => c.id).filter((id) => next.has(id));
}

export function continentLabel(id: GeoContinent): string {
  return GEO_CONTINENTS.find((c) => c.id === id)?.label ?? id;
}

export function modeLabel(mode: GeoMode): string {
  return GEO_MODES.find((m) => m.id === mode)?.label ?? mode;
}

export function secondsLabel(seconds: number | null, empty = 'Unbegrenzt'): string {
  if (seconds === null) return empty;
  if (seconds < 60) return `${seconds} s`;
  return seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`;
}

export function graceLabel(seconds: number | null): string {
  return secondsLabel(seconds, 'Keine zusätzliche Begrenzung');
}

const numberFormat = new Intl.NumberFormat('de-DE');
const kmFormat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });

export function formatPoints(points: number): string {
  return numberFormat.format(points);
}

export function formatDistance(km: number | null): string {
  if (km === null) return 'Kein Tipp';
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km < 100) return `${kmFormat.format(km)} km`;
  return `${numberFormat.format(Math.round(km))} km`;
}

/** Wraps a longitude into [-180, 180] (maps can return values beyond after panning across the date line). */
export function wrapLongitude(lng: number): number {
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 && lng > 0 ? 180 : wrapped;
}

export function clampLatitude(lat: number): number {
  return Math.max(-90, Math.min(90, lat));
}

/**
 * Offset between server and local clock, estimated from one request: server_now is taken roughly in the middle
 * of the round trip. Only used for the displayed countdown; the server decides whether a guess is in time.
 */
export function clockOffset(serverNowIso: string, sentAt: number, receivedAt: number): number {
  const serverNow = Date.parse(serverNowIso);
  if (!Number.isFinite(serverNow)) return 0;
  return serverNow - (sentAt + receivedAt) / 2;
}

/** Milliseconds left until an ISO deadline (null = unlimited), using the server clock offset. */
export function remainingMs(deadlineIso: string | null, offsetMs: number, now = Date.now()): number | null {
  if (deadlineIso === null) return null;
  const deadline = Date.parse(deadlineIso);
  if (!Number.isFinite(deadline)) return null;
  return Math.max(0, deadline - (now + offsetMs));
}

export function formatCountdown(ms: number | null): string {
  if (ms === null) return '∞';
  const total = Math.ceil(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Total length of a game, e.g. "4 min 5 s" or "1 h 2 min". */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${numberFormat.format(hours)} h ${minutes} min`;
  if (minutes > 0) return `${minutes} min ${seconds % 60} s`;
  return `${seconds} s`;
}

/**
 * Marker colours. Map markers (SVG and Google pins) need concrete colour values, so they live here instead of
 * Tailwind classes: own guess sky, opponent pink, target yellow, outline ink.
 */
export const GEO_MARKER_COLORS = { me: '#38bdf8', opponent: '#f472b6', target: '#facc15', outline: '#0b1220' } as const;
