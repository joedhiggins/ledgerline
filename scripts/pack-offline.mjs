import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { offlineHtmlProblems } from './vite-shared.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist-offline');
const appDir = path.join(distDir, 'app');
const scriptSource = path.join(root, 'scripts', 'ledgerline-serve.ps1');
const zipPath = path.join(distDir, 'ledgerline-offline.zip');
const previewDir = path.join(distDir, 'preview');

export function toCrlf(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
}

export function powershell51Problems(source) {
  const problems = [];
  if (/\?\?/.test(source)) problems.push('PowerShell 7 null-coalescing');
  if (/\?\./.test(source)) problems.push('PowerShell 7 null-conditional');
  if (/&&|\|\|/.test(source)) problems.push('PowerShell 7 pipeline chain');
  if (!source.includes("Prefixes.Add('http://localhost:8787/')") && !source.includes('http://localhost:8787/')) {
    problems.push('missing localhost prefix');
  }
  if (!source.includes('application/javascript')) problems.push('missing JavaScript MIME type');
  if (!source.includes('text/css')) problems.push('missing CSS MIME type');
  if (!source.includes("method -ne 'GET'") && !source.includes('$method -ne \'GET\'')) problems.push('missing GET-only check');
  if (/urlacl|netsh/i.test(source)) problems.push('URL reservation');
  if (/Net\.WebClient|\bcurl\b|Invoke-RestMethod/i.test(source)) problems.push('unexpected web client');
  if (/Invoke-WebRequest/i.test(source) && !source.includes('https://api.genai.mil/v1')) {
    problems.push('outbound request is not the model API');
  }
  if (/Set-Content[\s\S]{0,120}ApiKey|Out-File[\s\S]{0,120}ApiKey|Add-Content[\s\S]{0,120}ApiKey/.test(source)) {
    problems.push('API key written to disk');
  }
  if (/Write-Host[^\r\n]*\$ApiKey|Write-Output[^\r\n]*\$ApiKey/.test(source)) problems.push('API key logged');
  if (!source.includes("$segment -eq '..'")) problems.push('missing parent-segment rejection');
  if (/[^\n\r\t\x20-\x7E]/.test(source)) problems.push('non-ASCII text');
  return problems;
}

