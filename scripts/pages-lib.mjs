import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const LIVE_BASE = '/ledgerline/';
const KEEP_AT_ROOT = new Set(['preview', '.git']);

/** Absolute Vite base, always with a trailing slash. Defaults to the project Pages path. */
export function pagesBase(raw) {
  const value = (raw ?? '').trim() || LIVE_BASE;
  if (!value.startsWith('/') || value.startsWith('//')) {
    throw new Error(`VITE_BASE_PATH must be an absolute path, received ${JSON.stringify(raw ?? '')}`);
  }
  if (value.includes('..') || value.includes('\\') || value.includes('?') || value.includes('#')) {
    throw new Error(`VITE_BASE_PATH must be a plain path, received ${JSON.stringify(value)}`);
  }
  return value.endsWith('/') ? value : `${value}/`;
}

/** Script file name referenced by a built or live Ledgerline index.html. */
export function liveScriptName(html) {
  const match = String(html).match(/src="\/ledgerline\/assets\/(index-[A-Za-z0-9_-]+\.js)"/);
  return match ? match[1] : null;
}

export function previewSegment(pr) {
  const id = String(pr);
  if (!/^[1-9][0-9]*$/.test(id)) {
    throw new Error(`Invalid pull request number: ${JSON.stringify(pr)}`);
  }
  return `pr-${id}`;
}

async function copyContents(src, dest) {
  await mkdir(dest, { recursive: true });
  const entries = await readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.git') continue;
    await cp(path.join(src, entry.name), path.join(dest, entry.name), { recursive: true, force: true });
  }
}

/**
 * Update an assembled Pages tree.
 * `root` replaces everything except `preview/` (other pull requests stay put).
 * `preview` replaces only `preview/pr-<N>/`.
 * `remove-preview` deletes that folder.
 * A `.nojekyll` file is written so the tree is safe if it is ever served as a branch.
 */
export async function applySiteUpdate(siteDir, action) {
  if (action.type === 'root') {
    const entries = await readdir(siteDir);
    await Promise.all(
      entries
        .filter((name) => !KEEP_AT_ROOT.has(name))
        .map((name) => rm(path.join(siteDir, name), { recursive: true, force: true })),
    );
    await copyContents(action.distDir, siteDir);
  } else if (action.type === 'preview') {
    const dest = path.join(siteDir, 'preview', previewSegment(action.pr));
    await rm(dest, { recursive: true, force: true });
    await mkdir(path.dirname(dest), { recursive: true });
    await copyContents(action.distDir, dest);
  } else if (action.type === 'remove-preview') {
    await rm(path.join(siteDir, 'preview', previewSegment(action.pr)), { recursive: true, force: true });
  } else {
    throw new Error(`Unknown site update: ${action.type}`);
  }
  await writeFile(path.join(siteDir, '.nojekyll'), '');
}
