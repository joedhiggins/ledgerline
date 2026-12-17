import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** XML namespace URLs are identifiers, not hosts the page contacts. */
const ALLOWED_URLS = new Set([
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xlink',
  'http://www.w3.org/XML/1998/namespace',
  'http://www.w3.org/1998/Math/MathML',
]);

/**
 * Offline CSP. Scripts and styles are inlined into index.html, so there is no
 * same-origin script file for script-src 'self' to allow. A hash or nonce would
 * disable 'unsafe-inline', so this policy uses neither.
 * connect-src 'self' is only for the local server's /api proxy. The Pages
 * build keeps connect-src 'none'.
 */
export const OFFLINE_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
].join('; ');

export function packageVersion() {
  return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
}

export function gitCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'unknown';
  }
}

export function buildDefines(offline) {
  return {
    __LEDGERLINE_VERSION__: JSON.stringify(packageVersion()),
    __LEDGERLINE_COMMIT__: JSON.stringify(gitCommit()),
    __LEDGERLINE_OFFLINE__: offline ? 'true' : 'false',
  };
}

export function faviconDataUri() {
  const svg = readFileSync(join(root, 'public', 'favicon.svg'), 'utf8');
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function asText(source) {
  if (typeof source === 'string') return source;
  return Buffer.from(source).toString('utf8');
}

/** Replace dependency error-page URLs so the bundle does not name an external host. */
export function neutralizeExternalUrls(code) {
  return String(code)
    .replaceAll('https://react.dev/errors/', 'react-error/')
    .replaceAll('https://reactjs.org/docs/error-decoder.html', 'react-error-decoder');
}

function escapeScript(code) {
  return neutralizeExternalUrls(code).replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--');
}

function escapeStyle(code) {
  return String(code).replaceAll('</style', '<\\/style');
}

/**
 * Inline the single JS chunk and CSS asset into an HTML document.
 * `files` maps output paths to `{ type: 'js' | 'css', text }`.
 */
export function inlineBuiltHtml(html, files) {
  const names = Object.keys(files);
  const jsNames = names.filter((name) => files[name].type === 'js');
  const cssNames = names.filter((name) => files[name].type === 'css');
  if (jsNames.length !== 1) {
    throw new Error(`Expected one JavaScript file, found ${jsNames.length}: ${jsNames.join(', ') || '(none)'}`);
  }
  if (cssNames.length !== 1) {
    throw new Error(`Expected one stylesheet, found ${cssNames.length}: ${cssNames.join(', ') || '(none)'}`);
  }

  let result = String(html);
  result = result.replace(/<link\b[^>]*\brel\s*=\s*["']modulepreload["'][^>]*>\s*/gi, '');

  const scriptRe = /<script\b[^>]*\bsrc\s*=\s*["'][^"']+\.js["'][^>]*>\s*<\/script>/gi;
  const scripts = result.match(scriptRe) ?? [];
  if (scripts.length !== 1) {
    throw new Error(`Expected one external script tag, found ${scripts.length}`);
  }
  const js = escapeScript(files[jsNames[0]].text);
  result = result.replace(scriptRe, () => `<script type="module">\n${js}\n</script>`);

  const linkRe = /<link\b[^>]*\bhref\s*=\s*["'][^"']+\.css["'][^>]*>/gi;
  const links = result.match(linkRe) ?? [];
  if (links.length !== 1) {
    throw new Error(`Expected one stylesheet link, found ${links.length}`);
  }
  const css = escapeStyle(files[cssNames[0]].text);
  result = result.replace(linkRe, () => `<style>\n${css}\n</style>`);
  return result;
}

/** Problems that mean the offline page could reach outside the local file. */
export function offlineHtmlProblems(html) {
  const text = String(html);
  const problems = [];
  const connect = text.match(/connect-src\s+([^;]+)/i);
  if (!connect) problems.push('missing connect-src');
  else {
    if (!/'(?:none|self)'/.test(connect[1])) problems.push('connect-src must be none or self');
    if (/https?:|wss?:|\*/.test(connect[1])) problems.push('connect-src names a remote host');
  }
  if (!text.includes("script-src 'unsafe-inline'")) problems.push('CSP does not allow the inlined script');
  if (/script-src[^;]*'nonce-|script-src[^;]*'sha(?:256|384|512)-/i.test(text)) {
    problems.push('a CSP hash or nonce would disable unsafe-inline');
  }
  if (/<script\b[^>]*\bsrc\s*=/i.test(text)) problems.push('a script tag still points at a file');
  if (/<link\b[^>]*\brel\s*=\s*["']stylesheet["']/i.test(text)) problems.push('a stylesheet is still a separate file');
  if (/<link\b[^>]*\brel\s*=\s*["']modulepreload["']/i.test(text)) problems.push('modulepreload is still present');
  if (/navigator\.serviceWorker|serviceWorker\.register|new\s+ServiceWorker/i.test(text)) {
    problems.push('service worker registration');
  }
  if (/sourceMappingURL/i.test(text)) problems.push('source map reference');
  if (/\b(?:src|href)\s*=\s*["']\//i.test(text)) problems.push('root-absolute path');
  if (/\b(?:src|href)\s*=\s*["']https?:/i.test(text)) problems.push('external src or href');
  if (/\b(?:src|href)\s*=\s*["']\/\//i.test(text)) problems.push('protocol-relative URL');
  if (/["']\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text)) problems.push('protocol-relative host');

  const urls = text.match(/\bhttps?:\/\/[^\s"'`<>\\)]+/gi) ?? [];
  for (const match of urls) {
    const bare = match.replace(/[),.;]+$/g, '');
    if (!ALLOWED_URLS.has(bare)) problems.push(`external URL ${bare}`);
  }
  return problems;
}

export function offlineBundlePlugin() {
  const favicon = faviconDataUri();
  return {
    name: 'ledgerline-offline-bundle',
    enforce: 'post',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html
          .replaceAll('__LEDGERLINE_CSP__', OFFLINE_CSP)
          .replaceAll('href="./favicon.svg"', `href="${favicon}"`);
      },
    },
    generateBundle(_options, bundle) {
      const htmlName = Object.keys(bundle).find((name) => name.endsWith('.html'));
      if (!htmlName) throw new Error('Offline build produced no index.html');
      const htmlAsset = bundle[htmlName];
      const files = {};
      for (const [name, item] of Object.entries(bundle)) {
        if (item.type === 'chunk' && name.endsWith('.js')) {
          files[name] = { type: 'js', text: item.code };
        } else if (item.type === 'asset' && name.endsWith('.css')) {
          files[name] = { type: 'css', text: asText(item.source) };
        }
      }
      const source = inlineBuiltHtml(asText(htmlAsset.source), files);
      const problems = offlineHtmlProblems(source);
      if (problems.length > 0) {
        this.error(`Offline bundle is not self-contained:\n${problems.join('\n')}`);
      }
      htmlAsset.source = source;
      for (const name of Object.keys(files)) delete bundle[name];
    },
  };
}