export function renderDownloadPage() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'" />
    <title>Ledgerline offline copy</title>
    <style>
      body { margin: 32px auto; max-width: 40rem; color: #1a2330; font: 16px/1.5 "Segoe UI", Helvetica, sans-serif; }
      a { color: #1a6b66; }
      code { font-family: Consolas, ui-monospace, monospace; }
    </style>
  </head>
  <body>
    <h1>Ledgerline offline copy</h1>
    <p>Download these files on a computer that can reach this page, then copy them to the computer where the board should run. That computer does not need access to this site. The page you are reading does not load anything from another host.</p>
    <ul>
      <li><a href="./ledgerline-offline.zip">ledgerline-offline.zip</a> contains an <code>app</code> folder and <code>ledgerline-serve.ps1</code>.</li>
      <li><a href="./ledgerline-serve.txt">ledgerline-serve.txt</a> is the same server script as plain text. If you save it on its own, name the file <code>ledgerline-serve.ps1</code>.</li>
    </ul>
    <h2>Run it</h2>
    <ol>
      <li>Unzip <code>ledgerline-offline.zip</code>. Leave <code>app</code> next to <code>ledgerline-serve.ps1</code>.</li>
      <li>Open PowerShell in that folder.</li>
      <li>Run <code>powershell -NoProfile -ExecutionPolicy Bypass -File .\\ledgerline-serve.ps1</code></li>
      <li>Open <a href="http://localhost:8787/">http://localhost:8787/</a>. Close the PowerShell window to stop the server.</li>
      <li>The planning assistant is off until you open it. If a model API key is in the environment, or you enter one when asked, the same server forwards assistant requests. The key stays in that PowerShell process. With no key, the assistant says it is not configured. Mock mode on the public preview does not need a key.</li>
    </ol>
    <h2>Check</h2>
    <ul>
      <li>The timeline renders.</li>
      <li>Editing a field and saving it sticks.</li>
      <li>Closing the browser and opening http://localhost:8787/ again shows the same plan.</li>
      <li>Import JSON and Export JSON round-trip a file.</li>
      <li>Diagnostics, at the lower left, shows no errors.</li>
    </ul>
  </body>
</html>
`;
}

export function downloadPageProblems(html) {
  const problems = [];
  if (!html.includes('href="./ledgerline-offline.zip"')) problems.push('zip link is not relative');
  if (!html.includes('href="./ledgerline-serve.txt"')) problems.push('script link is not relative');
  if (html.includes('.ps1.txt')) problems.push('script name looks like a double extension');
  if (/\bhttps?:\/\/(?!localhost(?::|\/))/i.test(html)) problems.push('download page names an external host');
  if (/<script\b/i.test(html)) problems.push('download page has a script');
  return problems;
}

const zipIo = { maxBuffer: 32 * 1024 * 1024 };

async function readZipNames(zip) {
  const listed = execFileSync(
    'python3',
    ['-c', 'import sys, zipfile; print("\\n".join(zipfile.ZipFile(sys.argv[1]).namelist()))', zip],
    { encoding: 'utf8', maxBuffer: zipIo.maxBuffer },
  );
  return listed.split('\n').filter(Boolean);
}

async function readZipText(zip, name) {
  return execFileSync(
    'python3',
    ['-c', 'import sys, zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))', zip, name],
    zipIo,
  );
}

export async function checkPreviewDir(dir) {
  const indexPath = path.join(dir, 'index.html');
  const zip = path.join(dir, 'ledgerline-offline.zip');
  const txtPath = path.join(dir, 'ledgerline-serve.txt');
  const page = await readFile(indexPath, 'utf8');
  const pageProblems = downloadPageProblems(page);
  if (pageProblems.length > 0) {
    throw new Error(`Offline download page:\n${pageProblems.join('\n')}`);
  }
  const names = await readZipNames(zip);
  const allowed = new Set(['app/', 'app/index.html', 'ledgerline-serve.ps1']);
  const unexpected = names.filter((name) => !allowed.has(name));
  if (unexpected.length > 0 || !names.includes('app/index.html') || !names.includes('ledgerline-serve.ps1')) {
    throw new Error(`Unexpected zip entries: ${names.join(', ')}`);
  }
  const html = (await readZipText(zip, 'app/index.html')).toString('utf8');
  const htmlProblems = offlineHtmlProblems(html);
  if (htmlProblems.length > 0) {
    throw new Error(`Zipped app:\n${htmlProblems.join('\n')}`);
  }
  const scriptInZip = await readZipText(zip, 'ledgerline-serve.ps1');
  const scriptTxt = await readFile(txtPath);
  if (!scriptInZip.equals(scriptTxt)) {
    throw new Error('ledgerline-serve.txt does not match the script inside the zip');
  }
  if (scriptTxt.includes(Buffer.from('.ps1.txt'))) {
    throw new Error('serve script text mentions a double extension');
  }
  const scriptProblems = powershell51Problems(scriptTxt.toString('utf8'));
  if (scriptProblems.length > 0) {
    throw new Error(`Serve script:\n${scriptProblems.join('\n')}`);
  }
}

async function packOffline() {
  const indexPath = path.join(appDir, 'index.html');
  const html = await readFile(indexPath, 'utf8');
  const problems = offlineHtmlProblems(html);
  if (problems.length > 0) {
    throw new Error(`Offline app failed checks:\n${problems.join('\n')}`);
  }
  const entries = await readdir(appDir);
  await Promise.all(
    entries
      .filter((name) => name !== 'index.html')
      .map((name) => rm(path.join(appDir, name), { recursive: true, force: true })),
  );

  const script = toCrlf(await readFile(scriptSource, 'utf8'));
  const scriptProblems = powershell51Problems(script);
  if (scriptProblems.length > 0) {
    throw new Error(`Serve script:\n${scriptProblems.join('\n')}`);
  }
  const page = renderDownloadPage();
  const pageProblems = downloadPageProblems(page);
  if (pageProblems.length > 0) {
    throw new Error(`Download page:\n${pageProblems.join('\n')}`);
  }

  const staging = path.join(distDir, '.staging');
  await rm(staging, { recursive: true, force: true });
  await mkdir(path.join(staging, 'app'), { recursive: true });
  await cp(indexPath, path.join(staging, 'app', 'index.html'));
  await writeFile(path.join(staging, 'ledgerline-serve.ps1'), script);
  await rm(zipPath, { force: true });
  execFileSync('zip', ['-X', '-r', zipPath, 'app', 'ledgerline-serve.ps1'], { cwd: staging });
  await rm(staging, { recursive: true, force: true });

  await rm(previewDir, { recursive: true, force: true });
  await mkdir(previewDir, { recursive: true });
  await writeFile(path.join(previewDir, 'index.html'), page);
  await cp(zipPath, path.join(previewDir, 'ledgerline-offline.zip'));
  await writeFile(path.join(previewDir, 'ledgerline-serve.txt'), script);
  await checkPreviewDir(previewDir);
  process.stdout.write(`Wrote ${path.relative(root, zipPath)}\n`);
}

async function main() {
  const checkIndex = process.argv.indexOf('--check');
  if (checkIndex !== -1) {
    const dir = process.argv[checkIndex + 1];
    if (!dir) throw new Error('Usage: pack-offline.mjs --check <preview-dir>');
    await checkPreviewDir(path.resolve(dir));
    process.stdout.write(`Checked ${dir}\n`);
    return;
  }
  await packOffline();
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
}
