import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deferOptionalProxies, ensurePlayback, ensureProxies, heavy, partsProxy, playType, proxySize, readyProxy, slowToScrub, sweepProxies, undecodable } from './proxies.mjs';
import { renameWithRetry } from '../../src/media-tools.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('heavy footage: past 1080p, or not 8-bit H.264, VP8/9 or AV1', () => {
  assert.equal(heavy({ width: 1920, height: 1080, codec: 'h264', pixfmt: 'yuv420p' }), false);
  assert.equal(heavy({ width: 1080, height: 1920, codec: 'h264', pixfmt: 'yuv420p' }), false, 'a phone\'s 1080p, upright');
  assert.equal(heavy({ width: 3840, height: 2160, codec: 'h264', pixfmt: 'yuv420p' }), true);
  assert.equal(heavy({ width: 1920, height: 1080, codec: 'prores', pixfmt: 'yuv422p10le' }), true);
  assert.equal(heavy({ width: 1920, height: 1080, codec: 'hevc', pixfmt: 'yuv420p' }), true);
  assert.equal(heavy({ width: 1920, height: 1080, codec: 'h264', pixfmt: 'yuv420p10le' }), true);
  assert.equal(heavy({ codec: 'mp3' }), false, 'a sound');
});

test('the editor is asked whether its browser decodes footage not every browser does, by its codec string', () => {
  assert.equal(playType({ codec: 'h264', pixfmt: 'yuv420p', profile: 'High', level: 51 }), null, 'decoded anywhere');
  assert.equal(playType({ codec: 'vp9', pixfmt: 'yuv420p10le' }), null);
  assert.equal(playType({ codec: 'hevc', pixfmt: 'yuv420p10le', profile: 'Main 10', level: 150 }), 'video/mp4; codecs="hvc1.2.4.L150.B0"', 'DJI 4K 10-bit');
  assert.equal(playType({ codec: 'hevc', pixfmt: 'yuv420p', profile: 'Main', level: 123 }), 'video/mp4; codecs="hvc1.1.6.L123.B0"');
  assert.equal(playType({ codec: 'h264', pixfmt: 'yuv420p10le', profile: 'High 10', level: 51 }), 'video/mp4; codecs="avc1.6E0033"');
  assert.equal(playType({ codec: 'prores', pixfmt: 'yuv422p10le', profile: 'HQ' }), 'video/quicktime; codecs="apch"');
  assert.equal(playType({ codec: 'mpeg2video', pixfmt: 'yuv420p' }), '', 'no browser plays it');
});

test('a proxy is its height on the short side, even, the shape kept, never larger than the footage', () => {
  assert.deepEqual(proxySize(3840, 2160, 720), { w: 1280, h: 720 });
  assert.deepEqual(proxySize(2160, 3840, 720), { w: 720, h: 1280 });
  assert.deepEqual(proxySize(4096, 2160, 540), { w: 1024, h: 540 });
  assert.deepEqual(proxySize(1280, 720, 1080), { w: 1280, h: 720 });
});

test('heavy footage waits for all exports before its optional proxy and keeps the same frame clock', { skip: !hasFfmpeg && 'no ffmpeg' }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-proxies-'));
  mkdirSync(join(root, 'assets'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=2560x1440:rate=25:duration=1', '-pix_fmt', 'yuv420p', join(root, 'assets', 'big.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=1', '-pix_fmt', 'yuv420p', join(root, 'assets', 'small.mp4')]);
  const resume = deferOptionalProxies(), other = deferOptionalProxies();
  t.after(() => { resume(); other(); });
  const first = await ensureProxies(root, ['assets/big.mp4', 'assets/small.mp4'], 540);
  assert.deepEqual(Object.keys(first), ['assets/big.mp4']);
  assert.equal(first['assets/big.mp4'].state, 'waiting');
  resume();
  resume();
  assert.equal((await ensureProxies(root, ['assets/big.mp4'], 540))['assets/big.mp4'].state, 'waiting');
  other();
  let states = first;
  for (const end = Date.now() + 30_000; states['assets/big.mp4']?.state !== 'ready' && Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 100));
    states = await ensureProxies(root, ['assets/big.mp4'], 540);
  }
  assert.equal(states['assets/big.mp4'].state, 'ready');
  const proxy = readyProxy(root, 'assets/big.mp4', 540);
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames,codec_name', '-of', 'json', proxy]).toString()).streams[0];
  assert.deepEqual([info.width, info.height, info.codec_name, Number(info.nb_read_frames)], [960, 540, 'h264', 25]);
  assert.equal(readyProxy(root, 'assets/big.mp4', 720), null, 'another height is another proxy');
});

