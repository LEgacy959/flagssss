import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { defaultStore, loadStore, resetStore, sanitizeStore } from './storage';

let originalWarn: typeof console.warn;

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, String(value)),
  };
}

describe('local profile recovery', () => {
  beforeEach(() => {
    originalWarn = console.warn;
    console.warn = () => undefined;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage() });
  });

  afterEach(() => {
    console.warn = originalWarn;
  });

  it('repairs invalid values while preserving valid profile data', () => {
    const broken = {
      settings: { difficulty: 'impossible', sound: false },
      profile: {
        name: '  Atlas  ',
        xp: 'many',
        totals: { questions: -4, correct: 7 },
        perCountry: { de: { seen: 1, correct: 2, wrong: 0 }, zz: { seen: 99, correct: 99, wrong: 0 } },
        history: 'not-an-array',
      },
    };
    const result = sanitizeStore(broken);
    assert.equal(result.settings.difficulty, 'medium');
    assert.equal(result.settings.sound, false);
    assert.equal(result.profile.name, 'Atlas');
    assert.equal(result.profile.xp, 0);
    assert.equal(result.profile.totals.questions, 0);
    assert.equal(result.profile.totals.correct, 7);
    assert.deepEqual(result.profile.perCountry.de, { seen: 2, correct: 2, wrong: 0 });
    assert.deepEqual(result.profile.history, []);
    assert.equal(result.profile.perCountry.zz, undefined);
  });

  it('caps impossible XP values so level calculation stays bounded', () => {
    const result = sanitizeStore({ profile: { xp: Number.MAX_VALUE } });
    assert.equal(result.profile.xp, 1_000_000_000_000);
  });

  it('backs up malformed JSON instead of silently overwriting the only copy', () => {
    const raw = '{invalid json';
    localStorage.setItem('flagora:v1', raw);
    assert.deepEqual(loadStore(), defaultStore());
    assert.equal(localStorage.getItem('flagora:v1:recovery'), raw);
  });

  it('clears the recovery copy when the player resets local data', () => {
    localStorage.setItem('flagora:v1', 'current');
    localStorage.setItem('flagora:v1:recovery', 'recovery');
    assert.deepEqual(resetStore(), defaultStore());
    assert.equal(localStorage.getItem('flagora:v1'), null);
    assert.equal(localStorage.getItem('flagora:v1:recovery'), null);
  });

  it('rebuilds per-mode totals from saved history when loading a legacy profile', () => {
    const legacy = defaultStore();
    Reflect.deleteProperty(legacy.profile, 'perMode');
    legacy.profile.history.push({
      id: 'legacy-run',
      date: '2025-01-02T03:04:05.000Z',
      mode: 'world',
      modeLabel: 'World Challenge',
      difficulty: 'medium',
      score: 250,
      correct: 2,
      wrong: 1,
      bestCombo: 2,
      avgTime: 3,
      player: 'Spieler',
    });
    const result = sanitizeStore(legacy);
    assert.deepEqual(result.profile.perMode.world, { runs: 1, questions: 3, correct: 2, wrong: 1, bestScore: 250 });
  });

  it('preserves valid player identities without attaching invalid or legacy identities', () => {
    const store = defaultStore();
    const run = {
      id: 'run', date: '2025-01-02T03:04:05.000Z', mode: 'world', modeLabel: 'World',
      difficulty: 'medium' as const, score: 100, correct: 1, wrong: 0, bestCombo: 1, avgTime: 1, player: 'Spieler',
    };
    const userId = '123e4567-e89b-42d3-a456-426614174000';
    const result = sanitizeStore({ ...store, profile: { ...store.profile, history: [
      { ...run, userId }, { ...run, userId: 'invalid' }, run,
    ] } });
    assert.deepEqual(result.profile.history.map((item) => item.userId), [userId, undefined, undefined]);
  });
});
