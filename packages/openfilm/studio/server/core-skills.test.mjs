import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio } from './server.mjs';

test("Studio lists OpenFilm's own skills first, in their order, installed, and only turned off", async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-core-skills-'));
  const variables = { OPENFILM_HOME: join(root, 'home'), OPENFILM_SHARED_HOME: join(root, 'shared'), OPENFILM_LIBRARY: join(root, 'library'), OPENFILM_SKILLS: join(root, 'mine') };
  const previous = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  Object.assign(process.env, variables);
  mkdirSync(variables.OPENFILM_HOME);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(root, { recursive: true, force: true });
  });
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const api = (path, { method = 'GET', body } = {}) => fetch(studio.origin + path, {
    method, headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const listed = async () => (await (await api('/api/skills')).json()).skills;
  const skills = await listed();
  const core = skills.filter((s) => s.core);
  assert.deepEqual(core.map((s) => [s.uid, s.as, s.installed]), [
    ['openfilm/film', 'openfilm-film', true], ['openfilm/cut', 'openfilm-cut', true], ['openfilm/media', 'openfilm-media', true],
    ['openfilm/canvas', 'openfilm-canvas', true], ['openfilm/sound', 'openfilm-sound', true], ['openfilm/browser', undefined, true],
    ['openfilm/blender', undefined, true], ['openfilm/davinci-resolve', undefined, true], ['openfilm/jianying', undefined, true],
    ['openfilm/box', undefined, true], ['openfilm/asana', undefined, true], ['openfilm/shopify', undefined, true],
    ['openfilm/baidu-netdisk', undefined, true], ['openfilm/iqiyihao', undefined, true], ['openfilm/wecom', undefined, true],
    ['openfilm/unreal-engine', undefined, true], ['openfilm/unity', undefined, true], ['openfilm/houdini', undefined, true],
    ['openfilm/godot', undefined, true], ['openfilm/after-effects', undefined, true], ['openfilm/premiere-pro', undefined, true], ['openfilm/capcut', undefined, true], ['openfilm/computer', undefined, true],
    ['openfilm/libtv', undefined, true],
  ], 'the browser and the connectors that bring a skill (to an app on this computer, through a company’s command line) not got yet: their skills listed, given to no agent');
  assert.equal(core[0].shown.title['zh-CN'], '影片');
  assert.deepEqual(skills.slice(0, core.length), core, 'OpenFilm’s own skills precede the library’s');
  /* a skill whose plugin is off is listed without an agent command, as its plugin's, until the plugin is on again */
  assert.equal((await api('/api/plugins/canvas', { method: 'PUT', body: { on: false } })).status, 200);
  assert.deepEqual((await listed()).filter((s) => s.uid === 'openfilm/canvas').map((s) => [s.uid, s.as, s.off, s.plugin])[0], ['openfilm/canvas', undefined, true, 'canvas']);
  assert.equal((await api('/api/plugins/canvas', { method: 'PUT', body: { on: true } })).status, 200);
  /* a connector through a company's command line is got as any plugin is, and an agent has its skill from then on */
  assert.equal((await api('/api/plugins/box', { method: 'PUT', body: { on: true } })).status, 200);
  assert.deepEqual((await listed()).filter((s) => s.uid === 'openfilm/box').map((s) => [s.as, s.off]), [['openfilm-box', undefined]]);
  assert.equal((await api('/api/skills/openfilm%2Fcanvas/on', { method: 'PUT', body: { on: false } })).status, 200);
  assert.equal((await listed()).find((s) => s.uid === 'openfilm/canvas').off, true);
  assert.equal((await api('/api/skills/openfilm%2Fcanvas/installed', { method: 'PUT', body: { installed: false } })).status, 404, 'never uninstalled');
  assert.equal((await api('/api/skills/openfilm%2Fcanvas', { method: 'DELETE' })).status, 404, 'never removed');
});
