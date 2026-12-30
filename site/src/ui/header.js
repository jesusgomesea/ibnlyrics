import { createRenderer } from '../render/renderer.js';
import { fluido } from '../themes/fluido.js';
import { releaseContext } from './preview.js';

/** Mais lento que a prévia, para não disputar a atenção com ela. */
const CYCLE_MS = 32_000;
/** No máximo 30 desenhos por segundo; a folga absorve a variação do monitor. */
const FRAME_MS = 1000 / 30 - 4;
const RESOLUTION = 0.5;

/**
 * Anima o cabeçalho com o tema Fluido. É só decoração: sem WebGL, ou com o contexto
 * perdido, o canvas some e resta o preto da página.
 *
 * Fica parado com a aba oculta e enquanto o sistema pedir menos movimento, mesmo
 * depois de `play`.
 *
 * @param {HTMLCanvasElement} canvas
 * @returns {{play: () => void, pause: () => void, destroy: () => void}}
 */
export function mountHeader(canvas) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let phase = 0;
  let playing = true;
  let outdated = true;
  let shown = false; // o CSS pode esconder o canvas
  let clock = null; // instante do último desenho em movimento
  let request = 0;

  let renderer;
  try {
    renderer = createRenderer(canvas, {
      onLost() {
        canvas.hidden = true;
        stop();
      },
      onRestored() {
        canvas.hidden = false;
        refresh();
      },
    });
  } catch (error) {
    if (error.name !== 'WebGLUnavailableError') throw error;
    canvas.hidden = true;
    return { play() {}, pause() {}, destroy() {} };
  }

  function stop() {
    cancelAnimationFrame(request);
    request = 0;
    clock = null;
  }

  const isMoving = () => playing && !reducedMotion.matches;

  function schedule() {
    const needed = isMoving() || outdated;
    if (needed && shown && !document.hidden && !request) request = requestAnimationFrame(tick);
  }

  function draw() {
    const scale = devicePixelRatio * RESOLUTION;
    renderer.resize(
      Math.max(1, Math.round(canvas.clientWidth * scale)),
      Math.max(1, Math.round(canvas.clientHeight * scale)),
    );
    renderer.render(fluido, fluido.defaults, phase);
    outdated = false;
  }

  function tick(now) {
    request = 0;
    if (isMoving()) {
      clock ??= now;
      if (now - clock >= FRAME_MS) {
        phase = (phase + (now - clock) / CYCLE_MS) % 1;
        clock = now;
        outdated = true;
      }
    } else {
      clock = null;
    }
    if (outdated) draw();
    schedule();
  }

  function refresh() {
    outdated = true;
    schedule();
  }

  const handleVisibility = () => (document.hidden ? stop() : schedule());
  document.addEventListener('visibilitychange', handleVisibility);
  reducedMotion.addEventListener('change', schedule);
  const resizeObserver = new ResizeObserver(() => {
    shown = canvas.clientWidth > 0;
    if (shown) refresh();
    else stop();
  });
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
    destroy() {
      stop();
      canvas.hidden = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      reducedMotion.removeEventListener('change', schedule);
      resizeObserver.disconnect();
      renderer.dispose();
      releaseContext(canvas);
    },
  };
}
