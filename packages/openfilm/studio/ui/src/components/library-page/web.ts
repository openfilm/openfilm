/**
 * What is behind a link (LinkBox), and keeping it: a page's pictures, a file, or a video, of which its cover is kept
 * with where it is (studio/server/web-finds.mjs). And a picture let go of straight out of a browser.
 *
 * A page is read twice: its HTML, at once, and as it draws itself, which the app does out of sight where it can (host.ts
 * `web`), as many a page has nothing in its HTML but scripts. Whichever answers with something first is shown.
 */
import { lookup } from '@/i18n';
import { firstTime } from '@/lib/first-time';
import { studioHost } from '@/lib/host';
import { gotPath } from '@/lib/library-wall';
import { say, sayError } from '@/lib/library-undo';
import { refreshSaved, savedActions } from '@/lib/saved';
import type { WebPicture } from '@/lib/web-links';
import { findsOf, picturesOf, sameAs, type Finds, type FoundPicture, type FoundVideo } from '../../../../../src/page-finds.mjs';
import { cell } from './cell';
import { arrived, showInFolder } from './reveal';
import { fillIn } from './words';

export type { Finds, FoundPicture, FoundVideo };
export interface FoundFile { url: string; name: string; size?: number; media: 'picture' | 'video' | 'sound' | 'other' }
/** `failed`: why there is nothing: it is gone, its site does not let it be seen, it is on this computer or its network, it could not be reached, or there is nothing to keep in it. */
export type Found = { finds: Finds } | { file: FoundFile } | { failed: 'gone' | 'closed' | 'private' | 'unreached' | 'unread' };

/** The link asked about; `into`: the folder what is behind it goes to, when one was meant. */
export const linkCell = cell<{ address: string; into?: string } | null>(null);
export const openLink = (address = '', into?: string): void => linkCell.set({ address, ...(into ? { into } : {}) });

/* ── looking ── */

/** The page is opened to draw itself unless it was known by then without that (ms). */
const SOON = 1200;
/** What its HTML says is shown when the page is still drawing itself after this. */
const PATIENCE = 2600;
const wait = (ms: number): Promise<null> => new Promise((done) => { setTimeout(() => done(null), ms); });
/** Nothing more would be found by drawing it: a file, a video that is known, an address that is not on the web. */
const known = (found: Found): boolean => 'file' in found || ('failed' in found ? found.failed === 'private' : Boolean(found.finds.video?.cover));
export const holds = (found: Found): boolean => 'file' in found || ('finds' in found && Boolean(found.finds.video || found.finds.pictures.length));

/** What a page says in its HTML and what it drew, as one: of a video all that either knows; the pictures it drew, after those that are `shown` already. */
function together(written: Found, finds: Finds, shown: boolean): Found {
  const drawn = { finds };
  if (!('finds' in written)) return drawn;
  if (!holds(drawn)) return written;
  const video = finds.video || written.finds.video ? { ...written.finds.video, ...finds.video } as FoundVideo : undefined;
  if (video || !shown) return { finds: { ...finds, ...(video ? { video } : {}) } };
  const had = new Set(written.finds.pictures.map(({ url }) => sameAs(url)));
  return { finds: { ...finds, pictures: [...written.finds.pictures, ...finds.pictures.filter(({ url }) => !had.has(sameAs(url)))] } };
}

