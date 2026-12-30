/** Tecido: cetim escuro em dobras fundas, com brilho suave. */

const PALETTES = [
  ['#0a0306', '#7d1230', '#f0a8a4'],
  ['#03060f', '#1c3f8c', '#a9c6f2'],
  ['#020a08', '#0d5a49', '#b4e0c4'],
  ['#08070a', '#4b4654', '#ead9c4'],
];
const PALETTE_NAMES = ['Rubi', 'Safira', 'Floresta', 'Grafite'];

const fragment = /* glsl */ `
// Medidas em frações do menor lado do quadro. Alturas em vec3 levam o gradiente em yz.
const float TIGHT = 16.0;  // aperto, em radianos por unidade, em que a dobra perde altura
const vec3 LAMP = normalize(vec3(-0.45, 0.62, 0.64));
const vec3 BACK_LAMP = normalize(vec3(0.80, -0.30, 0.52));

// Dobras que nascem num ponto preso, fora do quadro, e se abrem em leque: perto
// dele são estreitas e juntas; longe, largas. angle é a fase das dobras.
vec3 fan(vec2 s, vec2 pin, float folds, float shift) {
  vec2 v = s - pin;
  float r2 = dot(v, v);
  float a = atan(v.y, v.x);
  vec2 da = vec2(-v.y, v.x) / r2;
  // Ondas somadas à fase dão larguras desiguais.
  float x = folds * a + shift;
  float wave = x + 0.9 * sin(0.61 * x + shift) + 0.5 * sin(1.73 * x + 2.0 * shift);
  float dwave = 1.0 + 0.549 * cos(0.61 * x + shift) + 0.865 * cos(1.73 * x + 2.0 * shift);
  return vec3(wave, folds * dwave * da);
}

// Perfil de uma dobra: crista redonda e vale estreito. As dobras mais apertadas que
// TIGHT são mais rasas, como num pano de verdade.
vec3 pleat(vec3 angle) {
  float s = sin(angle.x);
  float k = exp(0.9 * (s - 1.0));
  float shallow = TIGHT / sqrt(TIGHT * TIGHT + dot(angle.yz, angle.yz));
  return vec3(k, shallow * 0.9 * k * cos(angle.x) * angle.yz);
}

void main() {
  float shortSide = min(uResolution.x, uResolution.y);
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / shortSide;
  vec2 frame = 0.5 * uResolution / shortSide;

  vec3 luck = hash3(ivec2(0), 1);
  vec3 luck2 = hash3(ivec2(1), 1);
  vec2 flip = vec2(luck.x < 0.5 ? -1.0 : 1.0, luck.y < 0.5 ? -1.0 : 1.0);
  vec2 q = p * flip;

  // O pano cede devagar: tudo o que vem depois acompanha esta deformação.
  const float WARP = 0.24;
  const float SCALE = 1.05;
  vec3 wx = loopNoiseSlope(q * SCALE + 3.1, uPhase);
  vec3 wy = loopNoiseSlope(q * SCALE + 41.7, uPhase);
  vec2 s = q + WARP * vec2(wx.x, wy.x);
  mat2 back = mat2(1.0, 0.0, 0.0, 1.0) + WARP * SCALE * mat2(wx.y, wx.z, wy.y, wy.z);

  // Dois leques presos em cantos opostos; um ruído largo decide qual domina.
  float sway = 0.35 * sin(TAU * (uPhase + luck.z));
  vec3 foldOne = fan(s, frame * vec2(-1.15, 1.0) + vec2(-0.25, 0.45), 13.0, TAU * luck2.x + sway);
  vec3 foldTwo = fan(s, frame * vec2(1.1, -1.0) + vec2(0.50, -0.30), 11.0, TAU * luck2.y - sway);
  vec3 one = pleat(foldOne);
  vec3 two = pleat(foldTwo);
  vec3 m = loopNoiseSlope(s * 0.9 + 23.0, uPhase);
  vec2 diagonal = normalize(vec2(frame.x, -frame.y));
  float side = 2.56 * dot(s, diagonal) + 1.76 * m.x;
  float w = 0.5 + 0.5 * tanh(side);
  vec2 dw = 2.0 * w * (1.0 - w) * (2.56 * diagonal + 1.76 * 0.9 * m.yz);
  float height = mix(one.x, two.x, w);
  vec2 slope = mix(one.yz, two.yz, w) + (two.x - one.x) * dw;

  // Ondulação larga e rugas finas.
  vec3 broad = loopNoiseSlope(s * 1.7 + 9.0, uPhase);
  vec3 fine = loopNoiseSlope(s * 6.0 + 31.0, uPhase);
  height += 0.45 * broad.x;
  slope += 0.45 * 1.7 * broad.yz + 0.05 * uTexture * 6.0 * fine.yz;
  slope = back * slope * flip;

  float depth = mix(0.12, 0.30, uIntensity);
  vec3 normal = normalize(vec3(-depth * slope, 1.0));

  // Cetim: pouca luz difusa e reflexos largos, sem ponto de luz duro.
  float diffuse = max(dot(normal, LAMP), 0.0);
  vec3 middle = normalize(LAMP + vec3(0.0, 0.0, 1.0));
  vec3 middle2 = normalize(BACK_LAMP + vec3(0.0, 0.0, 1.0));
  // Onde uma dobra inteira cabe em poucos pixels, o reflexo se alarga e enfraquece na
  // mesma medida: cristas finas não pontilham nem cintilam. A conta usa o aperto da
  // dobra, que varia devagar, e não a inclinação de cada pixel.
  float tight = length(back * mix(foldOne.yz, foldTwo.yz, w));
  float bend = depth * tight * min(tight, TIGHT) / shortSide;
  vec2 gloss = vec2(22.0, 16.0);
  vec2 soft = 1.0 / (1.0 + 2.0 * gloss * bend * bend);
  vec2 facing = max(vec2(dot(normal, middle), dot(normal, middle2)), 0.0);
  vec2 shine = soft * pow(facing, gloss * soft);

  // Os reflexos fortes ficam nas bordas. O ruído desmancha o contorno da transição.
  vec2 fromCenter = uv * 2.0 - 1.0;
  float outer = smoothstep(0.35, 1.25, length(fromCenter) + 0.22 * m.x);
  shine *= mix(0.22, 1.0, outer);
  float open = smoothstep(0.05, 1.0, height); // o fundo das dobras recebe menos luz

  vec3 color = uColors[0] * 0.6;
  color += uColors[1] * (0.08 + 0.55 * diffuse * diffuse) * open;
  color += mix(uColors[1], uColors[2], 0.35) * 0.75 * shine.x * (0.25 + 0.75 * open);
  color += uColors[1] * 0.35 * shine.y * open;
  color *= mix(0.5, 1.25, uIntensity);
  // finish escurece os cantos, onde estão os reflexos; devolve parte.
  color *= 1.0 + 0.6 * smoothstep(0.65, 1.42, length(fromCenter));

  outColor = vec4(finish(color, uv), 1.0);
}
`;

/** @type {import('./index.js').Theme} */
export const tecido = {
  id: 'tecido',
  name: 'Tecido',
  palettes: PALETTES,
  paletteNames: PALETTE_NAMES,
  defaults: {
    palette: 0,
    colors: [...PALETTES[0]],
    speed: 1,
    intensity: 60,
    texture: 25,
    darken: 45,
    seed: 12,
  },
  fragment,
};
