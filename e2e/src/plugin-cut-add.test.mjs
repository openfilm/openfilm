import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { add, addToFilm, addedLines, STILL_SECONDS } from '../../plugins/cut/add.mjs';
import { OWN_TOOLS } from '../../packages/openfilm/src/mcp-tools.mjs';
import { holding } from '../../packages/openfilm/studio/server/atomic.mjs';

/** A project folder with the files named (empty: only their names matter) and a film.html with `body`. */
const project = (files, body = '') => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-edit-add-')));
  for (const file of files) { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), ''); }
  writeFileSync(join(root, 'film.html'), `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n${body}</body>\n</html>\n`);
  return root;
};
const LENGTHS = { 'a.mp4': 2.5, 'b.mp4': 1.2, 'v.m4a': 3, 'long.mp4': 10 };
/** A file's length without ffprobe: by its name; null for one it cannot read. */
const facts = async (file) => { const d = LENGTHS[basename(file)]; return d ? { duration: d } : null; };
const clipsOf = (root) => [...readFileSync(join(root, 'film.html'), 'utf8').matchAll(/<(section|\/section|video|img|audio|iframe)\b([^>]*)>/g)].map((m) => `${m[1]}${m[2]}`);

test('edit add: files go at the end of the track of their kind, one after the other, on new tracks in an empty film', async () => {
  const root = project(['assets/a.mp4', 'assets/b.mp4', 'assets/p.png', 'assets/v.m4a']);
  const added = await addToFilm(root, ['assets/a.mp4', 'assets/p.png', 'assets/v.m4a', 'assets/b.mp4'], { facts });
  assert.deepEqual(added.map((c) => [c.link, c.at, c.length, c.track]), [['film.html#a', 0, 2.5, 1], ['film.html#p', 2.5, STILL_SECONDS, 1], ['film.html#v', 0, 3, 2], ['film.html#b', 6.5, 1.2, 1]]);
  assert.deepEqual(clipsOf(root), [
    'section', 'video id="a" src="assets/a.mp4"', 'img id="p" src="assets/p.png#t=0,4" at="2.5"', 'video id="b" src="assets/b.mp4" at="6.5"', '/section',
    'section', 'audio id="v" src="assets/v.m4a"', '/section',
  ]);
  assert.deepEqual(addedLines(added)[1], 'film.html#p  assets/p.png, 4 s from 2.5 s on track 1');
  /* again: after what is there, a second clip of a file named apart; a path is read from where it was typed */
  const more = await addToFilm(root, ['b.mp4', 'v.m4a'], { facts, cwd: join(root, 'assets') });
  assert.deepEqual(more.map((c) => [c.id, c.at, c.track]), [['b-2', 7.7, 1], ['v-2', 3, 2]]);
  rmSync(root, { recursive: true, force: true });
});

test('edit add: after clips that are trimmed, sped up or moved; pictures on the last picture track', async () => {
  const root = project(['a.mp4', 'long.mp4', 'v.m4a'], [
    '<section>\n  <video id="top" src="long.mp4#t=0,1" at="20"></video>\n</section>\n',
    '<section>\n  <video id="one" src="long.mp4#t=2,6" at="1"></video>\n  <video id="two" src="long.mp4" at="5" speed="2"></video>\n</section>\n',
    '<section>\n  <audio id="bed" src="v.m4a" at="4"></audio>\n</section>\n',
  ].join(''));
  const added = await addToFilm(root, ['a.mp4', 'v.m4a'], { facts });
  /* the main track (the last of pictures) ends at 5 + 10 / 2; the sound's at 4 + 3 */
  assert.deepEqual(added.map((c) => [c.id, c.at, c.track]), [['a', 10, 2], ['v', 7, 3]]);
  rmSync(root, { recursive: true, force: true });
});

test('edit add: a track whose end cannot be told gets a new track beside it; a locked one takes nothing', async () => {
  const root = project(['a.mp4', 'b.mp4', 'title.html'], '<section>\n  <video id="x" src="b.mp4"></video>\n  <iframe id="title" src="title.html" at="3"></iframe>\n</section>\n');
  const added = await addToFilm(root, ['a.mp4', 'a.mp4'], { facts });
  assert.deepEqual(added.map((c) => [c.id, c.at, c.track]), [['a', 0, 1], ['a-2', 2.5, 1]]);
  assert.equal(clipsOf(root).filter((c) => c === 'section').length, 2);
  const locked = project(['a.mp4', 'b.mp4'], '<section locked>\n  <video id="x" src="b.mp4"></video>\n</section>\n');
  await assert.rejects(addToFilm(locked, ['a.mp4'], { facts }), /^Error: Track 1 is locked/);
  rmSync(root, { recursive: true, force: true });
  rmSync(locked, { recursive: true, force: true });
});

