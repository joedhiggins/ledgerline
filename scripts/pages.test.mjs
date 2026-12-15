import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertOfflinePlacement } from './check-offline-placement.mjs';
import { pagesBase, applySiteUpdate, previewSegment, liveScriptName } from './pages-lib.mjs';
import { publishSite } from './publish-pages.mjs';
import { commentBody } from './preview-comment.mjs';

test('pagesBase defaults to the project path and normalizes a preview path', () => {
  assert.equal(pagesBase(undefined), '/ledgerline/');
  assert.equal(pagesBase(''), '/ledgerline/');
  assert.equal(pagesBase('  '), '/ledgerline/');
  assert.equal(pagesBase('/ledgerline/preview/pr-12'), '/ledgerline/preview/pr-12/');
  assert.equal(pagesBase('/ledgerline/preview/pr-12/'), '/ledgerline/preview/pr-12/');
});

test('pagesBase rejects relative paths and traversal', () => {
  assert.throws(() => pagesBase('ledgerline/'), /absolute path/);
  assert.throws(() => pagesBase('//ledgerline/'), /absolute path/);
  assert.throws(() => pagesBase('/ledgerline/../etc/'), /plain path/);
});

test('previewSegment only accepts pull request numbers', () => {
  assert.equal(previewSegment(4), 'pr-4');
  assert.throws(() => previewSegment('0'), /Invalid pull request/);
  assert.throws(() => previewSegment('1/../../x'), /Invalid pull request/);
  assert.throws(() => previewSegment('pr-2'), /Invalid pull request/);
});

async function dist(dir, html) {
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await writeFile(path.join(dir, 'index.html'), html);
  await writeFile(path.join(dir, 'assets', 'app.js'), html);
}

