import { PANELS, canUseNative, customPanel, outputSize } from '../panels.js';

/**
 * O que está escolhido no momento.
 *
 * @typedef {object} Selection
 * @property {import('../themes/index.js').Theme} theme
 * @property {import('../settings.js').ThemeSettings} settings
 * @property {import('../panels.js').Panel} panel
 * @property {{width: number, height: number}} size tamanho de saída
 */

const panelOf = (state) => (
  PANELS.find(({ id }) => id === state.panelId) ?? customPanel(state.custom).panel
);

/**
 * @param {import('../settings.js').AppState} state válido
 * @param {import('../themes/index.js').Theme[]} themes
 * @returns {Selection}
 */
export function selectionOf(state, themes) {
  const panel = panelOf(state);
  return {
    theme: themes.find(({ id }) => id === state.themeId),
    settings: state.themes[state.themeId],
    panel,
    size: outputSize(panel, state.outputMode),
  };
}

/** Volta à saída ajustada quando o painel não pode ser exportado em 1:1. */
export function withValidOutput(state) {
  if (state.outputMode === 'fit' || canUseNative(panelOf(state))) return state;
  return { ...state, outputMode: 'fit' };
}

export const formatSize = ({ width, height }) => `${width} x ${height}`;
