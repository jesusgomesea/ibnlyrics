import { cropAvcC, hasSps, muxMp4 } from './mp4.js';

/** H.264 High e, como alternativa, Main; ambos no nível 4.0 (até 1920x1080 a 30 qps). */
const CODECS = ['avc1.640028', 'avc1.4d0028'];
/** Por software a qualidade varia menos e a taxa de bits fica mais perto da pedida. */
const ACCELERATIONS = ['prefer-software', 'no-preference'];
/** O H.264 guarda blocos inteiros deste lado. */
const BLOCK = 16;
const BITRATE = 12_000_000;
const DEFAULT_FPS = 30;
const KEYFRAME_INTERVAL = 30;
const MAX_QUEUE = 4;
/**
 * O codificador começa com poucos bits e leva cerca de um segundo para chegar à
 * qualidade normal, o que apareceria como um salto a cada repetição. Por isso o fim
 * do ciclo é codificado antes do quadro 0 e descartado. Múltiplo de KEYFRAME_INTERVAL.
 */
const WARMUP_FRAMES = 60;
const GPU_RESET_MESSAGE = 'A placa de vídeo foi reiniciada durante a exportação. Tente de novo.';

/** O que tocadores presumem quando ignoram a descrição de cores do arquivo. */
const COLOR_SPACE = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false };

const NV12_VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;

/** Cada pixel de saída guarda 4 bytes: 4 de luma nas linhas de cima; 2 pares CbCr nas de baixo. */
const NV12_FRAGMENT = `#version 300 es
precision highp float;
uniform highp sampler2D uImage;
uniform int uRows;
out vec4 outBytes;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

// Fora da imagem, repete a borda.
vec3 pixel(int x, int y) { return texelFetch(uImage, min(ivec2(x, y), textureSize(uImage, 0) - 1), 0).rgb; }

float luma(int x, int y) { return (16.0 + 219.0 * dot(LUMA, pixel(x, y))) / 255.0; }

vec2 chroma(int x, int y) {
  vec3 color = (pixel(x, y) + pixel(x + 1, y) + pixel(x, y + 1) + pixel(x + 1, y + 1)) / 4.0;
  return (128.0 + 224.0 * (color.br - dot(LUMA, color)) / vec2(1.8556, 1.5748)) / 255.0;
}

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  int x = at.x * 4;
  if (at.y < uRows) {
    outBytes = vec4(luma(x, at.y), luma(x + 1, at.y), luma(x + 2, at.y), luma(x + 3, at.y));
  } else {
    int y = (at.y - uRows) * 2;
    outBytes = vec4(chroma(x, y), chroma(x + 2, y));
  }
}`;

/**
 * Converte o desenho para NV12 em BT.709 de faixa limitada. Sem isto a conversão fica
 * a cargo do navegador, que pode usar faixa completa sem avisar no H.264; o vídeo
 * então toca com contraste exagerado.
 *
 * @param {number} width largura do quadro, múltipla de 4; o que passar da imagem repete a borda
 * @param {number} height par
 */
function createNv12Converter(width, height) {
  const columns = width / 4;
  const canvas = new OffscreenCanvas(columns, height * 1.5);
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false });
  if (!gl) throw new Error('O navegador não conseguiu preparar a conversão de cores. Feche outras abas e tente de novo.');

  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, NV12_VERTEX], [gl.FRAGMENT_SHADER, NV12_FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, 'uRows'), height);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  const bytes = new Uint8Array(width * height * 1.5);
  return {
    /** @returns {VideoFrame} a ser fechado por quem chama */
    convert(source, timing) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, columns, height * 1.5, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      const error = gl.getError();
      if (gl.isContextLost()) throw new Error(GPU_RESET_MESSAGE);
      if (error !== gl.NO_ERROR) throw new Error(`A conversão de cores do vídeo falhou (código ${error}).`);
      return new VideoFrame(bytes, {
        ...timing,
        format: 'NV12',
        codedWidth: width,
        codedHeight: height,
        colorSpace: COLOR_SPACE,
      });
    },
    // Os navegadores limitam os contextos abertos; não espera a coleta de lixo.
    dispose: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
  };
}

/**
 * @param {number} width
 * @param {number} height
 * @returns {Promise<VideoEncoderConfig | null>} com o tamanho em blocos inteiros;
 *   `null` se o navegador não gera H.264 neste tamanho
 */
export async function videoSupport(width, height) {
  if (typeof VideoEncoder === 'undefined') return null;
  for (const hardwareAcceleration of ACCELERATIONS) {
    for (const codec of CODECS) {
      /** @type {VideoEncoderConfig} */
      const config = {
        codec,
        width: Math.ceil(width / BLOCK) * BLOCK,
        height: Math.ceil(height / BLOCK) * BLOCK,
        bitrate: BITRATE,
        framerate: DEFAULT_FPS,
        hardwareAcceleration,
        latencyMode: 'quality', // no modo "realtime" o codificador pode descartar quadros
        avc: { format: 'avc' },
      };
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    }
  }
  return null;
}

const encodingError = (cause) => (
  new Error('O navegador não conseguiu codificar o vídeo. Tente de novo com o Chrome ou o Edge atualizado.', { cause })
);

const nextEvent = (target, type) => new Promise((resolve) => {
  target.addEventListener(type, resolve, { once: true });
});

