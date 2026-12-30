/** Fluido: metal líquido sobre preto, refletindo as luzes de um estúdio. */

const PALETTES = [
  ['#04222a', '#ff4d0f', '#dceaf5'],
  ['#06182a', '#12a870', '#f6dda2'],
  ['#03161f', '#0b6fe0', '#ffb765'],
  ['#0c1218', '#9fb0c0', '#ffffff'],
];
const PALETTE_NAMES = ['Brasa', 'Jade', 'Cobalto', 'Prata'];

const fragment = /* glsl */ `
// Medidas em frações do menor lado do quadro.
const float MENISCUS = 0.15;   // largura em que a borda do líquido se arredonda
const float SWELL = 0.085;     // quanto o líquido avança além das linhas de tide
const float FOLD = 0.060;      // altura das dobras

// Direções das luzes principais de hdri e do preenchimento.
const vec3 KEY = vec3(-0.726, 0.532, 0.436);
const vec3 STRIP = vec3(0.942, 0.209, 0.262);
const vec3 FILL = vec3(0.35, -0.80, 0.49);

// Ruído periódico com derivadas: x é o valor, yz o gradiente em p. O mesmo
// desenho de loopNoise; as derivadas dão reflexos lisos sem amostras extras.
vec3 noiseSlope(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = p - cell;
  vec2 time = vec2(cos(TAU * uPhase), sin(TAU * uPhase));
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

// Profundidade (x) e gradiente (yz) do líquido que entra pela linha de a até b.
vec3 tide(vec2 p, vec2 a, vec2 b) {
  vec2 along = normalize(b - a);
  vec2 inward = vec2(-along.y, along.x);
  return vec3(dot(p - a, inward), inward);
}

// União sem quinas nem mudança brusca de curvatura, que quebraria os reflexos.
vec3 merge(vec3 a, vec3 b) {
  const float NECK = 0.055;
  float peak = max(a.x, b.x);
  vec2 w = exp((vec2(a.x, b.x) - peak) / NECK);
  float sum = w.x + w.y;
  return vec3(peak + NECK * log(sum), (a.yz * w.x + b.yz * w.y) / sum);
}

// hdri em quatro pontos do pixel: reflexos finos não viram linhas pontilhadas.
vec3 studio(vec3 ray) {
  vec3 dx = dFdx(ray);
  vec3 dy = dFdy(ray);
  vec3 sum = hdri(normalize(ray + 0.375 * dx + 0.125 * dy));
  sum += hdri(normalize(ray - 0.125 * dx + 0.375 * dy));
  sum += hdri(normalize(ray - 0.375 * dx - 0.125 * dy));
  sum += hdri(normalize(ray + 0.125 * dx - 0.375 * dy));
  return sum / 4.0;
}

void main() {
  float shortSide = min(uResolution.x, uResolution.y);
  float px = 1.0 / shortSide;
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / shortSide;
  vec2 frame = 0.5 * uResolution / shortSide;

  // O sorteio espelha a composição; a luz continua vindo de cima.
  vec3 luck = hash3(ivec2(0), 1);
  vec2 flip = vec2(luck.x < 0.5 ? -1.0 : 1.0, luck.y < 0.5 ? -1.0 : 1.0);
  vec2 q = p * flip;

  // A deformação arrasta massa e dobras juntas, como um líquido grosso.
  vec3 wx = noiseSlope(q * 1.15 + 3.1);
  vec3 wy = noiseSlope(q * 1.15 + 41.7);
  const float WARP = 0.20;
  vec2 s = q + WARP * vec2(wx.x, wy.x);
  // Transposta da jacobiana de s: leva gradientes de s para q.
  mat2 back = mat2(1.0, 0.0, 0.0, 1.0) + WARP * 1.15 * mat2(wx.y, wx.z, wy.y, wy.z);

  // Uma onda grande envolve um canto; uma menor responde no oposto.
  vec3 d = merge(
    tide(s, frame * vec2(-0.55, -1.10), frame * vec2(-1.02, 0.80)),
    tide(s, frame * vec2(0.80, -1.02), frame * vec2(-0.92, -0.52)));
  d = merge(d, tide(s, frame * vec2(0.50, 1.02), frame * vec2(1.02, 0.02)));
  float depth = d.x + SWELL * mix(0.4, 1.4, uIntensity);

  // Dobras largas, que acompanham a margem.
  vec3 n = noiseSlope(s * 1.3 + 17.0);
  float angle = 17.0 * depth + dot(s, vec2(2.0, 3.5)) + 4.6 * n.x;
  vec2 dAngle = 17.0 * d.yz + vec2(2.0, 3.5) + 4.6 * 1.3 * n.yz;

  float edge = clamp(depth / MENISCUS, 0.0, 1.0);
  float bulge = sqrt(max(1.0 - (1.0 - edge) * (1.0 - edge), 1e-4));
  // Inclinação de uma borda arredondada, somada à das dobras, que nascem dentro dela.
  vec2 slope = d.yz * (1.0 - edge) / bulge;
  float fold = FOLD * mix(0.7, 1.2, uIntensity);
  slope += fold * smoothstep(0.0, 1.0, edge) * cos(angle) * dAngle;
  slope = (back * slope) * flip;

  vec3 normal = normalize(vec3(-slope, 1.0));
  vec3 view = normalize(vec3(-0.33 * p / max(frame.x, frame.y), 1.0));
  vec3 ray = reflect(-view, normal);
  float facing = max(dot(normal, view), 0.0);
  float fresnel = pow(1.0 - facing, 5.0);

  // Película fina: o tom desliza entre as duas luzes conforme o ângulo e a dobra.
  vec3 film = mix(uColors[1], uColors[2], 0.13 + 0.13 * sin(0.5 * angle + 5.0 * facing));
  vec3 light = 0.5 * studio(ray);
  // Luz que se espalha em volta de cada reflexo: o brilho termina em degradê.
  light += film * 0.60 * pow(max(dot(ray, KEY), 0.0), 5.0);
  light += uColors[2] * 0.30 * pow(max(dot(ray, STRIP), 0.0), 6.0);
  light += uColors[0] * 5.0 * pow(max(dot(ray, FILL), 0.0), 4.0);
  vec3 color = light * mix(0.7, 1.1 + 0.8 * n.x, fresnel);
  color *= 0.15 + 0.85 * smoothstep(-1.0, 0.7, sin(angle));

  color *= mix(0.4, 1.4, uIntensity);
  // finish escurece os cantos, justo onde o líquido mora; devolve parte dessa luz.
  color *= 1.0 + 0.5 * smoothstep(0.65, 1.42, length(uv * 2.0 - 1.0));

  float cover = smoothstep(-0.75 * px, 0.75 * px, depth / length(back * d.yz));
  // Comprime antes de toneMap, que clareia demais as cores muito acima de 1.0.
  color /= 1.0 + 0.5 * max(color.r, max(color.g, color.b));

  // Fundos escuros só tingem o líquido e a tela fica preta; os claros aparecem.
  vec3 ground = uColors[0] * smoothstep(0.03, 0.2, max(uColors[0].r, max(uColors[0].g, uColors[0].b)));
  color = mix(ground, color, cover);
  outColor = vec4(finish(toneMap(color), uv), 1.0);
}
`;

/** @type {import('./index.js').Theme} */
export const fluido = {
  id: 'fluido',
  name: 'Fluido',
  palettes: PALETTES,
  paletteNames: PALETTE_NAMES,
  defaults: {
    palette: 0,
    colors: [...PALETTES[0]],
    speed: 1,
    intensity: 60,
    texture: 20,
    darken: 35,
    seed: 15,
  },
  fragment,
};
