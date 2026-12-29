import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { WORDS_AFTER_S, captureSheet, look, towards, watchLines, wordsLine } from './look.mjs';
import { SHEET_BYTES, SHEET_PIXELS, sheetLayout, videoSheet } from './look-sheets.mjs';
import { watch } from './watch.mjs';
import { filmHtml } from './film-doc.mjs';
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

test('a frozen sheet retries only missing compositor pictures and bounds the total attempts', async () => {
  const missing = new Error('Page.captureScreenshot: Unable to capture screenshot');
  let count = 0;
  const page = { isClosed: () => false, screenshot: async options => {
    assert.ok(options.fullPage && options.timeout > 0 && options.timeout <= 30_000);
    if (++count === 1) throw missing;
    return count === 2 ? Buffer.alloc(0) : Buffer.from('complete');
  } };
  assert.equal((await captureSheet(page)).toString(), 'complete');
  assert.equal(count, 3);
  for (const [error, closed, tries] of [[missing, false, 4], [missing, true, 1], [new Error('bad layout'), false, 1]]) {
    count = 0;
    await assert.rejects(captureSheet({ isClosed: () => closed, screenshot() { count++; throw error; } }), error);
    assert.equal(count, tries);
  }
});

/** The PNGs a media sheet embeds, as { width, height, depth, alpha }: look's browser is watched as it is given its page. */
function sheetCells(t) {
  const cells = [];
  const launch = chromium.launch.bind(chromium);
  t.mock.method(chromium, 'launch', async (opts) => {
    const browser = await launch(opts);
    const newPage = browser.newPage.bind(browser);
    t.mock.method(browser, 'newPage', async (opts) => {
      const page = await newPage(opts);
      const setContent = page.setContent.bind(page);
      t.mock.method(page, 'setContent', async (html, opts) => {
        for (const [, data] of html.matchAll(/src="data:image\/png;base64,([^"]+)"/g)) {
          const png = Buffer.from(data, 'base64');
          cells.push({ width: png.readUInt32BE(16), height: png.readUInt32BE(20), depth: png[24], alpha: png[25] === 6 });
        }
        return setContent(html, opts);
      });
      return page;
    });
    return browser;
  });
  return cells;
}

const encode = (file, input, ...out) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', input, ...out, file]);
  assert.equal(r.status, 0, String(r.stderr));
  return file;
};

test('sheets keep space for labels and waveforms under one pixel budget, including portrait cuts (#888)', async () => {
  for (const n of [1, 4, 12, 24, 50, 100, 200]) for (const [width, height] of [[1920, 1080], [1080, 1920], [640, 640], [160, 2400], [1000, 100]]) {
    const { cols, cellW, cellH } = sheetLayout(n, { width, height }, true);
    const w = cols * (cellW + 6) + 6, h = Math.ceil(n / cols) * (cellH + 6) + 6 + 112;
    assert.ok(w * h <= SHEET_PIXELS && cellW >= 96 && cellH > 0, JSON.stringify({ width, height, n, w, h, cellW, cellH }));
  }
  await assert.rejects(look(['a.mp4', '0-1', '1-2'], { count: 120 }), /200 frames/);
});

test('source sheets are bounded, project-local, and never reused if the video changes during extraction (#888)', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-cache-limit-'));
  const other = mkdtempSync(join(tmpdir(), 'of-look-other-'));
  t.after(() => { for (const path of [dir, other]) rmSync(path, { recursive: true, force: true }); });
  let draws = 0;
  const take = (where, n, current = 'one') => videoSheet(where, 'clip', { revision: 'one', times: [n], from: 0, to: 100, decoder: [] },
    async () => ({ ext: 'jpg', data: Buffer.from(String(++draws)) }), () => current);
  await take(dir, 0, 'two');
  assert.equal((await take(dir, 0)).reused, false);
  assert.equal((await take(dir, 0)).reused, true);
  assert.equal((await take(other, 0)).reused, false);
  for (let n = 1; n < 68; n++) await take(dir, n);
  assert.equal(readdirSync(join(dir, 'sheets')).length, 64);
  assert.equal((await take(dir, 67)).reused, true);
  assert.equal(draws, 70);
});

test('a high-entropy portrait sheet is compact, indexed locally and reused until its samples or source change (#888)', { timeout: 90_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-cache-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = encode(join(dir, 'noisy.mkv'), 'testsrc2=s=540x960:r=12:d=1,noise=alls=80:allf=t+u:all_seed=12345', '-c:v', 'ffv1');
  const cells = sheetCells(t);
  const first = await look([file]);
  const picture = readFileSync(first.files[0]);
  const { width, height } = jpegSize(picture);
  assert.ok(width * height <= SHEET_PIXELS);
  assert.ok(picture.length <= SHEET_BYTES);
  assert.match(first.lines.join('\n'), /frames  #1 0s .* #12 /);
  const index = readFileSync(join(dirname(first.files[0]), 'frames.json'), 'utf8');
  assert.ok(!index.includes(dir));
  assert.equal(JSON.parse(index).times.length, 12);
  assert.equal(cells.length, 12);
  const again = await look([file], { full: true });
  assert.deepEqual(again.files, first.files);
  assert.match(again.lines[0], /ffv1 · 0 audio tracks · 12 video frames decoded/);
  assert.equal(cells.length, 12, 'no new frames sent to the browser');
  assert.ok(again.lines.some(line => line.includes('Reused the same source frames')));
  assert.ok(again.lines.some(line => line.includes('every frame watched') || line.startsWith('! ')), '--full still runs its check');
  writeFileSync(first.files[0], 'interrupted');
  const repaired = await look([file]);
  assert.equal(cells.length, 24);
  assert.deepEqual(jpegSize(readFileSync(repaired.files[0])), { width, height });
  const a = await look([file, '0', '0.2', '0.5']);
  const b = await look([file, '0', '0.3', '0.5']);
  assert.notEqual(a.files[0], b.files[0], 'same endpoints and number of frames, different middle');
  utimesSync(file, 1234, 1234);
  const changed = await look([file]);
  assert.notEqual(changed.files[0], first.files[0]);
  assert.equal(cells.length, 42, 'a new file revision always generates fresh frames');
});

test('timeline checks use compact sheets but redraw every time (#888)', { timeout: 60_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-compact-film-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  encode(join(dir, 'still.png'), 'testsrc2=s=800x450,noise=alls=80:allf=u:all_seed=849', '-frames:v', '1');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 800, h: 450 }, tracks: [{ clips: [{ src: 'still.png', time: [0, 1] }] }] }));
  const cells = sheetCells(t);
  for (let i = 1; i <= 2; i++) {
    const r = await look([dir], { count: 4 });
    assert.notEqual(r.ok, false, r.lines.join('\n'));
    const jpg = readFileSync(r.files[0]);
    assert.equal(jpg.readUInt16BE(0), 0xffd8);
    assert.ok(jpg.length <= SHEET_BYTES);
    assert.equal(cells.length, i * 4);
    assert.match(r.lines.join('\n'), /frames  #1 0s .* #4 /);
  }
});

