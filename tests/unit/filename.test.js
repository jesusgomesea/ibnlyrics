import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportName } from '../../site/src/filename.js';

test('nome do arquivo tem tema, molde, data e hora locais', () => {
  assert.equal(
    exportName('coroa', 'led-3x2', new Date(2026, 11, 30, 9, 5, 7), 'mp4'),
    'coroa-led-3x2-2026-12-30-090507.mp4',
  );
});
