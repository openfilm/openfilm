import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { charactersDir, charactersRoute, listCharacters, saveCharacter, useCharacter } from '../characters.mjs';

function useAssets(t, scratch) {
  const before = process.env.OPENFILM_SAVED;
  process.env.OPENFILM_SAVED = join(scratch, 'Saved');
  t.after(() => {
    if (before === undefined) delete process.env.OPENFILM_SAVED; else process.env.OPENFILM_SAVED = before;
  });
}

test('a character is kept with its pictures, put on any project, renamed and moved to the trash', async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-characters-'));
  useAssets(t, scratch);
  const before = { home: process.env.OPENFILM_SHARED_HOME, trash: process.env.OPENFILM_TRASH_DIR };
  process.env.OPENFILM_SHARED_HOME = join(scratch, 'home');
  process.env.OPENFILM_TRASH_DIR = join(scratch, 'trash');
  t.after(() => {
    for (const [k, v] of [['OPENFILM_SHARED_HOME', before.home], ['OPENFILM_TRASH_DIR', before.trash]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(scratch, { recursive: true, force: true });
  });
  const a = join(scratch, 'a');
  mkdirSync(join(a, 'assets/image'), { recursive: true });
  writeFileSync(join(a, 'assets/image/mia.png'), 'face');
  writeFileSync(join(a, 'assets/image/mia-body.jpg'), 'body');
  await assert.rejects(saveCharacter(a, { name: '' }), /has a name/);
  await assert.rejects(saveCharacter(a, { name: 'Mia', pictures: [{ role: 'face', path: 'notes.txt' }] }), /has a picture/);
  const kept = await saveCharacter(a, { name: ' Mia ', about: 'red coat, short hair', pictures: [{ role: 'face', path: 'assets/image/mia.png' }, { role: 'body', path: 'assets/image/mia-body.jpg' }, { role: 'nope', path: 'assets/image/gone.png' }] });
  assert.equal(kept.name, 'Mia');
  assert.deepEqual(kept.pictures.map((p) => p.role), ['face', 'body']);
  assert.deepEqual((await listCharacters()).map((c) => c.name), ['Mia']);
  /* put on another project: copied into its assets, twice without overwriting */
  const b = join(scratch, 'b');
  mkdirSync(b);
  const used = await useCharacter(b, kept.id);
  assert.deepEqual(used.pictures, [{ role: 'face', path: 'assets/characters/mia/mia-face.png' }, { role: 'body', path: 'assets/characters/mia/mia-body.jpg' }]);
  assert.equal(readFileSync(join(b, used.pictures[0].path), 'utf8'), 'face');
  assert.equal((await useCharacter(b, kept.id)).pictures[0].path, 'assets/characters/mia/mia-face-2.png');
  const call = async (method, parts, body) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
    const res = { status: 0, body: '', writeHead(s) { res.status = s; }, end(x) { res.body = x; } };
    await charactersRoute(/** @type {any} */ (req), /** @type {any} */ (res), parts);
    return res;
  };
  assert.equal((await call('GET', [kept.id, 'files', 'face-1.png'])).body.toString(), 'face');
  assert.equal(JSON.parse((await call('PATCH', [kept.id], { name: 'Mia Chen' })).body).character.name, 'Mia Chen');
  /* a subject is a character unless it says it is an object or a place; a kind not known is a character */
  assert.equal(kept.kind, 'person');
  assert.equal(JSON.parse((await call('PATCH', [kept.id], { kind: 'object' })).body).character.kind, 'object');
  assert.equal(JSON.parse((await call('PATCH', [kept.id], { kind: 'robot' })).body).character.kind, 'person');
  assert.equal((await saveCharacter(a, { name: 'Lamp', kind: 'place', pictures: [{ role: 'face', path: 'assets/image/mia.png' }] })).kind, 'place');
  for (const c of await listCharacters()) if (c.name === 'Lamp') await call('DELETE', [c.id]);
  /* what the Library says of one besides (its voice) is written back as it was */
  const record = join(charactersDir(), kept.id, 'character.json');
  writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), real: true, voice: { key: 'my:abc', name: 'Mine' } }));
  await call('PATCH', [kept.id], { about: 'blue coat' });
  const { about, real, voice } = JSON.parse(readFileSync(record, 'utf8'));
  assert.deepEqual({ about, real, voice }, { about: 'blue coat', real: true, voice: { key: 'my:abc', name: 'Mine' } });
  await call('DELETE', [kept.id]);
  assert.deepEqual(await listCharacters(), []);
  assert.ok(existsSync(join(scratch, 'trash', kept.id)));
});

test('a character is kept only from pictures inside the project, however a path is written', async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-characters-'));
  useAssets(t, scratch);
  const before = process.env.OPENFILM_SHARED_HOME;
  process.env.OPENFILM_SHARED_HOME = join(scratch, 'home');
  t.after(() => {
    if (before === undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = before;
    rmSync(scratch, { recursive: true, force: true });
  });
  const root = join(scratch, 'projects', 'a');
  mkdirSync(join(root, 'assets'), { recursive: true });
  mkdirSync(join(root, '.openfilm'));
  writeFileSync(join(root, 'assets', 'in.png'), 'inside');
  writeFileSync(join(root, '.openfilm', 'own.png'), 'tools');
  const outside = join(scratch, 'projects', 'out.png');
  writeFileSync(outside, 'outside');
  for (const path of ['../out.png', String.raw`..\out.png`, 'assets/../../out.png', String.raw`assets\..\..\out.png`, outside, '.openfilm/own.png']) {
    await assert.rejects(saveCharacter(root, { name: 'Out', pictures: [{ role: 'face', path }] }), /none of its pictures/, path);
  }
  const kept = await saveCharacter(root, { name: 'In', pictures: [{ role: 'face', path: 'assets/../../out.png' }, { role: 'body', path: 'assets/in.png' }] });
  assert.deepEqual(kept.pictures.map((p) => p.role), ['body'], 'only the one inside');
});

test('a damaged character record does not hide the others', async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-characters-'));
  useAssets(t, scratch);
  const before = process.env.OPENFILM_SHARED_HOME;
  process.env.OPENFILM_SHARED_HOME = join(scratch, 'home');
  t.after(() => {
    if (before === undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = before;
    rmSync(scratch, { recursive: true, force: true });
  });
  const dir = charactersDir();
  mkdirSync(join(dir, 'good'), { recursive: true });
  mkdirSync(join(dir, 'damaged'), { recursive: true });
  writeFileSync(join(dir, 'good', 'character.json'), JSON.stringify({ name: 'Mia', created: 1, pictures: [] }));
  writeFileSync(join(dir, 'damaged', 'character.json'), '{');
  assert.deepEqual((await listCharacters()).map((c) => c.name), ['Mia']);
});