test('high-bit-depth media sheets embed thumbnails; a single frame is a JPEG of its size', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-media-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = encode(join(dir, 'camera.mkv'), 'testsrc2=s=640x480:r=12:d=1', '-pix_fmt', 'yuv420p10le', '-c:v', 'ffv1');
  const cells = sheetCells(t);
  for (const opts of [{ count: 4 }, {}]) {
    const r = await look([file], opts);
    assert.equal(r.ok, true);
    assert.ok(readFileSync(r.files[0]).length > 0);
  }
  assert.equal(cells.length, 16);
  for (const cell of cells) assert.deepEqual(cell, { width: 480, height: 360, depth: 8, alpha: false });
  const single = await look([file, '0']);
  assert.match(single.files[0], /camera-0s\.jpg$/);
  assert.deepEqual(jpegSize(readFileSync(single.files[0])), { width: 640, height: 480 });
});

test('a song with its cover picture in it is looked at as a sound: its waveform, no frames of the cover', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-cover-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cover = encode(join(dir, 'cover.png'), 'color=red:s=64x64', '-frames:v', '1');
  const file = encode(join(dir, 'song.mp3'), 'sine=d=1', '-i', cover, '-map', '0', '-map', '1', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic');
  const cells = sheetCells(t);
  const r = await look([file], { count: 4 });
  assert.equal(r.ok, true);
  assert.match(r.lines[0], /^song\.mp3 {2}sound only/);
  assert.equal(cells.length, 0);
});

test('a recording in a film is no file its page forgot to load, and a sound shorter than its picture is drawn as long as it is', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-short-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clip = encode(join(dir, '海港 1.mp4'), 'testsrc2=s=1280x720:r=30:d=8,noise=alls=40:allf=t', '-f', 'lavfi', '-i', 'sine=440:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac');
  /* heavy enough to be read still while its moment is drawn */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: '海港 1.mp4', for: 8 }] }] }));
  const film = await look([dir, '2'], {});
  assert.equal(film.ok, true, film.lines.join('\n'));
  assert.doesNotMatch(film.lines.join('\n'), /drawn again at/);
  assert.match(film.lines.join('\n'), /^♪ 0s +海港 1\.mp4 {2}/m, 'by the name the file has');
  const sheet = await look([clip], { count: 4 });
  /* the sheet's last strip is the sound: how much of each half is not black */
  const lit = (/** @type {string} */ x) => spawnSync('ffmpeg', ['-v', 'error', '-i', sheet.files[0], '-vf', `crop=iw*0.4:60:${x}:ih-95,format=gray,scale=1:1:flags=area`, '-f', 'rawvideo', '-'], { cwd: dir }).stdout[0];
  assert.ok(lit('iw*0.05') > lit('iw*0.55') + 15, `${lit('iw*0.05')} then ${lit('iw*0.55')}`);
});

/** A JPEG's width and height, from its first start-of-frame marker. */
function jpegSize(jpg) {
  assert.equal(jpg.readUInt16BE(0), 0xffd8, 'a JPEG');
  for (let i = 2; i < jpg.length;) {
    const marker = jpg.readUInt16BE(i);
    if (marker >= 0xffc0 && marker <= 0xffc3) return { width: jpg.readUInt16BE(i + 7), height: jpg.readUInt16BE(i + 5) };
    i += 2 + jpg.readUInt16BE(i + 2);
  }
  throw new Error('no frame size in this JPEG');
}

test("a single frame of a large stage is a JPEG at most 1568 px long, light enough to keep several in a conversation; one with alpha stays a PNG", { timeout: 90_000 }, async (t) => {
  const { writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'of-look-frame-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'a.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film = { duration: 2, width: 3840, height: 2160, frame(t) { document.body.style.opacity = String(0.5 + t / 4); } };</script>');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 3840, h: 2160 }, tracks: [{ clips: [{ src: 'a.html' }] }] }));
  const r = await look([dir, '1'], {});
  assert.notEqual(r.ok, false, r.lines.join('\n'));
  assert.match(r.files[0], /1s\.jpg$/);
  const jpg = readFileSync(r.files[0]);
  assert.deepEqual(jpegSize(jpg), { width: 1568, height: 882 });
  assert.ok(jpg.length < 1_000_000, `${jpg.length} bytes`);
  /* a layer that lets the ground through: its alpha kept */
  writeFileSync(join(dir, 'b.html'), '<!doctype html><body style="margin:0"><div style="width:200px;height:100px;background:red"></div><script>window.film = { duration: 2, width: 640, height: 360, frame() {} };</script>');
  const layer = await look([join(dir, 'b.html'), '1'], {});
  assert.notEqual(layer.ok, false, layer.lines.join('\n'));
  assert.match(layer.files[0], /\.png$/);
  const png = readFileSync(layer.files[0]);
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png[25]], [640, 360, 6]);
});