test('footage the editor cannot decode gets its proxy first, proxies on or off; off, no other is made', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-proxies-'));
  mkdirSync(join(root, 'assets'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=3840x2160:rate=30:duration=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', join(root, 'assets', 'long.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=1', '-pix_fmt', 'yuv420p', join(root, 'assets', 'phone.mp4')]);
  const all = ['assets/long.mp4', 'assets/phone.mp4'];
  await ensureProxies(root, all, 540);
  /* said not to decode: made first, the heavy one's stopped and made after */
  let states = await ensureProxies(root, all, 540, { undecoded: ['assets/phone.mp4'] });
  assert.equal(states['assets/phone.mp4'].needed, true);
  assert.ok(undecodable(root, 'assets/phone.mp4'));
  assert.ok(!undecodable(root, 'assets/long.mp4'));
  for (const end = Date.now() + 30_000; states['assets/phone.mp4']?.state !== 'ready' && Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 50));
    states = await ensureProxies(root, all, 540);
  }
  assert.deepEqual(states['assets/phone.mp4'], { state: 'ready', needed: true });
  assert.notEqual(states['assets/long.mp4'].state, 'ready', 'the needed one came first');
  /* off: only what the browser cannot decode is asked for, at another height too; the heavy one is left out */
  states = await ensureProxies(root, all, 720, { on: false });
  assert.deepEqual(Object.keys(states), ['assets/phone.mp4']);
  for (const end = Date.now() + 30_000; states['assets/phone.mp4']?.state !== 'ready' && Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 50));
    states = await ensureProxies(root, all, 720, { on: false });
  }
  assert.ok(readyProxy(root, 'assets/phone.mp4', 720));
  assert.equal(readyProxy(root, 'assets/long.mp4', 720), null);
  /* on again: the heavy one is made */
  for (const end = Date.now() + 60_000; states['assets/long.mp4']?.state !== 'ready' && Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 100));
    states = await ensureProxies(root, all, 540);
  }
  assert.equal(states['assets/long.mp4'].state, 'ready');
});

