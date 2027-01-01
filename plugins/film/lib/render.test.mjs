import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { getPriority, tmpdir, totalmem } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BrowserPool } from './browser-pool.mjs';
import { encoders, hardwareEncoder } from 'openfilm/kernel/encoders';
import { filmHtml } from './film-doc.mjs';
import { randomUUID } from 'node:crypto';
import { BrowserMemoryError, guard, MEMORY_MAX_MB } from 'openfilm/kernel/browser-memory';
import { framesIn } from './direct.mjs';
import { FilmPage, launch } from './host.mjs';
import { AS_DRAWN, decoderMemory, encodeHighAac, defaultWorkers, machine, moreWorkers, outOfMemory, peakDecoderMemory, peakWorkerMemory, render, saveRender, workerMemory } from './render.mjs';
import { checkMp4Delivery } from './surface-check.mjs';
import { chunkFolder } from './render-resume.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('saveRender preserves the last movie on a failed mux, failed verification and late cancellation', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-delivery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'film.mp4');
  writeFileSync(out, 'previous');
  for (const step of ['mux', 'verify', 'cancel', 'ok']) {
    const stop = new AbortController();
    const saving = saveRender(out, { signal: stop.signal }, async file => {
      assert.notEqual(file, out);
      assert.match(file, /\.mp4$/);
      writeFileSync(file, 'new movie');
      if (step === 'mux') throw new Error('mux');
    }, async file => {
      assert.equal(readFileSync(file, 'utf8'), 'new movie');
      assert.equal(readFileSync(out, 'utf8'), 'previous');
      if (step === 'verify') throw new Error('verify');
      if (step === 'cancel') stop.abort(new Error('cancel'));
    });
    if (step === 'ok') await saving;
    else await assert.rejects(saving, { message: step });
    assert.deepEqual(readdirSync(dir), ['film.mp4']);
    assert.equal(readFileSync(out, 'utf8'), step === 'ok' ? 'new movie' : 'previous');
  }
});

test('saveRender rechecks cancellation when Windows retries a locked destination', { skip: process.platform !== 'win32' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-delivery-'));
  const out = join(dir, 'film.mp4'), stop = new AbortController();
  writeFileSync(out, 'previous');
  t.after(() => { chmodSync(out, 0o666); rmSync(dir, { recursive: true, force: true }); });
  chmodSync(out, 0o444);
  await assert.rejects(saveRender(out, { signal: stop.signal }, async file => writeFileSync(file, 'new movie'), async () => {
    setTimeout(() => stop.abort(), 100);
  }), { name: 'AbortError' });
  assert.deepEqual(readdirSync(dir), ['film.mp4']);
  assert.equal(readFileSync(out, 'utf8'), 'previous');
});

test('saveRender keeps a Studio stage in place and moves a finished single part without remuxing', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-delivery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const part = join(dir, '.partial.mov'), out = join(dir, 'movie.mov');
  writeFileSync(part, '');
  const ino = statSync(part).ino;
  await saveRender(part, { staged: true }, async file => {
    assert.equal(file, part);
    writeFileSync(file, 'complete');
  }, async file => assert.equal(file, part));
  assert.equal(statSync(part).ino, ino);
  await saveRender(out, { single: part }, assert.fail, async file => assert.equal(file, part));
  assert.equal(statSync(out).ino, ino);
  assert.equal(existsSync(part), false);
});

test('saveRender verifies the final MP4 sample count, soundtrack and requested HLG before replacing', { skip: !hasFfmpeg }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-delivery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'film.mp4');
  writeFileSync(out, 'previous');
  const mux = async file => {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=64x64:r=30',
      '-frames:v', '3', '-c:v', 'libx264', file], { windowsHide: true });
  };
  const save = extra => saveRender(out, {}, mux, file => checkMp4Delivery(file,
    { size: { w: 64, h: 64 }, rate: { num: 30, den: 1 }, count: 3, ...extra }));
  await assert.rejects(save({ count: 4 }), /picture count/);
  await assert.rejects(save({ audio: true }), /soundtrack/);
  await assert.rejects(save({ hlg: true }), /Invalid HEVC/);
  assert.equal(readFileSync(out, 'utf8'), 'previous');
  await save({});
  assert.equal(await framesIn(out), 3);
});