test('a transparent clip keeps its alpha in a media sheet, so its cells show the checkerboard behind it', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-alpha-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = encode(join(dir, 'layer.mov'), 'color=c=red@0.5:s=64x64:r=12:d=1,format=rgba', '-c:v', 'prores_ks', '-profile:v', '4444');
  const cells = sheetCells(t);
  assert.equal((await look([file], { count: 4 })).ok, true);
  assert.equal(cells.length, 4);
  for (const cell of cells) assert.deepEqual(cell, { width: 480, height: 480, depth: 8, alpha: true });
});

const vp9 = /^\s*\S+\s+libvpx-vp9\s/m.test(spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout ?? '');

test('a transparent WebM keeps its alpha in a media sheet', { timeout: 60_000, skip: !vp9 && 'this ffmpeg has no libvpx-vp9' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-webm-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = encode(join(dir, 'layer.webm'), 'color=c=red@0.5:s=64x64:r=12:d=1,format=yuva420p', '-c:v', 'libvpx-vp9', '-auto-alt-ref', '0');
  const cells = sheetCells(t);
  assert.equal((await look([file], { count: 4 })).ok, true);
  assert.equal(cells.length, 4);
  for (const cell of cells) assert.deepEqual(cell, { width: 480, height: 480, depth: 8, alpha: true });
});

test('a transparent WebM that was remuxed, its tag now ALPHA_MODE, keeps its alpha in a media sheet (#603)', { timeout: 60_000, skip: !vp9 && 'this ffmpeg has no libvpx-vp9' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-webm-remux-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = encode(join(dir, 'first.webm'), 'color=c=red@0.5:s=64x64:r=12:d=1,format=yuva420p', '-c:v', 'libvpx-vp9', '-auto-alt-ref', '0');
  const file = join(dir, 'layer.webm');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', first, '-c', 'copy', file]).status, 0);
  const cells = sheetCells(t);
  assert.equal((await look([file], { count: 4 })).ok, true);
  assert.equal(cells.length, 4);
  for (const cell of cells) assert.deepEqual(cell, { width: 480, height: 480, depth: 8, alpha: true });
});

test("a film's sheet embeds its frames at cell size: a large stage's full frames would pass what a page can be given", { timeout: 90_000 }, async (t) => {
  const { writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'of-look-large-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'a.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film = { duration: 2, width: 1920, height: 1080, frame(t) { document.body.style.opacity = String(0.5 + t / 4); } };</script>');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ src: 'a.html' }] }] }));
  const cells = sheetCells(t);
  const r = await look([dir], { count: 2 });
  assert.notEqual(r.ok, false, r.lines.join('\n'));
  assert.equal(cells.length, 2);
  for (const cell of cells) assert.deepEqual({ width: cell.width, height: cell.height }, { width: 480, height: 270 });
});

test("several moments of a film are one sheet, drawn twice in one opening of the film: each cut checked at once", { timeout: 90_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-film-moments-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'a.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film = { duration: 6, frame(t) { document.body.style.opacity = String(0.4 + t / 10); } };</script>');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ src: 'a.html' }] }] }));
  const cells = sheetCells(t);
  const r = await look([dir, '1-2', '4', '9'], {});
  assert.notEqual(r.ok, false, r.lines.join('\n'));
  assert.equal(r.files.length, 1, 'one sheet');
  assert.match(basename(r.files[0]), /-5-moments\.(?:jpg|png)$/);
  assert.equal(cells.length, 5, '1, 1.5, 2, 4, and the last frame for 9');
  assert.match(r.lines.join('\n'), /5 frames drawn twice/);
  assert.match(r.lines.join('\n'), /9s is past the film's end/);
});

/* the pages under test/: each one a mistake an agent makes (or one that only looks like one), and what look says */
const page = (name) => fileURLToPath(new URL(`../test/${name}`, import.meta.url));
const run = async (name) => { const r = await look([page(name)], {}); return { ok: r.ok !== false, text: r.lines.join('\n') }; };
const SAME = /same t, same picture/;
const DIFFERENT = /the same t drew two different pictures/;

test('a page timed by the clock and seeded by Math.random while loading is still pure: the host owns every clock', { timeout: 60_000 }, async () => {
  const r = await run('clock');
  assert.ok(r.ok, r.text); assert.match(r.text, SAME);
});

test('a page whose picture depends on more than t fails', { timeout: 60_000 }, async () => {
  const r = await run('impure');
  assert.equal(r.ok, false); assert.match(r.text, DIFFERENT);
});

test('a small shift that depends on drawing order fails, at the frames where it shows', { timeout: 60_000 }, async () => {
  const r = await run('subtle-shift');
  assert.equal(r.ok, false); assert.match(r.text, DIFFERENT);
});

test('text cut off by the frame or by its box is named, with its element; text on its way in is not', { timeout: 90_000 }, async () => {
  const r = await run('cut-text');
  assert.match(r.text, /text cut off by the edge of the frame .*#headline/);
  assert.match(r.text, /text cut off by its box .*div\.card > p/);
  assert.doesNotMatch(r.text, /#fly|#rise/);
  /* its way in looked at closely, in many frames: still not cut off (bench, 2026-12-07: a word rising from behind its
     mask was named, and the agent went searching OpenFilm's own code for what the warning meant) */
  const close = (await look([page('cut-text'), '0-0.6'], { count: 12 })).lines.join('\n');
  assert.match(close, /text cut off by its box .*div\.card > p/);
  assert.doesNotMatch(close, /#fly|#rise/);
});

test('layered pages with transparency are pure', { timeout: 60_000 }, async () => {
  const r = await run('layers');
  assert.ok(r.ok, r.text); assert.match(r.text, SAME);
});

test('a page whose library failed to load says which request failed', { timeout: 60_000 }, async () => {
  const r = await run('throws');
  assert.equal(r.ok, false); assert.match(r.text, /threw: .*failed to load: .*does-not-exist\.js/);
});

test('a font delivered successfully but rejected by Chromium names the project file', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-broken-font-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'broken.woff2'), 'invalid font');
  writeFileSync(join(dir, 'index.html'), `<script>
    window.film = { duration: 1, width: 100, height: 100, frame() {},
      async ready() { await new FontFace('Title', 'url(broken.woff2)').load(); } };
  </script>`);
  const result = await look([dir], {});
  assert.equal(result.ok, false);
  assert.match(result.lines.join('\n'), /failed to load: .*broken\.woff2/);
});

