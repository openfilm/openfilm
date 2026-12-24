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

/** @type {Map<string, { at: number, run: Promise<void> | null }>} */
const reads = new Map();
/* how many were read to their end: one more while an answer was made has files that are not in it */
let ended = 0;

function readLinked(/** @type {string} */ path) {
  const one = reads.get(path) ?? { at: 0, run: null };
  reads.set(path, one);
  if (one.run || Date.now() - one.at < AGAIN_MS) return;
  one.run = catalogListing(path, 'all').then(() => {}, () => {}).finally(() => { one.run = null; one.at = Date.now(); ended += 1; });
}
const reading = () => [...reads.values()].flatMap((one) => (one.run ? [one.run] : []));

export async function libraryWall({ wait = false } = {}) {
  const now = [...reading(), lookingAtLinks()].filter(Boolean);
  if (wait && now.length) {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    await Promise.race([...now, new Promise((done) => { timer = setTimeout(done, WAIT_MS); })]);
    clearTimeout(timer);
  }
  const before = ended;
  const listing = await withLinksNow(() => catalogListing('saved', 'all'));
  for (const [path, link] of Object.entries(listing.links)) if (!link.missing && listing.folders.includes(path)) readLinked(path);
  const { facts, left } = await libraryFacts(listing.files, wait ? WAIT_MS : PATIENCE_MS, Object.keys(listing.links));
  /* what is found out about them behind this answer is there the next time: none of it moves what is on the page */
  const [used, heaps, made] = await Promise.all([filmsUsing(listing.catalog.items), nearlySame(listing), madeAmong(listing.files)]);
  return { ...listing, facts, used, heaps, made, busy: left > 0 || reading().length > 0 || Boolean(lookingAtLinks()) || ended !== before };
}
