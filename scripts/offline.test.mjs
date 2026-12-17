import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { downloadPageProblems, powershell51Problems, renderDownloadPage, toCrlf } from './pack-offline.mjs';
import { inlineBuiltHtml, offlineHtmlProblems } from './vite-shared.mjs';

test('offline HTML check accepts an inlined page and rejects external references', () => {
  const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'"><script type="module">console.log('ok')</script><style>body{}</style>`;
  assert.deepEqual(offlineHtmlProblems(html), []);
  assert.deepEqual(offlineHtmlProblems(html.replace("connect-src 'none'", "connect-src 'self'")), []);
  assert.ok(offlineHtmlProblems(html.replace("connect-src 'none'", 'connect-src https://example.com')).some((item) => /remote host/.test(item)));
  assert.ok(offlineHtmlProblems(`${html}<script src="./app.js"></script>`).some((item) => /script tag/.test(item)));
  assert.ok(offlineHtmlProblems(`${html}<script>fetch('https://example.com')</script>`).some((item) => /external URL/.test(item)));
  assert.ok(offlineHtmlProblems(html.replace("script-src 'unsafe-inline'", "script-src 'self'")).some((item) => /inlined script/.test(item)));
});

test('inlineBuiltHtml folds the single script and stylesheet into the document', () => {
  const html = '<link rel="stylesheet" href="./assets/index-abc.css"><script type="module" src="./assets/index-abc.js"></script>';
  const inlined = inlineBuiltHtml(html, {
    'assets/index-abc.js': { type: 'js', text: 'console.log("</script>")' },
    'assets/index-abc.css': { type: 'css', text: 'body{color:red}' },
  });
  assert.equal(inlined.includes('src='), false);
  assert.match(inlined, /<script type="module">/);
  assert.match(inlined, /<\\\/script>/);
  assert.match(inlined, /<style>/);
  assert.deepEqual(offlineHtmlProblems(`<meta http-equiv="Content-Security-Policy" content="script-src 'unsafe-inline'; connect-src 'none'">${inlined}`), []);
});

test('serve script stays on PowerShell 5.1 and the download page is relative', async () => {
  const script = await readFile(new URL('./ledgerline-serve.ps1', import.meta.url), 'utf8');
  assert.deepEqual(powershell51Problems(script), []);
  assert.match(script, /\/api\/models/);
  assert.match(script, /\/api\/chat/);
  assert.match(script, /GENAI_API_KEY/);
  assert.match(script, /ConvertTo-Json -InputObject \$Value -Depth 20/);
  assert.match(script, /AI not configured/);
  assert.match(script, /https:\/\/api\.genai\.mil\/v1/);
  assert.doesNotMatch(script, /Set-Content|Out-File|Add-Content/);
  assert.match(toCrlf('a\nb\r\nc'), /^a\r\nb\r\nc$/);
  const page = renderDownloadPage();
  assert.deepEqual(downloadPageProblems(page), []);
  assert.match(page, /href="\.\/ledgerline-offline\.zip"/);
  assert.match(page, /href="\.\/ledgerline-serve\.txt"/);
  assert.doesNotMatch(page, /\.ps1\.txt/);
});

test('offline vite config ignores the Pages base path', async () => {
  const offline = (await readFile(new URL('../vite.offline.config.ts', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
  const pages = await readFile(new URL('../vite.config.ts', import.meta.url), 'utf8');
  assert.match(offline, /base: '\.\/'/);
  assert.doesNotMatch(offline, /VITE_BASE_PATH|pagesBase/);
  assert.match(pages, /pagesBase\(process\.env\.VITE_BASE_PATH\)/);
  assert.match(pages, /buildDefines\(false\)/);
});
