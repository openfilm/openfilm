import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio } from './server.mjs';

test("a skill's page reads its README in the language shown, and only the pictures and recordings in its folder", async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-skill-readme-'));
  const variables = { OPENFILM_HOME: join(root, 'home'), OPENFILM_SHARED_HOME: join(root, 'shared'), OPENFILM_LIBRARY: join(root, 'library'), OPENFILM_SKILLS: join(root, 'mine') };
  const previous = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  Object.assign(process.env, variables);
  mkdirSync(variables.OPENFILM_HOME);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(root, { recursive: true, force: true });
  });
  const folder = join(root, 'mine', 'remake');
  mkdirSync(join(folder, 'media'), { recursive: true });
  mkdirSync(join(folder, '.hidden'));
  writeFileSync(join(folder, 'SKILL.md'), '---\nname: remake\ndescription: Remakes a video\n---\n\nWords.\n');
  writeFileSync(join(folder, 'README.md'), '# Remake\n\n![Side by side](media/side.webp)\n');
  writeFileSync(join(folder, 'README.zh-CN.md'), '# 视频复刻\n');
  writeFileSync(join(folder, 'media', 'side.webp'), 'RIFF');
  writeFileSync(join(folder, 'media', 'notes.txt'), 'not a picture');
  writeFileSync(join(folder, '.hidden', 'a.png'), 'png');
  writeFileSync(join(root, 'outside.png'), 'png');
  symlinkSync(join(root, 'outside.png'), join(folder, 'media', 'out.png'));

  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const api = (/** @type {string} */ path) => fetch(studio.origin + path, { headers: { 'x-studio-key': studio.key } });
  const uid = (await (await api('/api/skills')).json()).skills.find((/** @type {{ name: string }} */ s) => s.name === 'remake')?.uid;
  assert.ok(uid);
  const at = `/api/skills/${encodeURIComponent(uid)}`;
  const read = async (/** @type {string} */ query) => (await api(`${at}/readme${query}`)).json();

  /* its own, and which languages it was written in; one written in the language asked, or in its family */
  assert.deepEqual(await read(''), { readme: { path: 'README.md', text: '# Remake\n\n![Side by side](media/side.webp)\n' }, languages: ['zh-CN'] });
  assert.deepEqual((await read('?lang=zh-CN')).readme, { path: 'README.zh-CN.md', text: '# 视频复刻\n', language: 'zh-CN' });
  assert.equal((await read('?lang=zh-TW')).readme.path, 'README.zh-CN.md');
  assert.equal((await read('?lang=ja')).readme.path, 'README.md');
  assert.equal((await api('/api/skills/nobody%2Fnothing/readme')).status, 404);

  /* the pictures it shows; nothing else of the folder, nothing out of it */
  const side = await api(`${at}/files/media/side.webp`);
  assert.equal(side.status, 200);
  assert.equal(side.headers.get('content-type'), 'image/webp');
  assert.equal(await side.text(), 'RIFF');
  for (const path of ['SKILL.md', 'media/notes.txt', '.hidden/a.png', 'media/out.png', '..%2F..%2Foutside.png', 'media/missing.webp']) {
    const res = await api(`${at}/files/${path}`);
    assert.equal(res.status, 404, path);
    await res.body?.cancel();
  }
});