/**
 * Exporta um ciclo completo: o quadro `i` tem fase `i / frames`.
 * Não usa `requestAnimationFrame` nem temporizadores, que param ou atrasam com a
 * aba em segundo plano.
 *
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas já no tamanho `width` x `height`
 * @param {(phase: number) => void} options.renderFrame desenha em `canvas`
 * @param {number} options.width
 * @param {number} options.height
 * @param {number} [options.fps] inteiro
 * @param {number} [options.frames]
 * @param {AbortSignal} [options.signal]
 * @param {(fraction: number) => void} [options.onProgress] de 0 a 1; 1 só com o vídeo pronto
 * @returns {Promise<Blob>} rejeita com `AbortError` se for cancelada
 */
export async function exportVideo({
  canvas, renderFrame, width, height, fps = DEFAULT_FPS, frames = 480, signal, onProgress,
}) {
  // Cancelamento e falhas chegam por eventos; `orStop` faz qualquer espera terminar com eles.
  const stop = Promise.withResolvers();
  stop.promise.catch(() => {}); // pode falhar quando ninguém está esperando
  const orStop = (promise) => Promise.race([stop.promise, promise]);

  const cancel = () => stop.reject(new DOMException('Exportação cancelada.', 'AbortError'));
  const contextLost = () => stop.reject(new Error(GPU_RESET_MESSAGE));
  signal?.addEventListener('abort', cancel);
  canvas.addEventListener('webglcontextlost', contextLost);
  if (signal?.aborted) cancel();

  // Uma mensagem por quadro devolve o controle à página, para cliques e progresso.
  const channel = new MessageChannel();
  channel.port1.start();
  const yieldToPage = () => {
    const received = nextEvent(channel.port1, 'message');
    channel.port2.postMessage(null);
    return received;
  };

  const timestampOf = (index) => Math.round((index * 1e6) / fps);
  const phaseOf = (index) => (((index % frames) + frames) % frames) / frames;
  const total = WARMUP_FRAMES + frames;
  const chunks = [];
  let received = 0;
  let decoderConfig;
  let converter;
  let encoder;
  try {
    const config = await orStop(videoSupport(width, height));
    if (!config) {
      throw new Error('Este navegador não gera vídeo H.264 neste tamanho. Use o Chrome ou o Edge atualizado.');
    }

    // Codifica blocos inteiros com a borda repetida e recorta na configuração. Se o
    // codificador completasse os blocos, a cor dele vazaria para a borda ao tocar.
    converter = createNv12Converter(config.width, config.height);
    encoder = new VideoEncoder({
      output(chunk, metadata) {
        if (chunk.timestamp !== timestampOf(received)) {
          stop.reject(new Error('O navegador entregou os quadros fora de ordem e o vídeo não foi gerado. Use o Chrome ou o Edge atualizado.'));
          return;
        }
        received += 1;
        decoderConfig ??= metadata?.decoderConfig;
        if (received <= WARMUP_FRAMES) return;
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        chunks.push({ data, key: chunk.type === 'key' });
      },
      error(cause) {
        stop.reject(encodingError(cause));
      },
    });
    encoder.configure({ ...config, framerate: fps });

    for (let i = 0; i < total; i += 1) {
      renderFrame(phaseOf(i - WARMUP_FRAMES));
      // O evento de perda só chega depois; sem esta checagem entraria um quadro vazio.
      if (canvas.getContext('webgl2')?.isContextLost()) contextLost();
      if (canvas.width !== width || canvas.height !== height) {
        throw new Error(`O desenho está em ${canvas.width}x${canvas.height}, mas o vídeo é ${width}x${height}.`);
      }
      await orStop();

      const frame = converter.convert(canvas, {
        timestamp: timestampOf(i),
        duration: timestampOf(i + 1) - timestampOf(i),
      });
      try {
        encoder.encode(frame, { keyFrame: i % KEYFRAME_INTERVAL === 0 });
      } finally {
        frame.close();
      }

      await orStop(yieldToPage());
      while (encoder.encodeQueueSize >= MAX_QUEUE) await orStop(nextEvent(encoder, 'dequeue'));
      onProgress?.(received / total);
    }
    // Sozinho, o `flush` falha com um AbortError, que passaria por cancelamento.
    await orStop(encoder.flush().catch((cause) => { throw encodingError(cause); }));

    if (received !== total) {
      throw new Error(`O navegador gerou ${received} de ${total} quadros. O vídeo não foi gerado.`);
    }
    if (!chunks[0].key) {
      throw new Error('O navegador não criou o quadro inicial completo. O vídeo não foi gerado.');
    }
    if (!decoderConfig?.description) {
      throw new Error('O navegador não informou a configuração do vídeo. O vídeo não foi gerado.');
    }
    const { description, colorSpace } = decoderConfig;
    const avcC = ArrayBuffer.isView(description)
      ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
      : new Uint8Array(description);
    const cropped = config.width !== width || config.height !== height;
    // Um SPS dentro dos quadros valeria no lugar do recortado e mostraria a borda extra.
    if (cropped && chunks.some(({ data }) => hasSps(data, avcC))) {
      throw new Error('O navegador repetiu a configuração dentro do vídeo, sem o recorte. O vídeo não foi gerado.');
    }
    const file = muxMp4({
      width,
      height,
      fps,
      avcC: cropAvcC(avcC, config.width - width, config.height - height),
      colorSpace,
      chunks,
    });
    onProgress?.(1);
    return new Blob([file], { type: 'video/mp4' });
  } finally {
    signal?.removeEventListener('abort', cancel);
    canvas.removeEventListener('webglcontextlost', contextLost);
    channel.port1.close();
    converter?.dispose();
    if (encoder && encoder.state !== 'closed') encoder.close();
  }
}