test('edit add: asked for, after everything the main track shows, a page too; a sound as ever', async () => {
  const pages = '<section>\n  <iframe id="title" src="title.html#t=0,4"></iframe>\n</section>\n<section>\n  <audio id="bed" src="v.m4a" at="4"></audio>\n</section>\n';
  const root = project(['a.mp4', 'b.mp4', 'v.m4a', 'title.html'], pages);
  const added = await addToFilm(root, ['a.mp4#t=0.5,2', 'b.mp4', 'v.m4a'], { facts, end: true });
  assert.deepEqual(added.map((c) => [c.id, c.at, c.track]), [['a', 4, 1], ['b', 5.5, 1], ['v', 7, 2]]);
  assert.deepEqual(clipsOf(root).slice(0, 5), ['section', 'iframe id="title" src="title.html#t=0,4"', 'video id="a" src="a.mp4#t=0.5,2" at="4"', 'video id="b" src="b.mp4" at="5.5"', '/section']);
  /* one there says its length itself, in a browser: after what is known, on a track beside it, so that nothing is lost */
  const open = project(['a.mp4', 'title.html'], '<section>\n  <video id="x" src="a.mp4"></video>\n  <iframe id="title" src="title.html" at="2.5"></iframe>\n</section>\n');
  assert.deepEqual((await addToFilm(open, ['a.mp4'], { facts, end: true })).map((c) => [c.id, c.at, c.track]), [['a', 2.5, 1]]);
  rmSync(root, { recursive: true, force: true });
  rmSync(open, { recursive: true, force: true });
});

test('edit add: only a part of a file is named by its seconds, as film.html writes it', async () => {
  const root = project(['long.mp4', 'p.png', 'v.m4a']);
  const added = await addToFilm(root, ['long.mp4#t=3,6.5', 'long.mp4#t=0,1.234', 'p.png#t=0,6', 'v.m4a#t=1,2.5'], { facts });
  assert.deepEqual(added.map((c) => [c.link, c.at, c.length, c.track]), [['film.html#long', 0, 3.5, 1], ['film.html#long-2', 3.5, 1.234, 1], ['film.html#p', 4.734, 6, 1], ['film.html#v', 0, 1.5, 2]]);
  assert.deepEqual(clipsOf(root), [
    'section', 'video id="long" src="long.mp4#t=3,6.5"', 'video id="long-2" src="long.mp4#t=0,1.234" at="3.5"', 'img id="p" src="p.png#t=0,6" at="4.734"', '/section',
    'section', 'audio id="v" src="v.m4a#t=1,2.5"', '/section',
  ]);
  const before = readFileSync(join(root, 'film.html'), 'utf8');
  await assert.rejects(addToFilm(root, ['long.mp4#t=6,3'], { facts }), /has to end after it starts/);
  await assert.rejects(addToFilm(root, ['long.mp4#t=8,12'], { facts }), /the file ends at 10 s/);
  await assert.rejects(addToFilm(root, ['long.mp4#t=x'], { facts }), /there is no such file/);
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), before);
  rmSync(root, { recursive: true, force: true });
});

