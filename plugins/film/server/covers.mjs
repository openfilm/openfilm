// @ts-check
/**
 * A film's covers, the pictures a platform shows before it plays: each a film of one frame in a folder of its own under
 * `covers/`, its stage the platform's size, its files named from there (`../../assets/a.jpg`), so it opens in the editor
 * as a compound clip's film does (parts.mjs). Made from a moment of the film (drawn into the cover's folder at the size
 * that fills it) and a look of the library's (a cover style of a pack in the person's library, @openfilm's or anyone's,
 * copied in), or from nothing; drawn as a picture from the project's folder, where its files are.
 */
import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { basename, join, relative, resolve, sep } from 'node:path';
import { FILM_FILE, filmHtml, readFilm, readFilmFile } from '../lib/film-doc.mjs';
import { open } from '../lib/shared.mjs';
import { FrameError, launch } from '../lib/host.mjs';
import { builtInRoot, fetchLibrary, libraryAdded, libraryIndex } from 'openfilm/kernel/server/library';
import { COVERS } from './compound.mjs';
import { trimEnds } from '../lib/text-scan.mjs';
import { recycle } from 'openfilm/kernel/server/recycle-bin';
import { writeAtomic } from 'openfilm/kernel/server/atomic';
import { changeProjectFilm } from './film.mjs';
import { forget as forgetPersonEdits } from './person-edits.mjs';
import { imageSize } from 'openfilm/service';

/** @typedef {import('./ops.mjs').FilmValue} FilmValue */
/** @typedef {import('./ops.mjs').Clip} Clip */

export { COVERS };

/** How long each clip of a cover lasts: a cover is one frame, and a still needs a length. */
const ONE = /** @type {[number, number]} */ ([0, 1]);

/** The ids of the clips a cover is made with, which its editor finds again: its picture (a moment of the film, a picture
    of the project's, a color) and its look. */
export const FRAME_ID = 'frame';
export const LOOK_ID = 'look';

export class CoverFilmError extends Error {
  /** @param {string} message @param {number} [status] */
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** A stage a cover may have: whole pixels, 64 to 4096 on a side. @param {unknown} stage */
function stageOf(stage) {
  const s = /** @type {{ w?: unknown, h?: unknown } | null} */ (stage);
  const w = Math.round(Number(s?.w)), h = Math.round(Number(s?.h));
  if (!(w >= 64 && w <= 4096 && h >= 64 && h <= 4096)) throw new CoverFilmError('a cover is 64 to 4096 pixels on a side');
  return { w, h };
}

/** A cover's folder as asked (`covers/<name>`), refused when it is anything else. @param {string} root @param {unknown} folder */
export function coverFolder(root, folder) {
  const rel = String(folder ?? '');
  const at = resolve(root, rel);
  if (!at.startsWith(resolve(root, COVERS) + sep) || relative(resolve(root, COVERS), at).split(sep).length !== 1) throw new CoverFilmError('not a cover\'s folder', 404);
  return { rel: relative(root, at).split(sep).join('/'), abs: at };
}

/** A folder under covers/ no cover is in yet: `covers/<name>`, else `covers/<name>-2`… @param {string} root @param {string} name */
function freeFolder(root, name) {
  const stem = trimEnds(name.replace(/[^\p{L}\p{N}_-]+/gu, '-'), (c) => c === '-') || 'cover';
  for (let n = 1; ; n++) {
    const rel = `${COVERS}/${n === 1 ? stem : `${stem}-${n}`}`;
    if (!existsSync(join(root, rel))) return rel;
  }
}

/**
 * The project's covers, oldest first: each its folder, name, stage and when it last changed.
 * @param {string} root
 */
export async function listCovers(root) {
  const names = await readdir(join(root, COVERS)).catch(() => /** @type {string[]} */ ([]));
  /** @type {{ folder: string, name: string, stage: { w: number, h: number }, made: number, changed: number }[]} */
  const covers = [];
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const file = join(root, COVERS, name, FILM_FILE);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) continue;
    const text = await readFile(file, 'utf8').catch(() => null);
    if (text == null) continue;
    const { doc } = readFilmFile(text);
    if (!doc) continue;
    covers.push({ folder: `${COVERS}/${name}`, name, stage: doc.stage ?? { w: 1920, h: 1080 }, made: info.birthtimeMs, changed: info.mtimeMs });
  }
  return covers.sort((a, b) => a.made - b.made);
}

/** Studio's note of the cover the film is shown by (its card, its start): `.openfilm/covers.json`, `{ main: <folder> }`. */
const mainNote = (/** @type {string} */ root) => join(root, '.openfilm', 'covers.json');
const readMainNote = (/** @type {string} */ root) => readFile(mainNote(root), 'utf8').then((text) => JSON.parse(text)?.main).catch(() => null);

/** @type {Map<string, Promise<unknown>>} */
const selectionJobs = new Map();
/** @template T @param {string} root @param {() => Promise<T>} change */
function changeSelection(root, change) {
  const next = (selectionJobs.get(root) ?? Promise.resolve()).then(change);
  const settled = next.catch(() => {});
  selectionJobs.set(root, settled);
  void settled.then(() => { if (selectionJobs.get(root) === settled) selectionJobs.delete(root); });
  return next;
}

/**
 * The cover confirmed in the editor. Designs that have never been selected are not a project's cover.
 * @param {string} root @param {{ folder: string }[]} covers
 */
export async function mainCover(root, covers) {
  if (!covers.length) return null;
  const named = await readMainNote(root);
  return covers.find((c) => c.folder === named)?.folder ?? null;
}

