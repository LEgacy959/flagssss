import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CONTINENTS, COUNTRIES, Country, validateCountryData } from './countries';
import { poolFor } from '../lib/game';

describe('country data', () => {
  it('contains valid unique flag records and similar-flag references', () => {
    assert.deepEqual(validateCountryData(), []);
    assert.equal(COUNTRIES.filter((country) => !country.territory).length, 197);
    assert.equal(COUNTRIES.filter((country) => country.territory).length, 31);
  });

  it('reports duplicate identifiers and malformed flag URLs', () => {
    const invalid = [
      COUNTRIES[0],
      { ...COUNTRIES[0], flag: 'https://example.com/flag.png' },
    ] as Country[];
    const issues = validateCountryData(invalid);
    assert.ok(issues.some((issue) => issue.includes('duplicate ISO code')));
    assert.ok(issues.some((issue) => issue.includes('invalid standard flag URL')));
  });

  it('provides a non-empty sovereign question pool for every continent', () => {
    for (const continent of CONTINENTS) {
      const pool = poolFor({
        mode: 'continent',
        continent: continent.id,
        difficulty: 'medium',
        includeTerritories: false,
      });
      assert.ok(pool.length > 0, `${continent.id} must have available questions`);
      assert.ok(pool.every((country) => !country.territory && country.continent === continent.id));
    }
  });
});