test('edit add: what cannot be a clip is said, and nothing is written', async () => {
  const root = project(['a.mp4', 'notes.md', 'title.html', 'odd.mp4']);
  const before = readFileSync(join(root, 'film.html'), 'utf8');
  await assert.rejects(addToFilm(root, [], { facts }), /Name the files to add/);
  await assert.rejects(addToFilm(root, ['a.mp4', 'gone.mp4'], { facts }), /gone\.mp4: there is no such file/);
  await assert.rejects(addToFilm(root, ['a.mp4', '../elsewhere.mp4'], { facts }), /is not in this project/);
  await assert.rejects(addToFilm(root, ['notes.md'], { facts }), /is not a video, a picture or a sound/);
  await assert.rejects(addToFilm(root, ['title.html'], { facts }), /is a web page/);
  await assert.rejects(addToFilm(root, ['odd.mp4'], { facts }), /its length could not be read/);
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), before);
  /* a film.html that does not read is never written over */
  writeFileSync(join(root, 'film.html'), '<p>not a film');
  await assert.rejects(addToFilm(root, ['a.mp4'], { facts }));
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), '<p>not a film');
  rmSync(root, { recursive: true, force: true });
});

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('edit add: a song kept as an .mp4 (a sound, no picture) goes in as a sound; a video clip of one counts as one', async () => {
  /* bgm.mp4 was put in as a video before: it is on the last track of pictures by its ending, and is the film's music */
  const root = project(['a.mp4', 'new.mp4', 'bgm.mp4', 'song.mp4'], [
    '<section>\n  <video id="a" src="a.mp4"></video>\n</section>\n',
    '<section>\n  <video id="bgm" src="bgm.mp4"></video>\n</section>\n',
  ].join(''));
  const said = {
    'a.mp4': { duration: 2.5, w: 1920, h: 1080, audio: true },
    'new.mp4': { duration: 1.2, w: 1920, h: 1080, audio: false },
    'bgm.mp4': { duration: 20, w: 0, h: 0, audio: true },
    'song.mp4': { duration: 30, w: 0, h: 0, audio: true },
  };
  const added = await addToFilm(root, ['new.mp4', 'song.mp4'], { facts: async (file) => said[basename(file)] ?? null });
  /* the picture after the picture (the music's track is no track of pictures), the song after the music */
  assert.deepEqual(added.map((c) => [c.id, c.at, c.track]), [['new', 2.5, 1], ['song', 20, 2]]);
  assert.deepEqual(clipsOf(root), [
    'section', 'video id="a" src="a.mp4"', 'video id="new" src="new.mp4" at="2.5"', '/section',
    'section', 'video id="bgm" src="bgm.mp4"', 'audio id="song" src="song.mp4" at="20"', '/section',
  ]);
  rmSync(root, { recursive: true, force: true });
});

test('edit add: a song .mp4 is told by ffprobe, its cover picture no picture', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const root = project([]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1', '-c:a', 'aac', join(root, 'song.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64', '-frames:v', '1', join(root, 'cover.png')]);
  execFileSync('ffmpeg', ['-v', 'error', '-i', join(root, 'song.mp4'), '-i', join(root, 'cover.png'), '-map', '0', '-map', '1', '-c:a', 'copy', '-c:v', 'png', '-disposition:v:0', 'attached_pic', join(root, 'covered.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=25:duration=1', '-pix_fmt', 'yuv420p', join(root, 'shot.mp4')]);
  await addToFilm(root, ['song.mp4', 'covered.mp4', 'shot.mp4']);
  /* the songs on a track of sounds, opened first; the picture on one of its own */
  assert.deepEqual(clipsOf(root).map((c) => c.split(' ').slice(0, 2).join(' ')), [
    'section', 'audio id="song"', 'audio id="covered"', '/section', 'section', 'video id="shot"', '/section',
  ]);
  rmSync(root, { recursive: true, force: true });
});

test('clips added while film.html is changed as text, all at once: every one is there', { timeout: 60_000 }, async () => {
  const root = project(['p.png']);
  const edit = OWN_TOOLS.find((t) => t.name === 'edit_file');
  try {
    /** @type {string[]} */
    const links = [];
    for (let round = 0; round < 5; round++) {
      const said = await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2
        ? add({ files: ['p.png'], end: true }, { project: root, cwd: root })
        : edit.run({ path: 'film.html', edits: [{ old: '</body>', new: `<!-- ${round}-${i} --></body>` }] }, { cwd: root, project: root }))));
      assert.deepEqual(said.filter((a) => !a.ok), []);
      links.push(...said.flatMap((a) => a.data?.added.map((/** @type {any} */ c) => `${c.link} at ${c.at}`) ?? []));
    }
    const text = readFileSync(join(root, 'film.html'), 'utf8');
    assert.deepEqual([text.match(/<img /g).length, text.match(/<!-- \d-\d -->/g).length], [20, 20]);
    /* the first ones too, into a film with no track: each by its own name, one after the other */
    assert.deepEqual(links.sort(), Array.from({ length: 20 }, (_, i) => `film.html#p${i ? `-${i + 1}` : ''} at ${i * STILL_SECONDS}`).sort());
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a file held by a program that ended is let go of after a while, and nothing is left beside it', async () => {
  const root = project([]), file = join(root, 'film.html'), held = `${file}.${'0'.repeat(12)}.tmp`;
  try {
    writeFileSync(held, '');
    utimesSync(held, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    assert.equal(await holding(file, async () => existsSync(held)), true);
    assert.equal(existsSync(held), false);
    await assert.rejects(holding(file, async () => { throw new Error('not this time'); }), /not this time/);
    assert.equal(existsSync(held), false, 'let go of when the work fails too');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
