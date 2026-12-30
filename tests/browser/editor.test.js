import { loadState } from '/src/settings.js';
import { THEMES } from '/src/themes/index.js';
import { mountApp } from '/src/ui/app.js';
import { loadStyles, until } from '/tests/support/page.js';

function memoryStorage() {
  const items = new Map();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) };
}

/** Troca uma propriedade global durante `run`. */
async function withGlobal(name, replacement, run) {
  const original = globalThis[name];
  globalThis[name] = replacement;
  try {
    return await run();
  } finally {
    globalThis[name] = original;
  }
}

/** Captura os downloads em vez de gravá-los. */
async function withDownloads(run) {
  const { click } = HTMLAnchorElement.prototype;
  const downloads = [];
  HTMLAnchorElement.prototype.click = function capture() {
    downloads.push({ name: this.download, blob: fetch(this.href).then((response) => response.blob()) });
  };
  try {
    return await run(downloads);
  } finally {
    HTMLAnchorElement.prototype.click = click;
  }
}

export default async function register({ test, assert }) {
  await loadStyles();

  async function withEditor({ storage = memoryStorage(), themes = THEMES } = {}, use) {
    const root = document.createElement('div');
    document.body.prepend(root);
    const app = mountApp(root, { storage, themes });
    const button = (text) => [...root.querySelectorAll('button')].find((item) => item.textContent.trim() === text);
    const field = (text) => {
      const label = [...root.querySelectorAll('label')].find((item) => item.textContent.trim().startsWith(text));
      return label?.control;
    };
    const type = (input, value) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const radio = (value) => root.querySelector(`input[type=radio][value="${value}"]`);
    try {
      return await use({
        root, app, storage, button, field, type, radio,
        canvas: root.querySelector('.frame canvas'),
        announced: () => root.querySelector('[aria-live=polite]').textContent,
        themeSettings: () => app.getState().themes[app.getState().themeId],
      });
    } finally {
      app.destroy();
      root.remove();
    }
  }

  const ratioOf = (canvas) => canvas.width / canvas.height;
  const isUnavailable = (control) => control.getAttribute('aria-disabled') === 'true';

  test('molde', () => withEditor({}, async ({ root, canvas, radio, app }) => {
    await until(() => Math.abs(ratioOf(canvas) - 16 / 9) < 0.01, 'prévia 16:9');
    radio('led-6x2').click();
    await until(() => Math.abs(ratioOf(canvas) - 3) < 0.01, 'prévia 3:1');
    const shown = canvas.getBoundingClientRect();
    assert.ok(Math.abs(shown.width / shown.height - 3) < 0.02, 'proporção na tela');
    assert.ok(Math.max(canvas.width, canvas.height) <= 960, 'limite da prévia');
    assert.ok(root.textContent.includes('1920 x 640'), 'tamanho de saída');
    assert.equal(app.getState().panelId, 'led-6x2');
  }));

  test('personalizado', () => withEditor({}, async ({ canvas, radio, field, type, app, root }) => {
    radio('personalizado').click();
    const width = field('Largura');
    type(width, '3,5');
    assert.equal(app.getState().custom.widthM, '3,5');
    await until(() => Math.abs(ratioOf(canvas) - 1.75) < 0.01, 'proporção 3,5 x 2');

    type(width, 'abc');
    const errorOf = (input) => input.getAttribute('aria-describedby').split(' ')
      .map((id) => root.querySelector(`#${id}`)).filter((item) => !item.hidden).map((item) => item.textContent).join(' ');
    assert.equal(width.getAttribute('aria-invalid'), 'true');
    assert.ok(/largura deve ser/.test(errorOf(width)), errorOf(width));
    assert.equal(app.getState().custom.widthM, '3,5', 'painel anterior');
    assert.equal(app.getState().panelId, 'personalizado');

    type(width, '20');
    type(field('Altura'), '0,5');
    assert.ok(/no máximo 6:1/.test(errorOf(field('Altura'))), 'proporção exagerada');
    assert.equal(app.getState().custom.widthM, '3,5');

    // Escolher de novo com texto inválido não troca o molde em uso.
    radio('led-6x2').click();
    radio('personalizado').click();
    assert.equal(app.getState().panelId, 'led-6x2');
    assert.ok(radio('personalizado').checked, 'opção continua marcada');
    type(field('Altura'), '5');
    assert.equal(width.hasAttribute('aria-invalid'), false);
    assert.equal(app.getState().panelId, 'personalizado');
  }));

  test('saída nativa', () => withEditor({}, async ({ radio, field, type, app, root }) => {
    radio('led-3x2').click();
    radio('native').click();
    assert.equal(app.getState().outputMode, 'native');
    assert.ok(root.textContent.includes('768 x 512'));

    radio('personalizado').click();
    type(field('Pitch'), '1,2'); // 2500 x 1666 pixels
    const native = radio('native');
    assert.equal(native.disabled, true);
    const reason = root.querySelector(`#${native.getAttribute('aria-describedby')}`);
    assert.ok(!reason.hidden && /1920 x 1080/.test(reason.textContent), reason.textContent);
    assert.equal(app.getState().outputMode, 'fit');
    radio('led-3x2').click();
    assert.equal(native.disabled, false);
  }));

  test('memória', async () => {
    const storage = memoryStorage();
    const themes = [THEMES[0], { ...THEMES[0], id: 'outro', name: 'Outro' }];
    await withEditor({ storage, themes }, ({ radio, field, type }) => {
      radio('outro').click();
      radio('led-5x3').click();
      type(field('Fundo'), '#102030');
    });
    await withEditor({ storage, themes }, ({ radio, field, app, root }) => {
      assert.ok(radio('outro').checked);
      assert.ok(radio('led-5x3').checked);
      assert.equal(field('Fundo').value, '#102030');
      assert.equal(app.getState().themes.outro.colors[0], '#102030');
      assert.ok(root.textContent.includes('Personalizada'));
    });
  });

  test('arrastar grava poucas vezes, e o último valor não se perde', async () => {
    const storage = memoryStorage();
    let writes = 0;
    const counted = { ...storage, setItem: (key, value) => { writes += 1; storage.setItem(key, value); } };
    const saved = () => loadState(storage, THEMES).themes[THEMES[0].id].darken;
    await withEditor({ storage: counted }, async ({ field, type }) => {
      const drag = (from, to) => {
        for (let value = from; value <= to; value += 1) type(field('Escurecer centro'), String(value));
      };
      drag(1, 40);
      assert.equal(saved(), 1, 'a primeira mudança é gravada na hora');
      dispatchEvent(new Event('pagehide'));
      assert.equal(saved(), 40, 'página fechando');
      drag(41, 80);
      await until(() => saved() === 80, 'gravação sem fechar a página');
      assert.ok(writes <= 5, `${writes} gravações`);
      drag(81, 90);
    });
    assert.equal(saved(), 90, 'editor desmontado');
  });

  test('sem armazenamento, avisa uma vez', () => withEditor({ storage: null }, ({ root, button }) => {
    const notice = 'não serão lembrados';
    const count = () => [...root.querySelectorAll('p:not([aria-live])')]
      .filter((item) => !item.hidden && item.textContent.includes(notice)).length;
    assert.equal(count(), 0);
    button('Variar desenho').click();
    button('Variar desenho').click();
    assert.equal(count(), 1);
  }));

  test('paletas, sorteio e restaurar', () => withEditor({}, ({ root, field, type, button, themeSettings, app, radio }) => {
    const [theme] = THEMES;
    const palettes = [...root.querySelectorAll('input[name^=palette]')];
    radio('led-4x3').click();
    type(field('Destaque'), '#ffffff');
    assert.ok(palettes.every(({ checked }) => !checked), 'nenhuma paleta marcada');
    assert.equal(palettes.map((input) => input.labels[0].textContent).join(), theme.paletteNames.join());
    palettes[0].click(); // a mesma de antes volta a valer
    assert.equal(themeSettings().colors.join(), theme.palettes[0].join());
    palettes[2].click();
    assert.equal(themeSettings().colors.join(), theme.palettes[2].join());
    assert.equal(field('Fundo').value, theme.palettes[2][0]);

    const { seed } = themeSettings();
    button('Variar desenho').click();
    assert.ok(themeSettings().seed !== seed, 'novo sorteio');
    button('Restaurar tema').click();
    for (const [name, value] of Object.entries(theme.defaults)) {
      assert.equal(String(themeSettings()[name]), String(value), name);
    }
    assert.equal(app.getState().panelId, 'led-4x3', 'o painel não muda');
  }));

  test('aviso de leitura', () => withEditor({}, async ({ root, field, type, button }) => {
    const shows = (text) => [...root.querySelectorAll('.reading-notice')].every((item) => item.textContent === text);
    await until(() => shows('Boa leitura'), 'boa leitura nos padrões');
    button('Pausar').click();
    for (const name of ['Fundo', 'Principal', 'Destaque']) type(field(name), '#ffffff');
    type(field('Escurecer centro'), '0');
    await until(() => shows('Escureça o centro'), 'aviso mesmo com a prévia pausada');
  }));

  // Uma faixa branca que só cruza o centro no meio do ciclo; na fase 0 tudo é preto.
  const flashing = {
    ...THEMES[0],
    id: 'clarao',
    name: 'Clarão',
    fragment: `void main() {
      float lit = uDarken > 0.5 ? 0.0 : step(0.45, uPhase) * step(uPhase, 0.55);
      outColor = vec4(vec3(lit), 1.0);
    }`,
  };
  const readingOf = (root) => [...root.querySelectorAll('.reading-notice')].map((item) => item.textContent);
  const allRead = (root, text) => readingOf(root).every((item) => item === text);

  test('aviso confere o ciclo inteiro, mesmo pausado', () => withEditor({ themes: [flashing] }, async ({ root, button, field, type, announced }) => {
    button('Pausar')?.click();
    const seen = new Set(readingOf(root));
    const observer = new MutationObserver(() => readingOf(root).forEach((text) => seen.add(text)));
    observer.observe(root.querySelector('.toolbar .reading-notice'), { childList: true, characterData: true, subtree: true });
    type(field('Escurecer centro'), '10');
    await until(() => allRead(root, 'Escureça o centro'), 'aviso do trecho claro');
    observer.disconnect();
    assert.ok(seen.has('Conferindo a leitura'), 'diz que está conferindo');
    assert.equal(seen.has('Boa leitura'), false, 'nenhum veredito antes do fim');
    await until(() => /Escureça o centro/.test(announced()), 'mudança anunciada');

    type(field('Escurecer centro'), '90');
    assert.ok(allRead(root, 'Conferindo a leitura'), 'recomeça ao mudar');
    await until(() => allRead(root, 'Boa leitura'), 'veredito novo');
  }));

  test('aviso anuncia só quando o veredito muda', () => withEditor({ themes: [flashing] }, async ({ root, field, type, announced }) => {
    const heard = [];
    const observer = new MutationObserver(() => heard.push(announced()));
    observer.observe(root.querySelector('[aria-live=polite]'), { childList: true, characterData: true, subtree: true });
    for (const value of ['90', '80', '70']) {
      type(field('Escurecer centro'), value);
      await until(() => allRead(root, 'Conferindo a leitura'), 'conferindo');
      await until(() => allRead(root, 'Boa leitura'), 'boa leitura');
    }
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    observer.disconnect();
    assert.equal(heard.filter((text) => /leitura|centro/i.test(text)).join(), '', 'anúncios repetidos');
  }));

  test('conferência espera a exportação e a aba visível', () => withEditor({ themes: [flashing] }, async ({ root, radio, field, type, button }) => {
    radio('led-1x3').click();
    await until(() => !allRead(root, 'Conferindo a leitura'), 'primeiro veredito');
    type(field('Escurecer centro'), '90');
    button('Exportar vídeo').click();
    await until(() => root.querySelector('progress').value > 0.5, 'progresso');
    assert.ok(allRead(root, 'Conferindo a leitura'), 'parada na exportação');
    button('Cancelar').click();
    await until(() => allRead(root, 'Boa leitura'), 'retomada após a exportação');

    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      type(field('Escurecer centro'), '10');
      await new Promise((resolve) => { setTimeout(resolve, 1500); });
      assert.ok(allRead(root, 'Conferindo a leitura'), 'parada com a aba oculta');
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      await until(() => allRead(root, 'Escureça o centro'), 'retomada com a aba visível');
    } finally {
      delete document.hidden;
    }
  }));

  test('exportação única', () => withDownloads((downloads) => withEditor({}, async (editor) => {
    const { root, radio, button, announced } = editor;
    let encoders = 0;
    const CountedEncoder = class extends VideoEncoder {
      constructor(init) { super(init); encoders += 1; }
    };
    const settings = () => [...root.querySelectorAll('input, button')]
      .filter((control) => !control.closest('.export'));
    radio('led-1x3').click();
    await withGlobal('VideoEncoder', CountedEncoder, async () => {
      const video = button('Exportar vídeo');
      video.focus();
      video.click();
      video.click();
      button('Exportar imagem').click();
      assert.ok(settings().every((control) => control.matches(':disabled')), 'ajustes desabilitados');
      assert.ok(isUnavailable(video) && isUnavailable(button('Exportar imagem')));
      assert.equal(document.activeElement, video, 'foco ao começar');
      await until(() => /iniciada/.test(announced()), 'início anunciado');

      await until(() => root.querySelector('progress').value > 0.05, 'progresso');
      const cancel = button('Cancelar');
      assert.equal(cancel.disabled, false);
      cancel.focus();
      cancel.click();
      await until(() => /cancelada/.test(announced()), 'cancelamento anunciado');
      assert.equal(document.activeElement, video, 'foco ao cancelar');
      assert.ok(settings().some((control) => control.matches(':enabled')), 'ajustes de volta');
      assert.ok(!radio('led-6x2').matches(':disabled'));
      assert.equal(encoders, 1);
      assert.equal(downloads.length, 0);

      const heard = new Set();
      const observer = new MutationObserver(() => heard.add(announced()));
      observer.observe(root.querySelector('[aria-live=polite]'), { childList: true, characterData: true, subtree: true });
      video.click();
      await until(() => downloads.length > 0, 'vídeo pronto');
      await until(() => /pronto/.test(announced()), 'conclusão anunciada');
      observer.disconnect();
      for (const quarter of ['25%', '50%', '75%']) {
        assert.ok([...heard].some((text) => text.includes(quarter)), `anúncio de ${quarter}`);
      }
      assert.equal(encoders, 2);
      assert.equal(downloads.length, 1);
      assert.ok(/^coroa-led-1x3-\d{4}-\d\d-\d\d-\d{6}\.mp4$/.test(downloads[0].name), downloads[0].name);
      assert.equal((await downloads[0].blob).type, 'video/mp4');
    });
  })));

  test('cancelar e exportar de novo assim que possível', () => withDownloads((downloads) => withEditor({}, async (editor) => {
    const { root, radio, button } = editor;
    radio('led-1x3').click();
    const video = button('Exportar vídeo');
    video.click();
    await until(() => root.querySelector('progress').value > 0, 'progresso');
    // Clica no mesmo instante em que o botão volta a valer.
    const restarted = new Promise((resolve) => {
      new MutationObserver((changes, observer) => {
        if (isUnavailable(video)) return;
        observer.disconnect();
        video.click();
        resolve();
      }).observe(video, { attributeFilter: ['aria-disabled'] });
    });
    button('Cancelar').click();
    await restarted;
    assert.ok(isUnavailable(video), 'nova exportação em curso');
    assert.equal(root.querySelector('.export-progress').hidden, false);
    assert.ok(radio('led-6x2').matches(':disabled'), 'ajustes desabilitados de novo');
    await until(() => downloads.length > 0, 'vídeo da segunda exportação');
    await until(() => !isUnavailable(video), 'tela liberada');
    assert.equal(downloads.length, 1);
  })));

  test('desmontar durante a exportação', () => withDownloads(async (downloads) => {
    const failures = [];
    const record = (event) => failures.push(event.reason ?? event.error);
    addEventListener('error', record);
    addEventListener('unhandledrejection', record);
    let closed = 0;
    const ObservedEncoder = class extends VideoEncoder {
      close() { super.close(); closed += 1; }
    };
    try {
      await withGlobal('VideoEncoder', ObservedEncoder, async () => {
        await withEditor({}, async ({ root, radio, button }) => {
          radio('led-1x3').click();
          button('Exportar vídeo').click();
          await until(() => root.querySelector('progress').value > 0, 'progresso');
        });
        await until(() => closed === 1, 'codificador fechado');
      });
      await new Promise((resolve) => { setTimeout(resolve, 200); });
      assert.equal(downloads.length, 0);
      assert.equal(failures.length, 0, String(failures[0]));

      await withEditor({}, async ({ radio, button }) => {
        radio('led-1x3').click();
        button('Exportar vídeo').click();
        await until(() => downloads.length > 0, 'exportação no novo editor');
      });
    } finally {
      removeEventListener('error', record);
      removeEventListener('unhandledrejection', record);
    }
  }));

  test('o mesmo aviso é anunciado de novo', () => withEditor({}, async ({ root, radio, field, type, announced }) => {
    radio('personalizado').click();
    const heard = [];
    const observer = new MutationObserver(() => heard.push(announced()));
    observer.observe(root.querySelector('[aria-live=polite]'), { childList: true, characterData: true, subtree: true });
    type(field('Largura'), 'abc');
    await until(() => /largura/.test(announced()), 'primeiro aviso');
    type(field('Largura'), 'abd');
    await until(() => heard.filter((text) => /largura/.test(text)).length === 2, 'segundo aviso');
    observer.disconnect();
    assert.ok(heard.slice(heard.findIndex((text) => /largura/.test(text))).includes(''), 'região esvaziada entre os avisos');
  }));

  test('erro na exportação é explicado e libera a tela', () => withEditor({}, async ({ radio, button, announced, root }) => {
    const BrokenEncoder = class extends VideoEncoder {
      flush() { return Promise.reject(new DOMException('Aborted due to close()', 'AbortError')); }

      encode() {}
    };
    radio('led-1x3').click();
    await withGlobal('VideoEncoder', BrokenEncoder, async () => {
      button('Exportar vídeo').click();
      await until(() => /não conseguiu codificar/.test(announced()), 'erro anunciado');
    });
    const failure = root.querySelector('.export-message').textContent;
    assert.ok(/não conseguiu codificar.*Chrome ou o Edge/.test(failure), failure);
    assert.ok(!radio('led-6x2').matches(':disabled'));
  }));

  test('sem codificador', () => withGlobal('VideoEncoder', undefined, () => withDownloads(
    (downloads) => withEditor({}, async ({ button, root }) => {
      const video = button('Exportar vídeo');
      await until(() => isUnavailable(video), 'vídeo indisponível');
      const reason = root.querySelector(`#${video.getAttribute('aria-describedby')}`);
      assert.ok(!reason.hidden && /Chrome ou o Edge/.test(reason.textContent), reason.textContent);
      video.click();
      assert.equal(isUnavailable(button('Exportar imagem')), false);
      button('Exportar imagem').click();
      await until(() => downloads.length > 0, 'imagem');
      assert.ok(downloads[0].name.endsWith('.png'));
    }),
  )));

  test('prévia limpa', () => withDownloads((downloads) => withEditor({}, async ({ radio, button, field, root }) => {
    radio('led-3x2').click();
    button('Pausar').click();
    const exportImage = async () => {
      const count = downloads.length;
      button('Exportar imagem').click();
      await until(() => downloads.length > count, 'imagem');
      await until(() => !isUnavailable(button('Exportar imagem')), 'tela liberada');
      return downloads.at(-1).blob;
    };
    const clean = await exportImage();
    field('Letra de exemplo').click();
    field('Módulos').click();
    assert.ok(['.lyric', '.modules'].every((name) => root.querySelector(name).checkVisibility()), 'camadas visíveis');
    const covered = await exportImage();
    const [a, b] = await Promise.all([clean, covered].map(async (blob) => new Uint8Array(await blob.arrayBuffer())));
    assert.equal(a.length, b.length);
    assert.ok(a.every((value, i) => value === b[i]), 'mesma imagem');
    const bitmap = await createImageBitmap(clean);
    assert.equal(`${bitmap.width}x${bitmap.height}`, '1620x1080');

    radio('telao-16x9').click(); // sem medida em metros
    assert.equal(root.querySelector('.modules').checkVisibility(), false);
    assert.equal(field('Módulos').disabled, true);
  })));

  test('movimento reduzido', async () => {
    const preferring = (matches) => () => Object.assign(new EventTarget(), { matches });
    const playing = (reduced) => withGlobal('matchMedia', preferring(reduced), () => withEditor({}, async ({ button, root }) => {
      await until(() => root.querySelector('.reading-notice').textContent, 'prévia desenhada');
      return Boolean(button('Pausar'));
    }));
    assert.equal(await playing(true), false);
    assert.equal(await playing(false), true);
  });

  test('perda da placa de vídeo é explicada e a prévia volta', () => withEditor({}, async ({ canvas, root, announced }) => {
    await until(() => root.querySelector('.reading-notice').textContent, 'prévia desenhada');
    const extension = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
    const message = root.querySelector('.stage-message');
    extension.loseContext();
    await until(() => !message.hidden, 'explicação');
    assert.ok(/recarregue a página/.test(message.textContent), message.textContent);
    await new Promise((resolve) => { setTimeout(resolve); });
    extension.restoreContext();
    await until(() => message.hidden, 'recuperação');
    await until(() => /prévia voltou/.test(announced()), 'volta anunciada');
  }));

  test('sem WebGL a tela explica', async () => {
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = () => null;
    try {
      await withEditor({}, ({ root, button }) => {
        const message = root.querySelector('.stage-message');
        assert.ok(!message.hidden && /placa de vídeo|navegador/.test(message.textContent), message.textContent);
        assert.ok(isUnavailable(button('Exportar vídeo')) && isUnavailable(button('Exportar imagem')));
      });
    } finally {
      HTMLCanvasElement.prototype.getContext = getContext;
    }
  });

  test('rótulos', () => withEditor({}, ({ root, radio }) => {
    radio('personalizado').click();
    const text = (id) => root.querySelector(`#${id}`)?.textContent.trim();
    const controls = [...root.querySelectorAll('input, button, select, textarea, progress')];
    assert.ok(controls.length > 25, `${controls.length} controles`);
    for (const control of controls) {
      const name = control.getAttribute('aria-labelledby')?.split(' ').map(text).join(' ')
        || control.getAttribute('aria-label')
        || [...(control.labels ?? [])].map((label) => label.textContent.trim()).join(' ')
        || (control.matches('button') && control.textContent.trim());
      assert.ok(name, `sem nome: ${control.outerHTML}`);
    }
    for (const group of root.querySelectorAll('[role=radiogroup]')) assert.ok(text(group.getAttribute('aria-labelledby')), 'grupo sem nome');
    const ids = [...root.querySelectorAll('[id]')].map(({ id }) => id);
    assert.equal(new Set(ids).size, ids.length, 'ids repetidos');
  }));
}
