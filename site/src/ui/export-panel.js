import { downloadBlob, exportPng } from '../export/image.js';
import { exportVideo, videoSupport } from '../export/video.js';
import { exportName } from '../filename.js';
import { createRenderer } from '../render/renderer.js';
import { button, el, setUnavailable, uniqueId } from './controls.js';
import { releaseContext } from './preview.js';

const IDLE_MESSAGE = 'O vídeo é um MP4 de 16 segundos que repete sem corte. A imagem é o instante da prévia.';

/** Erros do próprio navegador vêm em inglês e não ajudam quem lê. */
const messageOf = (error) => (
  error instanceof DOMException || error instanceof TypeError || error instanceof RangeError
    ? 'A exportação falhou. Tente de novo.'
    : error.message
);

/**
 * Botões de exportação, progresso e cancelamento. Uma exportação por vez, em um
 * canvas próprio, para a prévia não interferir.
 *
 * @param {object} options
 * @param {() => import('./selection.js').Selection} options.getSelection
 * @param {() => number} options.getPhase fase visível na prévia
 * @param {(busy: boolean) => void} options.onBusy
 * @param {(message: string) => void} options.announce
 */
export function createExportPanel({ getSelection, getPhase, onBusy, announce }) {
  /** @type {AbortController | null} */
  let running = null;
  let canDraw = true;
  let hasEncoder = true;
  let checkedSize = '';

  const noEncoder = el('p', { className: 'export-reason', id: uniqueId('no-encoder'), hidden: true },
    'Este navegador não gera vídeo neste tamanho. Para exportar vídeo, use o Chrome ou o Edge atualizado.');
  const videoButton = button('Exportar vídeo', () => run('mp4'), 'button is-primary');
  const imageButton = button('Exportar imagem', () => run('png'));
  const message = el('p', { className: 'export-message' }, IDLE_MESSAGE);
  const percent = el('span', { className: 'percent', 'aria-hidden': 'true' });
  const bar = el('progress', { max: 1, value: 0, 'aria-label': 'Progresso da exportação' });
  const cancelButton = button('Cancelar', () => running?.abort());
  const progress = el('div', { className: 'export-progress', hidden: true }, percent, bar, cancelButton);

  function updateButtons() {
    setUnavailable(videoButton, Boolean(running) || !canDraw || !hasEncoder);
    setUnavailable(imageButton, Boolean(running) || !canDraw);
    noEncoder.hidden = hasEncoder;
    if (hasEncoder) videoButton.removeAttribute('aria-describedby');
    else videoButton.setAttribute('aria-describedby', noEncoder.id);
  }

  function showProgress(fraction) {
    bar.value = fraction;
    percent.textContent = `${Math.floor(fraction * 100)}%`;
  }

  /** Desenha e codifica, sem tocar na tela. */
  async function createFile(kind, signal, onProgress) {
    const { theme, settings, size } = getSelection();
    const canvas = document.createElement('canvas');
    const renderer = createRenderer(canvas);
    try {
      renderer.resize(size.width, size.height);
      const renderFrame = (phase) => renderer.render(theme, settings, phase);
      if (kind === 'mp4') return await exportVideo({ canvas, renderFrame, ...size, signal, onProgress });
      renderFrame(getPhase());
      return await exportPng(canvas);
    } finally {
      renderer.dispose();
      releaseContext(canvas);
    }
  }

  async function run(kind) {
    const isVideo = kind === 'mp4';
    if (running || !canDraw || (isVideo && !hasEncoder)) return;
    const controller = new AbortController();
    running = controller;
    updateButtons();
    onBusy(true);

    const { theme, panel } = getSelection();
    const label = isVideo ? 'Vídeo' : 'Imagem';
    let quarter = 0;
    message.hidden = isVideo;
    message.textContent = `${label} em preparo.`;
    progress.hidden = !isVideo;
    showProgress(0);
    announce(`Exportação iniciada: ${label.toLowerCase()}.`);

    let result;
    try {
      const blob = await createFile(kind, controller.signal, (fraction) => {
        showProgress(fraction);
        const reached = Math.floor(fraction * 4);
        if (reached > quarter && reached < 4) announce(`${reached * 25}% do vídeo pronto.`);
        quarter = reached;
      });
      controller.signal.throwIfAborted();
      const name = exportName(theme.id, panel.id, new Date(), kind);
      downloadBlob(blob, name);
      result = `${isVideo ? 'Vídeo pronto' : 'Imagem pronta'}: ${name}`;
    } catch (error) {
      if (controller.signal.aborted) {
        result = 'Exportação cancelada. Nenhum arquivo foi salvo.';
      } else {
        console.error(error);
        result = messageOf(error);
      }
    }

    running = null;
    updateButtons();
    onBusy(false);
    // Antes de esconder o botão que pode estar com o foco.
    if (progress.contains(document.activeElement)) videoButton.focus();
    progress.hidden = true;
    message.hidden = false;
    message.textContent = result;
    announce(result);
  }

  updateButtons();
  return {
    root: el(
      'section',
      { className: 'export', 'aria-label': 'Exportar' },
      el('div', { className: 'export-actions' }, videoButton, imageButton),
      noEncoder,
      el('div', { className: 'export-status' }, message, progress),
    ),

    /** Verifica se o navegador gera vídeo no tamanho escolhido. */
    async update({ size }) {
      const key = `${size.width}x${size.height}`;
      if (key === checkedSize) return;
      checkedSize = key;
      const support = await videoSupport(size.width, size.height).catch(() => null);
      if (key !== checkedSize) return; // já há outro tamanho
      hasEncoder = support !== null;
      updateButtons();
    },

    /** Sem WebGL não há o que exportar. */
    disable() {
      canDraw = false;
      updateButtons();
    },

    destroy: () => running?.abort(),
  };
}