/** The cover the film is shown by, from now on. @param {string} root @param {unknown} folder */
export function setMainCover(root, folder) {
  return changeSelection(root, async () => {
    const { rel, abs } = coverFolder(root, folder);
    if (!existsSync(join(abs, FILM_FILE))) throw new CoverFilmError('no such cover', 404);
    await mkdir(join(root, '.openfilm'), { recursive: true });
    await writeAtomic(mainNote(root), `${JSON.stringify({ main: rel })}\n`);
    return rel;
  });
}

/**
 * None of the designed covers is the one the film is shown by any more: a picture was made the project's cover in its
 * place (Studio's cover.mjs), which replaces what was shown (River, 2026-12-10: "by default it is the cover from the
 * edit; when the person uploads one, that replaces it"). The designs stay, to be chosen again.
 * @param {string} root
 */
export function clearMainCover(root) {
  return changeSelection(root, () => rm(mainNote(root), { force: true }));
}

/**
 * A picture of the project (`assets/…`, as the project names it) as a cover's picture: filling the cover, cropped at its
 * edges where the shapes differ.
 * @param {string} root @param {unknown} src
 * @returns {Clip}
 */
function pictureClip(root, src) {
  const rel = String(src ?? '');
  if (!rel.startsWith('assets/') || rel.split('/').includes('..') || !existsSync(join(root, rel))) throw new CoverFilmError('a picture of the project, under assets/');
  return /** @type {Clip} */ ({ id: FRAME_ID, src: `../../${rel}`, time: ONE, style: 'object-fit: cover' });
}

