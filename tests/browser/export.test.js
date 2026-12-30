import { THEMES } from '/src/themes/index.js';
import { createRenderer } from '/src/render/renderer.js';
import { exportVideo, videoSupport } from '/src/export/video.js';
import { downloadBlob, exportPng } from '/src/export/image.js';
import { findBoxes, parseBoxes, readUint32s, sampleSizes } from '/tests/support/mp4-boxes.js';

const [coroa] = THEMES;
const SMALL = { width: 480, height: 270 };
const COLOR_TOLERANCE = 6;

const parse = async (blob) => parseBoxes(new Uint8Array(await blob.arrayBuffer()));

/** Abre o arquivo em um `<video>` já com o primeiro quadro decodificado. */
async function withVideo(blob, use) {
  const video = document.createElement('video');
  video.muted = true;
  video.src = URL.createObjectURL(blob);
  try {
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error(`o vídeo não abriu: ${video.error.message}`));
    });
    return await use(video);
  } finally {
    URL.revokeObjectURL(video.src);
    video.removeAttribute('src');
    video.load();
  }
}

/**
 * Decodifica o arquivo inteiro, só com o que está escrito nele.
 * @param {(index: number, pixels: () => Uint8ClampedArray) => void} onFrame em ordem de apresentação
 * @returns {Promise<number>} quantos quadros saíram
 */
async function decode(blob, onFrame) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const boxes = parseBoxes(bytes);
  const avcC = findBoxes(boxes, 'avcC')[0].body;
  const reader = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  let count = 0;
  let failure;
  const decoder = new VideoDecoder({
    error: (error) => { failure = error; },
    output(frame) {
      try {
        onFrame(count, () => {
          reader.canvas.width = frame.displayWidth;
          reader.canvas.height = frame.displayHeight;
          reader.drawImage(frame, 0, 0);
          return reader.getImageData(0, 0, frame.displayWidth, frame.displayHeight).data;
        });
        count += 1;
      } catch (error) {
        failure ??= error;
      } finally {
        frame.close();
      }
    },
  });
  decoder.configure({
    codec: `avc1.${[1, 2, 3].map((i) => avcC.getUint8(i).toString(16).padStart(2, '0')).join('')}`,
    description: avcC,
  });
  const keys = new Set(keyFrames(boxes));
  let at = findBoxes(boxes, 'mdat')[0].start;
  for (const [i, size] of sampleSizes(boxes).entries()) {
    decoder.decode(new EncodedVideoChunk({
      type: keys.has(i) ? 'key' : 'delta', timestamp: i, data: bytes.subarray(at, at + size),
    }));
    at += size;
  }
  await decoder.flush();
  if (failure) throw failure;
  return count;
}

/** Índices dos quadros-chave, a partir de 0. */
function keyFrames(boxes) {
  const [stss] = findBoxes(boxes, 'stss');
  return readUint32s(stss, 8, stss.body.getUint32(4)).map((number) => number - 1);
}

