import { test } from 'node:test';
import assert from 'node:assert/strict';
import { centerContrast } from '../../site/src/legibility.js';

/** Imagem RGBA em que `color(x, y)` devolve [r, g, b]. */
function image(width, height, color) {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) pixels.set([...color(x, y), 255], (y * width + x) * 4);
  }
  return pixels;
}
const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} != ${expected}`);

test('contraste com branco segue a fórmula da WCAG', () => {
  near(centerContrast(image(10, 10, () => BLACK), 10, 10), 21);
  near(centerContrast(image(10, 10, () => WHITE), 10, 10), 1);
  near(centerContrast(image(10, 10, () => [118, 118, 118]), 10, 10), 4.54);
  near(centerContrast(image(10, 10, () => [255, 0, 0]), 10, 10), 4);
});

test('só conta a área central de 60% x 40%', () => {
  const inside = (x, y) => x >= 20 && x < 80 && y >= 30 && y < 70;
  near(centerContrast(image(100, 100, (x, y) => (inside(x, y) ? BLACK : WHITE)), 100, 100), 21);
  near(centerContrast(image(100, 100, (x, y) => (inside(x, y) ? WHITE : BLACK)), 100, 100), 1);
});

test('usa o percentil 99', () => {
  // 2400 pixels centrais: 24 claros são 1%, 25 passam disso.
  const bright = (count) => image(100, 100, (x, y) => (y === 40 && x >= 20 && x < 20 + count ? WHITE : BLACK));
  near(centerContrast(bright(24), 100, 100), 21);
  near(centerContrast(bright(25), 100, 100), 1);
});
