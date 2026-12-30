import { PANELS, canUseNative, customPanel, outputSize } from '../panels.js';
import { button, colorField, el, measureField, radioGroup, slider, uniqueId } from './controls.js';
import { formatSize } from './selection.js';

const CUSTOM_ID = 'personalizado';
const COLOR_LABELS = ['Fundo', 'Principal', 'Destaque'];
const SPEEDS = [['1', 'Lenta'], ['2', 'Média'], ['3', 'Rápida']];

const section = (number, title, ...children) => el(
  'fieldset',
  { className: 'section' },
  el('legend', {}, el('span', { className: 'numeral', 'aria-hidden': 'true' }, String(number)), title),
  ...children,
);

const sameColors = (a, b) => a.join().toLowerCase() === b.join().toLowerCase();

/** Miniatura com a proporção do painel. */
function panelShape({ width, height }) {
  const shape = el('span', { className: 'panel-shape' });
  const scale = Math.min(44 / width, 30 / height);
  shape.style.width = `${width * scale}px`;
  shape.style.height = `${height * scale}px`;
  return el('span', { className: 'panel-shape-area', 'aria-hidden': 'true' }, shape);
}

/** Molde, medidas e tamanho de saída. */
function createPanelSection({ initial, change, announce }) {
  // O texto digitado fica aqui; só medidas válidas chegam ao estado.
  const draft = { ...initial.custom };
  let isCustom = initial.panelId === CUSTOM_ID;

  const molds = radioGroup({
    name: 'panel',
    label: 'Molde',
    className: 'panel-options',
    options: [...PANELS, { id: CUSTOM_ID, name: 'Personalizado', width: 3, height: 2 }].map((panel) => ({
      value: panel.id,
      content: [panelShape(panel), el('span', {}, panel.name)],
    })),
    onChange(id) {
      isCustom = id === CUSTOM_ID;
      if (isCustom) {
        applyDraft();
        announceError();
      } else {
        showErrors({});
        change({ panelId: id });
      }
    },
  });
  molds.inputs.get(CUSTOM_ID).parentElement.classList.add('is-custom');

  const pitchHelp = el('p', { className: 'help', id: uniqueId('pitch-help') },
    'Pitch: distância entre os pontos de luz, como P3.9.');
  const ratioError = el('p', { className: 'field-error', id: uniqueId('ratio-error'), hidden: true });
  const panelInUse = el('p', { className: 'help', hidden: true }, 'A prévia continua com o último painel válido.');
  const measure = (field, label, unit, describedBy) => measureField({
    label, unit, describedBy, value: draft[field],
    onInput(value) { draft[field] = value; applyDraft(); },
    onCommit: announceError,
  });
  const fields = {
    widthM: measure('widthM', 'Largura', 'm', ratioError.id),
    heightM: measure('heightM', 'Altura', 'm', ratioError.id),
    pitchMm: measure('pitchMm', 'Pitch', 'mm', pitchHelp.id),
  };
  const customFields = el(
    'div',
    { className: 'field custom' },
    el('div', { className: 'measures' }, ...Object.values(fields).map(({ root }) => root)),
    ...Object.values(fields).map(({ error }) => error),
    ratioError,
    panelInUse,
    pitchHelp,
  );

  const sizes = { fit: el('span', { className: 'size' }), native: el('span', { className: 'size' }) };
  const nativeReason = el('p', { className: 'help', id: uniqueId('native-reason') },
    'Pixels do painel: só para painéis com lados de 128 pixels ou mais que cabem em 1920 x 1080.');
  const output = radioGroup({
    name: 'output',
    label: 'Tamanho do arquivo',
    className: 'segments',
    options: [
      { value: 'fit', content: [el('span', {}, 'Ajustado ', sizes.fit)] },
      { value: 'native', content: [el('span', {}, 'Pixels do painel ', sizes.native)] },
    ],
    onChange: (outputMode) => change({ outputMode }),
  });
  const nativeInput = output.inputs.get('native');

  function applyDraft() {
    const result = customPanel(draft);
    showErrors(result.ok ? {} : result.errors);
    if (result.ok) change({ panelId: CUSTOM_ID, custom: { ...draft } });
    else customFields.hidden = false;
  }

  function showErrors({ ratio, ...errors }) {
    ratioError.textContent = ratio ?? '';
    ratioError.hidden = !ratio;
    for (const [name, field] of Object.entries(fields)) {
      field.setError(errors[name], Boolean(errors[name] || (ratio && name !== 'pitchMm')));
    }
    panelInUse.hidden = !ratio && Object.keys(errors).length === 0;
  }

  function announceError() {
    const message = [...Object.values(fields).map(({ error }) => error), ratioError].find(({ hidden }) => !hidden);
    if (message) announce(message.textContent);
  }

  return {
    root: section(1, 'Painel', molds.root, customFields, output.root, nativeReason),
    update(state, { panel }) {
      molds.set(isCustom ? CUSTOM_ID : state.panelId);
      customFields.hidden = !isCustom;
      const hasNative = canUseNative(panel);
      output.set(state.outputMode);
      sizes.fit.textContent = formatSize(outputSize(panel, 'fit'));
      sizes.native.textContent = formatSize(outputSize(panel, 'native'));
      nativeInput.disabled = !hasNative;
      nativeReason.hidden = hasNative;
      if (hasNative) nativeInput.removeAttribute('aria-describedby');
      else nativeInput.setAttribute('aria-describedby', nativeReason.id);
    },
  };
}

