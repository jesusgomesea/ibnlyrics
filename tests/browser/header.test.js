import { THEMES } from '/src/themes/index.js';
import { mountApp } from '/src/ui/app.js';
import { mountHeader } from '/src/ui/header.js';
import { loadStyles, until } from '/tests/support/page.js';

/** Tempo em que uma animação a 30 qps teria desenhado várias vezes. */
const SETTLE_MS = 400;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Conta os desenhos de cada canvas durante `run`. */
async function countingDraws(run) {
  const { drawArrays } = WebGL2RenderingContext.prototype;
  const draws = new Map();
  WebGL2RenderingContext.prototype.drawArrays = function count(...args) {
    draws.set(this.canvas, (draws.get(this.canvas) ?? 0) + 1);
    return drawArrays.apply(this, args);
  };
  try {
    return await run((canvas) => draws.get(canvas) ?? 0);
  } finally {
    WebGL2RenderingContext.prototype.drawArrays = drawArrays;
  }
}

/** Troca a preferência do sistema; `set` avisa a mudança como o navegador. */
async function withReducedMotion(matches, run) {
  const original = globalThis.matchMedia;
  const query = Object.assign(new EventTarget(), { matches });
  globalThis.matchMedia = () => query;
  try {
    return await run((next) => {
      query.matches = next;
      query.dispatchEvent(new Event('change'));
    });
  } finally {
    globalThis.matchMedia = original;
  }
}

async function withHeader(use) {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display: block; width: 600px; height: 150px';
  document.body.prepend(canvas);
  const header = mountHeader(canvas);
  try {
    return await use({ canvas, header });
  } finally {
    header.destroy();
    canvas.remove();
  }
}

async function withApp(use) {
  const root = document.createElement('div');
  document.body.prepend(root);
  const app = mountApp(root, { storage: null, themes: THEMES });
  const button = (text) => [...root.querySelectorAll('button')].find((item) => item.textContent.trim() === text);
  try {
    return await use({ root, app, button, canvas: root.querySelector('.masthead canvas') });
  } finally {
    app.destroy();
    root.remove();
  }
}

