import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { initialUiVariant, parseUiVariant, UI_VARIANT_STORAGE_KEY, UI_VARIANTS, uiVariantsEnabled } from './uiVariant.ts';

function storageWith(value: string | null) {
  return { getItem: (key: string) => (key === UI_VARIANT_STORAGE_KEY ? value : null) };
}

describe('uiVariant', () => {
  it('parses only the three known variants', () => {
    assert.equal(parseUiVariant('1'), 1);
    assert.equal(parseUiVariant(' 2 '), 2);
    assert.equal(parseUiVariant(3), 3);
    for (const value of ['0', '4', 'atlas', '', null, undefined, {}, 2.5]) assert.equal(parseUiVariant(value), null);
    assert.deepEqual(UI_VARIANTS.map((variant) => variant.id), [1, 2, 3]);
  });

  it('enables the switcher only for development or preview builds', () => {
    assert.equal(uiVariantsEnabled({ dev: false, preview: false }), false);
    assert.equal(uiVariantsEnabled({ dev: true, preview: false }), true);
    assert.equal(uiVariantsEnabled({ dev: false, preview: true }), true);
  });

  it('locks production builds to variant 1 regardless of storage or URL', () => {
    let reads = 0;
    const storage = { getItem: () => { reads += 1; return '3'; } };
    assert.equal(initialUiVariant(false, storage, '?ui=2'), 1);
    assert.equal(reads, 0, 'a disabled build must not read a stored variant');
  });

  it('prefers the ?ui= parameter, then the stored choice, then variant 1', () => {
    assert.equal(initialUiVariant(true, storageWith('3'), '?ui=2'), 2);
    assert.equal(initialUiVariant(true, storageWith('3'), ''), 3);
    assert.equal(initialUiVariant(true, storageWith('3'), '?ui=9'), 3);
    assert.equal(initialUiVariant(true, storageWith('nope'), ''), 1);
    assert.equal(initialUiVariant(true, null, ''), 1);
    assert.equal(initialUiVariant(true, { getItem: () => { throw new Error('blocked'); } }, ''), 1);
  });
});
