import { centerContrast } from '../legibility.js';
import { createRenderer } from '../render/renderer.js';
import { releaseContext } from './preview.js';

const GOOD_CONTRAST = 4.5;
/** Instantes conferidos, espalhados pelo ciclo. */
const PHASES = 64;
/** Pixels de cada quadro: poucos, mas bastantes para achar um reflexo fino. */
const FRAME_AREA = 32_000;
/** Espera as mudanças seguidas, como as de um controle arrastado. */
const START_DELAY_MS = 150;
/** Com a página ocupada, cada passo espera no máximo isto. */
const IDLE_TIMEOUT_MS = 100;
/** Folga que o tempo ocioso precisa ter para caber mais um instante. */
const STEP_MS = 8;

const whenIdle = globalThis.requestIdleCallback
  ? (run) => requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS })
  : (run) => setTimeout(run, 16);
const cancelIdle = globalThis.cancelIdleCallback ?? clearTimeout;

/** @typedef {'checking' | 'good' | 'poor' | 'unknown'} Reading */

/**
 * Confere se a letra branca se lê durante o ciclo todo, e não só no instante da
 * prévia. Desenha quadros pequenos em um canvas próprio, tantos quantos couberem no
 * tempo ocioso da página. Para com a aba oculta.
 *
 * @param {(reading: Reading) => void} onReading `poor` sai no primeiro instante ruim;
 *   `good`, só depois de todos; `unknown` quando não há como desenhar
 */
export function createLoopReading(onReading) {
  /** @type {import('./selection.js').Selection} */
  let selection;
  let key = '';
  let next = 0; // próximo instante a desenhar
  let drawn = false; // há um quadro à espera da leitura
  let finished = true;
  let paused = false;
  let available = true;
  let renderer = null;
  let timer = 0;
  let idle = 0;
  const canvas = document.createElement('canvas');

  function stop() {
    clearTimeout(timer);
    cancelIdle(idle);
    timer = 0;
    idle = 0;
  }

  function schedule() {
    if (finished || paused || !available || document.hidden || timer || idle) return;
    idle = whenIdle(work);
  }

  function restart() {
    stop();
    next = 0;
    drawn = false;
    finished = false;
    onReading('checking');
    if (paused || document.hidden) return;
    timer = setTimeout(() => {
      timer = 0;
      schedule();
    }, START_DELAY_MS);
  }

  function finish(reading) {
    finished = true;
    onReading(reading);
  }

  function prepare() {
    try {
      renderer = createRenderer(canvas, {
        onLost() {
          available = false;
          stop(); // um veredito já dado continua valendo
        },
        onRestored() {
          available = true;
          if (!finished) restart();
        },
      });
    } catch (error) {
      if (error.name !== 'WebGLUnavailableError') throw error;
      available = false;
      finish('unknown');
    }
  }

  function draw() {
    const { theme, settings, size } = selection;
    const scale = Math.sqrt(FRAME_AREA / (size.width * size.height));
    renderer.resize(Math.round(size.width * scale), Math.round(size.height * scale));
    // A velocidade só repete os mesmos instantes.
    renderer.render(theme, { ...settings, speed: 1 }, next / PHASES);
    next += 1;
    drawn = true;
  }

  /** @param {IdleDeadline} [deadline] sem ele, um instante por vez */
  function work(deadline) {
    idle = 0;
    if (!renderer) prepare();
    do step();
    while (!finished && available && deadline?.timeRemaining() > STEP_MS);
    schedule();
  }

  /** Lê o quadro do passo anterior e desenha outro. */
  function step() {
    if (!available) return;
    if (drawn) {
      const pixels = renderer.readPixels();
      // O evento de perda chega depois; sem esta checagem o quadro vazio passaria por preto.
      if (canvas.getContext('webgl2').isContextLost()) {
        available = false;
        return;
      }
      if (centerContrast(pixels, canvas.width, canvas.height) < GOOD_CONTRAST) {
        finish('poor');
        return;
      }
    }
    if (next === PHASES) {
      finish('good');
      return;
    }
    draw();
  }

  const handleVisibility = () => (document.hidden ? stop() : schedule());
  document.addEventListener('visibilitychange', handleVisibility);

  return {
    /** Recomeça se mudou algo que aparece no desenho. */
    check(nextSelection) {
      const { theme, settings: { speed, palette, ...visible }, size } = nextSelection;
      const nextKey = JSON.stringify([theme.id, visible, size]);
      if (nextKey === key || (!available && !renderer)) return;
      key = nextKey;
      selection = nextSelection;
      restart();
    },
    pause() {
      paused = true;
      stop();
    },
    resume() {
      paused = false;
      schedule();
    },
    destroy() {
      stop();
      finished = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (renderer) {
        renderer.dispose();
        releaseContext(canvas);
      }
    },
  };
}
