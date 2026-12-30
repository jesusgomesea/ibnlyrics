const PERCENTILE = 0.99;
const CENTER_WIDTH = 0.6;
const CENTER_HEIGHT = 0.4;

/** Luminância relativa (WCAG) de cada valor sRGB de 8 bits. */
const LINEAR = Float32Array.from({ length: 256 }, (_, value) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/**
 * Contraste da letra branca com o fundo no centro da tela, desprezando o 1% de
 * pixels mais claros.
 *
 * @param {Uint8Array | Uint8ClampedArray} pixels RGBA; a ordem das linhas não importa
 * @param {number} width
 * @param {number} height
 * @returns {number} de 1 a 21
 */
export function centerContrast(pixels, width, height) {
  const left = Math.round((width * (1 - CENTER_WIDTH)) / 2);
  const top = Math.round((height * (1 - CENTER_HEIGHT)) / 2);
  const right = width - left;
  const bottom = height - top;

  const luminance = new Float32Array((right - left) * (bottom - top));
  let count = 0;
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const i = (y * width + x) * 4;
      luminance[count] = 0.2126 * LINEAR[pixels[i]] + 0.7152 * LINEAR[pixels[i + 1]] + 0.0722 * LINEAR[pixels[i + 2]];
      count += 1;
    }
  }
  luminance.sort();
  return 1.05 / (luminance[Math.ceil(count * PERCENTILE) - 1] + 0.05);
}
