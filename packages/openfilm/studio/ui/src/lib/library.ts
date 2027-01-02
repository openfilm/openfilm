/**
 * OpenFilm's library as the assets drawer shows it (studio/server/library.mjs): its index, read once, and what each
 * thing of it is on the timeline. Pages and sounds go in as things of Saved go (a drag or "+": lib/saved, the server's
 * `saved/take` with an `openfilm/` path); a look is written into the picked clips' style; a fade is one of the
 * timeline's transitions (lib/transitions), put on a cut.
 */
import React from 'react';
import type { Language } from '../i18n';
import { keptList } from './kept-list.ts';
import type { ResourceDragItem } from './resource-drag';
import { onParts, partNow } from '../studio/parts.ts';

/** A look's grade, as the library writes it (library/catalogs/filters.json): tables are tone curves, outputs 0–1 over even inputs. */
export interface Grade {
  /** Channel mix, rows red, green, blue: [r, g, b, offset] each (12 numbers). */
  mix?: number[];
  /** Saturation, 1 as it is. */
  sat?: number;
  /** A curve for every channel, then one per channel after it. */
  all?: number[];
  r?: number[];
  g?: number[];
  b?: number[];
}

/** What a path names OpenFilm's library by, as `saved/` names Saved. */
export const BUILT_IN = 'openfilm';
/** How a Community sticker moves while it is shown: the same keyframes on its page and its tile (globals.css). */
export type StickerIdle = 'bounce' | 'wiggle' | 'pulse' | 'float' | 'spin' | 'pop';

export type LibraryCategory = 'transition' | 'effect' | 'filter' | 'text' | 'sticker' | 'sound' | 'music' | 'template';
export type LibraryNames = Partial<Record<Language, string>> & { en: string };

export interface LibraryItem {
  /** Its place in the library (`effects/snow`, `sounds/whoosh.m4a`). */
  id: string;
  /** its words in every language, as the Community translated them (lib/community-words) */
  words?: import('./community-words').Words;
  /** its category; `media`: a file of the Community's media, kept in one of the person's folders, never in a tab of its own */
  cat: LibraryCategory | 'media';
  group: string;
  name: LibraryNames;
  kind: 'page' | 'sound' | 'look' | 'fade' | 'textstyle' | 'textmotion' | 'group' | 'motion' | 'file';
  /** a media file (`file`): what it is */
  media?: 'video' | 'image' | 'audio';
  durationMs?: number;
  /** A page: its clip's page (in its bundle's files/, with the stretch it plays), and a size of its own. */
  src?: string;
  w?: number;
  h?: number;
  /** Of the picture's height its box takes when put in (libraryBox), and whether it goes low (a line below). */
  fit?: number;
  low?: boolean;
  /** A transition page: its middle goes on the cut. */
  place?: 'cut';
  /** A look: its color grade, and the CSS `filter` it writes at full strength (made from the grade as the index is read, by
      the plugin that grades: studio/parts `library.lookFilter`). */
  grade?: Grade;
  filter?: string;
  /** A look: the picture it is shown on in the drawer, by its place in the library (its group's). */
  sample?: string;
  /** Its picture in the drawer when not its bundle's poster.jpg (an emoji's own picture), by its place in the library. */
  poster?: string;
  /** Nothing moves in it to preview under the pointer. */
  still?: boolean;
  /** Words it is found by, besides its name. */
  tags?: string[];
  /** What its maker says of it, as they wrote it. */
  about?: string;
  /** Who sent it to the library (their GitHub name): a community thing; none: OpenFilm's own. */
  by?: string;
  /** A piece of music's cover, by its place in the library (none: one drawn, coverLook). */
  cover?: string;
  /** A text style (word art) or a text motion: values of the text component's variables (library/text/text). */
  vars?: Record<string, string>;
  /** A template (a group of clips): how many of its clips are places for the person's own pictures, and its music (a piece of the library's, by its id). */
  slots?: number;
  music?: string;
  /** A motion preset (plugins/film/lib/clip-motion.mjs withPreset): how a clip comes in, goes out, moves while shown; on a cut, the
   *  clip before it goes out and the one after comes in. */
  /** A Community sticker's idle movement, shown on its tile as on its page (StickerIdle). */
  idle?: StickerIdle;
  motion?: Partial<Record<'in' | 'out' | 'loop', { name: string; body: string; secs: number; ease: string }>>;
  /** a text animation's or a clip animation's moment (入场, 循环, 出场): what the inspector lists it under (its group is
      its pack's, `openfilm/text-motions`) */
  slot?: 'in' | 'loop' | 'out';
  /** A transition of two shots moving at once (a push, a wipe): the incoming clip overlaps the outgoing one by its
      length, coming in by `motion.in` while that one goes out by `motion.out` (lib/clip-presets withCutMove). */
  lap?: boolean;
  /** A fade: which of the timeline's transitions. */
  fade?: 'dissolve' | 'dip-black' | 'dip-white';
  /** A thing of the Community: its name there (`sticker/emoji-heart`, the same across its versions), its licence
   *  (SPDX), where it came from, and what a film using it credits when its licence asks. */
  cid?: string;
  license?: string;
  source?: { kind: 'own' } | { kind: 'cc0'; url: string } | { kind: 'ai'; tool: string } | { kind: 'third-party'; name: string; url: string };
  credit?: string;
}

