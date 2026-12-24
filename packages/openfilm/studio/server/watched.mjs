// @ts-check
/**
 * A video one wants a film like, taken apart before anything is made: where its shots begin, a picture of each, the
 * colours it is made of (picture-cuts.mjs). One of the person's own is read where it is. One of the web was played
 * through once by the app (apps/desktop web-watch.mjs), or got where it is a plain file; it is kept a day, for the agent
 * to measure and look at, and then goes by itself. It is in no project and not in the Library. What was learnt of it
 * stays.
 *
 *   POST /api/watched            { file, recorded?, w?, h?, asked?, page?, title?, site?, by?, part? }  →  Watched
 *                                (`asked`: the link it was asked for by, when its page has another address)
 *   GET  /api/watched?page=…     one played not long ago, by its link, and still here  →  Watched, or null
 *   POST /api/watched/place      { page }  →  { about }, the file one being played is told in once it is done
 *   GET  /api/watched/<id>/film  it, a range at a time;  …/<n>.jpg  a picture of its nth shot
 *
 *   ~/.openfilm/cache/watched/<id>/{about.json, film.mp4, 0.jpg, 1.jpg, …}
 */
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { parseFfprobeJson } from '../../src/ffprobe-json.mjs';
import { sharedHome } from '../../src/locations.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { coloursOf, cutsOf, FPS, LONGEST_MS, tinyFrames } from './picture-cuts.mjs';

/** How long one of the web stays. */
export const STAYS_MS = 24 * 3_600_000;
/** The page the app plays one in is this large, and the strip under it that says when its picture runs (web-watch.mjs). */
const SIDE = 1280;
const FOOT = 16;
/** A still is this high at most; and so many shots have one. */
const STILL = 360;
const STILLS = 120;
/** This many are made at once. */
const AT_ONCE = 4;
/** A picture no lighter than this (of 255) all the way through is none. */
const DARK = 6;

/**
 * @typedef {{ at: number, for: number }} Shot  ms
 * @typedef {{ id: string, title: string, page?: string, site?: string, by?: string, length: number, w: number, h: number, shots: Shot[], stills: number, colors: string[], file: string, until?: number, part?: boolean }} Watched
 *   `stills`: so many shots have a picture; `file`: where it is on this computer; `until`: when it goes (one of the web);
 *   `part`: only its beginning was played
 */

export const watchedFolder = () => join(sharedHome(), 'cache', 'watched');
const idOf = (/** @type {string} */ key) => createHash('sha256').update(key).digest('hex').slice(0, 20);
const isId = (/** @type {unknown} */ id) => typeof id === 'string' && /^[0-9a-f]{20}$/.test(id);

/** @param {string[]} args @returns {Promise<Buffer>} */
const ffmpeg = (args) => new Promise((resolve, reject) => {
  const child = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  /** @type {Buffer[]} */
  const parts = [];
  let said = '';
  child.stdout.on('data', (part) => { parts.push(part); });
  child.stderr.on('data', (part) => { said = (said + part).slice(-2000); });
  child.on('error', reject);
  child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(parts)) : reject(new Error(said.trim().split('\n').pop() || `ffmpeg ended with ${code}`))));
});

