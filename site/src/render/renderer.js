/**
 * Desenha um tema em WebGL2. A prévia e a exportação usam este mesmo caminho.
 *
 * @typedef {import('../settings.js').ThemeSettings} ThemeSettings
 * @typedef {import('../themes/index.js').Theme} Theme
 *
 * @typedef {object} Renderer
 * @property {(width: number, height: number) => void} resize
 * @property {(theme: Pick<Theme, 'id' | 'fragment'>, settings: ThemeSettings, phase: number) => void} render
 *   não faz nada enquanto o contexto estiver perdido
 * @property {() => Uint8Array} readPixels RGBA, da linha de baixo para a de cima
 * @property {() => void} dispose
 */

import { FRAGMENT_PRELUDE } from './glsl.js';

/** Um triângulo que cobre a tela toda, sem buffers. */
const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;

const UNIFORMS = ['uResolution', 'uPhase', 'uColors', 'uIntensity', 'uTexture', 'uDarken', 'uSeed'];

export class WebGLUnavailableError extends Error {
  constructor() {
    super('WebGL2 não está disponível neste navegador.');
    this.name = 'WebGLUnavailableError';
  }
}

/** Cores `#rrggbb` em componentes lineares, de 0 a 1. */
function linearColors(colors) {
  return colors.flatMap((hex) => [1, 3, 5].map((start) => {
    const c = parseInt(hex.slice(start, start + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }));
}

/**
 * Posição no ciclo, de 0 (inclusive) a 1 (exclusive). Como a velocidade é inteira,
 * as fases 0 e 1 dão exatamente o mesmo valor, e portanto os mesmos pixels.
 */
function cyclePosition(phase, speed) {
  const cycles = phase * speed;
  return cycles - Math.floor(cycles);
}

/**
 * O desenho é preservado (`preserveDrawingBuffer`), então `readPixels`, `toBlob`,
 * `drawImage` e `VideoFrame` podem ser usados a qualquer momento após `render`.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {{onLost?: () => void, onRestored?: () => void}} [callbacks]
 *   após `onRestored`, chame `render` de novo
 * @returns {Renderer}
 * @throws {WebGLUnavailableError}
 */
export function createRenderer(canvas, { onLost, onRestored } = {}) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  if (!gl) throw new WebGLUnavailableError();

  /** @type {Map<string, {program: WebGLProgram, uniforms: Record<string, WebGLUniformLocation | null>}>} */
  const programs = new Map();

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  }

  /** Programa do tema, ou `null` se o contexto se perder durante a compilação. */
  function programFor({ id, fragment }) {
    const cached = programs.get(fragment);
    if (cached) return cached;

    const shaders = [
      compile(gl.VERTEX_SHADER, VERTEX),
      compile(gl.FRAGMENT_SHADER, FRAGMENT_PRELUDE + fragment),
    ];
    const program = gl.createProgram();
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
    const linked = gl.getProgramParameter(program, gl.LINK_STATUS);
    const log = linked ? '' : shaders.map((shader) => gl.getShaderInfoLog(shader)).join('') || gl.getProgramInfoLog(program);
    for (const shader of shaders) gl.deleteShader(shader);
    if (!linked) {
      gl.deleteProgram(program);
      if (gl.isContextLost()) return null;
      throw new Error(`Shader do tema "${id}" não compilou: ${log}`);
    }

    const entry = {
      program,
      uniforms: Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])),
    };
    programs.set(fragment, entry);
    return entry;
  }

  function handleLost(event) {
    event.preventDefault(); // sem isto o navegador não restaura o contexto
    programs.clear();
    onLost?.();
  }
  const handleRestored = () => onRestored?.();
  canvas.addEventListener('webglcontextlost', handleLost);
  canvas.addEventListener('webglcontextrestored', handleRestored);

  return {
    resize(width, height) {
      // Atribuir o tamanho limpa o desenho, mesmo que ele não mude.
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
    },

    render(theme, settings, phase) {
      if (gl.isContextLost()) return;
      const entry = programFor(theme);
      if (!entry) return;
      const { program, uniforms } = entry;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(program);
      gl.uniform2f(uniforms.uResolution, canvas.width, canvas.height);
      gl.uniform1f(uniforms.uPhase, cyclePosition(phase, settings.speed));
      gl.uniform3fv(uniforms.uColors, linearColors(settings.colors));
      gl.uniform1f(uniforms.uIntensity, settings.intensity / 100);
      gl.uniform1f(uniforms.uTexture, settings.texture / 100);
      gl.uniform1f(uniforms.uDarken, settings.darken / 100);
      gl.uniform1ui(uniforms.uSeed, settings.seed);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },

    readPixels() {
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    },

    dispose() {
      canvas.removeEventListener('webglcontextlost', handleLost);
      canvas.removeEventListener('webglcontextrestored', handleRestored);
      for (const { program } of programs.values()) gl.deleteProgram(program);
      programs.clear();
    },
  };
}
