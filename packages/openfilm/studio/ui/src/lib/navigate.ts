/**
 * Going from one project to another: the address is the state (App.tsx), so anything in the page, a workbench of a
 * plugin's included, goes somewhere by changing the address and saying so (`popstate`, which the app listens for).
 * In an app with tabs (lib/host.ts `tabs`) a project is a tab of the app's, and the app is told instead.
 */
import { studioHost } from './host.ts';

/**
 * `to` with this page's key in its address (the server puts it there): the address bar is what a person copies, and
 * with the key a copied address opens Studio in any browser on this machine, or in an agent's preview.
 */
export const keepKey = (to: string): string => {
  const key = new URLSearchParams(location.search).get('key');
  if (!key) return to;
  const at = new URL(to, location.origin);
  at.searchParams.set('key', key);
  return at.pathname + at.search;
};

/** Go to an address of the app's: kept in the history (or in the place of the one shown), and told to the app. */
export function go(to: string, replace = false): void {
  if (to !== location.pathname) (replace ? history.replaceState : history.pushState).call(history, null, '', keepKey(to));
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/* ── pages kept in the window (lib/page-front) ── */

/** How many projects' pages the window keeps at once, the one shown among them (each a whole editor, its film open). */
export const KEEP_MAX = 4;
let kept: readonly string[] = [];
const keptTold = new Set<() => void>();

/** The projects whose pages are kept in the window: their group (a project's timelines), the one shown among them. */
export const keptPages = {
  get: (): readonly string[] => kept,
  subscribe(listener: () => void): () => void {
    keptTold.add(listener);
    return () => { keptTold.delete(listener); };
  },
};

/**
 * Keep the pages of these projects in the window, drawn behind the one shown once each is laid out (KEEP_MAX at most:
 * the ones shown last), so showing one of them (showProjectHere) is instant, with what each had: a project's
 * timelines (River, 2026-12-02: "不能保留状态吗实现秒切吗"). [] lets them go; going to a project not among them does
 * too (App).
 */
export function keepPages(ids: readonly string[]): void {
  const next = [...new Set(ids)];
  if (next.length === kept.length && next.every((id, i) => id === kept[i])) return;
  kept = next;
  for (const listener of [...keptTold]) listener();
}

/** Show a project: here, or (with tabs) in its own tab. */
export function openProject(projectId: string, intent?: number): void {
  const tabs = studioHost?.tabs ?? null;
  if (tabs) tabs.open(projectId, intent); else go(`/projects/${projectId}`);
}

/**
 * How long the timeline left may stay on screen while the next one is drawn: after that the next is shown as it draws
 * (a film slow to draw its first frame does not hold the window still for long).
 */
const HOLD_MS = 1500;
/** How long the browser's view transition may hold the page (it gives up at 4 s). */
const TRANSITION_MS = 3000;
/** How long the picture of the page left may take: a slower one is not waited for. */
const CAPTURE_MS = 250;
/** How long the next page must be laid out with no picture in it drawing (`data-drawing`) to be taken as drawn. */
const QUIET_MS = 48;
const later = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Until the page of `projectId` is laid out (the shell read, `data-project-shown`) and, with `drawn`, drawn: no picture
 * in it `data-drawing` a moment (a workbench's picture says so while it draws its first frame; only that: the library
 * fetching, a list loading, are no reason to hold the timeline left). Timers, not frames, so it also runs while the
 * browser holds the page's picture.
 */
async function pageShown(projectId: string, drawn: boolean, ms: number): Promise<void> {
  const until = Date.now() + ms;
  const laid = `[data-project-shown="${CSS.escape(projectId)}"]`;
  let quietSince = 0;
  while (Date.now() < until) {
    const page = document.querySelector(laid);
    if (page && !drawn) return;
    if (!page || page.querySelector('[data-drawing]')) quietSince = 0;
    else if (!quietSince) quietSince = Date.now();
    else if (Date.now() - quietSince >= QUIET_MS) return;
    await later(16);
  }
}

/**
 * Show a project in this page in place of the one shown, with no new tab: a part of the project shown (one of its
 * timelines), which the app's tab and its chat stay the project of. Not kept in the history: Back leaves the project.
 *
 * The page is drawn anew for it (App keys it by project), and going from one timeline to another neither blinks
 * through an empty page nor shows the next one drawing (River, 2026-12-02: the whole app blinked as a timeline was
 * made or deleted, and a switch waited while its first frame was drawn again). In the app, the page left is pictured (the app's
 * `capture`) and its picture held over it while the next is laid out and drawn under it, then fades; the chat beside
 * it stays live. In a browser, which has no picture to take, the page as it was is held by a view transition until the
 * next is laid out (the browser draws nothing under a view transition, so not until its picture is drawn).
 * Done once the page shows it (the one left taken down): what is done to the one left after, deleting it, is not
 * the page's.
 */
export async function showProjectHere(projectId: string): Promise<void> {
  const swap = () => go(`/projects/${projectId}`, true);
  /* kept in the window and laid out behind the one shown: brought to the front as it is, at once */
  if (document.querySelector(`[data-page-layer]:not([data-page-front]) [data-project-shown="${CSS.escape(projectId)}"]`)) { swap(); return; }
  const area = document.querySelector<HTMLElement>('[data-page-front] [data-project-shown]') ?? document.querySelector<HTMLElement>('[data-project-shown]');
  const box = area?.getBoundingClientRect();
  const shot = studioHost?.capture && box && box.width > 0 && box.height > 0
    ? await Promise.race([
      studioHost.capture({ x: box.left, y: box.top, width: box.width, height: box.height }).catch(() => null),
      later(CAPTURE_MS).then(() => null),
    ]) : null;
  if (shot && box) {
    const veil = document.createElement('img');
    veil.alt = '';
    veil.setAttribute('aria-hidden', 'true');
    veil.dataset.pageVeil = '';
    Object.assign(veil.style, {
      position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
      zIndex: '2147483000', pointerEvents: 'auto', transition: 'opacity 120ms ease',
    });
    veil.src = shot;
    document.body.append(veil);
    await veil.decode().catch(() => {});
    try {
      swap();
      await pageShown(projectId, true, HOLD_MS);
    } finally {
      const instant = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (instant) veil.remove();
      else { veil.style.opacity = '0'; setTimeout(() => veil.remove(), 160); }
    }
    return;
  }
  const doc = document as Document & { startViewTransition?: (update: () => Promise<void>) => { updateCallbackDone: Promise<void> } };
  if (typeof doc.startViewTransition !== 'function') { swap(); return; }
  return new Promise((done) => {
    const shown = doc.startViewTransition!(async () => { swap(); await pageShown(projectId, false, TRANSITION_MS); });
    shown.updateCallbackDone.then(() => done(), () => done());
  });
}

/** Leave a deleted or unreadable project. In a browser the Projects list has its own address, while / resumes the last project. */
export function leaveProject(to: '/' | '/projects' = '/', { gone = true }: { gone?: boolean } = {}): void {
  if (!gone && studioHost?.windows?.self) { window.close(); return; }
  const tabs = studioHost?.tabs ?? null;
  if (tabs) tabs.report({ ...(gone ? { gone: true } : {}), toProjects: to === '/projects' }); else go(to, true);
}