test('a film of page clips on its timeline reports no failed request', { timeout: 90_000 }, async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-look-film-'));
  writeFileSync(join(dir, 'a.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film = { duration: 2, width: 320, height: 180, frame(t) { document.body.style.opacity = String(0.5 + t / 4); } };</script>');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'a.html' }] }] }));
  const r = await look([dir], { count: 2 });
  assert.notEqual(r.ok, false, r.lines.join('\n'));
  assert.ok(!r.lines.some((l) => /request|ERR_/.test(l)), r.lines.join('\n'));
});

test('a stretch of the film with no picture is named: a gap between pictures, and sound going on after the last', { timeout: 90_000 }, async () => {
  /* as a person's delete left an agent's film (bench, 2026-12-07): the music six seconds past the last picture */
  const dir = mkdtempSync(join(tmpdir(), 'of-look-gaps-'));
  writeFileSync(join(dir, 'a.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film = { duration: 1, width: 320, height: 180, frame(t) { document.body.style.opacity = String(0.5 + t / 2); } };</script>');
  encode(join(dir, 'bed.wav'), 'sine=frequency=220:duration=4');
  const clips = [{ id: 'one', src: 'a.html', time: [0, 1] }, { id: 'two', src: 'a.html', at: 1.5, time: [0, 1] }];
  const gapped = filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }, { clips: [{ id: 'bed', src: 'bed.wav', time: [0, 4] }] }] });
  writeFileSync(join(dir, 'film.html'), gapped);
  const said = (await look([dir], { count: 4 })).lines.join('\n');
  assert.match(said, /nothing is drawn from 1s to 1\.5s: the film is black there/);
  assert.match(said, /nothing is drawn after 2\.5s, to the film's end at 4s: only sound plays there/);
  /* pictures end to end, the sound ending with them: nothing said */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [clips[0], { ...clips[1], at: 1 }] }, { clips: [{ id: 'bed', src: 'bed.wav', time: [0, 2] }] }] }));
  assert.doesNotMatch((await look([dir], { count: 4 })).lines.join('\n'), /nothing is drawn/);
  rmSync(dir, { recursive: true, force: true });
});

test('a film of more pages than are kept open reports no failed request as its pages close and open again', { timeout: 90_000 }, async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-look-pages-'));
  /* a 1 × 1 PNG: each page has a file of its own to load */
  writeFileSync(join(dir, 'dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  const clips = [];
  for (let i = 0; i < 12; i++) {
    writeFileSync(join(dir, `p${i}.html`), `<!doctype html><body style="margin:0;background:#123"><img src="dot.png?${i}"><script>window.film = { duration: 1, width: 320, height: 180, frame() {} };</script>`);
    clips.push({ src: `p${i}.html`, at: i });
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  const r = await look([dir], { count: 12 });
  assert.notEqual(r.ok, false, r.lines.join('\n'));
  assert.ok(!r.lines.some((l) => /request|ERR_/.test(l)), r.lines.join('\n'));
});

test('a page that still lists sounds in window.film.audio is told, once, that they are not played', { timeout: 90_000 }, async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-look-audio-'));
  writeFileSync(join(dir, 'a.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film = { duration: 2, width: 320, height: 180, audio: [{ src: "tone.mp3" }], frame(t) { document.body.style.opacity = String(0.5 + t / 4); } };</script>');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'a.html' }, { src: 'a.html', at: 2 }] }] }));
  const warning = '! a.html: window.film.audio is not played: a sound is a clip in film.html';
  const film = await look([dir], { count: 2 });
  assert.deepEqual(film.lines.filter((l) => l.includes('window.film.audio')), [warning], film.lines.join('\n'));
  assert.match(film.lines[0], / 0 sounds/);
  const alone = await look([join(dir, 'a.html'), '1'], {});
  assert.deepEqual(alone.lines.filter((l) => l.includes('window.film.audio')), [warning], alone.lines.join('\n'));
  assert.match(alone.lines[0], / 0 sounds/);
});

test('a page without a duration has no end: look and render of it alone need a range', { timeout: 120_000 }, async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { render } = await import('./render.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'of-look-endless-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film = { width: 320, height: 180, frame(t) { document.body.style.opacity = String(0.5 + Math.sin(t) / 4); } };</script>');
  await assert.rejects(look([dir], {}), /this page has no duration, so it has no end: say what to look at, a range \(openfilm film look 0-6\) or a time \(openfilm film look 2\)/);
  await assert.rejects(render([dir], {}), /this page has no duration, so it has no end: give a range to render, e\.g\. openfilm film render 0-6/);
  const r = await look([dir, '0-6'], { count: 2 });
  assert.ok(r.ok !== false, r.lines.join('\n'));
  assert.match(r.lines[0], /^film {2}320×180 · no duration · 0 sounds/);
});

test('clips that overlap on a track are told; touching ones, a millisecond of rounding apart, are not', { timeout: 120_000 }, async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-look-clips-'));
  writeFileSync(join(dir, 'a.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film = { duration: 2, width: 320, height: 180, frame(t) { document.body.style.opacity = String(0.5 + t / 4); } };</script>');
  const film = (second) => writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'one', src: 'a.html', at: 0.0004, time: [0, 2.0004] }, { id: 'two', src: 'a.html', at: second }] }] }));
  film(1.5);
  const over = await look([dir], { count: 2 });
  assert.ok(over.lines.some((l) => /clips overlap on a track .*track 0: two starts at 1\.5s, before one ends \(2s\)/.test(l)), over.lines.join('\n'));
  film(1.9995);
  const touching = await look([dir], { count: 2 });
  assert.ok(!touching.lines.some((l) => /clips overlap/.test(l)), touching.lines.join('\n'));
});

