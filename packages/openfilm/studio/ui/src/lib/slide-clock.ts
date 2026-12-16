/**
 * The Community banner's clock (library/CommunityHome `Hero`): how long the slide shown has played (shown, and not
 * paused), so the banner turns once a slide has played HERO_SLIDE_MS, as its progress ring counts down.
 *
 * The turn is timed here, never by the progress animation ending. A system set to reduce motion (Windows with its
 * animation effects off or "best performance", macOS's Reduce motion) has every animation end at once (globals.css),
 * paused or not, and the banner turned at every frame, 59 times a second (Windows users, 2026-12-02: the Community's
 * banner kept flickering).
 */
export const HERO_SLIDE_MS = 7000;

export interface SlideClock {
  /** playing from `now` (again) */
  run(now: number): void;
  /** paused, or put away, at `now` */
  stop(now: number): void;
  /** what is left to play at `now`, in ms */
  left(now: number): number;
}

export function slideClock(total = HERO_SLIDE_MS): SlideClock {
  let played = 0;
  let since: number | null = null;
  return {
    run(now) { if (since === null) since = now; },
    stop(now) {
      if (since === null) return;
      played += Math.max(0, now - since);
      since = null;
    },
    left(now) { return Math.max(0, total - played - (since === null ? 0 : Math.max(0, now - since))); },
  };
}
