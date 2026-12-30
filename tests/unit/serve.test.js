import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { startServer } from '../../tools/serve.mjs';

let server;

before(async () => {
  server = await startServer({
    port: 0,
    extraRoutes: {
      'POST /report': (req, res) => {
        res.writeHead(201);
        res.end('recebido');
      },
    },
  });
});
after(() => server.close());

// http.request envia o caminho sem normalizar, ao contrário de fetch.
const send = (path, method = 'GET') => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(server.url);
  request({ hostname, port, path, method }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => { body += chunk; });
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
  }).on('error', reject).end();
});

const netlify = readFileSync(new URL('../../netlify.toml', import.meta.url), 'utf8');

test('escuta somente em 127.0.0.1', () => {
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+$/);
});

test('serve o index com MIME e os cabeçalhos do netlify.toml', async () => {
  const res = await send('/?v=1');
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
  assert.match(res.body, /id="app"/);
  for (const name of ['Content-Security-Policy', 'X-Content-Type-Options', 'Referrer-Policy']) {
    const value = res.headers[name.toLowerCase()];
    assert.ok(value, name);
    assert.ok(netlify.includes(`${name} = "${value}"`), `${name} difere do netlify.toml`);
  }
});

test('serve módulos como JavaScript', async () => {
  const res = await send('/src/panels.js');
  assert.equal(res.headers['content-type'], 'text/javascript; charset=utf-8');
});

test('serve tests/ em /tests/', async () => {
  const res = await send('/tests/unit/serve.test.js');
  assert.equal(res.status, 200);
  assert.match(res.body, /startServer/);
  const site = (await send('/')).headers['content-security-policy'];
  assert.ok(res.headers['content-security-policy'].startsWith(`${site}; `), 'mesma política do site');
});

test('bloqueia caminhos fora das duas pastas', async () => {
  const paths = [
    '/..%2fnetlify.toml', '/..%5cnetlify.toml', '/%2e%2e/netlify.toml', '/../netlify.toml',
    '/tests/..%2f..%2fnetlify.toml', '/tests/..%2fnetlify.toml',
  ];
  for (const path of paths) {
    const res = await send(path);
    assert.ok([403, 404].includes(res.status), `${path}: ${res.status}`);
    assert.doesNotMatch(res.body, /publish/);
  }
});

test('responde 404 a arquivo ausente e 400 a caminho mal codificado', async () => {
  assert.equal((await send('/nao-existe.js')).status, 404);
  assert.equal((await send('/%E0%A4%A')).status, 400);
});

test('chama a rota extra pelo método e caminho', async () => {
  const res = await send('/report?id=1', 'POST');
  assert.equal(res.status, 201);
  assert.equal(res.body, 'recebido');
  assert.equal((await send('/report')).status, 404);
});
