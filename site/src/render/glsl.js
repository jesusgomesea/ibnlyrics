/**
 * Início comum a todos os fragment shaders: uniforms, ruído periódico, ambiente
 * HDRI e acabamento. O tema acrescenta `void main()` e escreve em `outColor`.
 *
 * Convenções:
 * - Cores são lineares até `finish`, que devolve sRGB pronto para a tela.
 * - `uPhase` já inclui a velocidade e vai de 0 a 1 (exclusive). O tempo só pode
 *   entrar no desenho por seno e cosseno de múltiplos inteiros de `TAU * uPhase`.
 * - Os sorteios usam hash de inteiros, igual em qualquer placa de vídeo.
 */
export const FRAGMENT_PRELUDE = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uResolution;
uniform float uPhase;      // posição no ciclo
uniform vec3 uColors[3];   // fundo, principal e destaque, lineares
uniform float uIntensity;  // 0 a 1
uniform float uTexture;    // 0 a 1
uniform float uDarken;     // 0 a 1
uniform uint uSeed;

out vec4 outColor;

const float TAU = 6.283185307179586;

// ---- Sorteio ----

// PCG3D (Jarzynski e Olano, 2020).
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}

// Três valores de 0 a 1 para uma célula; salt separa usos diferentes.
vec3 hash3(ivec2 cell, int salt) {
  uvec3 h = pcg3d(uvec3(uvec2(cell), (uint(salt) * 2654435769u) ^ uSeed));
  return vec3(h >> 8u) / 16777215.0;
}

// ---- Ruído periódico ----

// Ruído de gradiente em x, cerca de -1 a 1, e as derivadas dele em yz. Os gradientes
// giram uma volta por ciclo, cada um no seu sentido: o padrão se transforma sem deslizar.
vec3 loopNoiseSlope(vec2 p, float phase) {
  vec2 cell = floor(p);
  vec2 f = p - cell;
  vec2 time = vec2(cos(TAU * phase), sin(TAU * phase));
  vec2 g[4];
  vec4 corner;
  for (int i = 0; i < 4; i++) {
    ivec2 offset = ivec2(i & 1, i >> 1);
    vec3 h = hash3(ivec2(cell) + offset, 0);
    float angle = TAU * h.x;
    vec2 turn = vec2(time.x, h.y < 0.5 ? time.y : -time.y);
    g[i] = mat2(turn.x, turn.y, -turn.y, turn.x) * vec2(cos(angle), sin(angle));
    corner[i] = dot(g[i], f - vec2(offset));
  }
  vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 dw = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float twist = corner.x - corner.y - corner.z + corner.w;
  vec2 slope = mix(mix(g[0], g[1], w.x), mix(g[2], g[3], w.x), w.y)
    + dw * (vec2(corner.y, corner.z) - corner.x + twist * w.yx);
  return 1.5 * vec3(mix(mix(corner.x, corner.y, w.x), mix(corner.z, corner.w, w.x), w.y), slope);
}

float loopNoise(vec2 p, float phase) {
  return loopNoiseSlope(p, phase).x;
}

// Soma de 5 oitavas, cerca de -1 a 1. O giro entre oitavas esconde a grade.
float fbmLoop(vec2 p, float phase) {
  const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  float sum = 0.0;
  float amplitude = 0.52;
  for (int i = 0; i < 5; i++) {
    sum += amplitude * loopNoise(p, phase);
    p = turn * p * 2.03 + vec2(17.3, 9.1);
    amplitude *= 0.5;
  }
  return sum;
}

// ---- Ambiente HDRI ----

// Direções das duas luzes principais.
const vec3 KEY_LIGHT = normalize(vec3(-0.75, 0.55, 0.45));
const vec3 STRIP_LIGHT = normalize(vec3(0.9, 0.2, 0.25));

// Luz de estúdio retangular, com bordas suaves, centrada na direção center.
float softbox(vec3 dir, vec3 center, vec2 halfSize, float softness) {
  vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), center));
  vec3 top = cross(center, side);
  float facing = dot(dir, center);
  if (facing <= 0.0) return 0.0;
  vec2 q = abs(vec2(dot(dir, side), dot(dir, top)) / facing) - halfSize;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  return 1.0 - smoothstep(-softness, softness, d);
}

// Luz que chega da direção dir (normalizada, y para cima). Estúdio escuro com
// quatro luzes nas cores da paleta, acima de 1.0: use toneMap depois.
vec3 hdri(vec3 dir) {
  vec3 light = uColors[0] * (0.25 + 0.35 * smoothstep(-0.6, 1.0, dir.y));
  light += uColors[1] * 5.0 * softbox(dir, KEY_LIGHT, vec2(0.55, 0.28), 0.22);
  light += uColors[2] * 4.0 * softbox(dir, STRIP_LIGHT, vec2(0.12, 0.75), 0.10);
  light += uColors[1] * 1.6 * softbox(dir, normalize(vec3(0.25, -0.6, -0.8)), vec2(0.9, 0.22), 0.35);
  light += mix(uColors[2], vec3(1.0), 0.6) * 7.0 * softbox(dir, normalize(vec3(0.15, 0.95, 0.5)), vec2(0.22, 0.07), 0.05);
  return light;
}

// Khronos PBR Neutral: preserva as cores da paleta e comprime só o que é claro
// demais, sempre abaixo de 1.0.
vec3 toneMap(vec3 color) {
  const float start = 0.76;
  float low = min(color.r, min(color.g, color.b));
  color -= low < 0.08 ? low - 6.25 * low * low : 0.04;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < start) return color;
  float d = 1.0 - start;
  float newPeak = 1.0 - d * d / (peak + d - start);
  color *= newPeak / peak;
  float whiten = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), whiten);
}

// ---- Acabamento ----

vec3 toSrgb(vec3 c) {
  return mix(12.92 * c, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// Ruído triangular de -1 a 1, por pixel.
float pixelNoise(int salt) {
  vec3 h = hash3(ivec2(gl_FragCoord.xy), salt);
  return h.x + h.y - 1.0;
}

// Última etapa de todo tema: escurecimento do centro, vinheta, sRGB e granulação.
// color é linear; uv vai de 0 a 1. Escurecer 1.0 torna legível até um fundo branco.
vec3 finish(vec3 color, vec2 uv) {
  vec2 q = abs(uv * 2.0 - 1.0);
  color *= 1.0 - 0.6 * smoothstep(0.65, 1.42, length(q));

  // Retângulo arredondado que cobre a área da letra (0.6 x 0.4) e some até a borda.
  vec2 q2 = q * q;
  float reach = sqrt(length(q2));
  color *= 1.0 - 0.85 * uDarken * (1.0 - smoothstep(0.62, 1.15, reach));

  vec3 srgb = toSrgb(clamp(color, 0.0, 1.0));
  // Um grão novo por quadro do vídeo (480 por ciclo), mais discreto no preto.
  int frame = int(floor(uPhase * 480.0 + 0.5)) % 480;
  float level = dot(srgb, vec3(0.299, 0.587, 0.114));
  srgb += uTexture * 0.05 * (0.25 + sqrt(level)) * pixelNoise(1000 + frame);
  // Pontilhado fixo de 1/255 contra faixas nos degradês.
  srgb += pixelNoise(999) / 255.0;
  return clamp(srgb, 0.0, 1.0);
}
`;
