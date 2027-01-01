import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const audit = join(import.meta.dirname, 'audit-public.mjs');
const bin = ['/opt/homebrew/bin/gitleaks', '/usr/local/bin/gitleaks'].find(existsSync) ?? 'gitleaks';
const missing = spawnSync(bin, ['version']).error?.code === 'ENOENT';

test('the public audit scans working files and reports secret locations without their contents', {
  skip: missing && 'gitleaks is required for check:local but optional for quick tests',
}, t => {
  const root = mkdtempSync(join(tmpdir(), 'audit fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  const git = (...args) => execFileSync('git', args, { cwd: root, env });
  const write = (file, data) => writeFileSync(join(root, file), data);
  const run = () => spawnSync(process.execPath, [audit, '--dir', root], { env, encoding: 'utf8' });
  git('init', '-q');
  write('.gitignore', '*.ignored\n');
  write('.gitleaks.toml', `
    [[rules]]
    id = "fixture"
    description = "Audit fixture"
    regex = 'AUDITFIXTURE[0-9]{4}'
    [[allowlists]]
    paths = ['(^|/)allowed[.]txt$']
  `);
  write('tracked.ignored', 'original');
  git('add', '-f', 'tracked.ignored');
  const marker = 'AUDITFIXTURE1937';
  write('ignored.ignored', marker);
  write('allowed.txt', marker);
  mkdirSync(join(root, 'dist'));
  write('dist/bundle.txt', marker);
  mkdirSync(join(root, '.hidden'));
  write('.hidden/new file.txt', marker);
  write('tracked.ignored', 'changed\n' + marker);

  const found = run();
  assert.equal(found.status, 1, found.stderr);
  assert.ok(found.stdout.includes('.hidden/new file.txt:1  secret  fixture'));
  assert.ok(found.stdout.includes('tracked.ignored:2  secret  fixture'));
  assert.match(found.stdout, /2 findings .*secret 2\)/);
  assert.ok(!(found.stdout + found.stderr).includes(marker));

  write('.hidden/new file.txt', 'clean');
  write('tracked.ignored', 'clean');
  const clean = run();
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /No findings\./);
});