/** A file's picture as it is shown, how long it is, whether it has a sound. @param {string} file */
async function factsOf(file) {
  const said = await new Promise((resolve, reject) => execFile('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { timeout: 20_000, windowsHide: true, maxBuffer: 4 << 20 }, (error, out) => (error ? reject(error) : resolve(String(out)))));
  const { streams = [], format = {} } = /** @type {{ streams?: any[], format?: any }} */ (parseFfprobeJson(said) ?? {});
  const picture = streams.find((one) => one.codec_type === 'video' && !one.disposition?.attached_pic);
  const turned = Math.abs(Number(picture?.side_data_list?.find((/** @type {any} */ one) => one.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
  const [w, h] = turned ? [picture?.height, picture?.width] : [picture?.width, picture?.height];
  return { w: Number(w) || 0, h: Number(h) || 0, length: Math.round((Number(picture?.duration) || Number(format.duration) || 0) * 1000), sound: streams.some((one) => one.codec_type === 'audio') };
}

/**
 * The stretches, in frames, the film's picture ran in, by the strip at the page's foot: white while it did. One that
 * goes out for a frame or two did not stop. @param {Uint8Array} strip a byte for each frame @returns {[from: number, to: number][]}
 */
export function runsOf(strip) {
  /** @type {[number, number][]} */
  const runs = [];
  for (let i = 0; i < strip.length; i += 1) {
    if (strip[i] < 128) continue;
    const last = runs.at(-1);
    if (last && i - last[1] <= 2) last[1] = i + 1; else runs.push([i, i + 1]);
  }
  return runs.filter(([from, to]) => to - from > 2);
}

/** Where the film stands in the page it was played in, as large as it goes with its shape kept. @param {number} w @param {number} h */
export function boxOf(w, h) {
  const by = SIDE / Math.max(w, h);
  const [across, down] = [w, h].map((one) => Math.min(SIDE, 2 * Math.round((one * by) / 2)));
  return { w: across, h: down, x: 2 * Math.floor((SIDE - across) / 4), y: 2 * Math.floor((SIDE - down) / 4) };
}

/**
 * The film cut out of what was taken down of its page: its picture alone, the stretches it ran in put together, picture
 * and sound alike. @param {string} from @param {string} to @param {number} w @param {number} h its own size
 */
async function cutOut(from, to, w, h) {
  const strip = await ffmpeg(['-i', from, '-map', '0:v:0', '-an', '-vf', `fps=${FPS},crop=iw/20:${FOOT}:0:ih-${FOOT},scale=1:1:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1']);
  let runs = runsOf(strip);
  if (!runs.length) throw new HttpError(422, 'Its picture never ran.', { code: 'empty' });
  /* one that stopped again and again: what there is between its first and its last */
  if (runs.length > 80) runs = [[runs[0][0], runs[runs.length - 1][1]]];
  const box = boxOf(w, h), { sound } = await factsOf(from);
  const picture = `fps=${FPS},select='${runs.map(([a, b]) => `between(n,${a},${b - 1})`).join('+')}',setpts=N/(${FPS}*TB),crop=${box.w}:${box.h}:${box.x}:${box.y}${w < box.w ? `,scale=${2 * Math.round(w / 2)}:${2 * Math.round(h / 2)}` : ''},format=yuv420p`;
  /* in small pieces, so that what is left out of it ends where it does */
  const heard = `asetnsamples=n=240:p=0,aselect='${runs.map(([a, b]) => `between(t,${(a / FPS).toFixed(3)},${(b / FPS).toFixed(3)})`).join('+')}',asetpts=N/SR/TB`;
  await ffmpeg(['-i', from, '-filter_complex', `[0:v:0]${picture}[v]${sound ? `;[0:a:0]${heard}[a]` : ''}`, '-map', '[v]', ...(sound ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '160k'] : []),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-movflags', '+faststart', '-f', 'mp4', to]);
}

/** A picture out of the middle of each shot. @param {string} film @param {readonly Shot[]} shots @param {string} dir @returns {Promise<number>} how many, from the first */
async function stillsOf(film, shots, dir) {
  const wanted = shots.slice(0, STILLS);
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < wanted.length) {
      const n = next;
      next += 1;
      const at = (wanted[n].at + wanted[n].for / 2) / 1000;
      await ffmpeg(['-ss', at.toFixed(3), '-i', film, '-map', '0:v:0', '-frames:v', '1', '-vf', `scale=-2:'min(${STILL},ih)'`, '-q:v', '4', '-update', '1', join(dir, `${n}.jpg`)]).catch(() => {});
    }
  }));
  const lacks = wanted.findIndex((_, n) => !existsSync(join(dir, `${n}.jpg`)));
  return lacks < 0 ? wanted.length : lacks;
}

const words = (/** @type {unknown} */ said, most = 300) => (typeof said === 'string' && said.trim() ? said.replace(/\s+/g, ' ').trim().slice(0, most) : undefined);
const address = (/** @type {unknown} */ said) => { try { const at = new URL(String(said)); return /^https?:$/.test(at.protocol) ? at.href.slice(0, 4000) : undefined; } catch { return undefined; } };
const known = async (/** @type {string} */ id) => /** @type {Watched | null} */ (await readFile(join(watchedFolder(), id, 'about.json'), 'utf8').then(JSON.parse).catch(() => null));

/** One at a time, and one asked for twice is taken apart once. @type {Map<string, Promise<Watched>>} */
const under = new Map();
let last = /** @type {Promise<unknown>} */ (Promise.resolve());

/** @param {Record<string, unknown>} asked @returns {Promise<Watched>} */
export async function takeApart(asked) {
  const from = typeof asked.file === 'string' ? asked.file : '';
  if (!isAbsolute(from)) throw new HttpError(400, 'Which video, please.');
  const is = await stat(from).catch(() => null);
  if (!is?.isFile()) throw new HttpError(404, 'That video is not there any more.', { code: 'file-gone' });
  const page = address(asked.page);
  const id = idOf((page && address(asked.asked)) ?? page ?? `${from}\n${is.size}\n${is.mtimeMs}`);
  if (!page) { const had = await known(id); if (had && had.file === from) return had; }
  const going = under.get(id);
  if (going) return going;
  const made = last.then(async () => {
    const dir = join(watchedFolder(), id);
    await mkdir(dir, { recursive: true });
    let film = from;
    if (page) {
      film = join(dir, asked.recorded ? 'film.mp4' : `film${extname(from).toLowerCase() || '.mp4'}`);
      const half = `${film}.half`;
      if (asked.recorded) await cutOut(from, half, Number(asked.w) || SIDE, Number(asked.h) || SIDE);
      else await rename(from, half).catch(() => copyFile(from, half));
      for (const name of await readdir(dir)) if (/^film\./.test(name) && name !== basename(half)) await rm(join(dir, name), { force: true });
      await rename(half, film);
    }
    const facts = await factsOf(film);
    if (!facts.w || !facts.length) throw new HttpError(422, 'There is no picture in it.', { code: 'empty' });
    const frames = facts.length <= LONGEST_MS ? await tinyFrames(film) : null;
    if (page && frames && !frames.some((light) => light > DARK)) { await rm(dir, { recursive: true, force: true }); throw new HttpError(422, 'Its picture is black.', { code: 'black' }); }
    const starts = [0, ...(frames ? cutsOf(frames) : [])].filter((at) => at < facts.length);
    const shots = starts.map((at, i) => ({ at, for: (starts[i + 1] ?? facts.length) - at }));
    const stills = await stillsOf(film, shots, dir);
    /** @type {Watched} */
    const about = {
      id, title: words(asked.title) ?? basename(from, extname(from)),
      ...(page ? { page } : {}), ...(words(asked.site) ? { site: words(asked.site, 80) } : {}), ...(words(asked.by) ? { by: words(asked.by, 80) } : {}),
      ...facts, shots, stills, colors: frames ? coloursOf(frames, FPS / 2) : [], file: film,
      ...(page ? { until: Date.now() + STAYS_MS } : {}), ...(asked.part === true ? { part: true } : {}),
    };
    await writeFile(join(dir, 'about.json'), `${JSON.stringify(about)}\n`);
    return about;
  }).finally(() => under.delete(id));
  under.set(id, made);
  last = made.catch(() => {});
  return made;
}

/**
 * Where one that is being played will be told of: its about.json, the last of it that is written, with the video, its
 * shots and colours in it. One left there by a video whose day is over goes, so that what comes is the new one.
 * @param {unknown} link
 */
export async function placeOf(link) {
  const page = address(link);
  if (!page) throw new HttpError(400, 'Which video, please.');
  const had = await known(idOf(page)), about = join(watchedFolder(), idOf(page), 'about.json');
  if (had && !existsSync(had.file)) await rm(about, { force: true });
  return { about };
}

/** Those of the web whose day is over go; what was learnt of them stays. */
export async function sweepWatched(now = Date.now()) {
  const root = watchedFolder();
  for (const id of await readdir(root).catch(() => /** @type {string[]} */ ([]))) {
    const about = await known(id), dir = join(root, id);
    if (about && !about.until) continue;
    /* one that never came to its end is kept no longer either */
    const until = about?.until ?? (await stat(dir).then((is) => is.mtimeMs, () => 0)) + STAYS_MS;
    if (until > now) continue;
    for (const name of await readdir(dir).catch(() => /** @type {string[]} */ ([]))) if (/^film\./.test(name)) await rm(join(dir, name), { force: true });
  }
}

/**
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {readonly string[]} parts after /api/watched/ @param {URL} url
 * @param {(req: import('./http.mjs').Req, res: import('./http.mjs').Res, file: string | null, how?: { check?: boolean }) => unknown} send a file, a range of it answered as one
 */
export async function watchedRoute(req, res, parts, url, send) {
  if (!parts.length && req.method === 'POST') {
    void sweepWatched().catch(() => {});
    return json(res, 200, await takeApart(/** @type {Record<string, unknown>} */ (await readJson(req) ?? {})));
  }
  if (!parts.length && req.method === 'GET') {
    const page = address(url.searchParams.get('page')), had = page ? await known(idOf(page)) : null;
    return json(res, 200, had && (had.until ?? 0) > Date.now() && existsSync(had.file) ? had : null);
  }
  if (parts.length === 1 && parts[0] === 'place' && req.method === 'POST') return json(res, 200, await placeOf((await readJson(req))?.page));
  const [id, name] = parts;
  if (req.method === 'GET' && parts.length === 2 && isId(id)) {
    if (name === 'film') { const about = await known(id); return send(req, res, about && dirname(about.file) === join(watchedFolder(), id) ? about.file : null); }
    if (/^\d{1,3}\.jpg$/.test(name)) return send(req, res, join(watchedFolder(), id, name), { check: true });
  }
  throw new HttpError(404, 'no such API');
}
