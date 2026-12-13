import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { FilmPage, launch, serve } from '../../plugins/film/lib/host.mjs';
import { render } from '../../plugins/film/lib/render.mjs';
import { signature } from '../../plugins/film/lib/render-resume.mjs';
import { asIsColors, asIsCopies, copyNeed, firstFrame, gradedCopies, gradedCopy, gradeKey, gradeRange, guessedColors, hasAlpha, keyFrameGap, lateMatrixCopy, madeCopy, partialCopy, partsOf, playedAsIs, seekableCopies, shownAsIs, slowSeeking, sweepSeek, writeParts } from '../../packages/openfilm/src/seekable.mjs';
import { hash } from '../../plugins/film/lib/shared.mjs';
import { look } from '../../plugins/film/lib/look.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 };

/* On CI's virtual Macs the media engine (VideoToolbox) at times hangs for good, and every ffmpeg and browser test after
   it hangs with it until the job's limit. There these copies are made on the processor: an ffmpeg that refuses the
   engine stands in front of the real one. The engine's own path is still tested where it can hang (the test below). */
if (process.platform === 'darwin' && process.env.CI && hasFfmpeg) {
  const bin = mkdtempSync(join(tmpdir(), 'of-no-engine-'));
  const real = execFileSync('sh', ['-c', 'command -v ffmpeg']).toString().trim();
  writeFileSync(join(bin, 'ffmpeg'), `#!/bin/sh\ncase " $* " in *videotoolbox*) exit 1;; esac\nexec '${real}' "$@"\n`);
  chmodSync(join(bin, 'ffmpeg'), 0o755);
  process.env.PATH = `${bin}:${process.env.PATH}`;
}

/** 4 s at 30 fps with a key frame every `gop` frames. */
const clip = (file, gop) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-t', '4',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-g', String(gop), '-keyint_min', String(gop), '-sc_threshold', '0', '-pix_fmt', 'yuv420p', file]);
/** The codecs of a file's sound streams, as ffprobe names them: '' when it has none. */
const soundStreams = (file) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file]).toString().trim();
/** What a seek folder holds but the notes of its copies' use and of its last sweep (cache-sweep.mjs). */
const kept = (seek) => readdirSync(seek).filter((f) => !f.endsWith('.used') && f !== '.swept');
/** A copy a render's browser is given on a Mac to show footage as it is (asIsCopies), beside the copies it is of. */
const asIsCopy = (/** @type {string} */ name) => /-srgb\.mp4$/.test(name);
/** A video's frame times, as its packets give them. */
const times = (file) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file]).toString().trim().split('\n').map(Number).sort((a, b) => a - b);

test('a cancelled video probe preserves the abort reason while an unreadable file returns no facts', async () => {
  const file = join(tmpdir(), `of-missing-${process.pid}.mp4`);
  const signal = AbortSignal.abort(new Error('export cancelled'));
  for (const ask of [() => copyNeed(file, { signal }), () => slowSeeking(file, { signal }), () => keyFrameGap(file, signal)]) {
    await assert.rejects(ask(), error => error === signal.reason);
  }
  const active = new AbortController().signal;
  assert.equal(await copyNeed(file, { signal: active }), null);
  assert.equal(await slowSeeking(file, { signal: active }), null);
  assert.equal(await keyFrameGap(file, active), null);
});

