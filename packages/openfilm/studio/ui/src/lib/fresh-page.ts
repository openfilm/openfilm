/**
 * A window stays open for days, and the files it was built with can be replaced under it (a newer build put in the same
 * place). A page not opened yet then asks for a file that is gone: it could not be shown, and trying again asked for
 * the same file. When a page's file does not come and the address now gives another build, the window loads itself
 * anew, once the edits on their way are written, and comes back to the place the person was going to (shell/top-bar).
 * A new version of Studio at the other end of a lost connection is lib/studio-version's.
 */
import type { SideSpot } from './side-history';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const BUILT = 'openfilm-studio:built-anew';
const PLACE = 'openfilm-studio:place-before';

/** The file a built page starts from: another name is another build. */
const ENTRY = /<script\b(?=[^>]*\btype="module")[^>]*\bsrc="([^"]+)"/;
export const entryIn = (html: string): string | null => ENTRY.exec(html)?.[1] ?? null;

/**
 * `entry`: what this window started from; `latest`: what the address starts from now (null: no answer, or no page there
 * while it is being built). Resolves true once the window was told to load anew. A build is loaded once: a window that
 * still starts from another file after it (a stale cache) does not go round and round.
 */
export function watchBuild({ entry, latest, idle, place, reload, storage, wait = (ms) => new Promise((done) => setTimeout(done, ms)) }: {
  entry: () => string | null;
  latest: () => Promise<string | null>;
  idle: () => boolean;
  place: () => SideSpot | null;
  reload: () => void;
  storage: Store | null;
  wait?: (ms: number) => Promise<unknown>;
}) {
  let asking: Promise<boolean> | null = null;
  const ask = async () => {
    const was = entry(), now = await latest().catch(() => null);
    if (!was || !now || now === was) return false;
    try {
      if (!storage || storage.getItem(BUILT) === now) return false;
      storage.setItem(BUILT, now);
    } catch { return false; }
    for (let i = 0; i < 50 && !idle(); i++) await wait(200);
    const spot = place();
    try { if (spot) storage.setItem(PLACE, JSON.stringify(spot)); } catch { /* it opens where it always does */ }
    reload();
    return true;
  };
  return {
    /** A page's file did not come. */
    missing: (): Promise<boolean> => asking ??= ask().then((anew) => { if (!anew) asking = null; return anew; }),
  };
}

let idle = () => true;
let place: () => SideSpot | null = () => null;
/** Whether no edit is on its way (api.ts), and the place the window is at or going to (lib/side-history). */
export function buildTold(told: { idle?: () => boolean; place?: () => SideSpot | null }): void {
  if (told.idle) idle = told.idle;
  if (told.place) place = told.place;
}

const session = (): Store | null => { try { return sessionStorage; } catch { return null; } };
const build = typeof document === 'undefined' ? null : watchBuild({
  entry: () => document.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null,
  latest: () => fetch(location.href, { cache: 'no-store', headers: { accept: 'text/html' } }).then(async (res) => (res.ok ? entryIn(await res.text()) : null)),
  idle: () => idle(),
  place: () => place(),
  reload: () => location.reload(),
  storage: session(),
});
/* every page and panel that loads on its own, those with no retry of their own among them */
if (build) window.addEventListener('vite:preloadError', () => { void build.missing(); });

/** A page's file did not come: true when the window is loading itself anew for it. */
export const pageMissing = (): Promise<boolean> => build?.missing() ?? Promise.resolve(false);

/** The place this window was at when it loaded itself anew, told once. */
export function placeBefore(): SideSpot | null {
  try {
    const kept = session()?.getItem(PLACE);
    if (!kept) return null;
    session()?.removeItem(PLACE);
    return JSON.parse(kept) as SideSpot;
  } catch { return null; }
}