function averageDifference(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/** Troca uma classe global durante `run`. */
async function withGlobal(name, replacement, run) {
  const original = globalThis[name];
  globalThis[name] = replacement;
  try {
    return await run();
  } finally {
    globalThis[name] = original;
  }
}

const errorOf = (promise) => promise.then(() => null, (error) => error);

export default function register({ test, assert }) {
  const canvas = document.createElement('canvas');
  const renderer = createRenderer(canvas);
  const renderFrame = (phase) => renderer.render(coroa, coroa.defaults, phase);

  const run = ({ width, height, ...options }) => {
    renderer.resize(width, height);
    return exportVideo({ canvas, renderFrame, width, height, ...options });
  };
  const assertRecovers = async () => {
    const boxes = await parse(await run({ ...SMALL, frames: 30 }));
    assert.equal(sampleSizes(boxes).length, 30, 'exportação seguinte');
  };

  test('vídeo real, com 480 quadros', async () => {
    const progress = [];
    const phases = [];
    renderer.resize(1620, 1080);
    const blob = await exportVideo({
      canvas,
      width: 1620,
      height: 1080,
      renderFrame: (phase) => { phases.push(phase); renderFrame(phase); },
      onProgress: (fraction) => progress.push(fraction),
    });
    assert.equal(blob.type, 'video/mp4');
    // Antes do quadro 0 passa o fim do ciclo, que aquece o codificador e é descartado.
    const cycle = phases.slice(-480);
    assert.ok(cycle.every((phase, i) => phase === i / 480), 'fase de cada quadro');
    assert.ok(phases.slice(0, -480).every((phase, i, { length }) => phase === (480 - length + i) / 480), 'aquecimento');
    assert.equal(progress.at(-1), 1);
    assert.ok(progress[0] < 0.02 && progress[30] > 0 && progress[30] < 0.1, 'progresso conta o aquecimento');
    assert.equal(progress.indexOf(1), progress.length - 1, 'chega a 1 uma única vez, no fim');
    assert.ok(progress.every((value, i) => value >= 0 && (i === 0 || value >= progress[i - 1])), 'progresso crescente');

    await withVideo(blob, (video) => {
      assert.equal(`${video.videoWidth}x${video.videoHeight}`, '1620x1080');
      assert.ok(Math.abs(video.duration - 16) <= 0.05, `duração ${video.duration}`);
    });
    const boxes = await parse(blob);
    assert.equal(sampleSizes(boxes).length, 480, 'quadros');
    assert.equal(findBoxes(boxes, 'trak').length, 1, 'faixas');
    const keys = keyFrames(boxes);
    for (let frame = 0; frame < 480; frame += 30) assert.ok(keys.includes(frame), `quadro-chave ${frame}`);

    // O mesmo critério do tema, mas no arquivo: a compressão não pode criar uma emenda.
    let first;
    let previous;
    let largest = 0;
    let seam;
    const count = await decode(blob, (index, pixels) => {
      if (index > 60 && index < 479) return;
      const current = pixels();
      if (index === 0) first = current;
      else if (index <= 60) largest = Math.max(largest, averageDifference(previous, current));
      else seam = averageDifference(current, first);
      previous = current;
    });
    assert.equal(count, 480, 'quadros decodificados');
    assert.ok(seam <= 1.5 * largest, `emenda ${seam}, maior entre vizinhos ${largest}`);
  });

  test('formato vertical', async () => {
    const blob = await run({ width: 360, height: 1080, frames: 30 });
    await withVideo(blob, (video) => assert.equal(`${video.videoWidth}x${video.videoHeight}`, '360x1080'));
  });

  test('cores sobrevivem ao vídeo', async () => {
    const flat = document.createElement('canvas');
    flat.width = 1920;
    flat.height = 1080;
    const gl = flat.getContext('webgl2', { alpha: false, preserveDrawingBuffer: true });
    for (const color of [[200, 40, 40], [40, 170, 60], [30, 60, 200], [120, 84, 52], [11, 11, 14], [244, 244, 246]]) {
      const blob = await exportVideo({
        canvas: flat,
        width: 1920,
        height: 1080,
        frames: 5,
        renderFrame: () => {
          gl.clearColor(...color.map((c) => c / 255), 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
        },
      });
      let decoded;
      await decode(blob, (index, pixels) => {
        const center = (540 * 1920 + 960) * 4;
        if (index === 0) decoded = [...pixels().slice(center, center + 3)];
      });
      const largest = Math.max(...decoded.map((c, i) => Math.abs(c - color[i])));
      assert.ok(largest <= COLOR_TOLERANCE, `${color} virou ${decoded}`);
    }
  });

  // O H.264 guarda múltiplos de 16; o que sobra fora da imagem não pode manchar a borda.
  for (const [width, height] of [[1920, 1080], [1620, 1080]]) {
    test(`bordas mantêm a cor (${width}x${height})`, async () => {
      const color = [120, 84, 52];
      const flat = document.createElement('canvas').getContext('2d');
      flat.canvas.width = width;
      flat.canvas.height = height;
      const blob = await exportVideo({
        canvas: flat.canvas,
        width,
        height,
        frames: 5,
        renderFrame: () => {
          flat.fillStyle = `rgb(${color})`;
          flat.fillRect(0, 0, width, height);
        },
      });
      const count = await decode(blob, (index, pixels) => {
        const image = pixels();
        assert.equal(image.length, width * height * 4, 'tamanho');
        const worst = (length, positionOf) => {
          let largest = 0;
          for (let i = 0; i < length; i += 1) {
            for (let k = 0; k < 3; k += 1) {
              largest = Math.max(largest, Math.abs(image[positionOf(i) * 4 + k] - color[k]));
            }
          }
          return largest;
        };
        const sides = {
          cima: worst(width, (x) => x),
          baixo: worst(width, (x) => (height - 1) * width + x),
          esquerda: worst(height, (y) => y * width),
          direita: worst(height, (y) => y * width + width - 1),
        };
        for (const [side, difference] of Object.entries(sides)) {
          assert.ok(difference <= COLOR_TOLERANCE, `quadro ${index}, ${side}: diferença ${difference}`);
        }
      });
      assert.equal(count, 5);
    });
  }

  test('posição dos pixels, com largura que não é múltipla de 4', async () => {
    const [width, height] = [1082, 540];
    const drawing = document.createElement('canvas').getContext('2d');
    drawing.canvas.width = width;
    drawing.canvas.height = height;
    const quadrants = [[200, 40, 40], [40, 170, 60], [30, 60, 200], [120, 84, 52]];
    const blob = await exportVideo({
      canvas: drawing.canvas,
      width,
      height,
      frames: 5,
      renderFrame: () => quadrants.forEach((color, i) => {
        drawing.fillStyle = `rgb(${color})`;
        drawing.fillRect((i % 2) * (width / 2), (i >> 1) * (height / 2), width / 2, height / 2);
      }),
    });
    const corners = [[4, 4], [width - 5, 4], [4, height - 5], [width - 5, height - 5]];
    await decode(blob, (index, pixels) => {
      if (index > 0) return;
      const image = pixels();
      assert.equal(image.length, width * height * 4, 'tamanho');
      corners.forEach(([x, y], i) => {
        const at = (y * width + x) * 4;
        const decoded = [...image.slice(at, at + 3)];
        const largest = Math.max(...decoded.map((c, k) => Math.abs(c - quadrants[i][k])));
        assert.ok(largest <= COLOR_TOLERANCE, `canto ${x},${y}: ${quadrants[i]} virou ${decoded}`);
      });
    });
  });

  test('cancelar', async () => {
    let open = 0;
    const CountedFrame = class extends VideoFrame {
      constructor(...args) { super(...args); open += 1; }

      close() { super.close(); open -= 1; }
    };
    const controller = new AbortController();
    const seen = [];
    const error = await withGlobal('VideoFrame', CountedFrame, () => errorOf(run({
      ...SMALL,
      signal: controller.signal,
      onProgress: (fraction) => {
        seen.push(fraction);
        if (fraction >= 0.2) controller.abort();
      },
    })));
    assert.equal(error?.name, 'AbortError');
    assert.ok(seen.at(-1) < 0.3, `parou em ${seen.at(-1)}`);
    assert.equal(open, 0, 'quadros abertos');
    const early = await errorOf(run({ ...SMALL, signal: controller.signal }));
    assert.equal(early?.name, 'AbortError', 'sinal já cancelado');
    await assertRecovers();
  });

  test('cancelar por clique, ainda no aquecimento', async () => {
    const controller = new AbortController();
    const channel = new MessageChannel();
    channel.port1.onmessage = () => controller.abort(); // uma tarefa comum, como um clique
    let rendered = 0;
    const error = await errorOf(exportVideo({
      canvas,
      ...SMALL,
      signal: controller.signal,
      renderFrame: (phase) => {
        renderer.resize(SMALL.width, SMALL.height);
        renderFrame(phase);
        rendered += 1;
        if (rendered === 3) channel.port2.postMessage(null);
      },
    }));
    channel.port1.close();
    assert.equal(error?.name, 'AbortError');
    assert.ok(rendered < 30, `parou só no quadro ${rendered}`); // o aquecimento tem 60
    await assertRecovers();
  });

  test('aba em segundo plano', async () => {
    await withGlobal('requestAnimationFrame', () => 0, async () => {
      const boxes = await parse(await run({ ...SMALL, frames: 60 }));
      assert.equal(sampleSizes(boxes).length, 60);
    });
  });

  test('erro ao desenhar interrompe a exportação', async () => {
    const failure = new Error('falha no desenho');
    const error = await errorOf(exportVideo({
      canvas,
      ...SMALL,
      renderFrame: (phase) => {
        if (phase === 0) throw failure;
        renderFrame(phase);
      },
    }));
    assert.equal(error, failure);
    await assertRecovers();
  });

  test('erro do codificador interrompe a exportação', async () => {
    let encoded = 0;
    const FailingEncoder = class extends VideoEncoder {
      #error;

      constructor(init) { super(init); this.#error = init.error; }

      encode(...args) {
        super.encode(...args);
        encoded += 1;
        if (encoded === 10) this.#error(new DOMException('simulado', 'EncodingError'));
      }
    };
    const error = await withGlobal('VideoEncoder', FailingEncoder, () => errorOf(run(SMALL)));
    assert.ok(/codificar/.test(error?.message), String(error));
    assert.equal(error.cause?.message, 'simulado');
    await assertRecovers();
  });

  // O navegador rejeita `flush` com AbortError quando o codificador fecha sozinho.
  test('falha ao terminar a codificação não parece cancelamento', async () => {
    const FailingFlush = class extends VideoEncoder {
      flush() { return Promise.reject(new DOMException('Aborted due to close()', 'AbortError')); }
    };
    const error = await withGlobal('VideoEncoder', FailingFlush, () => errorOf(run({ ...SMALL, frames: 30 })));
    assert.equal(error?.name, 'Error');
    assert.ok(/codificar/.test(error.message), String(error));
    assert.equal(error.cause?.name, 'AbortError');
    await assertRecovers();
  });

  test('configuração repetida dentro dos quadros é recusada se houver recorte', async () => {
    const sps = [0, 0, 0, 2, 0x67, 0];
    const RepeatingEncoder = class extends VideoEncoder {
      constructor({ output, error }) {
        super({
          error,
          output: (chunk, metadata) => output({
            timestamp: chunk.timestamp,
            type: chunk.type,
            byteLength: chunk.byteLength + sps.length,
            copyTo(target) {
              target.set(sps);
              chunk.copyTo(target.subarray(sps.length));
            },
          }, metadata),
        });
      }
    };
    const exportSized = (width, height) => withGlobal('VideoEncoder', RepeatingEncoder, () => errorOf(run({ width, height, frames: 5 })));
    assert.ok(/recorte/.test((await exportSized(480, 270))?.message));
    assert.equal(await exportSized(480, 272), null, 'sem recorte não há conflito');
  });

  test('quadro perdido pelo codificador não gera arquivo incompleto', async () => {
    let calls;
    const exportDropping = (dropped) => {
      calls = 0;
      const DroppingEncoder = class extends VideoEncoder {
        encode(...args) {
          calls += 1;
          if (calls !== dropped) super.encode(...args);
        }
      };
      return withGlobal('VideoEncoder', DroppingEncoder, () => errorOf(run({ ...SMALL, frames: 30 })));
    };
    assert.equal(await exportDropping(0), null, 'sem perda');
    const last = calls;
    assert.ok(/fora de ordem.*Chrome ou o Edge/.test((await exportDropping(last - 5))?.message), 'quadro do meio');
    assert.ok(/quadros/.test((await exportDropping(last))?.message), 'último quadro');
  });

  test('perda do contexto WebGL interrompe a exportação', async () => {
    const extension = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
    const wasLost = new Promise((resolve) => { canvas.addEventListener('webglcontextlost', resolve, { once: true }); });
    const error = await errorOf(run({
      ...SMALL,
      onProgress: (fraction) => { if (fraction >= 0.1) extension.loseContext(); },
    }));
    assert.ok(/placa de vídeo/.test(error?.message), String(error));
    await wasLost;
    const png = await errorOf(exportPng(canvas));
    assert.ok(/placa de vídeo/.test(png?.message), String(png));

    const wasRestored = new Promise((resolve) => { canvas.addEventListener('webglcontextrestored', resolve, { once: true }); });
    await new Promise((resolve) => { setTimeout(resolve); }); // restaurar só vale após o evento
    extension.restoreContext();
    await wasRestored;
    await assertRecovers();
  });

  test('tela de outro tamanho é recusada', async () => {
    renderer.resize(320, 180);
    const error = await errorOf(exportVideo({ canvas, renderFrame, ...SMALL, frames: 5 }));
    assert.ok(/320x180/.test(error?.message), String(error));
  });

  test('sem WebCodecs', async () => {
    await withGlobal('VideoEncoder', undefined, async () => {
      assert.equal(await videoSupport(1920, 1080), null);
      const error = await errorOf(run(SMALL));
      assert.ok(/Chrome ou o Edge/.test(error?.message), String(error));
    });
  });

  test('prefere o codificador por software e tem alternativas', async () => {
    const ask = async (accepts) => {
      const asked = [];
      const encoder = { isConfigSupported: async (config) => {
        const option = `${config.hardwareAcceleration} ${config.codec}`;
        asked.push(option);
        return { supported: accepts(option), config };
      } };
      const config = await withGlobal('VideoEncoder', encoder, () => videoSupport(1920, 1080));
      return { asked, chosen: config && `${config.hardwareAcceleration} ${config.codec}` };
    };
    const order = [
      'prefer-software avc1.640028', 'prefer-software avc1.4d0028',
      'no-preference avc1.640028', 'no-preference avc1.4d0028',
    ];
    for (const option of order) {
      const { asked, chosen } = await ask((candidate) => candidate === option);
      assert.equal(chosen, option);
      assert.equal(asked.join(), order.slice(0, order.indexOf(option) + 1).join());
    }
    assert.equal((await ask(() => false)).chosen, null);
  });

  test('PNG', async () => {
    renderer.resize(1620, 1080);
    renderFrame(0.25);
    const source = renderer.readPixels();
    const blob = await exportPng(canvas);
    assert.equal(blob.type, 'image/png');
    const bitmap = await createImageBitmap(blob);
    assert.equal(`${bitmap.width}x${bitmap.height}`, '1620x1080');
    const reader = document.createElement('canvas').getContext('2d');
    reader.canvas.width = 1620;
    reader.canvas.height = 1080;
    reader.drawImage(bitmap, 0, 0);
    const top = reader.getImageData(0, 0, 1620, 1).data;
    const expected = source.subarray(1079 * 1620 * 4); // readPixels começa pela linha de baixo
    assert.ok(expected.every((value, i) => value === top[i]), 'primeira linha igual ao desenho');
  });

  test('download com o nome pedido e endereço ainda válido', async () => {
    const { click } = HTMLAnchorElement.prototype;
    let link;
    HTMLAnchorElement.prototype.click = function capture() { link = this; };
    try {
      downloadBlob(new Blob(['conteúdo']), 'coroa.mp4');
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }
    assert.equal(link.download, 'coroa.mp4');
    assert.equal(await (await fetch(link.href)).text(), 'conteúdo');
  });
}
