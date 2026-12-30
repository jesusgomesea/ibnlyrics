/** Papel: folha colorida, amassada e gasta, sob uma luz rasante que passeia. */

const PALETTES = [
  ['#2a0d0a', '#b8402a', '#f3c9a0'],
  ['#0a1626', '#2c5f95', '#cfdde6'],
  ['#1c1405', '#a8741b', '#f4dfae'],
  ['#1d0c1c', '#85406f', '#eccbd0'],
];
const PALETTE_NAMES = ['Telha', 'Anil', 'Mostarda', 'Ameixa'];

const fragment = /* glsl */ `
// Medidas em frações do menor lado do quadro.
const float FOLD_WIDTH = 0.0035;  // meia largura do vinco
const float RUBBED = 0.045;       // faixa gasta junto à borda

// Inclinação do papel (xy) e desgaste do vinco (z).
vec3 fold(vec2 p, vec2 at, vec2 normal, float height, float wobble) {
  float d = dot(p - at, normal) + wobble;
  float bend = d / sqrt(d * d + FOLD_WIDTH * FOLD_WIDTH);
  return vec3(normal * bend * height * exp(-abs(d) * 4.0), exp(-d * d / (FOLD_WIDTH * FOLD_WIDTH)));
}

// Amassado: facetas planas, cada uma com inclinação própria (xy), e as arestas
// entre elas (z, 1 no meio da aresta). sharp estreita as arestas.
vec3 crumple(vec2 p, float sharp, int salt) {
  vec2 cell = floor(p);
  float nearest = 9.0;
  float dist[9];
  vec2 tilt[9];
  for (int i = 0; i < 9; i++) {
    vec2 id = cell + vec2(i % 3 - 1, i / 3 - 1);
    vec3 h = hash3(ivec2(id), salt);
    vec3 t = hash3(ivec2(id), salt + 1);
    vec2 v = p - id - h.xy;
    // Um peso por faceta varia os tamanhos.
    dist[i] = dot(v, v) - 0.30 * h.z;
    // Cada faceta é um pouco abaulada: a luz muda dentro dela.
    tilt[i] = t.xy * 2.0 - 1.0 + (t.z * 2.2 - 0.6) * v;
    nearest = min(nearest, dist[i]);
  }
  vec2 slope = vec2(0.0);
  float sum = 0.0;
  for (int i = 0; i < 9; i++) {
    float w = exp((nearest - dist[i]) * sharp);
    slope += w * tilt[i];
    sum += w;
  }
  float crest = min(2.0 - 2.0 / sum, 1.0);
  return vec3(slope / sum, crest * crest * crest);
}

// Fibras soltas na massa do papel: no máximo uma por célula, inteira dentro dela.
float fibres(vec2 p, float scale, int salt, float px) {
  p *= scale;
  ivec2 cell = ivec2(floor(p));
  vec3 a = hash3(cell, salt);
  vec3 b = hash3(cell, salt + 1);
  if (a.x > 0.62) return 0.0;
  vec2 v = p - floor(p) - 0.5 - 0.16 * (b.xy * 2.0 - 1.0);
  float angle = TAU * a.y;
  v = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * v;
  float halfLength = mix(0.12, 0.33, a.z);
  float t = v.x / halfLength;
  float bend = (b.z - 0.5) * 0.34 * (t * t - 0.4) + 0.025 * sin(t * 5.0 + TAU * b.x);
  float dist = abs(v.y - bend * halfLength * 2.0) / scale;
  float w = mix(0.0005, 0.0011, b.y);
  float soft = max(w, 0.9 * px);
  return (1.0 - smoothstep(0.4 * soft, 1.4 * soft, dist)) * (w / soft)
    * (1.0 - smoothstep(0.6, 1.0, abs(t))) * (0.4 + 0.6 * b.z);
}

// Grão da folha: diferença do relevo na direção da luz.
float grain(vec2 p, vec2 toLight) {
  const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  float sum = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 3; i++) {
    p = turn * p * 2.37 + 5.7;
    toLight = turn * toLight * 2.37;
    sum += amplitude * (loopNoise(p, 0.0) - loopNoise(p + toLight, 0.0));
    amplitude *= 0.62;
  }
  return sum;
}

void main() {
  float shortSide = min(uResolution.x, uResolution.y);
  float px = 1.0 / shortSide;
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / shortSide;
  vec2 halfFrame = 0.5 * uResolution / shortSide;
  float wave = sin(TAU * uPhase);
  float wave2 = cos(TAU * uPhase);

  // Luz rasante de um lado sorteado, sempre de cima; ela gira e passeia de leve.
  vec3 luck = hash3(ivec2(0), 1);
  float side = luck.x < 0.5 ? -1.0 : 1.0;
  float azimuth = mix(0.45, 0.85, luck.y) + 0.30 * wave;
  vec2 toLight = vec2(side * cos(azimuth), sin(azimuth));
  vec2 lamp = halfFrame * vec2(side * (0.72 + 0.16 * wave2), 0.62 + 0.16 * wave);
  vec2 spread = mix(vec2(0.62), halfFrame, 0.70);
  vec2 toLamp = (p - lamp) / spread;
  float pool = exp(-0.75 * dot(toLamp, toLamp));

  // A folha desliza quase nada e ondula inteira.
  vec2 s = p + 0.006 * vec2(wave2, wave);
  vec3 swell = loopNoiseSlope(s * 1.1 + 5.0, uPhase);
  vec2 m = s * 2.3 + 0.25 * swell.x + 21.0;
  float mottle = 0.52 * loopNoise(m, uPhase) + 0.30 * loopNoise(m * 2.3 + 9.0, uPhase);
  float stain = loopNoise(s * 7.0 + 3.0, 0.0);
  float speck = loopNoise(s * 46.0, 0.0) * 0.6 + loopNoise(s * 97.0 + 7.0, 0.0) * 0.4;

  // Amassa mais longe da letra.
  vec2 q = abs(uv * 2.0 - 1.0);
  float outside = smoothstep(0.45, 1.05, sqrt(length(q * q)));
  float force = mix(0.45, 1.25, outside) * mix(0.35, 1.35, uIntensity);

  vec2 warped = s + 0.012 * vec2(stain, loopNoise(s * 6.0 + 31.0, 0.0));
  vec3 big = crumple(warped * mat2(0.9, 0.44, -0.44, 0.9) * vec2(1.5, 2.1), 70.0, 30);
  vec3 small = crumple(warped * mat2(0.6, -0.8, 0.8, 0.6) * vec2(4.6, 3.6), 34.0, 40);
  float patches = smoothstep(-0.25, 0.45, loopNoise(s * 1.7 + 60.0, 0.0));

  // Vincos de quem dobrou a folha, um em cada sentido.
  vec3 f = hash3(ivec2(1), 2);
  float lean = 0.05 * (f.z - 0.5);
  vec2 at = halfFrame * vec2(mix(0.34, 0.60, f.x) * (f.z < 0.5 ? 1.0 : -1.0), mix(0.40, 0.62, f.y) * (luck.z < 0.5 ? 1.0 : -1.0));
  vec3 foldA = fold(s, at, normalize(vec2(1.0, lean)), 0.55, 0.004 * stain);
  vec3 foldB = fold(s, at, normalize(vec2(-lean, 1.0)), -0.50, 0.004 * stain);

  vec2 slope = 0.10 * swell.yz + force * (0.34 * big.xy + 0.30 * patches * small.xy)
    + mix(0.5, 1.0, uIntensity) * (foldA.xy + foldB.xy);
  float relief = dot(slope, toLight);
  float light = 0.62 + 0.85 * relief + 0.10 * force * (big.z + patches * small.z);
  light = 0.10 + 0.9 * max(light + sqrt(light * light + 0.02), 0.0) * 0.5;
  light *= 0.22 + 1.25 * pool;

  // A tinta sai onde a folha dobra e onde a mão passa: bordas, vincos e arestas.
  vec2 rim = halfFrame - abs(p);
  float edge = min(rim.x, rim.y);
  // Cada trecho da borda gastou um tanto; os cantos, mais.
  float handled = 0.5 + 0.5 * (1.0 - patches);
  float wear = handled * (0.95 * exp(-edge / RUBBED) + 0.45 * exp(-(rim.x + rim.y) / (2.0 * RUBBED)));
  wear += 0.72 * max(foldA.z, foldB.z) + force * (0.50 * big.z + 0.42 * patches * small.z);
  float worn = smoothstep(0.35, 1.05, wear * (1.0 + 0.55 * stain) + 0.55 * speck * smoothstep(0.02, 0.4, wear));
  worn *= mix(0.35, 0.85, uTexture);

  vec3 pigment = mix(uColors[1], uColors[0], clamp(0.30 - 0.55 * mottle - 0.18 * stain, 0.0, 0.85));
  pigment *= 1.0 + 0.16 * speck * uTexture;
  vec3 paper = mix(pigment, mix(uColors[1], uColors[2], 0.72), 0.75 * worn);

  float pale = fibres(s, 13.0, 50, px) + fibres(s * mat2(0.8, 0.6, -0.6, 0.8) + 3.3, 19.0, 52, px);
  float dark = fibres(s * mat2(0.6, -0.8, 0.8, 0.6) + 7.7, 15.0, 54, px);
  float shown = mix(0.25, 1.3, uTexture);
  paper = mix(paper, uColors[2], 0.42 * min(pale * shown, 1.0));
  paper *= 1.0 - 0.45 * min(dark * shown, 1.0);

  light *= 1.0 + 1.7 * uTexture * grain(s * 17.0, toLight * 0.04);
  vec3 color = paper * light * mix(0.75, 1.15, uIntensity);

  // Teto suave de luminância na área da letra, para qualquer sorteio.
  float ceiling = mix(0.25, 1.0, smoothstep(0.62, 1.0, sqrt(length(q * q))));
  float level = dot(color, vec3(0.2126, 0.7152, 0.0722)) / ceiling;
  level *= level;
  color /= sqrt(sqrt(1.0 + level * level));
  outColor = vec4(finish(color, uv), 1.0);
}
`;

/** @type {import('./index.js').Theme} */
export const papel = {
  id: 'papel',
  name: 'Papel',
  palettes: PALETTES,
  paletteNames: PALETTE_NAMES,
  defaults: {
    palette: 0,
    colors: [...PALETTES[0]],
    speed: 1,
    intensity: 60,
    texture: 50,
    darken: 45,
    seed: 7,
  },
  fragment,
};