for (const compose of [true, false]) {
  test(`a ${compose ? 'composed' : 'direct'} export shows the incoming picture at a rounded cut`, { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'of-render-cut-'));
    try {
      // Composed, no middle tones: a browser on a Mac draws them lighter in a small film like this one, and what it
      // draws unlike FFmpeg is not composed.
      const first = compose ? 'blue' : 'gray';
      // The color source makes BT.601 samples. Convert and tag the composed pair so Windows Chromium
      // and FFmpeg agree on the blue, otherwise the colour check rejects composition before the cut is tested.
      const colors = compose ? ['-vf', 'scale=in_color_matrix=bt601:out_color_matrix=bt709',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'] : [];
      for (const color of [first, 'white']) {
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=${color}:s=160x90:r=30:d=2`,
          ...colors, '-pix_fmt', 'yuv420p', join(dir, color + '.mp4')]);
      }
      writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
        { clips: [{ id: 'first', src: `${first}.mp4`, time: [0, 32 / 30] }, { id: 'next', src: 'white.mp4', at: 1.067, time: [0, 0.5] }] },
      ] }));
      const result = await render([dir], { out: join(dir, 'cut.mp4'), compose, fps: 30, workers: 1, hardware: false, silent: true, onProgress() {} });
      assert.equal(compose ? result.composed : result.straight, 47, result.lines.join('\n'));
      const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', result.out, '-vf', 'scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      assert.equal(rgb.length, 47 * 3);
      const [red, , blue] = rgb.subarray(31 * 3);
      assert.ok(compose ? red < 80 && blue > 200 : red > 80 && red < 180, `last ${first} frame`);
      assert.ok(rgb[32 * 3] > 200, 'first white frame at the cut');
      assert.ok(rgb[33 * 3] > 200, 'next white frame');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test(`a single ${compose ? 'composed' : 'direct'} chunk keeps the cut's duration and drops source chapters and tags`, { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'of-render-chapters-'));
    try {
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=96x64:r=25:d=4',
        '-f', 'lavfi', '-i', 'sine=duration=4', '-f', 'ffmetadata', '-i', 'pipe:0', '-map_metadata', '2', '-map_chapters', '2',
        '-c:v', 'libx264', '-c:a', 'aac', join(dir, 'shot.mp4')],
        { input: ';FFMETADATA1\ntitle=Source\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=3500\ntitle=Chapter\n' });
      writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 96, h: 64 }, tracks: [
        { clips: [{ id: 'shot', src: 'shot.mp4', time: [0, 3] }] },
      ] }));
      const result = await render([dir], { out: join(dir, 'cut.mp4'), compose, fps: 25, partSeconds: 5, workers: 1, hardware: false, onProgress() {} });
      assert.equal(compose ? result.composed : result.straight, 75, result.lines.join('\n'));
      const { streams, chapters, format } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_chapters',
        '-show_entries', 'stream=codec_type:format=duration:format_tags=title', '-of', 'json', result.out], { encoding: 'utf8' }));
      assert.deepEqual(streams.map(s => s.codec_type), ['video', 'audio']);
      assert.deepEqual(chapters, []);
      assert.equal(format.tags?.title, undefined);
      assert.equal(Number(format.duration), 3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('a multi-part export joins picture and sound in a project whose folder contains a hash', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "外拍 #1 O'Brien-"));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64:r=25:d=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(dir, 'shot.mp4')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 96, h: 64 }, tracks: [
      { clips: [{ id: 'shot', src: 'shot.mp4', time: [0, 3] }] },
    ] }));
    const { out } = await render([dir], { out: join(dir, 'joined.mp4'), fps: 25, workers: 1, hardware: false, onProgress() {} });
    const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames', '-of', 'json', out], { encoding: 'utf8' }));
    assert.equal(Number(streams.find(s => s.codec_type === 'video').nb_read_frames), 75);
    assert.ok(Number(streams.find(s => s.codec_type === 'audio').nb_read_frames) > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('movie export draws a trimmed, sped-up reverse from its last source frame and reverses its embedded audio', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-reverse-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=red:s=64x64:r=30:d=0.5',
      '-f', 'lavfi', '-i', 'color=blue:s=64x64:r=30:d=0.5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=0.5',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a]adelay=500:all=1[a]',
      '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(dir, 'source.mp4')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 64, h: 64 }, tracks: [
      { clips: [{ id: 'reversed', src: 'source.mp4', time: [0.1, 0.9], speed: 2, reverse: true }] },
    ] }));
    const { out } = await render([dir], { out: join(dir, 'reverse.mp4'), fps: 30, workers: 1, hardware: false, onProgress() {} });
    const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-an', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    assert.equal(pixels.length, 12 * 3, 'the retimed cut retains its length');
    assert.ok(pixels[2] > 160 && pixels[0] < 80, 'the movie starts blue');
    assert.ok(pixels.at(-3) > 160 && pixels.at(-1) < 80, 'the movie ends red');
    const peak = (at) => {
      const audio = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(at), '-i', out, '-t', '0.04', '-vn', '-ac', '1', '-f', 's16le', '-']);
      let high = 0;
      for (let i = 0; i < audio.length; i += 2) high = Math.max(high, Math.abs(audio.readInt16LE(i)));
      return high;
    };
    assert.ok(peak(0.05) > 2000 && peak(0.3) < 100, 'the source’s last tone plays first');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the render command accepts decimal frame rates and still rejects invalid rates', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-fps-options-'));
  try {
    const cli = fileURLToPath(new URL('bin/openfilm.mjs', import.meta.resolve('openfilm/package.json')));
    for (const fps of ['1', '23.976', '29.97', '59.94', String(30000 / 1001), '240']) {
      const result = spawnSync(process.execPath, [cli, 'film', 'render', `--fps=${fps}`], { cwd: dir, encoding: 'utf8' });
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /is not in a project/, `--fps ${fps} passes option validation`);
    }
    for (const fps of ['0', '-1', '0.99', '240.1', 'NaN', 'Infinity']) {
      const result = spawnSync(process.execPath, [cli, 'film', 'render', `--fps=${fps}`], { cwd: dir, encoding: 'utf8' });
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /--fps is a number from 1 to 240/, `--fps ${fps} is rejected`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the render command renders 29.97 as exactly 30000/1001, and keeps another decimal rate, through encoding, blur and parallel parts', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-fractional-'));
  try {
    writeFileSync(join(dir, 'p.html'), '<!doctype html><body style="margin:0"><script>window.film = { duration: 0.5, width: 320, height: 180, frame(t) { document.body.style.background = `hsl(${t * 360}, 80%, 50%)`; } };</script>');
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'p', src: 'p.html', at: 0, time: [0, 0.5] }] }] }));
    mkdirSync(join(dir, '.openfilm'));
    writeFileSync(join(dir, '.openfilm', 'opened'), '');
    const cli = fileURLToPath(new URL('bin/openfilm.mjs', import.meta.resolve('openfilm/package.json')));
    for (const [fps, rate, workers, samples] of [[29.97, '30000/1001', 1, 1], [30000 / 1001, '30000/1001', 2, 2], [12.5, '25/2', 1, 1]]) {
      const out = join(dir, `${fps}.mp4`);
      execFileSync(process.execPath, [cli, 'film', 'render', '--fps', String(fps), '--workers', String(workers), '--samples', String(samples), '--out', out], { cwd: dir, timeout: 60_000, stdio: 'pipe' });
      const { streams: [video] } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate,avg_frame_rate,nb_read_frames', '-of', 'json', out], { encoding: 'utf8' }));
      assert.equal(video.r_frame_rate, rate);
      assert.equal(video.avg_frame_rate, rate);
      assert.equal(Number(video.nb_read_frames), Math.round(0.5 * fps));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a render with no format of its own encodes on the graphics chip when it can: H.264 for an MP4, ProRes for a MOV', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-chip-'));
  try {
    writeFileSync(join(dir, 'index.html'), '<!doctype html><body style="margin:0"><div id="box" style="width:320px;height:180px"></div><script>'
      + 'window.film = { duration: 1, width: 320, height: 180, frame(t) { document.getElementById("box").style.background = `hsl(${t * 360}, 80%, 50%)`; } };</script>');
    const have = await encoders();
    const quiet = { workers: 1, silent: true, onProgress() {} };
    const mp4 = await render([dir, '0-0.5'], { ...quiet, out: join(dir, 'chip.mp4') });
    assert.equal(mp4.encoder, (await hardwareEncoder('h264', have)) ?? 'libx264');
    assert.match(mp4.lines[1], new RegExp(` · ${mp4.encoder} · `), 'the summary says which encoder');
    const soft = await render([dir, '0-0.5'], { ...quiet, out: join(dir, 'soft.mp4'), hardware: false });
    assert.equal(soft.encoder, 'libx264', 'hardware: false keeps the processor\'s');
    const mov = await render([dir, '0-0.5'], { ...quiet, out: join(dir, 'chip.mov'), alpha: true });
    assert.equal(mov.encoder, (await hardwareEncoder('prores', have)) ?? 'prores_ks');
    assert.equal(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,profile', '-of', 'csv=p=0', mov.out]).toString().trim(), 'prores,4444');
    const frames = (file) => parseInt(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file]).toString(), 10);
    assert.deepEqual([mp4.out, soft.out, mov.out].map(frames), [15, 15, 15]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a master whose film the tabs draw is checked for its encoder, and stays on it when the picture keeps: the check once failed at once, and sent every such master to the processor', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-keeps-'));
  try {
    /* flat colors that change by whole steps: nothing an encoder holds still */
    writeFileSync(join(dir, 'index.html'), '<!doctype html><body style="margin:0"><div id="box" style="width:320px;height:180px"></div><script>'
      + 'window.film = { duration: 2, width: 320, height: 180, frame(t) { document.getElementById("box").style.background = `hsl(${Math.floor(t * 4) * 90}, 80%, 50%)`; } };</script>');
    const pix = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';
    /** @type {string[]} */
    const told = [];
    const done = await render([dir], { workers: 2, silent: true, fps: 10, onProgress() {}, out: join(dir, 'out.mp4'), onEncoder: (/** @type {string} */ e) => told.push(e),
      format: { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20'], pix }, keepsChange: { video: ['-c:v', 'mpeg4', '-q:v', '3'], pix } });
    assert.equal(done.encoder, 'libx264', `kept on its encoder: ${told.join(' → ')}`);
    /* written down: the film as it is is not checked again */
    const book = JSON.parse(readFileSync(join(dir, '.openfilm/cache/render/keeps-change.json'), 'utf8'));
    assert.deepEqual(Object.values(book).map((c) => c.kept), [true]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a master whose film the tabs draw is drawn while its check runs, and drawn again with the other encoder when the check finds its picture not kept', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-not-kept-'));
  try {
    /* a flat gray whose every pixel moves by a level from frame to frame, as a dither does */
    writeFileSync(join(dir, 'index.html'), '<!doctype html><body style="margin:0"><canvas id="c" width="320" height="180"></canvas><script>'
      + 'const ctx = document.getElementById("c").getContext("2d", { willReadFrequently: true });'
      + 'window.film = { duration: 2, width: 320, height: 180, frame(t) { let s = Math.round(t * 1000) + 7; const d = ctx.createImageData(320, 180);'
      + ' for (let i = 0; i < d.data.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; d.data[i] = d.data[i + 1] = d.data[i + 2] = 100 + (s >> 30); d.data[i + 3] = 255; } ctx.putImageData(d, 0, 0); } };</script>');
    /* an encoding that smooths it still (as the chip's does a dark gradient's dither), beside one that keeps it */
    const told = [];
    const done = await render([dir], { workers: 2, silent: true, fps: 10, onProgress() {}, out: join(dir, 'out.mp4'), onEncoder: (/** @type {string} */ e) => told.push(e),
      format: { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30'], pix: 'gblur=sigma=4,format=yuv420p' },
      keepsChange: { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', '-x264-params', 'log-level=error'], pix: 'format=yuv420p' } });
    assert.deepEqual(told, ['libx264', 'libx264'], 'told the encoder it began with, then the one it ends with');
    const frames = parseInt(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', done.out]).toString(), 10);
    assert.equal(frames, 20);
    /* drawn again losslessly: the dither is in the film */
    const gray = execFileSync('ffmpeg', ['-v', 'error', '-i', done.out, '-frames:v', '2', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
    let changed = 0;
    for (let i = 0; i < 320 * 180; i++) if (gray[i] !== gray[320 * 180 + i]) changed++;
    assert.ok(changed > 320 * 180 * 0.2, `the dither moves from frame to frame: ${changed} pixels changed`);
    const book = JSON.parse(readFileSync(join(dir, '.openfilm/cache/render/keeps-change.json'), 'utf8'));
    assert.deepEqual(Object.values(book).map((c) => c.kept), [false]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a format with a ceiling: a film that comes to more than it is encoded once more at the bitrate as its parts are joined; one under it is left as drawn', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-ceiling-'));
  try {
    /* noise that changes every frame: busy in every pixel, as grain is */
    writeFileSync(join(dir, 'index.html'), '<!doctype html><body style="margin:0"><canvas id="c" width="320" height="180"></canvas><script>'
      + 'const ctx = document.getElementById("c").getContext("2d");'
      + 'window.film = { duration: 2, width: 320, height: 180, frame(t) { let s = Math.round(t * 1000) + 1; const d = ctx.createImageData(320, 180);'
      + ' for (let i = 0; i < d.data.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; d.data[i] = d.data[i + 1] = d.data[i + 2] = s >> 23; d.data[i + 3] = 255; } ctx.putImageData(d, 0, 0); } };</script>');
    const quiet = { workers: 2, silent: true, onProgress() {}, fps: 10 };
    const pix = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';
    const fine = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12'];
    const atRate = ['-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '300k', '-maxrate', '450k', '-bufsize', '600k'];
    const rate = (/** @type {string} */ file) => statSync(file).size * 8 / 2;
    const frames = (/** @type {string} */ file) => parseInt(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file]).toString(), 10);
    const plain = await render([dir], { ...quiet, out: join(dir, 'plain.mp4'), format: { video: fine, pix } });
    assert.ok(rate(plain.out) > 2_000_000, `the noise held to a quality: ${rate(plain.out)} bits a second`);
    /* over its ceiling: every frame still there, at about the bitrate */
    const capped = await render([dir], { ...quiet, out: join(dir, 'capped.mp4'), format: { video: fine, pix, ceiling: { bits: 450_000, video: atRate } } });
    assert.equal(frames(capped.out), 20);
    assert.ok(rate(capped.out) < 600_000, `encoded again at the bitrate: ${rate(capped.out)} bits a second`);
    /* under it: the parts as they were drawn, joined */
    const under = await render([dir], { ...quiet, out: join(dir, 'under.mp4'), format: { video: fine, pix, ceiling: { bits: 50_000_000, video: atRate } } });
    assert.ok(Math.abs(rate(under.out) - rate(plain.out)) < rate(plain.out) * 0.02, 'not encoded again');
    /* an encoder that fails at the bitrate leaves the film as it was drawn */
    const kept = await render([dir], { ...quiet, out: join(dir, 'kept.mp4'), format: { video: fine, pix, ceiling: { bits: 450_000, video: ['-c:v', 'no_such_encoder'] } } });
    assert.equal(frames(kept.out), 20);
    assert.ok(rate(kept.out) > 2_000_000, 'the parts are the film');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a render drawn without a graphics chip says so at once, and in its result', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-software-'));
  /* browsers whose WebGL is SwiftShader, as on a computer whose driver reaches no chip */
  const pool = new BrowserPool({ start: () => launch({ args: ['--use-angle=swiftshader'] }) });
  try {
    writeFileSync(join(dir, 'index.html'), '<!doctype html><body style="margin:0;background:#246"><script>window.film = { duration: 1, width: 320, height: 180, frame() {} };</script>');
    let told = 0;
    const drawn = await render([dir, '0-0.3'], { workers: 1, silent: true, onProgress() {}, fps: 10, hardware: false, browsers: pool, out: join(dir, 'software.mp4'), onSoftware: () => { told++; } });
    assert.equal(drawn.software, true);
    assert.equal(told, 1);
  } finally {
    await pool.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an encoder that fails to start fails the render with ffmpeg\'s error, instead of waiting forever', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-fails-'));
  try {
    /* noise: frames too big for the pipe to take while no one reads it */
    writeFileSync(join(dir, 'index.html'), '<!doctype html><body style="margin:0"><canvas width="1280" height="720"></canvas><script>'
      + 'const c = document.querySelector("canvas").getContext("2d"), img = c.createImageData(1280, 720);'
      + 'window.film = { duration: 1, width: 1280, height: 720, frame(t) { let s = 1 + Math.round(t * 30);'
      + 'for (let i = 0; i < img.data.length; i++) { s = (s * 1103515245 + 12345) % 2147483648; img.data[i] = i % 4 === 3 ? 255 : s & 255; }'
      + 'c.putImageData(img, 0, 0); } };</script>');
    await assert.rejects(render([dir], { out: join(dir, 'out.mp4'), workers: 1, format: { video: ['-c:v', 'no_such_encoder'] } }), /^Error: ffmpeg: .*no_such_encoder/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page that loaded once and then does not in time costs no render: it is loaded again, and a browser more is done without (#899)', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 90_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-late-page-'));
  const out = join(dir, 'out.mp4');
  const late = () => Object.assign(new Error('page.goto: Timeout 60000ms exceeded.'), { name: 'TimeoutError' });
  const original = FilmPage.open;
  try {
    writeFileSync(join(dir, 'page.html'), '<!doctype html><body style="margin:0;background:#246"><script>window.film = { duration: 2, frame() {} };</script>');
    const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'page', src: 'page.html', time: [0, 2] }] }] });
    writeFileSync(join(dir, 'film.html'), timeline);
    /* `scale`: one tab, not the one the film was read in; else two, that one drawing at once (a film known to be pages alone, as Studio gives it) */
    for (const { opts, fails, opens } of [{ opts: { workers: 1, scale: 0.5, timeline }, fails: [2], opens: 3 }, { opts: { workers: 2, timeline }, fails: [2], opens: 2 }]) {
      let count = 0;
      const open = t.mock.method(FilmPage, 'open', (...args) => (fails.includes(++count) ? Promise.reject(late()) : original.apply(FilmPage, args)));
      try {
        const made = await render([dir], { ...opts, out, fps: 10, silent: true, hardware: false, onProgress() {} });
        assert.equal(await framesIn(made.out), 20);
        assert.equal(count, opens);
      } finally { open.mock.restore(); }
    }
    /* one that never loads again ends the render, for its next try */
    let count = 0;
    const open = t.mock.method(FilmPage, 'open', (...args) => (++count > 1 ? Promise.reject(late()) : original.apply(FilmPage, args)));
    try {
      await assert.rejects(render([dir], { workers: 1, scale: 0.5, timeline, out, fps: 10, silent: true, hardware: false, onProgress() {} }), /page\.goto: Timeout/);
      assert.equal(count, 3);
    } finally { open.mock.restore(); }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed encode is the error told, and leaves no chunk cut off nor a claim on its folder', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-failed-'));
  const out = join(dir, 'out.mp4');
  try {
    writeFileSync(join(dir, 'index.html'), '<!doctype html><body><script>window.film = { duration: 1, width: 320, height: 180, frame() {} };</script>');
    await assert.rejects(render([dir], { out, workers: 1, onProgress() {}, format: { video: ['-c:v', 'no_such_encoder'] } }), /^Error: ffmpeg: .*no_such_encoder/);
    assert.deepEqual(readdirSync(chunkFolder(join(dir, '.openfilm', 'cache', 'render'), out)), ['resume.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a render whose process died partway is resumed from the chunks it finished, frame for frame the same as one drawn whole; one cancelled on purpose leaves none', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-resume-'));
  const page = (hue) => `<!doctype html><body style="margin:0"><script>window.film = { duration: 4, width: 320, height: 180, frame(t) { document.body.style.background = \`hsl(\${${hue} + t * 90}, 80%, 50%)\`; } };</script>`;
  const frames = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v', '-f', 'framemd5', '-'], { encoding: 'utf8' }).split('\n').filter((l) => /^\d/.test(l)).map((l) => l.split(',').at(-1).trim());
  /* the software encoder: what a chip's encoder makes of the same frames may differ by a bit, run to run */
  const opts = { workers: 1, hardware: false };
  const out = join(dir, 'resumed.mp4');
  const kept = chunkFolder(join(dir, '.openfilm', 'cache', 'render'), out);
  /* a render in a process of its own, killed outright once it has drawn `frame` frames: a crash, the app quit */
  const diedAt = (frame) => new Promise((done, fail) => {
    const script = `import { render } from ${JSON.stringify(pathToFileURL(fileURLToPath(new URL('./render.mjs', import.meta.url))).href)};
      render([${JSON.stringify(dir)}], { workers: 1, hardware: false, out: ${JSON.stringify(out)}, onProgress(n) { if (n >= ${frame}) process.kill(process.pid, 'SIGKILL'); } }).then(() => { console.error('ended'); process.exit(3); });`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('exit', (code, signal) => (signal === 'SIGKILL' || (process.platform === 'win32' && code === 1) ? done() : fail(new Error(`the render was not killed: exit ${code} ${signal}\n${err}`))));
  });
  try {
    writeFileSync(join(dir, 'index.html'), page(0));
    /* four chunks of a second: died in the third, the first two are kept */
    await diedAt(70);
    assert.deepEqual(readdirSync(kept).filter((n) => n.startsWith('chunk-')).sort(), ['chunk-0-30.mp4', 'chunk-30-60.mp4']);
    const told = [];
    const resumed = await render([dir], { ...opts, out, onProgress(done) { told.push(done); } });
    assert.ok(resumed.lines.includes('  2 of 4 chunks were drawn by a render that stopped, and used'), resumed.lines.join('\n'));
    assert.equal(told[0], 60, 'its progress starts at the frames kept');
    assert.equal(existsSync(kept), false, 'a render that ended takes its chunks away');
    const whole = await render([dir], { ...opts, out: join(dir, 'whole.mp4') });
    assert.equal(whole.lines.some((l) => /chunks were drawn/.test(l)), false);
    const resumedFrames = frames(resumed.out);
    assert.equal(resumedFrames.length, 120);
    assert.deepEqual(resumedFrames, frames(whole.out));

    /* cancelled on purpose: nothing kept (an export's chunks are large, and out of sight) */
    const stop = new AbortController();
    await assert.rejects(render([dir], { ...opts, out, signal: stop.signal, onProgress(done) { if (done >= 70) stop.abort(); } }), /cancelled/);
    assert.equal(existsSync(kept), false, 'a cancelled render leaves no chunks');

    /* The same encoder but master capture: JPEG chunks cannot become part of a PNG/fine export. */
    await diedAt(40);
    const fine = await render([dir], { ...opts, out, fine: true });
    assert.equal(fine.lines.some((l) => /chunks were drawn/.test(l)), false, 'fine capture does not reuse ordinary chunks');

    /* died again, then the page changed: every chunk is drawn anew */
    await diedAt(40);
    writeFileSync(join(dir, 'index.html'), page(180));
    const changed = await render([dir], { ...opts, out });
    assert.equal(changed.lines.some((l) => /chunks were drawn/.test(l)), false);
    assert.notDeepEqual(frames(changed.out), resumedFrames);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a file a page asked for and did not find is part of what its chunks were drawn from: once it is there, a render that died is not resumed', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-missing-'));
  const out = join(dir, 'out.mp4');
  const kept = chunkFolder(join(dir, '.openfilm', 'cache', 'render'), out);
  const frames = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v', '-f', 'framemd5', '-'], { encoding: 'utf8' }).split('\n').filter((l) => /^\d/.test(l)).map((l) => l.split(',').at(-1).trim());
  /* a logo over the picture, from a file not there yet: the page draws without it */
  const logo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
  try {
    writeFileSync(join(dir, 'index.html'), `<!doctype html><body style="margin:0;background:#246"><img id="logo" src="logo.png" style="position:absolute;left:0;top:0;width:160px;height:90px"><script>window.film = { duration: 4, width: 320, height: 180, frame(t) {} };</script>`);
    const script = `import { render } from ${JSON.stringify(pathToFileURL(fileURLToPath(new URL('./render.mjs', import.meta.url))).href)};
      render([${JSON.stringify(dir)}], { workers: 1, hardware: false, out: ${JSON.stringify(out)}, onProgress(n) { if (n >= 70) process.kill(process.pid, 'SIGKILL'); } }).then(() => process.exit(3));`;
    await new Promise((done, fail) => spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'ignore' })
      .on('exit', (code, signal) => (signal === 'SIGKILL' || (process.platform === 'win32' && code === 1) ? done() : fail(new Error(`not killed: ${code} ${signal}`)))));
    assert.deepEqual(readdirSync(kept).filter((n) => n.startsWith('chunk-')).sort(), ['chunk-0-30.mp4', 'chunk-30-60.mp4']);
    const manifest = JSON.parse(readFileSync(join(kept, 'resume.json'), 'utf8'));
    assert.equal(manifest.files[join(dir, 'logo.png')], '', 'the file missing is known, as missing');
    writeFileSync(join(dir, 'logo.png'), logo);
    const after = await render([dir], { workers: 1, hardware: false, out });
    assert.equal(after.lines.some((l) => /chunks were drawn/.test(l)), false, 'nothing drawn without the logo is used');
    const all = frames(after.out);
    assert.equal(all.length, 120);
    assert.equal(new Set(all).size, 1, 'every frame alike: the logo is on the first second as on the last');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed encode is the error told, even when its chunk folder cannot be removed', { skip: (!hasFfmpeg && 'no ffmpeg') || (process.platform === 'win32' && 'no read-only folders') || (process.getuid?.() === 0 && 'root removes anything'), timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-held-'));
  const out = join(dir, 'out.mp4');
  /* the folder this render keeps its chunks in, with a file in it, in a read-only folder: it cannot be removed, as on
     Windows while an encoder still exiting holds a file of it */
  const renderDir = join(dir, '.openfilm', 'cache', 'render');
  const kept = chunkFolder(renderDir, out);
  try {
    writeFileSync(join(dir, 'index.html'), '<!doctype html><body><script>window.film = { duration: 1, width: 320, height: 180, frame() {} };</script>');
    mkdirSync(kept, { recursive: true });
    writeFileSync(join(kept, 'held'), '');
    chmodSync(renderDir, 0o555);
    await assert.rejects(render([dir], { out, workers: 1, onProgress() {}, format: { video: ['-c:v', 'no_such_encoder'] } }), /^Error: ffmpeg: .*no_such_encoder/);
    const stop = new AbortController();
    stop.abort();
    await assert.rejects(render([dir], { out, workers: 1, onProgress() {}, signal: stop.signal }), /^Error: cancelled/);
  } finally {
    chmodSync(renderDir, 0o755);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an encoder out of memory is said plainly, with fewer browsers to try', () => {
  const x264 = new Error('ffmpeg: x264 [error]: malloc of size 6220800 failed\nError while opening encoder');
  assert.equal(outOfMemory(x264, 4).code, 'ENCODER_OOM');
  assert.match(outOfMemory(x264, 5).message, /^ffmpeg ran out of memory with 5 browsers rendering at once: try fewer, for example --workers 2\nffmpeg: x264/);
  assert.match(outOfMemory(new Error('ffmpeg: exit 3221225495'), 2).message, /--workers 1\n/, 'Windows ended it for lack of memory');
  assert.match(outOfMemory(x264, 1).message, /^ffmpeg ran out of memory: close other apps and try again\n/);
  const other = new Error('ffmpeg: Unknown encoder');
  assert.equal(outOfMemory(other, 5), other, 'any other error is told as it is');
  const gpu = new Error('ffmpeg: OpenEncodeSessionEx failed: out of memory (10)');
  assert.equal(outOfMemory(gpu, 4), gpu, 'an NVENC session failure keeps the CPU fallback');
  const busy = new Error('ffmpeg: OpenEncodeSessionEx failed: out of memory (10)');
  assert.equal(outOfMemory(busy, 5, 'h264_nvenc'), busy, 'a full NVENC session pool is not system memory exhaustion');
});

test('automatic browser count fits the CPU, free memory and number of frames', () => {
  const GB = 2 ** 30;
  assert.equal(defaultWorkers({ cores: 4, available: 6.5 * GB }), 3, 'an M5 with 16 GB, 41% free');
  assert.equal(defaultWorkers({ cores: 4, efficiencyCores: 6, available: 6.5 * GB }), 3, 'memory still limits Apple silicon');
  assert.equal(defaultWorkers({ cores: 4, efficiencyCores: 6, available: 12 * GB }), 5, 'more work fits with memory to spare');
  assert.equal(defaultWorkers({ cores: 4, available: 3 * GB }), 1, 'little memory free: one, never swapping');
  assert.equal(defaultWorkers({ cores: 12, available: 48 * GB }), 4, 'a big machine: four, as one graphics chip takes no more');
  assert.equal(defaultWorkers({ cores: 2, available: 16 * GB }), 1, 'two cores: one left for the person');
  assert.equal(defaultWorkers({ cores: 8, available: 32 * GB }, 100), 1, 'a short render: one browser, its start not worth more');
  assert.equal(defaultWorkers({ cores: 8, available: 32 * GB }, 240), 4);
  /* past 1080p each takes more, its encoder's most: a 4K master in x264 took five browsers on a 16 GB Mac, whose
     encoders alone held 14 GB, and the render failed once it swapped */
  const m5 = { cores: 4, efficiencyCores: 6, available: 12 * GB };
  assert.equal(workerMemory({ w: 1920, h: 1080 }), workerMemory({ w: 1920, h: 1080 }, false), 'at 1080p as before');
  assert.equal(defaultWorkers(m5, Infinity, workerMemory({ w: 1920, h: 1080 })), 5);
  assert.equal(defaultWorkers(m5, Infinity, workerMemory({ w: 3840, h: 2160 })), 2, '4K in x264');
  assert.equal(defaultWorkers({ ...m5, available: 10 * GB }, Infinity, workerMemory({ w: 2160, h: 3840 })), 1, 'upright, the same');
  assert.ok(workerMemory({ w: 3840, h: 2160 }, false) < workerMemory({ w: 3840, h: 2160 }), 'the chip\'s encoder holds less');
  const { cores, available } = machine();
  assert.ok(cores >= 1 && available > 0 && available <= totalmem(), `this machine: ${cores} cores, ${available} bytes free`);
});

test('Windows counts simultaneous source decoders and both encoders when choosing browsers', () => {
  const GB = 2 ** 30;
  const size = { w: 2560, h: 1440 };
  assert.equal(machine(0).available, 0, 'exhausted commit headroom is respected even with free RAM');
  assert.ok(machine(1 * GB).available <= GB, 'physical RAM and commit headroom are never added together');
  const source = { w: 2160, h: 3840 };
  const layers = [
    { ...source, at: 0, end: 2 }, { ...source, at: 2, end: 5 },
    { ...source, at: 3, end: 4 }, { ...source, at: 3, end: 5 }, { ...source, at: 3, end: 6 },
  ];
  const peak = peakDecoderMemory(layers);
  assert.equal(peak, 4 * decoderMemory(source));
  assert.equal(peakDecoderMemory(layers, [[0, 3], [5, 6]]), decoderMemory(source), 'cuts and omitted ranges use no extra surfaces');
  assert.equal(peakDecoderMemory(layers, [[3.5, 3.6]]), peak, 'selection starts inside a stack');
  const cost = peakWorkerMemory(size, peak);
  const workers = (gb, each) => defaultWorkers({ cores: 8, available: gb * GB }, 277, each);
  assert.equal(workers(12, workerMemory(size)), 4, 'historical 1440p estimate');
  assert.equal(workers(12, peakWorkerMemory(size)), 2);
  assert.equal(workers(12, cost), 1, 'four 4K layers');
  assert.equal(workers(28, cost), 4, 'enough physical RAM for all four browsers');
  assert.equal(moreWorkers(1, 4, cost, { available: 6 * GB }), 0, 'a draft cannot grow into postprocessing space');
  assert.equal(moreWorkers(1, 4, cost, { available: 9 * GB }), 1);
});

test('a render runs below the person\'s own apps, with every process it starts', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-priority-'));
  try {
    /* a project Studio has shown before (`.openfilm/opened`), so the command goes straight to the render */
    writeFileSync(join(dir, 'p.html'), '<!doctype html><body><script>window.film = { duration: 3, width: 320, height: 180, frame() {} };</script>');
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'p', src: 'p.html', at: 0, time: [0, 3] }] }] }));
    mkdirSync(join(dir, '.openfilm'));
    writeFileSync(join(dir, '.openfilm', 'opened'), '');
    const child = spawn(process.execPath, [fileURLToPath(new URL('bin/openfilm.mjs', import.meta.resolve('openfilm/package.json'))), 'film', 'render', '0-3', '--workers', '1', '--out', join(dir, 'out.mp4')], { cwd: dir, stdio: 'ignore' });
    const ended = new Promise((done) => child.on('exit', done));
    /* read until it is lowered: the process may start at another nice value (a CI runner's is not 0) */
    let priority = null;
    for (const end = Date.now() + 20_000; priority !== 10 && child.exitCode == null && Date.now() < end;) {
      try { priority = getPriority(/** @type {number} */ (child.pid)); } catch { break; }
      await new Promise((r) => setTimeout(r, 50));
    }
    await ended;
    assert.equal(priority, 10);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a transparent page comes out the same however many browsers share it', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-split-'));
  try {
    /* soft, see-through shapes turning over nothing: where a tab's first pictures used to come out a level off */
    writeFileSync(join(dir, 'page.html'), `<!doctype html><style>html,body{margin:0;width:960px;height:540px;background:transparent}
.b{position:absolute;width:120px;height:120px;border-radius:24px;background:linear-gradient(135deg,hsla(200,80%,60%,.8),hsla(320,80%,40%,.6));box-shadow:0 16px 48px rgba(0,0,0,.4)}</style>
<body><script>const els=[];for(let k=0;k<24;k++){const d=document.createElement('div');d.className='b';document.body.appendChild(d);els.push(d)}
window.film={duration:2,width:960,height:540,frame(t){els.forEach((d,k)=>{const a=t*0.9+k*0.37;d.style.transform='translate('+(480+Math.cos(a)*(150+k*8)-60)+'px,'+(270+Math.sin(a*1.3)*(100+k*4)-60)+'px) rotate('+(a*60)+'deg) scale('+(0.6+0.4*Math.sin(a+k))+')'})}};</script></body>`);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 960, h: 540 }, tracks: [{ clips: [{ src: 'page.html', id: 'page' }] }] }));
    const format = { video: ['-c:v', 'png'], pix: 'format=rgba' };
    const sums = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'format=rgba', '-f', 'framemd5', '-']).toString().split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop());
    const drawn = [];
    for (const workers of [1, 3]) {
      const out = join(dir, `w${workers}.mov`);
      await render([dir], { out, workers, alpha: true, silent: true, onProgress() {}, format });
      drawn.push(sums(out));
    }
    assert.equal(drawn[0].length, 60);
    assert.deepEqual(drawn[1].map((s, i) => (s === drawn[0][i] ? '' : i)).filter(String), [], 'no frame differs');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('transparent RLE chunks retain PNG pixels across browser and chunk boundaries', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-rle-'));
  try {
    writeFileSync(join(dir, 'index.html'), `<!doctype html><style>html,body{margin:0;width:320px;height:180px;background:transparent}
#a{position:absolute;left:20px;top:20px;width:130px;height:100px;background:linear-gradient(90deg,rgba(17,99,213,.01),rgba(250,31,111,.9));box-shadow:0 6px 10px rgba(1,2,3,.004)}
#b{position:absolute;left:160px;top:90px;width:90px;height:70px;background:rgba(27,145,62,.5)}</style><div id="a"></div><div id="b"></div>
<script>window.film={duration:2.2,width:320,height:180,frame(t){document.getElementById('b').style.transform='translateX('+Math.floor(t*25)+'px)'}}</script>`);
    const sums = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'format=rgba', '-f', 'framemd5', '-']).toString()
      .split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop());
    const all = [];
    for (const [codec, pix, workers] of [['png', 'rgba', 1], ['qtrle', 'argb', 1], ['qtrle', 'argb', 3]]) {
      const out = join(dir, `${codec}-${workers}.mov`);
      await render([dir], { out, workers, alpha: true, silent: true, fps: 25, onProgress() {}, format: { video: ['-c:v', codec], pix: `format=${pix}` } });
      all.push(sums(out));
    }
    assert.equal(all[0].length, 55);
    assert.deepEqual(all[1], all[0], 'every alpha and color sample survives the format change');
    assert.deepEqual(all[2], all[0], 'delta packets join at independent chunk keyframes');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('static picture holds retain all frame pixels and the clock across chunk boundaries', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-holds-'));
  try {
    writeFileSync(join(dir, 'index.html'), `<!doctype html><style>html,body{margin:0;background:transparent}#a{position:absolute;left:19px;top:21px;width:160px;height:90px;border-radius:13px}</style><div id="a"></div>
<script>window.film={duration:2.2,width:320,height:180,frame(t){document.getElementById('a').style.background=t<.44?'rgba(17,99,213,.6)':'rgba(250,31,111,.4)'}}</script>`);
    const options = { workers: 3, alpha: true, silent: true, fps: 25, onProgress() {}, format: { video: ['-c:v', 'qtrle'], pix: 'format=argb' } };
    const plain = await render([dir], { ...options, out: join(dir, 'plain.mov') });
    const held = await render([dir], { ...options, out: join(dir, 'held.mov'), frameHolds: [0, 11, 54] });
    const pixels = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'format=rgba', '-f', 'framemd5', '-']).toString();
    assert.equal(pixels(held.out), pixels(plain.out));
    assert.equal(held.heldFrames, 50);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('frames as the browser drew them are its PNGs as they came; a stretch its documents say stands still is drawn once at its end, the frames the same as drawn whole; a page moved by its style sheet\'s rules or its own requestAnimationFrame loop is drawn frame by frame', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-as-drawn-'));
  try {
    /* a card that comes in over 0.8 s and then stands; at 2.2 s its body's data changes, and nothing shows it */
    writeFileSync(join(dir, 'card.html'), `<!doctype html><style>html,body{margin:0;width:320px;height:180px;background:transparent}
.c{position:absolute;left:40px;top:60px;width:160px;height:50px;border-radius:14px;background:rgba(240,240,255,.85);box-shadow:0 4px 14px rgba(0,0,0,.5);animation:in .8s ease-out both}
@keyframes in{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:none}}</style><div class="c"></div>
<script>window.film={duration:3,width:320,height:180,frame(t){document.body.dataset.s=t<2.2?'a':'b'}}</script>`);
    /* a box the page moves by its style sheet's rule: its document's markup never changes */
    writeFileSync(join(dir, 'rule.html'), `<!doctype html><style>html,body{margin:0;width:320px;height:180px;background:transparent}
.box{position:absolute;left:0;top:50px;width:40px;height:40px;background:#fa0}</style><div class="box"></div>
<script>window.film={duration:3,width:320,height:180,frame(t){document.styleSheets[0].cssRules[1].style.left=Math.round(t*80)+'px'}}</script>`);
    /* a box its own requestAnimationFrame loop moves (frame() does nothing), back where it was every 29 frames: the
       last frame of each second's part is its first's */
    writeFileSync(join(dir, 'loop.html'), `<!doctype html><style>html,body{margin:0;width:320px;height:180px;background:transparent}
.box{position:absolute;left:0;top:50px;width:40px;height:40px;background:#0af}</style><div class="box"></div>
<script>const box=document.querySelector('.box');(function loop(){box.style.transform='translateX('+(Math.round(performance.now()/1000*30)%29)*8+'px)';requestAnimationFrame(loop)})();
window.film={duration:3,width:320,height:180,frame(t){}}</script>`);
    const sums = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'format=rgba', '-f', 'framemd5', '-']).toString().split('\n').filter((l) => l && !l.startsWith('#'));
    const options = { alpha: true, silent: true, fps: 30, workers: 1, onProgress() {}, format: AS_DRAWN };
    const held = {};
    for (const name of ['card', 'rule', 'loop']) {
      writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: name, src: `${name}.html` }] }] }));
      const whole = await render([dir], { ...options, out: join(dir, `${name}-whole.mov`) });
      const still = await render([dir], { ...options, out: join(dir, `${name}-held.mov`), holdStill: true });
      assert.equal(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,nb_frames', '-of', 'csv=p=0', still.out]).toString().trim(), 'png,90');
      assert.deepEqual(sums(still.out), sums(whole.out), `${name}: every frame as drawn whole`);
      held[name] = still.heldFrames ?? 0;
      /* what drawing took, for an export's log: every frame sought and captured once, with each part's two first;
         a frame held is neither */
      assert.ok(whole.drawing.seeks === whole.drawing.captures && whole.drawing.captures >= 90 && whole.drawing.captureMs > 0, JSON.stringify(whole.drawing));
      assert.equal(still.drawing.captures, whole.drawing.captures - held[name], `${name}: ${JSON.stringify(still.drawing)}`);
      assert.ok(whole.gpu.renderer && whole.gpu.switches.some((s) => /gpu-rasterization$/.test(s)), JSON.stringify(whole.gpu));
    }
    /* the card stands from 0.8 s: all but the frame each part starts with and the one that checks its stretch (58 in
       three parts of a second) */
    assert.ok(held.card > 40, `${held.card} frames held`);
    assert.deepEqual([held.rule, held.loop], [0, 0], 'drawn frame by frame');
    await assert.rejects(render([dir], { ...options, samples: 2, out: join(dir, 'blur.mov') }), /one PNG a frame/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('more browsers join a render as memory frees, never past its most nor into what the machine keeps', () => {
  const gb = 2 ** 30;
  assert.equal(moreWorkers(2, 6, 1.5 * gb, { available: 8 * gb }), 4, 'four fit in the 6 GB over what is kept');
  assert.equal(moreWorkers(2, 3, 1.5 * gb, { available: 8 * gb }), 1, 'no more than its most');
  assert.equal(moreWorkers(2, 6, 1.5 * gb, { available: 3 * gb }), 0, 'none into what the machine keeps');
  assert.equal(moreWorkers(6, 6, 1.5 * gb, { available: 64 * gb }), 0);
});

test('a render is written once: its chunks straight into the file with the sound, and one chunk with nothing to add moved there', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-once-'));
  try {
    writeFileSync(join(dir, 'p.html'), '<!doctype html><body style="margin:0"><script>window.film = { duration: 1, width: 320, height: 180, frame(t) { document.body.style.background = `hsl(${t * 360}, 80%, 50%)`; } };</script>');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(dir, 'tone.wav')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'p', src: 'p.html', at: 0, time: [0, 1] }] }, { clips: [{ id: 'tone', src: 'tone.wav' }] }] }));
    const probe = (file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames,duration', '-of', 'json', file], { encoding: 'utf8' })).streams;
    for (const [ext, workers] of [['.mp4', 1], ['.mp4', 2], ['.mov', 1], ['.mov', 2]]) {
      const streams = probe((await render([dir], { out: join(dir, `w${workers}${ext}`), workers, onProgress() {} })).out);
      assert.equal(Number(streams.find((s) => s.codec_type === 'video')?.nb_read_frames), 30, `${ext} by ${workers}: its frames`);
      assert.ok(Math.abs(Number(streams.find((s) => s.codec_type === 'audio')?.duration) - 1) < 0.05, `${ext} by ${workers}: its sound`);
    }
    /* the chunk a browser writes is the file, not copied: the same one on the disk */
    const quiet = join(dir, 'quiet.mov');
    const part = join(chunkFolder(join(dir, '.openfilm', 'cache', 'render'), quiet), 'drawing-0-30.mov');
    let ino = null;
    const look = setInterval(() => { if (existsSync(part)) ino = statSync(part).ino; }, 5);
    try {
      await render([dir], { out: quiet, workers: 1, silent: true, onProgress() {} });
    } finally {
      clearInterval(look);
    }
    assert.ok(ino != null, 'the part was seen while drawn');
    /* Windows may hold the part a moment after ffmpeg ends (an antivirus reading it): then it is copied, as before */
    if (process.platform !== 'win32') assert.equal(statSync(quiet).ino, ino);
    assert.equal(probe(quiet).length, 1, 'no sound asked for');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page drawn opaque until a pixel shows through is drawn again with its alpha, in the same tabs', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-opaque-'));
  let started = 0;
  const pool = new BrowserPool({ start: () => { started++; return launch(); } });
  try {
    /* both fill the frame for 4 s; `blink` lets everything through at 0.4 s (frame 10 at 25 fps) */
    const page = (clearAt) => `<!doctype html><body style="margin:0;width:320px;height:180px"><script>window.film={duration:4,width:320,height:180,frame(t){
document.body.style.background=${clearAt === null ? 'false' : `Math.abs(t-${clearAt})<0.01`}?'transparent':'hsl('+Math.round(t*90)+',70%,40%)'}}</script></body>`;
    writeFileSync(join(dir, 'blink.html'), page(0.4));
    writeFileSync(join(dir, 'solid.html'), page(null));
    const formats = { format: { video: ['-c:v', 'libx264', '-crf', '16'], pix: 'format=yuv420p' }, clear: { video: ['-c:v', 'png'], pix: 'format=rgba' } };
    const ask = (name, onProgress = () => {}) => render([join(dir, `${name}.html`)], { alpha: true, silent: true, fps: 25, workers: 1, browsers: pool, ...formats, out: join(dir, `${name}.mov`), onProgress });
    const probe = (file) => execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_name,pix_fmt,nb_read_frames', '-of', 'csv=p=0', file]).toString().trim();
    const drawn = [];
    const blink = await ask('blink', (done) => drawn.push(done));
    assert.deepEqual([blink.clear, blink.encoder], [true, 'png']);
    /* opaque to a few frames past the clear one, then again from the first */
    const again = drawn.findIndex((d, i) => i && d < drawn[i - 1]);
    assert.ok(again > 0 && drawn[again - 1] >= 10 && drawn[again - 1] < 40, `drawn again after ${drawn[again - 1]} of 100 frames`);
    assert.equal(probe(blink.out), 'png,rgba,100');
    const at10 = execFileSync('ffmpeg', ['-v', 'error', '-i', blink.out, '-vf', 'select=eq(n\\,10),format=rgba,crop=1:1:10:10', '-frames:v', '1', '-f', 'rawvideo', '-']);
    assert.equal(at10[3], 0, 'that frame clear');
    const solid = await ask('solid');
    assert.deepEqual([solid.clear, solid.encoder], [false, 'libx264']);
    assert.equal(probe(solid.out), 'h264,yuv420p,100', 'every frame read and none clear: written as it was drawn');
    assert.equal(started, 1, 'one browser for both pages');
  } finally {
    await pool.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--subtitles burns the project\'s subtitles into its film, named as its render is; a page of it, or a film with none, is refused', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-subs-'));
  try {
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'page.html'), '<!doctype html><body style="margin:0;background:#204080"><script>window.film = { duration: 2, width: 640, height: 360, frame() {} };</script>');
    writeFileSync(join(dir, 'film.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=640, height=360"></head>'
      + '<body><section><iframe src="page.html"></iframe></section><section><audio src="assets/vo.wav"></audio></section></body></html>');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ac', '1', '-ar', '48000', join(dir, 'assets', 'vo.wav')]);
    writeFileSync(join(dir, 'assets', 'vo.vtt'), 'WEBVTT\n\n00:00:00.500 --> 00:00:01.800\nBurned in\n');
    const quiet = { workers: 1, silent: true, onProgress() {}, fps: 10 };
    /* the bottom third of frame n, in grey, and how many of its pixels differ from another's */
    const bottom = (file, n) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n}),crop=iw:ih/3:0:ih*2/3,format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-']);
    const changed = (a, b) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 48 ? 1 : 0), 0);
    const plain = await render([dir], { ...quiet, out: join(dir, 'plain.mp4') });
    const burned = await render([dir], { ...quiet, subtitles: true, out: join(dir, 'burned.mp4') });
    assert.equal(changed(bottom(plain.out, 2), bottom(plain.out, 10)), 0, 'without it, the bottom of the picture stays the same');
    assert.equal(changed(bottom(burned.out, 2), bottom(plain.out, 2)), 0, 'before the line, the picture is the film\'s');
    assert.ok(changed(bottom(burned.out, 10), bottom(burned.out, 2)) > 200, 'during the line, it is drawn at the bottom');
    assert.deepEqual(readdirSync(join(dir, '.openfilm', 'cache', 'export')).filter((n) => n.startsWith('burn-')), [], 'the burn page is removed');
    const past = await render([dir, '1-5'], { ...quiet, subtitles: true });
    assert.equal(basename(past.out), `${basename(dir)}-1-2.mp4`, 'a range past the end is named as it was rendered, as a plain render names it');
    await assert.rejects(render([join(dir, 'page.html')], { ...quiet, subtitles: true }), /into the project's film: render the project's folder, not page\.html/);
    rmSync(join(dir, 'assets', 'vo.vtt'));
    await assert.rejects(render([dir], { ...quiet, subtitles: true, out: join(dir, 'none.mp4') }), /no subtitles to burn in/);
    /* with a caption track, the subtitles are the film's picture: rendered as it is */
    mkdirSync(join(dir, 'captions'));
    writeFileSync(join(dir, 'captions', 'c.vtt'), 'WEBVTT\n\n00:00:00.500 --> 00:00:01.800\nOn the track\n');
    writeFileSync(join(dir, 'film.html'), readFileSync(join(dir, 'film.html'), 'utf8').replace('<body>', '<body><section><track kind="captions" src="captions/c.vtt"></section>'));
    const tracked = await render([dir], { ...quiet, subtitles: true, out: join(dir, 'tracked.mp4') });
    assert.ok(changed(bottom(tracked.out, 10), bottom(tracked.out, 2)) > 200, 'the caption track drawn');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a sound\'s volume over its time is heard in the exported movie as the film has it: each point\'s level, its line between them', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-levels-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'page.html'), '<!doctype html><body style="margin:0;background:#204080"><script>window.film = { duration: 6, width: 160, height: 90, frame() {} };</script>');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=8:sample_rate=48000', '-ac', '2', join(dir, 'assets', 'bed.wav')]);
  /* the file from its second 1, on the film from 0: full until the film's 1 s (the file's 2 s), down to 1/8 at 2 s,
     held, up again from 4 s to 5 s */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'p', src: 'page.html' }] },
    { clips: [{ id: 'bed', src: 'assets/bed.wav', time: [1, 7], overrides: [{ volume: [[2, 1], [3, 0.125], [5, 0.125], [6, 1]] }] }] },
  ] }));
  const done = await render([dir], { workers: 1, silent: false, onProgress() {}, fps: 10, hardware: false, out: join(dir, 'film.mp4') });
  const wav = join(dir, 'heard.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', done.out, '-map', '0:a', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
  const data = readFileSync(wav);
  let at = 12;
  while (data.toString('ascii', at, at + 4) !== 'data') at += 8 + data.readUInt32LE(at + 4);
  const rate = data.readUInt32LE(24);
  const level = (/** @type {number} */ s) => {
    const from = Math.round((s - 0.05) * rate), to = Math.round((s + 0.05) * rate);
    let sum = 0;
    for (let i = from; i < to; i++) { const v = data.readInt16LE(at + 8 + i * 2) / 32768; sum += v * v; }
    return Math.sqrt(sum / (to - from));
  };
  const full = level(0.5);
  assert.ok(full > 0.01, `the sound is heard: ${full}`);
  const db = (/** @type {number} */ s) => 20 * Math.log10(level(s) / full);
  const near = (/** @type {number} */ s, /** @type {number} */ want, /** @type {string} */ what) => assert.ok(Math.abs(db(s) - want) < 0.3, `${what}: ${db(s).toFixed(2)} dB, not ${want.toFixed(2)} dB`);
  near(3, 20 * Math.log10(0.125), 'held at 1/8 between two points at it');
  /* half way down: cube roots 1 and 1/2 meet at 3/4, a level of 27/64 */
  near(1.5, 20 * Math.log10(27 / 64), 'half way down');
  near(5.5, 0, 'back up after its last point');
});