/** A 22 s film at 30 fps: a moving pattern, and the faults asked for (ffmpeg filters on its frames n). */
function faultyFilm(file, video, freeze) {
  /* frozen frames take their picture from a second copy of the pattern */
  const still = freeze ? `split[m][r];[m][r]freezeframes=first=${freeze[0]}:last=${freeze[1]}:replace=${freeze[0]}` : 'null';
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-filter_complex', `testsrc2=s=320x180:r=30:d=22,${still},${['null', ...video].join(',')}[v]`,
    '-map', '[v]', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', file]);
  assert.equal(r.status, 0, String(r.stderr));
  return file;
}

test('look --full watches every frame of a video: each planted fault is told at its time, a clean film has none (#324)', { timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-full-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = faultyFilm(join(dir, 'faults.mp4'), [
    "negate=enable='between(n,60,62)'", // 2 s: three frames unlike their neighbours
    "drawbox=enable='eq(n,121)':color=white:t=fill", // 4.03 s: one white frame, between the tenths of a second
    "drawbox=enable='between(n,240,245)':color=white:t=fill", // 8 s: a 0.2 s white flash
    "drawbox=enable='between(n,540,554)':color=black:t=fill", // 18–18.5 s: black
  ], [300, 509]); // 10–17 s: still
  const r = await look([file], { full: true, count: 2 });
  assert.equal(r.ok, true);
  assert.match(r.lines[0], /320×180 · 22s · 30 fps · h264 · 0 audio tracks · 660 video frames decoded/);
  const told = r.lines.filter((l) => l.startsWith('! '));
  /** a line of `kind` whose time (or stretch) holds `t` */
  const at = (kind, t) => told.some((l) => {
    const m = new RegExp(`^! ${kind} at ([0-9.]+)s(?:–([0-9.]+)s)?:`).exec(l);
    return m && Number(m[1]) - 0.25 <= t && t <= Number(m[2] ?? m[1]) + 0.25;
  });
  assert.ok(at('jumping frame', 2.05), told.join('\n'));
  assert.ok(at('white flash', 4.03), told.join('\n'));
  assert.ok(at('white flash', 8), told.join('\n'));
  assert.ok(told.some((l) => { const m = /^! still picture at ([\d.]+)s–([\d.]+)s/.exec(l); return m && Number(m[1]) <= 10.2 && Number(m[2]) >= 16.8; }), told.join('\n'));
  assert.ok(at('black', 18.2), told.join('\n'));
  assert.equal(told.length, 5, told.join('\n'));
  /* a stretch watches only that stretch, its times still the file's */
  assert.deepEqual((await watch(file, { fps: 30, from: 7, length: 2 })).map((f) => [f.kind, f.from]), [['flash', 8]]);
  /* a clean film: nothing, said as such */
  const clean = faultyFilm(join(dir, 'clean.mp4'), []);
  assert.deepEqual(await watch(clean, { fps: 30 }), []);
  assert.deepEqual(await watchLines(clean, 30, 0, 22), ['✓ every frame watched at 30 fps: no white flash, jumping frame, still picture or black']);
});

test('look --full counts decoded frames before fps conversion, for a VFR file and a range', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-vfr-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // 20 frames in the first second and 10 in the second. The last picture starts at 1.9 s.
  const file = encode(join(dir, 'vfr.mkv'), 'testsrc2=s=160x90:r=20:d=2',
    '-vf', "select='lt(n,20)+not(mod(n,2))'", '-fps_mode', 'passthrough', '-c:v', 'libx264', '-bf', '0');
  const all = await look([file], { full: true, count: 2 });
  assert.match(all.lines[0], /30 video frames decoded · 39 frames checked after fps conversion/);
  assert.ok(!all.lines.some((s) => s.includes('every frame watched')));
  const part = await look([file, '0.5-1.5'], { full: true, count: 2 });
  assert.match(part.lines[0], /15 video frames decoded \(0\.5s–1\.5s\) · 20 frames checked after fps conversion/);
});

test('look --full of a project watches its rendered film, and says when film.html changed after it; without one it asks for a render', { timeout: 60_000 }, async (t) => {
  const { writeFileSync, utimesSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'of-look-rendered-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  await assert.rejects(look([dir], { full: true }), /has not been rendered yet/);
  const name = basename(dir);
  const video = faultyFilm(join(dir, `${name}.mp4`), []);
  const fresh = await look([dir], { full: true, count: 2 });
  assert.ok(fresh.lines[0].startsWith(`${name}.mp4`), fresh.lines.join('\n'));
  assert.ok(fresh.lines.some((l) => l.startsWith('✓ every frame watched')), fresh.lines.join('\n'));
  assert.ok(!fresh.lines.some((l) => /changed after/.test(l)));
  const old = new Date(Date.now() - 60_000);
  utimesSync(video, old, old);
  const stale = await look([dir], { full: true, count: 2 });
  assert.match(stale.lines[1], /^! film\.html changed after .*\.mp4 was rendered/);
});

/** A 320×180 30 fps clip from an ffmpeg filter graph ending in [v]. */
function clip(file, graph, ...codec) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-filter_complex', graph, '-map', '[v]', ...(codec.length ? codec : ['-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p']), file]);
  assert.equal(r.status, 0, String(r.stderr));
  return file;
}

test('look --full: a slow push-in is not still, a black card with words is not black, the first and last frames are watched for a flash (#334)', { timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-full2-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const kinds = async (file) => (await watch(file, { fps: 30 })).map((f) => [f.kind, f.from]);
  /* a smooth picture zooming 3% over 10 s changes little from frame to frame, a lot from its first frame */
  const push = clip(join(dir, 'push.mp4'), "testsrc2=s=640x360:d=1,gblur=sigma=30,scale=2560:1440,trim=end_frame=1,zoompan=z='1+0.03*on/300':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=300:s=320x180:fps=30[v]");
  assert.deepEqual(await kinds(push), []);
  /* two lines of white words on black, held: still, not black */
  const card = clip(join(dir, 'card.mp4'), 'color=black:s=320x180:r=30:d=8,drawbox=x=100:y=80:w=120:h=4:color=white:t=fill,drawbox=x=120:y=92:w=80:h=3:color=white:t=fill[v]');
  assert.deepEqual(await kinds(card), [['still', 0]]);
  /* a white first frame (a page not drawn yet), and a white flash in the last 0.4 s */
  const ends = clip(join(dir, 'ends.mp4'), "testsrc2=s=320x180:r=30:d=4,drawbox=enable='eq(n,0)+between(n,111,113)':color=white:t=fill[v]");
  assert.deepEqual((await kinds(ends)).map(([k, at]) => [k, Math.round(at * 10) / 10]), [['flash', 0], ['flash', 3.7]]);
  /* 0.3 s of black before the picture: a lead-in, not a fault; half a second of it in the middle is */
  const lead = clip(join(dir, 'lead.mp4'), "testsrc2=s=320x180:r=30:d=4,drawbox=enable='lt(n,9)+between(n,60,74)':color=black:t=fill[v]");
  assert.deepEqual(await kinds(lead), [['dark', 2]]);
});

