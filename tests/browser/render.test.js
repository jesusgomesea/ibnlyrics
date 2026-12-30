import { THEMES } from '/src/themes/index.js';
import { createRenderer, WebGLUnavailableError } from '/src/render/renderer.js';
import { centerContrast } from '/src/legibility.js';

const FRAMES = 480;
const WIDE = [480, 270];
/** Um brilho pode atravessar o centro por uma pequena parte do ciclo. */
const LOOP_PHASES = 32;
/** A 80 já deixou um reflexo entrar na área da letra. */
const SEEDS = [3, 11, 47, 80, 0xffffffff];
const FORMATS = { '16:9': WIDE, '3:1': [480, 160], '1:3': [160, 480] };

/** Tamanhos em que o centro de um pixel já caiu no centro exato de uma forma. */
const DEAD_PIXEL_SIZES = [[750, 250], [250, 750], [1750, 750], [850, 450]];

function averageDifference(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

function luminanceDeviation(pixels) {
  const count = pixels.length / 4;
  let sum = 0;
  let squares = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const y = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
    sum += y;
    squares += y * y;
  }
  return Math.sqrt(squares / count - (sum / count) ** 2);
}

/** Pixels totalmente pretos cercados de vizinhos claros, como "x,y". */
function deadPixels(pixels, width, height) {
  const peak = (x, y) => {
    const i = (y * width + x) * 4;
    return Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
  };
  const dead = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if (peak(x, y) > 0) continue;
      const neighbours = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].flatMap((dx) => (dx || dy ? [peak(x + dx, y + dy)] : [])));
      if (Math.min(...neighbours) > 60) dead.push(`${x},${y}`);
    }
  }
  return dead;
}