/** A color or a gradient a cover's picture may be: CSS of a few plain words, nothing that loads or runs. */
const PLAIN_CSS = /^(#[0-9a-f]{3,8}|(linear|radial)-gradient\([#a-z0-9(),.%\s-]{1,200}\))$/i;

/**
 * A color or a gradient as a cover's picture: a page of its own beside the cover, named by what it draws.
 * @param {string} abs the cover's folder @param {unknown} css
 * @returns {Promise<Clip>}
 */
async function colorClip(abs, css) {
  const fill = String(css ?? '').trim();
  if (!PLAIN_CSS.test(fill)) throw new CoverFilmError('a color (#rrggbb) or a linear or radial gradient');
  const name = `color-${createHash('sha256').update(fill).digest('hex').slice(0, 10)}.html`;
  await writeFile(join(abs, name), `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<style>html, body { margin: 0; height: 100%; background: ${fill}; }</style>\n</head>\n<body>\n<script>window.film = { frame() {} };</script>\n</body>\n</html>\n`);
  return /** @type {Clip} */ ({ id: FRAME_ID, src: name, time: ONE });
}

/**
 * A cover put back as it was when its design began (its film.html as read then): what Cancel does. Written as Studio
 * writes the person's edits (film.mjs), so it is one of theirs: a write of anyone else's would have their edits merged
 * back over it. Its other files stay (a picture taken or made meanwhile is the project's to keep).
 * @param {string} root @param {unknown} folder @param {unknown} text
 */
export async function restoreCover(root, folder, text) {
  const { abs } = coverFolder(root, folder);
  const was = typeof text === 'string' ? readFilmFile(text) : null;
  if (!was?.doc || !was.value) throw new CoverFilmError('the cover as it was, please', 422);
  const value = /** @type {FilmValue} */ (was.value);
  await changeProjectFilm(abs, () => ({ value }), { replaceBroken: true });
}

/**
 * A cover whose moments of the film lost their pictures (`frame-<ms>.jpg`, `frame-<ms>-q.jpg` named in its film.html,
 * not in its folder) has them drawn again from the film, at the cover's size, as the person's edit: what the design
 * does as it opens one, so a cover left pointing at a picture that is gone shows the film again instead of black (one
 * made before 2026-12-09, when the person's edits of an old cover could be merged over a new one in the same folder,
 * see makeCover). Returns whether anything was drawn.
 * @param {string} root @param {unknown} folder
 */
export async function healCover(root, folder) {
  const { abs } = coverFolder(root, folder);
  const { value } = readFilmFile(await readFile(join(abs, FILM_FILE), 'utf8').catch(() => ''));
  if (!value) return false;
  const film = /** @type {FilmValue} */ (value);
  const stage = film.stage ?? { w: 1920, h: 1080 };
  /** @type {Map<string, Clip>} each lost picture's name, and the clip drawn for its moment */
  const drawn = new Map();
  for (const track of film.tracks) {
    for (const clip of track.clips) {
      const src = clip.src.split('#')[0] ?? '';
      const ms = /^frame-(\d+)(?:-q)?\.jpg$/.exec(src)?.[1];
      if (ms == null || drawn.has(src) || existsSync(join(abs, src))) continue;
      drawn.set(src, await frameClip(root, abs, Number(ms) / 1000, stage)); // eslint-disable-line no-await-in-loop
    }
  }
  if (!drawn.size) return false;
  await changeProjectFilm(abs, (now) => {
    let any = false;
    for (const track of now.tracks) {
      for (const [i, clip] of track.clips.entries()) {
        const fresh = drawn.get(clip.src.split('#')[0] ?? '');
        if (!fresh) continue;
        track.clips[i] = drawnOver(clip, fresh);
        any = true;
      }
    }
    return any ? { value: now } : null;
  });
  return true;
}

/** A cover made in a design that was cancelled: to the recycle bin, whole. @param {string} root @param {unknown} folder */
export function discardCover(root, folder) {
  return changeSelection(root, async () => {
    const { rel, abs } = coverFolder(root, folder);
    if (!existsSync(join(abs, FILM_FILE))) throw new CoverFilmError('no such cover', 404);
    const selected = await readMainNote(root) === rel;
    if (selected) await rm(mainNote(root), { force: true });
    try {
      await recycle(abs, 'folder');
    } catch (error) {
      if (selected && existsSync(join(abs, FILM_FILE))) await writeAtomic(mainNote(root), `${JSON.stringify({ main: rel })}\n`);
      throw error;
    }
    /* its film gone with it: what Studio kept of the person's edits to it is no cover's now (makeCover) */
    forgetPersonEdits(abs);
  });
}

/** The pictures made for the film's covers (`assets/image/cover-…`), the newest first: what a cover can go back to. @param {string} root */
export async function madeCoverPictures(root) {
  const dir = join(root, 'assets', 'image');
  /* a subject cut out of one (`…-subject`) is a layer over a picture, not one */
  const names = (await readdir(dir).catch(() => /** @type {string[]} */ ([]))).filter((n) => /^cover-.+\.(png|jpe?g|webp)$/i.test(n) && !/-subject(-[\w-]+)?\.png$/i.test(n));
  const dated = await Promise.all(names.map(async (n) => ({ n, at: (await stat(join(dir, n)).catch(() => null))?.mtimeMs ?? 0 })));
  return dated.sort((a, b) => b.at - a.at).slice(0, 40).map((d) => `assets/image/${d.n}`);
}

/** @typedef {{ id: string, group: string, name: Record<string, string>, src: string, poster: string, about: string, props: object[], categories: string[] }} CoverLook */

/** @typedef {{ id: string, name: Record<string, string> }} Named */

/**
 * The looks a cover can take: the cover styles of the packs in the person's library, anyone's, each by its name in the
 * Community (`cover/<id>`'s id); `src` and `poster` are its page's and poster's places in the library. Their groups
 * (over the picture, or a design of its own) and the kinds of film they are listed by (a look's `suits`) are
 * library/covers/covers.json's.
 * @returns {Promise<{ version: 1, groups: Named[], categories: Named[], items: CoverLook[] }>}
 */
export async function coverLooks() {
  const index = /** @type {{ items: import('openfilm/kernel/server/community-library').Item[] }} */ (libraryIndex());
  const added = new Set(libraryAdded());
  /** @type {CoverLook[]} */
  const items = index.items.filter((it) => it.kind === 'cover' && it.cid && (added.has(it.group) || added.has(it.id))).map((it) => ({
    id: String(it.cid).slice('cover/'.length), group: it.layout ?? 'frame', name: it.name, src: `${it.id}/files/${it.src}`, poster: String(it.poster), about: it.about,
    props: it.props ?? [], categories: it.suits ?? [],
  }));
  const file = join(builtInRoot(), COVERS, 'covers.json');
  const own = /** @type {{ groups?: Named[], categories?: Named[] }} */ (existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : {});
  return { version: 1, groups: own.groups ?? [], categories: own.categories ?? [], items };
}

/** A look of the library by its id, refused when there is none. @param {unknown} id */
async function lookOf(id) {
  const looks = await coverLooks();
  const look = looks.items.find((l) => l.id === id);
  if (!look) throw new CoverFilmError(`no look ${String(id)}`, 404);
  return look;
}

/**
 * A look copied into a cover's folder (a copy of its own: the cover never changes with the library), as the clip that
 * shows it over the whole stage, its words and colors the clip's to change. A look of the Community's is fetched first.
 * @param {string} abs the cover's folder @param {unknown} id
 * @returns {Promise<Clip>}
 */
async function lookClip(abs, id) {
  const look = await lookOf(id);
  const name = `look-${look.id}.html`;
  const page = await fetchLibrary(look.src);
  if (!page) throw new CoverFilmError(`the look ${look.id} could not be fetched`, 503);
  await copyFile(page, join(abs, name));
  return /** @type {Clip} */ ({ id: LOOK_ID, src: name, time: ONE, attrs: { 'data-props': JSON.stringify(look.props) } });
}

/** ffmpeg with these arguments, `input` on its stdin. @param {string[]} args @param {Buffer} [input] @param {AbortSignal} [signal] */
function ffmpeg(args, input, signal) {
  return new Promise((done, fail) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-y', ...args], { signal, killSignal: 'SIGKILL', stdio: [input ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr?.on('data', (d) => { err += d; });
    /** @type {Error | undefined} */
    let failure;
    child.on('error', (error) => { failure = error; });
    child.on('close', (code) => {
      if (failure) fail(failure);
      else if (code === 0) done(undefined);
      else fail(new Error(err.trim() || 'ffmpeg ' + code));
    });
    // A rejected encoder may close stdin before reading the complete cover. Its exit carries the actionable error.
    child.stdin?.on('error', (error) => {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EPIPE') {
        failure = error;
        child.kill('SIGKILL');
      }
    });
    if (input) child.stdin?.end(input);
  });
}

/**
 * How long the film's page stays open after it was last used, so the next moment picked is quick: a design open keeps
 * it open longer by asking again (warmCovers) while it is.
 */
const KEEP_MS = 60_000;
/** @type {{ key: string, scale: number, film: Promise<any>, queue: Promise<unknown>, timer: NodeJS.Timeout | null } | null} */
let kept = null;

/**
 * `run` on the film's page, opened once and kept open a while (until film.html changes or KEEP_MS passes unused): picking
 * one moment after another seeks the open page instead of opening the film again each time. A page kept at a larger
 * scale serves a smaller one as it is (its pictures are taken at the width asked); a larger one opens it again. Runs one
 * at a time. A film some of whose files are gone is drawn without them, as the editor shows it.
 * @template T @param {string} root @param {number} scale @param {(film: any) => Promise<T>} run @returns {Promise<T>}
 */
