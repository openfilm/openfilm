import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addCredits } from './credits.mjs';

const project = () => mkdtempSync(join(tmpdir(), 'of-credits-'));
const read = (root) => readFileSync(join(root, 'CREDITS.md'), 'utf8');

test('a line a thing, in a file made with the first; the same thing again takes its line\'s place', async () => {
  const root = project();
  assert.equal(await addCredits(root, []), false);
  assert.equal(existsSync(join(root, 'CREDITS.md')), false, 'nothing to credit makes no file');
  assert.equal(await addCredits(root, [{ of: 'assets/image/a.jpg', says: '“A” by Ann,\n CC BY 4.0.' }]), true);
  await addCredits(root, [{ of: 'assets/image/a_2.jpg', says: 'NASA/JSC.' }]);
  assert.equal(read(root), '# Credits\n\n- assets/image/a.jpg: “A” by Ann, CC BY 4.0.\n- assets/image/a_2.jpg: NASA/JSC.\n');
  await addCredits(root, [{ of: 'assets/image/a.jpg', says: 'Bo, public domain.' }]);
  assert.equal(read(root), '# Credits\n\n- assets/image/a.jpg: Bo, public domain.\n- assets/image/a_2.jpg: NASA/JSC.\n');
});

test('what the person wrote in it stays, and runs that end together lose none of each other\'s', async () => {
  const root = project();
  writeFileSync(join(root, 'CREDITS.md'), '# Thanks\n\nMusic by a friend.\n\n\n');
  await Promise.all(Array.from({ length: 12 }, (_, i) => addCredits(root, [{ of: `assets/image/p${i}.jpg`, says: `Person ${i}` }])));
  const lines = read(root).split('\n');
  assert.deepEqual(lines.slice(0, 3), ['# Thanks', '', 'Music by a friend.']);
  assert.equal(lines.filter((l) => /^- assets\/image\/p\d+\.jpg: Person \d+$/.test(l)).length, 12);
});

test('a link in its place is not written through', { skip: process.platform === 'win32' }, async () => {
  const root = project();
  const elsewhere = join(project(), 'theirs.md');
  writeFileSync(elsewhere, 'theirs\n');
  symlinkSync(elsewhere, join(root, 'CREDITS.md'));
  assert.equal(await addCredits(root, [{ of: 'assets/image/a.jpg', says: 'Ann' }]), false);
  assert.equal(readFileSync(elsewhere, 'utf8'), 'theirs\n');
});