/** What is behind an address. `meanwhile` hears what is known so far, when there is more to come. */
export async function lookBehind(address: string, signal: AbortSignal, meanwhile: (found: Found) => void): Promise<Found> {
  const written = fetch('/api/saved/web/look', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address }), signal })
    .then((response) => { if (!response.ok) throw new Error('look'); return response.json() as Promise<Found>; }).catch((): Found => ({ failed: 'unread' }));
  const draw = studioHost?.web?.look;
  const first = draw ? await Promise.race([written, wait(SOON)]) : await written;
  if (!draw || signal.aborted || (first && known(first))) return first ?? written;
  const got: { plain?: Found; page?: Finds } = {};
  const reads = written.then((found) => { got.plain = found; });
  const draws = draw(address, signal).then((page) => { if (page) got.page = findsOf(page); }, () => {});
  /* until it is drawn, or its HTML is read and the rest takes its time */
  await Promise.race([draws.then(() => (got.page ? undefined : reads)), Promise.all([reads, wait(PATIENCE)])]);
  let shown = false;
  if (!got.page && got.plain && !known(got.plain) && !signal.aborted) {
    if (holds(got.plain)) { shown = true; meanwhile(got.plain); }
    await draws;
  }
  /* it drew nothing to keep: what its HTML says may still come */
  if (!got.page || !holds({ finds: got.page })) await reads;
  const plain = got.plain ?? { failed: 'unread' as const };
  return got.page ? together(plain, got.page, shown) : plain;
}

/* ── keeping ── */

/** Where it is from, as far as that is known. */
export type Whence = Partial<Pick<Finds, 'url' | 'title' | 'site' | 'by'>>;
/** A folder of the library, by its path and as it is called. */
export interface Into { path: string; name: string }

/** Those kept a moment ago, before the wall has read its files again (ms). */
const MOMENT = 15_000;
const fresh = new Map<string, { path: string; at: number }>();
/** Where one is in the library already, by where it is on the web; '' for one that is not. */
export function hadPath(address: string): string {
  const now = fresh.get(address);
  return gotPath(address) || (now && Date.now() - now.at < MOMENT ? now.path : '');
}

interface Asked { kind: 'picture' | 'video' | 'file'; url: string; or?: string; name: string; page?: string; site?: string; by?: string; length?: number; into: string }
/** One of them, and what the browser handed over of it when its site gives it to nobody. */
interface One extends Asked { held?: File | undefined }
/** What it is known by in the library (library-wall gotBy). */
const knownBy = ({ kind, page, url }: One): string => (kind === 'video' && page) || url;

async function take({ held, ...asked }: One, signal: AbortSignal): Promise<string> {
  const { kind, url, or, page = '', length, into, name } = asked;
  const answer = async (response: Response) => { if (!response.ok) throw new Error('take'); return ((await response.json()) as { path: string }).path; };
  try {
    return await answer(await fetch('/api/saved/web/take', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(asked), signal }));
  } catch (error) {
    if (signal.aborted || kind === 'file') throw error;
    /* a site that lets nobody but its own visitors have it: the app gets it as who is signed in there */
    const bytes = await studioHost?.web?.picture(or ?? url, page).catch(() => null) ?? held;
    if (!bytes) throw error;
    const { length: _, ...words } = asked;
    return answer(await fetch(`/api/saved/web/take?${new URLSearchParams({ ...words, name, into, ...(length ? { length: String(length) } : {}) })}`, { method: 'PUT', body: bytes, signal }));
  }
}

/** How many are got at a time. */
const AT_ONCE = 4;
/** What lasts longer than this is said while it lasts (ms). */
const LASTS = 500;

/**
 * Got, a few at a time, and said: how far it is while it lasts, then where they are, with a way back and the way there.
 * Answers where they are. `quiet`: nothing is said of what came, as something is made of it next.
 */