test('look --full of a transparent WebM watches what it draws, over gray: a moving box is not black (#334)', { timeout: 60_000, skip: !vp9 && 'this ffmpeg has no libvpx-vp9' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-full-alpha-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = clip(join(dir, 'layer.webm'), "color=black@0:s=320x180:r=30:d=8,format=yuva420p[bg];color=red:s=40x40:r=30,format=yuva420p[box];[bg][box]overlay=x='20+t*30':y=60:shortest=1:format=yuv420[v]",
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0');
  const r = await look([file], { full: true, count: 2 });
  assert.match(r.lines[0], /240 video frames decoded/);
  assert.ok(r.lines.includes('✓ every frame watched at 30 fps: no white flash, jumping frame, still picture (transparent: black not judged)'), r.lines.join('\n'));
});

test('look --full of a transparent ProRes 4444 knows its alpha from the pixel format: 3 s of nothing is not black (#334)', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-full-prores-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = clip(join(dir, 'layer.mov'), "color=black@0:s=320x180:r=30:d=8,format=yuva444p[bg];color=red:s=40x40:r=30,format=yuva444p[box];[bg][box]overlay=x='20+t*30':y=60:shortest=1:enable='gte(t,3)':format=yuv444[v]",
    '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le');
  const r = await look([file], { full: true, count: 2 });
  assert.match(r.lines[0], /240 video frames decoded/);
  assert.ok(r.lines.includes('✓ every frame watched at 30 fps: no white flash, jumping frame, still picture (transparent: black not judged)'), r.lines.join('\n'));
});

