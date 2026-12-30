/** Folga para um computador ocupado; só pesa quando algo falha. */
const WAIT_MS = 90_000;

/** Espera `check` devolver algo verdadeiro. */
export async function until(check, what) {
  const limit = performance.now() + WAIT_MS;
  for (;;) {
    const value = check();
    if (value) return value;
    if (performance.now() > limit) throw new Error(`não aconteceu: ${what}`);
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
}

let styles;

/** Aplica à página de testes o CSS do editor, uma única vez. */
export function loadStyles() {
  styles ??= Promise.all(['tokens', 'layout', 'controls'].map((name) => new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `/styles/${name}.css`;
    link.onload = resolve;
    link.onerror = () => reject(new Error(`${name}.css não carregou`));
    document.head.append(link);
  })));
  return styles;
}
