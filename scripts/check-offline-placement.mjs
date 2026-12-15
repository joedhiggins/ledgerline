import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILES = ['index.html', 'ledgerline-offline.zip', 'ledgerline-serve.txt'];

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * The live /offline/ directory must be the main build's copy.
 * A pull request publishes its own copy under preview/pr-<N>/offline/ and must
 * not be what is served at the live root.
 */
export async function assertOfflinePlacement({ siteDir, mainDistDir, previewDistDir }) {
  const mainOffline = path.join(mainDistDir, 'offline');
  const siteOffline = path.join(siteDir, 'offline');
  const mainHas = await exists(mainOffline);
  const siteHas = await exists(siteOffline);
  if (!mainHas && siteHas) {
    throw new Error('Pull request offline bundle landed on the live root');
  }
  if (mainHas && !siteHas) {
    throw new Error('Live root is missing the offline bundle from the main build');
  }
  if (!mainHas) return;

  for (const name of FILES) {
    const mainBytes = await readFile(path.join(mainOffline, name));
    const siteBytes = await readFile(path.join(siteOffline, name));
    if (!mainBytes.equals(siteBytes)) {
      throw new Error(`Live /offline/${name} does not match the main build`);
    }
  }

  if (!previewDistDir) return;
  const previewZip = path.join(previewDistDir, 'offline', 'ledgerline-offline.zip');
  if (!(await exists(previewZip))) return;
  const previewBytes = await readFile(previewZip);
  const siteBytes = await readFile(path.join(siteOffline, 'ledgerline-offline.zip'));
  if (previewBytes.equals(siteBytes)) {
    throw new Error('Live /offline/ is the pull request bundle');
  }
}

function flag(args, name) {
  const index = args.indexOf(name);
  if (index === -1 || index + 1 >= args.length) throw new Error(`Missing ${name}`);
  return args[index + 1];
}

async function main() {
  const args = process.argv.slice(2);
  await assertOfflinePlacement({
    siteDir: path.resolve(flag(args, '--site')),
    mainDistDir: path.resolve(flag(args, '--main-dist')),
    previewDistDir: args.includes('--preview-dist') ? path.resolve(flag(args, '--preview-dist')) : undefined,
  });
  process.stdout.write('Offline placement matches the main build\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
}