export default async function register({ test, assert }) {
  await loadStyles();

  const isMoving = async (draws, canvas) => {
    const before = draws(canvas);
    await sleep(SETTLE_MS);
    return draws(canvas) - before > 1;
  };

  test('anima em meia resolução, a no máximo 30 quadros por segundo', () => countingDraws((draws) => withHeader(async ({ canvas }) => {
    await until(() => draws(canvas) > 2, 'animação');
    const scale = devicePixelRatio / 2;
    assert.equal(`${canvas.width}x${canvas.height}`, `${Math.round(600 * scale)}x${Math.round(150 * scale)}`);
    const before = draws(canvas);
    await sleep(1000);
    const perSecond = draws(canvas) - before;
    assert.ok(perSecond <= 33, `${perSecond} desenhos em 1 s`);
  })));

  test('para e volta com play e pause', () => countingDraws((draws) => withHeader(async ({ canvas, header }) => {
    await until(() => draws(canvas) > 2, 'animação');
    header.pause();
    assert.equal(await isMoving(draws, canvas), false, 'parado');
    header.play();
    assert.equal(await isMoving(draws, canvas), true, 'de volta');
  })));

  test('para com a aba oculta', () => countingDraws((draws) => withHeader(async ({ canvas }) => {
    await until(() => draws(canvas) > 2, 'animação');
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      assert.equal(await isMoving(draws, canvas), false, 'oculta');
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      assert.equal(await isMoving(draws, canvas), true, 'visível');
    } finally {
      delete document.hidden;
    }
  })));

  test('movimento reduzido: um quadro parado até alguém reproduzir', () => withReducedMotion(true, () => (
    countingDraws((draws) => withHeader(async ({ canvas, header }) => {
      await until(() => draws(canvas) > 0, 'quadro parado');
      assert.equal(await isMoving(draws, canvas), false, 'reduzido');
      header.play();
      assert.equal(await isMoving(draws, canvas), true, 'reproduzindo');
    }))
  )));

  test('movimento reduzido no editor: Reproduzir vale para tudo, e a mudança é obedecida', () => withReducedMotion(true, (setReduced) => (
    countingDraws((draws) => withApp(async ({ root, button, canvas }) => {
      const preview = root.querySelector('.frame canvas');
      const moving = async () => `${await isMoving(draws, preview)} ${await isMoving(draws, canvas)}`;
      await until(() => draws(canvas) > 0 && draws(preview) > 0, 'quadros parados');
      assert.equal(await moving(), 'false false', 'começa parado');
      button('Reproduzir').click();
      assert.equal(await moving(), 'true true', 'pedido de quem usa');
      setReduced(true);
      assert.equal(await moving(), 'false false', 'preferência ligada');
      setReduced(false);
      assert.equal(await moving(), 'true true', 'preferência desligada');
      button('Pausar').click();
      setReduced(true);
      setReduced(false);
      assert.equal(await moving(), 'false false', 'a pausa de quem usa continua');
    }))
  )));

  test('para enquanto não aparece na tela', () => countingDraws((draws) => withHeader(async ({ canvas }) => {
    await until(() => draws(canvas) > 2, 'animação');
    canvas.style.display = 'none'; // como o CSS faz com cores forçadas
    await sleep(100);
    assert.equal(await isMoving(draws, canvas), false, 'escondido');
    canvas.style.display = 'block';
    assert.equal(await isMoving(draws, canvas), true, 'de volta');
  })));

  test('contexto perdido deixa a faixa preta', () => withHeader(async ({ canvas }) => {
    await until(() => !canvas.hidden, 'desenho');
    const extension = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
    extension.loseContext();
    await until(() => canvas.hidden, 'canvas escondido');
    await sleep(0);
    extension.restoreContext();
    await until(() => !canvas.hidden, 'desenho de volta');
  }));

  test('sem WebGL não lança e fica escondido', () => {
    const canvas = document.createElement('canvas');
    canvas.getContext('2d');
    const header = mountHeader(canvas);
    assert.equal(canvas.hidden, true);
    header.play();
    header.pause();
    header.destroy();
  });

  test('destroy libera o contexto e para de desenhar', () => countingDraws(async (draws) => {
    const canvas = document.createElement('canvas');
    document.body.prepend(canvas);
    const header = mountHeader(canvas);
    await until(() => draws(canvas) > 0, 'desenho');
    header.destroy();
    assert.equal(canvas.getContext('webgl2').isContextLost(), true);
    assert.equal(await isMoving(draws, canvas), false);
    canvas.remove();
  }));

  test('o botão Pausar vale para o cabeçalho', () => countingDraws((draws) => withApp(async ({ button, canvas }) => {
    await until(() => draws(canvas) > 2, 'animação');
    button('Pausar').click();
    assert.equal(await isMoving(draws, canvas), false, 'pausado');
    button('Reproduzir').click();
    assert.equal(await isMoving(draws, canvas), true, 'reproduzindo');
  })));

  test('para durante a exportação', () => countingDraws((draws) => withApp(async ({ root, button, canvas }) => {
    root.querySelector('input[value="led-1x3"]').click();
    await until(() => draws(canvas) > 2, 'animação');
    button('Exportar vídeo').click();
    const before = draws(canvas);
    await until(() => root.querySelector('progress').value > 0.1, 'progresso');
    assert.equal(draws(canvas), before, 'desenhos durante a exportação');
    button('Cancelar').click();
    await until(() => draws(canvas) > before + 2, 'animação de volta');
  })));

  test('o editor funciona sem o contexto do cabeçalho', async () => {
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function blocked(...args) {
      return this.closest('.masthead') ? null : getContext.apply(this, args);
    };
    try {
      await withApp(async ({ root, app, canvas }) => {
        assert.equal(canvas.hidden, true);
        await until(() => root.querySelector('.reading-notice').textContent, 'prévia desenhada');
        root.querySelector('input[value="fluido"]').click();
        assert.equal(app.getState().themeId, 'fluido');
      });
    } finally {
      HTMLCanvasElement.prototype.getContext = getContext;
    }
  });
}
