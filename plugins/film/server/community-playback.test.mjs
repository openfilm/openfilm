import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmPlayback, playbackMaking, playbackWhole } from './community-playback.mjs';
import { prepareFilmPlayback } from './community-film.mjs';

const haveFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

/** @param {import('node:test').TestContext} t */
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-playback-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A cut of one size as ffmpeg writes it: the master naming `size`, the size's playlist, and `files` beside it. */
function cut(dir, { size = 'v0/index.m3u8', map = '#EXT-X-MAP:URI="init_0.mp4"', files = ['init_0.mp4', 'seg_00000.m4s', 'seg_00001.m4s'] } = {}) {
  writeFileSync(join(dir, 'master.m3u8'), `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360\n${size}\n`);
  mkdirSync(join(dir, 'v0'), { recursive: true });
  writeFileSync(join(dir, 'v0', 'index.m3u8'), `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:4\n${map}\n#EXTINF:4.0,\nseg_00000.m4s\n#EXTINF:2.0,\nseg_00001.m4s\n#EXT-X-ENDLIST\n`);
  for (const file of files) writeFileSync(join(dir, 'v0', file), 'x');
}

test('a cut is whole only when each size has its playlist, its init piece and every piece, named by paths a player reaches', async (t) => {
  const whole = folder(t);
  cut(whole);
  assert.equal(await playbackWhole(whole), true);

  /* the init pieces written outside the folder, as ffmpeg did on Windows: the film could not start */
  const noInit = folder(t);
  cut(noInit, { files: ['seg_00000.m4s', 'seg_00001.m4s'] });
  assert.equal(await playbackWhole(noInit), false);

  const noPiece = folder(t);
  cut(noPiece, { files: ['init_0.mp4', 'seg_00000.m4s'] });
  assert.equal(await playbackWhole(noPiece), false);

  /* the master naming a size with Windows' `\` */
  const backslash = folder(t);
  cut(backslash, { size: 'v0\\index.m3u8' });
  assert.equal(await playbackWhole(backslash), false);

  const outside = folder(t);
  cut(outside, { size: '../v0/index.m3u8' });
  assert.equal(await playbackWhole(outside), false);

  const noMap = folder(t);
  cut(noMap, { map: '' });
  assert.equal(await playbackWhole(noMap), false);

  assert.equal(await playbackWhole(folder(t)), false);
});

test('a render is cut with each size\'s init piece beside its playlist, and a cut missing one is made again', { skip: !haveFfmpeg && 'no ffmpeg here' }, async (t) => {
  const root = folder(t);
  const render = join(root, 'Rain Night.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', render]);
  const sha256 = 'ab'.repeat(32);

  const made = await filmPlayback(root, render, sha256);
  const paths = made.files.map((f) => f.path);
  /* the init piece its playlist names (init.mp4 for one size, init_<n>.mp4 for several) is beside it, and goes up */
  const init = /#EXT-X-MAP:URI="([^"]+)"/.exec(readFileSync(join(made.dir, 'v0', 'index.m3u8'), 'utf8'))?.[1];
  assert.ok(init && paths.includes(`v0/${init}`), paths.join(', '));
  assert.ok(paths.includes('v0/seg_00000.m4s'));
  assert.match(readFileSync(join(made.dir, 'master.m3u8'), 'utf8'), /^v0\/index\.m3u8$/m);
  assert.equal(await playbackWhole(made.dir), true);

  /* kept and used again while whole; one without its init piece (cut by an older OpenFilm on Windows) is cut again */
  assert.deepEqual((await filmPlayback(root, render, sha256)).files.map((f) => f.path), paths);
  rmSync(join(made.dir, 'v0', init));
  const again = await filmPlayback(root, render, sha256);
  assert.ok(existsSync(join(again.dir, 'v0', init)));
  assert.equal(await playbackWhole(again.dir), true);
});

test('a render\'s playback begun as Publish opens is joined by the share, not cut twice; none without a render', { skip: !haveFfmpeg && 'no ffmpeg here' }, async (t) => {
  const root = join(folder(t), 'Rain Night');
  mkdirSync(root);
  assert.deepEqual(await prepareFilmPlayback(root), { render: null, progress: null });
  const render = join(root, 'Rain Night.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3', '-c:v', 'libx264', render]);
  const begun = await prepareFilmPlayback(root);
  assert.equal(begun.render, 'Rain Night.mp4');
  const sha256 = createHash('sha256').update(readFileSync(render)).digest('hex');
  /* being made: the share waits for that one and hears how far it is */
  assert.equal(typeof playbackMaking(root, sha256), 'number');
  const heard = [];
  const made = await filmPlayback(root, render, sha256, { onProgress: (p) => heard.push(p) });
  assert.equal(heard.at(-1), 1);
  assert.equal(playbackMaking(root, sha256), null);
  assert.equal(await playbackWhole(made.dir), true);
  /* made before: found, nothing cut again */
  assert.equal((await prepareFilmPlayback(root)).progress, 1);
});
