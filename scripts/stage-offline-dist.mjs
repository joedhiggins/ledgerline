import { access, cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPreviewDir } from './pack-offline.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'dist-offline', 'preview');
const dest = path.join(root, 'dist', 'offline');

/**
 * Copy the offline download page into the Pages dist.
 * The app index.html is left as the normal Pages build.
 */
async function main() {
  await access(path.join(root, 'dist', 'index.html'));
  await access(path.join(source, 'index.html'));
  await rm(dest, { recursive: true, force: true });
  await cp(source, dest, { recursive: true });
  await checkPreviewDir(dest);
  process.stdout.write(`Staged offline downloads at ${path.relative(root, dest)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
}
