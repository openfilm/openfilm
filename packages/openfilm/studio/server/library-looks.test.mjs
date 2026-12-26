// @ts-check
/* what the library finds out by itself: photos taken one after another, a file kept twice, what came out spoiled, what
   was moved; and what its files show and say, by words */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-looks-')));
process.env.OPENFILM_HOME = join(home, 'home');
process.env.OPENFILM_SHARED_HOME = join(home, 'shared');
process.env.OPENFILM_LIBRARY = join(home, 'projects');
process.env.OPENFILM_SAVED = join(home, 'saved');
for (const dir of ['shared', 'projects', 'saved/Cafe', 'disk/Trip']) await mkdir(join(home, dir), { recursive: true });
const { alike, greysOf, lookOf } = await import('./picture-look.mjs');
const { libraryTidy } = await import('./library-looks.mjs');
const { librarySays } = await import('./library-words.mjs');
const { libraryWall } = await import('./library-wall.mjs');
const { registerLibraryLinks } = await import('./asset-library.mjs');
const { bringIn } = await import('./files.mjs');
const { scanProject } = await import('./media-index.mjs');
const { noteMade } = await import('./media-made.mjs');
const { createProject } = await import('./projects.mjs');
const { writeTranscript } = await import('./transcripts.mjs');
/* what is kept beside the files may be written a moment longer */
test.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
const skip = spawnSync('ffmpeg', ['-version']).status !== 0 && 'ffmpeg is not installed';

const saved = (/** @type {string} */ path) => join(home, 'saved', path);
/** A drawn picture (`seed` tells them apart: rings and bars of every size), through ffmpeg's filters `vf`; written at `at` (s). */
async function shoot(/** @type {string} */ to, /** @type {number} */ seed, /** @type {number} */ at, vf = 'null') {
  const [w, h] = [960, 720];
  const dots = Buffer.alloc(w * h);
  const [cx, cy, f, g] = [[300, 260, 0.02, 0.011], [640, 500, 0.013, 0.03], [120, 600, 0.031, 0.007], [820, 120, 0.009, 0.021]][seed];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const r = Math.hypot(x - cx, (y - cy) * 1.4);
    dots[y * w + x] = 118 + 60 * Math.sin(r * f) + 40 * Math.sin((x * g + y * f) * 1.7 + seed) + (Math.floor(r / 9) % 2 ? 16 : -16);
  }
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-i', 'pipe:0', '-frames:v', '1', '-vf', vf, '-pix_fmt', 'yuvj420p', '-q:v', '3', to], { input: dots });
  await utimes(to, at, at);
}
/** Asked until all of it is known, as the page does. */
async function tidied(o = {}) {
  for (let i = 0; i < 20; i += 1) { const found = await libraryTidy({ wait: true, ...o }); if (!found.left) return found; }
  throw new Error('never known');
}
const NOW = Math.round(Date.now() / 1000);

test('the same thing taken again, a little moved, is alike; another picture is not; a blurred one is sharp nowhere', { skip }, async () => {
  const at = async (/** @type {number} */ seed, vf = 'null') => { await shoot(join(home, 'one.jpg'), seed, NOW, vf); const { grey, w, h } = await greysOf((await import('node:fs')).readFileSync(join(home, 'one.jpg'))); return lookOf(grey, w, h); };
  const [first, moved, other, soft, dark] = [await at(0, 'crop=900:675:0:0'), await at(0, 'crop=900:675:40:30'), await at(1), await at(0, 'gblur=sigma=12'), await at(0, 'lutyuv=y=val*0.1')];
  assert.ok(alike(first.small, moved.small) > 0.86, `${alike(first.small, moved.small)}`);
  assert.ok(alike(first.small, other.small) < 0.8, `${alike(first.small, other.small)}`);
  assert.ok(first.sharp > 10 && soft.sharp < 5, `${first.sharp} ${soft.sharp}`);
  assert.ok(first.light > 100 && dark.light < 36, `${first.light} ${dark.light}`);
});

test('what there is to put in order: alike, twice, spoiled, by mistake; the wall has the alike ones the next time', { skip }, async () => {
  await shoot(saved('Cafe/IMG_0001.jpg'), 0, NOW - 100, 'crop=900:675:0:0,gblur=sigma=1.5');
  await shoot(saved('Cafe/IMG_0002.jpg'), 0, NOW - 96, 'crop=900:675:20:16');
  await shoot(saved('Cafe/IMG_0003.jpg'), 1, NOW - 90, 'crop=900:675:0:0');
  await shoot(saved('Cafe/IMG_0004.jpg'), 0, NOW - 4000, 'gblur=sigma=12');
  await shoot(saved('Cafe/IMG_0005.jpg'), 3, NOW - 8000, 'lutyuv=y=val*0.1');
  await shoot(saved('Cafe/poster.jpg'), 3, NOW - 12000, 'gblur=sigma=12');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=0.4', '-pix_fmt', 'yuv420p', saved('Cafe/MVI_0006.mp4')]);
  copyFileSync(saved('Cafe/IMG_0003.jpg'), saved('a copy.jpg'));
  await utimes(saved('a copy.jpg'), NOW - 50000, NOW - 50000);
  const found = await tidied();
  assert.deepEqual(found.alike, [{ best: 'saved/Cafe/IMG_0002.jpg', files: ['saved/Cafe/IMG_0001.jpg', 'saved/Cafe/IMG_0002.jpg'] }]);
  assert.deepEqual(found.same, [{ best: 'saved/a copy.jpg', files: ['saved/a copy.jpg', 'saved/Cafe/IMG_0003.jpg'], same: true }]);
  /* a drawing is as its maker wanted it: only what was shot is judged */
  assert.deepEqual(found.poor.sort((a, b) => a.path.localeCompare(b.path)), [{ path: 'saved/Cafe/IMG_0004.jpg', why: 'blurred' }, { path: 'saved/Cafe/IMG_0005.jpg', why: 'dark' }, { path: 'saved/Cafe/MVI_0006.mp4', why: 'slip' }]);
  assert.deepEqual(found.lost, []);
  assert.deepEqual((await libraryWall()).heaps, found.alike);
});

