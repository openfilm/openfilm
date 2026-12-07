/**
 * Views of the Community's films and posts, counted as the sites people know count them, and sent through Studio
 * (community-share.mjs sendViews) to OpenFilm's service, which keeps the entry and a count, nothing of who:
 *
 * - A film, as YouTube counts a view: each time it starts to play on its page (library/FilmPlayer `onStart`): its first
 *   play, a play after it ended, a loop come round. Not a pause and play again, not a seek, never a card's muted
 *   preview; one film playing in two places at once counts once.
 * - A post, as X counts a view: each time it is on the screen (`useSeen`), in any list or on its own page, half of it
 *   at least (or half the screen, a long one) for a second; again each time it is shown again (another list, its page,
 *   another visit), its author's own too. Not again while it stays on the same screen.
 *
 * Views are gathered and sent every few seconds, and as the window is put away. The counts come back with the
 * Community's (lib/community-social `views`) within seconds.
 */
import * as React from 'react';

/** How long a post must be on the screen to be seen (the display industry's viewable impression: half of it, a second). */
export const SEEN_MS = 1000;
/** How much of a post must be on the screen: half of it, or half the screen when it is taller than that. */
const SEEN_SHARE = 0.5;
/** How often what was gathered is sent. */
const SEND_MS = 5000;

let gathered: string[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function send() {
  if (timer) { clearTimeout(timer); timer = null; }
  while (gathered.length) {
    const ids = gathered.splice(0, 50);
    void fetch('/api/community/views', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }) }).catch(() => {});
  }
}

/** One view of `entry` (a film's `example:…`, a post's `tutorial:…`), sent with the others in a moment. */
export function countView(entry: string | null | undefined) {
  if (!entry) return;
  gathered.push(entry);
  timer ??= setTimeout(send, SEND_MS);
}

if (typeof window !== 'undefined') {
  /* the window put away or closed: what was gathered goes now */
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') send(); });
  window.addEventListener('pagehide', send);
}

/* the films playing now, each once however many players show it */
const playing = new Map<string, number>();

/**
 * A film's player counting its plays (FilmPlayer `onStart`, `onStop`): `start` each time it starts to play, `stop` when
 * it pauses, ends or goes. A start while the same film plays elsewhere on the page is not counted.
 */
export function useFilmPlays(entry: string | null) {
  const mine = React.useRef(false);
  const stop = React.useCallback(() => {
    if (!entry || !mine.current) return;
    mine.current = false;
    const left = (playing.get(entry) ?? 1) - 1;
    if (left > 0) playing.set(entry, left); else playing.delete(entry);
  }, [entry]);
  const start = React.useCallback(() => {
    if (!entry) return;
    /* counted unless another player shows it playing now */
    if ((playing.get(entry) ?? 0) - (mine.current ? 1 : 0) <= 0) countView(entry);
    if (!mine.current) { mine.current = true; playing.set(entry, (playing.get(entry) ?? 0) + 1); }
  }, [entry]);
  React.useEffect(() => stop, [stop]);
  return { start, stop };
}

/**
 * A post counted as seen once it is on the screen (as X counts a view): give the returned ref to its outermost
 * element. Counted once for as long as this element shows it; shown again (another list, its page, back later), again.
 */
export function useSeen(entry: string | null): (el: Element | null) => void {
  const [el, setEl] = React.useState<Element | null>(null);
  React.useEffect(() => {
    if (!el || !entry || typeof IntersectionObserver === 'undefined') return;
    let wait: ReturnType<typeof setTimeout> | null = null;
    let onScreen = false;
    const arm = () => {
      wait ??= setTimeout(() => {
        wait = null;
        /* a window put away sees nothing: it waits until it is in front again */
        if (document.visibilityState !== 'visible') return;
        if (!onScreen) return;
        io.disconnect();
        document.removeEventListener('visibilitychange', again);
        countView(entry);
      }, SEEN_MS);
    };
    const disarm = () => { if (wait) { clearTimeout(wait); wait = null; } };
    const again = () => { if (document.visibilityState === 'visible' && onScreen) arm(); else disarm(); };
    const io = new IntersectionObserver(([e]) => {
      if (!e) return;
      const screen = e.rootBounds?.height || window.innerHeight;
      onScreen = e.isIntersecting && (e.intersectionRatio >= SEEN_SHARE || e.intersectionRect.height >= screen * SEEN_SHARE);
      if (onScreen && document.visibilityState === 'visible') arm(); else disarm();
    }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
    io.observe(el);
    document.addEventListener('visibilitychange', again);
    return () => { io.disconnect(); disarm(); document.removeEventListener('visibilitychange', again); };
  }, [el, entry]);
  return setEl;
}