async function keptFilm(root, scale, run) {
  const file = join(root, FILM_FILE);
  const key = `${file}\0${(await stat(file)).mtimeMs}`;
  if (kept && (kept.key !== key || kept.scale < scale)) closeKept();
  if (!kept) kept = { key, scale, film: openThere(file, { root, playable: true, scale }), queue: Promise.resolve(), timer: null };
  const here = kept;
  if (here.timer) clearTimeout(here.timer);
  const done = here.queue.then(async () => run(await here.film));
  here.queue = done.catch(() => {});
  try { return await done; }
  catch (e) { if (kept === here) closeKept(); throw e; }
  finally {
    if (kept === here) { here.timer = setTimeout(() => { if (kept === here) closeKept(); }, KEEP_MS); here.timer.unref?.(); }
  }
}

/** @param {string} file @param {{ root: string, playable: boolean, scale: number }} how */
async function openThere(file, how) {
  try { return await open(file, how); }
  catch (e) {
    if (!(e instanceof FrameError) || !e.missingFiles.length) throw e;
    return open(file, /** @type {typeof how} */ ({ ...how, skipMissing: true }));
  }
}

function closeKept() {
  const was = kept;
  kept = null;
  if (!was) return;
  if (was.timer) clearTimeout(was.timer);
  void was.queue.then(() => was.film).then((f) => f.close(), () => {});
}

/** The film's own stage (what its pictures are laid out at), and the scale a cover of `stage` is drawn sharp at. @param {string} root @param {{ w: number, h: number }} stage */
async function filmScale(root, stage) {
  const own = await readFile(join(root, FILM_FILE), 'utf8').catch(() => null);
  if (own == null) throw new CoverFilmError('this project has no film to take a frame of');
  const laid = readFilmFile(own).doc?.stage ?? { w: 1920, h: 1080 };
  /* drawn as sharp as the cover needs, never smaller than the film is laid out */
  return { meta: { width: laid.w, height: laid.h }, scale: Math.max(1, stage.w / laid.w, stage.h / laid.h) };
}

/**
 * The page the covers' frames are taken from, opened ahead for a cover of `stage` (the design opened): the first moment
 * picked is then as quick as the next.
 * @param {string} root @param {unknown} stage
 */
export async function warmCovers(root, stage) {
  const { scale } = await filmScale(root, stageOf(stage));
  await keptFilm(root, scale, async () => null);
}

/**
 * The whole film at `at` seconds as a JPEG `w` pixels wide, from the page the frames are taken from (at whatever scale
 * it is kept at): what a cover shows of the film while its moment is picked, before that moment's picture is made.
 * @param {string} root @param {unknown} at @param {unknown} w @returns {Promise<Buffer>}
 */
export async function coverPeek(root, at, w) {
  const t = Number(at), width = Math.round(Number(w));
  if (!Number.isFinite(t) || t < 0) throw new CoverFilmError('a moment of the film, in seconds');
  if (!Number.isFinite(width) || width < 16 || width > 2048) throw new CoverFilmError('a width between 16 and 2048');
  await filmScale(root, { w: 16, h: 16 });
  return keptFilm(root, 1, async (film) => {
    const length = film.film.meta.duration ?? Infinity;
    await film.film.seek(Math.max(0, Math.min(t, length - 1e-3)));
    return film.film.capture({ format: 'jpeg', quality: 82, width });
  });
}

/**
 * The film drawn at `at` seconds into a cover's folder, big enough to fill `stage` (its short side covers the cover's,
 * never smaller than the film is laid out), as a clip that fills the cover centered, cropped at its edges where the
 * shapes differ: moved or scaled in the editor as any picture.
 * @param {string} root @param {string} abs @param {number} at @param {{ w: number, h: number }} stage
 * @returns {Promise<Clip>}
 */
async function frameClip(root, abs, at, stage) {
  const { meta, scale } = await filmScale(root, stage);
  /* `scale` goes on to the film's page (host.mjs FilmPage.open), as an export's does; one kept at a larger scale takes
     the picture at this one's width */
  const png = await keptFilm(root, scale, async (film) => {
    const length = film.film.meta.duration ?? Infinity;
    await film.film.seek(Math.max(0, Math.min(at, length - 1e-3)));
    return film.film.capture({ format: 'png', ...(film.film.scale > scale + 1e-6 ? { width: Math.round(meta.width * scale) } : {}) });
  });
  const fill = Math.max(stage.w / meta.width, stage.h / meta.height);
  const w = Math.round(meta.width * fill), h = Math.round(meta.height * fill);
  const name = `frame-${Math.round(at * 1000)}.jpg`;
  const part = join(abs, `.${name}.part`);
  await ffmpeg(['-f', 'png_pipe', '-i', '-', '-vf', `scale=${w}:${h}:flags=lanczos`, '-frames:v', '1', '-q:v', '2', '-f', 'mjpeg', part], png);
  await rename(part, join(abs, name));
  return /** @type {Clip} */ ({ id: FRAME_ID, src: name, time: ONE, box: { x: Math.round((stage.w - w) / 2), y: Math.round((stage.h - h) / 2), w, h } });
}

/**
 * A cover's clips fitted to another stage: a clip that filled the old stage (a picture covering it, a page laid out on
 * it) fills the new one; any other keeps its size, scaled as the stage's short side is, its center where it was.
 * @param {FilmValue} film @param {{ w: number, h: number }} stage
 * @returns {FilmValue}
 */