test('sounds that add up past full scale are caught under the ceiling in any render: a film never clips', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-limit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'page.html'), '<!doctype html><body style="margin:0;background:#204080"><script>window.film = { duration: 2, width: 160, height: 90, frame() {} };</script>');
  /* two sounds each near full scale, in phase on two tracks: together twice it */
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'aevalsrc=0.9*sin(2*PI*220*t):s=48000:d=2', '-c:a', 'pcm_f32le', join(dir, 'assets', 'a.wav')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'p', src: 'page.html' }] }, { clips: [{ id: 'a', src: 'assets/a.wav' }] }, { clips: [{ id: 'b', src: 'assets/a.wav' }] },
  ] }));
  const { loudnessOf } = await import('./loudness.mjs');
  for (const name of ['film.mp4', 'film.mov']) {
    const done = await render([dir], { workers: 1, silent: false, onProgress() {}, fps: 10, hardware: false, out: join(dir, name) });
    const { peak } = await loudnessOf(done.out);
    assert.ok(peak <= -0.5, `${name}: true peak ${peak} dBTP`);
  }
});

test('--loudness brings the sound to the target with true peaks under -1 dBTP, the picture as drawn; a target out of range is refused (#323)', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-loud-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'page.html'), '<!doctype html><body style="margin:0;background:#204080"><script>window.film = { duration: 3, width: 320, height: 180, frame() {} };</script>');
  /* a quiet voice, and a knock at 1 s on another track: lavfi's sine is at 1/8, so the knock is about -18.6 dBFS, still caught by the limiter once turned up */
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=3', '-af', 'volume=-28dB', '-ac', '1', '-ar', '48000', join(dir, 'assets', 'vo.wav')]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=900:duration=0.01', '-af', 'volume=-0.5dB', '-ac', '1', '-ar', '48000', join(dir, 'assets', 'knock.wav')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'p', src: 'page.html' }] }, { clips: [{ id: 'vo', src: 'assets/vo.wav' }] }, { clips: [{ id: 'k', src: 'assets/knock.wav', at: 1 }] },
  ] }));
  /* software encoding: h264_videotoolbox on macOS gives different bytes each time */
  const quiet = { workers: 1, silent: true, onProgress() {}, fps: 10, hardware: false };
  const plain = await render([dir], { ...quiet, silent: false, out: join(dir, 'plain.mp4') });
  const loud = await render([dir], { ...quiet, silent: false, loudness: -16, out: join(dir, 'loud.mp4') });
  const { loudnessOf } = await import('./loudness.mjs');
  const was = await loudnessOf(plain.out);
  const now = await loudnessOf(loud.out);
  assert.ok(was.lufs < -25, `the mix as it is: ${was.lufs} LUFS`);
  assert.ok(Math.abs(now.lufs - -16) <= 0.5, `integrated loudness ${now.lufs}`);
  assert.ok(now.peak <= -1, `true peak ${now.peak}`);
  assert.ok(loud.lines.some((l) => /^♪ sound at -16 LUFS: .* → .*LUFS · true peak .* dBTP$/.test(l)), loud.lines.join('\n'));
  /* the picture is the same stream: not encoded again for the sound */
  const video = (/** @type {string} */ file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v', '-c', 'copy', '-f', 'md5', '-'], { encoding: 'utf8' });
  assert.equal(video(loud.out), video(plain.out));
  await assert.rejects(render([dir], { ...quiet, loudness: -3, out: join(dir, 'bad.mp4') }), /--loudness is a target from -70 to -5 LUFS/);
  /* a render without sound (silent) has nothing to bring there, and says nothing of it */
  const mute = await render([dir], { ...quiet, loudness: -16, out: join(dir, 'mute.mp4') });
  assert.ok(!mute.lines.some((l) => /loudness/.test(l)), 'a silent render (no sound asked) says nothing of it');
});

