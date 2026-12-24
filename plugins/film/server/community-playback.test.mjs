import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmPlayback, PLAYBACK_LADDER, PLAYBACK_MAX_BYTES, playbackMade, playbackMaking, playbackRates, playbackWhole, probe, SMALLER_DIR, smallerRate, smallerRender } from './community-playback.mjs';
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

/** All a playback's sizes take at most, sound and the rest with them (bytes), at the rates given. */
const most = (rungs, seconds, sound = true) => (rungs.reduce((n, r) => n + r.kbps + (sound ? 128 : 0), 0) * 1000 / 8) * seconds + 8 * 2 ** 20;

test('each size takes no more bits than the render holds, and all of them fit what the Community takes', () => {
  /* River's film (2026-12-11): 26 minutes of a still page, its picture at 0.9 Mb/s; cut at the ladder's own rates it came
     to 1353 MiB, and was refused after the whole cut */
  const river = playbackRates({ height: 1080, seconds: 1585, kbps: 917 });
  assert.deepEqual(river.map((r) => r.height), [1080, 720, 480, 360]);
  assert.ok(river[0].kbps <= 917 * 1.15 && river[0].kbps > 900, JSON.stringify(river));
  assert.ok(most(river, 1585) <= PLAYBACK_MAX_BYTES);
  /* a short film that moves a lot: the ladder as it is */
  assert.deepEqual(playbackRates({ height: 1080, seconds: 300, kbps: 8000 }), PLAYBACK_LADDER);
  /* longer: all of it fits, the largest sizes left out before the others go under a quarter, the smallest kept */
  for (const minutes of [10, 20, 30, 60, 120, 240]) {
    const rungs = playbackRates({ height: 1080, seconds: minutes * 60, kbps: 8000 });
    assert.ok(most(rungs, minutes * 60) <= PLAYBACK_MAX_BYTES, `${minutes} min`);
    assert.equal(rungs.at(-1).height, 360, `${minutes} min`);
    assert.ok(rungs.every((r) => r.kbps >= 120), `${minutes} min`);
  }
  assert.deepEqual(playbackRates({ height: 1080, seconds: 20 * 60, kbps: 8000 }).map((r) => r.height), [1080, 720, 480, 360]);
  assert.deepEqual(playbackRates({ height: 1080, seconds: 60 * 60, kbps: 8000 }).map((r) => r.height), [480, 360]);
  /* a render whose bits are not known: the ladder, made to fit */
  assert.ok(most(playbackRates({ height: 1080, seconds: 3600 }), 3600) <= PLAYBACK_MAX_BYTES);
  /* too long to fit in one size: said before anything is made */
  assert.throws(() => playbackRates({ height: 1080, seconds: 6 * 3600, kbps: 8000 }), (e) => e.extra?.code === 'playback-long' && Number(e.extra.detail) > 0 && /too long to be played in the Community/.test(e.message));
});

test('a playback kept larger than the Community takes is not used again', async (t) => {
  const root = folder(t);
  const sha256 = 'cd'.repeat(32);
  const dir = join(root, '.openfilm', 'community', 'playback', sha256.slice(0, 32));
  mkdirSync(dir, { recursive: true });
  cut(dir);
  writeFileSync(join(dir, 'preview.mp4'), 'x');
  writeFileSync(join(dir, 'made.json'), JSON.stringify({ master: 'master.m3u8', preview: 'preview.mp4', frames: { path: 'frames.jpg', step: 1, width: 160, height: 90, columns: 10, count: 1 } }));
  assert.equal(await playbackMade(root, sha256), true);
  /* cut by an older OpenFilm at the ladder's whole rates: larger than the Community takes, so cut again */
  truncateSync(join(dir, 'v0', 'seg_00001.m4s'), PLAYBACK_MAX_BYTES);
  assert.equal(await playbackMade(root, sha256), false);
});

test('a still render is cut small: its sizes take what it needs, not their most', { skip: !haveFfmpeg && 'no ffmpeg here' }, async (t) => {
  const root = folder(t);
  const render = join(root, 'Still.mp4');
  /* 20 seconds of one picture, in 1080p, with sound */
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20',
    '-filter_complex', '[0:v]trim=end_frame=1,loop=loop=599:size=1:start=0,setpts=N/30/TB[v]', '-map', '[v]', '-map', '1:a', '-c:v', 'libx264', '-c:a', 'aac', '-t', '20', render]);
  const made = await filmPlayback(root, render, 'ef'.repeat(32));
  const v0 = made.files.filter((f) => f.path.startsWith('v0/')).reduce((n, f) => n + f.bytes, 0);
  /* at the ladder's set 5 Mb/s it was 12.5 MB of picture; at one quality a still picture is a small part of that */
  assert.ok(v0 < 2_000_000, `${v0} bytes in 1080p`);
  assert.match(readFileSync(join(made.dir, 'master.m3u8'), 'utf8'), /BANDWIDTH=\d+/);
});

test('a render too large to send is made smaller at bits its height takes, fewer for a long film; one too long even so is said (#679)', () => {
  const GIB = 1024 ** 3;
  assert.equal(smallerRate({ height: 2160, seconds: 60 }, GIB), 40_000, 'a minute of 4K at its most');
  assert.equal(smallerRate({ height: 1080, seconds: 60 }, GIB), 14_000);
  assert.equal(smallerRate({ height: 360, seconds: 60, sound: false }, GIB), 5_000);
  const half = smallerRate({ height: 1080, seconds: 1800 }, GIB);
  assert.ok(half < 14_000 && half > 3_000, 'half an hour of 1080p fits in fewer');
  assert.ok((half + 192) * 1000 / 8 * 1800 < GIB, 'and in a gigabyte');
  assert.throws(() => smallerRate({ height: 1080, seconds: 3 * 3600 }, GIB), (e) => e.code === 'render-long' && /too long/.test(e.message));
});

test('a render larger than may be sent is made smaller once, the same picture and sound, its own left as it is (#679)', { skip: !haveFfmpeg && 'no ffmpeg here' }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-smaller-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const render = join(root, 'Film.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
    '-c:v', 'libx264', '-x264-params', 'nal-hrd=cbr:force-cfr=1', '-b:v', '20M', '-minrate', '20M', '-maxrate', '20M', '-bufsize', '10M', '-c:a', 'aac', '-shortest', render]);
  const own = readFileSync(render);
  const most = 3 * 1024 * 1024;
  assert.ok(own.length > most, `made larger than it may be (${own.length})`);
  const heard = [];
  const smaller = await smallerRender(root, render, most, { onProgress: (p) => heard.push(p) });
  assert.ok(smaller.bytes > 0 && smaller.bytes <= most, `${smaller.bytes} of at most ${most}`);
  assert.equal(heard.at(-1), 1);
  assert.ok(smaller.abs.startsWith(join(root, ...SMALLER_DIR.split('/'))), 'kept in Studio\'s folder of the project');
  const was = await probe(render), now = await probe(smaller.abs);
  assert.deepEqual([now.width, now.height, now.sound, Math.round(now.fps)], [was.width, was.height, true, 30]);
  assert.ok(Math.abs(now.seconds - was.seconds) < 0.2);
  assert.ok(readFileSync(render).equals(own), 'the person\'s own render is left as it is');
  /* asked again for the same render: the one made is used, not made anew */
  const again = await smallerRender(root, render, most);
  assert.deepEqual(again, smaller);
  assert.equal(readdirSync(join(root, ...SMALLER_DIR.split('/'))).filter((f) => f.endsWith('.mp4')).length, 1);
});