export function restaged(film, stage) {
  const from = film.stage ?? { w: 1920, h: 1080 };
  const k = Math.min(stage.w, stage.h) / Math.min(from.w, from.h);
  const tracks = film.tracks.map((t) => ({
    ...t,
    clips: t.clips.map((c) => {
      if (!c.box) return c;
      const own = /** @type {{ x?: number, y?: number, w?: number, h?: number, r?: number }} */ (c.box);
      /* a thing of the library is placed by its width alone, its height its size's (`size`) */
      const size = /** @type {{ w?: number, h?: number } | undefined} */ (c.size);
      const ownH = own.h ?? (own.w != null && size?.w && size.h ? (own.w * size.h) / size.w : undefined);
      if (own.x == null || own.y == null || own.w == null || ownH == null) return c;
      const b = { ...own, x: own.x, y: own.y, w: own.w, h: ownH };
      const filled = b.x <= 0 && b.y <= 0 && b.x + b.w >= from.w && b.y + b.h >= from.h;
      if (filled) {
        /* as far into the picture as it was: covering the stage just so, or zoomed in on it */
        const fill = Math.max(stage.w / b.w, stage.h / b.h) * Math.min(b.w / from.w, b.h / from.h);
        const w = Math.round(b.w * fill), h = Math.round(b.h * fill);
        return { ...c, box: { ...b, x: Math.round((stage.w - w) / 2), y: Math.round((stage.h - h) / 2), w, h } };
      }
      const w = Math.round(b.w * k), h = Math.round(b.h * k);
      const cx = ((b.x + b.w / 2) / from.w) * stage.w, cy = ((b.y + b.h / 2) / from.h) * stage.h;
      const box = { ...b, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h };
      if (own.h == null) delete (/** @type {{ h?: number }} */ (box)).h;
      return { ...c, box };
    }),
  }));
  return { ...film, stage, tracks };
}

/**
 * A new cover, its folder returned: `stage` its size; its picture a moment of the film (`at`, seconds), a picture of the
 * project (`picture`, `assets/…`) or a color (`color`), or none; `look` a look of the library over it; `from` another
 * cover's folder, copied and fitted to this stage (its files with it). Written whole before anything opens it.
 * @param {string} root
 * `still`, with `at`: the moment as the editor's own player showed it (stillClip), not drawn here.
 * @param {{ name?: unknown, stage?: unknown, at?: unknown, still?: unknown, picture?: unknown, color?: unknown, look?: unknown, from?: unknown }} ask
 */
export async function makeCover(root, ask) {
  const stage = stageOf(ask.stage);
  const rel = freeFolder(root, String(ask.name ?? 'cover'));
  const abs = join(root, rel);
  await mkdir(abs, { recursive: true });
  /* A new film in this folder, not the person's edits to one that was here before (a cover taken away under the same
     name): what Studio remembers of those (person-edits.mjs, in memory) would be merged over this film as it is
     written, putting back the old cover's picture, whose file went with it (2026-12-09, a cover all black, its
     templates' cards broken). */
  forgetPersonEdits(abs);
  try {
    /** @type {FilmValue} */
    let film;
    if (ask.from != null) {
      const from = coverFolder(root, ask.from);
      const { value, problems } = readFilmFile(await readFile(join(from.abs, FILM_FILE), 'utf8'));
      if (!value) throw new CoverFilmError(problems.join('\n'), 422);
      /* its own files, and the folders of the library's things taken into it (saved/) */
      for (const f of await readdir(from.abs)) if (f !== FILM_FILE && !f.startsWith('.')) await cp(join(from.abs, f), join(abs, f), { recursive: true });
      film = restaged(/** @type {FilmValue} */ (value), stage);
      /* a moment of the film is drawn again at the new size, sharp where the copy is bigger; where it sits stays the copy's */
      for (const track of film.tracks) {
        for (const [i, clip] of track.clips.entries()) {
          const ms = /^frame-(\d+)(?:-q)?\.jpg$/.exec(clip.src)?.[1];
          if (ms == null) continue;
          const fresh = await frameClip(root, abs, Number(ms) / 1000, stage);
          /* a quick one was only what the cover showed: the whole frame, placed as a moment's picture is */
          track.clips[i] = QUICK_FRAME.test(clip.src) ? drawnOver(clip, fresh) : { ...clip, src: fresh.src };
        }
      }
    } else {
      /** @type {Clip[][]} first the top: the look, then the picture under it */
      const layers = [];
      if (ask.look != null && ask.look !== '') layers.push([await lookClip(abs, ask.look)]);
      const at = Number(ask.at);
      if (ask.picture != null) layers.push([pictureClip(root, ask.picture)]);
      else if (ask.color != null) layers.push([await colorClip(abs, ask.color)]);
      else if (ask.at != null && Number.isFinite(at) && at >= 0) layers.push([ask.still != null ? await stillClip(abs, at, stage, ask.still) : await frameClip(root, abs, at, stage)]);
      film = { stage, tracks: layers.length ? layers.map((clips) => ({ clips })) : [{ clips: [] }] };
    }
    const { doc, problems } = readFilm(film);
    if (!doc) throw new CoverFilmError(problems.join('\n'), 422);
    await writeFile(join(abs, FILM_FILE), filmHtml(film), { flag: 'wx' });
    return rel;
  } catch (e) {
    await rm(abs, { recursive: true, force: true });
    throw e;
  }
}