export default function register({ test, assert }) {
  const canvas = document.createElement('canvas');
  const events = [];
  let restored;
  const renderer = createRenderer(canvas, {
    onLost: () => events.push('lost'),
    onRestored: () => { events.push('restored'); restored?.(); },
  });

  const draw = (theme, settings, phase, [width, height] = WIDE) => {
    renderer.resize(width, height);
    renderer.render(theme, settings, phase);
    return renderer.readPixels();
  };
  const worstOfLoop = (theme, settings, size) => {
    let worst = { contrast: Infinity, phase: 0 };
    for (let i = 0; i < LOOP_PHASES; i += 1) {
      const phase = i / LOOP_PHASES;
      const contrast = centerContrast(draw(theme, settings, phase, size), ...size);
      if (contrast < worst.contrast) worst = { contrast, phase };
    }
    return worst;
  };
  const assertSame = (a, b, message) => {
    assert.equal(a.length, b.length, message);
    assert.equal(averageDifference(a, b), 0, message);
  };

  for (const theme of THEMES) {
    const { defaults } = theme;

    test(`${theme.id}: repete`, () => {
      for (const speed of [1, 2, 3]) {
        const settings = { ...defaults, speed };
        assertSame(draw(theme, settings, 0), draw(theme, settings, 1), `velocidade ${speed}`);
      }
    });

    // Sem textura não há granulação temporal, que esconderia um salto do desenho.
    for (const [label, texture] of [['padrão', defaults.texture], ['sem granulação', 0]]) {
      test(`${theme.id}: sem emenda (${label})`, () => {
        const settings = { ...defaults, speed: 1, texture };
        const step = (frame) => averageDifference(
          draw(theme, settings, frame / FRAMES),
          draw(theme, settings, ((frame + 1) % FRAMES) / FRAMES),
        );
        const neighbours = Array.from({ length: 24 }, (_, i) => step(i * 20));
        const largest = Math.max(...neighbours);
        assert.ok(largest > 0, 'a animação está parada');
        const seam = step(FRAMES - 1);
        assert.ok(seam <= 1.5 * largest, `emenda ${seam}, maior entre vizinhos ${largest}`);
      });
    }

    // Compara todos os quadros vizinhos: um salto de um só quadro não escapa.
    for (const [format, size] of Object.entries(FORMATS)) {
      test(`${theme.id}: movimento contínuo (${format})`, () => {
        const settings = { ...defaults, speed: 1, texture: 0 };
        const first = draw(theme, settings, 0, size);
        let previous = first;
        const steps = Array.from({ length: FRAMES }, (_, i) => {
          const next = i + 1 < FRAMES ? draw(theme, settings, (i + 1) / FRAMES, size) : first;
          const step = averageDifference(previous, next);
          previous = next;
          return step;
        });
        const median = [...steps].sort((a, b) => a - b)[FRAMES / 2];
        const jumps = steps.flatMap((step, i) => (step > 2.5 * median ? [`${i} (${(step / median).toFixed(1)}x)`] : []));
        assert.ok(median > 0, 'a animação está parada');
        assert.equal(jumps.join(', '), '', 'saltos após os quadros');
      });
    }

    test(`${theme.id}: determinístico`, () => {
      const first = draw(theme, defaults, 0.3);
      draw(theme, defaults, 0.7);
      assertSame(first, draw(theme, defaults, 0.3), 'mesma entrada');
      // Sementes vizinhas no topo da faixa só diferem se nenhum bit se perder.
      const high = draw(theme, { ...defaults, seed: 0xffffffff }, 0.3);
      const next = draw(theme, { ...defaults, seed: 0xfffffffe }, 0.3);
      assert.ok(averageDifference(first, high) > 0, 'outra semente');
      assert.ok(averageDifference(high, next) > 0, 'sementes vizinhas');
    });

    test(`${theme.id}: legível`, () => {
      assert.equal(theme.palettes.length, 4);
      theme.palettes.forEach((colors, palette) => {
        for (const [format, size] of Object.entries(FORMATS)) {
          const { contrast, phase } = worstOfLoop(theme, { ...defaults, palette, colors }, size);
          assert.ok(contrast >= 4.5, `paleta ${palette}, ${format}, fase ${phase}: ${contrast.toFixed(2)}`);
        }
      });
    });

    test(`${theme.id}: legível em outros sorteios`, () => {
      for (const seed of SEEDS) {
        for (const [format, size] of Object.entries(FORMATS)) {
          const { contrast, phase } = worstOfLoop(theme, { ...defaults, seed }, size);
          assert.ok(contrast >= 4.5, `semente ${seed}, ${format}, fase ${phase}: ${contrast.toFixed(2)}`);
        }
      }
    });

    test(`${theme.id}: não está vazio`, () => {
      for (const [format, size] of Object.entries(FORMATS)) {
        const deviation = luminanceDeviation(draw(theme, defaults, 0, size));
        assert.ok(deviation > 2, `${format}: ${deviation}`);
      }
    });

    // Uma divisão por zero apaga um só pixel, sempre no mesmo lugar: parece um LED queimado.
    test(`${theme.id}: sem pixel apagado`, () => {
      for (const [width, height] of DEAD_PIXEL_SIZES) {
        const pixels = draw(theme, defaults, 0, [width, height]);
        assert.equal(deadPixels(pixels, width, height).join('; '), '', `${width}x${height}`);
      }
    });

    test(`${theme.id}: perda de contexto`, async () => {
      const before = draw(theme, defaults, 0.25);
      events.length = 0;
      const extension = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
      const wasRestored = new Promise((resolve) => { restored = resolve; });
      const wasLost = new Promise((resolve) => canvas.addEventListener('webglcontextlost', resolve, { once: true }));
      extension.loseContext();
      await wasLost;
      assert.equal(events.join(), 'lost');
      renderer.render(theme, defaults, 0.25); // não lança enquanto está perdido
      await new Promise((resolve) => { setTimeout(resolve); }); // restaurar só vale após o evento
      extension.restoreContext();
      await wasRestored;
      assert.equal(events.join(), 'lost,restored');
      assertSame(before, draw(theme, defaults, 0.25), 'imagem após restaurar');
    });
  }

  test('desenho disponível para toBlob depois da tarefa', async () => {
    draw(THEMES[0], THEMES[0].defaults, 0);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    const copy = document.createElement('canvas').getContext('2d');
    copy.canvas.width = WIDE[0];
    copy.canvas.height = WIDE[1];
    copy.drawImage(canvas, 0, 0);
    assert.ok(luminanceDeviation(copy.getImageData(0, 0, ...WIDE).data) > 2);
  });

  test('hdri tem luzes acima de 1 e toneMap as traz para a faixa', () => {
    const probe = (expression) => ({
      id: 'sonda',
      fragment: `void main() {
        vec2 uv = gl_FragCoord.xy / uResolution;
        float a = uv.x * TAU, y = uv.y * 2.0 - 1.0;
        vec3 light = hdri(vec3(sqrt(1.0 - y * y) * vec2(cos(a), sin(a)), y).xzy);
        outColor = vec4(${expression}, 1.0);
      }`,
    });
    const { defaults } = THEMES[0];
    const bright = draw(probe('step(1.0, vec3(max(light.r, max(light.g, light.b))))'), defaults, 0);
    const share = bright.filter((value, i) => i % 4 === 0 && value === 255).length / (bright.length / 4);
    assert.ok(share > 0.005 && share < 0.4, `área acima de 1: ${share}`);
    const clipped = draw(probe('step(1.0, vec3(max(toneMap(light).r, max(toneMap(light).g, toneMap(light).b))))'), defaults, 0);
    assert.equal(clipped.filter((value, i) => i % 4 === 0 && value === 255).length, 0, 'pixels estourados');
  });

  test('sem WebGL2 lança WebGLUnavailableError', () => {
    const taken = document.createElement('canvas');
    taken.getContext('2d');
    let error;
    try {
      createRenderer(taken);
    } catch (caught) {
      error = caught;
    }
    assert.ok(error instanceof WebGLUnavailableError, String(error));
  });

  test('erro de shader informa o tema', () => {
    let error;
    try {
      draw({ id: 'quebrado', fragment: 'void main() { oops }' }, THEMES[0].defaults, 0);
    } catch (caught) {
      error = caught;
    }
    assert.ok(/quebrado/.test(error?.message), String(error));
  });
}