export interface LibraryIndex {
  version: number;
  /** each category's groups; a community pack is a group too (`by`, its maker) */
  groups: Partial<Record<LibraryCategory, { id: string; name: LibraryNames; by?: string }[]>>;
  items: LibraryItem[];
  /** OpenFilm's packs (its groups, always in the library) and the community's (in it once added) */
  packs?: LibraryPack[];
  /** A link to a collection split into several packs opens its successors together. */
  packReplacements?: Record<string, string[]>;
  /** nothing of it has come to this computer yet: a first start, and a network that does not answer */
  away?: true;
  /** A manual refresh could only return the saved catalog. */
  refreshFailed?: true;
}

/**
 * A pack: things put together (a music pack of forty pieces). OpenFilm's are its groups (`openfilm/<category>/<group>`);
 * the community's are by their makers (`<maker>/<name>`, or one thing listed alone: `lone`), their things in their
 * own order (`items`), each a group of every category it has things in (`group`, the same in each).
 */
/**
 * A pack of the Community's media kept as a folder of the person's own (studio/server/saved.mjs savePack): its files
 * fetched and copied into a new folder named after it, the pack then added. Resolves to the folder's place.
 */
export async function savePack(id: string, lang: string): Promise<string> {
  const response = await fetch('/api/library/packs/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pack: id, lang }) });
  const body = await response.json().catch(() => ({})) as { path?: string; error?: string };
  if (!response.ok || !body.path) throw new Error(body.error ?? 'failed');
  void added.read();
  return body.path;
}

export interface LibraryPack {
  id: string;
  name: LibraryNames;
  about?: string;
  /** its words in every language, as the Community translated them (lib/community-words) */
  words?: import('./community-words').Words;
  by?: string;
  license?: string;
  version?: number;
  /** its picture, by its place in the library */
  cover?: string;
  items?: string[];
  cats: LibraryCategory[];
  group: string;
  count: number;
  official?: true;
  lone?: true;
  /** its parts (二级), as its maker named them: each its names and the things in it, by their ids */
  sections?: Array<{ id: string; name: LibraryNames; items: string[] }>;
  /** when the Community first listed it (an ISO date): a kind's newest first */
  at?: string;
  /** installed, and its maker took it out of the Community: listed from what this computer kept; it still works, no
      longer updates, and is found in the Community no more */
  retired?: true;
}

export const isMediaPack = (pack: LibraryPack): boolean => !pack.lone && (pack.cats as readonly string[]).includes('media');

/** The things of a pack, in its order (OpenFilm's: as its group lists them). */
export function packItems(index: LibraryIndex | null, pack: LibraryPack): LibraryItem[] {
  const all = index?.items ?? [];
  if (pack.official) return all.filter((it) => !it.by && it.cat === pack.cats[0] && it.group === pack.group);
  const byId = new Map(all.map((it) => [it.id, it]));
  return (pack.items ?? []).map((id) => byId.get(id)).filter((it): it is LibraryItem => Boolean(it));
}

/** The pack a thing is in. */
export const packOf = (index: LibraryIndex | null, item: LibraryItem): LibraryPack | undefined =>
  index?.packs?.find((p) => (p.official ? !item.by && p.cats[0] === item.cat && p.group === item.group : p.group === item.group));

/** Whether a thing is in the person's library: OpenFilm's always; the community's once it or its pack is added. */
export const inLibrary = (item: Pick<LibraryItem, 'id' | 'group' | 'by'>, added: readonly string[]): boolean =>
  !item.by || added.includes(item.group) || added.includes(item.id);

let index: LibraryIndex | null = null;
let reading: Promise<LibraryIndex | null> | null = null;
let readAt = 0;
const listeners = new Set<() => void>();

/* a look's CSS filter (its `grade` drawn), as the plugin that grades a film's pictures says it (studio/parts
   `library.lookFilter`): for the index as it is read, and again once that plugin gives it */
function withLookFilters(items: LibraryItem[]): void {
  const filterOf = partNow('library.lookFilter');
  if (filterOf) for (const item of items) if (item.grade && !item.filter) item.filter = filterOf(item);
}
onParts(() => {
  if (!index || !partNow('library.lookFilter')) return;
  withLookFilters(index.items);
  index = { ...index };
  for (const fn of listeners) fn();
});

export function readIndex(force = false, refreshCatalog = false): Promise<LibraryIndex | null> {
  if (refreshCatalog && reading) return reading.then(() => readIndex(true, true));
  if (!force && index && Date.now() - readAt < (index.away ? 4000 : 60_000)) return Promise.resolve(index);
  reading ??= fetch(refreshCatalog ? '/api/library?refresh=1' : '/api/library', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((body: LibraryIndex | null) => {
      if (body && Array.isArray(body.items)) {
        withLookFilters(body.items);
        for (const item of body.items) item.name = NAMES[item.cid ?? ''] ?? item.name;
        index = body;
        readAt = Date.now();
        for (const fn of listeners) fn();
      } else if (refreshCatalog) return null;
      return index;
    }).catch(() => refreshCatalog ? null : index).finally(() => { reading = null; });
  return reading;
}

/** Asked for again, for whoever waits for it to come at all (`away`). */
export const readLibraryAgain = (): void => { void readIndex(); };

/** The library's index, once read (null before). */
export function useLibraryIndex(refresh = false): LibraryIndex | null {
  const seen = React.useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => index,
    () => index,
  );
  React.useEffect(() => {
    void readIndex();
    if (!refresh) return;
    const timer = window.setInterval(() => { if (!document.hidden) void readIndex(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  return seen;
}

/* the library's things by the folder a project keeps each in (server takeSaved: its id as one name) */
let byFolder: { of: LibraryIndex; map: Map<string, LibraryItem> } | null = null;

/**
 * The thing of the library a project keeps in a folder of this name (its id as one name, `text-title`: a page taken
 * from it is under `saved/openfilm/<name>/`), when the index has been read: what a workbench calls a file of it (every
 * emoji's page is `emoji.html`; its name is its own).
 */
export function libraryItemByFolder(name: string): LibraryItem | null {
  if (!index) return null;
  if (byFolder?.of !== index) byFolder = { of: index, map: new Map(index.items.map((item) => [item.id.replace(/\//g, '-'), item])) };
  return byFolder.map.get(name) ?? null;
}

/* the library's sounds and music by the name a project keeps each under in its assets/ (its id's last part) */
let bySound: { of: LibraryIndex; map: Map<string, LibraryItem> } | null = null;

/** The sound or the piece of music a file of a project's assets/ is, by its name there; null: one's own, or the index is not read. */
export function librarySoundByFile(name: string): LibraryItem | null {
  if (!index) return null;
  if (bySound?.of !== index) bySound = { of: index, map: new Map(index.items.flatMap((item) => (item.kind === 'sound' ? [[item.id.slice(item.id.lastIndexOf('/') + 1), item] as const] : []))) };
  return bySound.map.get(name) ?? null;
}

/**
 * A thing of the library by its name in the Community (`transition/move-left`, `sticker/shape-star`): how the editor
 * asks for one of its own uses since nothing is built in (0.5.0); null before the index is read, or when it lists none.
 */
let byCid: { of: LibraryIndex; map: Map<string, LibraryItem> } | null = null;
export function itemByCid(cid: string): LibraryItem | null {
  if (!index) return null;
  if (byCid?.of !== index) byCid = { of: index, map: new Map(index.items.flatMap((item) => (item.cid ? [[item.cid, item] as const] : []))) };
  return byCid.map.get(cid) ?? null;
}

/** A thing of the library by its `openfilm/` path, when the index has been read and has it. */
export function builtInItem(path: string | null | undefined): LibraryItem | null {
  if (!path || !index || !path.startsWith(`${BUILT_IN}/`)) return null;
  const id = path.slice(BUILT_IN.length + 1);
  return index.items.find((item) => item.id === id) ?? null;
}

/**
 * Whether a project file came from the library: a page taken from it (its bundle under `saved/openfilm/`, as the
 * server's takeSaved puts it), or one of its sounds or pieces of music, put in assets/ under its own name.
 */
export function fromLibrary(path: string, items: readonly LibraryItem[] | null = index?.items ?? null): boolean {
  if (path.startsWith(`saved/${BUILT_IN}/`)) return true;
  const sound = /^assets\/([^/]+)$/.exec(path)?.[1];
  return Boolean(sound && items && soundNamesOf(items).has(sound));
}

/** The names of the library's sounds (each item's id after its last `/`), gathered once a list: an editor asks of every
    file of a project as it draws. */
const soundNames = new WeakMap<readonly LibraryItem[], Set<string>>();
function soundNamesOf(items: readonly LibraryItem[]): Set<string> {
  let names = soundNames.get(items);
  if (!names) {
    names = new Set(items.filter((item) => item.kind === 'sound').map((item) => item.id.slice(item.id.lastIndexOf('/') + 1)));
    soundNames.set(items, names);
  }
  return names;
}

/** Its name in `lang`, else English. */
export const nameOf = (names: LibraryNames, lang: Language): string => names[lang] ?? names.en;

/**
 * What a new line of words says until it is typed in: "Default text", in English whatever the app's language, as every
 * thing of the library says its own words in English.
 */
export function defaultTextWords(): string {
  return builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`)?.name.en ?? 'Default text';
}

/** The words a style of text is shown with, in the app's language: its tile says them, and so does what goes into a film with nothing typed. */
export const sampleWords = (lang: Language): string => (lang === 'zh-CN' ? '花字' : lang === 'ja' ? '文字' : lang === 'ko' ? '글자' : 'Aa');

/** A file of the library by its place there. */
/* `v`: the pictures were drawn again in place (2026-10-31): a copy kept from before is not used */
import { NAMES } from './library-names.ts';
import { libraryUrl } from './library-url.ts';
export { libraryUrl };
/** A page of the library, served as a page (for a try over the viewer's picture). */
export const pageUrl = (item: Pick<LibraryItem, 'id' | 'src'>): string => `/api/library/pages/${`${item.id}/files/${item.src ?? ''}`.split('/').map(encodeURIComponent).join('/')}`;
/* a media picture is its own poster */
export const posterUrl = (item: LibraryItem): string => libraryUrl(item.poster ?? (item.kind === 'file' && item.media === 'image' ? item.id : `${item.id}/poster.jpg`));
export const previewUrl = (item: LibraryItem): string => libraryUrl(`${item.id}/preview.mp4`);
/** A sound's waveform, beside it in waves/ (`sounds/whoosh.m4a` → `sounds/waves/whoosh.png`). */
export const waveUrl = (item: LibraryItem): string => libraryUrl(item.id.replace(/([^/]+)\.[^./]+$/, 'waves/$1.png'));

/**
 * What a drag carries to the timeline (lib/resource-drag): a page or a sound its own page or file for the kind and the
 * preview's length, and its `openfilm/` path to be taken into the project as it lands; a look or a fade what it goes
 * on (`apply`: a clip, a cut), being no clip itself.
 */
export function libraryDragItem(item: LibraryItem, name: string): ResourceDragItem | null {
  const saved = `${BUILT_IN}/${item.id}`;
  if (item.kind === 'look' || item.kind === 'fade') return { path: saved, name, kind: 'other', saved, apply: item.kind };
  /* a transition that moves the two shots: onto a cut, as a fade goes */
  if (item.kind === 'motion' && item.place === 'cut') return { path: saved, name, kind: 'other', saved, apply: 'fade' };
  if (item.kind === 'sound') return { path: saved, name, kind: 'audio', ...(item.durationMs ? { durationMs: item.durationMs } : {}), saved };
  if (item.kind === 'group') return { path: saved, name, kind: 'mg', ...(item.durationMs ? { durationMs: item.durationMs } : {}), saved };
  /* a file of the Community's media: footage, a picture, a recording, as one of the person's own goes in */
  if (item.kind === 'file') return { path: saved, name, kind: item.media ?? 'video', ...(item.durationMs ? { durationMs: item.durationMs } : {}), saved };
  /* a text style: a new line of words in it (the drop takes the text component with its variables) */
  if (item.kind === 'textstyle') {
    const text = builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`);
    const drag = text ? libraryDragItem(text, name) : null;
    /* one of the person's own is in no index: the text goes in with its variables beside it */
    if (!builtInItem(saved)) return drag && { ...drag, vars: item.vars ?? {} };
    return drag ? { ...drag, ...(item.w && item.h ? { w: item.w, h: item.h } : {}), saved } : null;
  }
  if (item.kind !== 'page' || !item.src) return null;
  return {
    ...(item.id === TEXT_COMPONENT ? { words: defaultTextWords() } : {}),
    path: `${saved}/files/${item.src.split('#')[0]}`,
    name,
    kind: 'mg',
    ...(item.durationMs ? { durationMs: item.durationMs } : {}),
    ...(item.w && item.h ? { w: item.w, h: item.h } : { reflows: true }),
    saved,
  };
}

/** One of the lists of ids the service keeps for every OpenFilm on this computer. */
const listAt = (address: string) => {
  const ids = (r: Response) => (r.ok ? r.json().then((body: { ids?: unknown }) => (Array.isArray(body.ids) ? body.ids as string[] : null)) : null);
  return keptList({
    read: async () => ids(await fetch(address, { cache: 'no-store' })),
    tell: async (these, on) => ids(await fetch(address, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(on ? { on: these } : { off: these }) })),
  });
};
const favorites = listAt('/api/library/favorites');
const added = listAt('/api/library/added');
/* another window may have changed them meanwhile */
if (typeof window !== 'undefined') window.addEventListener('focus', () => { for (const list of [favorites, added]) if (list.now()) void list.read(); });
const NONE: readonly string[] = [];

/** The things the person starred (their ids); empty until read. */
export function useLibraryFavorites(): readonly string[] {
  const seen = React.useSyncExternalStore(favorites.subscribe, favorites.now, favorites.now);
  React.useEffect(favorites.first, []);
  return seen ?? NONE;
}

/* ── what of the library is here: a sound, a piece of music, a template's music are fetched before they go in ── */

/* As in the server's partsOf, these Community items are fully described by the catalog.
   Their posters and samples are only for display. A slow availability check must not hold up "+". */
const catalogOnly = new Set<LibraryItem['kind']>(['look', 'fade', 'motion', 'textstyle', 'textmotion']);
export function mayNeedFetch(item: Pick<LibraryItem, 'id' | 'kind' | 'music'>): boolean {
  return Boolean(item.music) || item.id.startsWith('audio/') || item.id.startsWith('stickers/emoji/')
    || (item.id.startsWith('community/') && !catalogOnly.has(item.kind));
}

const asked = new Set<string>();
/** asked, not answered yet: shown as to be fetched, never as one to put in that is not here */
const asking = new Map<string, Promise<void>>();
const missing = new Set<string>();
const fetching = new Set<string>();
const failed = new Set<string>();
let hereTick = 0;
const hereSeen = new Set<() => void>();
const tellHere = () => { hereTick += 1; for (const fn of hereSeen) fn(); };

/** Ask, once each, which of these things need fetching before they go in (the server says). */
export function askHere(ids: readonly string[]): void {
  const fresh = ids.filter((id) => !asked.has(id));
  if (!fresh.length) return;
  const check = fetch('/api/library/missing', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: fresh }), signal: AbortSignal.timeout(3000),
  })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null)
    .then((body: { ids?: string[] } | null) => {
      const absent = new Set(body?.ids ?? []);
      for (const id of fresh) {
        /* A preview may already have fetched it while this older availability lookup was in flight. */
        if (!asking.delete(id)) continue;
        if (!body) asked.delete(id);
        else if (absent.has(id)) missing.add(id);
      }
      tellHere();
    });
  for (const id of fresh) { asked.add(id); asking.set(id, check); }
  tellHere();
}

const fetchJobs = new Map<string, Promise<boolean>>();

/** Preview and insertion share the same download. */
export function fetchLibraryItem(id: string): Promise<boolean> {
  const pending = fetchJobs.get(id);
  if (pending) return pending;
  const job = (async () => {
    fetching.add(id);
    failed.delete(id);
    tellHere();
    try {
      const r = await fetch('/api/library/fetch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) });
      const ok = r.ok && Boolean(((await r.json()) as { ok?: boolean }).ok);
      if (ok) heardHere(id); else failed.add(id);
      return ok;
    } catch {
      failed.add(id);
      return false;
    } finally {
      fetchJobs.delete(id);
      fetching.delete(id);
      tellHere();
    }
  })();
  fetchJobs.set(id, job);
  return job;
}

/** Check local availability before showing download activity for an item. */
export async function prepareLibraryItem(id: string): Promise<boolean> {
  askHere([id]);
  await asking.get(id);
  return isLibraryItemReady(id) || fetchLibraryItem(id);
}

/** A template's full example, shared by the card and the viewer, with the bundled preview as a fallback. */
export const templateExamplePath = (item: LibraryItem): string => `examples/${item.id}.mp4`;
export const templatePreviewUrl = (item: LibraryItem): string => {
  /* a Community template brings its own preview */
  if (item.id.startsWith('community/')) return previewUrl(item);
  const path = templateExamplePath(item);
  return failed.has(path) ? previewUrl(item) : libraryUrl(path);
};
export function prepareTemplatePreview(item: LibraryItem): Promise<boolean> {
  /* a Community template's preview is fetched as it is played */
  if (item.id.startsWith('community/')) return Promise.resolve(true);
  const path = templateExamplePath(item);
  return failed.has(path) ? Promise.resolve(false) : prepareLibraryItem(path);
}

/** A thing heard in full (a sound played): here now. */
export function heardHere(id: string): void {
  const was = missing.delete(id), pending = asking.delete(id), hadFailed = failed.delete(id);
  asked.add(id);
  if (hadFailed || was || pending) tellHere();
}

/** Where a thing is: here, to be fetched, being fetched, or its fetch failed. */
export type HereState = 'here' | 'missing' | 'fetching' | 'failed';

/** A positive cache result; an item that has not been checked still needs preparing on click. */
export function isLibraryItemReady(id: string): boolean {
  return asked.has(id) && !asking.has(id) && !missing.has(id) && !fetching.has(id) && !failed.has(id);
}

/** Keep a failed direct media download retryable after its player has been dismissed. */
export function failedHere(id: string): void {
  asking.delete(id);
  asked.add(id);
  failed.add(id);
  tellHere();
}

/** What of the library is here. For download indicators, require a confirmed cache miss. */
export function useLibraryHere(): (id: string, confirmed?: boolean) => HereState {
  React.useSyncExternalStore((fn) => { hereSeen.add(fn); return () => { hereSeen.delete(fn); }; }, () => hereTick, () => hereTick);
  return (id: string, confirmed = false) => (fetching.has(id) ? 'fetching' : failed.has(id) ? 'failed' : missing.has(id) || (!confirmed && asking.has(id)) ? 'missing' : 'here');
}

/** The community's packs and things the person added to the library (ids); empty until read. */
export function useLibraryAdded(): readonly string[] {
  const seen = React.useSyncExternalStore(added.subscribe, added.now, added.now);
  React.useEffect(added.first, []);
  return seen ?? NONE;
}

/** Add a pack or a thing of the community to the library, or take it out: shown at once, then kept. */
export function setAdded(id: string, on: boolean): void {
  if ((added.now() ?? NONE).includes(id) !== on) void added.change([id], on).catch(() => {});
}

/** Who made a thing of the Community, as said: OpenFilm's own account by its name (with its tick where shown). */
export const makerName = (by: string): string => (by.toLowerCase() === 'openfilm' ? 'OpenFilm' : by);
/** Whether a thing of the Community was published by OpenFilm itself. */
export const byOpenFilm = (by: string | undefined): boolean => by?.toLowerCase() === 'openfilm';

/** Star a thing, or take its star away: shown at once, then kept. */
export function toggleFavorite(id: string): void { starFavorites([id], !(favorites.now() ?? NONE).includes(id)); }

/** Several starred at once, or none of them any longer. */
export function starFavorites(ids: readonly string[], on: boolean): void {
  const change = [...new Set(ids)].filter((id) => (favorites.now() ?? NONE).includes(id) !== on);
  if (change.length) void favorites.change(change, on).catch(() => {});
}

/** A number from 0 to 1 that a string always gives (FNV-1a), the `n`th of a string's own. */
export function seeded(text: string, n: number): number {
  let h = 2166136261 ^ n;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/* each group of sounds its own colors (a hue and how far it ranges), each mood of music its own */
const SOUND_HUES: Record<string, [number, number]> = {
  transition: [220, 50], ui: [180, 35], impact: [355, 35], ambience: [150, 40], foley: [28, 30], nature: [95, 45],
  animals: [48, 30], people: [320, 35], tech: [205, 40], cartoon: [290, 60], stings: [42, 25], vehicles: [210, 20],
};
const MUSIC_HUES: Record<string, [number, number, number]> = {
  /* hue, range, how bright; the moods of the library's page (lib/library-parts) and those a pack may be named by */
  light: [28, 40, 62], film: [38, 25, 40], business: [210, 25, 50], chinese: [0, 28, 44], opening: [40, 30, 52],
  upbeat: [28, 40, 62], warm: [22, 30, 58], emotional: [235, 45, 46], calm: [185, 40, 52], cinematic: [38, 25, 40],
  tense: [355, 25, 32], electronic: [285, 80, 50], lofi: [265, 60, 48], playful: [320, 90, 64], corporate: [210, 25, 50],
  festive: [0, 120, 52],
};
const spot = (x: number, y: number, r: number, color: string) => `radial-gradient(circle at ${x}% ${y}%, ${color} 0%, transparent ${r}%)`;

/** A sound's tile: soft light in its group's colors, its own arrangement of them (from its id), the same each time. */
export function soundLook(item: Pick<LibraryItem, 'id' | 'group'>): { background: string } {
  const [from, span] = SOUND_HUES[item.group] ?? [200, 40];
  const hue = (n: number) => Math.round((from + seeded(item.id, n) * span + 360) % 360);
  const spots = [0, 1, 2].map((i) => spot(Math.round(10 + seeded(item.id, 10 + i) * 80), Math.round(10 + seeded(item.id, 20 + i) * 80),
    Math.round(40 + seeded(item.id, 30 + i) * 30), `hsl(${hue(i + 1)} 70% ${Math.round(52 + seeded(item.id, 40 + i) * 18)}%)`));
  return { background: `${spots.join(', ')}, hsl(${hue(0)} 45% 26%)` };
}

/**
 * A piece of music's cover: its mood's colors as soft light, and one motif of its own (rings, a sun, stripes or
 * waves, from its id), the same each time. Drawn, not a picture: free, small, and no rights to clear.
 */
export function coverLook(item: Pick<LibraryItem, 'id' | 'group'>): { background: string } {
  const [from, span, light] = MUSIC_HUES[item.group] ?? [210, 60, 50];
  const s = (n: number) => seeded(item.id, n);
  const hue = (n: number) => Math.round((from + s(n) * span + 360) % 360);
  /* the last light leans off its mood's colors, so covers of one mood still differ */
  const glow = [0, 1, 2].map((i) => spot(Math.round(s(10 + i) * 100), Math.round(s(20 + i) * 100), Math.round(40 + s(30 + i) * 35),
    `hsl(${i === 2 ? (hue(3) + 40 + Math.round(s(43) * 50)) % 360 : hue(i + 1)} 78% ${Math.round(light + (s(40 + i) - 0.5) * 26)}%)`));
  const line = `hsl(${hue(5)} 90% 94% / 0.32)`;
  const x = Math.round(25 + s(50) * 50);
  const y = Math.round(25 + s(51) * 50);
  const motifs = [
    `repeating-radial-gradient(circle at ${x}% ${y}%, transparent 0 9px, ${line} 9px 10px)`,
    `radial-gradient(circle at ${x}% ${y}%, hsl(${hue(6)} 95% 78% / 0.85) 0 14%, transparent 15%)`,
    `repeating-linear-gradient(${Math.round(s(52) * 180)}deg, transparent 0 7px, ${line} 7px 8px)`,
    `repeating-radial-gradient(ellipse 160% 60% at 50% ${y + 40}%, transparent 0 8px, ${line} 8px 9px)`,
  ];
  const motif = motifs[Math.floor(s(53) * motifs.length)]!;
  return { background: `${motif}, ${glow.join(', ')}, hsl(${hue(0)} 50% ${Math.round(light * 0.45)}%)` };
}

/** The library's text component: a line of words whose look and motion are its CSS variables. */
export const TEXT_COMPONENT = 'text/text';
/**
 * Where a thing of the library with a shape of its own (a sticker, a line of words) goes on the picture when put in:
 * in its middle (a line below, `low`, near the bottom), `fit` of the picture's height (a third by default), as wide as
 * its shape says but no wider than nine tenths of the picture. Null for one without a shape: it covers the picture.
 */
export function libraryBox(item: Pick<LibraryItem, 'w' | 'h' | 'fit' | 'low'> | null | undefined, stage: { w: number; h: number }): { x: number; y: number; w: number; h: number } | null {
  if (!item?.w || !item.h) return null;
  let h = Math.round(stage.h * (item.fit ?? 0.3));
  let w = Math.round(h * (item.w / item.h));
  const most = Math.round(stage.w * 0.9);
  if (w > most) { w = most; h = Math.round(w * (item.h / item.w)); }
  const y = item.low ? Math.round(stage.h * 0.84 - h / 2) : Math.round((stage.h - h) / 2);
  return { x: Math.round((stage.w - w) / 2), y, w, h };
}

/** A thing of the library that moves a clip (its motion, which a clip takes), not one listed among the library's own. */
export const isClipMotion = (item: { kind: string; place?: string | undefined }): boolean => item.kind === 'motion' && item.place !== 'cut';
