import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = await mkdtemp(join(tmpdir(), 'openfilm-catalog-concurrent-'));
const env = {
  ...process.env,
  OPENFILM_HOME: join(home, 'home'),
  OPENFILM_SHARED_HOME: join(home, 'shared'),
  OPENFILM_LIBRARY: join(home, 'projects'),
  OPENFILM_SAVED: join(home, 'saved'),
  OPENFILM_TRASH_DIR: join(home, 'trash'),
};

test.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const CHILD = `
import fsp from 'node:fs/promises';
import { existsSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const role = process.env.TEST_ROLE;
writeFileSync(role + '.ready', '');
while (!existsSync('go')) await new Promise((done) => setTimeout(done, 5));
const original = fsp.readFile;
let held = false;
fsp.readFile = async (file, ...rest) => {
  if (!held && String(file).endsWith('.openfilm-library.json')) {
    held = true;
    const text = await original(file, ...rest);
    writeFileSync(role + '.read', '');
    /* both OpenFilm processes read the same catalog before either one returns to write it;
       a process whose read is serialized by the lock gives up waiting after a moment */
    const until = Date.now() + 1500;
    while (!existsSync('alpha.read') || !existsSync('beta.read')) {
      if (Date.now() > until) break;
      await new Promise((done) => setTimeout(done, 5));
    }
    return text;
  }
  return original(file, ...rest);
};
syncBuiltinESMExports();
const { editAssets } = await import(process.env.TEST_MODULE);
await editAssets({ paths: ['saved/race.png'], tags: { add: [role] } });
`;

/** Two OpenFilm processes that have both read the same catalog before either one writes it. */
test('two OpenFilm processes changing the library at once keep each other\'s tags', { timeout: 30_000 }, async () => {
  await mkdir(env.OPENFILM_SAVED, { recursive: true });
  /* the catalog exists before either process starts: a first read that fails with ENOENT would skip the barrier */
  await writeFile(join(env.OPENFILM_SAVED, '.openfilm-library.json'), `${JSON.stringify({ version: 1, items: {}, snapshot: null })}\n`);
  const barrier = join(home, 'barrier');
  await mkdir(barrier);
  const run = (role) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', CHILD], {
      cwd: barrier,
      env: { ...env, TEST_ROLE: role, TEST_MODULE: new URL('./asset-library.mjs', import.meta.url).href },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let failed = '';
    child.stderr.on('data', (chunk) => { failed += chunk; });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(`${role} exited ${code}: ${failed}`)));
  });
  const both = Promise.all([run('alpha'), run('beta')]);
  const until = Date.now() + 20_000;
  while (!(existsSync(join(barrier, 'alpha.ready')) && existsSync(join(barrier, 'beta.ready')))) {
    if (Date.now() > until) throw new Error('the two processes did not start');
    await new Promise((done) => setTimeout(done, 5));
  }
  writeFileSync(join(barrier, 'go'), '');
  await both;
  const stored = JSON.parse(await readFile(join(env.OPENFILM_SAVED, '.openfilm-library.json'), 'utf8'));
  assert.deepEqual(stored.items['saved/race.png']?.tags?.sort(), ['alpha', 'beta']);
});

test('a library record cut short is kept beside the new one before it is written over', async () => {
  await mkdir(env.OPENFILM_SAVED, { recursive: true });
  for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'TRASH_DIR']) process.env[`OPENFILM_${name}`] = env[`OPENFILM_${name}`];
  const { editAssets } = await import('./asset-library.mjs');
  const at = join(env.OPENFILM_SAVED, '.openfilm-library.json');
  await writeFile(join(env.OPENFILM_SAVED, 'a.png'), 'x');
  await editAssets({ paths: ['saved/a.png'], tags: { add: ['trip'] } });
  const damaged = (await readFile(at, 'utf8')).slice(0, -8);
  await writeFile(at, damaged);
  await editAssets({ paths: ['saved/a.png'], tags: { add: ['home'] } });
  assert.deepEqual(JSON.parse(await readFile(at, 'utf8')).items['saved/a.png'].tags, ['home']);
  const aside = (await readdir(env.OPENFILM_SAVED)).filter((name) => name.startsWith('.openfilm-library.json.damaged-'));
  assert.equal(aside.length, 1);
  assert.equal(await readFile(join(env.OPENFILM_SAVED, aside[0]), 'utf8'), damaged);
});
