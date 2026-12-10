import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GameConfig, scoreFor } from './game';
import { OnlineAnswer, ServerQuestion, verifyOnlineAnswer, verifyOnlineRun } from './runValidation';

const config = (overrides: Partial<GameConfig> = {}): GameConfig => ({
  mode: 'world',
  difficulty: 'medium',
  includeTerritories: false,
  ...overrides,
});

describe('server-side run verification', () => {
  it('uses server elapsed time and state for incremental answer scoring', () => {
    const result = verifyOnlineAnswer(
      config(),
      { iso: 'de' },
      { guessType: 'text', guess: 'Deutschland' },
      0,
      2,
      150,
      2,
      3_000,
    );
    assert.equal(result.correct, true);
    assert.equal(result.combo, 3);
    assert.equal(result.score, 360);
    assert.equal(result.answerMs, 3_000);
  });

  it('rejects hints beyond the server-enforced allowance', () => {
    assert.throws(
      () => verifyOnlineAnswer(config({ difficulty: 'hard' }), { iso: 'de' }, { guessType: 'text', guess: 'Deutschland' }, 1, 0, 0, 0, 1_000),
      /Ungültige Anzahl verwendeter Hinweise/,
    );
  });

  it('recomputes correctness and score from the server question order', () => {
    const questions: ServerQuestion[] = [{ iso: 'de' }, { iso: 'fr' }];
    const answers: OnlineAnswer[] = [
      { guessType: 'text', guess: 'Deutschland', hintsUsed: 0, seconds: 2 },
      { guessType: 'text', guess: 'Deutschland', hintsUsed: 0, seconds: 2 },
    ];
    const verified = verifyOnlineRun(config(), questions, answers, 6_000);
    assert.equal(verified.correct, 1);
    assert.equal(verified.score, scoreFor({ difficulty: 'medium', combo: 0, seconds: 2, hintsUsed: 0, choices: false }));
    assert.equal(verified.totalQuestions, 2);
    assert.deepEqual(verified.countriesPlayed, ['de', 'fr']);
  });

  it('rejects choice answers not included in the server-provided options', () => {
    assert.throws(
      () => verifyOnlineRun(
        config({ mode: 'choice' }),
        [{ iso: 'de', options: ['de', 'fr', 'it', 'es'] }],
        [{ guessType: 'choice', guess: 'gb', hintsUsed: 0, seconds: 1 }],
        2_000,
      ),
      /Ungültige Antwortauswahl/,
    );
  });

  it('enforces time-mode duration and binds answer timing to server duration', () => {
    const timed = config({ mode: 'time', duration: 60 });
    const oneAnswer: OnlineAnswer[] = [{ guessType: 'text', guess: 'Deutschland', hintsUsed: 0, seconds: 30 }];
    assert.throws(() => verifyOnlineRun(timed, [{ iso: 'de' }], oneAnswer, 66_000), /Zeitvorgabe/);
    assert.throws(() => verifyOnlineRun(config(), [{ iso: 'de' }], oneAnswer, 2_000), /Antwortzeit/);
  });

  it('requires the current UTC day and the fixed ten-question daily pool', () => {
    const daily = config({ mode: 'daily' });
    const answers: OnlineAnswer[] = [{ guessType: 'text', guess: 'Deutschland', hintsUsed: 0, seconds: 1 }];
    assert.throws(() => verifyOnlineRun(daily, [{ iso: 'de' }], answers, 2_000, '2026-12-10', '2026-12-11'), /abgelaufen/);
  });
});
