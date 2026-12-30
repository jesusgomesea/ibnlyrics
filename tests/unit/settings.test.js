import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, sanitizeState, loadState, saveState, resetTheme } from '../../site/src/settings.js';

const theme = (id, defaults) => ({
  id,
  name: id,
  palettes: Array.from({ length: 4 }, () => [...defaults.colors]),
  defaults,
});

const THEMES = [
  theme('aurora', {
    palette: 0, colors: ['#000000', '#112233', '#445566'],
    speed: 2, intensity: 60, texture: 20, darken: 30, seed: 7,
  }),
  theme('grade', {
    palette: 1, colors: ['#0b0b0e', '#aabbcc', '#ddeeff'],
    speed: 1, intensity: 40, texture: 10, darken: 50, seed: 99,
  }),
];

function memoryStorage(initial) {
  const items = new Map(initial === undefined ? [] : [['criador-fundos:v1', initial]]);
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, String(value)),
  };
}

const changedState = () => ({
  themeId: 'grade',
  panelId: 'personalizado',
  custom: { widthM: '3,5', heightM: '2', pitchMm: '2.6' },
  outputMode: 'native',
  themes: {
    aurora: {
      palette: 3, colors: ['#010203', '#A0B0C0', '#ffffff'],
      speed: 3, intensity: 0, texture: 100, darken: 55, seed: 4294967295,
    },
    grade: { ...THEMES[1].defaults, colors: [...THEMES[1].defaults.colors], seed: 0 },
  },
});

test('estado padrão', () => {
  assert.deepEqual(defaultState(THEMES), {
    themeId: 'aurora',
    panelId: 'telao-16x9',
    custom: { widthM: '3', heightM: '2', pitchMm: '3.9' },
    outputMode: 'fit',
    themes: { aurora: THEMES[0].defaults, grade: THEMES[1].defaults },
  });
});

test('padrão não compartilha referências com os temas', () => {
  for (const state of [defaultState(THEMES), sanitizeState(null, THEMES)]) {
    assert.notEqual(state.themes.aurora, THEMES[0].defaults);
    assert.notEqual(state.themes.aurora.colors, THEMES[0].defaults.colors);
  }
});

test('salva e recupera', () => {
  const storage = memoryStorage();
  assert.equal(saveState(storage, changedState()), true);
  assert.deepEqual(loadState(storage, THEMES), changedState());
});

test('nada salvo abre com o padrão', () => {
  assert.deepEqual(loadState(memoryStorage(), THEMES), defaultState(THEMES));
});

test('JSON corrompido', () => {
  assert.deepEqual(loadState(memoryStorage('{oops'), THEMES), defaultState(THEMES));
});

test('JSON válido que não é um estado', () => {
  for (const text of ['null', '42', '"texto"', '[]', '{"themes":null,"custom":5}']) {
    assert.deepEqual(loadState(memoryStorage(text), THEMES), defaultState(THEMES), text);
  }
});

test('storage que lança erro', () => {
  const fail = () => { throw new Error('bloqueado'); };
  const storage = { getItem: fail, setItem: fail };
  assert.deepEqual(loadState(storage, THEMES), defaultState(THEMES));
  assert.equal(saveState(storage, defaultState(THEMES)), false);
});

test('storage ausente', () => {
  for (const storage of [null, undefined]) {
    assert.deepEqual(loadState(storage, THEMES), defaultState(THEMES));
    assert.equal(saveState(storage, defaultState(THEMES)), false);
  }
});

test('valores inválidos', () => {
  const raw = changedState();
  raw.themeId = 'sumiu';
  raw.panelId = 'led-9x9';
  raw.outputMode = 'stretch';
  Object.assign(raw.themes.aurora, { speed: 9, intensity: 400, colors: ['red'] });

  const expected = changedState();
  expected.themeId = 'aurora';
  expected.panelId = 'telao-16x9';
  expected.outputMode = 'fit';
  Object.assign(expected.themes.aurora, { speed: 2, intensity: 60, colors: THEMES[0].defaults.colors });

  assert.deepEqual(sanitizeState(raw, THEMES), expected);
});

test('cada cor é validada separadamente', () => {
  const raw = changedState();
  raw.themes.aurora.colors = ['#ABCDEF', '#12', 123456];
  assert.deepEqual(sanitizeState(raw, THEMES).themes.aurora.colors, ['#ABCDEF', '#112233', '#445566']);
});

test('números fora da faixa, não finitos ou fracionários voltam ao padrão', () => {
  const invalid = {
    palette: [-1, 4, 1.5, '2', NaN],
    speed: [0, 4, 1.5, '3'],
    intensity: [-1, 101, NaN, Infinity, '50', null],
    texture: [-1, 101, NaN],
    darken: [-1, 101, -Infinity],
    seed: [-1, 4294967296, 1.5, NaN, '7'],
  };
  for (const [field, values] of Object.entries(invalid)) {
    for (const value of values) {
      const raw = changedState();
      raw.themes.aurora[field] = value;
      assert.equal(sanitizeState(raw, THEMES).themes.aurora[field], THEMES[0].defaults[field], `${field}: ${value}`);
    }
  }
});

test('temas desconhecidos saem e os que faltam recebem o padrão', () => {
  const raw = changedState();
  raw.themes = { aurora: raw.themes.aurora, sumiu: raw.themes.grade };
  const state = sanitizeState(raw, THEMES);
  assert.deepEqual(Object.keys(state.themes), ['aurora', 'grade']);
  assert.deepEqual(state.themes.grade, THEMES[1].defaults);
});

test('personalizado inválido volta às medidas padrão', () => {
  const raw = changedState();
  raw.custom = { widthM: '50', heightM: '2,5', pitchMm: '3.9' };
  const state = sanitizeState(raw, THEMES);
  assert.equal(state.panelId, 'personalizado');
  assert.deepEqual(state.custom, { widthM: '3', heightM: '2', pitchMm: '3.9' });
});

test('com outro molde, as medidas digitadas são mantidas', () => {
  const raw = changedState();
  raw.panelId = 'led-4x2';
  raw.custom = { widthM: '50', heightM: '', pitchMm: 3.9 };
  assert.deepEqual(sanitizeState(raw, THEMES).custom, { widthM: '50', heightM: '', pitchMm: '3.9' });
});

test('restaurar', () => {
  const state = changedState();
  const restored = resetTheme(state, 'aurora', THEMES);

  const expected = changedState();
  expected.themes.aurora = THEMES[0].defaults;
  assert.deepEqual(restored, expected);
  assert.deepEqual(state, changedState());
  assert.notEqual(restored.themes.aurora.colors, THEMES[0].defaults.colors);
});

test('restaurar tema desconhecido não muda nada', () => {
  assert.deepEqual(resetTheme(changedState(), 'sumiu', THEMES), changedState());
});
