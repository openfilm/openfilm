import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.OPENFILM_SAVED = await mkdtemp(join(tmpdir(), 'own-packs-'));
const { editOwnPack, ownPacks, PACKS } = await import('./own-packs.mjs');

test('a pack of one\'s own: made as the Community\'s are, named again, its files and parts read', async () => {
  const made = await editOwnPack({ op: 'create', name: '城市 空镜', kind: 'media' });
  assert.equal(made.path, `saved/${PACKS}/城市 空镜`);
  /* the same name again: a folder of its own */
  assert.equal((await editOwnPack({ op: 'create', name: '城市 空镜', kind: 'sound' })).id, '城市 空镜 2');
  await editOwnPack({ op: 'rename', id: made.id, name: '城市夜景' });
  const dir = join(process.env.OPENFILM_SAVED, PACKS, made.id);
  const meta = JSON.parse(await readFile(join(dir, '.pack.json'), 'utf8'));
  assert.deepEqual(Object.keys(meta.name).sort(), ['en', 'es', 'ja', 'ko', 'zh-CN']);
  assert.equal(meta.license, 'CC0-1.0');
  assert.equal(meta.version, 2);
  await mkdir(join(dir, '夜'), { recursive: true });
  await writeFile(join(dir, '夜', 'a.mp4'), 'x');
  await writeFile(join(dir, 'b.png'), 'x');
  await writeFile(join(dir, 'notes.txt'), 'not a thing of the pack');
  const pack = (await ownPacks()).packs.find((p) => p.id === made.id);
  assert.equal(pack?.name['zh-CN'], '城市夜景');
  assert.equal(pack?.count, 2);
  assert.deepEqual(pack?.parts, ['夜']);
  assert.equal(pack?.cover, `saved/${PACKS}/${made.id}/b.png`);
  /* every kind but the voices; only its own folders */
  assert.ok((await editOwnPack({ op: 'create', name: '我的转场', kind: 'transition' })).id);
  await assert.rejects(editOwnPack({ op: 'create', name: 'x', kind: 'voice' }));
  await assert.rejects(editOwnPack({ op: 'rename', id: '../x', name: 'y' }));
});

test('sound packs count supported audio extensions and use the first sound as the cover', async () => {
  const made = await editOwnPack({ op: 'create', name: '我的音效', kind: 'sound' });
  const dir = join(process.env.OPENFILM_SAVED, PACKS, made.id);
  await mkdir(join(dir, 'A'));
  const sounds = ['A/click.AIFC', 'drop.aif', 'rain.aiff', 'tap.caf', 'tick.oga', 'pop.weba', 'voice.qta', 'wind.wav'];
  for (const name of [...sounds, 'wav', '.hidden.mp3', 'notes.txt']) await writeFile(join(dir, name), 'x');
  const pack = (await ownPacks()).packs.find((p) => p.id === made.id);
  assert.equal(pack?.count, sounds.length);
  assert.equal(pack?.cover, `${made.path}/A/click.AIFC`);
});

test("the person's presets of a kind: one pack, made the first time, found again however it was renamed", async () => {
  const made = await editOwnPack({ op: 'presets', kind: 'text', name: '个人预设' });
  assert.equal(made.path, `saved/${PACKS}/个人预设`);
  await editOwnPack({ op: 'rename', id: made.id, name: '我的花字' });
  assert.equal((await editOwnPack({ op: 'presets', kind: 'text', name: '个人预设' })).id, made.id);
  /* another kind's are another pack; a pack the person made is never taken for them */
  await editOwnPack({ op: 'create', name: '模板', kind: 'template' });
  const templates = await editOwnPack({ op: 'presets', kind: 'template', name: '我的预设' });
  assert.notEqual(templates.id, made.id);
  assert.equal((await ownPacks()).packs.filter((p) => p.presets).length, 2);
  await assert.rejects(editOwnPack({ op: 'presets', kind: 'voice', name: 'x' }));
});
