// @ts-check
/**
 * The colors a browser shows a picture in, learned from the browser itself, so a picture ffmpeg composes (compose.mjs)
 * is the one the film's page shows. A browser shows a file through its own color pipeline: footage shot in HDR (an
 * iPhone's HLG) through its own tone mapping, which neither ffmpeg's conversion nor the Mac's own matches (an iPhone
 * 4K HLG frame: 8 and 23 levels apart on average), and a CSS filter (brightness, contrast, saturate…) by its own
 * arithmetic. Both act on each pixel alone, by its color, so they are learned as a table: a picture of flat patches,
 * one for each of 33 × 33 × 33 colors of the file's own kind (its codec, depth, matrix, primaries, transfer and
 * range), is shown by the browser through the same CSS, captured, and each patch read. That is a 3D LUT from the
 * file's colors (as R'G'B', its matrix undone, full range) to the picture the browser shows. Measured on that iPhone
 * frame: 0.54 levels apart on average (3 at most) with 17 colors a side; through brightness·contrast·saturate, 0.67 (5)
 * with 17, 0.49 (4) with 33, which is what is learned.
 *
 * A table is kept per browser, machine, kind and filter, in OpenFilm's shared cache, and learned in a few seconds the
 * first time. What a table cannot hold (a filter that reads other pixels: a blur, a shadow; a kind whose patches cannot
 * be written) is no look: such a picture is drawn by the browser.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sharedHome } from 'openfilm/kernel/locations';
import { appleSoftwareHevc10, encoders, usesAppleSoftwareHevc10 } from 'openfilm/kernel/encoders';
import { guessedColors } from 'openfilm/kernel/seekable';
import { hash } from './shared.mjs';

/** Changing how tables are learned makes new ones (2: 33 colors a side, not 17). */
const VERSION = 2;
/** Colors along each side of a table: 33 is near twice as close to the browser as 17 (on an iPhone HLG frame through
    a filter, 0.49 levels apart on average instead of 0.67, 1% of pixels two or more apart instead of 12%). */
const SIDE = 33;
/** A patch's side in pixels: whole blocks of 4:2:0's color and of the codecs' transforms, so no patch's color bleeds
    into another's; its middle half is read. */
const PATCH = 8;
const COLUMNS = 192;
/** Pixels apart within one patch's middle past which the browser is not showing each color as one (dither, noise). */
const SPREAD = 2;

/** The CSS filter functions that change each pixel by its color alone. */
const PER_PIXEL = new Set(['brightness', 'contrast', 'saturate', 'grayscale', 'sepia', 'hue-rotate', 'invert']);

/**
 * The kind of picture a file holds, as its colors go, from ffprobe's first video stream (codec_name, pix_fmt,
 * color_space, color_primaries, color_transfer, color_range, and its size) or, for a still, its format: what a table is
 * learned for. Null for one whose patches cannot be written as it is (another codec, 4:2:2, alpha, H.264 of 10 bits).
 * AV1 (screen recorders', OBS's among them) and VP9 are learned in their own codec: the browser may decode each its
 * own way, and the patches must go the way the footage goes.
 *
 * A video that says none of its colors is shown in those its decoder guesses by its codec and size, which the patches
 * (1536×1504) would not be: on a Mac its kind says them, all three (guessedColors, and BT.709's transfer, which a
 * transfer left unsaid is read as), and its patches are shown as the footage is. Leaving them unsaid, an 854×480 H.264
 * was learned in BT.601's colors where the Mac's decoder shows it in BT.709's, and an HEVC below 720 high in BT.709's
 * for its BT.601's (the decoder takes an HEVC's colors from its height, and a matrix said alone it does not follow).
 * @param {Record<string, any> | null} stream @param {'video' | 'image'} [source] @param {string} [platform]
 * @returns {Kind | null}
 */
