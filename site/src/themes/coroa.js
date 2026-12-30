/** Coroa: três ramos finos com espinhos, trançados em volta da letra. */

const PALETTES = [
  ['#1c0e07', '#b4541f', '#e6a883'],
  ['#17070b', '#93283a', '#e5a79c'],
  ['#13110a', '#8d6a22', '#e4d0a0'],
  ['#070d15', '#2b5b80', '#b8cfdc'],
];
const PALETTE_NAMES = ['Terracota', 'Vinho', 'Oliva', 'Azul'];

const fragment = /* glsl */ `
// Medidas em frações do menor lado do quadro.
const float MARGIN = 0.118;       // do quadro ao eixo da coroa
const float ROUNDING = 0.15;      // curvatura mínima do oval
const float WEAVE = 0.030;        // afastamento máximo aproximado dos ramos
const float STRAND = 0.0014;      // meia espessura do ramo
const float REACH = 0.108;        // alcance de ramos, espinhos e sombra
const vec2 SHADOW = vec2(0.010, -0.016);

const int STRANDS = 3;

// Coordenadas ao longo do oval.
struct Oval {
  float u;         // posição no contorno, de 0 a 1
  float d;         // distância ao contorno, positiva para fora
  float stretch;   // quanto o arco se alonga na distância d
  float perimeter;
  vec2 normal;
};

// Comprimento do arco da elipse de 0 a t (0 a TAU / 4), por Gauss-Legendre de 8 pontos.
float quarterArc(vec2 r, float t) {
  const vec4 X = vec4(0.1834346425, 0.5255324099, 0.7966664774, 0.9602898565);
  const vec4 W = vec4(0.3626837834, 0.3137066459, 0.2223810345, 0.1012285363);
  float h = t * 0.5;
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 s = sin(h * vec2(1.0 - X[i], 1.0 + X[i]));
    vec2 speed = sqrt(r.x * r.x * s * s + r.y * r.y * (1.0 - s * s));
    sum += W[i] * (speed.x + speed.y);
  }
  return sum * h;
}

// Comprimento de um quarto do oval.
float quarterOval(vec2 r) {
  return quarterArc(r, TAU / 4.0) + ROUNDING * TAU / 4.0;
}

// O oval é uma elipse de semieixos r engrossada por ROUNDING: suave e sem pontas
// em qualquer proporção. Só vale fora da elipse interna; dentro dela d = -1.
Oval ovalAt(vec2 p, vec2 r) {
  Oval o;
  o.d = -1.0;
  vec2 q = abs(p);
  vec2 rr = r * r;
  vec2 k = q / r;
  if (dot(k, k) <= 1.0) return o;

  // Ponto mais próximo: Newton, que aqui converge sempre pelo mesmo lado.
  float t = max(0.0, max(r.x * q.x - rr.x, r.y * q.y - rr.y));
  for (int i = 0; i < 7; i++) {
    vec2 m = r * q / (rr + t);
    vec2 m2 = m * m;
    t += (m2.x + m2.y - 1.0) / (2.0 * dot(m2, 1.0 / (rr + t)));
  }
  vec2 unit = normalize(r * q / (rr + t));
  vec2 n = normalize(unit * r.yx);
  float angle = atan(unit.y, unit.x);

  float quarter = quarterOval(r);
  float arc = quarterArc(r, angle) + ROUNDING * atan(n.y, n.x);
  // Do primeiro quadrante para o contorno inteiro.
  if (p.x < 0.0) arc = 2.0 * quarter - arc;
  if (p.y < 0.0) arc = 4.0 * quarter - arc;

  float speed = length(r * unit.yx);
  o.perimeter = 4.0 * quarter;
  o.u = arc / o.perimeter;
  o.d = dot(q - unit * r, n) - ROUNDING;
  o.stretch = 1.0 + o.d / (ROUNDING + speed * speed * speed / (r.x * r.y));
  o.normal = n * vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
  return o;
}

struct Strand {
  float offset;  // distância ao eixo do oval
  float slope;   // derivada de offset em u
  float height;  // maior passa por cima
};

// Início das ondas de cada ramo, iguais no quadro todo; main preenche uma vez.
vec4 strandShift[STRANDS];

void prepareStrands() {
  for (int i = 0; i < STRANDS; i++) {
    vec3 a = hash3(ivec2(i, 0), 10);
    vec3 b = hash3(ivec2(i, 1), 10);
    float sway = 0.035 * sin(TAU * (uPhase + a.x));
    strandShift[i] = vec4(float(i) / 3.0 + 0.10 * a.y + sway, b.x - sway, b.y + sway, b.z);
  }
}

// Curva de um ramo. Só usa ondas inteiras em u, para fechar a volta.
Strand strandAt(int i, float u, float turns) {
  // Trança, folga entre os ramos, desvio próprio e tremor da mão.
  vec4 waves = vec4(turns, turns + 2.0 + 3.0 * float(i), 2.0 + float(i), turns * 5.0 + 3.0 * float(i));
  vec4 size = WEAVE * vec4(0.62, 0.24, 0.26, 0.028);
  vec4 x = TAU * (waves * u + strandShift[i]);

  Strand s;
  s.offset = dot(size, sin(x));
  s.slope = dot(size * waves * TAU, cos(x));
  s.height = sin(2.0 * x.x + 0.6) + 0.3 * sin(x.z);
  return s;
}

// Cobertura suave de uma forma a distância d da borda (negativa dentro).
float cover(float d, float blur) {
  return 1.0 - smoothstep(-blur, blur, d);
}

// Linha de meia espessura w. Abaixo de um pixel ela clareia em vez de falhar.
float line(float dist, float w, float blur) {
  float shown = max(w, 0.75 * blur);
  return cover(dist - shown, blur) * w / shown;
}

// Espinhos de um ramo: um por célula, com falhas, em ângulo e tamanho sorteados.
float thorns(int i, Oval o, float turns, float cells, float blur) {
  float cell = floor(o.u * cells);
  float result = 0.0;
  for (int k = -1; k <= 1; k++) {
    int id = int(mod(cell + float(k), cells));
    vec3 a = hash3(ivec2(id, i), 20);
    vec3 b = hash3(ivec2(id, i), 21);
    if (a.x < 0.16) continue;
    float at = (cell + float(k) + 0.2 + 0.6 * a.y) / cells;
    if (abs(o.u - at) * o.perimeter * o.stretch > 0.06) continue; // longe demais
    Strand s = strandAt(i, fract(at), turns);

    vec2 v = vec2((o.u - at) * o.perimeter * o.stretch, o.d - s.offset);
    float lean = mix(0.42, 1.25, b.x);
    vec2 dir = vec2(cos(lean) * (b.y < 0.32 ? -1.0 : 1.0), sin(lean) * (a.z < 0.6 ? 1.0 : -1.0));
    float size = mix(0.017, 0.046, b.z * b.z * 0.6 + 0.4 * a.y);

    float x = dot(v, dir);
    float along = clamp(x / size, 0.0, 1.0);
    float bend = (a.z - 0.5) * 0.35 * along * along * size;
    float y = abs(dot(v, vec2(-dir.y, dir.x)) - bend);
    // Afina até a ponta e alarga onde nasce do ramo.
    float w = STRAND * (1.0 - along + 1.9 * exp(-along * 8.0) * smoothstep(0.0, 0.12, along));
    float body = line(y, w, blur) * cover(x - size, blur) * cover(-x, blur);
    result = max(result, body);
  }
  return result;
}

float strandWidth(int i, float u, float turns) {
  float x = TAU * (u * (turns * 2.0 + float(i)) + float(i) * 0.37);
  return STRAND * (1.0 + 0.22 * sin(x) + 0.13 * sin(2.0 * x + 1.7 * sin(TAU * u)));
}

float strandDistance(Strand s, Oval o) {
  float slope = s.slope / (o.perimeter * o.stretch);
  return abs(o.d - s.offset) / sqrt(1.0 + slope * slope);
}

// Pontos de poeira, no máximo um por célula, cada um numa órbita pequena.
// growth aumenta o raio.
float dust(vec2 p, float scale, int salt, float growth) {
  p *= scale;
  ivec2 cell = ivec2(floor(p));
  vec3 a = hash3(cell, salt);
  vec3 b = hash3(cell, salt + 1);
  if (a.x > 0.42) return 0.0;
  float t = TAU * (uPhase + a.y);
  vec2 orbit = vec2(cos(t), (b.x < 0.5 ? 1.0 : -1.0) * sin(t)) * vec2(0.13, 0.10);
  float radius = growth * mix(0.0011, 0.0036, b.z * b.z * b.z);
  float dist = length(p - floor(p) - vec2(0.3 + 0.4 * a.z, 0.3 + 0.4 * b.y) - orbit) / scale;
  float px = 1.0 / min(uResolution.x, uResolution.y);
  float soft = max(radius, 1.2 * px);
  float glow = 1.0 - smoothstep(0.0, soft, dist);
  return glow * (radius / soft) * (0.55 + 0.25 * cos(t + TAU * b.x)) * (0.35 + 0.65 * a.z);
}

// Aspereza da parede, parada: diferença do relevo na direção da luz. Várias
// escalas com o mesmo peso, para nenhuma grade aparecer.
float wallRelief(vec2 p, vec2 toLight) {
  const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  float sum = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    p = turn * p * 2.37 + 5.7;
    toLight = turn * toLight * 2.37;
    sum += amplitude * (loopNoise(p, 0.0) - loopNoise(p + toLight, 0.0));
    amplitude *= 0.47;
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

  vec3 ground = uColors[0];
  vec3 warm = uColors[1];
  vec3 bark = uColors[2];

  // Luz difusa fora do centro, num lado sorteado, com um retorno fraco do outro.
  vec3 luck = hash3(ivec2(0), 1);
  float side = luck.x < 0.5 ? -1.0 : 1.0;
  vec2 lamp = halfFrame * vec2(side * mix(0.50, 0.66, luck.y), mix(0.42, 0.60, luck.z));
  lamp += vec2(0.050 * wave, 0.030 * wave2);
  vec2 bounce = -lamp * vec2(1.15, 1.05) + vec2(0.0, 0.03 * wave);
  vec2 spread = mix(vec2(0.5), halfFrame, 0.55);

  float cloud = 0.55 * loopNoise(p * 1.25 + 3.7, uPhase) + 0.28 * loopNoise(p * 2.6 + 8.1, uPhase);
  float wash = fbmLoop(p * vec2(2.1, 2.7) + cloud * 0.7 + 11.0, uPhase);
  vec2 toLamp = (p - lamp) / spread;
  vec2 toBounce = (p - bounce) / spread;
  float glow = exp(-1.55 * dot(toLamp, toLamp) * (1.0 - 0.35 * cloud));
  glow += 0.16 * exp(-1.3 * dot(toBounce, toBounce));
  glow *= (1.0 + 0.38 * wash) * (1.0 + 0.04 * wave2);
  float power = mix(0.25, 1.35, uIntensity);

  vec3 color = ground * (0.75 + 0.45 * cloud + 0.3 * wash);
  color += warm * glow * power;
  color *= 1.0 + uTexture * (1.1 + 0.8 * wash) * wallRelief(p * 3.0, vec2(side, 0.8) * 0.015);

  // A coroa respira e balança. As contagens (voltas e espinhos) saem do oval
  // parado: tiradas do animado, mudariam de repente no meio do ciclo.
  float motion = mix(0.4, 1.3, uIntensity);
  float angle = 0.010 * motion * sin(TAU * (uPhase + 0.2)) / max(halfFrame.x, halfFrame.y);
  vec2 c = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * p;
  vec2 rest = halfFrame - MARGIN - ROUNDING;
  vec2 radii = rest + 0.005 * motion * wave;
  float turns = floor(2.0 * (rest.x + rest.y) / 0.21 + 2.5);
  float cells = floor(4.0 * quarterOval(rest) / 0.092);

  Oval o = ovalAt(c, radii);
  if (abs(o.d) < REACH) {
    prepareStrands();
    float lit = clamp(0.42 + 1.1 * exp(-0.8 * dot(toLamp, toLamp)), 0.0, 1.0);

    // Sombra solta na parede: os mesmos ramos, deslocados e desfocados.
    vec2 tangent = vec2(-o.normal.y, o.normal.x);
    vec2 drop = vec2(-side, 1.0) * SHADOW;
    Oval behind = o;
    behind.d -= dot(drop, o.normal);
    behind.u = fract(o.u - dot(drop, tangent) / (o.perimeter * o.stretch) + 1.0);
    float shade = 0.0;
    for (int i = 0; i < STRANDS; i++) {
      Strand s = strandAt(i, behind.u, turns);
      shade = max(shade, cover(strandDistance(s, behind) - 0.001, 0.009));
      shade = max(shade, 0.8 * thorns(i, behind, turns, cells, 0.005));
    }
    color *= 1.0 - 0.42 * shade;

    // Do ramo mais fundo para o mais alto; o de cima abre um vão no de baixo.
    Strand s[STRANDS];
    for (int i = 0; i < STRANDS; i++) s[i] = strandAt(i, o.u, turns);
    ivec3 order = ivec3(0, 1, 2);
    if (s[order.x].height > s[order.y].height) order.xy = order.yx;
    if (s[order.y].height > s[order.z].height) order.yz = order.zy;
    if (s[order.x].height > s[order.y].height) order.xy = order.yx;

    vec3 wall = color;
    float blur = 0.75 * px;
    for (int k = 0; k < STRANDS; k++) {
      int i = order[k];
      Strand strand = s[i];
      float dist = strandDistance(strand, o);
      float w = strandWidth(i, o.u, turns);
      // Sem vão onde a ordem se inverte com os ramos encostados, para não cortar o traço.
      float above = k == 0 ? 1.0 : smoothstep(0.05, 0.6, strand.height - s[order[k - 1]].height);
      color = mix(color, wall * 0.55, 0.85 * above * cover(dist - w - 0.0022, max(blur, 0.0008)));

      float shape = max(line(dist, w, blur), thorns(i, o, turns, cells, blur));
      // Lado voltado para a luz mais claro, e tom que varia como traço à mão.
      float facing = clamp((o.d - strand.offset) / w, -1.0, 1.0) * dot(o.normal, normalize(lamp - p));
      float tone = 0.80 + 0.16 * sin(TAU * (o.u * (turns + 1.0) + float(i) * 0.31)) + 0.06 * float(k);
      vec3 ink = mix(warm * 0.55, bark, 0.25 + 0.75 * lit) * tone * (0.92 + 0.22 * facing);
      ink *= mix(0.45, 1.25, lit);
      color = mix(color, ink, shape);
    }
  }

  // Poeira mais visível fora da área da letra (0.6 x 0.4 do quadro).
  vec2 q = abs(uv * 2.0 - 1.0) / vec2(0.6, 0.4);
  float outside = smoothstep(1.0, 1.7, max(q.x, q.y));
  float growth = 1.0 + 0.45 * outside;
  float motes = dust(p, 6.5, 30, growth) + 0.7 * dust(mat2(0.8, 0.6, -0.6, 0.8) * p + 5.3, 10.0, 40, growth);
  motes *= 1.0 + 1.6 * outside;
  color += mix(warm, bark, 0.6) * motes * (0.22 + 0.9 * min(glow, 1.0)) * mix(0.5, 1.4, uTexture);

  outColor = vec4(finish(color, uv), 1.0);
}
`;

/** @type {import('./index.js').Theme} */
export const coroa = {
  id: 'coroa',
  name: 'Coroa',
  palettes: PALETTES,
  paletteNames: PALETTE_NAMES,
  defaults: {
    palette: 0,
    colors: [...PALETTES[0]],
    speed: 1,
    intensity: 60,
    texture: 35,
    darken: 45,
    seed: 7,
  },
  fragment,
};
