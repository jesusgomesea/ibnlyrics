/** Folhagem: parede verde ao sol, com a sombra de ramos que balançam devagar. */

const PALETTES = [
  ['#08170c', '#4f8a3a', '#f2e2a4'],
  ['#04161a', '#2f7f6c', '#d8efe0'],
  ['#10160a', '#668534', '#ffdc98'],
  ['#0b1410', '#5c7f66', '#f6e6cf'],
];
const PALETTE_NAMES = ['Mata', 'Orvalho', 'Oliveira', 'Sálvia'];

const fragment = /* glsl */ `
// Medidas em frações do menor lado do quadro.
const int MAX_BRANCHES = 24;
const float SPACING = 0.052;   // entre uma folha e a seguinte
const float LEAF = 0.150;      // comprimento da maior folha

// Distância à borda de uma folha de comprimento size, da base à ponta em +x;
// negativa dentro. Larga perto da base e afinada na ponta; width é a meia largura,
// em frações do comprimento.
float leafDistance(vec2 v, float size, float width, float bend) {
  float t = clamp(v.x / size, 0.0, 1.0);
  float y = abs(v.y - bend * size * t * t);
  float rest = 1.0 - t;
  float w = width * size * 2.6 * sqrt(t) * rest * (0.55 + 0.45 * rest);
  // Inclinação do contorno, limitada junto à base.
  float slope = width * 2.6 * (0.5 / sqrt(t + 0.04) - 1.5 * sqrt(t));
  float d = (y - w) / sqrt(1.0 + slope * slope);
  float past = max(-v.x, v.x - size);
  return past > 0.0 ? length(vec2(past, y)) : d;
}

// Quanto da luz um ramo tapa em v: ele nasce na origem e cresce em +x.
float branchShade(vec2 v, int id, float len, float scale, float blur) {
  float x = v.x / scale;
  float reach = LEAF * scale + 2.0 * blur;
  if (v.x < -reach || v.x > len + reach || abs(v.y) > reach + 0.55 * len * len) return 0.0;

  // Curva do ramo: uma parábola suave.
  vec3 kind = hash3(ivec2(id, 0), 61);
  float curve = (kind.x - 0.5) * 1.1;
  float width = mix(0.17, 0.27, kind.y);
  vec2 axis = vec2(clamp(v.x, 0.0, len), 0.0);
  axis.y = curve * axis.x * axis.x;
  if (abs(v.y - axis.y) > reach + 0.6 * abs(curve) * reach) return 0.0;
  float along = axis.x / len;
  float w = 0.0052 * scale * (1.0 - 0.75 * along);
  float d = length(v - axis) - w;

  float cells = floor(len / (SPACING * scale));
  float first = floor(x / SPACING);
  for (int k = -3; k <= 1; k++) {
    float cell = first + float(k);
    if (cell < 0.0 || cell > cells) continue;
    vec3 a = hash3(ivec2(int(cell), id), 62);
    float at = min((cell + 0.25 + 0.5 * a.x) * SPACING * scale, len);
    vec2 u = v - vec2(at, curve * at * at);
    if (dot(u, u) > reach * reach) continue; // longe demais
    vec3 b = hash3(ivec2(int(cell), id), 63);
    float t = at / len;
    float side = mod(cell, 2.0) < 0.5 ? 1.0 : -1.0;
    // Folhas abertas na base do ramo e fechadas na ponta; a última segue o ramo.
    float open = cell == cells ? 0.0 : mix(1.15, 0.55, t) + 0.35 * (a.y - 0.5);
    float flutter = 0.09 * sin(TAU * (uPhase * (b.x < 0.3 ? 2.0 : 1.0) + a.z));
    float angle = side * open + atan(2.0 * curve * at) + flutter;
    float c = cos(angle);
    float s = sin(angle);
    u = vec2(c * u.x + s * u.y, c * u.y - s * u.x);
    float size = LEAF * scale * mix(1.0, 0.55, t * t) * mix(0.75, 1.0, b.y);
    // Umas de frente para o sol, outras de lado.
    float turned = mix(0.55, 1.0, sqrt(b.z));
    d = min(d, leafDistance(vec2(u.x, u.y / turned), size, width, side * -0.18 * a.y) * mix(turned, 1.0, 0.3));
  }
  // A ponta fica mais longe da parede que a base, e a sombra dela é mais mole.
  blur *= 0.75 + 0.7 * along;
  return 1.0 - smoothstep(-blur, blur, d);
}

// Aspereza da parede, parada: diferença do relevo na direção da luz.
float wallRelief(vec2 p, vec2 toLight) {
  const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  float sum = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 3; i++) {
    p = turn * p * 2.37 + 5.7;
    toLight = turn * toLight * 2.37;
    sum += amplitude * (loopNoise(p, 0.0) - loopNoise(p + toLight, 0.0));
    amplitude *= 0.55;
  }
  return sum;
}

// Ponto do contorno do quadro a uma distância s do canto inferior esquerdo, e a
// direção para dentro (zw).
vec4 rimAt(float s, vec2 h) {
  vec2 side = 2.0 * h;
  if (s < side.x) return vec4(s - h.x, -h.y, 0.0, 1.0);
  s -= side.x;
  if (s < side.y) return vec4(h.x, s - h.y, -1.0, 0.0);
  s -= side.y;
  if (s < side.x) return vec4(h.x - s, h.y, 0.0, -1.0);
  return vec4(-h.x, h.y - (s - side.x), 1.0, 0.0);
}

void main() {
  float shortSide = min(uResolution.x, uResolution.y);
  float px = 1.0 / shortSide;
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / shortSide;
  vec2 halfFrame = 0.5 * uResolution / shortSide;
  float wave = sin(TAU * uPhase);
  float wave2 = cos(TAU * uPhase);

  vec3 luck = hash3(ivec2(0), 1);
  float side = luck.x < 0.5 ? -1.0 : 1.0;
  vec2 sun = halfFrame * vec2(side * 0.62, 0.70);
  vec2 q = abs(uv * 2.0 - 1.0);
  float reach = sqrt(length(q * q));

  // As sombras balançam mais longe da letra.
  float sway = mix(0.25, 1.0, smoothstep(0.35, 1.1, reach)) * mix(0.4, 1.3, uIntensity);

  // Os ramos se juntam em volta do canto do sol e rareiam até o canto oposto.
  float perimeter = 4.0 * (halfFrame.x + halfFrame.y);
  int count = min(int(perimeter * 3.1 + 0.5), MAX_BRANCHES);
  float corner = 0.5 + (side < 0.0 ? 2.0 * halfFrame.x / perimeter : 0.0);
  float tall = smoothstep(1.2, 2.0, halfFrame.y / halfFrame.x);
  float clear = 1.0;
  for (int i = 0; i < count; i++) {
    vec3 a = hash3(ivec2(i, 0), 60);
    vec3 b = hash3(ivec2(i, 1), 60);
    float away = 2.0 * (float(i) + 0.9 * a.x) / float(count) - 1.0;
    away = 0.5 * sign(away) * pow(abs(away), 1.45);
    vec4 root = rimAt(fract(corner + away) * perimeter, halfFrame);

    // Perto do canto do sol os ramos são mais longos.
    vec2 off = (root.xy - sun) / (2.0 * halfFrame);
    float close = exp(-1.6 * dot(off, off));
    float far = b.x;
    float scale = mix(0.75, 1.75, far * far) * mix(0.9, 1.15, b.y);
    float len = mix(0.24, 0.56, close * (0.3 + 0.7 * a.z)) * mix(1.0, 1.25, far);
    float blur = max(mix(0.0032, 0.026, far * far), 1.2 * px);

    // Fora do alcance do ramo, com folga para a curva, o balanço e o sorteio de len.
    vec2 gap = p - root.xy;
    float limit = 1.35 * len + LEAF * scale + 3.0 * blur + 0.09;
    if (dot(gap, gap) > limit * limit) continue;

    // Todos pendem um pouco para o mesmo lado, como sob o mesmo vento.
    vec2 dir = normalize(root.zw + vec2(-0.45 * side, -0.30) + 0.9 * (vec2(b.z, a.y) - 0.5));
    // Em quadros altos quase todos nascem dos lados: ali o comprimento varia, e o
    // ângulo (em turn), para não formarem degraus.
    float uneven = tall * abs(root.z);
    len *= 1.0 + uneven * (0.65 * a.y - 0.45);
    float beat = TAU * (uPhase + 0.35 * a.z);
    vec2 v = gap + 0.05 * dir;
    v -= sway * 0.021 * vec2(sin(beat), 0.6 * cos(beat));
    float turn = 0.030 * sway * sin(beat + 0.8) + uneven * 1.1 * (b.z - 0.5);
    dir = vec2(dir.x - turn * dir.y, dir.y + turn * dir.x);
    v = vec2(dot(v, dir), dot(v, vec2(-dir.y, dir.x)));

    clear *= 1.0 - mix(0.82, 0.60, far) * branchShade(v, i, len, scale, blur);
  }

  // Sol filtrado: manchas largas de luz, que mudam com a copa.
  vec2 toSun = (p - sun) / mix(vec2(0.6), halfFrame, 0.75);
  float glow = exp(-0.62 * dot(toSun, toSun));
  float dapple = loopNoise(p * 1.7 + 0.05 * vec2(wave, wave2) + 9.0, uPhase)
    + 0.5 * loopNoise(p * 4.1 + 31.0, uPhase);
  float light = glow * (0.85 + 0.75 * dapple);
  light = 0.5 * (light + sqrt(light * light + 0.01));
  // Meia-luz na área da letra.
  light *= mix(0.62, 1.0, smoothstep(0.45, 1.15, reach));

  float wash = loopNoise(p * 2.2 + 70.0, 0.0) + 0.5 * loopNoise(p * 5.3 + 11.0, 0.0);
  vec3 wall = uColors[1] * (1.0 + 0.16 * wash);
  wall *= 1.0 + 2.0 * uTexture * wallRelief(p * 7.0, vec2(side, 0.8) * 0.02);

  // Na sombra resta a luz do céu, fria e com a cor do fundo.
  // O tom do sol tem brilho parecido em qualquer cor: o limite pelo maior canal
  // evita que um destaque com pouco verde estoure.
  float strongest = max(uColors[2].r, max(uColors[2].g, uColors[2].b));
  vec3 tint = mix(vec3(1.0), uColors[2] / max(max(uColors[2].g, 0.7 * strongest), 0.05), 0.75) * 1.25;
  vec3 sunlit = wall * tint;
  vec3 shaded = uColors[0] * 0.9 + wall * 0.10;
  float shown = mix(1.0, clear, mix(0.55, 1.0, uIntensity));
  vec3 color = shaded * (0.7 + 0.5 * glow) + sunlit * light * shown;
  // Onde o sol bate em cheio, a cor da luz vence a da parede.
  color += uColors[2] * 0.13 * light * light * shown;

  // Exposição igual no quadro todo: cores claras escurecem juntas, e a sombra das
  // folhas continua visível em vez de sumir no teto abaixo.
  vec3 brightest = uColors[1] * tint + 2.2 * uColors[0];
  float exposed = max(dot(brightest, vec3(0.2126, 0.7152, 0.0722)) / 0.40,
    max(brightest.r, max(brightest.g, brightest.b)) / 0.62);
  color /= max(exposed, 1.0);

  // Teto suave de luminância na área da letra, para qualquer sorteio.
  float ceiling = mix(0.27, 1.2, smoothstep(0.58, 1.3, reach));
  float level = dot(color, vec3(0.2126, 0.7152, 0.0722)) / ceiling;
  level *= level;
  color /= sqrt(sqrt(1.0 + level * level));

  outColor = vec4(finish(color, uv), 1.0);
}
`;

/** @type {import('./index.js').Theme} */
export const folhagem = {
  id: 'folhagem',
  name: 'Folhagem',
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
