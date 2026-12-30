/** Controles nativos com rótulo. Cada um devolve `root` e uma forma de receber o valor atual. */

let lastId = 0;

/** Identificador único na página. */
export const uniqueId = (prefix) => `${prefix}-${lastId += 1}`;

/**
 * Cria um elemento. Nomes com hífen e `role` viram atributos; o resto, propriedades.
 *
 * @param {string} tag
 * @param {Record<string, any>} [props]
 * @param {...(Node | string)} children
 * @returns {any}
 */
export function el(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.includes('-') || name === 'role') element.setAttribute(name, value);
    else element[name] = value;
  }
  element.append(...children);
  return element;
}

export const button = (text, onclick, className = 'button') => (
  el('button', { type: 'button', className, onclick }, text)
);

/** Continua recebendo foco, para que ele não se perca e o motivo possa ser lido. */
export function setUnavailable(control, unavailable) {
  control.setAttribute('aria-disabled', String(unavailable));
}

/**
 * @param {object} options
 * @param {string} options.name prefixo do grupo
 * @param {string} options.label
 * @param {string} options.className
 * @param {{value: string, content: (Node | string)[]}[]} options.options
 * @param {(value: string) => void} options.onChange
 */
export function radioGroup({ name, label, className, options, onChange }) {
  const group = uniqueId(name);
  const caption = el('span', { className: 'caption', id: `${group}-label` }, label);
  const inputs = new Map(options.map(({ value }) => [value, el('input', {
    type: 'radio', name: group, value, onchange: () => onChange(value),
  })]));
  const root = el(
    'div',
    { className: 'field', role: 'radiogroup', 'aria-labelledby': caption.id },
    caption,
    el('div', { className }, ...options.map(({ value, content }) => (
      el('label', { className: 'option' }, inputs.get(value), ...content)
    ))),
  );
  return {
    root,
    caption,
    inputs,
    /** @param {string | null} value `null` deixa o grupo sem escolha */
    set(value) {
      for (const [key, input] of inputs) input.checked = key === value;
    },
  };
}

/** Controle deslizante de 0 a 100. */
export function slider({ label, onInput }) {
  const id = uniqueId('slider');
  const output = el('output', { htmlFor: id });
  const show = (value) => {
    output.textContent = `${Math.round(value)}%`;
    input.setAttribute('aria-valuetext', output.textContent);
    input.style.setProperty('--fill', `${value}%`);
  };
  const input = el('input', {
    type: 'range', id, min: '0', max: '100', step: '1',
    oninput: () => { show(input.valueAsNumber); onInput(input.valueAsNumber); },
  });
  return {
    root: el('div', { className: 'field slider' }, el('label', { htmlFor: id }, label), output, input),
    input,
    set(value) {
      input.value = String(value);
      show(value);
    },
  };
}

export function colorField({ label, onInput }) {
  const code = el('span', { className: 'color-code', 'aria-hidden': 'true' });
  const input = el('input', { type: 'color', oninput: () => onInput(input.value) });
  return {
    root: el('label', { className: 'color-field' }, input, el('span', {}, label), code),
    set(value) {
      input.value = value;
      code.textContent = value;
    },
  };
}

/**
 * Campo de medida. O erro fica logo abaixo e ligado ao campo.
 *
 * @param {object} options
 * @param {string} options.label
 * @param {string} options.unit
 * @param {string} options.value
 * @param {string} [options.describedBy] outros textos que explicam o campo
 * @param {(value: string) => void} options.onInput
 * @param {() => void} options.onCommit ao sair do campo
 */
export function measureField({ label, unit, value, describedBy = '', onInput, onCommit }) {
  const id = uniqueId('measure');
  const error = el('p', { className: 'field-error', id: `${id}-error`, hidden: true });
  const input = el('input', {
    type: 'text', id, value, inputMode: 'decimal', autocomplete: 'off',
    'aria-describedby': `${error.id} ${describedBy}`.trim(),
    oninput: () => onInput(input.value),
    onchange: onCommit,
  });
  return {
    root: el(
      'div',
      { className: 'measure' },
      el('label', { htmlFor: id }, label, el('span', { className: 'unit' }, ` (${unit})`)),
      input,
    ),
    error,
    /** @param {string | undefined} message @param {boolean} [invalid] */
    setError(message, invalid = Boolean(message)) {
      error.textContent = message ?? '';
      error.hidden = !message;
      if (invalid) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    },
  };
}

export function checkbox({ label, onChange }) {
  const input = el('input', { type: 'checkbox', onchange: () => onChange(input.checked) });
  const text = el('span', {}, label);
  return { root: el('label', { className: 'check' }, input, text), input, text };
}
