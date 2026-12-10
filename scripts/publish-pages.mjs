import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, cp, mkdir, readdir, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applySiteUpdate } from './pages-lib.mjs';

const BRANCH = 'pages-site';
const AUTHOR_NAME = 'github-actions[bot]';
const AUTHOR_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';

function redact(text, token) {
  if (!token) return text;
  return text.replaceAll(token, '***').replaceAll(encodeURIComponent(token), '***');
}

function runGit(args, cwd, token) {
  try {
    return execFileSync('git', ['-c', 'safe.directory=*', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
  } catch (error) {
    const stdout = typeof error.stdout === 'string' ? error.stdout : '';
    const stderr = typeof error.stderr === 'string' ? error.stderr : '';
    const detail = redact(`${stdout}\n${stderr}`, token).trim();
    const wrapped = new Error(`git ${args[0]} failed: ${detail}`);
    wrapped.gitOutput = detail;
    throw wrapped;
  }
}

function authedRemote(remote, token) {
  if (!token || !remote.startsWith('https://')) return remote;
  const url = new URL(remote);
  url.username = 'x-access-token';
  url.password = token;
  return url.toString();
}

function branchMissing(detail) {
  return /Remote branch .+ not found|could not find remote ref|not found in upstream/i.test(detail);
}

async function copySite(workDir, outputDir) {
  await rm(outputDir, { recursive: true, force: true });
  await mkdir(outputDir, { recursive: true });
  const entries = await readdir(workDir);
  for (const name of entries) {
    if (name === '.git') continue;
    await cp(path.join(workDir, name), path.join(outputDir, name), { recursive: true });
  }
}

async function assembleOnce({ remoteUrl, token, action, outputDir }) {
  const workDir = await mkdtemp(path.join(tmpdir(), 'ledgerline-pages-'));
  try {
    let created = false;
    try {
      runGit(['clone', '--depth', '1', '--branch', BRANCH, remoteUrl, workDir], undefined, token);
    } catch (error) {
      if (!branchMissing(error.gitOutput ?? error.message)) throw error;
      created = true;
      await rm(workDir, { recursive: true, force: true });
      runGit(['init', '-b', BRANCH, workDir], undefined, token);
    }

    if (action.type === 'remove-preview' && created && !action.rootDistDir) {
      return { changed: false, published: false };
    }

    if ((action.type === 'preview' || action.type === 'remove-preview') && action.rootDistDir) {
      await applySiteUpdate(workDir, { type: 'root', distDir: action.rootDistDir });
    }
    await applySiteUpdate(workDir, action);

    if (created) {
      runGit(['remote', 'add', 'origin', remoteUrl], workDir, token);
    }

    runGit(['add', '-A'], workDir, token);
    const status = runGit(['status', '--porcelain'], workDir, token).trim();
    let changed = false;
    if (status) {
      const message = action.message;
      runGit(
        ['-c', `user.name=${AUTHOR_NAME}`, '-c', `user.email=${AUTHOR_EMAIL}`, 'commit', '-m', message],
        workDir,
        token,
      );
      runGit(['push', 'origin', `HEAD:refs/heads/${BRANCH}`], workDir, token);
      changed = true;
    }
    await copySite(workDir, outputDir);
    return { changed, published: true };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

export async function publishSite({ remote, token, action, outputDir }) {
  const remoteUrl = authedRemote(remote, token);
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await assembleOnce({ remoteUrl, token, action, outputDir });
    } catch (error) {
      lastError = error;
      const detail = error.gitOutput ?? error.message ?? '';
      const rejected = /non-fast-forward|fetch first|rejected/i.test(detail);
      if (!rejected || attempt === 3) break;
    }
  }
  throw lastError;
}

function flag(args, name) {
  const index = args.indexOf(name);
  if (index === -1 || index + 1 >= args.length) {
    throw new Error(`Missing ${name}`);
  }
  return args[index + 1];
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  if (!command || command === '--help') {
    process.stderr.write('Usage: publish-pages.mjs <root|preview|remove-preview> --output <dir> [--dist <dir>] [--root-dist <dir>] [--pr <n>]\n');
    process.exit(command ? 0 : 1);
  }
  const outputDir = path.resolve(flag(args, '--output'));
  const repo = process.env.GITHUB_REPOSITORY;
  const remote = process.env.PAGES_REMOTE || (repo ? `https://github.com/${repo}.git` : '');
  if (!remote) throw new Error('Set PAGES_REMOTE or GITHUB_REPOSITORY');
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  const sha = process.env.SOURCE_SHA || 'unknown';

  let action;
  if (command === 'root') {
    action = {
      type: 'root',
      distDir: path.resolve(flag(args, '--dist')),
      message: `Publish live site from ${sha}`,
    };
  } else if (command === 'preview') {
    const pr = flag(args, '--pr');
    action = {
      type: 'preview',
      pr,
      distDir: path.resolve(flag(args, '--dist')),
      rootDistDir: args.includes('--root-dist') ? path.resolve(flag(args, '--root-dist')) : undefined,
      message: `Publish preview for pull request #${pr} from ${sha}`,
    };
  } else if (command === 'remove-preview') {
    const pr = flag(args, '--pr');
    const rootDistDir = args.includes('--dist') ? path.resolve(flag(args, '--dist')) : undefined;
    action = {
      type: 'remove-preview',
      pr,
      rootDistDir,
      message: rootDistDir
        ? `Remove preview for pull request #${pr} and refresh the live root from ${sha}`
        : `Remove preview for pull request #${pr}`,
    };
  } else {
    throw new Error(`Unknown command ${command}`);
  }

  const result = await publishSite({
    remote,
    token: token || undefined,
    action,
    outputDir,
  });
  if (!result.published) {
    await access(outputDir).then(
      () => rm(outputDir, { recursive: true, force: true }),
      () => {},
    );
  }
  process.stdout.write(`changed=${result.changed ? 'true' : 'false'}\n`);
  process.stdout.write(`published=${result.published ? 'true' : 'false'}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
}