/**
 * A moment of the film drawn for a cover already made, beside its other files, as the clip its picture becomes: the
 * editor puts it in place of the picture it had (an edit, so it is undone as one).
 * @param {string} root @param {unknown} folder @param {unknown} at @param {unknown} [still] the editor's own picture of
 * that moment (stillClip), when it sent one @param {unknown} [place] where on the cover's stage it was taken from (stillClip)
 */
export async function coverFrame(root, folder, at, still, place) {
  const { abs } = coverFolder(root, folder);
  const { doc } = readFilmFile(await readFile(join(abs, FILM_FILE), 'utf8'));
  const t = Number(at);
  if (!doc) throw new CoverFilmError('the cover cannot be read', 422);
  if (!Number.isFinite(t) || t < 0) throw new CoverFilmError('a moment of the film, in seconds');
  const stage = doc.stage ?? { w: 1920, h: 1080 };
  return still != null ? stillClip(abs, t, stage, still, place) : frameClip(root, abs, t, stage);
}

/** A moment's picture as the editor took it from its own player (`frame-<ms>-q.jpg`): drawn again sharp by sharpenCovers. */
export const QUICK_FRAME = /^frame-(\d+)-q\.jpg$/;

/** How a quick picture is stretched over its cover (stillClip): the size it was taken at, whatever the cover's. */
const QUICK_FIT = 'object-fit: fill';

/**
 * A moment's picture in place of a quick one (frameClip's `fresh`): the whole frame, in its own shape and where frameClip
 * puts it, without the stretch the quick one had; the rest of the clip (its look, its id) kept.
 * @param {Clip} clip @param {Clip} fresh @returns {Clip}
 */
function drawnOver(clip, fresh) {
  const style = String(clip.style ?? '').replace(/\s*object-fit:\s*fill\s*;?/g, '').trim();
  const { style: _had, ...rest } = clip;
  return /** @type {Clip} */ ({ ...rest, src: fresh.src, box: fresh.box, ...(style ? { style } : {}) });
}

/**
 * A moment of the film as the editor's own player showed it, cut to the cover's shape (a data URL of a JPEG or a PNG,
 * as the app took it from the screen), into a cover's folder as the clip its picture becomes: there at once, with no
 * film opened here. Its name says so (QUICK_FRAME): once the design is set, sharpenCovers draws that moment again at the
 * cover's own size.
 *
 * Kept at the size it was taken (the screen's pixels), stretched over the cover (QUICK_FIT), never scaled here: the
 * design draws it pixel for pixel as the player showed it. Scaled to the cover's size and saved again, it was drawn
 * back at the screen's size, and a design's fine words went soft the moment it was let go (River, 2026-12-11: "after
 * dragging and letting go, the cover changes from before; it feels blurrier"). `place`: where on the cover's stage the
 * part of the screen taken is (stillPlace), so it is drawn where it was taken from, not moved by the part of a pixel the
 * screen's whole pixels put it off the cover's box (River, 2026-12-11: "the picture quality no longer changes, but on
 * letting go the picture's position moves").
 * @param {string} abs @param {number} at @param {{ w: number, h: number }} stage @param {unknown} still
 * @param {unknown} [place] @returns {Promise<Clip>}
 */
async function stillClip(abs, at, stage, still, place) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)(?:#.*)?$/.exec(String(still));
  if (!m) throw new CoverFilmError('a picture of the film, as a data URL');
  const data = Buffer.from(m[2], 'base64');
  if (data.length > 24 * 1024 * 1024) throw new CoverFilmError('the picture is too large', 413);
  const name = `frame-${Math.round(at * 1000)}-q.jpg`;
  const part = join(abs, `.${name}.part`);
  const { box, pad } = stillPlace(place, stage, imageSize(data));
  const { left, right, top, bottom } = pad;
  /* in full color first, so an edge of any width is where it was asked (a 4:2:0 picture pads by twos) */
  const vf = ['format=yuvj444p', ...(left || right || top || bottom
    ? [`pad=iw+${left + right}:ih+${top + bottom}:${left}:${top}`, `fillborders=left=${left}:right=${right}:top=${top}:bottom=${bottom}:mode=smear`] : [])];
  await ffmpeg(['-f', m[1] === 'png' ? 'png_pipe' : m[1] === 'webp' ? 'webp_pipe' : 'jpeg_pipe', '-i', '-',
    '-vf', vf.join(','), '-frames:v', '1', '-q:v', '1', '-f', 'mjpeg', part], data);
  await rename(part, join(abs, name));
  return /** @type {Clip} */ ({ id: FRAME_ID, src: name, time: ONE, box, style: QUICK_FIT });
}

/**
 * Where a picture taken from the screen (`size`, its pixels) goes on a cover's stage, and how many of its pixels its edges
 * are carried out by on each side (`pad`) so it covers the whole stage: `place` says where on the stage the part of the
 * screen taken is (in the stage's px; the design draws the stage a little past the box it shows, and the screen's whole
 * pixels can fall a part of one off it), and the picture, carried out, is drawn there pixel for pixel. A place that is
 * not one (not numbers, or more than a twentieth of the stage off it) is the stage: the picture stretched over it.
 * @param {unknown} place @param {{ w: number, h: number }} stage @param {{ w: number, h: number } | null} size
 * @returns {{ box: { x: number, y: number, w: number, h: number }, pad: { left: number, right: number, top: number, bottom: number } }}
 */
