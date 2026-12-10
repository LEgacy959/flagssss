import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultStore } from './storage';
import { createLegacySnapshot, legacySnapshotHash, sanitizeLegacySnapshot } from './legacySnapshot';

describe('private legacy profile import', () => {
  it('creates a PII-minimized, stable snapshot and does not mutate local data', async () => {
    const store = defaultStore();
    store.profile.history.push({
      id: 'legacy-id',
      date: '2026-12-10T12:00:00.000Z',
      mode: 'world',
      modeLabel: 'World',
      difficulty: 'medium',
      score: 100,
      correct: 1,
      wrong: 0,
      bestCombo: 1,
      avgTime: 3,
      player: 'private-local-name',
    });
    const before = structuredClone(store.profile);
    const snapshot = createLegacySnapshot(store.profile);
    assert.equal('player' in snapshot.history[0], false);
    assert.equal('id' in snapshot.history[0], false);
    assert.equal(snapshot.history[0].averageAnswerSeconds, 3);
    assert.deepEqual(store.profile, before);
    assert.equal(await legacySnapshotHash(snapshot), await legacySnapshotHash(sanitizeLegacySnapshot(snapshot)));
  });

  it('rejects malformed or oversized imported history instead of storing it', () => {
    const snapshot = createLegacySnapshot(defaultStore().profile);
    assert.throws(() => sanitizeLegacySnapshot({ ...snapshot, history: [{ mode: 'made-up' }] }), /ungültigen Modus/);
    assert.throws(() => sanitizeLegacySnapshot({ ...snapshot, history: Array.from({ length: 301 }, () => ({})) }), /zulässige Größe/);
  });
});
