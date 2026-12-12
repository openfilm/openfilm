/**
 * A picture from the Community on a card (a film's poster, an article's cover), as Pinterest's and Medium's cards show
 * theirs: its look at once (its colour, and itself small and blurred, as Studio keeps it: studio/server
 * community-pictures.mjs), then the picture faded in over it once it is here, so a card is never a dark box while it
 * comes. Drawn inside a box that places it (`position: relative; overflow: hidden`), filling it. Only one that takes a
 * while fades in: one shown before in this run, or one the browser has at hand, is shown as it is, so a card that
 * comes back (the Community opened again) never greys and fills again. One shown before is also read at once, not
 * lazily, and decoded with the frame that draws it, and its look stays under it until it is: a page gone back to was
 * otherwise grey for a few frames, its pictures waiting on the lazy loader and the decoder (River, 2026-12-05: going
 * back often greyed every card and filled it again).
 */
import React from 'react';
import type { PictureLook } from '@/lib/film-pages';
import { waitedPicture } from '@/lib/film-stream';
import styles from './CardPicture.module.css';

/* the pictures shown in this run, by address */
const shown = new Set<string>();

/* a picture loaded within this long of being asked for was at hand: shown without a fade */
const AT_HAND_MS = 120;

/* the pictures Studio was asked to keep, by its address for them */
const keeping = new Set<string>();
/**
 * A picture fetched from where Studio sends it (`direct`, its CDN) asked of Studio too once it is here, so Studio keeps
 * it (and its look) for the next time; only Studio's answer, never the picture again.
 */
function keepHere(src: string): void {
  if (keeping.has(src) || !src.startsWith('/api/')) return;
  keeping.add(src);
  void fetch(src, { redirect: 'manual' }).catch(() => { keeping.delete(src); });
}

/**
 * `src`: the picture from Studio; `direct`: where Studio would send for it while it has not kept it (its CDN), fetched
 * from there at once: a browser asks Studio (HTTP/1.1) for only a few at a time, each until its bytes have come.
 */
export function CardPicture({ src: given, direct, look, lazy = true, onFailed }: { src: string; direct?: string | undefined; look?: PictureLook | undefined; lazy?: boolean; onFailed?: () => void }) {
  /* asked for again from Studio when it could not be had where it was sent (waitedPicture) */
  const [again, setAgain] = React.useState<{ for: string; src: string } | null>(null);
  const first = direct && !shown.has(given) ? direct : given;
  const src = again?.for === given ? again.src : first;
  /* the address shown, and whether it came late (faded in) */
  const [loaded, setLoaded] = React.useState<{ src: string; fade: boolean } | null>(null);
  const asked = React.useRef({ src, at: performance.now() });
  if (asked.current.src !== src) asked.current = { src, at: performance.now() };
  const done = React.useCallback((late: boolean) => {
    shown.add(src);
    if (src !== given) { shown.add(given); keepHere(given); }
    setLoaded((now) => (now?.src === src ? now : { src, fade: late }));
  }, [src, given]);
  /* one the browser has already (kept from before) */
  const seen = React.useCallback((img: HTMLImageElement | null) => { if (img?.complete && img.naturalWidth) done(false); }, [done]);
  const atHand = shown.has(src);
  const here = loaded?.src === src || atHand;
  return (
    <>
      {look && loaded?.src !== src ? <span className={styles.look} style={{ backgroundColor: look.color, backgroundImage: `url("${look.lqip}")` }} aria-hidden data-card-look="" /> : null}
      <img ref={seen} src={src} alt="" draggable={false} {...(lazy && !atHand ? { loading: 'lazy' as const } : {})} decoding={atHand ? 'sync' : 'async'} className={styles.picture}
        data-loaded={here || undefined} data-fade={(here && loaded?.src === src && loaded.fade) || undefined}
        onLoad={() => done(performance.now() - asked.current.at > AT_HAND_MS)} onError={() => {
          /* not at the CDN (not copied there yet, or it would not answer): from Studio, which waits for it */
          if (src === direct && src !== given) { setAgain({ for: given, src: waitedPicture(given) ?? given }); return; }
          const waited = waitedPicture(src);
          if (waited) setAgain({ for: given, src: waited });
          else onFailed?.();
        }} />
    </>
  );
}
