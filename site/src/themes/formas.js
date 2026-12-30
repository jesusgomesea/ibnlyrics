/** Formas: recortes de papel sobrepostos, entrando pelas bordas do quadro. */

const PALETTES = [
  ['#0f1829', '#d5503a', '#f4cda4'],
  ['#0d1a15', '#4f7d4c', '#e6b64c'],
  ['#1b0f22', '#8a3f78', '#f2a78c'],
  ['#121417', '#5d6a78', '#ddd8cc'],
];
const PALETTE_NAMES = ['Coral', 'Musgo', 'Ameixa', 'Grafite'];

const fragment = /* glsl */ `
// Medidas em frações do menor lado do quadro.
const float NECK = 0.10;         // raio do encontro das duas margens de um recorte
const float RIM = 0.0022;        // largura da aresta cortada
const vec2 TO_LIGHT = vec2(-0.60, 0.80);

const int SHEETS = 6;
const int LOBES = 9;

// Folha de papel, de trás para a frente.
struct Sheet {
  vec2 corner;  // canto de onde ela entra
  vec4 span;    // largura e altura junto ao canto, e onde cada margem termina
  vec3 color;
  float wave;   // tamanho das ondas do contorno
  float lift;   // altura sobre a folha de baixo: abre a sombra
  float shore;  // folga até a área da letra
};

// Une (neck > 0) ou intersecta (neck < 0) duas formas sem quina. Distância em x,
// positiva dentro, e gradiente em yz.
vec3 blend(vec3 a, vec3 b, float neck) {
  float m = max(a.x / neck, b.x / neck);
  vec2 w = exp(vec2(a.x, b.x) / neck - m);
  float sum = w.x + w.y;
  return vec3(neck * (m + log(sum)), (a.yz * w.x + b.yz * w.y) / sum);
}

// Lado do canto da reta que corta os eixos em cut.
vec3 margin(vec2 t, vec2 cut) {
  vec2 n = 1.0 / cut;
  float size = length(n);
  return vec3((1.0 - dot(t, n)) / size, -n / size);
}

// Distância para fora de um oval que contém a área da letra (0.6 x 0.4 do quadro).
vec3 shore(vec2 p, vec2 size) {
  vec2 k = abs(p) / size + 1e-4;
  vec2 k2 = k * k;
  float g = sqrt(length(k2));
  vec2 slope = k * k2 / (g * g * g * size) * vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
  float steep = length(slope);
  return vec3((g - 1.0) / steep, slope / steep);
}

// Balanço do contorno: vai e volta, sem perder o desenho do recorte.
float sway(float shift) {
  return 0.10 * mix(0.5, 1.3, uIntensity) * sin(TAU * (uPhase + shift));
}

vec3 sheetAt(int i, Sheet s, vec2 p, vec2 frame) {
  vec3 luck = hash3(ivec2(i, 0), 50);
  vec2 t = frame - s.corner * p;
  vec4 span = s.span * frame.xyxy * (1.0 + 0.10 * (luck.xyzx - 0.5));
  vec3 d = blend(margin(t, vec2(span.x, span.w)), margin(t, vec2(span.z, span.y)), NECK);
  d.yz *= -s.corner;

  const float SCALE = 1.7;
  vec3 n = loopNoiseSlope(p * SCALE + 19.7 * float(i) + 7.0 * luck.xy, sway(luck.z));
  d += s.wave * vec3(n.x, SCALE * n.yz);
  d = blend(d, shore(p, frame * vec2(0.70, 0.53) + s.shore), -0.05);
  return d;
}

// Galho recortado à tesoura: uma haste curva com lóbulos redondos dos dois lados.
// Nasce em root e cresce na direção de grow.
vec3 frondAt(vec2 p, vec2 root, vec2 grow, float size) {
  vec2 q = (p - root) * grow / size;
  if (length(q - vec2(-0.05, 0.45)) > 0.80) return vec3(-1.0, 0.0, 1.0);
  const float SOFT = 0.022;
  float sum = 0.0;
  vec2 slope = vec2(0.0);
  float bow = -0.17 + 0.35 * sway(0.3);
  for (int i = 0; i < LOBES; i++) {
    // O último lóbulo é a ponta da haste; os outros se alternam.
    float at = float(i) / float(LOBES - 1);
    float side = (i & 1) == 0 ? 1.0 : -1.0;
    float open = i == LOBES - 1 ? 0.0 : mix(1.20, 0.75, at) + 0.9 * sway(0.11 * float(i));
    vec2 from = vec2(bow * at * at, 0.80 * at);
    // Direção do lóbulo, medida a partir da haste naquele ponto.
    vec2 stem = normalize(vec2(2.0 * bow * at, 0.80));
    vec2 axis = mix(0.25, 0.11, at * at) * (cos(open) * stem + side * sin(open) * vec2(stem.y, -stem.x));
    vec2 v = q - from;
    v -= axis * clamp(dot(v, axis) / dot(axis, axis), 0.0, 1.0);
    float dist = length(v) + 1e-5;
    float w = exp((mix(0.050, 0.036, at) - dist) / SOFT);
    sum += w;
    slope -= w * v / dist;
    // Trecho da haste até o próximo lóbulo.
    float next = min(at + 1.0 / float(LOBES - 1), 1.0);
    axis = vec2(bow * next * next, 0.80 * next) - from;
    v = q - from;
    v -= axis * clamp(dot(v, axis) / (dot(axis, axis) + 1e-6), 0.0, 1.0);
    dist = length(v) + 1e-5;
    w = exp((0.022 - dist) / SOFT);
    sum += w;
    slope -= w * v / dist;
  }
  return vec3(size * SOFT * log(sum), slope / sum * grow);
}

// Seixo de papel: um oval torto.
vec3 pebbleAt(vec2 p, vec2 center, vec2 radius) {
  vec3 n = loopNoiseSlope(p * 2.6 + 88.0, sway(0.6));
  vec2 k = (p - center) / radius;
  float g = length(k) + 1e-4;
  vec2 slope = k / (g * radius);
  // No centro exato a inclinação é zero; em qualquer outro ponto passa de 5.
  float steep = max(length(slope), 1.0);
  return vec3((1.0 - g) / steep, -slope / steep) + 0.07 * vec3(n.x, 2.6 * n.yz);
}

// Fibras e grão do papel, parados: relevo iluminado de lado.
float paperRelief(vec2 p) {
  const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 toLight = TO_LIGHT * 0.0022;
  float sum = 0.0;
  float amplitude = 0.6;
  p *= 38.0;
  toLight *= 38.0;
  for (int i = 0; i < 3; i++) {
    sum += amplitude * (loopNoise(p, 0.0) - loopNoise(p + toLight, 0.0));
    p = turn * p * vec2(2.1, 2.9) + 5.7;
    toLight = turn * toLight * vec2(2.1, 2.9);
    amplitude *= 0.62;
  }
  return sum;
}

// Pousa um recorte sobre o que já está na mesa, com sombra, curvatura e aresta.
void lay(inout vec3 color, inout float grain, float id, vec3 d, vec3 paper, float lift, float glow, float px) {
  float steep = max(length(d.yz), 0.2);
  float depth = d.x / steep;
  float toward = dot(d.yz / steep, TO_LIGHT);

  // Sombra: um contato curto e uma penumbra larga, deslocados contra a luz.
  float wide = 0.60 * smoothstep(-0.055 * lift, 0.030, depth + 0.030 * lift * toward);
  float close = 0.55 * smoothstep(-0.011, 0.004, depth + 0.006 * toward);
  color *= (1.0 - wide) * (1.0 - close);

  // A folha se curva de leve perto do corte, e a aresta pega luz do lado dela.
  float bend = exp(-max(depth, 0.0) / 0.035);
  float rim = 1.0 - smoothstep(RIM, RIM + 1.5 * px, depth);
  float light = (0.82 + 0.42 * glow - 0.13 * bend * toward) * (1.0 - 0.35 * rim * toward);
  color = mix(color, paper * light, smoothstep(-0.75 * px, 0.75 * px, depth));
  if (depth > 0.0) grain = id;
}

void main() {
  float shortSide = min(uResolution.x, uResolution.y);
  float px = 1.0 / shortSide;
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / shortSide;
  vec2 frame = 0.5 * uResolution / shortSide;

  vec3 ground = uColors[0];
  vec3 body = uColors[1];
  vec3 accent = uColors[2];
  vec3 night = ground * 1.9 + 0.012 * body;
  vec3 deep = mix(ground, body, 0.30);
  vec3 blush = mix(accent, body, 0.38);

  // O sorteio espelha a composição; a luz continua vindo do alto à esquerda.
  // Uma pilha alta num canto, uma baixa no oposto; os outros dois ficam abertos.
  vec3 luck = hash3(ivec2(0), 1);
  vec2 big = vec2(luck.x < 0.5 ? -1.0 : 1.0, luck.y < 0.5 ? -1.0 : 1.0);
  Sheet sheets[SHEETS] = Sheet[SHEETS](
    Sheet(big, vec4(0.92, 0.76, 2.10, 1.45), night, 0.13, 1.1, 0.00),
    Sheet(-big, vec4(0.24, 0.50, 1.25, 0.90), night, 0.10, 0.8, 0.02),
    Sheet(big, vec4(0.70, 0.62, 1.70, 1.20), deep, 0.13, 1.1, 0.03),
    Sheet(-big, vec4(0.14, 0.34, 0.80, 0.62), body, 0.10, 1.0, 0.07),
    Sheet(big, vec4(0.54, 0.46, 1.36, 1.00), blush, 0.11, 1.0, 0.06),
    Sheet(big, vec4(0.46, 0.33, 0.98, 0.86), body, 0.12, 1.2, 0.09)
  );

  // Luz larga que passeia devagar pelo canto alto.
  vec2 lamp = frame * TO_LIGHT + 0.06 * vec2(cos(TAU * uPhase), sin(TAU * uPhase));
  vec2 toLamp = (p - lamp) / mix(vec2(1.0), frame, 0.6);
  float glow = exp(-0.55 * dot(toLamp, toLamp));

  vec3 color = ground;
  float grain = 0.0; // folha à mostra, para cada uma ter o seu papel
  for (int i = 0; i < SHEETS; i++) {
    lay(color, grain, float(i + 1), sheetAt(i, sheets[i], p, frame), sheets[i].color, sheets[i].lift, glow, px);
  }
  // Duas peças avulsas: um galho sobre a pilha alta e um seixo na borda da outra.
  // Perto do quadrado sobra menos borda: o galho encolhe para não tocar a letra.
  float room = mix(0.78, 1.0, smoothstep(0.50, 0.85, max(frame.x, frame.y)));
  vec3 frond = frondAt(p, frame * big - big * vec2(0.14, -0.02) * room, -big, 0.60 * room);
  lay(color, grain, 7.0, frond, accent, 0.7, glow, px);
  vec3 pebble = pebbleAt(p, -big * (frame * vec2(0.62, 1.0) - vec2(0.0, 0.03)), vec2(0.17, 0.12));
  lay(color, grain, 8.0, pebble, accent, 0.8, glow, px);

  color *= 1.0 + 1.6 * uTexture * paperRelief(p + 3.1 * grain);
  color *= mix(0.55, 1.15, uIntensity);
  // finish escurece os cantos, justo onde o papel mora; devolve parte dessa luz.
  color *= 1.0 + 0.6 * smoothstep(0.65, 1.42, length(uv * 2.0 - 1.0));

  outColor = vec4(finish(color, uv), 1.0);
}
`;

/** @type {import('./index.js').Theme} */
export const formas = {
  id: 'formas',
  name: 'Formas',
  palettes: PALETTES,
  paletteNames: PALETTE_NAMES,
  defaults: {
    palette: 0,
    colors: [...PALETTES[0]],
    speed: 1,
    intensity: 60,
    texture: 40,
    darken: 35,
    seed: 33,
  },
  fragment,
};
