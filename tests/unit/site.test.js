// O Netlify publica `site/` como está, em um servidor que diferencia maiúsculas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';

const ROOT = new URL('../../', import.meta.url);
/** Caminhos a partir de `site/`, com a grafia real do disco. */
const files = readdirSync(new URL('site/', ROOT), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => posix.join(entry.parentPath.replaceAll('\\', '/'), entry.name))
  .map((path) => path.slice(path.lastIndexOf('/site/') + '/site/'.length));
const read = (path) => readFileSync(new URL(`site/${path}`, ROOT), 'utf8');
const texts = files.filter((path) => /\.(html|css|js|svg|json)$/.test(path));

/** Endereços que cada tipo de arquivo carrega. */
const REFERENCES = {
  '.js': [/\bfrom\s*['"]([^'"]+)['"]/g, /\bimport\s*\(?\s*['"]([^'"]+)['"]/g],
  '.css': [/url\(\s*['"]?([^'")]+)/g, /@import\s*['"]([^'"]+)['"]/g],
  '.html': [/\b(?:src|href)="([^"]+)"/g],
};

function referencesOf(path) {
  // `import('...')` em comentários do JSDoc é só tipo, mas também deve existir.
  const text = read(path);
  return (REFERENCES[posix.extname(path)] ?? [])
    .flatMap((pattern) => [...text.matchAll(pattern)].map(([, reference]) => reference))
    .filter((reference) => !reference.startsWith('data:'));
}

test('nada em site/ aponta para outro endereço', () => {
  assert.ok(texts.length > 15, `${texts.length} arquivos`);
  for (const path of texts) assert.doesNotMatch(read(path), /https?:\/\//i, path);
});

test('todo arquivo citado existe com a mesma grafia', () => {
  const known = new Set(files);
  let count = 0;
  for (const path of texts) {
    for (const reference of referencesOf(path)) {
      if (posix.extname(path) === '.js') assert.match(reference, /^\.{1,2}\//, `${path}: ${reference}`);
      const target = posix.join(posix.dirname(path), reference);
      assert.ok(known.has(target), `${path} cita ${reference}, que não existe com essa grafia`);
      count += 1;
    }
  }
  assert.ok(count > 30, `${count} referências`);
});

test('a página não tem script nem estilo embutido, que o CSP bloqueia', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /<style|\sstyle=|\son\w+=/i);
  for (const [tag] of html.matchAll(/<script\b[^>]*>/g)) assert.match(tag, /\ssrc="/);
});

test('sem dependências, com README e licença da fonte', () => {
  for (const path of ['package.json', 'package-lock.json', 'node_modules', 'site/package.json']) {
    assert.equal(existsSync(new URL(path, ROOT)), false, path);
  }
  assert.ok(existsSync(new URL('README.md', ROOT)), 'README.md');
  assert.ok(files.includes('assets/fonts/OFL.txt'), 'OFL.txt');
});

test('o Netlify publica só site/ e não compila nada', () => {
  const config = readFileSync(new URL('netlify.toml', ROOT), 'utf8');
  assert.match(config, /^\s*publish = "site"$/m);
  assert.doesNotMatch(config, /^\s*command\s*=/m);
});
