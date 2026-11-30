/**
 * A picture from the Community on a card (a film's poster, an article's cover), as Pinterest's and Medium's cards show
 * theirs: its look at once (its colour, and itself small and blurred, as Studio keeps it: studio/server
 * community-pictures.mjs), then the picture faded in over it once it is here, so a card is never a dark box while it
 * comes. Drawn inside a box that places it (`position: relative; overflow: hidden`), filling it.
 */
import React from 'react';
import type { PictureLook } from '@/lib/film-pages';
import styles from './CardPicture.module.css';

export function CardPicture({ src, look, lazy = true, onFailed }: { src: string; look?: PictureLook | undefined; lazy?: boolean; onFailed?: () => void }) {
  const [loaded, setLoaded] = React.useState(false);
  React.useEffect(() => { setLoaded(false); }, [src]);
  /* one already here (the browser kept it) is shown as it is, not faded in */
  const seen = React.useCallback((img: HTMLImageElement | null) => { if (img?.complete && img.naturalWidth) setLoaded(true); }, []);
  return (
    <>
      {look && !loaded ? <span className={styles.look} style={{ backgroundColor: look.color, backgroundImage: `url("${look.lqip}")` }} aria-hidden data-card-look="" /> : null}
      <img ref={seen} src={src} alt="" draggable={false} {...(lazy ? { loading: 'lazy' as const } : {})} className={styles.picture} data-loaded={loaded || undefined}
        onLoad={() => setLoaded(true)} onError={() => onFailed?.()} />
    </>
  );
}
