import { loadState, resetTheme, saveState } from '../settings.js';
import { button, checkbox, el, radioGroup } from './controls.js';
import { createExportPanel } from './export-panel.js';
import { mountHeader } from './header.js';
import { createLoopReading } from './loop-reading.js';
import { createPreview } from './preview.js';
import { formatSize, selectionOf, withValidOutput } from './selection.js';
import { createSettingsPanel } from './settings-panel.js';

const MODULE_M = 0.5;
const LYRIC = ['Tua luz atravessa a noite', 'e a manhã aprende a cantar'];
const CONTEXT_LOST = 'A placa de vídeo foi reiniciada. A prévia volta sozinha em instantes; se não voltar, recarregue a página.';
const NO_WEBGL = 'Este navegador não conseguiu usar a placa de vídeo, por isso não há prévia. Atualize o Chrome ou o Edge e recarregue a página.';

/** Texto do aviso de leitura em cada situação. */
const READINGS = {
  checking: 'Conferindo a leitura',
  good: 'Boa leitura',
  poor: 'Escureça o centro',
  unknown: 'Leitura não conferida',
};
const CONTEXT_RESTORED = 'A prévia voltou.';
/** Pausa que faz leitores de tela notarem até um aviso igual ao anterior. */
const ANNOUNCE_DELAY_MS = 50;
/** Intervalo entre gravações enquanto um controle é arrastado. */
const SAVE_INTERVAL_MS = 400;

const formatMeters = (value) => `${value.toLocaleString('pt-BR')} m`;

/**
 * Monta o editor.
 *
 * @param {HTMLElement} root vazio
 * @param {object} options
 * @param {Storage | null} options.storage
 * @param {import('../themes/index.js').Theme[]} options.themes
 */
