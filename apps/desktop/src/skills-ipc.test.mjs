import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { registerSkillsIpc } from './skills-ipc.mjs';
import { readSkill } from 'openfilm/skills';

test('the preload carries a chosen cover through preview and commit into the installed skill', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-skill-ipc-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const mine = join(root, 'mine');
  mkdirSync(source);
  writeFileSync(join(source, 'SKILL.md'), '---\nname: picture\ndescription: A picture\n---\nSteps.');
  const handlers = new Map();
  registerSkillsIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, {
    trusted: () => true, projects: async () => [], dataDir: join(root, 'data'), mine,
    reveal() {}, pickFolder: async () => source, refreshSkills() {}, log() {},
  });
  let native;
  vm.runInNewContext(readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8'), {
    process: { platform: process.platform, isMainFrame: true },
    require: () => ({
      contextBridge: { exposeInMainWorld: (_key, value) => { native = value; } },
      ipcRenderer: { invoke: (channel, opts) => handlers.get(channel)({}, opts) },
    }),
  });
  const preview = await native.skills.previewFolder(null);
  assert.equal(preview.ok, true);
  const cover = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const result = await native.skills.commit(preview.id, { picture: cover });
  assert.equal(result.ok, true);
  const installed = readSkill(join(mine, 'picture'), 'mine');
  assert.ok(installed.cover);
  assert.deepEqual(readFileSync(join(installed.folder, installed.cover)), Buffer.from(cover.split(',')[1], 'base64'));
});

test('a skill the person has in one of their agents is listed with its folder, and added from there; a refusal says which it is', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-skill-elsewhere-'));
  const was = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, SHELL: process.env.SHELL, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME };
  t.after(() => { for (const [key, value] of Object.entries(was)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } rmSync(root, { recursive: true, force: true }); });
  process.env.HOME = root; process.env.USERPROFILE = root; delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEX_HOME;
  if (process.platform !== 'win32') process.env.SHELL = '/bin/sh';
  const folder = join(root, '.claude', 'skills', 'slow-pans'), mine = join(root, 'mine');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'SKILL.md'), '---\nname: slow-pans\ndescription: Moves over a photo slowly.\n---\nSteps.');
  const handlers = new Map();
  registerSkillsIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, {
    trusted: () => true, projects: async () => [], dataDir: join(root, 'data'), mine, reveal() {}, pickFolder: async () => null, refreshSkills() {}, log() {},
  });
  const ask = (channel, opts) => handlers.get(channel)({}, opts);
  const others = await ask('desktop:skills:elsewhere');
  assert.deepEqual(others.filter((one) => one.folder === folder), [{ agent: 'claude', name: 'slow-pans', description: 'Moves over a photo slowly.', folder }]);
  const found = await ask('desktop:skills:preview', { folder });
  assert.equal((await ask('desktop:skills:commit', { id: found.id })).skills[0].uid, 'local/slow-pans');
  assert.equal((await ask('desktop:skills:preview', { folder: root })).code, 'no-skill');
  assert.equal((await ask('desktop:skills:preview', { folder: mine })).code, 'already');
  assert.equal((await ask('desktop:skills:preview', { url: 'http://github.com/a/b' })).code, 'url');
  assert.equal((await ask('desktop:skills:preview', { url: 'https://example.com/a/b' })).code, 'host');
  assert.deepEqual(await ask('desktop:skills:preview', { folder: null }), { ok: false, cancelled: true });
});