test('look reuses repeated trims, keeps quiet sounds and distinguishes silence from a failed measurement', { timeout: 60_000 }, async t => {
  const { default: child } = await import('node:child_process');
  const { syncBuiltinESMExports } = await import('node:module');
  const dir = mkdtempSync(join(tmpdir(), 'of-look-levels-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tone = encode(join(dir, 'bed.wav'), 'sine=frequency=220:duration=2');
  encode(join(dir, 'quiet.wav'), 'anullsrc=r=48000:d=1');
  const clips = [
    { id: 'a', src: 'bed.wav', time: [0, 1], volume: 0.1 },
    { id: 'b', src: 'bed.wav', time: [0, 1], at: 1 },
    { id: 'c', src: 'bed.wav', time: [1, 2], at: 2 },
    { id: 'd', src: 'quiet.wav', at: 3 },
  ];
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  const run = child.spawnSync;
  let probes = 0, reads = 0;
  const spy = t.mock.method(child, 'spawnSync', (cmd, args, opts) => {
    if (args.includes(tone) && args.includes('format=duration:stream=codec_type')) probes++;
    if (args.includes(tone) && args.includes('astats=metadata=0')) {
      reads++;
      if (args[args.indexOf('-ss') + 1] === '1') return { status: 1, stderr: '' };
    }
    return run(cmd, args, opts);
  });
  syncBuiltinESMExports();
  t.after(() => { spy.mock.restore(); syncBuiltinESMExports(); });
  const { lines } = await look([dir], { count: 2 });
  assert.deepEqual([probes, reads], [1, 2], lines.join('\n'));
  const said = lines.join('\n');
  assert.match(said, /bed\.wav +1s +peak -38 dBFS/);
  assert.match(said, /bed\.wav +1s +peak -18 dBFS/);
  assert.match(said, /bed\.wav +1s +peak unavailable/);
  assert.match(said, /quiet\.wav +1s +silent/);
  assert.doesNotMatch(said, /too quiet|bed\.wav +1s +silent/);
});

test('look --loudness says how far the mix is from the target, and what brings it there (#323)', { timeout: 120_000 }, async (t) => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'of-look-loud-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'page.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film = { duration: 2, width: 320, height: 180, frame(t) { document.body.style.opacity = String(0.5 + t / 4); } };</script>');
  encode(join(dir, 'assets', 'vo.wav'), 'sine=frequency=220:duration=2', '-af', 'volume=-30dB');
  /* a video without a sound track is in the film's sounds too (the player cannot tell): it is not heard, nor counted */
  clip(join(dir, 'assets', 'v.mp4'), 'color=c=blue:s=320x180:r=30:d=2[v]');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'p', src: 'page.html' }] }, { clips: [{ id: 'vo', src: 'assets/vo.wav' }] }, { clips: [{ id: 'v', src: 'assets/v.mp4' }] }] }));
  const r = await look([dir], { count: 2, frames: true, loudness: -14 });
  assert.equal(r.files.length, 1, 'only send the sheet');
  const folder = readdirSync(dirname(r.files[0])).find(f => f.startsWith('frames-'));
  assert.ok(folder && r.lines.some(line => line.includes(folder)), r.lines.join('\n'));
  assert.deepEqual(readdirSync(join(dirname(r.files[0]), folder)).map(f => f.split('.')[0]).sort(), ['1', '2']);
  await assert.rejects(look([dir], { full: true, frames: true }), /--frames/);
  await assert.rejects(look(['source.mp4'], { frames: true }), /--frames/);
  /* each frame's time in words under the sheet's path, for a reader that sees the picture small */
  const sheet = r.lines.findIndex((l) => l.startsWith('→ '));
  assert.match(r.lines[sheet + 1] ?? '', /^ {2}frames {2}#1 [\d.]+s · #2 [\d.]+s$/, r.lines.join('\n'));
  /* a quiet tone with room under the ceiling: one change to every volume gets there */
  assert.ok(r.lines.some((l) => /^♪ target {2}[\d.]+ LU below -14 LUFS: every sound's volume ×[\d.]+ \(\+[\d.]+ dB\) brings it to -14 LUFS \(#vo 1 → [\d.]+\)$/.test(l)), r.lines.join('\n'));
  assert.match(r.lines[0], / 1 sound$/, 'the head counts the sounds heard');
  const plain = await look([dir], { count: 2 });
  assert.ok(!plain.lines.some((l) => l.startsWith('♪ target')), 'without a target, nothing is said of one');
});

test('look --loudness --apply sets those volumes in film.html, keeping a clip\'s volume over time, and a second look says it is done', { timeout: 120_000 }, async (t) => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'of-look-apply-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'page.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film = { duration: 2, width: 320, height: 180, frame(t) { document.body.style.opacity = String(0.5 + t / 4); } };</script>');
  /* ffmpeg's sine is at -18 dBFS: about -21 LUFS, a few dB under the target */
  encode(join(dir, 'assets', 'vo.wav'), 'sine=frequency=220:duration=2');
  encode(join(dir, 'assets', 'bed.wav'), 'sine=frequency=330:duration=2', '-af', 'volume=-4dB');
  /* a video with no sound track: not heard, so its volume is left alone (an agent then took it off by hand, 12-06) */
  clip(join(dir, 'assets', 'v.mp4'), 'color=c=blue:s=320x180:r=30:d=2[v]');
  const points = [[0, 1], [1, 0.5]];
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'p', src: 'page.html' }] },
    { clips: [{ id: 'vo', src: 'assets/vo.wav' }] }, { clips: [{ id: 'bed', src: 'assets/bed.wav', volume: 0.5, overrides: [{ volume: points }] }] },
    { clips: [{ id: 'v', src: 'assets/v.mp4' }] }] }));
  await assert.rejects(() => look([dir], { count: 2, apply: true }), /--apply sets the volumes --loudness says/);
  const r = await look([dir], { count: 2, loudness: -14, apply: true });
  const applied = r.lines.find((l) => l.startsWith('♪ applied'));
  assert.match(applied ?? '', /^♪ applied {2}every sound's volume ×[\d.]+ in film\.html: vo 1 → [\d.]+, bed 0\.5 → [\d.]+; that brings the mix to -1[45]\.\d LUFS · true peak -?[\d.]+ dBTP$/, r.lines.join('\n'));
  const film = readFileSync(join(dir, 'film.html'), 'utf8');
  const k = Number(/×([\d.]+)/.exec(applied)[1]);
  const volumeOf = (id) => Number(new RegExp(`id="${id}"[^>]*volume="([\\d.]+)"`).exec(film)?.[1]);
  assert.ok(Math.abs(volumeOf('vo') - k) < 0.01 && Math.abs(volumeOf('bed') - 0.5 * k) < 0.01, film);
  assert.ok(Number.isNaN(volumeOf('v')), `the silent video has no volume set: ${film}`);
  assert.ok(film.includes('[[0,1],[1,0.5]]'), 'its volume over time as it was: it is of its volume');
  /* the mix where it was said to land: nothing more to set */
  const again = await look([dir], { count: 2, loudness: -14, apply: true });
  assert.ok(again.lines.some((l) => /^♪ target {2}(on -14 LUFS|.*leave the volumes)/.test(l)), again.lines.join('\n'));
  assert.ok(again.lines.includes('♪ applied  nothing: the volumes stay as they are'), again.lines.join('\n'));
  /* a stretch: its own loudness said as its own (an agent took a fade's last second and a half for the film's, 12-06),
     and --loudness of the whole film all the same, which is where it is */
  const part = await look([dir, '1-2'], { count: 2, loudness: -14 });
  assert.ok(part.lines.some((l) => /^♪ mix {5}1s–2s only: -?[\d.]+ LUFS integrated/.test(l)), part.lines.join('\n'));
  assert.ok(part.lines.some((l) => /^♪ film {4}-1[45]\.\d LUFS integrated · true peak -?[\d.]+ dBTP \(the whole film\)$/.test(l)), part.lines.join('\n'));
  assert.ok(part.lines.some((l) => /^♪ target {2}(on -14 LUFS|.*leave the volumes)/.test(l)), part.lines.join('\n'));
});

test('the loudness target says the one change to every volume that gets as close as volume can, then that it is done', () => {
  /* volume alone gets there, the peaks staying under -1 dBTP */
  assert.equal(towards({ lufs: -20, peak: -9 }, -14), "6.0 LU below -14 LUFS: every sound's volume ×2.00 (+6.0 dB) brings it to -14 LUFS");
  /* each sound heard is named with its new volume */
  assert.equal(towards({ lufs: -20, peak: -9 }, -14, [{ name: '#music', volume: 0.45 }, { name: 'vo.wav', volume: 1 }]),
    "6.0 LU below -14 LUFS: every sound's volume ×2.00 (+6.0 dB) brings it to -14 LUFS (#music 0.45 → 0.9, vo.wav 1 → 2)");
  /* too loud, a peak over: down by the loudness takes the peak under too */
  assert.equal(towards({ lufs: -11, peak: 0 }, -14), "3.0 LU above -14 LUFS, true peak 1.0 dB over -1 dBTP: every sound's volume ×0.71 (−3.0 dB) brings it to -14 LUFS");
  /* the peaks stop it short: as far as they let it go, and that is all volume can do */
  assert.equal(towards({ lufs: -25.2, peak: -10.8 }, -14, [{ name: '#music', volume: 0.45 }]),
    "11.2 LU below -14 LUFS: every sound's volume ×3.09 (+9.8 dB) brings it to -15.4 LUFS, as loud as its true peak lets it be (#music 0.45 → 1.39)");
  /* there: a second look says to leave it, and only far below names the render's limiter */
  assert.equal(towards({ lufs: -15.4, peak: -1 }, -14), '1.4 LU below -14 LUFS: as loud as its true peak lets volume make it; leave the volumes');
  assert.equal(towards({ lufs: -17.8, peak: -1.1 }, -14), '3.8 LU below -14 LUFS: as loud as its true peak lets volume make it; leave the volumes, and render --loudness=-14 gets there by limiting the peaks, when the person asks for a delivery loudness');
  /* on the loudness with the peak over: down by the peak, a little under the loudness, and then done */
  assert.equal(towards({ lufs: -14, peak: 0 }, -14), "on -14 LUFS, true peak 1.0 dB over -1 dBTP: every sound's volume ×0.89 (−1.0 dB) brings it to -15.0 LUFS, as loud as its true peak lets it be");
  /* a few tenths over the ceiling, or the loudness a few tenths off: close enough */
  assert.equal(towards({ lufs: -15, peak: -0.8 }, -14), '1.0 LU below -14 LUFS: as loud as its true peak lets volume make it; leave the volumes');
  assert.equal(towards({ lufs: -14.2, peak: -2 }, -14), 'on -14 LUFS');
  assert.equal(towards({ lufs: -14.2, peak: -0.7 }, -14), 'on -14 LUFS');
});