function createColorSection({ changeTheme }) {
  let theme;
  let settings;
  const status = el('span', { className: 'caption-value' });
  const swatches = [0, 1, 2, 3].map(() => el('span', { className: 'swatch', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')));
  const palettes = radioGroup({
    name: 'palette',
    label: 'Paleta',
    className: 'palette-options',
    options: swatches.map((swatch, i) => ({ value: `palette-${i}`, content: [swatch, el('span')] })),
    onChange(value) {
      const palette = Number(value.at(-1));
      changeTheme({ palette, colors: [...theme.palettes[palette]] });
    },
  });
  const names = swatches.map((swatch) => swatch.nextElementSibling);
  palettes.caption.after(status);

  const colors = COLOR_LABELS.map((label, i) => colorField({
    label,
    onInput: (color) => changeTheme({ colors: settings.colors.with(i, color) }),
  }));

  return {
    root: section(2, 'Cor', palettes.root, el('div', { className: 'field colors' }, ...colors.map(({ root }) => root))),
    update(state, selection) {
      ({ theme, settings } = selection);
      swatches.forEach((swatch, i) => [...swatch.children].forEach((stripe, k) => {
        stripe.style.backgroundColor = theme.palettes[i][k];
      }));
      names.forEach((name, i) => { name.textContent = theme.paletteNames[i]; });
      const isPalette = sameColors(settings.colors, theme.palettes[settings.palette]);
      palettes.set(isPalette ? `palette-${settings.palette}` : null);
      status.textContent = isPalette ? '' : `Personalizada, a partir de ${theme.paletteNames[settings.palette]}`;
      colors.forEach((field, i) => field.set(settings.colors[i]));
    },
  };
}

function createMotionSection({ changeTheme }) {
  const speed = radioGroup({
    name: 'speed',
    label: 'Velocidade',
    className: 'segments',
    options: SPEEDS.map(([value, label]) => ({ value: `speed-${value}`, content: [el('span', {}, label)] })),
    onChange: (value) => changeTheme({ speed: Number(value.at(-1)) }),
  });
  const intensity = slider({ label: 'Intensidade', onInput: (value) => changeTheme({ intensity: value }) });
  const texture = slider({ label: 'Textura', onInput: (value) => changeTheme({ texture: value }) });
  const shuffle = button('Variar desenho', () => {
    changeTheme({ seed: crypto.getRandomValues(new Uint32Array(1))[0] });
  });
  return {
    root: section(3, 'Movimento', speed.root, intensity.root, texture.root, shuffle),
    update(state, { settings }) {
      speed.set(`speed-${settings.speed}`);
      intensity.set(settings.intensity);
      texture.set(settings.texture);
    },
  };
}

function createReadingSection({ changeTheme }) {
  const notice = el('p', { className: 'reading-notice', id: uniqueId('reading') });
  const darken = slider({ label: 'Escurecer centro', onInput: (value) => changeTheme({ darken: value }) });
  darken.input.setAttribute('aria-describedby', notice.id);
  return {
    root: section(4, 'Leitura', darken.root, notice),
    notice,
    update: (state, { settings }) => darken.set(settings.darken),
  };
}

/**
 * As quatro seções de ajustes.
 *
 * @param {object} options
 * @param {import('../settings.js').AppState} options.initial
 * @param {(patch: Partial<import('../settings.js').AppState>) => void} options.change
 * @param {(patch: Partial<import('../settings.js').ThemeSettings>) => void} options.changeTheme
 * @param {(message: string) => void} options.announce
 */
export function createSettingsPanel(options) {
  const reading = createReadingSection(options);
  const sections = [
    createPanelSection(options), createColorSection(options), createMotionSection(options), reading,
  ];
  return {
    root: el('div', { className: 'settings' }, ...sections.map(({ root }) => root)),
    readingNotice: reading.notice,
    /** @param {import('../settings.js').AppState} state @param {import('./selection.js').Selection} selection */
    update(state, selection) {
      for (const item of sections) item.update(state, selection);
    },
  };
}