async function keep(all: readonly One[], into: Into, quiet = false): Promise<readonly string[]> {
  const t = lookup;
  const landed = new Map<number, string>();
  const stop = new AbortController();
  let failed = 0, next = 0, hush = () => {}, lasts = false;
  const tell = () => {
    hush = say(fillIn(t(all.length > 1 ? 'libraryPage.web_keeping' : 'libraryPage.web_keepingOne'), { n: landed.size + failed, of: all.length, name: all[0]!.name }), { busy: true, also: { label: t('libraryPage.web_stop'), run: () => stop.abort() } });
  };
  const slow = setTimeout(() => { lasts = true; tell(); }, LASTS);
  const get = async () => {
    while (next < all.length && !stop.signal.aborted) {
      const at = next++;
      const one = all[at]!;
      try { const path = await take(one, stop.signal); landed.set(at, path); fresh.set(knownBy(one), { path, at: Date.now() }); } catch { if (!stop.signal.aborted) failed += 1; }
      if (lasts && !stop.signal.aborted) tell();
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, all.length) }, get));
  clearTimeout(slow);
  hush();
  const paths = [...landed].sort(([a], [b]) => a - b).map(([, path]) => path);
  if (paths.length) { refreshSaved(); firstTime.did('put'); if (!quiet) arrived(paths); }
  if (!paths.length) { if (!stop.signal.aborted) sayError(t(failed > 1 ? 'libraryPage.web_failedMany' : 'libraryPage.web_failed')); return []; }
  if (!quiet) say(fillIn(t(failed ? 'libraryPage.web_keptSome' : paths.length > 1 ? 'libraryPage.web_keptMany' : 'libraryPage.web_kept'), { n: paths.length, failed, name: into.name }), {
    undo: async () => {
      for (const at of landed.keys()) fresh.delete(knownBy(all[at]!));
      for (const path of paths) if (await savedActions.unmake(path) !== 'ok') throw new Error('remove');
    },
    also: { label: t('libraryPage.look'), run: () => showInFolder(paths[0]!) },
  });
  return paths;
}

const about = ({ url, site, by }: Whence) => ({ ...(url ? { page: url } : {}), ...(site ? { site } : {}), ...(by ? { by } : {}) });
const hostOf = (address: string): string => new URL(address).hostname.replace(/^www\./, '');
/** What a picture is kept as: its own words, else its page's, numbered when there are more; else when it came. */
function nameOf(picture: FoundPicture, title = '', n = 0): string {
  if (picture.name) return picture.name;
  if (title) return n ? `${title} ${n}` : title;
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, '0');
  return `${lookup('libraryPage.web_picture')} ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;
}
const pictureOf = (picture: FoundPicture, whence: Whence, into: Into, n?: number): One => ({ kind: 'picture', url: picture.url, ...(picture.or ? { or: picture.or } : {}), name: nameOf(picture, whence.title, n), ...about(whence), into: into.path });

export const keepPictures = (pictures: readonly FoundPicture[], whence: Whence, into: Into): Promise<readonly string[]> =>
  keep(pictures.map((picture, i) => pictureOf(picture, whence, into, pictures.length > 1 ? i + 1 : 0)), into);
/** A video by its cover; one without a cover has none to be kept by. */
export const keepVideo = (video: FoundVideo, whence: Whence, into: Into): Promise<readonly string[]> =>
  keep([{ kind: 'video', url: video.cover!, ...(video.orCover ? { or: video.orCover } : {}), name: video.title, ...about({ ...whence, ...(video.by ? { by: video.by } : {}) }), length: video.length ?? 0, into: into.path }], into);
export const keepFile = ({ url, name, media }: FoundFile, into: Into): Promise<readonly string[]> =>
  keep([{ kind: media === 'picture' ? 'picture' : 'file', url, name: name.replace(/\.\w{1,5}$/, ''), page: url, site: hostOf(url), into: into.path }], into);

/** A picture dragged or copied out of a page: as large as its site has it, else as it was handed over (`held`). */
export async function keepDragged(picture: WebPicture, held: File | undefined, into: Into, quiet = false): Promise<readonly string[]> {
  /* where a press on it would have led is the page it is from, unless that is the picture again */
  const page = picture.link && !/\.(?:jpe?g|png|webp|avif|gif)(?:[?#]|$)/i.test(picture.link) ? picture.link : picture.at;
  /* as it is, even when it is small or called an icon: this one was meant */
  const found = picturesOf({ url: page, pictures: [picture] })[0] ?? { url: picture.at, thumb: picture.at };
  const had = hadPath(found.url);
  if (had) { if (!quiet) say(lookup('libraryPage.web_had'), { also: { label: lookup('libraryPage.look'), run: () => showInFolder(had) } }); return [had]; }
  return keep([{ ...pictureOf(found, { url: page, site: hostOf(page) }, into), held }], into, quiet);
}
