import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { addSkillFrom, commitSkills, discardSkills, previewArchive, previewFolder } from './skills-cli.mjs';
import { unzip } from './unzip.mjs';

/** A zip of these: `{ name, text, mode?, raw? }`, `raw` the bytes of a name not in UTF-8. */
function zipOf(files) {
  const parts = [], central = [];
  let at = 0;
  for (const { name, text = '', mode = 0o644, raw, utf8 = !raw, stored = false, flags = 0 } of files) {
    const named = raw ?? Buffer.from(name), data = Buffer.from(text), body = stored ? data : deflateRawSync(data);
    const local = Buffer.alloc(30), entry = Buffer.alloc(46), bits = (utf8 ? 0x800 : 0) | flags, how = stored ? 0 : 8;
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(bits, 6); local.writeUInt16LE(how, 8);
    local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(named.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(0x0314, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(bits, 8); entry.writeUInt16LE(how, 10);
    entry.writeUInt32LE(crc32(data), 16); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(named.length, 28);
    entry.writeUInt32LE(((mode > 0o7777 ? mode : 0o100000 | mode) << 16) >>> 0, 38); entry.writeUInt32LE(at, 42);
    parts.push(local, named, body); central.push(entry, named);
    at += 30 + named.length + body.length;
  }
  const list = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}
const SKILL = '---\nname: slow-pans\ndescription: Moves over a photo slowly.\n---\n\nPan slowly.\n';
function place(t) {
  const root = mkdtempSync(join(tmpdir(), 'of-unzip-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (name, files) => { const file = join(root, name); writeFileSync(file, zipOf(files)); return file; };
  return { root, mine: join(root, 'mine'), put };
}

test('a zip is opened into its folder: names in Chinese from any computer, scripts that still run, and nothing a Mac adds', (t) => {
  const { root, put } = place(t);
  const file = put('a.zip', [{ name: 'a/' }, { name: 'a/run.sh', text: 'echo', mode: 0o755 }, { name: 'a/说明.md', text: '你好' }, { raw: Buffer.from([0x61, 0x2f, 0xb7, 0xe2, 0xc3, 0xe6, 0x2e, 0x74, 0x78, 0x74]), text: 'x', stored: true }, { name: '__MACOSX/a/._run.sh', text: 'no' }, { name: 'a/.DS_Store', text: 'no' }, { name: 'a/link', text: '/etc/passwd', mode: 0o120777 }]);
  assert.equal(unzip(file, join(root, 'out')), 3);
  assert.deepEqual(readdirSync(join(root, 'out', 'a')).map((name) => name.normalize('NFC')).sort(), ['run.sh', '封面.txt', '说明.md'].sort());
  assert.equal(readFileSync(join(root, 'out', 'a', '说明.md'), 'utf8'), '你好');
  if (process.platform !== 'win32') assert.ok(statSync(join(root, 'out', 'a', 'run.sh')).mode & 0o100);
});

test('a zip that reaches outside its folder, is locked, or is no zip is refused', (t) => {
  const { root, put } = place(t);
  for (const name of ['../out.txt', '/out.txt', 'C:/out.txt', 'a\\..\\..\\out.txt']) assert.throws(() => unzip(put('bad.zip', [{ name, text: 'x' }]), join(root, 'in')), { code: 'zip' }, name);
  assert.throws(() => unzip(put('locked.zip', [{ name: 'a.txt', text: 'x', flags: 1 }]), join(root, 'in')), { code: 'zip' });
  writeFileSync(join(root, 'none.zip'), 'not a zip');
  assert.throws(() => unzip(join(root, 'none.zip'), join(root, 'in')), { code: 'zip' });
  const cut = zipOf([{ name: 'a.txt', text: 'x'.repeat(4000) }]);
  cut.writeUInt32LE(5, cut.length - 22 - 46 - 5 + 24);
  writeFileSync(join(root, 'cut.zip'), cut);
  assert.throws(() => unzip(join(root, 'cut.zip'), join(root, 'in')), { code: 'zip' });
  assert.ok(!existsSync(join(root, 'out.txt')));
});

test('a zip of a skill is looked at, then kept or let go: the skill itself, one folder down, or several', async (t) => {
  const { root, mine, put } = place(t);
  const flat = await previewArchive(put('slow-pans.zip', [{ name: 'SKILL.md', text: SKILL }]), { mine });
  assert.deepEqual(flat.skills.map(({ name, replaces }) => [name, replaces]), [['slow-pans', false]]);
  assert.ok(!existsSync(join(mine, 'slow-pans')), 'only looked at');
  await discardSkills(flat.staging, { mine });
  assert.deepEqual(readdirSync(mine), []);
  const deep = put('repo-main.skill', [{ name: 'repo-main/packs/slow-pans/SKILL.md', text: SKILL }, { name: 'repo-main/packs/slow-pans/scripts/pan.py', text: 'print(1)' }]);
  const [kept] = await commitSkills((await previewArchive(deep, { mine })).staging, { mine });
  assert.equal(kept.uid, 'local/slow-pans');
  assert.ok(existsSync(join(kept.folder, 'scripts', 'pan.py')));
  assert.equal(JSON.parse(readFileSync(join(mine, '.origins.json'), 'utf8'))['slow-pans'].address, deep);
  const again = await previewArchive(deep, { mine });
  assert.equal(again.skills[0].replaces, true);
  await discardSkills(again.staging, { mine });
  const two = await addSkillFrom(put('two.zip', [{ name: 'two/one/SKILL.md', text: SKILL.replace('slow-pans', 'one') }, { name: 'two/other/SKILL.md', text: SKILL.replace('slow-pans', 'other') }]), { mine, cwd: root });
  assert.deepEqual(two.map(({ name }) => name).sort(), ['one', 'other']);
  assert.deepEqual(readdirSync(mine).filter((name) => name.startsWith('.adding-')), [], 'nothing is left behind');
});

test('nothing to add, and a folder that is the person\'s already, are told apart', async (t) => {
  const { root, mine, put } = place(t);
  await assert.rejects(previewArchive(put('photos.zip', [{ name: 'a.jpg', text: 'x' }]), { mine }), { code: 'no-skill' });
  assert.deepEqual(readdirSync(mine), []);
  mkdirSync(join(root, 'plain'));
  assert.throws(() => previewFolder(join(root, 'plain'), { mine }), { code: 'no-skill' });
  assert.throws(() => previewFolder(mine, { mine }), { code: 'already' });
});
