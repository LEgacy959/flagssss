import assert from 'node:assert/strict';
import { it } from 'node:test';
import { accountLevel, accountProgress, accountXpLabel, isAccountXpConfig } from './accountXp';
import { RANKS, xpForLevel } from './progress';

it('limits the account XP pilot to regular World rounds on difficulty hard', () => {
  assert.equal(isAccountXpConfig({ mode: 'world', difficulty: 'hard', includeTerritories: false }), true);
  assert.equal(isAccountXpConfig({ mode: 'world', difficulty: 'hard', includeTerritories: true }), true);
  for (const difficulty of ['easy', 'medium', 'expert'] as const) {
    assert.equal(isAccountXpConfig({ mode: 'world', difficulty, includeTerritories: false }), false, difficulty);
  }
  for (const mode of ['continent', 'endless', 'time', 'survival', 'choice', 'hardcore', 'daily'] as const) {
    assert.equal(isAccountXpConfig({ mode, difficulty: 'hard', includeTerritories: false }), false, mode);
  }
  assert.equal(isAccountXpConfig({ mode: 'world', difficulty: 'hard', includeTerritories: false, fixedIsos: ['de'] }), false);
});

it('derives the level only from the stored account total', () => {
  assert.deepEqual(accountLevel(0), { level: 1, current: 0, need: 100, pct: 0 });
  assert.equal(accountLevel(99).level, 1);
  assert.equal(accountLevel(100).level, 2);
  assert.equal(accountLevel(100 + xpForLevel(2) - 1).level, 2);
  assert.equal(accountLevel(100 + xpForLevel(2)).level, 3);
  const level = accountLevel(542);
  assert.deepEqual({ level: level.level, current: level.current, need: level.need }, { level: 3, current: 542 - 100 - 283, need: 520 });
  for (const invalid of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => accountLevel(invalid), /Ungültige Konto-XP/);
  }
});

it('derives progress to the next level and the rank from the stored account total', () => {
  assert.deepEqual(accountProgress(0), {
    totalXp: 0, level: 1, current: 0, need: 100, remaining: 100, pct: 0, rank: RANKS[0],
  });
  const progress = accountProgress(542);
  assert.equal(progress.level, 3);
  assert.equal(progress.remaining, 361);
  assert.equal(progress.pct, 159 / 520);
  assert.equal(progress.rank.name, 'Bronze');
  // Total XP needed to reach a level: sum of xpForLevel for all lower levels.
  const totalFor = (level: number) => Array.from({ length: level - 1 }, (_, i) => xpForLevel(i + 1)).reduce((sum, xp) => sum + xp, 0);
  for (const rank of RANKS) {
    assert.equal(accountProgress(totalFor(rank.min)).rank.name, rank.name, `rank at level ${rank.min}`);
    if (rank.min > 1) assert.notEqual(accountProgress(totalFor(rank.min) - 1).rank.name, rank.name, `below level ${rank.min}`);
  }
  assert.throws(() => accountProgress(-5), /Ungültige Konto-XP/);
});

it('labels account XP from the server state and never for guests', () => {
  assert.equal(accountXpLabel({ status: 'ready', totalXp: 542 }, false), 'Für Konto-XP anmelden');
  assert.equal(accountXpLabel({ status: 'ready', totalXp: 542 }, true), 'Level 3 · Bronze · 542 Konto-XP');
  assert.equal(accountXpLabel({ status: 'loading', totalXp: null }, true), 'Konto-XP werden geladen …');
  assert.equal(accountXpLabel({ status: 'error', totalXp: null }, true), 'Konto-XP nicht verfügbar');
  assert.equal(accountXpLabel({ status: 'off', totalXp: null }, true), 'Konto-XP nicht verfügbar');
});