export function mountApp(root, { storage, themes }) {
  let state = withValidOutput(loadState(storage, themes));
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let playing = !reducedMotion.matches;
  let wantsMotion = true; // a última escolha no botão; sem nenhuma, anima
  let busy = false; // exportando
  let preview = null;
  let header = null;
  let loopReading = null;
  let lastVerdict = 'good';

  const announcer = el('p', { className: 'visually-hidden', 'aria-live': 'polite' });
  let announcement = 0;
  const announce = (message) => {
    clearTimeout(announcement);
    announcer.textContent = '';
    announcement = setTimeout(() => { announcer.textContent = message; }, ANNOUNCE_DELAY_MS);
  };

  let saveTimer = 0;
  let unsaved = false;

  function save() {
    unsaved = false;
    if (!saveState(storage, state) && saveNotice.hidden) {
      saveNotice.hidden = false;
      announce(saveNotice.textContent);
    }
  }

  /** Grava o que ainda espera; chamada também quando a página pode estar fechando. */
  function flushSave() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (unsaved) save();
  }

  /** A primeira mudança é gravada na hora; as seguidas, em intervalos. */
  function requestSave() {
    unsaved = true;
    if (saveTimer) return;
    save();
    saveTimer = setTimeout(function repeat() {
      saveTimer = 0;
      if (!unsaved) return;
      save();
      saveTimer = setTimeout(repeat, SAVE_INTERVAL_MS);
    }, SAVE_INTERVAL_MS);
  }

  function setState(next) {
    state = withValidOutput(next);
    requestSave();
    update();
  }
  const change = (patch) => setState({ ...state, ...patch });
  const changeTheme = (patch) => change({
    themes: { ...state.themes, [state.themeId]: { ...state.themes[state.themeId], ...patch } },
  });

  // Temas
  const themeList = radioGroup({
    name: 'theme',
    label: 'Temas',
    className: 'theme-options',
    options: themes.map(({ id, name }, i) => ({
      value: id,
      content: [
        el('span', { className: 'numeral', 'aria-hidden': 'true' }, String(i + 1).padStart(2, '0')),
        el('span', { className: 'theme-name' }, name),
      ],
    })),
    onChange: (themeId) => change({ themeId }),
  });
  const saveNotice = el('p', { className: 'help', hidden: true },
    'Este navegador bloqueou a gravação. Os ajustes não serão lembrados na próxima visita.');
  const themeRegion = el(
    'fieldset',
    { className: 'themes', 'aria-label': 'Temas' },
    themeList.root,
    el('div', { className: 'themes-foot' },
      button('Restaurar tema', () => setState(resetTheme(state, state.themeId, themes))), saveNotice),
  );

  // Prévia: letra, grade e medidas ficam sobre o canvas, nunca nele.
  const canvas = el('canvas', { role: 'img' });
  const lyric = el('p', { className: 'lyric', 'aria-hidden': 'true', hidden: true }, LYRIC[0], el('br'), LYRIC[1]);
  const modules = el('div', { className: 'modules', hidden: true });
  const stageMessage = el('p', { className: 'stage-message', hidden: true });
  const widthMark = el('span', { className: 'dimension is-width', 'aria-hidden': 'true' });
  const heightMark = el('span', { className: 'dimension is-height', 'aria-hidden': 'true' });
  const frame = el('div', { className: 'frame' }, canvas, modules, lyric, stageMessage, widthMark, heightMark);

  const playButton = button('', () => {
    playing = !playing;
    wantsMotion = playing;
    updatePlayback();
  }, 'button play');
  const lyricToggle = checkbox({ label: 'Letra de exemplo', onChange: (shown) => { lyric.hidden = !shown; } });
  const modulesToggle = checkbox({ label: 'Módulos de 0,5 m', onChange: () => updateModules() });
  const stageNotice = el('p', { className: 'reading-notice' });
  const previewRegion = el(
    'section',
    { className: 'preview', 'aria-label': 'Prévia' },
    el('div', { className: 'stage' }, frame),
    el('fieldset', { className: 'toolbar', 'aria-label': 'Opções da prévia' },
      playButton, lyricToggle.root, modulesToggle.root, stageNotice),
  );

  // Ajustes e exportação
  const settings = createSettingsPanel({ initial: state, change, changeTheme, announce });
  const exportPanel = createExportPanel({
    getSelection: () => selectionOf(state, themes),
    getPhase: () => preview.phase(),
    onBusy(exporting) {
      busy = exporting;
      for (const fieldset of root.querySelectorAll('fieldset')) fieldset.disabled = busy;
      if (busy) {
        preview?.pause();
        header?.pause();
        loopReading?.pause();
      } else {
        loopReading?.resume();
        updatePlayback();
      }
    },
    announce,
  });

  const headerCanvas = el('canvas', { hidden: true });
  const panelName = el('span', { className: 'readout-name' });
  const panelSize = el('span', { className: 'readout-size' });
  root.classList.add('app');
  root.replaceChildren(
    el('header', { className: 'masthead' },
      el('h1', {}, 'Fundos'),
      el('div', { className: 'masthead-art', 'aria-hidden': 'true' }, headerCanvas),
      el('p', { className: 'readout' }, panelName, ' ', panelSize)),
    el('main', { className: 'workspace' }, themeRegion, previewRegion,
      el('section', { className: 'inspector', 'aria-label': 'Ajustes' }, settings.root, exportPanel.root)),
    announcer,
  );

  /** Pedir menos movimento sempre pausa; deixar de pedir não desfaz uma pausa escolhida. */
  const followMotionPreference = () => {
    playing = wantsMotion && !reducedMotion.matches;
    updatePlayback();
  };
  const handleVisibility = () => { if (document.hidden) flushSave(); };
  reducedMotion.addEventListener('change', followMotionPreference);
  document.addEventListener('visibilitychange', handleVisibility);
  addEventListener('pagehide', flushSave);

  function updatePlayback() {
    playButton.textContent = playing ? 'Pausar' : 'Reproduzir';
    playButton.classList.toggle('is-playing', playing);
    for (const animation of [preview, header]) {
      if (playing && !busy) animation?.play();
      else animation?.pause();
    }
  }

  function updateModules() {
    const { panel } = selectionOf(state, themes);
    modulesToggle.input.disabled = !panel.widthM;
    modulesToggle.text.textContent = panel.widthM ? 'Módulos de 0,5 m' : 'Módulos (só em LED)';
    modules.hidden = !panel.widthM || !modulesToggle.input.checked;
    if (panel.widthM) {
      modules.style.backgroundSize = `${(100 * MODULE_M) / panel.widthM}% ${(100 * MODULE_M) / panel.heightM}%`;
    }
  }

  function update() {
    const selection = selectionOf(state, themes);
    const { theme, panel, size } = selection;
    themeList.set(state.themeId);
    settings.update(state, selection);
    exportPanel.update(selection);
    panelName.textContent = panel.name;
    panelSize.textContent = formatSize(size);
    widthMark.textContent = panel.widthM ? formatMeters(panel.widthM) : `${panel.width} px`;
    heightMark.textContent = panel.heightM ? formatMeters(panel.heightM) : `${panel.height} px`;
    frame.style.setProperty('--ratio', String(size.width / size.height));
    canvas.setAttribute('aria-label', `Prévia do tema ${theme.name}`);
    updateModules();
    preview?.refresh();
    loopReading?.check(selection);
  }

  function showReading(reading) {
    for (const notice of [stageNotice, settings.readingNotice]) {
      notice.textContent = READINGS[reading];
      notice.classList.toggle('is-warning', reading === 'poor');
      notice.classList.toggle('is-pending', reading === 'checking' || reading === 'unknown');
    }
    // Só o veredito que mudou interrompe quem usa leitor de tela.
    if ((reading === 'good' || reading === 'poor') && reading !== lastVerdict) {
      lastVerdict = reading;
      announce(`${READINGS[reading]}.`);
    }
  }

  function showStageMessage(message) {
    stageMessage.textContent = message;
    stageMessage.hidden = !message;
    if (message) announce(message);
  }

  update();
  try {
    preview = createPreview(canvas, {
      themes,
      getState: () => state,
      onAvailability(available) {
        showStageMessage(available ? '' : CONTEXT_LOST);
        if (available) announce(CONTEXT_RESTORED);
      },
    });
    // Só com a prévia funcionando: é o botão dela que também pausa o cabeçalho.
    headerCanvas.hidden = false;
    header = mountHeader(headerCanvas);
    loopReading = createLoopReading(showReading);
    loopReading.check(selectionOf(state, themes));
  } catch (error) {
    if (error.name !== 'WebGLUnavailableError') throw error;
    showStageMessage(NO_WEBGL);
    exportPanel.disable();
    playButton.disabled = true;
  }
  updatePlayback();

  return {
    getState: () => state,
    destroy() {
      flushSave();
      reducedMotion.removeEventListener('change', followMotionPreference);
      document.removeEventListener('visibilitychange', handleVisibility);
      removeEventListener('pagehide', flushSave);
      clearTimeout(announcement);
      exportPanel.destroy();
      preview?.destroy();
      preview = null;
      header?.destroy();
      header = null;
      loopReading?.destroy();
      loopReading = null;
      root.classList.remove('app');
      root.replaceChildren();
    },
  };
}
