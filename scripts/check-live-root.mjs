import { liveScriptName } from './pages-lib.mjs';

function flag(name) {
  const index = process.argv.indexOf(name);
  if (index === -1 || index + 1 >= process.argv.length) throw new Error(`Missing ${name}`);
  return process.argv[index + 1];
}

const expected = flag('--expected');
const repository = process.env.GITHUB_REPOSITORY ?? '';
const [owner, repo] = repository.split('/');
if (!owner || !repo) throw new Error('Set GITHUB_REPOSITORY');
const page = `https://${owner}.github.io/${repo}/`;
const runId = process.env.GITHUB_RUN_ID ?? 'local';

let found = null;
for (let attempt = 1; attempt <= 12; attempt += 1) {
  const response = await fetch(`${page}?deploy=${runId}-${attempt}`, { cache: 'no-store' });
  const html = await response.text();
  found = liveScriptName(html);
  process.stdout.write(`attempt ${attempt}: ${found ?? 'no script'} (${response.status})\n`);
  if (found === expected) break;
  await new Promise((resolve) => setTimeout(resolve, 10000));
}

if (found !== expected) {
  throw new Error(`Live root script was ${found ?? 'missing'}, expected ${expected}`);
}

const asset = await fetch(`${page}assets/${expected}`, { cache: 'no-store' });
if (!asset.ok) throw new Error(`Live script ${expected} returned ${asset.status}`);
process.stdout.write(`Live root matches ${expected}\n`);
