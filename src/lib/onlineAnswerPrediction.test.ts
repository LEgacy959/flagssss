import assert from 'node:assert/strict';
import { it } from 'node:test';
import { COUNTRIES } from '../data/countries.ts';
import { acceptedNames, isCorrect } from './match.ts';
import { predictOnlineAnswer } from './onlineAnswerPrediction.ts';

it('predicts only outcomes that are certain', () => {
  assert.equal(predictOnlineAnswer(null, 'EU', false), 'skipped');
  // A country of another continent can never be the answer.
  assert.equal(predictOnlineAnswer('Brasilien', 'EU', false), 'wrong');
  assert.equal(predictOnlineAnswer('xyz', 'EU', false), 'wrong');
  assert.equal(predictOnlineAnswer('   ', 'EU', false), 'wrong');
  // Any country of the flag's continent may be right: only the server knows.
  assert.equal(predictOnlineAnswer('Frankreich', 'EU', false), 'unknown');
  assert.equal(predictOnlineAnswer('france', 'EU', true), 'unknown');
  // One typo is accepted outside exact mode, so the outcome is open there and certain in exact mode.
  assert.equal(predictOnlineAnswer('Deutchland', 'EU', false), 'unknown');
  assert.equal(predictOnlineAnswer('Deutchland', 'EU', true), 'wrong');
});

it('never predicts "wrong" for an answer the server accepts', () => {
  let checked = 0;
  for (const country of COUNTRIES) {
    for (const name of [country.de, country.en, ...country.aliases]) {
      for (const exact of [false, true]) {
        assert.notEqual(predictOnlineAnswer(name, country.continent, exact), 'wrong', `${country.iso}: ${name}`);
        checked += 1;
      }
    }
    // Accepted typos: every single-character deletion the server would still count as correct.
    for (const name of acceptedNames(country)) {
      for (let position = 0; position < name.length; position += 1) {
        const typo = name.slice(0, position) + name.slice(position + 1);
        if (!isCorrect(typo, country, false)) continue;
        assert.notEqual(predictOnlineAnswer(typo, country.continent, false), 'wrong', `${country.iso}: ${typo}`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 1000);
});
