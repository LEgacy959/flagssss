import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DuelState } from '../services/duelService.ts';
import { duelProgress, duelStats, duelStatus, duelTab, regionLabel } from './duelOverview.ts';

const NOW = Date.parse('2026-12-13T12:00:00.000Z');

function duel(overrides: Partial<DuelState>): DuelState {
  return {
    id: 'd', status: 'running', is_challenger: true, opponent_id: 'f', opponent_name: 'Alice', duration: 60, region: 'EU',
    created_at: '2026-12-13T11:58:00.000Z', starts_at: '2026-12-13T11:59:30.000Z', ends_at: '2026-12-13T12:00:30.000Z',
    server_now: '2026-12-13T12:00:00.000Z', my_score: 0, opponent_score: 0, question_index: 0, flag: null, result: null,
    ...overrides,
  };
}

describe('duelOverview', () => {
  it('sorts duels into the three tabs', () => {
    assert.equal(duelTab(duel({ status: 'running' })), 'active');
    assert.equal(duelTab(duel({ status: 'pending' })), 'invites');
    for (const status of ['finished', 'forfeited', 'declined', 'cancelled', 'expired'] as const) assert.equal(duelTab(duel({ status })), 'done');
  });

  it('counts only decided duels for the balance', () => {
    const stats = duelStats([
      duel({ status: 'finished', result: 'won' }),
      duel({ status: 'finished', result: 'lost' }),
      duel({ status: 'finished', result: null }),
      duel({ status: 'forfeited', result: 'won' }),
      duel({ status: 'running' }),
      duel({ status: 'declined' }),
    ]);
    assert.deepEqual(stats, { played: 4, wins: 2, losses: 1 });
    assert.deepEqual(duelStats([]), { played: 0, wins: 0, losses: 0 });
  });

  it('labels every status in German from the real duel fields', () => {
    assert.deepEqual(duelStatus(duel({ status: 'pending', is_challenger: false }), NOW), { label: 'Einladung erhalten', tone: 'invite' });
    assert.equal(duelStatus(duel({ status: 'pending', is_challenger: true }), NOW).label, 'Wartet auf Antwort');
    assert.equal(duelStatus(duel({}), NOW).label, 'Läuft · 0:30');
    assert.equal(duelStatus(duel({ starts_at: '2026-12-13T12:00:03.000Z' }), NOW).label, 'Startet gleich');
    assert.equal(duelStatus(duel({ status: 'finished', result: 'won' }), NOW).label, 'Gewonnen');
    assert.equal(duelStatus(duel({ status: 'finished', result: 'lost' }), NOW).label, 'Verloren');
    assert.equal(duelStatus(duel({ status: 'finished', result: null }), NOW).label, 'Unentschieden');
    assert.equal(duelStatus(duel({ status: 'forfeited', result: 'lost' }), NOW).label, 'Aufgegeben');
    assert.equal(duelStatus(duel({ status: 'expired' }), NOW).label, 'Abgelaufen');
    assert.equal(regionLabel('OC'), 'Ozeanien');
  });

  it('derives progress from the server playing time', () => {
    assert.equal(duelProgress(duel({}), NOW), 0.5);
    assert.equal(duelProgress(duel({ starts_at: '2026-12-13T12:00:05.000Z' }), NOW), 0);
    assert.equal(duelProgress(duel({ status: 'finished', result: 'won' }), NOW), 1);
    assert.equal(duelProgress(duel({ status: 'pending' }), NOW), 0);
    assert.equal(duelProgress(duel({ starts_at: null }), NOW), 0);
  });
});
