import { useState } from 'react';
import { COUNTRIES, CONTINENTS, COUNTRY_BY_ISO, Continent } from '../../data/countries';
import { GameConfig, ModeId } from '../../lib/game';
import { todayKey, utcDayKey } from '../../lib/storage';
import { nextHeroFlags } from '../../lib/heroFlags';
import { useStore } from '../../store/StoreContext';
import { useProgressProfile } from '../../context/AccountXpContext';

/**
 * Real, local data for the variant start pages. Same sources and rules as the variant 1 home page
 * (profile on this device, settings for territories), arranged for other layouts.
 */
export function useHomeData() {
  const [heroFlags] = useState(nextHeroFlags);
  const { settings } = useStore();
  const { profile } = useProgressProfile();
  const today = utcDayKey();

  const inScope = (iso: string) => {
    const country = COUNTRY_BY_ISO[iso];
    return !!country && (settings.includeTerritories || !country.territory);
  };
  const pool = COUNTRIES.filter((country) => settings.includeTerritories || !country.territory);
  const knownCountries = Object.entries(profile.perCountry)
    .filter(([iso, stats]) => stats.correct > 0 && inScope(iso))
    .map(([iso]) => COUNTRY_BY_ISO[iso])
    .sort((a, b) => (profile.perCountry[b.iso]?.correct ?? 0) - (profile.perCountry[a.iso]?.correct ?? 0));
  const knownSet = new Set(knownCountries.map((country) => country.iso));

  const continents = CONTINENTS.map((continent) => {
    const total = pool.filter((country) => country.continent === continent.id).length;
    const known = pool.filter((country) => country.continent === continent.id && knownSet.has(country.iso)).length;
    return { id: continent.id as Continent, name: continent.de, total, known, pct: total ? known / total : 0 };
  }).filter((continent) => continent.total > 0);

  const accuracy = profile.totals.questions ? profile.totals.correct / profile.totals.questions : 0;
  const dailyRuns = profile.history.filter((run) => run.mode === 'daily' && run.daily === today);
  const dailyBest = dailyRuns.reduce((best, run) => Math.max(best, run.score), 0);

  const personalBestRuns = Array.from(
    profile.history.reduce((bestByMode, run) => {
      const key = `${run.modeLabel}:${run.difficulty}`;
      const best = bestByMode.get(key);
      if (!best || run.score > best.score) bestByMode.set(key, run);
      return bestByMode;
    }, new Map<string, (typeof profile.history)[number]>()),
  )
    .map(([, run]) => run)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const config = (mode: ModeId, extra: Partial<GameConfig> = {}): GameConfig => ({
    mode,
    difficulty: settings.difficulty,
    includeTerritories: settings.includeTerritories,
    ...(mode === 'daily' ? { daily: today } : {}),
    ...extra,
  });

  return {
    profile,
    settings,
    heroFlags,
    knownCountries,
    countryCount: pool.length,
    continents,
    accuracy,
    playedToday: dailyRuns.length > 0,
    /** Any round today (local calendar day), the same rule the day streak uses. */
    playedAnyToday: profile.lastPlayedDay === todayKey(),
    dailyBest,
    recentRuns: profile.history.slice(0, 5),
    personalBestRuns,
    mistakes: profile.mistakes,
    config,
  };
}

/** Modes that need no further choice can start directly; the others open the mode setup. */
export const DIRECT_START_MODES: ModeId[] = ['world', 'endless', 'survival', 'choice', 'hardcore', 'daily'];

export function formatShortDate(value: string) {
  return new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: 'short' }).format(new Date(value));
}

export const DIFFICULTY_LABEL: Record<string, string> = { easy: 'Einfach', medium: 'Mittel', hard: 'Schwer', expert: 'Experte' };
