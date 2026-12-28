import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_GEO_SETTINGS, GEO_CONTINENTS, clockOffset, formatCountdown, formatDistance, formatDuration, formatPoints, remainingMs,
  secondsLabel, toggleContinent, validateGeoSettings, validateSoloSettings, wrapLongitude,
} from './config.ts';
import type { GeoSettings } from './config.ts';

const valid: GeoSettings = { mode: 'nmpz', rounds: 5, continents: ['EU'], guessSeconds: 60, graceSeconds: 15 };

describe('Geo Challenge settings', () => {
  it('limits solo games to the round presets and ignores the grace period', () => {
    for (const rounds of [3, 5, 10, 15, 25]) assert.equal(validateSoloSettings({ ...valid, rounds, graceSeconds: null }), null);
    for (const rounds of [0, 1, 7, 26, Number.NaN]) assert.match(validateSoloSettings({ ...valid, rounds })!, /3, 5, 10, 15 oder 25/);
    assert.equal(validateSoloSettings({ ...valid, graceSeconds: 20 }), null);
    assert.match(validateSoloSettings({ ...valid, continents: [] })!, /mindestens einen Kontinent/);
    assert.match(validateSoloSettings({ ...valid, guessSeconds: 45 })!, /Ratezeit/);
  });

  it('formats the length of a game', () => {
    assert.equal(formatDuration(0), '0 s');
    assert.equal(formatDuration(59.4), '59 s');
    assert.equal(formatDuration(245), '4 min 5 s');
    assert.equal(formatDuration(3_725), '1 h 2 min');
  });

  it('accepts every documented option and rejects everything else', () => {
    assert.equal(validateGeoSettings(DEFAULT_GEO_SETTINGS), null);
    for (const mode of ['move', 'no_move', 'nmpz'] as const) assert.equal(validateGeoSettings({ ...valid, mode }), null);
    for (const rounds of [1, 3, 5, 10, 15, 25, 7]) assert.equal(validateGeoSettings({ ...valid, rounds }), null);
    for (const guessSeconds of [30, 60, 120, 180, 300, null]) assert.equal(validateGeoSettings({ ...valid, guessSeconds }), null);
    for (const graceSeconds of [10, 15, 30, 60, 120, null]) assert.equal(validateGeoSettings({ ...valid, graceSeconds }), null);

    assert.match(validateGeoSettings({ ...valid, continents: [] })!, /mindestens einen Kontinent/);
    assert.match(validateGeoSettings({ ...valid, rounds: 0 })!, /zwischen 1 und 25/);
    assert.match(validateGeoSettings({ ...valid, rounds: 26 })!, /zwischen 1 und 25/);
    assert.match(validateGeoSettings({ ...valid, rounds: 2.5 })!, /zwischen 1 und 25/);
    assert.match(validateGeoSettings({ ...valid, rounds: Number.NaN })!, /zwischen 1 und 25/);
    assert.match(validateGeoSettings({ ...valid, guessSeconds: 45 })!, /Ratezeit/);
    assert.match(validateGeoSettings({ ...valid, graceSeconds: 20 })!, /Nachfrist/);
    assert.match(validateGeoSettings({ ...valid, continents: ['EU', 'EU'] })!, /ungültig/);
    assert.match(validateGeoSettings({ ...valid, continents: ['AN' as never] })!, /ungültig/);
    assert.match(validateGeoSettings({ ...valid, mode: 'fly' as never })!, /Spielmodus/);
  });

  it('selects, deselects and orders continents', () => {
    assert.deepEqual(toggleContinent([], 'AS'), ['AS']);
    assert.deepEqual(toggleContinent(['AS'], 'EU'), ['EU', 'AS']);
    assert.deepEqual(toggleContinent(['EU', 'AS'], 'EU'), ['AS']);
    let all = GEO_CONTINENTS.map((c) => c.id);
    assert.equal(all.length, 6);
    for (const id of [...all]) all = toggleContinent(all, id);
    assert.deepEqual(all, []);
  });

  it('formats points, distances and time in German', () => {
    assert.equal(formatPoints(4678), '4.678');
    assert.equal(formatDistance(null), 'Kein Tipp');
    assert.equal(formatDistance(0.0123), '12 m');
    assert.equal(formatDistance(12.345), '12,3 km');
    assert.equal(formatDistance(1234.5), '1.235 km');
    assert.equal(secondsLabel(null), 'Unbegrenzt');
    assert.equal(secondsLabel(30), '30 s');
    assert.equal(secondsLabel(180), '3 min');
    assert.equal(formatCountdown(null), '∞');
    assert.equal(formatCountdown(61_001), '1:02');
    assert.equal(formatCountdown(0), '0:00');
  });

  it('derives the countdown from the server clock, not the local clock', () => {
    // Local clock 10 s behind the server; round trip 200 ms.
    const offset = clockOffset(new Date(20_100).toISOString(), 10_000, 10_200);
    assert.equal(offset, 10_000);
    assert.equal(remainingMs(new Date(30_100).toISOString(), offset, 10_100), 10_000);
    assert.equal(remainingMs(new Date(30_100).toISOString(), offset, 99_999), 0);
    assert.equal(remainingMs(null, offset), null);
    assert.equal(clockOffset('kaputt', 0, 0), 0);
  });

  it('wraps longitudes from maps panned across the date line', () => {
    assert.equal(wrapLongitude(190), -170);
    assert.equal(wrapLongitude(-190), 170);
    assert.equal(wrapLongitude(540), 180);
    assert.equal(wrapLongitude(12.5), 12.5);
  });
});