export function stillPlace(place, stage, size) {
  const p = /** @type {{ x?: unknown, y?: unknown, w?: unknown, h?: unknown }} */ (place && typeof place === 'object' ? place : {});
  const x = Number(p.x), y = Number(p.y), w = Number(p.w), h = Number(p.h);
  const near = (/** @type {number} */ v, /** @type {number} */ to, /** @type {number} */ of) => Math.abs(v - to) <= of / 20;
  const none = { left: 0, right: 0, top: 0, bottom: 0 };
  if (!size || !(size.w > 0 && size.h > 0) || ![x, y, w, h].every(Number.isFinite) || !(w > 0 && h > 0)
    || !near(x, 0, stage.w) || !near(y, 0, stage.h) || !near(x + w, stage.w, stage.w) || !near(y + h, stage.h, stage.h)) {
    return { box: { x: 0, y: 0, w: stage.w, h: stage.h }, pad: none };
  }
  /* the picture's pixels in one of the stage's px; as many more as cover the stage past it (a hair's error is none) */
  const ux = size.w / w, uy = size.h / h;
  const out = (/** @type {number} */ v, /** @type {number} */ u) => Math.max(0, Math.ceil(v * u - 1e-6));
  const pad = { left: out(x, ux), right: out(stage.w - x - w, ux), top: out(y, uy), bottom: out(stage.h - y - h, uy) };
  const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;
  return {
    box: { x: r3(x - pad.left / ux), y: r3(y - pad.top / uy), w: r3(w + (pad.left + pad.right) / ux), h: r3(h + (pad.top + pad.bottom) / uy) },
    pad,
  };
}

/**
 * A cover's film with its quick pictures (QUICK_FRAME) drawn again from the film at the cover's own size, filling it as
 * a moment's picture does (frameClip; the new pictures put in its folder); null when it has none.
 * @param {string} root @param {string} abs @returns {Promise<FilmValue | null>}
 */
async function sharpened(root, abs) {
  const { value } = readFilmFile(await readFile(join(abs, FILM_FILE), 'utf8').catch(() => ''));
  if (!value) return null;
  const film = /** @type {FilmValue} */ (value);
  let any = false;
  for (const track of film.tracks) {
    for (const [i, clip] of track.clips.entries()) {
      const ms = QUICK_FRAME.exec(clip.src)?.[1];
      if (ms == null) continue;
      // eslint-disable-next-line no-await-in-loop
      const fresh = await frameClip(root, abs, Number(ms) / 1000, film.stage ?? { w: 1920, h: 1080 });
      track.clips[i] = drawnOver(clip, fresh);
      any = true;
    }
  }
  return any ? film : null;
}

/**
 * The covers' quick pictures (QUICK_FRAME) drawn again from the film at their cover's own size, filling it as a
 * moment's picture does (frameClip), each cover's film.html written with them: what a design set leaves sharp. Covers
 * with none are left as they are. Returns the folders changed.
 * @param {string} root @param {unknown} folders
 */
export async function sharpenCovers(root, folders) {
  /** @type {string[]} */
  const changed = [];
  for (const folder of Array.isArray(folders) ? folders : []) {
    const { rel, abs } = coverFolder(root, folder);
    const file = join(abs, FILM_FILE);
    // eslint-disable-next-line no-await-in-loop
    const film = await sharpened(root, abs);
    if (!film) continue;
    /* written whole, then put in its place: the cover never reads half-written */
    const part = join(abs, `.${FILM_FILE}.part`);
    // eslint-disable-next-line no-await-in-loop
    await writeFile(part, filmHtml(film));
    // eslint-disable-next-line no-await-in-loop
    await rename(part, file);
    changed.push(rel);
  }
  return changed;
}

/**
 * Another picture for a cover already made, as the clip its picture becomes: a picture of the project, or a color.
 * @param {string} root @param {unknown} folder @param {{ picture?: unknown, color?: unknown }} ask
 */
export async function coverPicture(root, folder, ask) {
  const { abs } = coverFolder(root, folder);
  return ask.picture != null ? pictureClip(root, ask.picture) : colorClip(abs, ask.color);
}

/** A look of the library copied into a cover's folder, as the clip that shows it. @param {string} root @param {unknown} folder @param {unknown} look */
export async function coverLook(root, folder, look) {
  return lookClip(coverFolder(root, folder).abs, look);
}

/**
 * A cover drawn as a PNG at its own size, as its export is: a quick picture of a moment (QUICK_FRAME, a cover still
 * being designed) drawn sharp as Set as cover would (its film's text given to the page as it would be), the cover
 * itself left as it is. `asDesigned`: its film.html drawn as it is, every picture in it the one the person saw, nothing
 * drawn again from the film.
 * @param {string} root @param {unknown} folder @param {{ asDesigned?: boolean }} [how] @returns {Promise<Buffer>}
 */
export async function drawCover(root, folder, { asDesigned = false } = {}) {
  const { abs } = coverFolder(root, folder);
  const sharp = asDesigned ? null : await sharpened(root, abs);
  const probe = sharp ? await open(abs, { playable: true, timeline: filmHtml(sharp) }) : await open(join(abs, FILM_FILE), { root, playable: true });
  try {
    await probe.film.seek(0);
    return Buffer.from(await probe.film.capture({ format: 'png' }));
  } finally {
    await probe.close();
  }
}

/**
 * Covers drawn as pictures at their own size into `dir`, each named after the project and the cover
 * (`<project> cover <name>.jpg`), never over a file there (each drawn as drawCover draws it). Returns the files
 * written.
 * @param {string} root @param {unknown[]} folders @param {string} dir @param {'jpg' | 'png'} format
 */
