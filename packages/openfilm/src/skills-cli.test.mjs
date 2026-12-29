import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/openfilm.mjs', import.meta.url));
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'of-skill-reference-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const home = join(cwd, 'home'), mine = join(cwd, 'mine'), dir = join(mine, 'notes');
  const refs = join(dir, 'references');
  mkdirSync(refs, { recursive: true });
  mkdirSync(home);
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: notes\ndescription: Test notes.\n---\nStart here.');
  writeFileSync(join(refs, 'one.md'), 'Read `openfilm skills`.\n<!-- in the app -->\nApp only\n<!-- in a terminal -->\nTerminal only');
  writeFileSync(join(refs, 'two.md'), 'Second topic.');
  const env = {
    ...process.env, OPENFILM_HOME: home, OPENFILM_SHARED_HOME: home, OPENFILM_SKILLS: mine,
    OPENFILM_PLUGINS: join(cwd, 'plugins'), OPENFILM_OFFICIAL_SKILLS: join(cwd, 'installed'),
    OPENFILM_RUN: 'test-run', OPENFILM_AGENT: 'app:test',
  };
  const run = (...args) => spawnSync(process.execPath, [cli, 'skill', 'local/notes', ...args], { cwd, env, encoding: 'utf8' });
  return { run, env, refs, dir, home };
}

test('skill references print only requested topics, in order, once, for the current agent', (t) => {
  const { run, env, home } = fixture(t);
  const basic = run();
  assert.equal(basic.status, 0, basic.stderr);
  assert.match(basic.stdout, /Start here/);
  assert.doesNotMatch(basic.stdout, /Second topic/);
  const details = run('--reference', 'two', 'one', 'two');
  assert.equal(details.status, 0, details.stderr);
  assert.deepEqual([...details.stdout.matchAll(/<reference skill="local\/notes" name="([^"]+)">/g)].map((m) => m[1]), ['two', 'one']);
  assert.match(details.stdout, /Second topic.*test-run skills.*App only/s);
  assert.doesNotMatch(details.stdout, /Start here|Terminal only/);
  delete env.OPENFILM_AGENT;
  assert.match(run('--reference', 'one').stdout, /Terminal only/);
  writeFileSync(join(home, 'prefs.json'), JSON.stringify({ skillsOff: ['local/notes'] }));
  const off = run('--reference', 'two');
  assert.equal(off.status, 2);
  assert.doesNotMatch(off.stdout, /Second topic/);
});

test('a topic cannot read another file by path, extension or symbolic link', (t) => {
  const { run, refs, dir } = fixture(t);
  const refused = (...args) => {
    const result = run('--reference', ...args);
    assert.equal(result.status, 2, result.stdout);
    assert.doesNotMatch(result.stdout, /Start here|outside the skill/);
  };
  refused();
  for (const topic of ['../SKILL', '..\\SKILL', 'one.md', 'missing']) refused(topic);
  const outside = join(dir, '..', 'elsewhere');
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.md'), 'outside the skill');
  if (process.platform !== 'win32') {
    symlinkSync(join(outside, 'secret.md'), join(refs, 'secret.md'));
    refused('secret');
  }
  rmSync(refs, { recursive: true });
  symlinkSync(outside, refs, 'junction');
  refused('secret');
});