test('root update keeps other previews and preview update stays in its folder', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ledgerline-site-'));
  try {
    const live = path.join(root, 'live');
    const preview = path.join(root, 'preview-dist');
    const site = path.join(root, 'site');
    await mkdir(site);
    await dist(live, '<script src="/ledgerline/assets/app.js"></script>');
    await dist(preview, '<script src="/ledgerline/preview/pr-7/assets/app.js"></script>');
    await applySiteUpdate(site, { type: 'preview', pr: 3, distDir: preview });
    await applySiteUpdate(site, { type: 'root', distDir: live });
    await applySiteUpdate(site, { type: 'preview', pr: 7, distDir: preview });

    const liveHtml = await readFile(path.join(site, 'index.html'), 'utf8');
    const previewHtml = await readFile(path.join(site, 'preview', 'pr-7', 'index.html'), 'utf8');
    const older = await readFile(path.join(site, 'preview', 'pr-3', 'index.html'), 'utf8');
    assert.match(liveHtml, /\/ledgerline\/assets\/app\.js/);
    assert.doesNotMatch(liveHtml, /\/preview\/pr-/);
    assert.match(previewHtml, /\/ledgerline\/preview\/pr-7\/assets\/app\.js/);
    assert.match(older, /\/ledgerline\/preview\/pr-7\/assets\/app\.js/);
    assert.equal(await readFile(path.join(site, '.nojekyll'), 'utf8'), '');

    await applySiteUpdate(site, { type: 'remove-preview', pr: 7 });
    await assert.rejects(readFile(path.join(site, 'preview', 'pr-7', 'index.html')));
    assert.match(await readFile(path.join(site, 'index.html'), 'utf8'), /\/ledgerline\/assets\/app\.js/);
    assert.match(await readFile(path.join(site, 'preview', 'pr-3', 'index.html'), 'utf8'), /pr-7/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('publishing to a bare repository keeps every preview across live updates', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ledgerline-git-'));
  try {
    const remote = path.join(root, 'remote.git');
    const live = path.join(root, 'live');
    const first = path.join(root, 'pr1');
    const second = path.join(root, 'pr2');
    const output = path.join(root, 'out');
    execFileSync('git', ['init', '--bare', '-b', 'main', remote]);
    await dist(live, 'LIVE /ledgerline/assets/app.js');
    await dist(first, 'ONE /ledgerline/preview/pr-1/assets/app.js');
    await dist(second, 'TWO /ledgerline/preview/pr-2/assets/app.js');

    const created = await publishSite({
      remote,
      action: {
        type: 'preview',
        pr: 1,
        distDir: first,
        rootDistDir: live,
        message: 'Publish preview for pull request #1',
      },
      outputDir: output,
    });
    assert.equal(created.changed, true);
    assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /^LIVE /);
    assert.match(await readFile(path.join(output, 'preview', 'pr-1', 'index.html'), 'utf8'), /^ONE /);

    await publishSite({
      remote,
      action: {
        type: 'preview',
        pr: 2,
        distDir: second,
        rootDistDir: live,
        message: 'Publish preview for pull request #2',
      },
      outputDir: output,
    });
    assert.match(await readFile(path.join(output, 'preview', 'pr-1', 'index.html'), 'utf8'), /^ONE /);
    assert.match(await readFile(path.join(output, 'preview', 'pr-2', 'index.html'), 'utf8'), /^TWO /);
    assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /^LIVE /);

    const removed = await publishSite({
      remote,
      action: { type: 'remove-preview', pr: 1, message: 'Remove preview for pull request #1' },
      outputDir: output,
    });
    assert.equal(removed.changed, true);
    await assert.rejects(readFile(path.join(output, 'preview', 'pr-1', 'index.html')));
    assert.match(await readFile(path.join(output, 'preview', 'pr-2', 'index.html'), 'utf8'), /^TWO /);
    assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /^LIVE /);

    const again = await publishSite({
      remote,
      action: { type: 'remove-preview', pr: 1, message: 'Remove preview for pull request #1' },
      outputDir: output,
    });
    assert.equal(again.changed, false);

    const refreshed = path.join(root, 'refreshed');
    await dist(refreshed, 'NEXT src="/ledgerline/assets/index-AbCd1234.js"');
    const replaced = await publishSite({
      remote,
      action: {
        type: 'remove-preview',
        pr: 2,
        rootDistDir: refreshed,
        message: 'Remove preview for pull request #2 and refresh the live root',
      },
      outputDir: output,
    });
    assert.equal(replaced.changed, true);
    assert.equal(liveScriptName(await readFile(path.join(output, 'index.html'), 'utf8')), 'index-AbCd1234.js');
    await assert.rejects(readFile(path.join(output, 'preview', 'pr-2', 'index.html')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Pages upload and deploy are separate jobs so the artifact list can catch up', async () => {
  for (const file of ['.github/workflows/preview.yml', '.github/workflows/pages.yml']) {
    const yaml = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    const jobs = Object.fromEntries(
      (yaml.split(/^jobs:\n/m)[1] ?? '').split(/\n(?=  [a-z0-9-]+:\n)/).map((chunk) => {
        const name = chunk.match(/^  ([a-z0-9-]+):/)?.[1];
        return [name, chunk];
      }),
    );
    const uploadJobs = Object.entries(jobs).filter(([, body]) => body.includes('actions/upload-pages-artifact@'));
    const deployJobs = Object.entries(jobs).filter(([, body]) => body.includes('actions/deploy-pages@'));
    assert.ok(uploadJobs.length > 0, file);
    assert.ok(deployJobs.length > 0, file);
    for (const [name, body] of uploadJobs) {
      assert.equal(body.includes('actions/deploy-pages@'), false, `${file} job ${name} uploads and deploys together`);
      assert.match(body, /include-hidden-files: true/, `${file} job ${name} drops .nojekyll`);
    }
    for (const [name, body] of deployJobs) {
      const needs = body.match(/needs: \[?([^\n\]]+)/);
      assert.ok(needs, `${file} job ${name} has no needs`);
      const needed = needs[1].split(',').map((item) => item.trim());
      assert.ok(
        needed.some((job) => uploadJobs.some(([uploadName]) => uploadName === job)),
        `${file} job ${name} does not wait for the upload`,
      );
    }
    assert.doesNotMatch(
      yaml,
      /actions\/(?:checkout|setup-node|upload-artifact|download-artifact|upload-pages-artifact|deploy-pages)@v[1-4]\b/,
      file,
    );
    assert.match(yaml, /^concurrency:\n {2}group: pages\n {2}cancel-in-progress: false$/m, file);
    assert.equal((yaml.match(/group: pages/g) ?? []).length, 1, file);
    const verify = jobs.verify;
    assert.ok(verify, `${file} is missing the verify job`);
    assert.match(verify, /check-live-root\.mjs/, file);
    for (const [name, body] of Object.entries(jobs)) {
      assert.equal(body.includes('\n    concurrency:'), false, `${file} job ${name} has its own concurrency group`);
      if (body.includes('publish-pages.mjs')) {
        assert.match(body, /ref: main/, `${file} job ${name} must build current main while publishing`);
      }
    }
  }
});

test('live deploy publishes offline and a preview cannot replace it', async () => {
  const preview = await readFile(new URL('../.github/workflows/preview.yml', import.meta.url), 'utf8');
  const pages = await readFile(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
  assert.match(pages, /npm run build:offline/);
  assert.match(pages, /stage-offline-dist\.mjs/);
  assert.match(pages, /check-offline-placement\.mjs --site site --main-dist dist/);
  assert.doesNotMatch(pages, /if grep -q '"build:offline"'/);
  assert.match(preview, /npm run build:offline/);
  assert.match(preview, /pack-offline\.mjs --check dist\/offline/);
  assert.equal((preview.match(/if grep -q '"build:offline"' package\.json; then/g) ?? []).length, 2);
  assert.match(preview, /--preview-dist preview-dist/);
  assert.doesNotMatch(preview, /Offline bundle landed on the live root/);
  assert.doesNotMatch(preview, /preview-dist\/offline/);
});

test('a root update keeps the main offline bundle and leaves the preview bundle in its folder', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ledgerline-offline-place-'));
  try {
    const site = path.join(root, 'site');
    const mainDist = path.join(root, 'main');
    const previewDist = path.join(root, 'preview');
    await mkdir(site, { recursive: true });
    for (const [dir, stamp] of [[mainDist, 'MAIN'], [previewDist, 'PULL']]) {
      await mkdir(path.join(dir, 'offline'), { recursive: true });
      await writeFile(path.join(dir, 'index.html'), `${stamp} app`);
      for (const name of ['index.html', 'ledgerline-offline.zip', 'ledgerline-serve.txt']) {
        await writeFile(path.join(dir, 'offline', name), `${stamp} ${name}`);
      }
    }
    await applySiteUpdate(site, { type: 'preview', pr: 4, distDir: previewDist });
    await applySiteUpdate(site, { type: 'root', distDir: mainDist });
    assert.equal(await readFile(path.join(site, 'offline', 'ledgerline-offline.zip'), 'utf8'), 'MAIN ledgerline-offline.zip');
    assert.equal(await readFile(path.join(site, 'preview', 'pr-4', 'offline', 'ledgerline-offline.zip'), 'utf8'), 'PULL ledgerline-offline.zip');
    await assertOfflinePlacement({ siteDir: site, mainDistDir: mainDist, previewDistDir: previewDist });

    const replaced = path.join(root, 'next-main');
    await mkdir(path.join(replaced, 'offline'), { recursive: true });
    await writeFile(path.join(replaced, 'index.html'), 'NEXT app');
    for (const name of ['index.html', 'ledgerline-offline.zip', 'ledgerline-serve.txt']) {
      await writeFile(path.join(replaced, 'offline', name), `NEXT ${name}`);
    }
    await applySiteUpdate(site, { type: 'root', distDir: replaced });
    assert.equal(await readFile(path.join(site, 'offline', 'ledgerline-offline.zip'), 'utf8'), 'NEXT ledgerline-offline.zip');
    assert.equal(await readFile(path.join(site, 'preview', 'pr-4', 'offline', 'ledgerline-offline.zip'), 'utf8'), 'PULL ledgerline-offline.zip');
    await assert.rejects(
      assertOfflinePlacement({ siteDir: site, mainDistDir: mainDist, previewDistDir: previewDist }),
      /does not match the main build/,
    );
    await assert.rejects(
      assertOfflinePlacement({ siteDir: site, mainDistDir: path.join(root, 'empty'), previewDistDir: previewDist }),
      /landed on the live root/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('liveScriptName reads the root script from a built index', () => {
  assert.equal(
    liveScriptName('<script type="module" src="/ledgerline/assets/index-AbCd1234.js"></script>'),
    'index-AbCd1234.js',
  );
  assert.equal(liveScriptName('<script src="/ledgerline/preview/pr-4/assets/index-AbCd1234.js"></script>'), null);
});

test('preview comment names the stable preview URL and the live site', () => {
  process.env.GITHUB_REPOSITORY = 'joedhiggins/ledgerline';
  const posted = commentBody({ pr: '8', sha: 'abc123', removed: false });
  assert.match(posted, /<!-- ledgerline-preview -->/);
  assert.match(posted, /https:\/\/joedhiggins\.github\.io\/ledgerline\/preview\/pr-8\//);
  assert.match(posted, /https:\/\/joedhiggins\.github\.io\/ledgerline\/preview\/pr-8\/offline\//);
  assert.match(posted, /ledgerline-offline\.zip/);
  assert.match(posted, /ledgerline-serve\.txt/);
  assert.doesNotMatch(posted, /\.ps1\.txt/);
  assert.match(posted, /`abc123`/);
  assert.match(posted, /https:\/\/joedhiggins\.github\.io\/ledgerline\//);
  const removed = commentBody({ pr: '8', sha: 'abc123', removed: true });
  assert.match(removed, /Preview removed/);
  assert.match(removed, /preview\/pr-8\//);
});
