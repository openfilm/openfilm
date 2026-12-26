// @ts-check
/**
 * What of a person's materials is more than a media file, made ready for the Community (community-share.mjs): a filter
 * (a table of colours, sent as its grade and a picture it is seen on), a look for words (its variables), and a template,
 * an effect or a transition (one page, sent behind OpenFilm's guard, with a poster and how it plays, drawn here).
 *
 *   materialShareable(abs, kind)   whether a file is one of the kind, and what stands in the way
 *   prepared(kind, { abs, vars })  what is sent of it: its fields, and each file with its bytes
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { gradeOfCube } from '../../src/color/cube-grade.mjs';
import { launch } from '../../src/browser.mjs';
import { guarded, pageProblem, PAGE_MAX_BYTES, PAGE_MAX_SECONDS } from '../../src/own-page.mjs';
import { HttpError } from './http.mjs';

/** @typedef {'filter' | 'text' | 'template' | 'effect' | 'transition'} Material */
export const MATERIALS = /** @type {readonly Material[]} */ (['filter', 'text', 'template', 'effect', 'transition']);
/** What a service that does not say what it takes does take: the kinds people could share before it said. */
export const TAKEN_BEFORE = ['media', 'sticker', 'music', 'sound'];
/** @param {unknown} kind @returns {kind is Material} */
export const isMaterial = (kind) => /** @type {readonly unknown[]} */ (MATERIALS).includes(kind);
const EXT = /** @type {const} */ ({ filter: 'cube', text: 'json', template: 'html', effect: 'html', transition: 'html' });
const CUBE_MAX_BYTES = 16 * 1024 * 1024;
const PICTURE_MAX_BYTES = 1024 * 1024;

/**
 * The variables of a look for words, as every OpenFilm reads them; null: one of them loads something, or is not to be read.
 * @param {unknown} vars @returns {Record<string, string> | null}
 */
export function sharedVars(vars) {
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return null;
  const all = Object.entries(vars);
  return all.length >= 1 && all.length <= 24 && all.every(([key, value]) => /^--[a-z][a-z0-9-]{0,39}$/.test(key) && typeof value === 'string' && /^[\x20-\x7e]{1,200}$/.test(value) &&
    !/[<>{};\\@]|\b(?:url|image-set|image|src|expression|var)\s*\(/i.test(value)) ? /** @type {Record<string, string>} */ (Object.fromEntries(all)) : null;
}
const varsIn = (/** @type {string} */ text) => { try { return sharedVars(JSON.parse(text)?.vars); } catch { return null; } };

/**
 * A file of one's own as one of a kind: its size, or why it can not go.
 * @param {string} abs @param {Material} kind @returns {Promise<{ ext: string, bytes: number, media: 'image' | 'style' | 'page' | null, problem?: 'not-media' | 'too-big' | 'no-film' | 'outside' | 'no-look' }>}
 */
export async function materialShareable(abs, kind) {
  const ext = extname(abs).slice(1).toLowerCase().replace(/^htm$/, 'html');
  const info = await stat(abs).catch(() => null);
  const out = { ext, bytes: info?.size ?? 0, media: /** @type {'image' | 'style' | 'page' | null} */ (null) };
  if (!info?.isFile() || ext !== EXT[kind]) return { ...out, problem: 'not-media' };
  if (info.size > (kind === 'filter' ? CUBE_MAX_BYTES : PAGE_MAX_BYTES)) return { ...out, problem: 'too-big' };
  const text = await readFile(abs, 'utf8').catch(() => '');
  if (kind === 'filter') { try { gradeOfCube(text); return { ...out, media: 'image' }; } catch { return { ...out, problem: 'no-look' }; } }
  if (kind === 'text') return varsIn(text) ? { ...out, media: 'style' } : { ...out, problem: 'no-look' };
  const problem = pageProblem(text);
  return problem ? { ...out, problem } : { ...out, media: 'page' };
}

/* ── what it is seen by ── */

const page = (/** @type {string} */ body) => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden}svg{display:block;width:100%;height:100%}</style>${body}`;
/** A quiet place: a sky, hills, water and a face's tones, so that a change of any colour is seen. */
const PLACE = page('<svg viewBox="0 0 160 100" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="#4f86b8"/><stop offset=".62" stop-color="#d9c9b4"/><stop offset="1" stop-color="#f0b98a"/></linearGradient><linearGradient id="w" x2="0" y2="1"><stop stop-color="#c79a80"/><stop offset="1" stop-color="#2f4f63"/></linearGradient><radialGradient id="l"><stop stop-color="#fff3d6"/><stop offset=".25" stop-color="#ffe2ae" stop-opacity=".8"/><stop offset="1" stop-color="#ffd9a0" stop-opacity="0"/></radialGradient></defs><rect width="160" height="66" fill="url(#s)"/><circle cx="108" cy="50" r="34" fill="url(#l)"/><path d="M0 52 26 36l18 12 22-20 30 26 20-10 44 18v10H0z" fill="#5f6f7c"/><path d="M0 60q30-12 62-3t98-5v16H0z" fill="#4c6148"/><rect y="66" width="160" height="34" fill="url(#w)"/><path d="M0 78q46-12 70 6t44 16H0z" fill="#3a3a2c"/><path d="M92 74h34M98 80h24M102 87h14" stroke="#ffe6c2" stroke-opacity=".5" stroke-width="1.2" stroke-linecap="round"/></svg>');
/** What stands under a page as it plays: a quiet light; under a transition two, the one giving way to the other. */
const GROUNDS = ['linear-gradient(135deg, #34404f, #6a5d55 55%, #c79f77)', 'linear-gradient(135deg, #23313a, #3f6670 55%, #a9c2b4)'];
/* the page as OpenFilm holds one of others: a frame of its own that reaches nothing around it */
const HOLDER = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden;background:${GROUNDS[0]}}body[data-after]{background:${GROUNDS[1]}}iframe{display:block;width:100%;height:100%;border:0}</style><iframe sandbox="allow-scripts"></iframe>`;
const FPS = 15, SHOWN_SECONDS = 6;

