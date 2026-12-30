import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PANELS, customPanel, outputSize, canUseNative } from '../../site/src/panels.js';

const sizes = (mode) => Object.fromEntries(PANELS.map(p => [p.id, Object.values(outputSize(p, mode))]));
const custom = (widthM, heightM, pitchMm = '3.9') => customPanel({ widthM, heightM, pitchMm });

test('moldes têm os pixels do painel', () => {
  assert.deepEqual(Object.fromEntries(PANELS.map(p => [p.id, [p.width, p.height]])), {
    'telao-16x9': [1920, 1080], 'led-3x2': [768, 512], 'led-4x2': [1024, 512],
    'led-4x3': [1024, 768], 'led-5x3': [1280, 768], 'led-6x2': [1536, 512], 'led-1x3': [256, 768],
  });
});

test('saída ajustada cabe em 1920x1080', () => {
  assert.deepEqual(sizes('fit'), {
    'telao-16x9': [1920, 1080], 'led-3x2': [1620, 1080], 'led-4x2': [1920, 960],
    'led-4x3': [1440, 1080], 'led-5x3': [1800, 1080], 'led-6x2': [1920, 640], 'led-1x3': [360, 1080],
  });
});

test('saída ajustada tem lados pares', () => {
  assert.deepEqual(outputSize({ width: 999, height: 1000 }, 'fit'), { width: 1078, height: 1080 });
});

test('saída nativa usa os pixels do painel', () => {
  assert.deepEqual(outputSize({ width: 768, height: 512 }, 'native'), { width: 768, height: 512 });
});

test('personalizado aceita vírgula', () => {
  const c = custom('3,5', '2', '3.90625');
  assert.equal(c.ok, true);
  assert.equal(c.panel.id, 'personalizado');
  assert.deepEqual([c.panel.width, c.panel.height], [896, 512]);
  assert.deepEqual([c.panel.widthM, c.panel.heightM], [3.5, 2]);
});

test('personalizado arredonda pixels ímpares para o par inferior', () => {
  const c = custom('2', '1', '3,9'); // 512,8 x 256,4
  assert.deepEqual([c.panel.width, c.panel.height], [512, 256]);
  assert.equal(custom('1', '1', '7.75').panel.width, 128); // 129,03
});

test('personalizado rejeita campo vazio, texto ou fora da faixa', () => {
  for (const bad of ['', '  ', 'abc', '1e1', '0x2', '-2', '3,5,1', undefined]) {
    const c = custom(bad, '2');
    assert.equal(c.ok, false);
    assert.ok(c.errors.widthM, `widthM ${bad}`);
  }
  assert.ok(custom('0,4', '2').errors.widthM);
  assert.ok(custom('2', '20,1').errors.heightM);
  assert.ok(custom('2', '2', '1,1').errors.pitchMm);
  assert.ok(custom('2', '2', '10,1').errors.pitchMm);
});

test('personalizado aceita os limites da faixa', () => {
  assert.equal(custom('0,5', '0,5', '10').ok, true);
  assert.equal(custom('20', '20', '1,2').ok, true);
});

test('personalizado limita a proporção a 6:1 nos dois sentidos', () => {
  assert.ok(custom('20', '0.5').errors.ratio);
  assert.ok(custom('0.5', '20').errors.ratio);
  assert.equal(custom('6', '1').ok, true);
  assert.equal(custom('1', '6').ok, true);
});

test('saída nativa exige caber em 1920x1080 e lados de 128 ou mais', () => {
  assert.equal(canUseNative({ width: 100, height: 512 }), false);
  assert.equal(canUseNative({ width: 512, height: 100 }), false);
  assert.equal(canUseNative({ width: 2048, height: 512 }), false);
  assert.equal(canUseNative({ width: 512, height: 1082 }), false);
  assert.equal(canUseNative({ width: 128, height: 128 }), true);
  assert.equal(canUseNative({ width: 1920, height: 1080 }), true);
});