test('tidying one space never offers to remove a duplicate from another space', { skip }, async () => {
  const { editFileSpaces } = await import('./file-spaces.mjs');
  const index = await editFileSpaces(saved(''), { action: 'create', name: 'Other' });
  const dir = index.spaces[1].location;
  copyFileSync(saved('Cafe/IMG_0003.jpg'), join(dir, 'photo.jpg'));
  try {
    const other = await tidied();
    assert.deepEqual([other.alike, other.same, other.poor], [[], [], []]);
  } finally { await editFileSpaces(saved(''), { action: 'switch', id: 'default' }); }
  assert.deepEqual((await tidied()).same[0].files, ['saved/a copy.jpg', 'saved/Cafe/IMG_0003.jpg']);
});

test('a linked folder that was moved is told where it is now; one that is nowhere has no place', { skip }, async () => {
  await shoot(join(home, 'disk', 'Trip', 'IMG_0100.jpg'), 2, NOW - 300);
  await shoot(join(home, 'disk', 'loose.jpg'), 3, NOW - 200, 'hue=s=0');
  const landed = await bringIn(join(home, 'saved'), '', [join(home, 'disk', 'Trip'), join(home, 'disk', 'loose.jpg')], 'link', { anywhere: true, makeLink: (/** @type {string} */ source, /** @type {string} */ to, /** @type {any} */ kind) => symlink(source, to, kind) });
  await registerLibraryLinks(landed.map((path) => `saved/${path}`));
  await libraryWall();
  await libraryWall({ wait: true });
  await tidied();
  await mkdir(join(home, 'disk', 'Archive'));
  await rename(join(home, 'disk', 'Trip'), join(home, 'disk', 'Archive', 'Trip 2026'));
  /* a copy under another name, nearer to where it was, is not the folder; nor is what the library itself has of it */
  copyFileSync(join(home, 'disk', 'Archive', 'Trip 2026', 'IMG_0100.jpg'), join(home, 'disk', 'cover.jpg'));
  await mkdir(saved('Trip copied'));
  copyFileSync(join(home, 'disk', 'cover.jpg'), saved('Trip copied/IMG_0100.jpg'));
  await rm(join(home, 'disk', 'loose.jpg'));
  const { lost } = await tidied({ others: () => [] });
  assert.deepEqual(lost.map(({ path, folder, to }) => ({ path, folder, to })), [
    { path: 'saved/Trip', folder: true, to: join(home, 'disk', 'Archive', 'Trip 2026') },
    { path: 'saved/loose.jpg', folder: false, to: null },
  ]);
  /* told by what was in it, which is still known when Studio starts again */
  const written = () => { try { return JSON.parse(readFileSync(saved('.openfilm-facts.json'), 'utf8')).files['saved/Trip/IMG_0100.jpg']?.f; } catch { return undefined; } };
  for (let i = 0; i < 40 && !written(); i += 1) await new Promise((done) => { setTimeout(done, 100); });
  const again = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `const { libraryTidy } = await import(${JSON.stringify(new URL('./library-looks.mjs', import.meta.url).href)}); process.stdout.write(JSON.stringify((await libraryTidy({ wait: true, others: () => [] })).lost)); process.exit(0);`], { env: process.env, encoding: 'utf8' }));
  assert.deepEqual(again, lost);
  await rm(saved('Trip copied'), { recursive: true });
});

test('a picture is found by the words it was made with, a recording by what is said in it, with when', { skip }, async () => {
  const { path: root } = await createProject('Film');
  await mkdir(join(root, 'assets'), { recursive: true });
  await shoot(join(root, 'assets', 'fox.jpg'), 1, NOW, 'hue=h=90');
  await noteMade(root, { verb: 'image', args: { out: 'fox', prompt: 'a red fox at dawn' }, paths: [], via: 'fal', by: 'fal.ai', files: ['assets/fox.jpg'] });
  copyFileSync(join(root, 'assets', 'fox.jpg'), saved('made.jpg'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=9', saved('interview.wav')]);
  copyFileSync(saved('interview.wav'), join(root, 'assets', 'talk.wav'));
  await writeTranscript(root, 'assets/talk.wav', { lines: [{ text: '你好', startMs: 0, endMs: 900 }, { text: '咖啡其实很简单，水，豆子，还有一点耐心。', startMs: 2800, endMs: 7000 }] });
  await scanProject(root);
  await tidied();
  const says = async (/** @type {string} */ q) => { const { shown, said } = await librarySays(q); return { shown, said }; };
  assert.deepEqual(await says('fox dawn'), { shown: [{ path: 'saved/made.jpg' }], said: [] });
  assert.deepEqual(await says('咖啡'), { shown: [], said: [{ path: 'saved/interview.wav', at: 2800, until: 7000, text: '咖啡其实很简单，水，豆子，还有一点耐心。' }] });
  assert.deepEqual(await says('  '), { shown: [], said: [] });
  assert.deepEqual((await libraryWall()).made, ['saved/made.jpg']);
});
