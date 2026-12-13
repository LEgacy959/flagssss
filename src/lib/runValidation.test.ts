import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GameConfig, scoreFor } from './game';
import { OnlineAnswer, ServerQuestion, verifyOnlineAnswer, verifyOnlineRun } from './runValidation';
import { COUNTRY_BY_ISO } from '../data/countries';
import { toPublicAnswerResult, toPublicQuestion, toPublicRunResult, toStoredQuestions } from '../../supabase/functions/_shared/game';

function containsStringValue(value: unknown, target: string): boolean {
  if (Array.isArray(value)) return value.some((entry) => containsStringValue(entry, target));
  if (typeof value !== 'object' || value === null) return value === target;
  return Object.values(value as Record<string, unknown>).some((entry) => containsStringValue(entry, target));
}

function containsSolutionField(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsSolutionField);
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return ['iso', 'answerIso', 'countriesPlayed', 'countries_played'].some((key) => key in record)
    || Object.values(record).some(containsSolutionField);
}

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
      { answerIso: 'de' },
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
      () => verifyOnlineAnswer(config({ difficulty: 'hard' }), { answerIso: 'de' }, { guessType: 'text', guess: 'Deutschland' }, 1, 0, 0, 0, 1_000),
      /Ungültige Anzahl verwendeter Hinweise/,
    );
  });

  it('recomputes correctness and score from the server question order', () => {
    const questions: ServerQuestion[] = [{ answerIso: 'de' }, { answerIso: 'fr' }];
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
        [{
          answerIso: 'de',
          options: [
            { id: 'opaque-de-choice', iso: 'de' },
            { id: 'opaque-fr-choice', iso: 'fr' },
            { id: 'opaque-it-choice', iso: 'it' },
            { id: 'opaque-es-choice', iso: 'es' },
          ],
        }],
        [{ guessType: 'choice', guess: 'gb', hintsUsed: 0, seconds: 1 }],
        2_000,
      ),
      /Ungültige Antwortauswahl/,
    );
  });

  it('enforces time-mode duration and binds answer timing to server duration', () => {
    const timed = config({ mode: 'time', duration: 60 });
    const oneAnswer: OnlineAnswer[] = [{ guessType: 'text', guess: 'Deutschland', hintsUsed: 0, seconds: 30 }];
    assert.throws(() => verifyOnlineRun(timed, [{ answerIso: 'de' }], oneAnswer, 66_000), /Zeitvorgabe/);
    assert.throws(() => verifyOnlineRun(config(), [{ answerIso: 'de' }], oneAnswer, 2_000), /Antwortzeit/);
  });

  it('requires the current UTC day and the fixed ten-question daily pool', () => {
    const daily = config({ mode: 'daily' });
    const answers: OnlineAnswer[] = [{ guessType: 'text', guess: 'Deutschland', hintsUsed: 0, seconds: 1 }];
    assert.throws(() => verifyOnlineRun(daily, [{ answerIso: 'de' }], answers, 2_000, '2026-12-10', '2026-12-11'), /abgelaufen/);
  });

  it('validates multiple-choice answers using opaque option IDs', () => {
    const result = verifyOnlineAnswer(
      config({ mode: 'choice' }),
      {
        answerIso: 'de',
        options: [
          { id: 'opaque-correct', iso: 'de' },
          { id: 'opaque-france', iso: 'fr' },
          { id: 'opaque-italy', iso: 'it' },
          { id: 'opaque-spain', iso: 'es' },
        ],
      },
      { guessType: 'choice', guess: 'opaque-correct' },
      0,
      0,
      0,
      0,
      1_000,
    );
    assert.equal(result.correct, true);
    assert.throws(
      () => verifyOnlineAnswer(
        config({ mode: 'choice' }),
        { answerIso: 'de', options: [{ id: 'opaque-correct', iso: 'de' }] },
        { guessType: 'choice', guess: 'de' },
        0,
        0,
        0,
        0,
        1_000,
      ),
      /Ungültige Antwortauswahl/,
    );
  });

  it('keeps the correct ISO out of serialized question API responses', () => {
    const germany = COUNTRY_BY_ISO.de;
    const france = COUNTRY_BY_ISO.fr;
    const italy = COUNTRY_BY_ISO.it;
    const spain = COUNTRY_BY_ISO.es;
    const stored = toStoredQuestions([{
      country: germany,
      options: [germany, france, italy, spain],
    }]);
    const response = toPublicQuestion(stored[0], 'data:image/png;base64,AA==');
    assert.equal(containsSolutionField(response), false);
    assert.equal(containsStringValue(response, germany.iso), false);
    assert.equal(response.options?.length, 4);
    assert.deepEqual(response.options?.map((option) => option.de), ['Deutschland', 'Frankreich', 'Italien', 'Spanien']);

    const answerResponse = toPublicAnswerResult({
      index: 0,
      correct: true,
      gained: 100,
      score: 100,
      combo: 1,
      bestCombo: 1,
      answerMs: 1_000,
      iso: germany.iso,
      answerCountry: { iso: germany.iso, de: germany.de, en: germany.en },
    }, 0, germany);
    const runResponse = toPublicRunResult({
      run_id: 'fa5c19a5-0000-4000-8000-000000000001',
      submitted_at: '2026-01-01T00:00:00.000Z',
      score: 100,
      correct: 1,
      total_questions: 1,
      duration_ms: 1_000,
      countries_played: [germany.iso],
    });
    assert.equal(containsSolutionField(answerResponse), false);
    assert.equal(containsSolutionField(runResponse), false);
    assert.equal(containsStringValue(answerResponse, germany.iso), false);
    assert.equal(containsStringValue(runResponse, germany.iso), false);
    assert.equal('countriesPlayed' in runResponse, false);
  });
});
