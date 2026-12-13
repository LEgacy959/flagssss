import assert from 'node:assert/strict';
import { it } from 'node:test';
import { COUNTRY_BY_ISO } from '../data/countries.ts';
import { HERO_FLAG_COUNT, nextHeroFlags, pickHeroFlags } from './heroFlags.ts';

it('picks three different sovereign flags, never one of the previous set', () => {
  let previous: string[] = [];
  for (let round = 0; round < 500; round += 1) {
    const flags = pickHeroFlags(previous);
    assert.equal(flags.length, HERO_FLAG_COUNT);
    assert.equal(new Set(flags).size, HERO_FLAG_COUNT, 'no flag twice in one set');
    for (const iso of flags) {
      assert.ok(COUNTRY_BY_ISO[iso], `${iso} is a known country`);
      assert.equal(COUNTRY_BY_ISO[iso].territory, false, `${iso} is sovereign`);
      assert.equal(previous.includes(iso), false, `${iso} was just shown`);
    }
    previous = flags;
  }
});

it('stays distinct even with a degenerate random source or a tiny pool', () => {
  assert.equal(new Set(pickHeroFlags([], () => 0)).size, 3);
  assert.equal(new Set(pickHeroFlags([], () => 0.999999)).size, 3);
  assert.deepEqual(new Set(pickHeroFlags(['a', 'b'], () => 0, ['a', 'b', 'c', 'd', 'e'])), new Set(['c', 'd', 'e']));
  // Not enough fresh flags: falls back to the whole pool, still without duplicates.
  assert.equal(new Set(pickHeroFlags(['a', 'b'], Math.random, ['a', 'b', 'c', 'c'])).size, 3);
  assert.throws(() => pickHeroFlags([], Math.random, ['a', 'b']), /Not enough flags/);
});

it('changes the set on every visit and remembers the last set per tab', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  try {
    let last = nextHeroFlags();
    for (let visit = 0; visit < 200; visit += 1) {
      const next = nextHeroFlags();
      assert.equal(new Set(next).size, 3);
      assert.equal(next.some((iso) => last.includes(iso)), false, 'no flag repeats from the previous visit');
      last = next;
    }
    values.set('flagmania-hero-flags', '{broken');
    assert.equal(new Set(nextHeroFlags()).size, 3, 'corrupt storage is ignored');
  } finally {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
  }
});
