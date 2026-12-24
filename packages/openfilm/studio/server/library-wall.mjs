// @ts-check
/**
 * Every file of the person's own, for the Library's page (studio/ui components/library-page): what the library's folders
 * hold, however deep, and what is known of each file (library-facts.mjs).
 *
 * What is on this computer is read as it is asked for. A folder linked from another disk or a NAS is read behind the
 * answer: its thousands of folders take their time, and a disk that is away answers nothing, while what was seen there
 * last is known (asset-library.mjs keeps it) and is shown at once. Whether it is there is looked at each time
 * (library-links.mjs). `busy`: something is still being read, so there is more to ask for (`wait`: answered when there is).
 */
import { savedRoot } from '../../src/locations.mjs';
import { catalogListing, filmsUsing } from './asset-library.mjs';
import { libraryFacts } from './library-facts.mjs';
import { lookingAtLinks, withLinksNow } from './library-links.mjs';
import { nearlySame } from './library-looks.mjs';
import { madeAmong } from './library-words.mjs';

/** A linked folder read a moment ago is not read again. */
const AGAIN_MS = 60_000;
/** How long the first answer waits for its files' own first bytes: most libraries are known by then. */
const PATIENCE_MS = 700;
const WAIT_MS = 6000;

/* Reserve capacity for the editor's own file reads when several disks are attached at once. */
const LINK_READS = 2;
/** @type {Map<string, { to: string, at: number, run: Promise<void> | null }>} */
const reads = new Map();
let forRoot = '';
let warmed = false;
/* how many were read to their end: one more while an answer was made has files that are not in it */
let ended = 0;

function readLinked(/** @type {string} */ path, /** @type {string} */ to) {
  const old = reads.get(path);
  const one = old?.to === to ? old : { to, at: 0, run: null };
  reads.set(path, one);
  if (one.run || Date.now() - one.at < AGAIN_MS) return false;
  one.run = catalogListing(path, 'all').then(() => {}, () => {}).finally(() => { one.run = null; one.at = Date.now(); ended += 1; });
  return true;
}
const reading = () => [...reads.values()].flatMap((one) => (one.run ? [one.run] : []));

export async function libraryWall({ wait = false } = {}) {
  const root = savedRoot();
  if (root !== forRoot) { reads.clear(); forRoot = root; warmed = false; }
  const deadline = performance.now() + WAIT_MS;
  const now = [...reading(), lookingAtLinks()].filter(Boolean);
  if (wait && now.length) {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    await Promise.race([...now, new Promise((done) => { timer = setTimeout(done, WAIT_MS); })]);
    clearTimeout(timer);
  }
  const before = ended;
  // A long poll asks for progress since a full read. Reuse the published snapshot, including new
  // linked files, without walking the whole local tree again. Explicit refreshes still read the disk.
  const listing = await withLinksNow(() => catalogListing('saved', 'all', '', { snapshot: wait && warmed }));
  warmed = true;
  const folders = new Set(listing.folders);
  for (const [path, one] of reads) {
    const link = listing.links[path];
    if (!folders.has(path) || !link || link.missing || one.to !== link.to) reads.delete(path);
  }
  let free = LINK_READS - reading().length;
  for (const [path, link] of Object.entries(listing.links)) {
    if (free <= 0) break;
    if (!link.missing && folders.has(path) && readLinked(path, link.to)) free -= 1;
  }
  const patience = wait ? Math.max(0, deadline - performance.now()) : PATIENCE_MS;
  const { facts, left } = await libraryFacts(listing.files, patience, Object.keys(listing.links));
  /* what is found out about them behind this answer is there the next time: none of it moves what is on the page */
  const [used, heaps, made] = await Promise.all([filmsUsing(listing.catalog.items), nearlySame(listing), madeAmong(listing.files)]);
  return { ...listing, facts, used, heaps, made, busy: left > 0 || reading().length > 0 || Boolean(lookingAtLinks()) || ended !== before };
}