const ffmpeg = (/** @type {string[]} */ args) => /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
  execFile('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], { windowsHide: true, timeout: 180_000 }, (error) => (error ? reject(error) : resolve()));
}));
const undrawn = () => new HttpError(422, 'It could not be drawn, so there is no picture of it to share it with.', { code: 'poster' });

/** The picture a filter is seen on, before it. @returns {Promise<Buffer>} */
export async function samplePicture() {
  const browser = await launch();
  try {
    const at = await browser.newPage({ viewport: { width: 960, height: 600 } });
    await at.setContent(PLACE);
    return await at.screenshot({ type: 'jpeg', quality: 88 });
  } finally { await browser.close(); }
}

/**
 * A page as it plays: how long it is, its poster (its middle) and a small MP4 of its first seconds, over quiet pictures.
 * It is opened behind the guard, with every request it makes refused.
 * @param {string} html as it is shared @param {Material} kind @returns {Promise<{ durationMs: number, poster: Buffer, preview: Buffer }>}
 */
export async function drawnPage(html, kind) {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-material-'));
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await context.route('**/*', (/** @type {any} */ route) => route.abort());
    const at = await context.newPage();
    await at.setContent(HOLDER);
    await at.evaluate((/** @type {string} */ page) => { const frame = document.querySelector('iframe'); if (frame) frame.srcdoc = page; }, html);
    const inside = await (await at.waitForSelector('iframe')).contentFrame();
    if (!inside) throw undrawn();
    await inside.waitForLoadState('load', { timeout: 20_000 });
    const facts = await inside.evaluate(async () => {
      const film = () => /** @type {any} */ (window).film;
      for (let n = 0; n < 200 && typeof film()?.frame !== 'function'; n += 1) await new Promise((next) => setTimeout(next, 50));
      if (typeof film()?.frame !== 'function') return null;
      await (typeof film().ready === 'function' ? film().ready() : film().ready);
      return { seconds: Number(film().duration) || 0, w: Number(film().width) || 0, h: Number(film().height) || 0 };
    });
    if (!facts || !(facts.seconds > 0) || facts.seconds > PAGE_MAX_SECONDS) throw new HttpError(422, 'It gives no window.film that lasts up to a minute.', { code: facts ? 'too-long' : 'no-film' });
    /* one laid out at a size of its own is drawn at it, no larger than a picture a screen has */
    if (facts.w >= 100 && facts.h >= 100 && facts.w <= 3840 && facts.h <= 3840) await at.setViewportSize({ width: Math.round(facts.w), height: Math.round(facts.h) });
    const stand = async (/** @type {number} */ t, /** @type {string} */ name) => {
      if (kind === 'transition') await at.evaluate((/** @type {boolean} */ after) => { document.body.toggleAttribute('data-after', after); }, t >= facts.seconds / 2);
      await inside.evaluate(async (/** @type {number} */ now) => {
        for (const one of document.getAnimations()) { one.pause(); one.currentTime = now * 1000; }
        await /** @type {any} */ (window).film.frame(now, { sample: 0, samples: 1 });
      }, t);
      await at.screenshot({ path: join(dir, name), type: 'jpeg', quality: 90 });
    };
    const shown = Math.min(facts.seconds, SHOWN_SECONDS), count = Math.max(2, Math.round(shown * FPS));
    for (let n = 0; n < count; n += 1) await stand((n / count) * shown, `f${String(n).padStart(4, '0')}.jpg`);
    /* its picture: at its fullest, but for a transition while both shots are still seen */
    await stand(facts.seconds * (kind === 'transition' ? 0.36 : 0.5), 'still.jpg');
    const poster = join(dir, 'poster.jpg'), preview = join(dir, 'preview.mp4');
    await ffmpeg(['-i', join(dir, 'still.jpg'), '-vf', "scale='min(1280,iw)':-2", '-q:v', '3', poster]);
    await ffmpeg(['-framerate', String(FPS), '-i', join(dir, 'f%04d.jpg'), '-vf', 'scale=640:-2,format=yuv420p', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-movflags', '+faststart', preview]);
    const made = { durationMs: Math.max(1, Math.round(facts.seconds * 1000)), poster: await readFile(poster), preview: await readFile(preview) };
    if (made.poster.length > PICTURE_MAX_BYTES) { await ffmpeg(['-i', poster, '-vf', 'scale=960:-2', '-q:v', '6', join(dir, 'small.jpg')]); made.poster = await readFile(join(dir, 'small.jpg')); }
    return made;
  } catch (e) { throw e instanceof HttpError ? e : undrawn(); } finally {
    await browser.close().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
}

/** @typedef {{ sha256: string, bytes: number, data: Buffer }} Held */
const held = (/** @type {Buffer} */ data) => ({ sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length, data });
const named = (/** @type {Held} */ { sha256, bytes }) => ({ sha256, bytes });

/**
 * What is sent of one: what the service asks of its kind (`fields`), and its files with their bytes (`files`).
 * @param {Material} kind @param {{ abs?: string, vars?: unknown }} from its file, or a look kept on this computer with none
 * @param {{ sample?: () => Promise<Buffer>, drawn?: typeof drawnPage }} [o]
 * @returns {Promise<{ fields: Record<string, unknown>, files: Held[] }>}
 */
export async function prepared(kind, { abs, vars }, { sample = samplePicture, drawn = drawnPage } = {}) {
  if (kind === 'text') {
    const said = abs ? varsIn(await readFile(abs, 'utf8')) : sharedVars(vars);
    if (!said) throw new HttpError(422, 'Its look can not be read, or holds a value no OpenFilm takes from others.', { code: 'format' });
    const file = held(Buffer.from(`${JSON.stringify({ vars: said }, null, 1)}\n`));
    return { fields: { media: 'style', ext: 'json', durationMs: 0, file: named(file), vars: said }, files: [file] };
  }
  if (!abs) throw new HttpError(400, 'path: a file of your library');
  const text = await readFile(abs, 'utf8');
  if (kind === 'filter') {
    const { grade } = gradeOfCube(text);
    const file = held(await sample());
    return { fields: { media: 'image', ext: 'jpg', durationMs: 0, file: named(file), grade }, files: [file] };
  }
  const html = guarded(text);
  const { durationMs, poster, preview } = await drawn(html, kind);
  const [file, still, moving] = [held(Buffer.from(html)), held(poster), held(preview)];
  if (file.bytes > PAGE_MAX_BYTES) throw new HttpError(422, 'It is larger than a page may be (2 MB).', { code: 'too-big' });
  return { fields: { media: 'page', ext: 'html', durationMs, file: named(file), poster: named(still), preview: named(moving) }, files: [file, still, moving] };
}
