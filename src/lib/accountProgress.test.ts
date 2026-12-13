import assert from 'node:assert/strict';
import { it } from 'node:test';
import { emptyProfile, parseAccountProgress, parseRunHistory, profileFromAccount } from './accountProgress';

const RUN = '423e4567-e89b-42d3-a456-426614174000';

const serverProgress = () => ({
  xp: 442, level: 3, levelXp: 59, levelNeed: 520, xpToday: 442, xpDayLimit: 10000, xpRunLimit: 1500,
  games: 2, correct: 25, answers: 30, answerMs: 45_000, bestScore: 2400, bestCombo: 12,
  perfectRuns: 1, dailyRuns: 1, dayStreak: 2, bestDayStreak: 4, lastPlayDate: '2026-12-13',
  dailyDoneToday: true, today: '2026-12-13',
  countries: [
    { iso: 'de', continent: 'EU', seen: 3, correct: 3, lastCorrect: true },
    { iso: 'jp', continent: 'AS', seen: 2, correct: 1, lastCorrect: false },
  ],
  modes: [
    { key: 'world:::hard', mode: 'world', difficulty: 'hard', runs: 1, questions: 20, correct: 20, bestScore: 2400, bestCorrect: 20, bestCombo: 12 },
    { key: 'daily:::', mode: 'daily', difficulty: 'medium', runs: 1, questions: 10, correct: 5, bestScore: 600, bestCorrect: 5, bestCombo: 3 },
  ],
  achievements: [{ id: 'first', runId: RUN, unlockedAt: '2026-12-13T10:00:00Z' }],
});

const serverRun = {
  run_id: RUN, mode: 'world', continent: null, difficulty: 'hard', score: '2400', correct: 20, total_questions: 20,
  best_combo: 12, duration_ms: 60_000, avg_answer_ms: 1500, daily_date: null, submitted_at: '2026-12-13T10:00:00Z', xp: 442,
};

it('maps server progress to the profile the pages render, without local data', () => {
  const profile = profileFromAccount(parseAccountProgress(serverProgress()), parseRunHistory([serverRun]), 'Mia');
  assert.equal(profile.name, 'Mia');
  assert.equal(profile.xp, 442);
  assert.equal(profile.title, 'Entdecker');
  assert.deepEqual(profile.totals, { questions: 30, correct: 25, wrong: 5, bestStreak: 12, bestScore: 2400, timeSum: 45, timeCount: 30 });
  assert.deepEqual(profile.perCountry.jp, { seen: 2, correct: 1, wrong: 1, lastResult: 'w' });
  assert.deepEqual(profile.perContinent.EU, { correct: 3, wrong: 0 });
  assert.deepEqual(profile.perContinent.AS, { correct: 1, wrong: 1 });
  assert.deepEqual(profile.mistakes, ['jp']);
  assert.deepEqual(profile.perMode.world, { runs: 1, questions: 20, correct: 20, wrong: 0, bestScore: 2400 });
  assert.equal(profile.bests['world:::hard'], 2400);
  assert.deepEqual(profile.achievements, ['first']);
  assert.equal(profile.dayStreak, 2);
  assert.equal(profile.history.length, 1);
  const [run] = profile.history;
  assert.deepEqual([run.id, run.score, run.wrong, run.avgTime, run.mode, run.player], [RUN, 2400, 0, 1.5, 'world', 'Mia']);
  assert.ok(run.modeLabel.length > 0);
});

it('starts empty for guests and new accounts', () => {
  const guest = emptyProfile('Gast');
  assert.deepEqual([guest.xp, guest.history, guest.achievements, guest.mistakes, guest.dayStreak], [0, [], [], [], 0]);
  const fresh = { ...serverProgress(), xp: 0, level: 1, levelXp: 0, levelNeed: 100, countries: [], modes: [], achievements: [] };
  const profile = profileFromAccount(parseAccountProgress(fresh), [], 'Neu');
  assert.equal(profile.xp, 0);
  assert.equal(profile.title, 'Neuling');
});

it('rejects malformed or impossible server data instead of showing it', () => {
  const bad: unknown[] = [
    null,
    { ...serverProgress(), xp: -1 },
    { ...serverProgress(), xp: 1.5 },
    { ...serverProgress(), level: 0 },
    { ...serverProgress(), levelXp: 520 },
    { ...serverProgress(), correct: 31 },
    { ...serverProgress(), countries: [{ iso: 'de', continent: 'EU', seen: 1, correct: 2, lastCorrect: true }] },
    { ...serverProgress(), countries: [{ iso: '../x', continent: 'EU', seen: 1, correct: 1, lastCorrect: true }] },
    { ...serverProgress(), modes: [{ ...serverProgress().modes[0], mode: 'cheat' }] },
    { ...serverProgress(), today: 'heute' },
  ];
  for (const value of bad) assert.throws(() => parseAccountProgress(value), /ungültigen Fortschritt/, JSON.stringify(value)?.slice(0, 60));
  assert.throws(() => parseRunHistory([{ ...serverRun, correct: 21 }]), /ungültigen Fortschritt/);
  assert.throws(() => parseRunHistory([{ ...serverRun, mode: 'cheat' }]), /ungültigen Fortschritt/);
  assert.throws(() => parseRunHistory({}), /ungültigen Fortschritt/);
});