test('several moments of a video are one sheet, in one look: a time is a frame, a range three across it', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-moments-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = encode(join(dir, 'take.mp4'), 'testsrc2=s=320x240:r=12:d=6', '-pix_fmt', 'yuv420p');
  const cells = sheetCells(t);
  const r = await look([file, '1-2', '4.5', '0.5'], {});
  assert.equal(r.ok, true);
  assert.equal(r.files.length, 1, 'one sheet');
  assert.match(basename(r.files[0]), /^take-0\.5-4\.5s-5-moments\.(?:jpg|png)$/);
  assert.equal(cells.length, 5, '1, 1.5, 2, then 4.5 and 0.5');
  const counted = await look([file, '1-2', '4.5'], { count: 2 });
  assert.match(basename(counted.files[0]), /-3-moments\.(?:jpg|png)$/, '--count frames across each range');
});

test("a long video with sound and no transcript beside it is pointed at its words, in one command; one with a transcript names it", (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-words-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'talk.mp4');
  const facts = { video: true, audio: true, dur: WORDS_AFTER_S + 1 };
  const [line] = wordsLine(file, facts);
  assert.match(line, /openfilm media get asr --src \S*talk\.mp4`/);
  assert.match(line, /talk\.vtt/);
  assert.deepEqual(wordsLine(file, { ...facts, audio: false }), [], 'no sound, no words');
  assert.deepEqual(wordsLine(file, { ...facts, dur: WORDS_AFTER_S - 1 }), [], 'a short clip is looked at');
  assert.deepEqual(wordsLine(file, { ...facts, video: false }), [], 'a sound alone is heard, not looked at');
  assert.match(wordsLine(join(dir, 'my take.mp4'), facts)[0], /--src "[^"]*my take\.mp4"/, 'a path with a space is quoted');
  writeFileSync(join(dir, 'talk.vtt'), 'WEBVTT\n');
  assert.match(wordsLine(file, facts)[0], /its words: \S*talk\.vtt$/);
});

test('a sheet whose last time lands past the video track still draws, when the container runs longer than the picture', { timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-look-tail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  /* an audio tail longer than the video: the container then reports ~1s while the last
     picture is at 0.36s, so the sheet's own end time (dur - 2/fps) has no frame to find.
     ffmpeg exits 0 and writes nothing there - the bug this covers. */
  const file = (() => {
    const f = join(dir, 'tail.mp4');
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=25:d=0.4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f]);
    assert.equal(r.status, 0, String(r.stderr));
    return f;
  })();
  const dur = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
    '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' }).stdout.trim());
  assert.ok(dur > 0.6, `the container should run past the picture (got ${dur}s)`);
  const r = await look([file], { full: true, count: 4 });
  assert.equal(r.ok, true, r.lines?.join('\n'));
  assert.match(r.lines[0], /64×64 · [\d.]+s · 25 fps · h264 · 1 audio track \(aac\) · 10 video frames decoded/);
  assert.ok(readFileSync(r.files[0]).length > 0, 'the sheet was written');
});

test('a group of source files shares one indexed sheet and keeps fresh audio and revision evidence', { timeout: 60000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-source-group-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const one = encode(join(dir, '花 1.mp4'), 'color=blue:s=160x90:r=24:d=1', '-c:v', 'libx264');
  const two = encode(join(dir, 'tree.png'), 'color=red:s=90x160', '-frames:v', '1');
  const sound = encode(join(dir, 'ambient.wav'), 'sine=d=1', '-c:a', 'pcm_s16le');
  const files = [one, sound, two];
  const cells = sheetCells(t);
  const result = await look(files);
  assert.equal(result.files.length, 1);
  assert.equal(cells.length, 4);
  assert.match(result.lines[0], /#1–3 .*花 1.mp4.*160×90.*24 fps.*silent/);
  assert.match(result.lines[1], /ambient.wav.*LUFS.*dBTP near [0-9.]+s$/);
  const hit = encode(join(dir, 'hit.wav'), 'sine=d=0.2', '-c:a', 'pcm_s16le');
  const brief = await look([hit, sound]);
  assert.match(brief.lines[0], /brief.*dBTP/);
  assert.doesNotMatch(brief.lines[0], /Infinity/);
  assert.match(result.lines[2], /#4 .*tree.png/);
  assert.deepEqual((await look(files)).files, result.files);
  assert.equal(cells.length, 4);
  assert.notDeepEqual((await look([two, one])).files, result.files);
  utimesSync(one, 42, 42);
  assert.notDeepEqual((await look(files)).files, result.files);
  assert.deepEqual((await look([sound, sound])).files, []);
  await assert.rejects(look(files, { full: true }), /one target/);
  await assert.rejects(look([one, one], { count: 101 }), /200 frames/);
  await assert.rejects(look([one, join(dir, 'gone.mp4')]), /no such file/);
});
