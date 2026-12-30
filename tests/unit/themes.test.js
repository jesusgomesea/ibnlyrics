import { test } from 'node:test';
import assert from 'node:assert/strict';
import { THEMES } from '../../site/src/themes/index.js';

for (const { id, palettes, paletteNames } of THEMES) {
  test(`${id}: cada paleta tem um nome próprio`, () => {
    assert.equal(palettes.length, 4);
    assert.equal(paletteNames?.length, 4);
    assert.ok(paletteNames.every((name) => name.trim() !== ''));
    assert.equal(new Set(paletteNames).size, 4);
  });
}