export async function drawCovers(root, folders, dir, format) {
  await mkdir(dir, { recursive: true });
  /** @type {string[]} */
  const out = [];
  for (const folder of folders) {
    const { rel } = coverFolder(root, folder);
    const png = await drawCover(root, folder);
    const stem = `${basename(root)} cover ${basename(rel)}`;
    let file = join(dir, `${stem}.${format}`);
    for (let n = 2; existsSync(file); n++) file = join(dir, `${stem} ${n}.${format}`);
    await ffmpeg(['-f', 'png_pipe', '-i', '-', '-frames:v', '1', ...(format === 'jpg' ? ['-q:v', '2', '-f', 'mjpeg'] : ['-f', 'image2', '-c:v', 'png']), file], png);
    out.push(file);
  }
  return out;
}

/**
 * The cover the film is shown by (mainCover), drawn at its own size as the person designed it (drawCover asDesigned), a
 * JPEG in the project's cache (`.openfilm/cache/main-cover.jpg`, drawn anew each time); null when none is chosen. What a
 * film shared to the Community is shown by, as its card and its publish page show it: the share sent a frame of the
 * film in its place (River, 2026-12-10: "I published with a cover, but the film I see in the Community has no cover, a
 * frame of the video instead"). Nothing in it is taken from the film again: a moment taken from the editor's player
 * stays the picture the person saw. Drawn again from the film at the cover's size, it came with the film's subtitles
 * over it, which the design never showed (River, 2026-12-11: "why take the cover from the film? What it is when I
 * publish is what it is: the one I made in Cut's cover design, or one the person uploads. Publishing is about the
 * video; the cover is the person's to give").
 * @param {string} root @returns {Promise<string | null>}
 */
export async function mainCoverPicture(root) {
  const main = await mainCover(root, await listCovers(root));
  if (!main) return null;
  const png = await drawCover(root, main, { asDesigned: true });
  const dir = join(root, '.openfilm', 'cache');
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'main-cover.jpg');
  await ffmpeg(['-f', 'png_pipe', '-i', '-', '-frames:v', '1', '-q:v', '2', '-f', 'mjpeg', `${file}.part`], png);
  await rename(`${file}.part`, file);
  return file;
}

/**
 * A cover put on a video as its first frame (an export's "cover at the start"): the frame drawn there in place of the
 * film's first, fitted whole into the video's frame (bars where the shapes differ), the picture encoded once more and the
 * sound left as it is, so nothing moves in time. For H.264 and HEVC; the file is replaced only once the new one is whole.
 * @param {string} root @param {unknown} folder @param {string} video @param {{ w: number, h: number }} size
 * @param {'h264' | 'hevc'} codec @param {{tenBitCover?: string[][], signal?: AbortSignal}} [options]
 */
export async function coverAsFirstFrame(root, folder, video, size, codec, { tenBitCover = [], signal } = {}) {
  signal?.throwIfAborted();
  const { abs } = coverFolder(root, folder);
  const browser = await launch();
  /** @type {Promise<void> | undefined} */
  let closing;
  const closeBrowser = () => closing ??= browser.close();
  const stop = () => { void closeBrowser().catch(() => {}); };
  signal?.addEventListener('abort', stop, { once: true });
  let probe;
  let png;
  try {
    signal?.throwIfAborted();
    probe = await open(join(abs, FILM_FILE), { root, playable: true, browser, signal });
    await probe.film.seek(0);
    png = await probe.film.capture({ format: 'png' });
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
    try { await closeBrowser(); }
    finally { await probe?.close(); }
  }
  const part = `${video}.cover.part${video.slice(video.lastIndexOf('.'))}`;
  const wide = codec === 'hevc' && tenBitCover.length > 0;
  const matrix = wide ? ':out_color_matrix=bt709:out_range=tv' : '';
  const planes = wide ? 'yuv420p10le' : 'yuv420p';
  const fit = `scale=${size.w}:${size.h}:force_original_aspect_ratio=decrease:flags=lanczos${matrix},pad=${size.w}:${size.h}:(ow-iw)/2:(oh-ih)/2:black,format=${planes}`;
  const legacy = codec === 'hevc'
    ? ['-c:v', 'libx265', '-crf', '16', '-preset', 'medium', '-tag:v', 'hvc1']
    : ['-c:v', 'libx264', '-crf', '14', '-preset', 'medium'];
  const encoders = wide ? tenBitCover : [legacy];
  try {
    for (const [index, encode] of encoders.entries()) {
      signal?.throwIfAborted();
      // overlay defaults to an 8-bit output even when both its inputs are 10-bit.
      const output = wide && encode.includes('hevc_videotoolbox') ? 'p010le' : planes;
      const blend = `[1:v]${fit}[c];[0:v][c]overlay=0:0:enable='eq(n,0)':eof_action=repeat${wide ? ':format=yuv420p10' : ''},format=${output}[v]`;
      try {
        await ffmpeg([
          '-i', video, '-f', 'png_pipe', '-i', '-', '-filter_complex', blend,
          '-map', '[v]', '-map', '0:a?', ...encode, '-pix_fmt', output,
          ...(wide ? ['-fps_mode', 'passthrough', '-color_range', 'tv', '-tag:v', 'hvc1', '-bsf:v',
            'hevc_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0'] : []),
          '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'copy', '-movflags', '+faststart', part,
        ], png, signal);
        break;
      } catch (error) {
        signal?.throwIfAborted();
        const message = error instanceof Error ? error.message : String(error);
        // A destination, PNG decoder or filter failure is not a reason to try a different encoder.
        if (index + 1 === encoders.length || !/cannot create compression session|error while opening encoder|unable to open encoder|VTCompressionSession.*failed/i.test(message)) throw error;
      }
    }
    signal?.throwIfAborted();
    await rename(part, video);
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
}

