// Servidor local: `site/` em `/` e `tests/` em `/tests/`. Uso: node tools/serve.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 5173;
const SITE_DIR = fileURLToPath(new URL('../site', import.meta.url));
const TESTS_DIR = fileURLToPath(new URL('../tests', import.meta.url));

// Os mesmos do netlify.toml.
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

// A mesma política, para os testes provarem que o site funciona com ela. O que há a
// mais serve só aos testes: o script da página e a releitura dos arquivos exportados.
const TEST_HEADERS = {
  ...SECURITY_HEADERS,
  'Content-Security-Policy':
    `${SECURITY_HEADERS['Content-Security-Policy']}; script-src 'self' 'unsafe-inline'; connect-src 'self' blob:; media-src blob:`,
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
};

function reply(res, status, headers, body) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(body);
}

async function serveFile(req, res, path) {
  const isTest = path.startsWith('/tests/');
  const headers = isTest ? TEST_HEADERS : SECURITY_HEADERS;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return reply(res, 405, headers, 'Método não permitido');
  }

  let decoded;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return reply(res, 400, headers, 'Caminho inválido');
  }

  const root = isTest ? TESTS_DIR : SITE_DIR;
  let relative = decoded.slice(isTest ? '/tests/'.length : 1);
  if (relative === '' || relative.endsWith('/')) relative += 'index.html';
  const file = resolve(root, relative);
  if (!file.startsWith(root + sep)) return reply(res, 403, headers, 'Acesso negado');

  let body;
  try {
    body = await readFile(file);
  } catch {
    return reply(res, 404, headers, 'Arquivo não encontrado');
  }
  const type = MIME_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
  reply(res, 200, { ...headers, 'Content-Type': type, 'Cache-Control': 'no-store' }, body);
}

/**
 * @param {object} [options]
 * @param {number} [options.port] 0 escolhe uma porta livre
 * @param {Record<string, (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => unknown>} [options.extraRoutes]
 *   rotas "MÉTODO /caminho", atendidas antes dos arquivos
 * @returns {Promise<{url: string, close: () => Promise<void>}>}
 */
export function startServer({ port = DEFAULT_PORT, extraRoutes = {} } = {}) {
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    const route = `${req.method} ${path}`;
    try {
      if (Object.hasOwn(extraRoutes, route)) await extraRoutes[route](req, res);
      else await serveFile(req, res, path);
    } catch (error) {
      console.error(error);
      if (res.headersSent) res.destroy();
      else reply(res, 500, {}, 'Erro no servidor');
    }
  });

  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, HOST, () => {
      done({
        url: `http://${HOST}:${server.address().port}`,
        close: () => new Promise((closed) => {
          server.close(() => closed());
          server.closeAllConnections();
        }),
      });
    });
  });
}

if (import.meta.main) {
  const { url } = await startServer();
  console.log(`Servidor local em ${url}`);
}
