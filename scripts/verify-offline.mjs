/**
 * Loads the offline build in headless Chrome with external hosts unresolvable.
 * Not part of npm test: it needs the offline build and a local Chrome.
 *
 *   npm run build:offline && node scripts/verify-offline.mjs
 *
 * A display (or the default DISPLAY) lets Chrome flush localStorage on exit, which
 * is what the browser-restart check needs. Without one, Chrome runs headless and
 * that restart check can miss the saved plan; reloading the same address still works.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'dist-offline', 'app');
const nestedRoot = path.join(root, 'dist-offline');
const chromeBin = process.env.CHROME_BIN || 'google-chrome';
const failures = [];

function fail(message) {
  failures.push(message);
  process.stderr.write(`FAIL ${message}\n`);
}

function contentType(file) {
  if (file.endsWith('.html')) return 'text/html; charset=utf-8';
  if (file.endsWith('.js') || file.endsWith('.mjs')) return 'application/javascript; charset=utf-8';
  if (file.endsWith('.css')) return 'text/css; charset=utf-8';
  if (file.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
}

function serve(rootDir, port) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
    requests.push(`${req.method} ${url.pathname}`);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end('Method not allowed');
      return;
    }
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (rel.includes('\0') || rel.includes('\\')) {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(rootDir, rel);
    const rootFull = `${path.resolve(rootDir)}${path.sep}`;
    if (!file.startsWith(rootFull)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': contentType(file), 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve({ server, requests }));
  });
}

function launchChrome(userDataDir, port) {
  const args = [
    '--disable-gpu',
    '--no-sandbox',
    '--window-size=1280,800',
    '--no-default-browser-check',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-extensions',
    '--no-pings',
    '--safebrowsing-disable-auto-update',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
    'about:blank',
  ];
  if (!process.env.DISPLAY) args.splice(1, 0, '--headless=new');
  const child = spawn(chromeBin, args, { stdio: 'ignore', detached: true });
  return child;
}

function stopChrome(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function waitForJson(url) {
  const started = Date.now();
  while (Date.now() - started < 10000) {
    try {
      const response = await fetch(url);
      if (response.ok) return response.json();
    } catch {
      // Chrome is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Chrome debugging port did not open: ${url}`);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const waiter = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
        else waiter.resolve(message.result);
      } else if (message.method) {
        this.events.push(message);
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.next;
    this.next += 1;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
}

function pageRequests(cdp, sessionId) {
  return cdp.events
    .filter((event) => event.sessionId === sessionId && event.method === 'Network.requestWillBeSent')
    .map((event) => event.params.request.url);
}

function externalUrls(urls) {
  return urls.filter((url) => {
    if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) return false;
    try {
      const host = new URL(url).hostname;
      return host !== '127.0.0.1' && host !== 'localhost';
    } catch {
      return true;
    }
  });
}

async function openPage(cdp, url) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__blobs = [];
      const origCreate = URL.createObjectURL.bind(URL);
      URL.createObjectURL = function(blob) { window.__blobs.push(blob); return origCreate(blob); };`,
  }, sessionId);
  await cdp.send('Page.navigate', { url }, sessionId);
  return { sessionId, targetId };
}

async function evaluate(cdp, sessionId, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }, sessionId);
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || JSON.stringify(result.exceptionDetails));
  }
  return result.result?.value;
}

async function waitFor(cdp, sessionId, expression, label) {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < 8000) {
    try {
      const value = await evaluate(cdp, sessionId, expression);
      if (value) return value;
    } catch (error) {
      lastError = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  let text = lastError;
  try {
    text = await evaluate(cdp, sessionId, 'document.body ? document.body.innerText.slice(0, 500) : "no body"');
  } catch {
    // The page may already be gone.
  }
  throw new Error(`Timed out waiting for ${label}. Page text: ${text}`);
}

async function connectChrome(port) {
  const version = await waitForJson(`http://127.0.0.1:${port}/json/version`);
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });
  return new Cdp(ws);
}

async function checkOrigin(cdp, url, { edit }) {
  const { sessionId } = await openPage(cdp, url);
  await waitFor(cdp, sessionId, 'Boolean(document.querySelector("[data-testid=load-sample]"))', 'load sample button');
  await evaluate(cdp, sessionId, 'document.querySelector("[data-testid=load-sample]").click()');
  await waitFor(
    cdp,
    sessionId,
    'Boolean(document.querySelector("[data-testid=gantt]")) && document.querySelectorAll("[data-testid^=\\"project-bar-\\"]").length > 0',
    'gantt project bars',
  );
  const gantt = await evaluate(cdp, sessionId, `(() => {
    const box = document.querySelector('[data-testid=gantt]').getBoundingClientRect();
    return { height: box.height, bars: document.querySelectorAll('[data-testid^="project-bar-"]').length };
  })()`);
  if (!(gantt.height > 40) || !(gantt.bars > 0)) fail(`${url} gantt did not render (${JSON.stringify(gantt)})`);
  else process.stdout.write(`gantt rendered at ${url} (${gantt.bars} project bars, height ${Math.round(gantt.height)})\n`);

  if (edit) {
    await evaluate(cdp, sessionId, `(() => {
      const input = document.querySelector('.inspector input');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(input, 'Fictional local edit');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return input.value;
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await evaluate(cdp, sessionId, `[...document.querySelectorAll('button')].find((button) => button.textContent === 'Save program').click()`);
    await waitFor(cdp, sessionId, 'document.title.includes("Fictional local edit")', 'saved program title');
    const stored = await evaluate(cdp, sessionId, `(() => {
      const raw = localStorage.getItem('ledgerline.program.v1');
      return raw ? JSON.parse(raw).name : null;
    })()`);
    if (stored !== 'Fictional local edit') fail(`edit was not stored, got ${stored}`);
    else process.stdout.write('edit stored in localStorage\n');

    const exported = await evaluate(cdp, sessionId, `(async () => {
      document.querySelector('[data-testid=export-json]').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      if (document.querySelector('[data-testid=include-snapshots]').checked) throw new Error('History must be opt-in');
      document.querySelector('.modal button.primary').click();
      const blob = window.__blobs.at(-1);
      if (!blob) return null;
      return blob.text();
    })()`);
    if (!exported || !exported.includes('"Fictional local edit"')) fail('export JSON did not contain the edited plan');
    else process.stdout.write(`export JSON ok (${exported.length} chars)\n`);

    await evaluate(cdp, sessionId, 'document.querySelector("[data-testid=clear-data]").click()');
    await waitFor(cdp, sessionId, 'Boolean(document.querySelector(".modal button.danger"))', 'clear confirmation');
    await evaluate(cdp, sessionId, 'document.querySelector(".modal button.danger").click()');
    await waitFor(cdp, sessionId, 'document.body.innerText.includes("Task-order planning board")', 'empty state after clear');
    const cleared = await evaluate(cdp, sessionId, 'localStorage.getItem("ledgerline.program.v1")');
    if (cleared) fail('localStorage still held a plan after clear');

    const file = path.join(root, 'dist-offline', 'round-trip.json');
    await writeFile(file, exported);
    await cdp.send('DOM.enable', {}, sessionId);
    const documentNode = await cdp.send('DOM.getDocument', {}, sessionId);
    const input = await cdp.send('DOM.querySelector', {
      nodeId: documentNode.root.nodeId,
      selector: '[data-testid=import-file]',
    }, sessionId);
    await cdp.send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [file] }, sessionId);
    await waitFor(cdp, sessionId, 'document.title.includes("Fictional local edit")', 'title after import');
    process.stdout.write('import restored the exported plan\n');
    await rm(file, { force: true });
  }

  await evaluate(cdp, sessionId, 'document.querySelector("[data-testid=diagnostics-toggle]").click()');
  const report = await waitFor(
    cdp,
    sessionId,
    'document.querySelector("[data-testid=diagnostics-log]")?.value || ""',
    'diagnostics log',
  );
  const errorLine = report.split('\n').find((line) => line.startsWith('Errors:')) ?? '';
  if (errorLine !== 'Errors: 0') fail(`${url} diagnostics errors were not zero:\n${report}`);
  else process.stdout.write(`diagnostics clean at ${url}\n`);
  if (edit) {
    if (!report.includes('Exported JSON as ')) fail('diagnostics did not record the export');
    if (!report.includes('Storage available: yes')) fail('diagnostics did not report storage');
    if (!report.includes('Last save: 20')) fail('diagnostics did not report a save time');
    if (!/Loaded .+\.json/.test(report)) fail('diagnostics did not record the import');
    await evaluate(cdp, sessionId, 'document.querySelector("[data-testid=diagnostics-copy]").click()');
    await waitFor(cdp, sessionId, 'document.querySelector(".diag-actions [role=status]")?.textContent || ""', 'copy result');
  }
  const gone = externalUrls(pageRequests(cdp, sessionId));
  if (gone.length > 0) fail(`${url} requested external URLs: ${gone.join(', ')}`);
  else process.stdout.write(`no external requests from ${url} (${pageRequests(cdp, sessionId).length} local requests)\n`);
  return { sessionId, report, requests: pageRequests(cdp, sessionId) };
}

async function main() {
  await readFile(path.join(appDir, 'index.html'));
  const rootServer = await serve(appDir, 8787);
  const nestedServer = await serve(nestedRoot, 8799);
  const profile = await mkdtemp(path.join(tmpdir(), 'ledgerline-chrome-'));
  const debugPort = 9333;
  let chrome = launchChrome(profile, debugPort);
  try {
    let cdp = await connectChrome(debugPort);
    const first = await checkOrigin(cdp, 'http://127.0.0.1:8787/', { edit: true });
    await cdp.send('Page.navigate', { url: 'about:blank' }, first.sessionId);
    await waitFor(cdp, first.sessionId, 'location.href === "about:blank"', 'left the app');
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8787/' }, first.sessionId);
    await waitFor(cdp, first.sessionId, 'document.title.includes("Fictional local edit")', 'plan after reloading the same tab');
    process.stdout.write('plan persisted after leaving and reopening the same address\n');
    try {
      await cdp.send('Browser.close');
    } catch {
      // The socket closes when the browser exits.
    }
    await stopChrome(chrome);

    chrome = launchChrome(profile, debugPort);
    cdp = await connectChrome(debugPort);
    const reopened = await openPage(cdp, 'http://127.0.0.1:8787/');
    await waitFor(cdp, reopened.sessionId, 'document.title.includes("Fictional local edit")', 'persisted plan after browser restart');
    const name = await evaluate(cdp, reopened.sessionId, `JSON.parse(localStorage.getItem('ledgerline.program.v1')).name`);
    if (name !== 'Fictional local edit') fail(`reopened browser stored ${name}`);
    else process.stdout.write('plan persisted after closing and reopening the browser\n');
    await evaluate(cdp, reopened.sessionId, 'document.querySelector("[data-testid=diagnostics-toggle]").click()');
    const persistedReport = await waitFor(
      cdp,
      reopened.sessionId,
      'document.querySelector("[data-testid=diagnostics-log]")?.value || ""',
      'diagnostics after reopen',
    );
    if (!persistedReport.split('\n').some((line) => line === 'Errors: 0')) fail(`reopened diagnostics:\n${persistedReport}`);
    if (!persistedReport.includes('Loaded the plan stored in this browser.')) fail('reopen did not log the stored plan');
    const persistedExternal = externalUrls(pageRequests(cdp, reopened.sessionId));
    if (persistedExternal.length > 0) fail(`reopen requested ${persistedExternal.join(', ')}`);
    cdp.ws.close();
    await stopChrome(chrome);

    const nestedProfile = await mkdtemp(path.join(tmpdir(), 'ledgerline-chrome-nested-'));
    chrome = launchChrome(nestedProfile, debugPort);
    cdp = await connectChrome(debugPort);
    const nested = await checkOrigin(cdp, 'http://127.0.0.1:8799/app/', { edit: false });
    const probe = await evaluate(cdp, nested.sessionId, `(async () => {
      try {
        await fetch('http://example.invalid/should-not-leave');
        return 'allowed';
      } catch (error) {
        return error && error.name ? error.name : 'blocked';
      }
    })()`);
    if (probe === 'allowed') fail('external fetch was allowed');
    else process.stdout.write(`external fetch blocked (${probe})\n`);
    const after = await waitFor(
      cdp,
      nested.sessionId,
      '(() => { const log = document.querySelector("[data-testid=diagnostics-log]"); return log && log.value.includes("Content security policy") ? log.value : ""; })()',
      'CSP diagnostic',
    );
    if (!after.includes('connect-src')) fail('diagnostics did not record the blocked connection');
    else process.stdout.write('diagnostics recorded the blocked connection\n');
    cdp.ws.close();
    await stopChrome(chrome);
    await rm(nestedProfile, { recursive: true, force: true });
  } finally {
    await stopChrome(chrome);
    rootServer.server.close();
    nestedServer.server.close();
    await rm(profile, { recursive: true, force: true });
  }

  process.stdout.write(`root server saw: ${rootServer.requests.join(', ')}\n`);
  process.stdout.write(`nested server saw: ${nestedServer.requests.join(', ')}\n`);
  const rootPaths = rootServer.requests.filter((line) => line.startsWith('GET ')).map((line) => line.slice(4));
  const unexpected = rootPaths.filter((item) => item !== '/' && item !== '/index.html' && item !== '/favicon.ico');
  if (unexpected.length > 0) fail(`root server received unexpected paths: ${unexpected.join(', ')}`);
  if (failures.length > 0) {
    process.stderr.write(`${failures.length} failure(s)\n`);
    process.exit(1);
  }
  process.stdout.write('offline verification passed\n');
}

await mkdir(appDir, { recursive: true }).catch(() => {});
main().catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exit(1);
});
