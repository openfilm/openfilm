import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { NODE_VERSION } from '../apps/desktop/scripts/bundled-node.mjs';

const root = new URL('../', import.meta.url);
const workflow = readFileSync(new URL('.github/workflows/desktop.yml', root), 'utf8');
const plan = workflow.split('\n  grade:')[0];
const version = JSON.parse(readFileSync(new URL('apps/desktop/package.json', root), 'utf8')).version;
const ref = `refs/tags/v${version}`;

test('desktop checkouts use the dispatched commit through signing and upload', () => {
  const checkouts = [...workflow.matchAll(/uses: actions\/checkout@\S+\n((?: {8}[^\n]*\n)+)/g)];
  assert.equal(checkouts.length, 4);
  for (const [i, [, config]] of checkouts.entries()) {
    assert.ok(config.includes(i ? 'ref: ${{ needs.plan.outputs.revision }}' : 'ref: ${{ github.sha }}'));
    assert.match(config, /persist-credentials: false/);
  }
  assert.match(plan, /TAG: \$\{\{ inputs\.tag \}\}/);
  const order = ['inputs.tag', 'actions/checkout@', 'git rev-parse HEAD', 'revision=$GITHUB_SHA',
    'node scripts/check-editor-sources.mjs', 'node apps/desktop/scripts/check-media-sources.mjs'];
  let at = -1;
  for (const marker of order) {
    const next = plan.indexOf(marker);
    assert.ok(next > at, marker);
    at = next;
  }
});

test('desktop source approval is required before producing artifacts and when uploading', () => {
  const upload = workflow.split('\n  downloads:')[1];
  for (const job of [plan, upload]) {
    assert.ok(job.includes('OPENFILM_PUBLIC_SOURCES: ${{ vars.OPENFILM_PUBLIC_SOURCES }}'));
    assert.ok(job.includes('OPENFILM_SOURCE_CACHE: ${{ secrets.OPENFILM_SOURCE_CACHE }}'));
  }
  assert.match(plan, /node scripts\/release-sources\.mjs --release\n/);
  assert.match(upload, /node apps\/desktop\/scripts\/upload-release\.mjs release /);
});

test('the full desktop suites use the Node version shipped in the app', () => {
  const suites = readFileSync(new URL('.github/workflows/test-os.yml', root), 'utf8');
  assert.equal(suites.match(/^ +node-version: '([\d.]+)'$/m)?.[1], NODE_VERSION);
});

// Exercise the actual Bash guards without running any publishing or network steps.
const guards = [...plan.matchAll(/^        shell: bash\n        run: \|\n((?: {10}[^\n]*\n)+)/gm)];
function runGuard(i, env) {
  const result = spawnSync('bash', ['-eu', '-o', 'pipefail', '-c', guards[i][1]], {
    cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, ...env },
  });
  if (result.error) throw result.error;
  return result;
}

test('desktop dispatch requires the same version tag before checkout', { skip: process.platform === 'win32' }, () => {
  assert.equal(guards.length, 2);
  const run = (GITHUB_REF, TAG) => runGuard(0, { GITHUB_REF, TAG }).status;
  assert.equal(run(ref, 'v' + version), 0);
  assert.equal(run('refs/heads/v' + version, 'v' + version), 1);
  assert.equal(run(ref, 'v' + version + '-other'), 1);
  assert.equal(run('refs/tags/main', 'main'), 1);
});

test('desktop plan rejects a different package version or commit', { skip: process.platform === 'win32' }, t => {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  if (head.status !== 0) return t.skip('no Git checkout');
  const sha = head.stdout.trim();
  const dir = mkdtempSync(join(tmpdir(), 'of-desktop-plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'output');
  const run = (GITHUB_REF, GITHUB_SHA) => runGuard(1, {
    GITHUB_REF, GITHUB_SHA, GITHUB_OUTPUT: output, SIGNING: 'false',
  });
  const ok = run(ref, sha);
  assert.equal(ok.status, 0, ok.stderr);
  const outputs = readFileSync(output, 'utf8');
  assert.ok(outputs.includes('revision=' + sha));
  assert.ok(outputs.includes('signing=false'));
  assert.equal(run(ref + '-other', sha).status, 1);
  assert.equal(run(ref, 'different').status, 1);
  assert.equal(readFileSync(output, 'utf8'), outputs);
});

test('retained sources are required before a real desktop upload, without invoking a bucket client', () => {
  const downloads = workflow.split('\n  downloads:')[1];
  assert.match(plan, /OPENFILM_SOURCE_CACHE: \$\{\{ secrets\.OPENFILM_SOURCE_CACHE \}\}/);
  assert.match(downloads, /OPENFILM_SOURCE_CACHE: \$\{\{ secrets\.OPENFILM_SOURCE_CACHE \}\}/);
  const result = spawnSync(process.execPath, ['apps/desktop/scripts/upload-release.mjs', 'missing', '--version', version], {
    cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Provide OPENFILM_SOURCE_CACHE/);
  assert.doesNotMatch(result.stderr, /R2_ACCOUNT_ID/);
});

test('npm publication checks the actual archives and the packed notices', () => {
  const pkg = JSON.parse(readFileSync(new URL('packages/openfilm/package.json', root)));
  assert.match(pkg.scripts.prepublishOnly, /check-editor-sources\.mjs && node .*check-pack\.mjs/);
  const release = readFileSync(new URL('.github/workflows/release.yml', root), 'utf8');
  assert.match(release, /node scripts\/check-editor-sources\.mjs[^]*pnpm check:pack[^]*pnpm changeset publish/);
});
