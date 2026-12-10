import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Continent } from '../data/countries';
import {
  buildFixedQuestions,
  buildOptions,
  canAdvanceQuestion,
  canSubmitAnswer,
  comboMultiplier,
  isTimeExpired,
  poolFor,
  QuestionStream,
  rulesFor,
  GameConfig,
  scoreFor,
  shouldFinishRound,
} from './game';
import { utcDayKey } from './storage';

const config = (overrides: Partial<GameConfig> = {}): GameConfig => ({
  mode: 'world',
  difficulty: 'medium',
  includeTerritories: false,
  ...overrides,
});

describe('question generation', () => {
  it('keeps fixed questions unique and filters invalid or disallowed training flags', () => {
    const questions = buildFixedQuestions(
      config({ fixedIsos: ['de', 'de', 'not-a-country', 'gl'] }),
      rulesFor(config()),
    );
    assert.deepEqual(questions.map((question) => question.country.iso), ['de']);
  });

  it('uses the same daily questions and choices for the same UTC date', () => {
    const daily = config({ mode: 'daily', daily: '2025-03-09' });
    const first = buildFixedQuestions(daily, rulesFor(daily));
    const second = buildFixedQuestions(daily, rulesFor(daily));
    assert.equal(first.length, 10);
    assert.deepEqual(
      first.map((question) => question.country.iso),
      second.map((question) => question.country.iso),
    );
    assert.deepEqual(
      first.map((question) => question.options?.map((country) => country.iso)),
      second.map((question) => question.options?.map((country) => country.iso)),
    );
    assert.equal(new Set(first.map((question) => question.country.iso)).size, 10);
  });

  it('builds four unique multiple-choice answers with exactly one correct option', () => {
    const answer = poolFor(config({ difficulty: 'easy' }))[0];
    const options = buildOptions(answer, poolFor(config({ difficulty: 'easy' })), false, () => 0.5);
    assert.equal(options.length, 4);
    assert.equal(options.filter((country) => country.iso === answer.iso).length, 1);
    assert.equal(new Set(options.map((country) => country.iso)).size, 4);
  });

  it('does not repeat streamed questions until the eligible pool is exhausted', () => {
    const settings = config({ mode: 'endless' });
    const pool = poolFor(settings);
    const stream = new QuestionStream(settings, rulesFor(settings));
    const questions = Array.from({ length: pool.length }, () => stream.next());
    assert.ok(questions.every((question) => question !== null));
    assert.equal(new Set(questions.map((question) => question?.country.iso)).size, pool.length);
  });

  it('returns an empty result rather than crashing when a filter has no countries', () => {
    const invalid = config({ mode: 'continent', continent: 'XX' as Continent });
    assert.equal(poolFor(invalid).length, 0);
    assert.equal(new QuestionStream(invalid, rulesFor(invalid)).next(), null);
    assert.deepEqual(buildFixedQuestions({ ...invalid, fixedIsos: ['invalid'] }, rulesFor(invalid)), []);
  });

  it('keys daily challenges to the same UTC day regardless of local timezone', () => {
    const sameInstant = new Date('2025-03-08T23:30:00-08:00');
    assert.equal(utcDayKey(sameInstant), '2025-03-09');
    assert.equal(utcDayKey(sameInstant), utcDayKey(new Date('2025-03-09T07:30:00.000Z')));
  });
});

describe('round boundaries', () => {
  it('keeps the configured question, life, timer, and answer rules for each mode', () => {
    assert.equal(rulesFor(config({ mode: 'world' })).maxQuestions, 20);
    assert.equal(rulesFor(config({ mode: 'continent', continent: 'EU' })).maxQuestions, 20);
    assert.equal(rulesFor(config({ mode: 'endless' })).lives, 1);
    assert.equal(rulesFor(config({ mode: 'survival' })).lives, 3);
    assert.equal(rulesFor(config({ mode: 'choice' })).choices, true);
    assert.equal(rulesFor(config({ mode: 'choice' })).maxQuestions, 20);
    assert.deepEqual(
      { lives: rulesFor(config({ mode: 'hardcore' })).lives, exact: rulesFor(config({ mode: 'hardcore' })).exact },
      { lives: 2, exact: true },
    );
    assert.equal(rulesFor(config({ mode: 'daily' })).maxQuestions, 10);
    assert.equal(rulesFor(config({ mode: 'daily' })).choices, false);
    assert.equal(rulesFor(config({ mode: 'time', duration: 120 })).timeLimit, 120);
  });

  it('applies speed, difficulty, hint, choice, and combo scoring consistently', () => {
    assert.equal(scoreFor({ difficulty: 'easy', combo: 0, seconds: 15, hintsUsed: 0, choices: false }), 100);
    assert.equal(scoreFor({ difficulty: 'easy', combo: 0, seconds: 0, hintsUsed: 0, choices: false }), 150);
    assert.equal(scoreFor({ difficulty: 'medium', combo: 0, seconds: 15, hintsUsed: 0, choices: false }), 150);
    assert.equal(scoreFor({ difficulty: 'easy', combo: 0, seconds: 15, hintsUsed: 0, choices: true }), 60);
    assert.equal(scoreFor({ difficulty: 'easy', combo: 0, seconds: 15, hintsUsed: 10, choices: false }), 10);
    assert.equal(comboMultiplier(2), 1);
    assert.equal(comboMultiplier(3), 1.25);
    assert.equal(comboMultiplier(24), 3);
  });

  it('finishes after the final fixed question or when no lives remain', () => {
    const base = { total: 10, lives: 1, timeLimit: null, endAt: 0, now: 100 };
    assert.equal(shouldFinishRound({ ...base, nextIndex: 9 }), false);
    assert.equal(shouldFinishRound({ ...base, nextIndex: 10 }), true);
    assert.equal(shouldFinishRound({ ...base, nextIndex: 3, lives: 0 }), true);
  });

  it('treats the exact timer deadline as expired and blocks duplicate submissions', () => {
    assert.equal(isTimeExpired(60, 60_000, 59_999), false);
    assert.equal(isTimeExpired(60, 60_000, 60_000), true);
    assert.equal(shouldFinishRound({ nextIndex: 0, total: null, lives: 1, timeLimit: 60, endAt: 60_000, now: 60_000 }), true);
    assert.equal(canSubmitAnswer({ phase: 'ask', locked: false, finished: false }), true);
    assert.equal(canSubmitAnswer({ phase: 'ask', locked: true, finished: false }), false);
    assert.equal(canSubmitAnswer({ phase: 'feedback', locked: false, finished: false }), false);
    assert.equal(canAdvanceQuestion({ phase: 'feedback', finished: false }), true);
    assert.equal(canAdvanceQuestion({ phase: 'ask', finished: false }), false);
    assert.equal(canAdvanceQuestion({ phase: 'done', finished: true }), false);
  });
});