test('a video with key frames far apart gets a copy with the same frames at the same times; one that seeks fast does not', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-'));
  try {
    clip(join(dir, 'slow.mp4'), 120);
    clip(join(dir, 'fast.mp4'), 5);
    assert.ok(await slowSeeking(join(dir, 'slow.mp4')), 'a key frame every 4 s');
    assert.equal(await slowSeeking(join(dir, 'fast.mp4')), null, 'six a second');
    const copies = await seekableCopies([join(dir, 'slow.mp4'), join(dir, 'fast.mp4')], dir);
    assert.deepEqual([...copies.keys()], [join(dir, 'slow.mp4')]);
    const copy = /** @type {string} */ (copies.get(join(dir, 'slow.mp4')));
    assert.deepEqual(times(copy), times(join(dir, 'slow.mp4')));
    assert.equal(await slowSeeking(copy), null, 'the copy seeks fast');
    /* kept: the next render finds it */
    const again = await seekableCopies([join(dir, 'slow.mp4')], dir);
    assert.equal(again.get(join(dir, 'slow.mp4')), copy);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a master export\'s copy is kept apart from the preview\'s, with the same frames at the same times', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-'));
  try {
    clip(join(dir, 'slow.mp4'), 120);
    const file = join(dir, 'slow.mp4');
    const fine = /** @type {string} */ ((await seekableCopies([file], dir, { fine: true })).get(file));
    assert.match(fine, /-fine\.mp4$/);
    assert.deepEqual(times(fine), times(file));
    assert.equal(await slowSeeking(fine), null, 'the copy seeks fast');
    /* the preview neither finds nor uses it: its own copy is another file */
    assert.equal(madeCopy(file, dir), null);
    const preview = /** @type {string} */ ((await seekableCopies([file], dir)).get(file));
    assert.notEqual(preview, fine);
    assert.equal((await seekableCopies([file], dir, { fine: true })).get(file), fine, 'kept for the next master export');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* Add a QuickTime clean aperture to the first video sample description of a test MOV. The moov in the test
   file follows mdat, so inserting the extra box does not move the media or change its chunk offsets. */
function writeAperture(file, out, width, height) {
  const movie = readFileSync(file);
  let begin = 0, end = movie.length;
  const parents = [];
  for (const name of ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd', 'avc1']) {
    while (begin + 8 <= end && movie.toString('ascii', begin + 4, begin + 8) !== name) {
      const size = movie.readUInt32BE(begin);
      assert.ok(size >= 8);
      begin += size;
    }
    assert.ok(begin + 8 <= end, name);
    parents.push(begin);
    end = begin + movie.readUInt32BE(begin);
    begin += name === 'stsd' ? 16 : 8;
  }
  const clap = Buffer.alloc(40);
  clap.writeUInt32BE(clap.length, 0);
  clap.write('clap', 4);
  [width, 1, height, 1, 0, 1, 0, 1].forEach((value, i) => clap.writeUInt32BE(value, 8 + i * 4));
  for (const offset of parents) movie.writeUInt32BE(movie.readUInt32BE(offset) + clap.length, offset);
  writeFileSync(out, Buffer.concat([movie.subarray(0, end), clap, movie.subarray(end)]));
}

test('a Mac browser copy applies a QuickTime clean aperture once before rotation and preserves display aspect', {
  skip: !hasFfmpeg || process.platform !== 'darwin',
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-aperture-'));
  try {
    const plain = join(dir, 'plain.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=12', '-frames:v', '6',
      '-vf', 'setsar=2/1', '-c:v', 'libx264', plain]);
    for (const angle of [0, 90]) {
      const original = join(dir, `rot-${angle}.mov`);
      execFileSync('ffmpeg', ['-v', 'error', '-display_rotation', String(angle), '-itsoffset', angle ? '0.5' : '0', '-i', plain, '-c', 'copy', original]);
      const full = join(dir, `full-${angle}.mov`), cropped = join(dir, `crop-${angle}.mov`);
      writeAperture(original, full, 320, 180);
      writeAperture(original, cropped, 280, 150);
      const options = { plays: async () => true, slow: false, fine: true };
      assert.equal(await copyNeed(full, options), null, 'a full aperture needs no extra copy');
      const copy = (await seekableCopies([cropped], dir, options)).get(cropped);
      assert.ok(copy);
      const facts = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=width,height,sample_aspect_ratio:stream_side_data=side_data_type', '-of', 'json', copy], { encoding: 'utf8' })).streams[0];
      assert.deepEqual([facts.width, facts.height, facts.sample_aspect_ratio], angle ? [150, 280, '1:2'] : [280, 150, '2:1']);
      assert.ok(!facts.side_data_list?.some((side) => ['Frame Cropping', 'Display Matrix'].includes(side.side_data_type)));
      assert.deepEqual(times(copy), times(cropped));
      if (angle) {
        /* Reuse an early cache whose copy was written from zero. The next request must restore the original clock. */
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', cropped, '-map', '0:v:0', '-c:v', 'libx264', copy]);
        assert.notDeepEqual(times(copy), times(cropped));
        assert.equal((await seekableCopies([cropped], dir, options)).get(cropped), copy);
        assert.deepEqual(times(copy), times(cropped));
      }
      const pixels = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v:0', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
      const source = pixels(cropped), decoded = pixels(copy);
      assert.equal(decoded.length, source.length);
      const meanError = decoded.reduce((sum, value, index) => sum + Math.abs(value - source[index]), 0) / decoded.length;
      assert.ok(meanError < 3, `wrong aperture/rotation pixels: ${meanError}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an alpha is seen in a pixel format, beside a VP9\'s picture, and as an HEVC\'s second layer', () => {
  /* as ffprobe 8.1 tells them */
  assert.equal(hasAlpha({ pix_fmt: 'yuva444p12le' }), true, 'ProRes 4444');
  assert.equal(hasAlpha({ pix_fmt: 'argb' }), true, 'QuickTime Animation');
  assert.equal(hasAlpha({ pix_fmt: 'yuv420p', tags: { alpha_mode: '1' } }), true, 'VP9 with its alpha');
  assert.equal(hasAlpha({ pix_fmt: 'yuv420p', tags: { ALPHA_MODE: '1' } }), true, 'a remuxed WebM writes the tag in capitals (#603)');
  assert.equal(hasAlpha({ pix_fmt: 'yuv420p', tags: { ALPHA_MODE: '0' } }), false, 'a tag that says no alpha');
  assert.equal(hasAlpha({ pix_fmt: 'yuv420p', view_ids_available: '0,0', tags: {} }), true, "Apple's HEVC with alpha");
  assert.equal(hasAlpha({ pix_fmt: 'yuv420p', view_ids_available: '', tags: {} }), false, 'HEVC without');
  assert.equal(hasAlpha({ pix_fmt: 'yuv420p' }), false, 'an older ffprobe, H.264');
});

test('a VP9 with an alpha and key frames far apart keeps its alpha: it gets no copy, which would be H.264, without it', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-alpha-'));
  try {
    /* 4 s, one key frame: as an animation exported with its alpha (WebM, libvpx-vp9) usually is */
    const webm = (name, format) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=red@0.5:size=320x180:rate=30,format=${format}`, '-t', '4',
      '-c:v', 'libvpx-vp9', '-pix_fmt', format === 'rgba' ? 'yuva420p' : 'yuv420p', '-g', '120', '-deadline', 'realtime', '-cpu-used', '8', join(dir, name)]);
    webm('alpha.webm', 'rgba');
    webm('opaque.webm', 'yuv420p');
    assert.equal(await slowSeeking(join(dir, 'alpha.webm')), null);
    assert.ok(await slowSeeking(join(dir, 'opaque.webm')), 'the same without an alpha seeks slowly');
    assert.equal(await copyNeed(join(dir, 'alpha.webm'), { plays: async () => true }), null);
    const copies = await seekableCopies([join(dir, 'alpha.webm'), join(dir, 'opaque.webm')], dir, { plays: async () => true });
    assert.deepEqual([...copies.keys()], [join(dir, 'opaque.webm')]);
    assert.equal(madeCopy(join(dir, 'alpha.webm'), dir), null, 'a page asking for it is served it as it is');
    /* remuxed, as most tools' exports are: the tag is now ALPHA_MODE, and ffprobe gives the key as the file has it (#603) */
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(dir, 'alpha.webm'), '-c', 'copy', join(dir, 'remuxed.webm')]);
    const tags = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream_tags=alpha_mode', '-of', 'json', join(dir, 'remuxed.webm')]).toString()).streams[0].tags;
    assert.deepEqual(tags, { ALPHA_MODE: '1' }, 'the remux this test is about');
    assert.equal(await slowSeeking(join(dir, 'remuxed.webm')), null);
    assert.equal(await copyNeed(join(dir, 'remuxed.webm'), { plays: async () => true }), null);
    assert.equal((await seekableCopies([join(dir, 'remuxed.webm')], dir, { plays: async () => true })).size, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a render serves the film\'s slow-seeking videos as their copies', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-render-'));
  try {
    clip(join(dir, 'a.mp4'), 120);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', at: 0, time: [0, 3] }] }] }));
    /* drawn in the browser: footage that is the film's whole picture is read straight from its file where it can be,
       and needs no copy (direct.mjs) */
    const done = await render([dir], { out: join(dir, 'out.mp4'), workers: 2, silent: true, straight: false, onProgress() {} });
    assert.ok(existsSync(done.out));
    const made = readdirSync(join(dir, '.openfilm/cache/seek')).filter((f) => f.endsWith('.mp4') && !f.includes('.part'));
    assert.equal(made.filter((f) => !asIsCopy(f)).length, 1);
    /* on a Mac its browser is given that copy as one it shows as it is */
    assert.equal(made.filter(asIsCopy).length, process.platform === 'darwin' ? 1 : 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a video whose frames are not on its frame rate\'s grid (30.3 a second, as screen and meeting recordings are) keeps every frame at its time in its copies', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-vfr-'));
  try {
    const file = join(dir, 'vfr.mp4');
    /* frames 32 and 34 ms apart in turn, said to be 30 a second: on the encoder's grid of 1/30 s nearly every one moved */
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=1000/33', '-t', '6', '-vf', 'settb=1/30000,setpts=PTS+if(mod(N\\,2)\\,30\\,0)',
      '-fps_mode', 'passthrough', '-enc_time_base', '1/30000', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '120', '-keyint_min', '120', '-sc_threshold', '0',
      '-pix_fmt', 'yuv420p', '-video_track_timescale', '30000', file]);
    assert.equal(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate', '-of', 'csv=p=0', file]).toString().trim(), '30/1');
    for (const fine of [false, true]) {
      const copy = /** @type {string} */ ((await seekableCopies([file], dir, { fine })).get(file));
      assert.deepEqual(times(copy), times(file), fine ? 'the master export\'s copy' : 'the preview\'s copy');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('short Mac edits over a minutes-long long-GOP recording reuse only the source windows they play', {
  ...ffmpeg, skip: process.platform !== 'darwin' || !hasFfmpeg,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-sparse-edit-'));
  try {
    const file = join(dir, 'camera.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=96x64:r=10', '-t', '100',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', file]);
    const sparse = /** @type {[number, number][]} */ ([[6.1, 7.3], [66.1, 69], [98.75, 100]]);
    const need = await copyNeed(file, { played: sparse });
    assert.deepEqual(need?.parts, [[5.1, 8.3], [65.1, 70], [97.75, 100]]);
    for (const played of [[], [[5, 85]], Array.from({ length: 9 }, (_, i) => [i * 10 + 1, i * 10 + 2])]) {
      assert.equal((await copyNeed(file, { played: /** @type {[number, number][]} */ (played) }))?.parts, undefined);
    }
    const delayed = join(dir, 'delayed.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-itsoffset', '0.7', '-i', file, '-c', 'copy', delayed]);
    assert.equal((await copyNeed(delayed, { played: sparse }))?.parts, undefined, 'retain the whole-copy path for a delayed video clock');
    const audioTail = join(dir, 'audio-tail.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono',
      '-map', '0:v', '-map', '1:a', '-t', '101', '-c:v', 'copy', '-c:a', 'aac', audioTail]);
    assert.equal((await copyNeed(audioTail, { played: sparse }))?.parts, undefined, 'container time extends past the last picture');
    const held = join(dir, 'held.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=96x64:r=10', '-t', '100',
      '-vf', "select='lt(t,1)+between(t,55,66)+gte(t,96)'", '-fps_mode', 'passthrough',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', held]);
    assert.equal((await copyNeed(held, { played: [[80.5, 82.6]] }))?.parts, undefined,
      'at 81 s the original holds its picture from 66 s, outside the copied margin');
    const options = { played: new Map([[file, sparse]]) };
    const thin = (await seekableCopies([file], dir, options)).get(file);
    assert.ok(thin && partialCopy(thin));
    const copies = new Map([[file, thin]]);
    const filmOnly = await asIsCopies([file], dir, { copies, ...options, filmOnly: true });
    assert.deepEqual([...filmOnly.keys()], [thin]);
    const pageOriginals = new Set();
    const deferred = await asIsCopies([file], dir, { copies, ...options, pageOriginals });
    assert.deepEqual([...pageOriginals], [file]);
    assert.deepEqual(deferred, filmOnly);
    const page = await asIsCopies([file], dir);
    const withPage = await asIsCopies([file], dir, { copies, ...options });
    assert.ok(page.has(file));
    assert.equal(page.get(file), withPage.get(file), 'a child gets the full original with the same transfer');
    assert.ok(withPage.has(file) && withPage.get(thin) === filmOnly.get(thin));
    const playedTimes = (/** @type {string} */ path) => times(path).filter(t => sparse.some(([a, b]) => t >= a && t < b));
    assert.deepEqual(playedTimes(thin), playedTimes(file), 'no source clock changes at a cut or at the end');
    assert.equal(times(thin).at(-1), times(file).at(-1));
    assert.equal(madeCopy(file, dir), null);
    assert.equal((await seekableCopies([file], dir, options)).get(file), thin);
    const changed = (await seekableCopies([file], dir, { played: new Map([[file, [[40, 41]]]]) })).get(file);
    assert.ok(changed && partialCopy(changed) && changed !== thin);
    const full = (await seekableCopies([file], dir)).get(file);
    assert.ok(full && !partialCopy(full));
    assert.equal((await seekableCopies([file], dir, options)).get(file), full, 'a whole copy is reused when present');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a short Mac 1080p recording gets a partial copy only when the edit and required ends stay sparse', {
  ...ffmpeg, skip: process.platform !== 'darwin' || !hasFfmpeg,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-short-edit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'camera.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=1920x1080:r=30:d=20',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '150', '-keyint_min', '150', '-sc_threshold', '0', file]);
  const whole = await copyNeed(file);
  assert.equal(whole?.why, 'slow');
  assert.deepEqual(await copyNeed(file, { played: [[3, 17]] }), whole, 'a dense edit keeps the reusable copy');
  // Eight seconds with margins become eleven when the short gaps to the start and tail are joined.
  assert.deepEqual(await copyNeed(file, { played: [[2.5, 4.5], [15.5, 17.5]] }), whole);
  assert.deepEqual((await copyNeed(file, { played: [[16, 17.5]] }))?.parts, [[15, 18.5]],
    'counting the tail does not change the requested interval');
  const shorter = join(dir, 'shorter.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-t', '11', '-c', 'copy', shorter]);
  assert.deepEqual(await copyNeed(shorter, { played: [[5, 6]] }), await copyNeed(shorter),
    'keeping the ends leaves only 7.6 seconds of HD frames to save');

  const played = /** @type {[number, number][]} */ ([[9.5, 10.5]]);
  assert.deepEqual((await copyNeed(file, { played }))?.parts, [[8.5, 11.5]]);
  const copy = (await seekableCopies([file], dir, { played: new Map([[file, played]]) })).get(file);
  assert.ok(copy && partialCopy(copy));
  assert.deepEqual(times(copy), times(file).filter(t => t < 0.1 || (t >= 8.5 && t < 11.5) || t >= 19.7),
    'only the retained ends and the padded cut, at their original frame times');
});

test('Mac sparse proxies preserve the clock when a flat opening produces a tiny TS segment', {
  ...ffmpeg, skip: process.platform !== 'darwin' || !hasFfmpeg,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-flat #1-'));
  const before = process.env.TMPDIR;
  process.env.TMPDIR = dir;
  try {
    const file = join(dir, 'input.mov'), out = join(dir, 'proxy.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=256x144:r=24:d=12',
      '-c:v', 'libx264', '-g', '240', '-pix_fmt', 'yuv420p', file]);
    let tiny = false;
    await writeParts(file, out, {
      parts: [[4, 7]], seconds: 12, together: 1,
      coding: ['-c:v', 'libx264', '-preset', 'superfast', '-crf', '16', '-g', '6', '-pix_fmt', 'yuv420p'],
      async encode(input, coding, target, cwd) {
        execFileSync('ffmpeg', ['-v', 'error', ...input, '-map', '0:v:0',
          ...(coding[0] === '-c' ? [] : ['-fps_mode', 'passthrough', '-enc_time_base', 'demux']), ...coding, target], { cwd });
        if (target.endsWith('.ts') && statSync(target).size < 2048) tiny = true;
      },
    });
    assert.ok(tiny);
    const times = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', out])
      .toString().trim().split('\n').map((s) => Math.round(Number(s) * 24));
    assert.deepEqual(times, [0, 1, 2, ...Array.from({ length: 72 }, (_, i) => i + 96), 281, 282, 283, 284, 285, 286, 287]);
  } finally {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a long video that seeks slowly gets a copy of the parts the film plays, its frames at their times, which the preview never plays', { ...ffmpeg, timeout: 240_000 }, async () => {
  assert.deepEqual(partsOf([[100, 101], [102.5, 103], [400, 401]], 600), [[99, 104], [399, 402]], 'a second either side, those near joined');
  assert.deepEqual(partsOf([[0.4, 2]], 2.5), [[0, 2.5]], 'within the video');
  assert.equal(partsOf([]), null);
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-long-'));
  try {
    const file = join(dir, 'long.mp4');
    /* eleven minutes, a key frame every 5 s: too long to copy whole */
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=64x36:rate=10', '-t', '660', '-c:v', 'libx264', '-preset', 'ultrafast',
      '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', file]);
    assert.equal(await slowSeeking(file), null, 'no copy of all of it');
    assert.equal((await seekableCopies([file], dir)).size, 0, 'nor without the parts played');
    for (const fine of [false, true]) {
      const played = new Map([[file, /** @type {[number, number][]} */ ([[100, 102], [400.05, 401.5]])]]);
      const copy = /** @type {string} */ ((await seekableCopies([file], dir, { fine, played })).get(file));
      assert.match(copy, fine ? /-p[0-9a-f]{8}-fine\.mp4$/ : /-p[0-9a-f]{8}\.mp4$/);
      const inParts = (/** @type {number[]} */ all) => all.filter((t) => (t >= 99 && t < 103) || (t >= 399.05 && t < 402.5));
      assert.deepEqual(inParts(times(copy)), inParts(times(file)), 'the parts\' frames where they are in the file');
      assert.equal(times(copy).at(-1), times(file).at(-1), 'its last frame the file\'s: as long as the file');
      assert.ok(times(copy).length < 120, 'its parts alone, and the file\'s first and last moments');
      assert.equal(await slowSeeking(copy), null, 'the copy seeks fast');
      /* B-frames, their order put back across the parts' joins, kept the browser waiting seconds a frame */
      assert.equal(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=has_b_frames', '-of', 'csv=p=0', copy]).toString().trim(), '0');
      assert.equal((await seekableCopies([file], dir, { fine, played })).get(file), copy, 'found by the next render of those parts');
    }
    assert.equal(madeCopy(file, dir), null, 'the preview finds none');
    /* other parts: another copy */
    const other = (await seekableCopies([file], dir, { played: new Map([[file, /** @type {[number, number][]} */ ([[200, 201]])]]) })).get(file);
    assert.ok(other && !other.endsWith('-fine.mp4') && kept(join(dir, '.openfilm/cache/seek')).filter((f) => /-p[0-9a-f]{8}/.test(f)).length === 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a render of a film that plays parts of a long video draws from a copy of those parts the frames the video itself gives', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-long-render-'));
  try {
    /* in High, as footage is: Chromium on a Mac shows a Baseline stream's colors otherwise (by several levels), so a
       copy (High) would not be compared with its own picture */
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=1000/33', '-t', '620', '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high',
      '-g', '150', '-keyint_min', '150', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', '30000', join(dir, 'long.mp4')]);
    /* and a page in the film that plays the same file at its own times, none of them in the film's parts */
    writeFileSync(join(dir, 'page.html'), '<!doctype html><body style="margin:0;background:#000"><video id="v" src="long.mp4" muted preload="auto" style="display:block;width:160px;height:90px"></video><script>'
      + 'const v = document.getElementById("v"); window.film = { duration: 4, width: 160, height: 90, ready: new Promise((r) => (v.readyState >= 2 ? r() : v.addEventListener("loadeddata", r, { once: true }))),'
      + ' frame(t) { v.currentTime = 200 + t; } };</script>');
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'p', src: 'page.html', at: 0, time: [0, 3.4], box: { x: 160, y: 90, w: 160, h: 90 } }] },
      { clips: [{ id: 'a', src: 'long.mp4', at: 0, time: [300.2, 302.2] }, { id: 'b', src: 'long.mp4', at: 2, time: [500.5, 502.5], speed: 1.4 }] },
    ] }));
    const frames = (/** @type {string} */ out) => execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
    /* lossless, so a part of the picture is not changed by what its encoder makes of the rest */
    const quiet = { workers: 1, silent: true, straight: false, compose: false, fps: 30, onProgress() {},
      format: { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0'], pix: 'format=yuv420p' } };
    const plain = await render([dir], { ...quiet, out: join(dir, 'plain.mp4'), seekable: false });
    const b = frames(plain.out), size = 320 * 180;
    /* the preview's kind of copy (on the chip where there is one) and a master export's (on the processor) */
    for (const fine of [false, true]) {
      const copied = await render([dir], { ...quiet, fine, out: join(dir, `copied${fine ? '-fine' : ''}.mp4`) });
      assert.equal(kept(join(dir, '.openfilm/cache/seek')).filter((f) => (fine ? /-p[0-9a-f]{8}-fine\.mp4$/ : /-p[0-9a-f]{8}\.mp4$/).test(f)).length, 1, 'a copy of the parts');
      const a = frames(copied.out);
      assert.equal(a.length, b.length);
      /* each frame the one the video gives there: a frame off (the test picture moves every frame) is far further.
         A master's copy (x264, near lossless) of this test picture is shown a few levels off by Chromium on a Mac, as
         its copy of a whole video is (not of footage): its frames are told by the nearest */
      const apart = (/** @type {number} */ f, /** @type {number} */ g) => {
        let sum = 0;
        for (let i = 0; i < size; i++) sum += Math.abs(a[f * size + i] - b[g * size + i]);
        return sum / size;
      };
      const frameCount = a.length / size;
      for (let f = 0; f < frameCount; f++) {
        const own = apart(f, f);
        assert.ok(own < (fine ? 15 : 2), `${fine ? 'master: ' : ''}frame ${f}: ${own.toFixed(2)} levels apart`);
        for (const g of [f - 1, f + 1]) if (g >= 0 && g < frameCount && apart(f, g) > 0) assert.ok(apart(f, g) > own, `${fine ? 'master: ' : ''}frame ${f} is nearer frame ${g}`);
      }
    }
    /* the film is served the copy: one made negative (its frames at the same times) is what the next render shows */
    const seek = join(dir, '.openfilm/cache/seek');
    const copy = join(seek, /** @type {string} */ (kept(seek).find((f) => /-p[0-9a-f]{8}\.mp4$/.test(f))));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', copy, '-vf', 'negate', '-fps_mode', 'passthrough', '-enc_time_base', 'demux', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '8', join(dir, 'negative.mp4')]);
    execFileSync('mv', [join(dir, 'negative.mp4'), copy]);
    const negative = frames((await render([dir], { ...quiet, out: join(dir, 'negative.mp4') })).out);
    /* the film's own clips from it; the page's video from the file, which has the page's times */
    let film = 0, page = 0, filmPixels = 0, pagePixels = 0;
    for (let i = 0; i < negative.length; i++) {
      const x = i % 320, y = Math.floor(i / 320) % 180;
      /* the page's box, inside its edges (where the film's clip under it shows through a little) */
      if (x >= 162 && y >= 92 && x < 318 && y < 178) { page += Math.abs(negative[i] - b[i]); pagePixels++; } else if (x < 158 || y < 88) { film += Math.abs(negative[i] - b[i]); filmPixels++; }
    }
    assert.ok(film / filmPixels > 40, `the film's clips drawn from the copy: ${(film / filmPixels).toFixed(1)} levels from the file's frames`);
    assert.ok(page / pagePixels < 2, `the page's video from the file: ${(page / pagePixels).toFixed(1)} levels apart`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('footage the browser plays the sound of but shows no picture of, ProRes with sound, gets a copy it plays', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-nopic-'));
  const site = await serve(dir);
  const browser = await launch();
  try {
    /* ProRes with AAC sound, as cameras record it: the browser plays the sound, shows no picture and reports no error */
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-t', '1', '-c:v', 'prores_ks', '-profile:v', '3', '-c:a', 'aac', '-shortest', join(dir, 'prores-sound.mov')]);
    clip(join(dir, 'fast.mp4'), 5);
    const page = await browser.newPage();
    const plays = (file) => page.evaluate(firstFrame, `${site.url}/${relative(dir, file).split(sep).map(encodeURIComponent).join('/')}`);
    assert.equal(await plays(join(dir, 'prores-sound.mov')), false, 'a file it shows no picture of is not playable');
    assert.equal(await plays(join(dir, 'fast.mp4')), true, 'a video with a picture plays');
    /* asked as a render asks it: only the footage without a picture needs a copy */
    const copies = await seekableCopies([join(dir, 'prores-sound.mov'), join(dir, 'fast.mp4')], dir, { plays, slow: false });
    assert.deepEqual([...copies.keys()], [join(dir, 'prores-sound.mov')]);
    const copy = /** @type {string} */ (copies.get(join(dir, 'prores-sound.mov')));
    assert.equal(await plays(copy), true, 'the copy plays');
    assert.deepEqual(times(copy), times(join(dir, 'prores-sound.mov')), 'the same frames at the same times');
    assert.equal(soundStreams(copy), '', 'the copy is the picture only: the sound is still mixed from the original');
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('footage the browser does not decode gets a copy it plays, with its alpha when it has one; footage it decodes is not asked about', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-unplayable-'));
  try {
    const make = (name, args) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', ...args, '-t', '1', join(dir, name)]);
    make('prores.mov', ['-i', 'testsrc2=size=320x180:rate=30', '-c:v', 'prores_ks', '-profile:v', '3']);
    make('alpha.mov', ['-i', 'color=c=red@0.5:size=320x180:rate=30,format=rgba', '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le']);
    clip(join(dir, 'fast.mp4'), 5);
    const asked = [];
    const plays = async (file) => { asked.push(file.split(/[\\/]/).pop()); return false; };
    assert.deepEqual(await copyNeed(join(dir, 'prores.mov'), { plays }), { why: 'unplayable', fps: 30, w: 320, h: 180, alpha: false });
    assert.equal((await copyNeed(join(dir, 'alpha.mov'), { plays }))?.alpha, true);
    assert.equal(await copyNeed(join(dir, 'fast.mp4'), { plays }), null, '8-bit H.264 plays anywhere');
    assert.deepEqual(asked, ['prores.mov', 'alpha.mov']);
    assert.equal(await copyNeed(join(dir, 'prores.mov'), { plays: async () => true }), null, 'a browser that decodes it needs no copy');
    const copies = await seekableCopies(['prores.mov', 'alpha.mov', 'fast.mp4'].map((n) => join(dir, n)), dir, { plays, slow: false });
    const prores = /** @type {string} */ (copies.get(join(dir, 'prores.mov')));
    const alpha = /** @type {string} */ (copies.get(join(dir, 'alpha.mov')));
    assert.ok(prores.endsWith('.mp4') && alpha.endsWith('.webm') && !copies.has(join(dir, 'fast.mp4')));
    assert.deepEqual(times(prores), times(join(dir, 'prores.mov')), 'the same frames at the same times');
    const probe = (file, entries) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', entries, '-of', 'csv=p=0', file]).toString().trim();
    assert.match(probe(prores, 'stream=codec_name,pix_fmt'), /^h264,(yuv420p|nv12)/);
    const kept = execFileSync('ffmpeg', ['-v', 'error', '-c:v', 'libvpx-vp9', '-i', alpha, '-frames:v', '1', '-vf', 'format=rgba', '-f', 'rawvideo', '-']).filter((_, i) => i % 4 === 3);
    assert.ok(kept.every((a) => Math.abs(a - 128) <= 3), `the alpha kept: ${kept[0]}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a render shows ProRes footage, which no browser decodes, through its copy', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-prores-render-'));
  try {
    /* ProRes with the sound a camera records with it: a browser plays the sound, shows no picture and reports no error */
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2060c0:size=320x180:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-t', '1', '-c:v', 'prores_ks', '-profile:v', '3', '-c:a', 'aac', '-shortest', join(dir, 'a.mov')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 180, h: 320 }, tracks: [{ clips: [{ id: 'v', src: 'a.mov', box: { x: 10, y: 20, w: 160 }, at: 0, time: [0, 1] }] }] }));
    /* A width of 160 on this portrait stage gives the 16:9 footage a height of 90. */
    const started = Date.now();
    const done = await render([dir, '0-0.5'], { out: join(dir, 'out.mp4'), workers: 1, silent: true, onProgress() {} });
    assert.ok(Date.now() - started < 60_000, 'no frame waits on a video that never shows');
    const [made] = readdirSync(join(dir, '.openfilm/cache/seek')).filter((f) => f.endsWith('.mp4') && !f.includes('.part') && !asIsCopy(f));
    assert.ok(made, 'the footage is drawn through its copy');
    assert.equal(soundStreams(join(dir, '.openfilm/cache/seek', made)), '', 'the copy is the picture only');
    const [r, g, b] = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.2', '-i', done.out, '-frames:v', '1', '-vf', 'crop=4:4:90:40,format=rgb24', '-f', 'rawvideo', '-']);
    assert.ok(Math.abs(r - 0x20) < 16 && Math.abs(g - 0x60) < 16 && Math.abs(b - 0xc0) < 16, `the footage's colour: ${r},${g},${b}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('footage too big for H.264 that the browser does not decode gets a copy scaled down to fit, and a render shows it', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-big-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2060c0:size=4400x2400:rate=10', '-t', '1', '-c:v', 'prores_ks', '-profile:v', '0', join(dir, 'a.mov')]);
    assert.deepEqual(await copyNeed(join(dir, 'a.mov'), { plays: async () => false }), { why: 'unplayable', fps: 10, w: 4096, h: 2234, alpha: false, scaled: true });
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mov', at: 0, time: [0, 1] }] }] }));
    const done = await render([dir, '0-0.5'], { out: join(dir, 'out.mp4'), workers: 1, silent: true, onProgress() {} });
    const copy = readdirSync(join(dir, '.openfilm/cache/seek')).filter((f) => f.endsWith('.mp4') && !asIsCopy(f));
    assert.equal(copy.length, 1);
    const size = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', join(dir, '.openfilm/cache/seek', copy[0])]).toString().trim();
    assert.equal(size, '4096,2234');
    const [r, g, b] = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.2', '-i', done.out, '-frames:v', '1', '-vf', 'crop=4:4:160:90,format=rgb24', '-f', 'rawvideo', '-']);
    assert.ok(Math.abs(r - 0x20) < 16 && Math.abs(g - 0x60) < 16 && Math.abs(b - 0xc0) < 16, `the footage's colour: ${r},${g},${b}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a copy that could not be made is said, and footage the browser does not decode then fails the render by its clip', {
  ...ffmpeg, skip: ffmpeg.skip || ((process.platform === 'win32' || process.getuid?.() === 0) && 'a folder it can\'t write to'),
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-uncopied-'));
  const seek = join(dir, '.openfilm', 'cache', 'seek');
  const error = console.error;
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2060c0:size=320x180:rate=30', '-t', '1', '-c:v', 'prores_ks', '-profile:v', '3', join(dir, 'a.mov')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mov', at: 0, time: [0, 1] }] }] }));
    /* the copy can't be written */
    mkdirSync(seek, { recursive: true });
    chmodSync(seek, 0o555);
    const said = [];
    console.error = (...args) => { said.push(args.join(' ')); };
    await assert.rejects(render([dir, '0-0.5'], { out: join(dir, 'out.mp4'), workers: 1, silent: true, onProgress() {} }),
      /clip "v" \(a\.mov\): this browser can't play its video/);
    assert.ok(said.some((line) => line.includes('a.mov') && line.includes('could not be made')), said.join('\n'));
  } finally {
    console.error = error;
    chmodSync(seek, 0o755);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a copy once made is found for each request after it, and none before', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-made-'));
  try {
    const file = join(dir, 'prores.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-t', '1', '-c:v', 'prores_ks', '-profile:v', '3', file]);
    assert.equal(madeCopy(file, dir), null);
    const copies = await seekableCopies([file], dir, { plays: async () => false, slow: false });
    assert.ok(copies.get(file));
    assert.equal(madeCopy(file, dir), copies.get(file), 'at once, though a miss was just remembered');
    assert.equal(madeCopy(join(dir, 'gone.mov'), dir), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('renders asking for the same copy at once share one, whole; one cancelled leaves it to the other', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-shared-'));
  try {
    const file = join(dir, 'prores.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30', '-t', '8', '-c:v', 'prores_ks', '-profile:v', '3', file]);
    const ask = { plays: async () => false, slow: false };
    const seek = join(dir, '.openfilm', 'cache', 'seek');
    /* the first starts the copy; the second asks a moment later and waits on it; the first is cancelled partway: the
       second makes the copy itself */
    const quit = new AbortController();
    const first = seekableCopies([file], dir, { ...ask, signal: quit.signal });
    const later = { plays: () => new Promise((r) => setTimeout(() => r(false), 100)), slow: false };
    const second = seekableCopies([file], dir, later);
    setTimeout(() => quit.abort(), 400);
    const [a, b] = await Promise.all([first, second]);
    assert.equal(a.size, 0, 'the cancelled one has none');
    const copy = /** @type {string} */ (b.get(file));
    assert.ok(copy);
    assert.equal(times(copy).length, 240, 'every frame');
    assert.deepEqual(kept(seek), [copy.split(/[\\/]/).pop()], 'the copy alone: no part left');
    rmSync(seek, { recursive: true, force: true });
    const both = await Promise.all([seekableCopies([file], dir, ask), seekableCopies([file], dir, ask)]);
    assert.equal(both[0].get(file), both[1].get(file));
    assert.equal(times(/** @type {string} */ (both[0].get(file))).length, 240);
    assert.equal(kept(seek).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a copy cancelled before its encoder has started is not made, and leaves nothing; asked for again, it is made', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-cancelled-early-'));
  try {
    const file = join(dir, 'prores.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '3', '-c:v', 'prores_ks', '-profile:v', '3', file]);
    const quit = new AbortController();
    /* cancelled just as the copy is begun: once the browser was asked whether it plays the file, while the chip is
       still asked what it can do and no encoder runs yet */
    const cancelled = await seekableCopies([file], dir, { signal: quit.signal, slow: false, plays: async () => { setImmediate(() => quit.abort()); return false; } });
    assert.equal(cancelled.size, 0, 'the cancelled one has none');
    assert.deepEqual(kept(join(dir, '.openfilm', 'cache', 'seek')), [], 'no copy, and no part of one');
    const again = await seekableCopies([file], dir, { plays: async () => false, slow: false });
    assert.equal(times(/** @type {string} */ (again.get(file))).length, 90, 'whole');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('two processes making the same copy at once never write the same file', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-two-'));
  try {
    const file = join(dir, 'prores.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '3', '-c:v', 'prores_ks', '-profile:v', '3', file]);
    const code = `const { seekableCopies } = await import(${JSON.stringify(new URL('../../packages/openfilm/src/seekable.mjs', import.meta.url).href)});
const copies = await seekableCopies([${JSON.stringify(file)}], ${JSON.stringify(dir)}, { plays: async () => false, slow: false });
console.log(copies.get(${JSON.stringify(file)}) ?? '');`;
    const run = () => new Promise((done, fail) => execFile(process.execPath, ['--input-type=module', '-e', code], (e, out) => (e ? fail(e) : done(String(out).trim()))));
    const [a, b] = await Promise.all([run(), run()]);
    assert.ok(a);
    assert.equal(a, b);
    assert.equal(times(a).length, 90, 'whole');
    assert.equal(kept(join(dir, '.openfilm', 'cache', 'seek')).length, 1, 'no part left');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a copy whose graphics chip hangs is stopped and made on the processor, and leaves no ffmpeg running', {
  ...ffmpeg, skip: ffmpeg.skip || (process.platform === 'win32' && 'a shell script stands in for ffmpeg'),
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-hung-'));
  try {
    const file = join(dir, 'prores.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-t', '1', '-c:v', 'prores_ks', '-profile:v', '3', file]);
    /* ffmpeg, with a chip encoder that passes its test and then hangs on the copy: it writes its pid and never ends */
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    const encoder = process.platform === 'darwin' ? 'h264_videotoolbox' : 'h264_nvenc';
    const pidFile = join(dir, 'hung.pid');
    writeFileSync(join(bin, 'ffmpeg'), `#!/bin/sh
case " $* " in
  *" -encoders "*) "$REAL_FFMPEG" "$@"; echo " V....D ${encoder} the chip's"; exit 0;;
  *" ${encoder} "*" -f null - "*) exit 0;;
  *" ${encoder} "*) echo $$ > '${pidFile}'; exec sleep 600;;
esac
exec "$REAL_FFMPEG" "$@"
`);
    chmodSync(join(bin, 'ffmpeg'), 0o755);
    const real = execFileSync('sh', ['-c', 'command -v ffmpeg']).toString().trim();
    const code = `const { seekableCopies } = await import(${JSON.stringify(new URL('../../packages/openfilm/src/seekable.mjs', import.meta.url).href)});
const copies = await seekableCopies([${JSON.stringify(file)}], ${JSON.stringify(dir)}, { plays: async () => false, slow: false });
console.log(copies.get(${JSON.stringify(file)}) ?? '');`;
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, REAL_FFMPEG: real };
    const copy = await new Promise((done, fail) => execFile(process.execPath, ['--input-type=module', '-e', code], { env }, (e, out) => (e ? fail(e) : done(String(out).trim()))));
    assert.ok(existsSync(pidFile), 'the chip was tried');
    assert.ok(copy, 'made all the same');
    assert.equal(times(copy).length, 30, 'whole');
    assert.equal(kept(join(dir, '.openfilm', 'cache', 'seek')).length, 1, 'no part left');
    const pid = Number(readFileSync(pidFile, 'utf8'));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'the hung ffmpeg was stopped');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('look shows ProRes footage, which no browser decodes, through its copy', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-prores-look-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2060c0:size=320x180:rate=30', '-t', '1', '-c:v', 'prores_ks', '-profile:v', '3', join(dir, 'a.mov')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mov', at: 0, time: [0, 1] }] }] }));
    const seen = await look([dir, '0.5']);
    const [r, g, b] = execFileSync('ffmpeg', ['-v', 'error', '-i', seen.files[0], '-frames:v', '1', '-vf', 'crop=4:4:160:90,format=rgb24', '-f', 'rawvideo', '-']);
    assert.ok(Math.abs(r - 0x20) < 16 && Math.abs(g - 0x60) < 16 && Math.abs(b - 0xc0) < 16, `the footage's colour: ${r},${g},${b}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ── graded copies (SPEC.md --of-lut) ── */

/** A 10-bit ProRes 422 HQ of `w`×`h` at 24 fps, 12 frames, tagged BT.709: each frame's Y row from `y(x)` (10-bit codes),
    its colour neutral, or a flat colour (`color`, as ffmpeg names one). */
const tenBit = (dir, name, w, h, { y, color }) => {
  const file = join(dir, name);
  const tags = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';
  if (color) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:size=${w}x${h}:rate=24`, '-frames:v', '12', '-vf', `format=yuv422p10le,${tags}`, '-c:v', 'prores_ks', '-profile:v', '3', file]);
    return file;
  }
  const luma = Buffer.alloc(w * h * 2), chroma = Buffer.alloc((w / 2) * h * 2);
  for (let x = 0; x < w; x++) for (let r = 0; r < h; r++) luma.writeUInt16LE(y(x), (r * w + x) * 2);
  for (let i = 0; i < chroma.length; i += 2) chroma.writeUInt16LE(512, i);
  const raw = join(dir, `${name}.yuv`);
  writeFileSync(raw, Buffer.concat(Array(12).fill(Buffer.concat([luma, chroma, chroma]))));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'yuv422p10le', '-s', `${w}x${h}`, '-r', '24', '-i', raw, '-vf', tags, '-c:v', 'prores_ks', '-profile:v', '3', file]);
  rmSync(raw);
  return file;
};
/** A 3D LUT (.cube, `n` points) whose output is `f(r, g, b)`. */
const cube = (file, n, f) => {
  let text = `LUT_3D_SIZE ${n}\n`;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) text += `${f(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => v.toFixed(6)).join(' ')}\n`;
  writeFileSync(file, text);
  return file;
};
/** A frame of a video at `t` s (`vf` before, its files read from the video's folder), as full-range RGB: [r, g, b] at (x, y). */
const rgbAt = (file, t, w, h, vf = '') => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `${vf}scale=w=${w}:h=${h}:in_range=tv:out_range=pc,format=rgb24`, '-f', 'rawvideo', '-'], { cwd: dirname(file) });
  return (/** @type {number} */ x, /** @type {number} */ y) => [...raw.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)];
};
/**
 * How finely a gradient across the frame is graded: its green averaged down each column (the noise of compression
 * cancels, the steps stay), over the columns away from black and white: its biggest step from a column to the next,
 * and how much of its rise is in steps of 4 codes or more (bands), in 8-bit codes.
 */
const gradientOf = (/** @type {(x: number, y: number) => number[]} */ at, w, h) => {
  const columns = Array.from({ length: w }, (_, x) => { let sum = 0; for (let y = 0; y < h; y++) sum += at(x, y)[1]; return sum / h; });
  let step = 0, rise = 0, banded = 0;
  for (let x = 1; x < w; x++) {
    if (!(columns[x - 1] > 12 && columns[x - 1] < 243 && columns[x] > 12 && columns[x] < 243)) continue;
    const d = Math.abs(columns[x] - columns[x - 1]);
    step = Math.max(step, d);
    rise += d;
    if (d >= 4) banded += d;
  }
  return { step: Math.round(step * 100) / 100, bands: Math.round((banded / rise) * 100) / 100 };
};

test('a video clip graded by a LUT is drawn through a copy graded at its own bit depth: its colour as the LUT says, a gradient without the bands of grading after 8 bits', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-graded-'));
  try {
    const w = 640, h = 64;
    /* a flat colour, and a narrow gradient (10-bit Y 256 to 384, 32 codes in 8 bits) */
    const flat = tenBit(dir, 'flat.mov', w, h, { color: '0x2060c0' });
    const ramp = tenBit(dir, 'ramp.mov', w, h, { y: (x) => Math.round(256 + (128 * x) / (w - 1)) });
    mkdirSync(join(dir, 'looks'));
    /* one LUT swaps red and blue; one stretches the gradient's span over the whole range, about 8 times */
    cube(join(dir, 'looks', 'swap.cube'), 17, (r, g, b) => [b, g, r]);
    const lo = (256 - 64) / 876, hi = (384 - 64) / 876;
    const push = (/** @type {number} */ v) => Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    cube(join(dir, 'looks', 'push.cube'), 33, (r, g, b) => [push(r), push(g), push(b)]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w, h }, tracks: [{ clips: [
      { id: 'flat', src: 'flat.mov', at: 0, time: [0, 0.5], style: '--of-lut: url(looks/swap.cube)' },
      { id: 'ramp', src: 'ramp.mov', at: 0.5, time: [0, 0.5], style: '--of-lut: url(looks/push.cube)' },
    ] }] }));
    const done = await render([dir], { out: join(dir, 'out.mp4'), workers: 1, silent: true, onProgress() {} });
    const seek = join(dir, '.openfilm/cache/seek');
    /* each clip plays its file's first half second: its copy is of that part (and a second after it) */
    const copyOf = (/** @type {string} */ file, /** @type {string} */ lut) => join(seek, `${gradeKey(file, [join(dir, 'looks', lut)], false, gradeRange([0, 0.5]))}.mp4`);
    assert.ok(existsSync(copyOf(flat, 'swap.cube')) && existsSync(copyOf(ramp, 'push.cube')), 'each graded clip has its graded copy');
    assert.deepEqual(readdirSync(seek).filter((f) => f.endsWith('.mp4')).length, 2, `and no other: ProRes graded needs no copy as it is: ${readdirSync(seek).join(', ')}`);
    const tags = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt,color_space,color_transfer,color_primaries', '-of', 'csv=p=0', copyOf(ramp, 'push.cube')]).toString().trim();
    assert.equal(tags, 'yuv420p,bt709,iec61966-2-1,bt709', '8-bit, BT.709, with sRGB\'s transfer');
    /* the colour, as the LUT says: red and blue swapped */
    const [r, g, b] = rgbAt(done.out, 0.25, w, h)(w / 2, h / 2);
    assert.ok(Math.abs(r - 0xc0) < 12 && Math.abs(g - 0x60) < 12 && Math.abs(b - 0x20) < 12, `the graded colour: ${r},${g},${b}`);
    /* and as look shows it */
    const seen = rgbAt((await look([dir, '0.25'])).files[0], 0, w, h)(w / 2, h / 2);
    assert.ok(Math.abs(seen[0] - 0xc0) < 12 && Math.abs(seen[1] - 0x60) < 12 && Math.abs(seen[2] - 0x20) < 12, `look's colour: ${seen}`);
    /* the gradient: as fine as graded at 10 bits (ffmpeg, in 16-bit RGB, cut to 8 once), far finer than graded after
       the 8-bit copy a browser plays today */
    const lut = (/** @type {string} */ f) => `scale=in_color_matrix=bt709,format=gbrp16le,lut3d=file=${relative(dirname(f), join(dir, 'looks', 'push.cube')).split(sep).join('/')}:interp=tetrahedral,`;
    const ideal = gradientOf(rgbAt(ramp, 0, w, h, lut(ramp)), w, h);
    const plain = /** @type {string} */ ((await seekableCopies([ramp], dir, { plays: async () => false, slow: false })).get(ramp));
    const eightBitFirst = gradientOf(rgbAt(plain, 0, w, h, lut(plain)), w, h);
    const copy = gradientOf(rgbAt(copyOf(ramp, 'push.cube'), 0, w, h), w, h);
    const drawn = gradientOf(rgbAt(done.out, 0.75, w, h), w, h);
    const said = JSON.stringify({ ideal, eightBitFirst, copy, drawn });
    assert.ok(eightBitFirst.step >= 6 && eightBitFirst.bands >= 0.3, `graded after 8 bits, the gradient breaks into bands: ${said}`);
    assert.ok(ideal.step <= 2.5 && ideal.bands <= 0.05, `graded at 10 bits, it does not: ${said}`);
    for (const got of [copy, drawn]) assert.ok(got.step <= ideal.step + 3 && got.bands <= 0.1, `nor through the graded copy: ${said}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a clip playing a part of a long file gets a graded copy of that part only, and plays it at the right seconds, drawn or read straight', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-range-'));
  try {
    const w = 320, h = 180;
    /* red for its first six seconds, blue for the four after */
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=red:size=${w}x${h}:rate=30:d=6`, '-f', 'lavfi', '-i', `color=c=blue:size=${w}x${h}:rate=30:d=4`,
      '-filter_complex', '[0][1]concat=n=2:v=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30', join(dir, 'long.mp4')]);
    cube(join(dir, 'swap.cube'), 17, (r, g, b) => [b, g, r]);
    /* 5.5 to 6.5 s of it: red then blue, swapped by the grade to blue then red */
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w, h }, tracks: [{ clips: [{ id: 'part', src: 'long.mp4', at: 0, time: [5.5, 6.5], style: '--of-lut: url(swap.cube)' }] }] }));
    for (const straight of [true, false]) {
      const done = await render([dir], { out: join(dir, `out-${straight}.mp4`), workers: 1, silent: true, straight, onProgress() {} });
      const at = (/** @type {number} */ t) => rgbAt(done.out, t, w, h)(w / 2, h / 2);
      const [early, late] = [at(0.2), at(0.8)];
      assert.ok(early[2] > 200 && early[0] < 60, `${straight ? 'read straight' : 'drawn'}: at 5.7 s of the file, red graded blue: ${early}`);
      assert.ok(late[0] > 200 && late[2] < 60, `${straight ? 'read straight' : 'drawn'}: at 6.3 s of the file, blue graded red: ${late}`);
    }
    const key = /** @type {string} */ (gradeKey(join(dir, 'long.mp4'), [join(dir, 'swap.cube')], false, gradeRange([5.5, 6.5])));
    const copy = join(dir, '.openfilm/cache/seek', `${key}.mp4`);
    const length = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', copy]).toString());
    assert.ok(Math.abs(length - 4) < 0.1, `a copy of 4.5 to 7.5 s rounded out to whole seconds (4 to 8), not of all ten: ${length}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a list naming a color transform file is evaluated whole into one LUT: the copy is graded by it, and changing a file makes another', { ...ffmpeg, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-ctf-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x808080:size=320x180:rate=30', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'grey.mp4')]);
    const ctf = (/** @type {number} */ slope) => `<?xml version="1.0" encoding="UTF-8"?>
<ProcessList version="2.5" id="t">
  <ASC_CDL inBitDepth="32f" outBitDepth="32f" style="Fwd"><SOPNode><Slope>${slope} 1 0.5</Slope><Offset>0 0 0</Offset><Power>1 1 1</Power></SOPNode></ASC_CDL>
</ProcessList>
`;
    writeFileSync(join(dir, 'warm.ctf'), ctf(1.25));
    const file = join(dir, 'grey.mp4'), luts = [join(dir, 'warm.ctf')];
    const key = /** @type {string} */ (gradeKey(file, luts));
    const copy = (await gradedCopies([{ file, luts }], dir)).get(key);
    assert.ok(copy, 'made');
    const [r, g, b] = rgbAt(/** @type {string} */ (copy), 0.5, 320, 180)(160, 90);
    /* 128 (mid grey) by the CDL's slopes: red up a quarter, blue halved */
    assert.ok(Math.abs(r - 160) < 6 && Math.abs(g - 128) < 6 && Math.abs(b - 64) < 6, `graded by the file: ${r},${g},${b}`);
    assert.ok(readdirSync(join(dir, '.openfilm/cache/seek')).some((f) => /^grade-[0-9a-f]{16}\.cube$/.test(f)), 'the list baked into one LUT');
    writeFileSync(join(dir, 'warm.ctf'), ctf(1));
    assert.notEqual(gradeKey(file, luts), key, 'a file changed in place makes another copy');
    writeFileSync(join(dir, 'bad.ctf'), '<ProcessList><Nonsense/></ProcessList>');
    const failed = [];
    await gradedCopies([{ file, luts: [join(dir, 'bad.ctf')] }], dir, { failed: (grade) => failed.push(grade.file) });
    assert.deepEqual(failed, [file], 'one that can\'t be evaluated is said');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a graded file replaced with the same size and timestamp gets a new copy in the same project', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-graded-identity-'));
  try {
    const file = join(root, 'graded.mp4'), lut = join(root, 'view.cube'), next = join(root, 'new.mp4');
    const when = new Date(1_700_000_000_000);
    const put = (path, bytes) => { writeFileSync(path, bytes); utimesSync(path, when, when); };
    writeFileSync(lut, 'LUT_1D_SIZE 2\n0 0 0\n1 1 1\n');
    put(file, 'SDR1');
    const key = () => gradeKey(file, [lut]);
    const sdr = key();
    assert.ok(sdr);
    assert.equal(key(), sdr);
    put(next, 'HLG2');
    renameSync(next, file);
    const hlg = key();
    assert.notEqual(hlg, sdr, 'replacement at the same path');
    assert.equal(key(), hlg, 'an unchanged replacement reuses the grade');
    const previous = statSync(file, { bigint: true });
    // NTFS can timestamp both writes in one tick. The source revision needs a distinct change time.
    if (process.platform === 'win32') await new Promise(resolve => setTimeout(resolve, 50));
    put(file, 'SDR3');
    const changed = statSync(file, { bigint: true });
    assert.equal(changed.ino, previous.ino);
    assert.equal(changed.size, previous.size);
    assert.equal(changed.mtimeNs, previous.mtimeNs);
    assert.notEqual(changed.ctimeNs, previous.ctimeNs);
    const revised = key();
    assert.notEqual(revised, hlg, 'in-place change with identical size and restored mtime');
    assert.equal(key(), revised);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a graded copy is named by its LUTs\' contents: a LUT changed in place makes another; one ffmpeg can\'t read is said, and its clip drawn as it is', { ...ffmpeg, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-graded-key-'));
  try {
    const file = join(dir, 'a.mp4');
    clip(file, 5);
    const lut = cube(join(dir, 'a.cube'), 2, (r, g, b) => [b, g, r]);
    const before = gradeKey(file, [lut]);
    assert.match(String(before), /^[0-9a-f]{12}$/);
    assert.notEqual(gradeKey(file, [lut], true), before, 'a master export\'s is another');
    assert.notEqual(gradeKey(file, [lut, lut]), before, 'twice is another grade');
    const copies = await gradedCopies([{ file, luts: [lut] }], dir);
    assert.equal(copies.get(/** @type {string} */ (before)), join(dir, '.openfilm/cache/seek', `${before}.mp4`));
    assert.deepEqual(times(/** @type {string} */ (copies.get(/** @type {string} */ (before)))), times(file), 'the same frames at the same times');
    /* a master export's, on the processor near lossless (as a copy on a computer without the chip's encoder) */
    const fine = await gradedCopies([{ file, luts: [lut] }], dir, { fine: true });
    assert.deepEqual(times(/** @type {string} */ (fine.get(/** @type {string} */ (gradeKey(file, [lut], true))))), times(file));
    cube(lut, 2, (r, g, b) => [g, b, r]);
    assert.notEqual(gradeKey(file, [lut]), before);
    assert.equal(gradeKey(file, [join(dir, 'gone.cube')]), null);
    writeFileSync(join(dir, 'bad.cube'), 'not a LUT\n');
    const failed = [];
    const none = await gradedCopies([{ file, luts: [join(dir, 'bad.cube')] }], dir, { failed: (grade) => failed.push(grade.file) });
    assert.equal(none.size, 0);
    assert.deepEqual(failed, [file]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2060c0:size=320x180:rate=30', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'flat.mp4')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'flat.mp4', at: 0, time: [0, 1], style: '--of-lut: url(bad.cube)' }] }] }));
    const done = await render([dir, '0-0.5'], { out: join(dir, 'out.mp4'), workers: 1, silent: true, onProgress() {} });
    assert.ok(done.lines.some((line) => line.startsWith('✗ copy: ') && line.includes('flat.mp4')), done.lines.join('\n'));
    const [r, g, b] = rgbAt(done.out, 0.2, 320, 180)(160, 90);
    assert.ok(Math.abs(r - 0x20) < 16 && Math.abs(g - 0x60) < 16 && Math.abs(b - 0xc0) < 16, `drawn as it is: ${r},${g},${b}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a video clip without --of-lut gets the same copy as ever, named as ever, and no graded one', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-ungraded-'));
  try {
    const file = join(dir, 'slow.mp4');
    clip(file, 120);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'slow.mp4', at: 0, time: [0, 3], style: 'opacity: 0.9' }] }] }));
    /* drawn in the browser: footage read straight from its file or composed by ffmpeg (as this clip's opacity is,
       compose.mjs) needs no copy */
    await render([dir], { out: join(dir, 'out.mp4'), workers: 1, silent: true, straight: false, onProgress() {} });
    const stat = statSync(file);
    const named = `${hash(Buffer.from(`4\0${file}\0${stat.size}\0${stat.mtimeMs}`))}.mp4`;
    assert.deepEqual(kept(join(dir, '.openfilm/cache/seek')).filter((f) => !f.includes('.part') && !asIsCopy(f)), [named]);
    assert.equal(madeCopy(file, dir), join(dir, '.openfilm/cache/seek', named));
    /* the render said the copy it played is used, and of what; then it swept the folder, where nothing was old */
    assert.deepEqual(JSON.parse(readFileSync(join(dir, '.openfilm/cache/seek', `${named}.used`), 'utf8')), { v: 4, file, size: stat.size, mtimeMs: stat.mtimeMs });
    assert.equal(existsSync(join(dir, '.openfilm/cache/seek/.swept')), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const DAY = 864e5;

test('a copy says what it is a copy of; the one of a file changed since is swept a day on, the one in use a month after its last use', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-swept-'));
  try {
    const file = join(dir, 'slow.mp4');
    clip(file, 120);
    const was = statSync(file);
    const first = /** @type {string} */ ((await seekableCopies([file], dir)).get(file));
    assert.deepEqual(JSON.parse(readFileSync(`${first}.used`, 'utf8')), { v: 4, file, size: was.size, mtimeMs: was.mtimeMs });
    const known = signature(first);
    assert.equal(madeCopy(file, dir), first);
    assert.equal(signature(first), known, 'said to be used, the copy is as a resumed render knows it');

    /* the file is made again: its copy is another, and the one before can't be used again */
    clip(file, 90);
    assert.notEqual(statSync(file).mtimeMs, was.mtimeMs);
    const second = /** @type {string} */ ((await seekableCopies([file], dir)).get(file));
    assert.notEqual(second, first);
    const bytes = statSync(first).size;
    /* that day both stay: a render that began with the first may still play it */
    assert.deepEqual(await sweepSeek(dir, { force: true }), { files: 0, bytes: 0 });
    assert.deepEqual(await sweepSeek(dir, { force: true, now: Date.now() + 2 * DAY }), { files: 1, bytes });
    assert.deepEqual(kept(join(dir, '.openfilm/cache/seek')), [second.split(/[\\/]/).pop()]);
    assert.equal(existsSync(`${first}.used`), false);
    assert.equal(madeCopy(file, dir), second);

    /* its file gone (a disk not plugged in, for all a sweep knows), it is kept for its month, no longer */
    rmSync(file);
    assert.deepEqual(await sweepSeek(dir, { force: true, now: Date.now() + 20 * DAY }), { files: 0, bytes: 0 });
    assert.equal((await sweepSeek(dir, { force: true, now: Date.now() + 32 * DAY })).files, 1);
    assert.deepEqual(kept(join(dir, '.openfilm/cache/seek')), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a graded copy says its file and its LUTs: the one of a LUT changed in place is swept a day on, and the LUTs a grade read once no grade read them for a month', { ...ffmpeg, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-graded-swept-'));
  try {
    const file = join(dir, 'a.mp4');
    clip(file, 5);
    const lut = cube(join(dir, 'a.cube'), 2, (r, g, b) => [b, g, r]);
    const seek = join(dir, '.openfilm/cache/seek');
    const before = /** @type {string} */ (gradeKey(file, [lut]));
    const first = /** @type {string} */ ((await gradedCopies([{ file, luts: [lut] }], dir)).get(before));
    const source = statSync(file), look = statSync(lut);
    assert.deepEqual(JSON.parse(readFileSync(`${first}.used`, 'utf8')),
      { v: 4, file, size: source.size, mtimeMs: source.mtimeMs, luts: [{ file: lut, size: look.size, mtimeMs: look.mtimeMs }] });
    /* the preview asks for it by its key alone: used, and what it is a copy of stays written */
    assert.equal(gradedCopy(dir, before), first);
    assert.equal(JSON.parse(readFileSync(`${first}.used`, 'utf8')).file, file);

    /* the LUT changed in place: another copy, and the one before can't be used again */
    cube(lut, 3, (r, g, b) => [g, b, r]);
    const after = /** @type {string} */ (gradeKey(file, [lut]));
    const second = /** @type {string} */ ((await gradedCopies([{ file, luts: [lut] }], dir)).get(after));
    assert.notEqual(second, first);
    assert.equal(kept(seek).filter((f) => /^lut-[0-9a-f]{16}\.cube$/.test(f)).length, 2, 'each LUT as the grade read it');
    assert.equal((await sweepSeek(dir, { force: true })).files, 0);
    assert.equal((await sweepSeek(dir, { force: true, now: Date.now() + 2 * DAY })).files, 1);
    assert.equal(existsSync(first), false);
    assert.equal(gradedCopy(dir, after), second);
    assert.equal(kept(seek).length, 3, 'the copy in use, and the LUTs');
    /* a month after anything here was last used, all of it goes */
    assert.equal((await sweepSeek(dir, { force: true, now: Date.now() + 32 * DAY })).files, 3);
    assert.deepEqual(kept(seek), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ── footage shown as it is (a Mac's browser lifts BT.709's middle tones) ── */

/** 1 s at 30 fps, `size` (640×360), in High as footage is (see above), of eight grey steps (Y 16 to 233) side by side,
    or (`colors`) those over its top two thirds and an orange and a blue (Y 120) under them; its colors said by `tones`
    (ffmpeg's setparams: its own headers and its container say them) or not at all. As large as footage the Mac's
    decoder is given: Chromium decodes a smaller video (480×270) on the processor, and shows it as it is. */
const steps = (/** @type {string} */ file, /** @type {string} */ tones, /** @type {[number, number]} */ [w, h] = [640, 360], colors = false) => {
  const grey = 'lt(Y,H*2/3)';
  const chroma = colors ? `cb='if(${grey},128,if(lt(X,W/2),100,170))':cr='if(${grey},128,if(lt(X,W/2),175,100))'` : 'cb=128:cr=128';
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `nullsrc=size=${w}x${h}:rate=30`, '-t', '1',
    '-vf', `format=yuv420p,geq=lum='if(${colors ? grey : 1},16+31*floor(X*8/W),120)':${chroma}${tones ? `,setparams=${tones}:range=tv` : ''}`,
    '-c:v', 'libx264', '-profile:v', 'high', '-qp', '1', '-g', '15', '-bf', '0', file]);
  return file;
};
/** What footage says of its colors: BT.709's, BT.601's (the same curve), nothing (read as BT.709's), sRGB's. */
const TONES = {
  bt709: 'color_primaries=bt709:color_trc=bt709:colorspace=bt709',
  bt601: 'color_primaries=smpte170m:color_trc=smpte170m:colorspace=smpte170m',
  untagged: '',
  srgb: 'color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709',
};

test('on a Mac a render\'s browser is given footage it reads as BT.709 as a copy it shows as it is, which says the colors the file is shown in; footage said to be sRGB, footage whose colors no copy is known to say, VP9, footage with an alpha, and all footage elsewhere it shows as they are', () => {
  const video = (/** @type {Record<string, any>} */ more) => ({ codec_name: 'h264', pix_fmt: 'yuv420p', width: 1920, height: 1080, color_primaries: 'bt709', color_space: 'bt709', ...more });
  for (const color_transfer of ['bt709', 'smpte170m', 'bt2020-10', 'bt2020-12']) {
    assert.equal(shownAsIs(video({ color_transfer }), 'darwin'), true, `read as BT.709: ${color_transfer}`);
  }
  for (const color_transfer of ['iec61966-2-1', 'gamma22', 'gamma28', 'linear', 'arib-std-b67', 'smpte2084']) {
    assert.equal(shownAsIs(video({ color_transfer }), 'darwin'), false, `not: ${color_transfer}`);
  }
  /* a video that says all its colors: its copy says its own, which the browser follows at any size */
  assert.deepEqual(asIsColors(video({ color_primaries: 'bt470bg', color_transfer: 'smpte170m', color_space: 'smpte170m', width: 854, height: 480 })),
    { primaries: 'bt470bg', matrix: 'smpte170m' });
  /* one that says none: those the decoder the Mac's browser gives it to takes it to have, which a copy that said a
     transfer alone would not be shown in (BT.601's below 720 high) */
  const none = (/** @type {number} */ width, /** @type {number} */ height, /** @type {Record<string, any>} */ more = {}) =>
    video({ width, height, color_primaries: undefined, color_transfer: 'unknown', color_space: undefined, ...more });
  const SD = { primaries: 'smpte170m', matrix: 'smpte170m' }, HD = { primaries: 'bt709', matrix: 'bt709' };
  /* H.264 on the chip: BT.601's up to 704×576, PAL's primaries at 704×576 itself, BT.709's past it at any height */
  for (const [w, h] of [[1280, 720], [1920, 1080], [3840, 2160], [1080, 1920], [540, 960], [720, 480], [854, 480], [960, 540], [1024, 576],
    [720, 576], [1280, 536], [1280, 360], [360, 640], [404, 718], [718, 718], [640, 578]]) {
    assert.deepEqual(asIsColors(none(w, h)), HD, `${w}×${h}`);
    assert.equal(shownAsIs(none(w, h), 'darwin'), true, `${w}×${h}`);
  }
  for (const [w, h] of [[640, 360], [704, 432], [640, 480], [704, 480], [640, 576], [352, 576], [702, 576], [320, 180]]) {
    assert.deepEqual(asIsColors(none(w, h)), SD, `${w}×${h}`);
  }
  assert.deepEqual(asIsColors(none(704, 576)), { primaries: 'bt470bg', matrix: 'smpte170m' });
  /* H.264 on the processor (below 360 high, interlaced, more than 8 bits 4:2:0), HEVC, VP8: Chromium's, by its height */
  assert.deepEqual(guessedColors(none(1280, 352), 'darwin'), SD, 'below 360 high');
  for (const more of [{ field_order: 'tt' }, { pix_fmt: 'yuv420p10le' }, { pix_fmt: 'yuv422p' }, { codec_name: 'hevc' }, { codec_name: 'vp8' }]) {
    assert.deepEqual(guessedColors(none(854, 480, more), 'darwin'), SD, JSON.stringify(more));
    assert.deepEqual(guessedColors(none(1280, 720, more), 'darwin'), HD, JSON.stringify(more));
  }
  /* AV1 and VP9: BT.709's at any size */
  for (const codec_name of ['av1', 'vp9']) for (const [w, h] of [[320, 180], [640, 360], [854, 480]]) assert.deepEqual(guessedColors(none(w, h, { codec_name }), 'darwin'), HD);
  /* elsewhere, Chromium's */
  assert.deepEqual(guessedColors(none(854, 480), 'linux'), SD);
  assert.deepEqual(guessedColors(none(640, 360, { codec_name: 'av1' }), 'win32'), SD);
  const matrixOnly = video({ color_primaries: undefined, color_transfer: undefined });
  assert.deepEqual(asIsColors(matrixOnly), HD);
  for (const [w, h] of [[320, 180], [1280, 180], [640, 358]]) {
    assert.deepEqual(asIsColors({ ...matrixOnly, width: w, height: h }), SD, `${w}×${h} partial H.264`);
  }
  for (const [w, h] of [[320, 360], [640, 360], [704, 576], [854, 480]]) {
    assert.deepEqual(asIsColors({ ...matrixOnly, width: w, height: h }), HD, `${w}×${h} partial H.264`);
  }
  for (const field_order of ['tt', 'bb', 'tb', 'bt']) {
    assert.deepEqual(asIsColors({ ...matrixOnly, width: 854, height: 480, field_order }), SD);
    assert.deepEqual(asIsColors({ ...matrixOnly, width: 1280, height: 720, field_order }), HD);
  }
  assert.equal(asIsColors({ ...matrixOnly, height: undefined }), null);
  assert.equal(shownAsIs(matrixOnly, 'darwin'), true);
  assert.equal(shownAsIs(matrixOnly, 'linux'), false);
  assert.equal(asIsColors({ ...matrixOnly, codec_name: 'hevc' }), null);
  assert.equal(asIsColors({ ...matrixOnly, color_space: 'smpte170m' }), null);
  for (const some of [{ color_transfer: undefined }, { color_primaries: undefined, color_space: undefined, color_transfer: 'bt709' }]) {
    assert.equal(shownAsIs(video(some), 'darwin'), false, JSON.stringify(some));
  }
  assert.equal(shownAsIs(video({ codec_name: 'hevc', pix_fmt: 'yuv420p10le', color_transfer: 'bt709' }), 'darwin'), true);
  assert.equal(shownAsIs(video({ codec_name: 'prores', pix_fmt: 'yuv422p10le', color_transfer: 'bt709' }), 'darwin'), true, 'shown through its copy, which it reads so');
  assert.equal(shownAsIs(video({ codec_name: 'vp9', color_transfer: 'bt709' }), 'darwin'), false, 'a VP9 says its tones in its container alone: no copy can say others');
  assert.equal(shownAsIs(video({ codec_name: 'prores', pix_fmt: 'yuva444p10le', color_transfer: 'bt709' }), 'darwin'), false, 'an alpha: its copy is a VP9');
  assert.equal(shownAsIs(video({ codec_name: 'hevc', view_ids_available: '0,1', color_transfer: 'bt709' }), 'darwin'), false, 'Apple\'s HEVC with an alpha');
  for (const platform of ['linux', 'win32']) assert.equal(shownAsIs(video({ color_transfer: 'bt709' }), platform), false, platform);
  assert.equal(shownAsIs(null, 'darwin'), false, 'no picture');
});

test('a copy shown as it is has its file\'s packets at their times, says sRGB\'s transfer and the colors its file is shown in, in its stream\'s own headers and its container, and is found again; footage said to be sRGB needs none, and footage whose colors no copy is known to say gets none', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-as-is-'));
  try {
    const bt709 = steps(join(dir, 'bt709.mp4'), TONES.bt709), srgb = steps(join(dir, 'srgb.mp4'), TONES.srgb);
    const untagged = steps(join(dir, 'untagged.mp4'), TONES.untagged), between = steps(join(dir, 'between.mp4'), TONES.untagged, [854, 480]);
    const pal = steps(join(dir, 'pal.mp4'), TONES.untagged, [704, 576]), some = steps(join(dir, 'some.mp4'), 'colorspace=bt709', [854, 480]);
    if (process.platform !== 'darwin') {
      assert.equal((await asIsCopies([bt709, srgb, untagged], dir)).size, 0, 'elsewhere a browser shows footage as it is');
      return;
    }
    assert.deepEqual(await playedAsIs(bt709), { primaries: 'bt709', matrix: 'bt709' });
    assert.deepEqual(await playedAsIs(untagged), { primaries: 'smpte170m', matrix: 'smpte170m' }, 'nothing said, 640×360: BT.601\'s, as the Mac takes it');
    assert.equal(await playedAsIs(srgb), null, 'shown as it is already');
    assert.deepEqual(await playedAsIs(between), { primaries: 'bt709', matrix: 'bt709' }, 'nothing said, 854×480: BT.709\'s, as the Mac\'s decoder takes it');
    assert.deepEqual(await playedAsIs(pal), { primaries: 'bt470bg', matrix: 'smpte170m' }, 'nothing said, 704×576: BT.601\'s in PAL\'s primaries');
    assert.deepEqual(await playedAsIs(some), { primaries: 'bt709', matrix: 'bt709' }, '8-bit AVC with only its BT.709 matrix');
    const copies = await asIsCopies([bt709, srgb, untagged, between, pal, some], dir);
    assert.deepEqual([...copies.keys()].sort(), [bt709, untagged, between, pal, some].sort());
    const pictures = (/** @type {string} */ file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v:0', '-f', 'framemd5', '-']).toString()
      .split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split(',').pop()?.trim());
    /** A video's colors as its container says them: its pixel format, matrix, transfer and primaries. */
    const colorsOf = (/** @type {string} */ file) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt,color_space,color_transfer,color_primaries', '-of', 'csv=p=0', file]).toString().trim();
    for (const [file, primaries, matrix, codes] of /** @type {[string, string, string, [number, number]][]} */ ([[bt709, 'bt709', 'bt709', [1, 1]],
      [untagged, 'smpte170m', 'smpte170m', [6, 6]], [between, 'bt709', 'bt709', [1, 1]], [pal, 'bt470bg', 'smpte170m', [5, 6]],
      [some, 'bt709', 'bt709', [1, 1]]])) {
      const copy = /** @type {string} */ (copies.get(file));
      assert.match(copy, /[\\/]\.openfilm[\\/]cache[\\/]seek[\\/][0-9a-f]{12}-srgb\.mp4$/);
      /* in the stream's own headers, which the Mac's decoder reads, and in its container */
      const headers = spawnSync('ffmpeg', ['-hide_banner', '-i', copy, '-map', '0:v:0', '-c', 'copy', '-bsf:v', 'trace_headers', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
      for (const [key, want] of /** @type {[string, number][]} */ ([['transfer_characteristics', 13], ['colour_primaries', codes[0]], ['matrix_coefficients', codes[1]]])) {
        const said = [...headers.matchAll(new RegExp(`${key}\\s+[01]+ = (\\d+)`, 'g'))].map((m) => Number(m[1]));
        assert.ok(said.length > 0 && said.every((v) => v === want), `${file}: ${key} ${want} in its headers: ${said}`);
      }
      assert.equal(colorsOf(copy), `yuv420p,${matrix},iec61966-2-1,${primaries}`);
      /* the same packets at the same times: the same pictures */
      assert.deepEqual(times(copy), times(file));
      assert.deepEqual(pictures(copy), pictures(file));
    }
    const copy = /** @type {string} */ (copies.get(bt709));
    /* found again, not made again; said to be used and what it is a copy of, as the copies are (cache-sweep.mjs) */
    const made = statSync(copy).mtimeMs;
    assert.equal((await asIsCopies([bt709], dir)).get(bt709), copy);
    assert.equal(statSync(copy).mtimeMs, made);
    const stat = statSync(bt709);
    assert.deepEqual(JSON.parse(readFileSync(`${copy}.used`, 'utf8')), { v: 4, file: bt709, size: stat.size, mtimeMs: stat.mtimeMs, asIs: 2 });
    /* a video the browser is given as its copy (one that seeks fast): that copy is what is shown as it is */
    const slow = join(dir, 'slow.mp4');
    clip(slow, 120);
    const seekCopy = /** @type {string} */ ((await seekableCopies([slow], dir)).get(slow));
    const ofCopy = await asIsCopies([slow], dir, { copies: new Map([[slow, seekCopy]]) });
    assert.deepEqual([...ofCopy.keys()], [seekCopy]);
    assert.deepEqual(times(/** @type {string} */ (ofCopy.get(seekCopy))), times(seekCopy));
    /* in the colors the file is shown in, not those its copy would be guessed to have: the copy of an HEVC that says no
       colors is an H.264 that says none either, which a Mac's decoder takes for BT.709's at 854×480, the HEVC for BT.601's */
    const hevc = join(dir, 'hevc.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=854x480:rate=30', '-t', '4', '-c:v', 'libx265', '-x265-params',
      'keyint=120:min-keyint=120:scenecut=0:log-level=error', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', hevc]);
    const hevcCopy = /** @type {string} */ ((await seekableCopies([hevc], dir)).get(hevc));
    assert.equal(colorsOf(hevcCopy), 'yuv420p,unknown,unknown,unknown', 'its copy says no colors either');
    const ofHevc = /** @type {string} */ ((await asIsCopies([hevc], dir, { copies: new Map([[hevc, hevcCopy]]) })).get(hevcCopy));
    assert.equal(colorsOf(ofHevc), 'yuv420p,smpte170m,iec61966-2-1,smpte170m');
    /* each kept while in use, swept a month after its last use */
    assert.deepEqual(await sweepSeek(dir, { force: true }), { files: 0, bytes: 0 });
    assert.equal((await sweepSeek(dir, { force: true, now: Date.now() + 32 * DAY })).files, copies.size + 4);
    assert.deepEqual(kept(join(dir, '.openfilm/cache/seek')), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('on a Mac a copy shown as it is is named as ever, and by its file\'s identity once another file is put at its path with its size and time', {
  ...ffmpeg, skip: process.platform !== 'darwin' ? 'a Mac\'s alone' : ffmpeg.skip,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-as-is-named-'));
  try {
    const blocks = [false, true].map((colors, i) => readFileSync(steps(join(dir, `made-${i}.mp4`), TONES.bt709, [640, 360], colors)));
    const length = Math.max(...blocks.map((b) => b.length)) + 32;
    const file = join(dir, 'clip.mp4');
    /* one of the two, made as long as the other and dated as it was */
    const put = (/** @type {number} */ index) => {
      const atom = Buffer.alloc(length - blocks[index].length);
      atom.writeUInt32BE(atom.length);
      atom.write('free', 4);
      const next = join(dir, 'next.mp4');
      writeFileSync(next, Buffer.concat([blocks[index], atom]));
      utimesSync(next, 1750000000, 1750000000);
      renameSync(next, file);
    };
    const pictures = (/** @type {string} */ video) => execFileSync('ffmpeg', ['-v', 'error', '-i', video, '-map', '0:v:0', '-f', 'framemd5', '-']).toString()
      .split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split(',').pop()?.trim());
    put(0);
    const stat = statSync(file);
    const first = (await asIsCopies([file], dir)).get(file);
    assert.equal(first, join(dir, '.openfilm/cache/seek', `${hash(Buffer.from(`4\0${file}\0${stat.size}\0${stat.mtimeMs}\0as is 2`))}-srgb.mp4`), 'named as an earlier OpenFilm named it');
    assert.equal((await asIsCopies([file], dir)).get(file), first, 'found again');
    put(1);
    const now = statSync(file);
    assert.deepEqual([now.size, now.mtimeMs], [stat.size, stat.mtimeMs]);
    const second = /** @type {string} */ ((await asIsCopies([file], dir)).get(file));
    assert.ok(second && second !== first, 'another copy');
    assert.deepEqual(pictures(second), pictures(file), 'of the file put there');
    assert.notDeepEqual(pictures(second), pictures(first));
    assert.equal((await asIsCopies([file], dir)).get(file), second, 'found again, by its identity');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('footage renders with its file\'s tones and colors, drawn by the browser, composed by ffmpeg or read straight, and the render looks as Studio\'s preview shows the footage', {
  ...ffmpeg, timeout: 300_000, skip: ffmpeg.skip || (process.platform !== 'darwin' && 'a Mac\'s browser alone lifts footage\'s middle tones'),
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-as-is-render-'));
  /** each one's name, what it says of its colors, and its size: one that says nothing as it is in SD, between SD and
      HD and in HD, which the Mac's decoder takes to be BT.601, BT.709 and BT.709 (seekable.mjs guessedColors) */
  const clips = /** @type {[string, string, [number, number]][]} */ ([['bt709', TONES.bt709, [640, 360]], ['bt601', TONES.bt601, [640, 360]],
    ['untagged', TONES.untagged, [640, 360]], ['untagged-hd', TONES.untagged, [1280, 720]], ['untagged-854', TONES.untagged, [854, 480]],
    ['srgb', TONES.srgb, [640, 360]]]);
  /** those the browser shows in BT.709's primaries: ffmpeg reads them straight in color too */
  const inBt709 = clips.filter(([name]) => name !== 'bt601' && name !== 'untagged');
  /* near lossless, in High and said to be BT.709 as a render's MP4 is: a browser plays it */
  const quiet = { workers: 1, silent: true, fps: 30, onProgress() {}, format: {
    video: ['-c:v', 'libx264', '-profile:v', 'high', '-qp', '1', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'],
    pix: 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p' } };
  /** A film of the clips (`list`) one after another, each the whole picture: in grey, or with colors under the grey. */
  const film = (/** @type {string} */ name, /** @type {boolean} */ colors, list = clips) => {
    const folder = join(dir, name);
    mkdirSync(folder);
    for (const [clip, tones, size] of list) steps(join(folder, `${clip}.mp4`), tones, size, colors);
    writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: list.map(([clip], i) => ({ id: clip, src: `${clip}.mp4`, at: i * 0.5, time: [0, 0.5] })) }] }));
    return folder;
  };
  try {
    const grey = film('grey', false), colored = film('colored', true), colored709 = film('colored-709', true, inBt709);
    const drawn = await render([grey], { ...quiet, straight: false, out: join(grey, 'drawn.mp4') });
    assert.equal(kept(join(grey, '.openfilm/cache/seek')).filter(asIsCopy).length, clips.length - 1, 'a copy shown as it is of each file but the one said to be sRGB');
    const composed = await render([grey], { ...quiet, out: join(grey, 'composed.mp4') });
    const read = await render([grey], { ...quiet, compose: false, out: join(grey, 'read.mp4') });
    const frames = clips.length * 15;
    assert.ok(composed.composed === frames && read.straight === frames, `composed: ${composed.composed}, read straight: ${read.straight}`);
    /* in color, drawn and composed; read straight, those the browser shows in BT.709's primaries alone (ffmpeg reads
       straight none of a file the browser shows in SMPTE C's, which it does not turn) */
    const drawnColors = await render([colored], { ...quiet, straight: false, out: join(colored, 'drawn.mp4') });
    const composedColors = await render([colored], { ...quiet, out: join(colored, 'composed.mp4') });
    assert.equal(composedColors.composed, frames, `composed in color: ${composedColors.composed}`);
    const readColors = await render([colored709], { ...quiet, compose: false, out: join(colored709, 'read.mp4') });
    assert.equal(readColors.straight, inBt709.length * 15, `read straight in color: ${readColors.straight}`);
    /* the tones (Y, as coded) at the steps' middles of a frame at `t` of a w×h video. The tones alone: a frame the
       browser draws is taken as a JPEG (render.mjs), which moves a grey's color a code or two (its red, two or three) */
    const tonesAt = (/** @type {string} */ file, /** @type {number} */ t, /** @type {[number, number]} */ [w, h]) => {
      const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], { maxBuffer: 1 << 26 });
      return Array.from({ length: 8 }, (_, s) => raw[Math.floor(h / 3) * w + Math.floor((s + 0.5) * w / 8)]);
    };
    const apart = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.max(...a.map((v, s) => Math.abs(v - b[s])));
    for (const [list, renders] of /** @type {const} */ ([[clips, [['drawn', drawn.out], ['composed', composed.out], ['read straight', read.out], ['drawn in color', drawnColors.out], ['composed in color', composedColors.out]]],
      [inBt709, [['read straight in color', readColors.out]]]])) {
      for (const [i, [name, , size]] of list.entries()) {
        const own = tonesAt(join(grey, `${name}.mp4`), 0.25, size);
        for (const [how, out] of renders) {
          const got = tonesAt(out, i * 0.5 + 0.25, [640, 360]);
          assert.ok(apart(got, own) <= 1, `${name}, ${how}: ${got}, where its file has ${own}`);
        }
      }
    }
    /* each as a page in the render's browser shows it, as Studio's preview does: the footage the browser lifts, and the
       render (said to be BT.709) lifted alike. Footage said to be sRGB it shows as it is, and the render lifted, as
       it shows the film's own pictures */
    const browser = await launch();
    let pages = 0;
    try {
      const shown = async (/** @type {string} */ folder, /** @type {string} */ file, /** @type {number[]} */ at) => {
        const site = await serve(folder);
        const entry = `shown-${++pages}.html`;
        writeFileSync(join(folder, entry), `<!doctype html><body style="margin:0;background:#000"><video id="v" src="${file}" muted preload="auto" style="display:block;width:640px;height:360px"></video><script>`
          + 'const v = document.getElementById("v"); window.film = { duration: 3, width: 640, height: 360, ready: new Promise((r) => (v.readyState >= 2 ? r() : v.addEventListener("loadeddata", r, { once: true }))),'
          + ' frame(t) { v.currentTime = t; } };</script>');
        const page = await FilmPage.open(browser, site.url, entry, { scale: 1 });
        try {
          const all = [];
          for (const t of at) {
            await page.seek(t);
            const raw = execFileSync('ffmpeg', ['-v', 'error', '-f', 'png_pipe', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: await page.capture({ format: 'png' }) });
            const rgb = (/** @type {number} */ x, /** @type {number} */ y) => [...raw.subarray((y * 640 + x) * 3, (y * 640 + x) * 3 + 3)];
            all.push({
              /* the tone as shown (its luma, BT.709's weights) at the grey steps' middles */
              tones: Array.from({ length: 8 }, (_, s) => { const [r, g, b] = rgb(40 + 80 * s, 120); return Math.round((0.2126 * r + 0.7152 * g + 0.0722 * b) * 10) / 10; }),
              /* the orange and the blue, red, green and blue */
              colors: [...rgb(160, 300), ...rgb(480, 300)],
            });
          }
          return all;
        } finally {
          await page.close();
          await site.close();
        }
      };
      for (const [folder, list, renders] of /** @type {const} */ ([[grey, clips, [['drawn', drawn.out], ['composed', composed.out], ['read straight', read.out]]],
        [colored, clips, [['drawn', drawnColors.out], ['composed', composedColors.out]]], [colored709, inBt709, [['read straight', readColors.out]]]])) {
        /* the footage the browser lifts, each in its place in the film (the one said to be sRGB is its last) */
        const lifted = list.map(([name]) => name).filter((name) => name !== 'srgb');
        const at = lifted.map((_, k) => k * 0.5 + 0.25);
        const own = [];
        for (const name of lifted) own.push((await shown(folder, `${name}.mp4`, [0.25]))[0]);
        for (const [how, out] of renders) {
          const inRender = await shown(folder, relative(folder, out), at);
          for (const [k, name] of lifted.entries()) {
            /* within two: the code the JPEG took off a drawn frame's tones is about one and a half once lifted (the
               lift itself was eleven) */
            assert.ok(apart(inRender[k].tones, own[k].tones) <= 2, `${name}, ${how}, as shown: ${inRender[k].tones}, where its file is shown ${own[k].tones}`);
            /* the colors as the file is shown, in its primaries and by its matrix: BT.601's for BT.709's would move
               the orange's red by about ten */
            if (folder !== grey) {
              assert.ok(apart(inRender[k].colors, own[k].colors) <= 3, `${name}, ${how}, in color: ${inRender[k].colors}, where its file is shown ${own[k].colors}`);
            }
          }
        }
      }
    } finally {
      await browser.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a long video the film plays parts of is shown as it is from a copy of those parts alone: the file\'s packets at their times, as big as the file and next to nothing on disk, the film\'s alone; one copied whole before is used; one with a copy of some parts to seek in gets none of its own; one that would leave its disk nearly full is not made, and why is said', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-as-is-long-'));
  try {
    const file = join(dir, 'long.mp4');
    /* eleven minutes (too long to copy whole) with its sound, B-frames among its pictures, a key frame every 5 s */
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=64x36:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '660',
      '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '2', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file]);
    const played = new Map([[file, /** @type {[number, number][]} */ ([[100, 102], [400.05, 401.5]])]]);
    if (process.platform !== 'darwin') {
      assert.equal((await asIsCopies([file], dir, { played })).size, 0, 'elsewhere a browser shows footage as it is');
      return;
    }
    const copy = /** @type {string} */ ((await asIsCopies([file], dir, { played })).get(file));
    assert.match(copy, /[\\/]\.openfilm[\\/]cache[\\/]seek[\\/][0-9a-f]{12}-p[0-9a-f]{8}-srgb\.mp4$/);
    assert.ok(partialCopy(copy), 'given to the film alone');
    /* the file's packets at their times, in their order: all of the parts', and the file's first and last moments */
    const packets = (/** @type {string} */ f) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,dts_time', '-of', 'csv=p=0', f])
      .toString().trim().split('\n').map((line) => line.split(',').map((t) => Math.round(Number(t) * 1e4)).join(','));
    const all = new Set(packets(file));
    const its = packets(copy);
    assert.ok(its.every((p) => all.has(p)), 'each packet one of the file\'s, at its times');
    const inParts = (/** @type {number[]} */ ts) => ts.filter((t) => (t >= 99 && t < 103) || (t >= 399.05 && t < 402.5));
    assert.deepEqual(inParts(times(copy)), inParts(times(file)), 'the parts\' frames where they are in the file');
    assert.equal(times(copy)[0], times(file)[0], 'its first frame the file\'s');
    assert.equal(times(copy).at(-1), times(file).at(-1), 'its last frame the file\'s: as long as the file');
    assert.ok(its.length < all.size / 10, `its parts alone: ${its.length} of ${all.size} frames`);
    assert.equal(soundStreams(copy), '', 'its picture alone');
    const headers = spawnSync('ffmpeg', ['-hide_banner', '-i', copy, '-map', '0:v:0', '-c', 'copy', '-bsf:v', 'trace_headers', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const transfers = [...headers.matchAll(/transfer_characteristics\s+[01]+ = (\d+)/g)].map((m) => Number(m[1]));
    assert.ok(transfers.length > 0 && transfers.every((v) => v === 13), `sRGB's transfer in its headers: ${transfers}`);
    /* as big as the file (a browser reads a video ahead by its size over its length), and next to nothing on disk */
    assert.equal(statSync(copy).size, statSync(file).size);
    assert.ok(statSync(copy).blocks * 512 < statSync(file).size / 4, `${statSync(copy).blocks * 512} bytes on disk, of ${statSync(file).size}`);
    /* found again, not made again; said to be of some parts: swept a day after its last use */
    const made = statSync(copy).mtimeMs;
    assert.equal((await asIsCopies([file], dir, { played })).get(file), copy);
    assert.equal(statSync(copy).mtimeMs, made);
    const stat = statSync(file);
    assert.deepEqual(JSON.parse(readFileSync(`${copy}.used`, 'utf8')), { v: 4, file, size: stat.size, mtimeMs: stat.mtimeMs, asIs: 2, partial: true });
    /* the file seeks slowly: given its copy of those parts to seek in, the film is shown that copy as it is, and the
       file, which the film's other pages alone are given, gets no copy */
    const seekCopy = /** @type {string} */ ((await seekableCopies([file], dir, { played })).get(file));
    assert.ok(partialCopy(seekCopy));
    assert.deepEqual([...(await asIsCopies([file], dir, { copies: new Map([[file, seekCopy]]), played })).keys()], [seekCopy]);
    /* one that would leave its disk nearly full: not made, and why is said */
    /** @type {[string, string | undefined][]} */
    const failed = [];
    const other = new Map([[file, /** @type {[number, number][]} */ ([[200, 201]])]]);
    assert.equal((await asIsCopies([file], dir, { played: other, room: () => 0, failed: (f, why) => failed.push([f, why]) })).size, 0);
    assert.equal(failed.length, 1);
    assert.equal(failed[0][0], file);
    assert.match(String(failed[0][1]), /^it would take \d+ MB of the 0 MB free on the disk the project is on$/);
    /* without the parts the film plays (no film, or a clip that plays all of it): a copy of all of it, used from then
       on, by every page */
    const whole = /** @type {string} */ ((await asIsCopies([file], dir)).get(file));
    assert.match(whole, /[\\/][0-9a-f]{12}-srgb\.mp4$/);
    assert.equal((await asIsCopies([file], dir, { played: other })).get(file), whole);
    /* a day on, the copy of some parts is gone; the whole one is kept a month */
    await sweepSeek(dir, { force: true, now: Date.now() + 2 * DAY });
    const left = kept(join(dir, '.openfilm/cache/seek'));
    assert.ok(!left.includes(basename(copy)) && left.includes(basename(whole)), left.join(', '));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a render of a film that plays parts of a long video shows them as they are from a copy of those parts, as from a copy of all of it; a page in the film that plays the video is given the file, lifted, and that is said', {
  ...ffmpeg, timeout: 240_000, skip: ffmpeg.skip || (process.platform !== 'darwin' && 'a Mac\'s browser alone lifts footage\'s middle tones'),
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-seekable-as-is-long-render-'));
  try {
    /* in High with B-frames and its sound, as footage is; 640×360, which a Mac's browser decodes on its chip, and lifts;
       its top third a middle grey, which it lifts most */
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=1000/33', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '620',
      '-vf', 'drawbox=x=0:y=0:w=iw:h=ih/3:color=0x808080:t=fill', '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'high', '-bf', '2', '-g', '30', '-keyint_min', '30', '-sc_threshold', '0', '-pix_fmt', 'yuv420p',
      '-video_track_timescale', '30000', '-c:a', 'aac', join(dir, 'long.mp4')]);
    /* a page in the film that plays the same file at its own times, none of them in the film's parts */
    writeFileSync(join(dir, 'page.html'), '<!doctype html><body style="margin:0;background:#000"><video id="v" src="long.mp4" muted preload="auto" style="display:block;width:160px;height:90px"></video><script>'
      + 'const v = document.getElementById("v"); window.film = { duration: 4, width: 160, height: 90, ready: new Promise((r) => (v.readyState >= 2 ? r() : v.addEventListener("loadeddata", r, { once: true }))),'
      + ' frame(t) { v.currentTime = 200 + t; } };</script>');
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'p', src: 'page.html', at: 0, time: [0, 3.4], box: { x: 160, y: 90, w: 160, h: 90 } }] },
      { clips: [{ id: 'a', src: 'long.mp4', at: 0, time: [300.2, 302.2] }, { id: 'b', src: 'long.mp4', at: 2, time: [500.5, 502.5], speed: 1.4 }] },
    ] }));
    const frames = (/** @type {string} */ out) => execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
    /* drawn by the browser alone, lossless: the copies are what is compared */
    const quiet = { workers: 1, silent: true, straight: false, compose: false, seekable: false, fps: 30, onProgress() {},
      format: { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0'], pix: 'format=yuv420p' } };
    /** @type {string[]} */
    const said = [];
    const error = console.error;
    console.error = (/** @type {unknown[]} */ ...words) => { said.push(words.join(' ')); };
    let parts;
    try {
      parts = frames((await render([dir], { ...quiet, out: join(dir, 'parts.mp4') })).out);
    } finally {
      console.error = error;
    }
    const seek = join(dir, '.openfilm/cache/seek');
    assert.deepEqual(kept(seek).filter(asIsCopy).map((f) => /^[0-9a-f]{12}-p[0-9a-f]{8}-srgb\.mp4$/.test(f)), [true], 'a copy of the parts the film plays, none of all of it');
    assert.equal(said.filter((line) => line.includes('a page in the film plays it with its middle tones lifted')).length, 1, said.join('\n'));
    /* a copy of all of it, made before: the film and its page are given it */
    await asIsCopies([join(dir, 'long.mp4')], dir);
    const whole = frames((await render([dir], { ...quiet, out: join(dir, 'whole.mp4') })).out);
    const size = 320 * 180, count = parts.length / size;
    assert.equal(whole.length, parts.length);
    /** How far apart frame `f` of the first and `g` of the second are, on average, where `where` is true. */
    const apart = (/** @type {Buffer} */ a, /** @type {Buffer} */ b, /** @type {number} */ f, /** @type {number} */ g, /** @type {(x: number, y: number) => boolean} */ where, signed = false) => {
      let sum = 0, n = 0;
      for (let i = 0; i < size; i++) {
        if (!where(i % 320, Math.floor(i / 320))) continue;
        const d = a[f * size + i] - b[g * size + i];
        sum += signed ? d : Math.abs(d);
        n++;
      }
      return sum / n;
    };
    /* the film's clips, outside the page's box: the same frames in the same tones */
    const film = (/** @type {number} */ x, /** @type {number} */ y) => x < 158 || y < 88;
    for (let f = 0; f < count; f++) {
      const own = apart(parts, whole, f, f, film);
      assert.ok(own < 2, `frame ${f}: ${own.toFixed(2)} levels apart`);
      for (const g of [f - 1, f + 1]) if (g >= 0 && g < count && apart(parts, whole, f, g, film) > 0) assert.ok(apart(parts, whole, f, g, film) > own, `frame ${f} is nearer frame ${g}`);
    }
    /* the page's box, its grey (inside its edges): the file lifted, lighter than the copy shown as it is */
    const page = (/** @type {number} */ x, /** @type {number} */ y) => x >= 162 && y >= 92 && x < 318 && y < 118;
    let lift = 0;
    for (let f = 0; f < count; f++) lift += apart(parts, whole, f, f, page, true) / count;
    assert.ok(lift > 5, `the page's video lifted by ${lift.toFixed(1)} levels`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test('a late page video tagged BT.709 keeps the source codes, and an sRGB file needs no copy', { ...ffmpeg, skip: process.platform !== 'darwin' || !hasFfmpeg }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'openfilm-late709-'));
  try {
    const source = join(folder, 'source.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=640x360:r=24:d=0.125', '-frames:v', '3',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-color_trc', 'bt709', '-color_primaries', 'bt709', '-colorspace', 'bt709',
      '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1', source]);
    const saved = readFileSync(source);
    const tags = (p) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=color_transfer,color_space,color_primaries', '-of', 'json', p], { encoding: 'utf8' })).streams[0];
    assert.deepEqual(tags(source), { color_space: 'bt709', color_transfer: 'bt709', color_primaries: 'bt709' });
    const copy = await lateMatrixCopy(source, folder);
    assert.ok(copy && copy !== source);
    assert.equal(await lateMatrixCopy(source, folder), copy);
    assert.deepEqual(tags(copy), { color_space: 'bt709', color_transfer: 'iec61966-2-1', color_primaries: 'bt709' });
    const decoded = (p) => execFileSync('ffmpeg', ['-v', 'error', '-i', p, '-map', '0:v:0', '-f', 'hash', '-hash', 'sha256', '-'], { encoding: 'utf8' });
    assert.equal(decoded(copy), decoded(source));
    assert.equal(await lateMatrixCopy(copy, folder), null);
    assert.ok(saved.equals(readFileSync(source)));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('a replacement with the same pathname, size, and modification time invalidates a Mac playback copy', { ...ffmpeg, skip: process.platform !== 'darwin' || !hasFfmpeg }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-replaced-source-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const blocks = ['red', 'blue'].map((color) => {
    const f = join(root, color + '.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'color=c=' + color + ':size=128x72:rate=24:duration=0.5', '-c:v', 'prores_ks', '-profile:v', '3', '-threads', '1', f]);
    return readFileSync(f);
  });
  const src = join(root, 'footage.mov');
  const length = Math.max(...blocks.map(b => b.length)) + 32;
  function replace(index) {
    const raw = blocks[index];
    const atom = Buffer.alloc(length - raw.length);
    atom.writeUInt32BE(atom.length);
    atom.write('free', 4);
    const next = join(root, 'next.mov');
    writeFileSync(next, Buffer.concat([raw, atom]));
    utimesSync(next, 1750000000, 1750000000);
    renameSync(next, src);
  }
  replace(0);
  const old = statSync(src, { bigint: true });
  const opts = { slow: false, plays: async () => false };
  const first = (await seekableCopies([src], root, opts)).get(src);
  assert.ok(first);
  assert.equal(madeCopy(src, root), first);
  replace(1);
  const current = statSync(src, { bigint: true });
  assert.equal(current.size, old.size);
  assert.equal(current.mtimeNs, old.mtimeNs);
  assert.notEqual(current.ino, old.ino);
  assert.equal(madeCopy(src, root), null);
  const second = (await seekableCopies([src], root, opts)).get(src);
  assert.ok(second);
  assert.notEqual(second, first);
  assert.equal(madeCopy(src, root), second);
  const pixel = execFileSync('ffmpeg', ['-v', 'error', '-i', second, '-vf', 'format=rgb24,crop=1:1:60:30', '-frames:v', '1', '-f', 'rawvideo', '-']);
  assert.ok(pixel[2] > 200 && pixel[0] < 30, 'the proxy contains the new blue picture');
});

test('a source swapped during its playback probe cannot publish a stale proxy', { ...ffmpeg, skip: process.platform !== 'darwin' || !hasFfmpeg }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-replaced-during-probe-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'camera.mov');
  const alternate = join(root, 'replacement.mov');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=128x72:rate=24:duration=0.5', '-c:v', 'prores_ks', '-profile:v', '3', '-threads', '1', file]);
  writeFileSync(alternate, readFileSync(file));
  utimesSync(file, 1750000000, 1750000000);
  utimesSync(alternate, 1750000000, 1750000000);
  let replaced = false;
  const result = await seekableCopies([file], root, { slow: false, plays: async () => { replaced = true; renameSync(alternate, file); return false; } });
  assert.ok(replaced);
  assert.equal(result.has(file), false);
  assert.equal(madeCopy(file, root), null);
});

test('Mac ProRes 422 SDR edits keep only the requested picture spans and the original frame times', {
  ...ffmpeg, skip: process.platform !== 'darwin' || !hasFfmpeg,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-prores-edit-'));
  const source = join(dir, 'camera.mov');
  const played = [[0, 0.5], [32, 32.75], [63.25, 64]];
  const plays = async () => false;
  try {
    const untagged = join(dir, 'matrix-only.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=96x64:r=4',
      '-t', '64', '-c:v', 'prores_ks', '-profile:v', '2', '-pix_fmt', 'yuv422p10le', '-color_primaries', 'bt709',
      '-color_trc', 'bt709', '-colorspace', 'bt709', untagged]);
    execFileSync('ffmpeg', ['-v', 'error', '-i', untagged, '-c', 'copy', '-bsf:v',
      'prores_metadata=color_primaries=bt709:color_trc=bt709:colorspace=bt709', '-movflags', '+write_colr',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', source]);
    assert.deepEqual((await copyNeed(source, { plays, played }))?.parts, [[0, 1.5], [31, 33.75], [62.25, 64]]);
    assert.equal((await copyNeed(source, { plays, played: [[0, 58]] }))?.parts, undefined);
    assert.equal((await copyNeed(source, { plays }))?.parts, undefined);
    const tail = join(dir, 'audio-tail.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-i', source, '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono',
      '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'pcm_s16le', '-t', '68', tail]);
    assert.equal((await copyNeed(tail, { plays, played }))?.parts, undefined);
    const hlg = join(dir, 'hlg.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-i', source, '-c', 'copy', '-bsf:v',
      'prores_metadata=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc', '-color_primaries', 'bt2020',
      '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', hlg]);
    assert.equal((await copyNeed(hlg, { plays, played }))?.parts, undefined);
    const options = { plays, played: new Map([[source, played]]) };
    const part = (await seekableCopies([source], dir, options)).get(source);
    assert.ok(part && partialCopy(part));
    const included = file => times(file).filter(t => played.some(([start, stop]) => t >= start && t < stop));
    assert.deepEqual(included(part), included(source));
    assert.equal((await seekableCopies([source], dir, options)).get(source), part);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
