import { centerContrast } from '../legibility.js';
import { createRenderer } from '../render/renderer.js';
import { THEMES } from '../themes/index.js';
import { selectionOf } from './selection.js';

const CYCLE_MS = 16_000;
const MAX_SIDE = 960;
/** 30 desenhos por segundo, como no vídeo; a folga absorve a variação do monitor. */
const FRAME_MS = 1000 / 30 - 4;
const LEGIBILITY_MS = 500;

/** Libera já o contexto WebGL, que os navegadores limitam em número. */
export function releaseContext(canvas) {
  canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
}

/**
 * Prévia animada. O tamanho do desenho acompanha o tamanho do canvas na tela.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {object} options
 * @param {() => import('../settings.js').AppState} options.getState
 * @param {(contrast: number) => void} options.onLegibility menor contraste visto desde o último ajuste
 * @param {(available: boolean) => void} [options.onAvailability] perda e volta da placa de vídeo
 * @param {import('../themes/index.js').Theme[]} [options.themes]
 * @throws {import('../render/renderer.js').WebGLUnavailableError}
 */
export function createPreview(canvas, { getState, onLegibility, onAvailability, themes = THEMES }) {
  let phase = 0; // sempre a do último desenho, que é a que está visível
  let playing = false;
  let available = true;
  let outdated = true;
  let unmeasured = true;
  let worstContrast = Infinity;
  let clock = null; // instante do último desenho em movimento
  let lastMeasure = -Infinity;
  let request = 0;

  const renderer = createRenderer(canvas, {
    onLost() {
      available = false;
      stop();
      onAvailability?.(false);
    },
    onRestored() {
      available = true;
      onAvailability?.(true);
      refresh();
    },
  });

  function stop() {
    cancelAnimationFrame(request);
    request = 0;
    clock = null;
  }

  function schedule() {
    const needed = playing || outdated || unmeasured;
    if (needed && available && !document.hidden && !request) request = requestAnimationFrame(tick);
  }

  function draw() {
    const { theme, settings, size } = selectionOf(getState(), themes);
    const outputSide = Math.max(size.width, size.height);
    const shownSide = Math.max(canvas.clientWidth, canvas.clientHeight) * devicePixelRatio;
    const scale = Math.min(shownSide || MAX_SIDE, MAX_SIDE, outputSide) / outputSide;
    renderer.resize(Math.round(size.width * scale), Math.round(size.height * scale));
    renderer.render(theme, settings, phase);
    outdated = false;
    unmeasured = true;
  }

  function measure(now) {
    worstContrast = Math.min(worstContrast, centerContrast(renderer.readPixels(), canvas.width, canvas.height));
    lastMeasure = now;
    unmeasured = false;
    onLegibility(worstContrast);
  }

  function tick(now) {
    request = 0;
    if (playing) {
      clock ??= now;
      if (now - clock >= FRAME_MS) {
        phase = (phase + (now - clock) / CYCLE_MS) % 1;
        clock = now;
        outdated = true;
      }
    }
    if (outdated) draw();
    if (unmeasured && now - lastMeasure >= LEGIBILITY_MS) measure(now);
    schedule();
  }

  /** Redesenha após uma mudança nos ajustes ou no tamanho. */
  function refresh() {
    outdated = true;
    worstContrast = Infinity;
    schedule();
  }

  const handleVisibility = () => (document.hidden ? stop() : schedule());
  document.addEventListener('visibilitychange', handleVisibility);
  const resizeObserver = new ResizeObserver(refresh);
  resizeObserver.observe(canvas);
  schedule();

  return {
    play() {
      playing = true;
      schedule();
    },
    pause() {
      playing = false;
      clock = null;
    },
    phase: () => phase,
    refresh,
    destroy() {
      playing = false;
      available = false;
      stop();
      document.removeEventListener('visibilitychange', handleVisibility);
      resizeObserver.disconnect();
      renderer.dispose();
      releaseContext(canvas);
    },
  };
}