export function lookKind(stream, source = 'video', platform = process.platform) {
  const said = (/** @type {unknown} */ v) => (typeof v === 'string' && v && v !== 'unknown' ? v : null);
  if (source === 'image') {
    /* a still's colors as its file says them: a PNG of 16 bits, and one that says it is HDR (its cICP: a frame taken
       from an iPhone's HLG footage is BT.2020 and HLG), which the browser tone-maps as it does the footage */
    const depth = /^(rgb48|rgba64|gray16|ya16)/.test(String(stream?.pix_fmt)) ? 16 : 8;
    return { source: 'image', codec: 'png', depth, matrix: 'rgb', primaries: said(stream?.color_primaries), transfer: said(stream?.color_transfer), range: 'pc' };
  }
  if (!stream) return null;
  const codec = String(stream.codec_name);
  const depth = /^yuvj?420p$/.test(stream.pix_fmt) ? 8 : stream.pix_fmt === 'yuv420p10le' ? 10 : 0;
  if (!depth || !['hevc', 'h264', 'av1', 'vp9'].includes(codec) || (codec === 'h264' && depth !== 8)) return null;
  const range = stream.color_range === 'pc' || stream.pix_fmt === 'yuvj420p' ? 'pc' : 'tv';
  if (platform === 'darwin' && !said(stream.color_space) && !said(stream.color_primaries) && !said(stream.color_transfer)) {
    const { primaries, matrix } = guessedColors(stream, platform);
    return { source: 'video', codec, depth, matrix, primaries, transfer: 'bt709', range };
  }
  const matrix = said(stream.color_space) ?? (stream.height < 720 ? 'smpte170m' : 'bt709');
  if (!(matrix in MATRICES)) return null;
  return { source: 'video', codec, depth, matrix, primaries: said(stream.color_primaries), transfer: said(stream.color_transfer), range };
}

/**
 * @typedef {{ source: 'video' | 'image', codec: string, depth: number, matrix: string, primaries: string | null, transfer: string | null, range: 'tv' | 'pc' }} Kind
 */

/** Each matrix's red and blue weights, as ffmpeg names it. */
const MATRICES = /** @type {Record<string, [number, number]>} */ ({ bt709: [0.2126, 0.0722], bt2020nc: [0.2627, 0.0593], smpte170m: [0.299, 0.114], bt470bg: [0.299, 0.114] });

/**
 * A computed CSS `filter` as a table learns it: its functions that change each pixel by its color alone, as the
 * browser wrote them ('' for none), or null when any other is in it (a blur, a shadow, an SVG filter).
 * @param {string | null | undefined} css
 */
export function lookFilter(css) {
  const text = String(css ?? '').trim();
  if (!text || text === 'none') return '';
  const parts = text.match(/[a-z-]+\([^()]*\)/g) ?? [];
  if (parts.join(' ').replace(/\s+/g, '') !== text.replace(/\s+/g, '')) return null;
  return parts.every((p) => PER_PIXEL.has(p.slice(0, p.indexOf('(')))) ? parts.join(' ') : null;
}

/** Where tables are kept: OpenFilm's shared cache, for every project. */
export const looksDir = () => join(sharedHome(), 'cache', 'looks');

/** These Windows charts are lossless stills. Their first picture also supplies the sample at one second.
 * @param {Kind} kind */
function staticChart(kind) {
  if (process.platform !== 'win32' || kind.source !== 'video') return false;
  if (kind.codec === 'hevc' && kind.depth === 10) return true;
  if (kind.depth !== 8 || !['hevc', 'vp9'].includes(kind.codec)) return false;
  return ['bt709', 'smpte170m'].includes(kind.matrix) && (!kind.primaries || kind.primaries === kind.matrix)
    && (!kind.transfer || kind.transfer === 'bt709' || kind.transfer === 'smpte170m');
}

/**
 * The patches of a kind as the frame of a file the browser plays (a video's frames, or a PNG for a still), in `dir`;
 * null when this ffmpeg cannot write that codec.
 * @param {Kind} kind @param {string} dir @param {boolean} [apple10] @returns {Promise<{ name: string, w: number, h: number } | null>}
 */
