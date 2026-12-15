import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MARKER = '<!-- ledgerline-preview -->';

function gh(args, input) {
  return execFileSync('gh', args, {
    input,
    encoding: 'utf8',
    env: process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function siteBase() {
  const repo = process.env.GITHUB_REPOSITORY ?? '';
  const [owner, name] = repo.split('/');
  if (!owner || !name) throw new Error('GITHUB_REPOSITORY must be owner/name');
  return `https://${owner}.github.io/${name}/`;
}

export function commentBody({ pr, sha, removed }) {
  const root = siteBase();
  const preview = `${root}preview/pr-${pr}/`;
  if (removed) {
    return [
      MARKER,
      `Preview removed. ${preview} is no longer published.`,
      '',
      `The live site is ${root} and changes when a pull request merges to \`main\`.`,
      '',
    ].join('\n');
  }
  return [
    MARKER,
    `**Preview:** ${preview}`,
    '',
    `**Offline copy:** ${preview}offline/`,
    `Zip: ${preview}offline/ledgerline-offline.zip`,
    `Server script (plain text): ${preview}offline/ledgerline-serve.txt`,
    '',
    `Built from \`${sha}\`. Each push to this pull request updates that link. Closing the pull request removes it.`,
    '',
    `The live site (${root}) is the \`main\` build. Merging this pull request is what publishes it there.`,
    '',
  ].join('\n');
}

function main() {
  const mode = process.argv[2];
  if (mode !== 'upsert' && mode !== 'remove') {
    throw new Error('Usage: preview-comment.mjs <upsert|remove>');
  }
  const pr = process.env.PR_NUMBER;
  const sha = process.env.SOURCE_SHA || 'unknown';
  if (!/^[1-9][0-9]*$/.test(pr ?? '')) throw new Error('PR_NUMBER is required');
  const repo = process.env.GITHUB_REPOSITORY;
  const body = commentBody({ pr, sha, removed: mode === 'remove' });
  const listed = gh([
    'api',
    '--paginate',
    `repos/${repo}/issues/${pr}/comments`,
    '--jq',
    `.[] | select(.body | contains(${JSON.stringify(MARKER)})) | .id`,
  ]).trim();
  const existing = listed.split('\n').filter(Boolean).at(-1);
  if (existing) {
    gh(['api', '-X', 'PATCH', `repos/${repo}/issues/comments/${existing}`, '--input', '-'], JSON.stringify({ body }));
    process.stdout.write(`updated comment ${existing}\n`);
    return;
  }
  gh(['api', `repos/${repo}/issues/${pr}/comments`, '--input', '-'], JSON.stringify({ body }));
  process.stdout.write('created comment\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    const stdout = typeof error.stdout === 'string' ? error.stdout : '';
    const stderr = typeof error.stderr === 'string' ? error.stderr : '';
    process.stderr.write(`${stdout}\n${stderr}\n${error.message}\n`.trim() + '\n');
    process.exit(1);
  }
}
