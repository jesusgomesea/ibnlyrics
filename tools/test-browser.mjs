// Roda tests/browser/ no Chrome ou Edge instalado.
// Uso: node tools/test-browser.mjs [filtro]   ex.: node tools/test-browser.mjs render
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './serve.mjs';

const BROWSERS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
/** Sobra para sete temas em um computador ocupado. */
const TIMEOUT_MS = 1_200_000;

function findBrowser() {
  const override = process.env.CHROME_PATH;
  const found = (override ? [override] : BROWSERS).find((path) => existsSync(path));
  if (!found) {
    throw new Error(override
      ? `CHROME_PATH não existe: ${override}`
      : 'Chrome e Edge não encontrados. Informe o caminho em CHROME_PATH.');
  }
  return found;
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req.setEncoding('utf8')) body += chunk;
  return JSON.parse(body);
}

function printTest({ file, name, ok, ms, error }) {
  console.log(`${ok ? 'ok   ' : 'FALHA'} ${file} > ${name} (${Math.round(ms)} ms)`);
  if (!ok) console.log(`      ${String(error).replaceAll('\n', '\n      ')}`);
}

/** Encerra somente a árvore do processo iniciado aqui. */
async function killTree(child) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  const exited = new Promise((done) => child.once('exit', done));
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGKILL');
  }
  await exited;
}

/** @returns {Promise<boolean>} se todos os testes passaram */
async function run(filter) {
  const browser = findBrowser();
  let settle;
  const finished = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  finished.catch(() => {}); // a falha é tratada no await abaixo

  // Antes de criar qualquer coisa: Ctrl+C sempre passa pela limpeza do finally.
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
    settle.reject(new Error('Interrompido.'));
  };
  process.on('SIGINT', interrupt);

  let server;
  let profile;
  let child;
  let timer;
  try {
    server = await startServer({
      port: 0,
      extraRoutes: {
        // Um teste por vez, para a lista aparecer durante a execução.
        'POST /__test': async (req, res) => {
          printTest(await readJson(req));
          res.writeHead(204).end();
        },
        'POST /__result': async (req, res) => {
          const summary = await readJson(req);
          res.writeHead(204).end();
          settle.resolve(summary);
        },
      },
    });
    profile = await mkdtemp(join(tmpdir(), 'criador-fundos-teste-'));
    if (interrupted) await finished; // rejeita: nem abre o navegador
    child = spawn(browser, [
      '--headless=new',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--window-size=1280,800',
      `${server.url}/tests/browser/?filter=${encodeURIComponent(filter)}`,
    ], { stdio: 'ignore' });
    child.once('error', settle.reject);
    child.once('exit', (code) => settle.reject(new Error(`O navegador fechou antes do fim (código ${code}).`)));
    timer = setTimeout(
      () => settle.reject(new Error(`Tempo esgotado após ${TIMEOUT_MS / 1000} s.`)),
      TIMEOUT_MS,
    );

    const { passed, failed, gpu } = await finished;
    console.log(`\n${passed} de ${passed + failed} passaram. GPU: ${gpu}`);
    return failed === 0 && passed > 0;
  } finally {
    clearTimeout(timer);
    if (child) await killTree(child);
    await server?.close();
    // O Windows pode demorar a soltar os arquivos do perfil.
    if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    process.off('SIGINT', interrupt);
  }
}

try {
  process.exitCode = (await run(process.argv[2] ?? '')) ? 0 : 1;
} catch (error) {
  console.error(`FALHA ${error.message}`);
  process.exitCode = 1;
}