test('a render at a scale between two pixels writes an even picture, and says the size it wrote', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-even-'));
  try {
    writeFileSync(join(dir, 'index.html'), '<!doctype html><body style="margin:0"><div style="width:320px;height:180px"></div><script>window.film = { duration: 0.2, width: 320, height: 180, frame() {} };</script>');
    const quiet = { workers: 1, silent: true, onProgress() {} };
    const sizeOf = (/** @type {string} */ file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file], { encoding: 'utf8' })).streams[0];
    /* 320 x .667 is 213.4 and 320 x .333 is 106.6: the browser's surface came out odd, the file could not be
       re-encoded by anything strict, and the summary named a size the file did not have */
    for (const scale of [0.667, 0.333]) {
      const out = join(dir, `even-${scale}.mp4`);
      const made = await render([dir], { ...quiet, out, scale, fps: 10 });
      const size = sizeOf(out);
      assert.equal(size.width % 2, 0, `scale ${scale}: an even width, got ${size.width}`);
      assert.equal(size.height % 2, 0, `scale ${scale}: an even height, got ${size.height}`);
      assert.ok(made.lines[1].includes(` · ${size.width}×${size.height} · `), `the summary names the size that was written: ${made.lines[1]}`);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', out, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, `again-${scale}.mp4`)], { stdio: 'pipe' });
    }
    /* a scale that already lands even is left exactly as it was */
    const whole = await render([dir], { ...quiet, out: join(dir, 'even-1.mp4'), scale: 1, fps: 10 });
    const same = sizeOf(whole.out);
    assert.equal(same.width, 320, 'a scale that lands even is not resized');
    assert.equal(same.height, 180);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an SDR MP4 drawn from a browser page carries BT.709 container color', { skip: !hasFfmpeg }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-page-mp4-color-'));
  try {
    writeFileSync(join(dir, 'film.html'), '<meta name="viewport" content="width=256,height=144"><section><iframe src="paint.html#t=0,0.2"></iframe></section>');
    writeFileSync(join(dir, 'paint.html'), '<style>body{margin:0;background:#888}</style><script>window.film={width:256,height:144,duration:.2,frame(t){document.body.style.background=t<.1?"#888":"#aaa"}}</script>');
    const out = join(dir, 'page.mp4');
    await render([dir], { out, fps: 10, workers: 1, hardware: false, silent: true });
    const probe = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=nb_frames,color_space,color_primaries,color_transfer,color_range:stream_side_data=side_data_type',
      '-of', 'json', out,
    ], { encoding: 'utf8' }));
    const stream = probe.streams[0];
    assert.equal(Number(stream.nb_frames), 2);
    assert.deepEqual([stream.color_space, stream.color_primaries, stream.color_transfer, stream.color_range],
      ['bt709', 'bt709', 'bt709', 'tv']);
    assert.ok(!stream.side_data_list?.some((item) => item.side_data_type === 'ICC Profile'));
    assert.ok(readFileSync(out).includes(Buffer.from('colrnclx')), 'QuickTime reads BT.709 from the MP4 color box');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a Mac export draws the right source at every mid-chunk cut while later copies are prepared', {
  skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 60_000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-ahead-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clips = ['red', 'blue', 'lime', 'yellow'].map((color, i) => {
    const src = color + '.mp4';
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x72:r=12:d=3',
      '-c:v', 'libx264', '-g', '36', '-pix_fmt', 'yuv420p', join(dir, src)]);
    return { id: color, src, at: i * 0.75, time: [1, 1.75] };
  });
  const timeline = filmHtml({ stage: { w: 128, h: 72 }, tracks: [{ clips }] });
  writeFileSync(join(dir, 'film.html'), timeline);
  const prepare = [];
  const { out } = await render([dir], { out: join(dir, 'out.mp4'), timeline, fps: 12, workers: 2, silent: true,
    straight: false, verifyDolbyPicture: { burn: false }, onProgress() {}, onPrepare(k) { prepare.push(k); } });
  assert.equal(prepare[0], 0);
  assert.equal(prepare.at(-1), 1);
  assert.deepEqual(prepare, [...new Set(prepare)].sort((a, b) => a - b));
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  assert.equal(pixels.length, 36 * 3);
  for (let i = 0; i < 36; i++) {
    const rgb = [...pixels.subarray(i * 3, i * 3 + 3)].map(value => Number(value > 127)).join('');
    assert.equal(rgb, ['100', '001', '010', '110'][Math.floor(i / 9)], 'frame ' + i);
  }
});
test('a Mac memory guard releases a pending frame, retires the browser and allows a clean retry', { skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 60000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-memory-disconnect-'));
  const pool = new BrowserPool();
  const out = join(dir, 'page.mp4');
  const opts = { workers: 1, silent: true, fps: 10, hardware: false, onProgress() {}, browsers: pool, out };
  const original = FilmPage.prototype.capture;
  try {
    writeFileSync(join(dir, 'index.html'), '<!doctype html><body style="margin:0;background:#246"><script>window.film = { duration: 0.5, width: 320, height: 180, frame() {} };</script>');
    // Drop a warm-up read, then a read while the video encoder owns the output.
    for (const lost of [2, 4]) {
      let calls = 0, released = false, disconnected = false, fallback;
      const capture = t.mock.method(FilmPage.prototype, 'capture', async function (...args) {
        if (++calls !== lost) return original.apply(this, args);
        const browser = this.context.browser();
        return new Promise((_, reject) => {
          browser.once('disconnected', () => {
            disconnected = true;
            fallback = setTimeout(() => { released = true; reject(new Error('late screenshot')); }, 5000);
          });
          guard(browser, randomUUID(), { every: 10, read: async () => [MEMORY_MAX_MB + 1] });
        });
      });
      try {
        await assert.rejects(render([dir], opts), BrowserMemoryError);
        assert.ok(disconnected);
        assert.equal(released, false, 'the guard ended the export before the dropped reply');
        assert.equal(existsSync(out), false);
        assert.equal(pool.size, 0);
      } finally {
        clearTimeout(fallback);
        capture.mock.restore();
      }
    }
    const retry = await render([dir], opts);
    assert.equal(retry.out, out);
    assert.ok(statSync(out).size);
  } finally {
    await pool.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a Mac planning read releases both listeners on cancellation, disconnect, rejection and completion', { skip: process.platform !== 'darwin', timeout: 5000 }, async () => {
  const { EventEmitter, getEventListeners } = await import('node:events');
  const { pageRead } = await import('./page-read.mjs');
  const browser = Object.assign(new EventEmitter(), { isConnected: () => true });
  for (const stop of ['cancel', 'disconnect', 'reject', 'finish', 'already cancelled']) {
    const controller = new AbortController();
    const { signal } = controller;
    const { promise, reject, resolve } = Promise.withResolvers();
    if (stop === 'already cancelled') controller.abort();
    const result = pageRead(promise, signal, browser);
    if (stop === 'cancel') controller.abort();
    if (stop === 'disconnect') browser.emit('disconnected');
    if (stop === 'reject') reject(new Error('capture failed'));
    if (stop === 'finish') resolve('picture');
    if (stop === 'finish') assert.equal(await result, 'picture');
    else await assert.rejects(result, stop === 'disconnect' ? /browser.*closed/ : stop === 'reject' ? /capture failed/ : /cancelled/);
    assert.equal(browser.listenerCount('disconnected'), 0);
    assert.equal(getEventListeners(signal, 'abort').length, 0);
    reject(new Error('late picture'));
  }
});

test('Mac high AAC retries only an unsupported coder and preserves cancellation and media errors', async () => {
  const fast = ['-c:a', 'aac', '-b:a', '256k', '-aac_coder', 'fast'];
  const original = ['-c:a', 'aac', '-b:a', '192k'];
  const signal = new AbortController().signal;
  const selected = [];
  assert.equal(await encodeHighAac(async codec => { selected.push(codec); }, signal), true);
  assert.deepEqual(selected, [fast]);
  const missing = "ffmpeg: Unrecognized option 'aac_coder'.";
  for (const message of [missing, 'ffmpeg: Option aac_coder not found.', 'ffmpeg: [aac @ 0] Error setting option aac_coder to value fast.']) {
    const calls = [];
    assert.equal(await encodeHighAac(async codec => {
      calls.push(codec);
      if (calls.length === 1) throw new Error(message);
    }, signal), false);
    assert.deepEqual(calls, [fast, original]);
  }
  let tries = 0;
  await assert.rejects(encodeHighAac(async () => { tries++; throw new Error(missing); }, signal),
    e => e.code === 'MOVIE_AUDIO' && e.message === missing);
  assert.equal(tries, 2);
  for (const message of ['ffmpeg: Invalid data found when processing input', 'ffmpeg: Unknown encoder aac', "ffmpeg: Unrecognized option 'other'.",
    'ffmpeg: No space left on device', missing + '\nNo space left on device']) {
    let calls = 0;
    await assert.rejects(encodeHighAac(async () => { calls++; throw new Error(message); }, signal),
      e => e.code === 'MOVIE_AUDIO' && e.message === message);
    assert.equal(calls, 1);
  }
  const stop = new AbortController();
  let calls = 0;
  const cancelled = async () => { calls++; stop.abort(); throw new Error(missing); };
  await assert.rejects(encodeHighAac(cancelled, stop.signal), { name: 'AbortError' });
  await assert.rejects(encodeHighAac(cancelled, stop.signal), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('Mac high AAC separates repeat mixes from ordinary AAC and reuses each encoded track', {
  skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 120_000,
}, async t => {
  const help = execFileSync('ffmpeg', ['-hide_banner', '-h', 'encoder=aac'], { encoding: 'utf8' });
  if (!help.includes('aac_coder') || !help.includes('fast')) return t.skip('no fast AAC encoder');
  const dir = mkdtempSync(join(tmpdir(), 'of-movie-aac-'));
  const saved = process.env.OPENFILM_SHARED_HOME;
  process.env.OPENFILM_SHARED_HOME = join(dir, 'home');
  t.after(() => {
    if (saved == null) delete process.env.OPENFILM_SHARED_HOME;
    else process.env.OPENFILM_SHARED_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'page.html'), '<!doctype html><body style="margin:0;background:#204080"><script>window.film={duration:1,width:160,height:90,frame(){}}</script>');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anoisesrc=r=48000:d=1:a=0.1:s=31415', '-ac', '2', join(dir, 'assets', 'tone.wav')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'picture', src: 'page.html' }] },
    { clips: [{ id: 'sound', src: 'assets/tone.wav' }] },
  ] }));
  const repeatScope = randomUUID();
  const take = async (name, high, hit) => {
    const out = join(dir, name + '.mp4');
    const result = await render([dir], { out, fps: 5, workers: 1, hardware: false, repeatScope, desktopHighAac: high, onProgress() {} });
    assert.equal(result.drawing.mixes, hit ? 0 : 1);
    assert.equal(result.drawing.audioHits, hit ? 1 : 0);
    assert.equal(result.drawing.aacFast256, high ? 1 : undefined);
    assert.equal(result.drawing.aacFallback192, undefined);
    const bytes = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-map', '0:a:0', '-c:a', 'copy', '-f', 'adts', 'pipe:1']);
    assert.ok(bytes.length);
    return bytes;
  };
  const ordinary = await take('ordinary', false, false);
  const high = await take('high', true, false);
  assert.notDeepEqual(high, ordinary);
  assert.deepEqual(await take('repeat-high', true, true), high);
  assert.deepEqual(await take('repeat-ordinary', false, true), ordinary);
});
