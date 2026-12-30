/**
 * Ajustes do editor e a memória deles entre visitas.
 *
 * @typedef {object} ThemeSettings
 * @property {number} palette 0 a 3
 * @property {string[]} colors fundo, principal e destaque, em `#rrggbb`
 * @property {1|2|3} speed
 * @property {number} intensity 0 a 100
 * @property {number} texture 0 a 100
 * @property {number} darken 0 a 100
 * @property {number} seed inteiro sem sinal de 32 bits
 *
 * @typedef {object} AppState
 * @property {string} themeId
 * @property {string} panelId
 * @property {{widthM: string, heightM: string, pitchMm: string}} custom texto como foi digitado
 * @property {'fit'|'native'} outputMode
 * @property {Record<string, ThemeSettings>} themes
 *
 * @typedef {object} ThemeMeta
 * @property {string} id
 * @property {string} name
 * @property {string[][]} palettes quatro trios de cores
 * @property {string[]} paletteNames nome curto de cada paleta, na mesma ordem
 * @property {ThemeSettings} defaults
 */

import { PANELS, customPanel } from './panels.js';

const STORAGE_KEY = 'criador-fundos:v1';
const DEFAULT_CUSTOM = { widthM: '3', heightM: '2', pitchMm: '3.9' };
const OUTPUT_MODES = ['fit', 'native'];
const INTEGER_RANGES = { palette: [0, 3], speed: [1, 3], seed: [0, 0xffffffff] };
const PERCENT_FIELDS = ['intensity', 'texture', 'darken'];

const isColor = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const isInRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;

/**
 * @param {any} raw
 * @param {ThemeSettings} defaults
 * @returns {ThemeSettings} cópia válida, sem referências a `raw` nem a `defaults`
 */
function sanitizeTheme(raw, defaults) {
  const settings = {
    colors: defaults.colors.map((color, i) => (isColor(raw?.colors?.[i]) ? raw.colors[i] : color)),
  };
  for (const [field, [min, max]] of Object.entries(INTEGER_RANGES)) {
    const value = raw?.[field];
    settings[field] = Number.isInteger(value) && isInRange(value, min, max) ? value : defaults[field];
  }
  for (const field of PERCENT_FIELDS) {
    const value = raw?.[field];
    settings[field] = isInRange(value, 0, 100) ? value : defaults[field];
  }
  return /** @type {ThemeSettings} */ (settings);
}

/**
 * Aproveita o que for válido em `raw` e completa o resto com os padrões.
 *
 * @param {any} raw
 * @param {ThemeMeta[]} themes
 * @returns {AppState}
 */
export function sanitizeState(raw, themes) {
  const panelId = [...PANELS.map((panel) => panel.id), 'personalizado'].includes(raw?.panelId)
    ? raw.panelId
    : PANELS[0].id;

  let custom = Object.fromEntries(
    Object.entries(DEFAULT_CUSTOM).map(([field, fallback]) => {
      const value = raw?.custom?.[field];
      return [field, typeof value === 'string' ? value : fallback];
    }),
  );
  if (panelId === 'personalizado' && !customPanel(custom).ok) custom = { ...DEFAULT_CUSTOM };

  return {
    themeId: themes.some((theme) => theme.id === raw?.themeId) ? raw.themeId : themes[0].id,
    panelId,
    custom,
    outputMode: OUTPUT_MODES.includes(raw?.outputMode) ? raw.outputMode : OUTPUT_MODES[0],
    themes: Object.fromEntries(
      themes.map(({ id, defaults }) => [id, sanitizeTheme(raw?.themes?.[id], defaults)]),
    ),
  };
}

/**
 * @param {ThemeMeta[]} themes
 * @returns {AppState}
 */
export const defaultState = (themes) => sanitizeState(null, themes);

/**
 * Nunca lança: dados corrompidos ou armazenamento bloqueado abrem com os padrões.
 *
 * @param {Pick<Storage, 'getItem'> | null | undefined} storage
 * @param {ThemeMeta[]} themes
 * @returns {AppState}
 */
export function loadState(storage, themes) {
  let raw = null;
  try {
    raw = JSON.parse(storage.getItem(STORAGE_KEY));
  } catch {
    // Segue com os padrões.
  }
  return sanitizeState(raw, themes);
}

/**
 * @param {Pick<Storage, 'setItem'> | null | undefined} storage
 * @param {AppState} state
 * @returns {boolean} se o estado foi gravado
 */
export function saveState(storage, state) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/**
 * Volta um tema aos padrões sem alterar o estado recebido.
 *
 * @param {AppState} state
 * @param {string} themeId
 * @param {ThemeMeta[]} themes
 * @returns {AppState}
 */
export function resetTheme(state, themeId, themes) {
  const theme = themes.find(({ id }) => id === themeId);
  if (!theme) return state;
  return {
    ...state,
    themes: { ...state.themes, [themeId]: sanitizeTheme(null, theme.defaults) },
  };
}