export async function patches(kind, dir, apple10 = false) {
  const rows = Math.ceil(SIDE ** 3 / COLUMNS);
  const w = COLUMNS * PATCH, h = rows * PATCH;
  const level = (/** @type {number} */ i) => i / (SIDE - 1);
  const colors = Array.from({ length: SIDE ** 3 }, (_, i) => [level(i % SIDE), level(Math.floor(i / SIDE) % SIDE), level(Math.floor(i / SIDE / SIDE))]);
  if (kind.source === 'image') {
    const wide = kind.depth > 8;
    const rgb = Buffer.alloc(w * h * 3 * (wide ? 2 : 1));
    colors.forEach(([r, g, b], i) => {
      const px = (i % COLUMNS) * PATCH, py = Math.floor(i / COLUMNS) * PATCH;
      for (let y = 0; y < PATCH; y++) for (let x = 0; x < PATCH; x++) {
        const o = ((py + y) * w + px + x) * 3;
        [r, g, b].forEach((v, c) => { if (wide) rgb.writeUInt16BE(Math.round(v * 65535), (o + c) * 2); else rgb[o + c] = Math.round(v * 255); });
      }
    });
    /* its colors said as the still says them (ffmpeg writes them as the PNG's cICP) */
    const tags = [kind.primaries && `color_primaries=${kind.primaries}`, kind.transfer && `color_trc=${kind.transfer}`].filter(Boolean).join(':');
    await run(['-f', 'rawvideo', '-pix_fmt', wide ? 'rgb48be' : 'rgb24', '-s', `${w}x${h}`, '-i', 'pipe:0', ...(tags ? ['-vf', `setparams=${tags}:colorspace=gbr:range=pc`] : []),
      '-frames:v', '1', join(dir, 'patches.png')], rgb);
    return { name: 'patches.png', w, h };
  }
  const [kr, kb] = MATRICES[kind.matrix];
  const kg = 1 - kr - kb;
  const top = (1 << kind.depth) - 1, unit = 1 << (kind.depth - 8);
  const luma = (/** @type {number} */ v) => Math.round(kind.range === 'tv' ? (16 + 219 * v) * unit : v * top);
  const chroma = (/** @type {number} */ v) => Math.round(kind.range === 'tv' ? (128 + 224 * v) * unit : (0.5 + v) * top);
  const wide = kind.depth > 8;
  const Y = wide ? new Uint16Array(w * h) : new Uint8Array(w * h);
  const U = wide ? new Uint16Array((w / 2) * (h / 2)) : new Uint8Array((w / 2) * (h / 2));
  const V = wide ? new Uint16Array((w / 2) * (h / 2)) : new Uint8Array((w / 2) * (h / 2));
  Y.fill(luma(0)); U.fill(chroma(0)); V.fill(chroma(0));
  colors.forEach(([r, g, b], i) => {
    const y = kr * r + kg * g + kb * b;
    const yy = luma(y), u = chroma((b - y) / (2 * (1 - kb))), v = chroma((r - y) / (2 * (1 - kr)));
    const px = (i % COLUMNS) * PATCH, py = Math.floor(i / COLUMNS) * PATCH;
    for (let a = 0; a < PATCH; a++) Y.fill(yy, (py + a) * w + px, (py + a) * w + px + PATCH);
    for (let a = 0; a < PATCH / 2; a++) {
      const at = (py / 2 + a) * (w / 2) + px / 2;
      U.fill(u, at, at + PATCH / 2); V.fill(v, at, at + PATCH / 2);
    }
  });
  const raw = Buffer.concat([Y, U, V].map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
  const pix = wide ? 'yuv420p10le' : 'yuv420p';
  const tags = [kind.primaries && `color_primaries=${kind.primaries}`, kind.transfer && `color_trc=${kind.transfer}`, `colorspace=${kind.matrix}`, `range=${kind.range}`].filter(Boolean).join(':');
  const said = [...(kind.primaries ? ['-color_primaries', kind.primaries] : []), ...(kind.transfer ? ['-color_trc', kind.transfer] : []), '-colorspace', kind.matrix, '-color_range', kind.range];
  const have = await encoders();
  /* each in its own codec, lossless (a flat patch's codes come back as they went in): HEVC; H.264 nearly so, in High
     (lossless H.264 is a profile the Mac's decoder does not take), each patch one flat block; AV1 by SVT-AV1 or libaom
     (CRF 1 is not lossless); VP9 by libvpx, in WebM, which says its colors. Null when this ffmpeg has no such encoder:
     that footage is drawn by the browser, as before it was learned */
  const vui = apple10 ? [...appleSoftwareHevc10, ...said, '-tag:v', 'hvc1'] : kind.codec === 'hevc' ? ['-c:v', 'libx265', '-x265-params', ['lossless=1', 'log-level=error', kind.primaries && `colorprim=${kind.primaries}`,
    kind.transfer && `transfer=${kind.transfer}`, `colormatrix=${kind.matrix}`, `range=${kind.range === 'tv' ? 'limited' : 'full'}`].filter(Boolean).join(':'), '-tag:v', 'hvc1']
    : kind.codec === 'h264' ? ['-c:v', 'libx264', '-profile:v', 'high', '-qp', '1', '-preset', 'veryslow', ...said]
      : kind.codec === 'av1' ? (have.has('libsvtav1') ? ['-c:v', 'libsvtav1', '-preset', '8', '-svtav1-params', 'lossless=1', ...said]
        : have.has('libaom-av1') ? ['-c:v', 'libaom-av1', '-cpu-used', '8', '-aom-params', 'lossless=1', ...said] : null)
        : kind.codec === 'vp9' && have.has('libvpx-vp9') ? ['-c:v', 'libvpx-vp9', '-lossless', '1', '-row-mt', '1', ...said] : null;
  if (!vui) return null;
  const name = kind.codec === 'vp9' ? 'patches.webm' : 'patches.mp4';
  // Keep the two-second duration while encoding only two copies of a static chart.
  const fast = !apple10 && staticChart(kind);
  const patchFps = apple10 || fast || kind.codec === 'h264' ? 1 : 30;
  await run(['-f', 'rawvideo', '-pix_fmt', pix, '-s', `${w}x${h}`, '-r', String(patchFps), '-i', 'pipe:0', '-vf', `setparams=${tags},loop=${2 * patchFps - 1}:1:0`,
    ...vui, ...(fast && kind.codec === 'hevc' ? ['-preset', 'ultrafast'] : []), '-pix_fmt', apple10 ? 'p010le' : pix, join(dir, name)], raw);
  if (apple10 || fast) {
    // The LUT entries assume exact input codes. Check the decoded picture at the time used by the sampler.
    // Request the full-range 8-bit planes as such. A limited-range conversion would change the patch codes.
    const decodedPix = !wide && kind.range === 'pc' ? 'yuvj420p' : pix;
    const decoded = await run([...(apple10 ? ['-ss', '1'] : []), '-i', join(dir, name), '-frames:v', '1', '-pix_fmt', decodedPix, '-f', 'rawvideo', 'pipe:1']);
    if (!decoded.equals(raw)) return null;
  }
  return { name, w, h };
}

/** ffmpeg, `input` on its standard input; its error when it fails. @param {string[]} args @param {Buffer} [input] @returns {Promise<Buffer>} */
function run(args, input) {
  return new Promise((done, fail) => {
    const proc = execFile('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], { encoding: 'buffer', maxBuffer: 1 << 28, windowsHide: true },
      (error, stdout, stderr) => (error ? fail(new Error(`ffmpeg: ${String(stderr).trim() || error.message}`)) : done(stdout)));
    if (input) proc.stdin?.end(input);
  });
}

/**
 * The table of how `browser` shows pictures of `kind` through `filter` (lookFilter's): a .cube file's name in
 * looksDir(), learned once (a page of patches shown and captured). Null when it cannot be learned here, or the
 * browser does not show each color as one (a patch's middle not flat).
 * @param {import('playwright-core').Browser} browser @param {Kind} kind @param {string} filter
 * @param {{ renderer?: string }} [how] the browser's graphics renderer, which its colors may depend on
 * @returns {Promise<string | null>}
 */
export async function learnedLook(browser, kind, filter, { renderer = '' } = {}) {
  const apple10 = process.platform === 'darwin' && kind.source === 'video' && kind.codec === 'hevc' && kind.depth === 10
    && kind.matrix === 'bt2020nc' && kind.transfer === 'arib-std-b67' && kind.primaries === 'bt2020' && kind.range === 'tv'
    && await usesAppleSoftwareHevc10(await encoders());
  const key = hash(Buffer.from(JSON.stringify([apple10 ? 3 : VERSION, browser.version(), process.platform, process.arch, renderer, kind, filter])));
  const name = `${key}.cube`;
  const dir = looksDir();
  if (existsSync(join(dir, name))) return name;
  const learning = (learn[key] ??= (async () => {
    const work = mkdtempSync(join(tmpdir(), 'openfilm-look-'));
    try {
      const written = await patches(kind, work, apple10);
      if (!written) return null;
      const { name: media, w, h } = written;
      const tag = kind.source === 'image' ? `<img id="p" src="${media}"` : `<video id="p" src="${media}" muted preload="auto"`;
      // Seeking within a static first picture can wait a second for a presentation that never changes.
      const seek = kind.source === 'video' && kind.codec !== 'h264' && !staticChart(kind);
      writeFileSync(join(work, 'page.html'), `<!doctype html><html><body style="margin:0;background:#000">${tag} style="display:block;width:${w}px;height:${h}px;object-fit:fill;filter:${filter || 'none'}">
<script>
const p = document.getElementById('p');
window.film = { duration: 1, width: ${w}, height: ${h},
  ready: p.tagName === 'IMG' ? p.decode() : new Promise((r) => (p.readyState >= 2 ? r() : p.addEventListener('loadeddata', r, { once: true }))),
  frame(t) { ${seek ? 'p.currentTime = t;' : ''} } };
</script></body></html>`);
      const { FilmPage, serve } = await import('./host.mjs');
      const site = await serve(work);
      let shot;
      try {
        const page = await FilmPage.open(browser, site.url, 'page.html', { scale: 1 });
        try {
          /* a page's first picture comes out a little off the rest (render.mjs): one is taken and thrown away */
          await page.seek(0.5); await page.capture();
          await page.seek(1);
          shot = await page.capture({ format: 'png' });
        } finally { await page.close(); }
      } finally { await site.close(); }
      const rgb = await run(['-f', 'image2pipe', '-c:v', 'png', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], shot);
      if (rgb.length !== w * h * 3) return null;
      const lines = [`LUT_3D_SIZE ${SIDE}`];
      for (let i = 0; i < SIDE ** 3; i++) {
        const px = (i % COLUMNS) * PATCH, py = Math.floor(i / COLUMNS) * PATCH;
        const sum = [0, 0, 0], low = [255, 255, 255], high = [0, 0, 0];
        for (let y = PATCH / 4; y < (PATCH * 3) / 4; y++) for (let x = PATCH / 4; x < (PATCH * 3) / 4; x++) {
          const o = ((py + y) * w + px + x) * 3;
          for (let c = 0; c < 3; c++) { const v = rgb[o + c]; sum[c] += v; if (v < low[c]) low[c] = v; if (v > high[c]) high[c] = v; }
        }
        if ([0, 1, 2].some((c) => high[c] - low[c] > SPREAD)) return null;
        lines.push(sum.map((s) => (s / (PATCH / 2) ** 2 / 255).toFixed(6)).join(' '));
      }
      mkdirSync(dir, { recursive: true });
      const part = join(dir, `${key}.${process.pid}.part`);
      writeFileSync(part, `${lines.join('\n')}\n`);
      renameSync(part, join(dir, name));
      return name;
    } catch {
      return null;
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  })().then((learned) => {
    /* learned: its file says so from now on. Not: not tried again in this process, where a film's every clip of this
       kind would open the page again (two seconds each: a film of forty clips from one interview waited 77 s for a
       table the browser never showed flat) */
    if (learned) delete learn[key];
    return learned;
  }));
  return learning;
}
/** @type {Record<string, Promise<string | null>>} tables being learned in this process, and those that could not be, by their key */
const learn = {};

/**
 * ffmpeg's filters that take a decoded picture of `kind` to the colors the browser shows it in, through a table
 * (`cube`, a name in looksDir(): ffmpeg is run there): its matrix undone at full range into 16-bit R'G'B', then the
 * table, tetrahedral, as graders' tools read one.
 * @param {Kind} kind @param {string} cube
 */
export function lookChain(kind, cube) {
  const into = kind.source === 'image' ? 'format=gbrp16le' : `scale=flags=bilinear+accurate_rnd+full_chroma_int:in_color_matrix=${({ bt2020nc: 'bt2020', bt470bg: 'bt470' })[kind.matrix] ?? kind.matrix}:in_range=${kind.range}:out_range=pc,format=gbrp16le`;
  return `${into},lut3d=file=${cube}:interp=tetrahedral`;
}