test('footage slow to scrub: H.264 whose key frames are far apart on a large picture', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-scrub-'));
  mkdirSync(join(root, 'assets'));
  const make = (name, size, gop, codec = 'libx264') => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=30:duration=3`,
    '-c:v', codec, ...(codec === 'libx264' ? ['-preset', 'ultrafast'] : ['-deadline', 'realtime']), '-g', String(gop), '-pix_fmt', 'yuv420p', join(root, 'assets', name)]);
  make('far.mp4', '1080x1920', 60);
  make('near.mp4', '1080x1920', 10);
  make('small.mp4', '320x240', 90);
  make('far.webm', '1080x1920', 60, 'libvpx-vp9');
  const facts = (w, h, codec = 'h264') => ({ width: w, height: h, codec, pixfmt: 'yuv420p' });
  assert.equal(await slowToScrub(root, 'assets/far.mp4', facts(1080, 1920)), true, 'a key frame every 2 s at 1080p');
  assert.equal(await slowToScrub(root, 'assets/near.mp4', facts(1080, 1920)), false, 'three key frames a second');
  assert.equal(await slowToScrub(root, 'assets/small.mp4', facts(320, 240)), false, 'small enough to decode from far');
  assert.equal(await slowToScrub(root, 'assets/far.webm', facts(1080, 1920, 'vp9')), false, 'not H.264: it may have an alpha a proxy would lose');
});

test('a required ProRes 4444 copy still runs during export and keeps transparency', { skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  t.after(deferOptionalProxies());
  const root = mkdtempSync(join(tmpdir(), 'of-alpha-proxy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const rel = 'transparent.mov';
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red@0.25:s=64x64:r=10:d=0.3,format=yuva444p10le',
    '-c:v', 'prores_ks', '-profile:v', '4444', join(root, rel)]);
  let state;
  for (const end = Date.now() + 10_000; Date.now() < end;) {
    state = await ensurePlayback(root, rel, 540);
    if (state.state === 'ready' || state.state === 'failed') break;
    await new Promise((r) => setTimeout(r, 60));
  }
  assert.equal(state?.state, 'ready', state?.reason);
  const copy = readyProxy(root, rel, 540);
  assert.match(copy, /\.webm$/);
  const alpha = execFileSync('ffmpeg', ['-v', 'error', '-c:v', 'libvpx-vp9', '-i', copy, '-frames:v', '1', '-vf', 'alphaextract', '-f', 'rawvideo', '-']);
  assert.equal(alpha.length, 64 * 64);
  assert.ok(alpha.every((value) => value >= 60 && value <= 68), 'the quarter-opaque frame keeps its alpha');
});

test('a proxy says what it is a proxy of; the one of footage changed since is swept a day on, the one in use a month after its last use', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-proxies-swept-'));
  const DAY = 864e5;
  try {
    mkdirSync(join(root, 'assets'));
    const footage = join(root, 'assets', 'big.mp4');
    const shoot = (/** @type {number} */ seconds) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=2560x1440:rate=25:duration=${seconds}`, '-pix_fmt', 'yuv420p', footage]);
    const made = async () => {
      for (const end = Date.now() + 30_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
        if ((await ensureProxies(root, ['assets/big.mp4'], 540))['assets/big.mp4']?.state === 'ready') break;
      }
      return /** @type {string} */ (readyProxy(root, 'assets/big.mp4', 540));
    };
    /* what is kept there but the notes of the proxies' use and of the folder's last sweep */
    const kept = () => readdirSync(join(root, '.openfilm/cache/proxies')).filter((f) => !f.endsWith('.used') && f !== '.swept');
    shoot(1);
    const first = await made();
    const was = statSync(footage);
    const note = JSON.parse(readFileSync(`${first}.used`, 'utf8'));
    assert.equal(realpathSync(note.file), realpathSync(footage));
    assert.deepEqual({ ...note, file: '' }, { v: 3, file: '', id: `${was.dev}:${was.ino}`, size: was.size, mtimeMs: Math.round(was.mtimeMs) });

    /* the footage is made again in place: its proxy is another, and the one before can't be used again */
    shoot(2);
    const second = await made();
    assert.notEqual(second, first);
    const bytes = statSync(first).size;
    assert.deepEqual(await sweepProxies(root, { force: true }), { files: 0, bytes: 0 }, 'not the day it was last used');
    assert.deepEqual(await sweepProxies(root, { force: true, now: Date.now() + 2 * DAY }), { files: 1, bytes });
    assert.equal(existsSync(`${first}.used`), false);
    assert.deepEqual(kept(), [second.split(/[\\/]/).pop()]);
    assert.equal(readyProxy(root, 'assets/big.mp4', 540), second);

    /* its footage gone (a disk not plugged in, for all a sweep knows), it is kept for its month, no longer */
    rmSync(footage);
    assert.equal((await sweepProxies(root, { force: true, now: Date.now() + 20 * DAY })).files, 0);
    assert.equal((await sweepProxies(root, { force: true, now: Date.now() + 32 * DAY })).files, 1);
    assert.deepEqual(kept(), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a proxy keeps each frame at its time when the footage\'s frames are not on its frame rate\'s grid (30.3 a second, as screen recordings are)', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-proxies-vfr-'));
  try {
    mkdirSync(join(root, 'assets'));
    const footage = join(root, 'assets', 'big.mp4');
    /* past 1080p, its frames 32 and 34 ms apart in turn, said to be 30 a second */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=2560x1440:rate=1000/33', '-t', '2', '-vf', 'settb=1/30000,setpts=PTS+if(mod(N\\,2)\\,30\\,0)',
      '-fps_mode', 'passthrough', '-enc_time_base', '1/30000', '-pix_fmt', 'yuv420p', '-video_track_timescale', '30000', footage]);
    for (const end = Date.now() + 60_000; (await ensureProxies(root, ['assets/big.mp4'], 540))['assets/big.mp4']?.state !== 'ready' && Date.now() < end;) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const times = (/** @type {string} */ file) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file]).toString().trim().split('\n').map(Number).sort((x, y) => x - y);
    assert.deepEqual(times(/** @type {string} */ (readyProxy(root, 'assets/big.mp4', 540))), times(footage));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a long video the film plays parts of gets a proxy of those parts, each frame where it is in the file, given only for a part it holds', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 240_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-proxies-parts-'));
  const DAY = 864e5;
  try {
    mkdirSync(join(root, 'assets'));
    const footage = join(root, 'assets', 'long.mp4');
    /* eleven minutes, a key frame every 10 s (slow to scrub), at 30.3 frames a second as a screen recording is */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=1000/33', '-t', '660', '-c:v', 'libx264', '-preset', 'ultrafast',
      '-g', '300', '-keyint_min', '300', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', '30000', footage]);
    const ready = async (/** @type {Map<string, [number, number][] | null>} */ played) => {
      let states = await ensureProxies(root, ['assets/long.mp4'], 360, { played });
      for (const end = Date.now() + 120_000; states['assets/long.mp4']?.state !== 'ready' && Date.now() < end;) {
        await new Promise((r) => setTimeout(r, 100));
        states = await ensureProxies(root, ['assets/long.mp4'], 360, { played });
      }
      return states['assets/long.mp4']?.state;
    };
    assert.equal(await ready(new Map([['assets/long.mp4', [[100, 102], [400.05, 401.5]]]])), 'ready');
    assert.equal(readyProxy(root, 'assets/long.mp4', 360), null, 'none of all of it');
    const first = /** @type {string} */ (partsProxy(root, 'assets/long.mp4', 360, 100, 102));
    assert.match(first, /-p[0-9a-f]{8}\.mp4$/);
    assert.equal(partsProxy(root, 'assets/long.mp4', 360, 400.05, 401.5), first);
    assert.equal(partsProxy(root, 'assets/long.mp4', 360, 200, 201), null, 'not for a part it does not hold');
    assert.equal(partsProxy(root, 'assets/long.mp4', 360, 101, 105), null, 'nor for one that runs past it');
    const times = (/** @type {string} */ file) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file]).toString().trim().split('\n').map(Number).sort((x, y) => x - y);
    const inParts = (/** @type {number[]} */ all) => all.filter((t) => (t >= 99 && t < 103) || (t >= 399.05 && t < 402.5));
    assert.deepEqual(inParts(times(first)), inParts(times(footage)), 'its frames where they are in the file');
    assert.equal(times(first).at(-1), times(footage).at(-1), 'as long as the file');
    const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,height,has_b_frames', '-of', 'json', first]).toString()).streams;
    assert.deepEqual(info.map((/** @type {any} */ st) => [st.codec_type, st.height, st.has_b_frames]), [['video', 360, 0]], 'its picture alone, at the proxies\' size');
    /* the film plays another part: a proxy of the parts it plays now */
    assert.equal(await ready(new Map([['assets/long.mp4', [[200, 201]]]])), 'ready');
    const second = /** @type {string} */ (partsProxy(root, 'assets/long.mp4', 360, 200, 201));
    assert.ok(second && second !== first);
    /* a film that plays all of it (a clip with no end), or more than a proxy of parts would hold: a proxy of all of it */
    assert.ok(['waiting', 'making'].includes(/** @type {string} */ ((await ensureProxies(root, ['assets/long.mp4'], 360, { played: new Map([['assets/long.mp4', null]]) }))['assets/long.mp4']?.state)));
    await ensureProxies(root, ['assets/long.mp4'], 360, { on: false });
    /* each goes once a day passes unused */
    const swept = await sweepProxies(root, { force: true, now: Date.now() + 2 * DAY });
    assert.equal(swept.files, 2);
    assert.equal(partsProxy(root, 'assets/long.mp4', 360, 200, 201), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('renameWithRetry retries transient Windows file locks, fails fast on other errors, and honors AbortSignal', async () => {
  let attempts = 0;
  await renameWithRetry('part.mp4', 'out.mp4', undefined, {
    delayMs: 1,
    rename: () => {
      attempts += 1;
      if (attempts < 3) {
        const err = /** @type {NodeJS.ErrnoException} */ (new Error('locked'));
        err.code = attempts === 1 ? 'EPERM' : 'EBUSY';
        throw err;
      }
    },
  });
  assert.equal(attempts, 3, 'succeeds after transient EPERM and EBUSY locks');

  let enoentAttempts = 0;
  await assert.rejects(renameWithRetry('missing.mp4', 'out.mp4', undefined, {
    delayMs: 1,
    rename: () => {
      enoentAttempts += 1;
      const err = /** @type {NodeJS.ErrnoException} */ (new Error('missing'));
      err.code = 'ENOENT';
      throw err;
    },
  }), { code: 'ENOENT' });
  assert.equal(enoentAttempts, 1, 'does not retry non-lock errors');

  const stop = new AbortController();
  let abortAttempts = 0;
  await assert.rejects(renameWithRetry('part.mp4', 'out.mp4', stop.signal, {
    delayMs: 1,
    rename: () => {
      abortAttempts += 1;
      stop.abort(new Error('cancelled'));
      const err = /** @type {NodeJS.ErrnoException} */ (new Error('locked'));
      err.code = 'EACCES';
      throw err;
    },
  }), /cancelled/);
  assert.equal(abortAttempts, 1, 'stops retrying once aborted');
});
