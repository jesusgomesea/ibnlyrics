/** Luzes: luzes distantes fora de foco sobre um fundo escuro, reunidas nas bordas. */

const PALETTES = [
  ['#120a08', '#ee7412', '#ffcf86'],
  ['#070b1a', '#3a6be0', '#ffb978'],
  ['#120817', '#c0367e', '#ffb09a'],
  ['#04120f', '#159a7c', '#e8dc9a'],
];
const PALETTE_NAMES = ['Velas', 'Noite', 'Rosa', 'Esmeralda'];

const fragment = /* glsl */ `
// Medidas em frações do menor lado do quadro.
const float SMALL = 0.013;      // raio da menor luz
const float LARGE = 0.165;      // raio da maior
const float DRIFT = 0.075;      // maior afastamento da posição de repouso
const float DENSITY = 9.0;      // luzes por unidade de contorno do quadro
const int MAX_LIGHTS = 72;      // em painéis mais largos que 3:1, limita a densidade

// Ponto do contorno do quadro na posição t (0 a 1) e, em zw, o sentido para dentro.
vec4 borderAt(float t, vec2 frame) {
  float at = fract(t) * 4.0 * (frame.x + frame.y);
  if (at < 2.0 * frame.x) return vec4(at - frame.x, -frame.y, 0.0, 1.0);
  at -= 2.0 * frame.x;
  if (at < 2.0 * frame.y) return vec4(frame.x, at - frame.y, -1.0, 0.0);
  at -= 2.0 * frame.y;
  if (at < 2.0 * frame.x) return vec4(frame.x - at, frame.y, 0.0, -1.0);
  return vec4(-frame.x, frame.y - (at - 2.0 * frame.x), 1.0, 0.0);
}

// Imagem de uma luz na abertura da lente: disco quase uniforme, de borda um pouco
// mais clara. Longe do centro a lente corta um lado do disco, como numa foto.
// softness é a largura da borda, em frações do raio; offAxis, a posição no quadro,
// com 1 no meio da borda mais distante.
float disc(vec2 p, vec2 center, vec2 offAxis, float radius, float softness, float px) {
  vec2 v = p - center;
  float blur = max(softness * radius, 1.2 * px);
  float cut = length(v + offAxis * 0.27 * radius) - 1.06 * radius;
  float edge = max(length(v) - radius, cut);
  float shape = 1.0 - smoothstep(-blur, blur, edge);
  float crisp = 1.0 - smoothstep(0.1, 0.5, softness);
  float rim = exp(-abs(edge + 1.6 * blur) / (0.12 * radius + blur));
  return shape * (0.80 + 0.60 * crisp * rim);
}

// Contribuição da luz i no ponto p. heavy aponta para o lado com mais luz.
vec3 lightAt(vec2 p, int i, float count, vec2 frame, vec2 heavy, vec3 luck, float px) {
  vec3 a = hash3(ivec2(i, 0), 10);
  // A onda junta as luzes em grupos e abre vãos entre eles.
  float t = (float(i) + 1.8 * a.x) / count + luck.x;
  t += 0.045 * sin(TAU * (3.0 * t + luck.y)) + 0.02 * sin(TAU * (7.0 * t + luck.z));
  vec4 border = borderAt(t, frame);
  float inset = mix(-0.06, 0.46, a.y * a.y);
  vec2 rest = border.xy + border.zw * frame * inset;
  float size = a.z * a.z * a.z;
  float radius = mix(SMALL, LARGE, size) * (1.0 - 0.45 * smoothstep(0.1, 0.44, inset));

  // Longe demais: poupa o resto da conta. Nenhuma borda passa de 0.9 do raio.
  vec2 away = abs(p - rest) - 1.9 * radius - DRIFT - 2.0 * px;
  if (max(away.x, away.y) > 0.0) return vec3(0.0);

  vec3 b = hash3(ivec2(i, 1), 10);
  vec3 c = hash3(ivec2(i, 2), 10);
  // Cada uma flutua numa órbita própria; as maiores, mais próximas, andam mais.
  float turn = TAU * (uPhase + b.y);
  vec2 orbit = vec2(cos(turn), (b.z < 0.5 ? 1.0 : -1.0) * sin(turn + 0.8 * c.x));
  vec2 center = rest + orbit * vec2(0.020, 0.028) * (0.6 + 1.6 * size) * mix(0.5, 1.2, uIntensity);

  float softness = mix(0.08, 0.60, b.x * b.x) + 0.25 * size;
  float shape = disc(p, center, center / max(frame.x, frame.y), radius, softness, px);

  float side = 0.5 + 0.5 * dot(normalize(rest / frame), heavy);
  float pulse = 1.0 + 0.24 * sin(TAU * (uPhase + c.y));
  float power = mix(0.10, 1.0, c.z * c.z) * mix(0.25, 1.5, side * side) * mix(1.5, 0.42, sqrt(size));
  power *= 1.0 - 0.65 * smoothstep(0.12, 0.40, inset); // discretas perto da letra
  // As fracas e as grandes ficam na cor principal: o destaque apagado parece cinza.
  float tint = smoothstep(0.25, 0.85, c.x) * smoothstep(0.12, 0.6, power) * (1.0 - 0.4 * sqrt(size));
  return mix(uColors[1], uColors[2], tint) * power * pulse * shape;
}

void main() {
  float shortSide = min(uResolution.x, uResolution.y);
  float px = 1.0 / shortSide;
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / shortSide;
  vec2 frame = 0.5 * uResolution / shortSide;

  vec3 luck = hash3(ivec2(0), 1);
  vec3 luck2 = hash3(ivec2(1), 1);
  // O peso fica numa das diagonais.
  float lean = TAU * (0.125 + 0.25 * floor(4.0 * luck2.x) + 0.07 * (luck2.y - 0.5));
  vec2 heavy = vec2(cos(lean), sin(lean));

  // Ar iluminado: dois clarões largos, nos cantos opostos, e névoa entre eles.
  float haze = 0.6 * loopNoise(p * 1.3 + 5.1, uPhase) + 0.35 * loopNoise(p * 2.9 + 13.7, uPhase);
  vec2 reach = mix(vec2(0.5), frame, 0.6);
  vec2 near = (p - heavy * frame * 1.25) / reach;
  vec2 far = (p + heavy * frame * 1.30) / reach;
  vec3 color = uColors[0] * (0.7 + 0.6 * haze);
  color += uColors[1] * 0.14 * exp(-1.3 * dot(near, near)) * (1.0 + 0.7 * haze);
  color += uColors[1] * 0.045 * exp(-1.3 * dot(far, far)) * (1.0 + 0.7 * haze);

  // A quantidade sai só da proporção do quadro, nunca da fase.
  float count = min(floor(4.0 * (frame.x + frame.y) * DENSITY), float(MAX_LIGHTS));
  vec3 glow = vec3(0.0);
  for (int i = 0; i < MAX_LIGHTS; i++) {
    if (float(i) >= count) break;
    glow += lightAt(p, i, count, frame, heavy, luck, px);
  }
  // Poeira da lente: manchas suaves dentro dos discos.
  glow *= 1.0 + 0.5 * uTexture * loopNoise(p * 34.0, uPhase);
  color += glow * mix(0.5, 3.1, uIntensity);

  // finish escurece os cantos, onde moram as luzes; devolve parte.
  color *= 1.0 + 0.6 * smoothstep(0.65, 1.42, length(uv * 2.0 - 1.0));
  // Onde os discos se somam, comprime sem perder a cor.
  color /= 1.0 + 0.36 * max(color.r, max(color.g, color.b));
  outColor = vec4(finish(color, uv), 1.0);
}
`;

/** @type {import('./index.js').Theme} */
export const luzes = {
  id: 'luzes',
  name: 'Luzes',
  palettes: PALETTES,
  paletteNames: PALETTE_NAMES,
  defaults: {
    palette: 0,
    colors: [...PALETTES[0]],
    speed: 1,
    intensity: 60,
    texture: 25,
    darken: 45,
    seed: 23,
  },
  fragment,
};
