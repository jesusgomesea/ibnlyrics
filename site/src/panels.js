/**
 * Moldes de painel e tamanhos de saída.
 * `width` e `height` são os pixels físicos do painel.
 *
 * @typedef {object} Panel
 * @property {string} id
 * @property {string} name
 * @property {number} width
 * @property {number} height
 * @property {number} [widthM]
 * @property {number} [heightM]
 */

const MAX_OUTPUT = { width: 1920, height: 1080 };
const MIN_NATIVE_SIDE = 128;
const MAX_ASPECT_RATIO = 6;
const LIMITS = {
  widthM: { label: 'A largura', min: 0.5, max: 20, unit: 'm' },
  heightM: { label: 'A altura', min: 0.5, max: 20, unit: 'm' },
  pitchMm: { label: 'O pitch', min: 1.2, max: 10, unit: 'mm' },
};

/** @type {Panel[]} */
export const PANELS = [
  { id: 'telao-16x9', name: 'Telão 16:9', width: 1920, height: 1080 },
  { id: 'led-3x2', name: 'LED 3 x 2 m', width: 768, height: 512, widthM: 3, heightM: 2 },
  { id: 'led-4x2', name: 'LED 4 x 2 m', width: 1024, height: 512, widthM: 4, heightM: 2 },
  { id: 'led-4x3', name: 'LED 4 x 3 m', width: 1024, height: 768, widthM: 4, heightM: 3 },
  { id: 'led-5x3', name: 'LED 5 x 3 m', width: 1280, height: 768, widthM: 5, heightM: 3 },
  { id: 'led-6x2', name: 'LED 6 x 2 m', width: 1536, height: 512, widthM: 6, heightM: 2 },
  { id: 'led-1x3', name: 'LED lateral 1 x 3 m', width: 256, height: 768, widthM: 1, heightM: 3 },
];

/** Maior número par que não passa de `value` (tolera erro de ponto flutuante). */
const floorEven = (value) => 2 * Math.floor(value / 2 + 1e-9);

/** Lê um número decimal escrito com vírgula ou ponto; `NaN` se não for um. */
function parseDecimal(text) {
  const trimmed = String(text ?? '').trim();
  return /^\d+([.,]\d+)?$/.test(trimmed) ? Number(trimmed.replace(',', '.')) : NaN;
}

const formatDecimal = (value) => value.toLocaleString('pt-BR');

/**
 * Monta o painel personalizado a partir do texto digitado.
 *
 * @param {Record<string, string>} input `widthM`, `heightM` e `pitchMm`
 * @returns {{ok: true, panel: Panel} | {ok: false, errors: Record<string, string>}}
 */
export function customPanel(input) {
  const values = {};
  const errors = {};
  for (const [field, { label, min, max, unit }] of Object.entries(LIMITS)) {
    const value = parseDecimal(input[field]);
    if (value >= min && value <= max) values[field] = value;
    else errors[field] = `${label} deve ser um número de ${formatDecimal(min)} a ${formatDecimal(max)} ${unit}.`;
  }

  const { widthM, heightM, pitchMm } = values;
  if (Math.max(widthM / heightM, heightM / widthM) > MAX_ASPECT_RATIO) {
    errors.ratio = `A proporção entre largura e altura deve ser de no máximo ${MAX_ASPECT_RATIO}:1.`;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    panel: {
      id: 'personalizado',
      name: 'Personalizado',
      width: floorEven((widthM * 1000) / pitchMm),
      height: floorEven((heightM * 1000) / pitchMm),
      widthM,
      heightM,
    },
  };
}

/**
 * Tamanho do arquivo exportado, sempre com lados pares.
 *
 * @param {Pick<Panel, 'width' | 'height'>} panel
 * @param {'fit' | 'native'} mode `fit`: maior tamanho que cabe em 1920x1080; `native`: pixels do painel
 * @returns {{width: number, height: number}}
 */
export function outputSize({ width, height }, mode) {
  if (mode === 'native') return { width: floorEven(width), height: floorEven(height) };
  // Multiplica antes de dividir para que resultados exatos continuem exatos.
  if (width * MAX_OUTPUT.height >= height * MAX_OUTPUT.width) {
    return { width: MAX_OUTPUT.width, height: floorEven((height * MAX_OUTPUT.width) / width) };
  }
  return { width: floorEven((width * MAX_OUTPUT.height) / height), height: MAX_OUTPUT.height };
}

/**
 * @param {Pick<Panel, 'width' | 'height'>} panel
 * @returns {boolean} se o painel pode ser exportado em 1:1
 */
export function canUseNative({ width, height }) {
  return (
    width >= MIN_NATIVE_SIDE && height >= MIN_NATIVE_SIDE &&
    width <= MAX_OUTPUT.width && height <= MAX_OUTPUT.height
  );
}
