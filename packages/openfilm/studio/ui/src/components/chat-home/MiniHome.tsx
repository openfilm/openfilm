/**
 * Chat's home, as small as a stamp, in one of its looks (lib/home-page): its own picture, the person's own icons and what
 * they have written over the place to write, each where it stands on the page. It is laid out half as large as a window
 * is and made smaller from there, so that nothing in it is of a size of its own.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { MOST, PICTURES, frostOf, groundOf, isLight, isPicture, surfaceOf, type HomeLook } from '@/lib/home-page';
import type { HomePhoto } from '@/lib/home-photo';
import { paintOf, smallUrl, softOf } from './HomeWall';
import { ThingIcon, type Thing } from './things';
import styles from './Looks.module.css';
import home from './Home.module.css';

/* half a window of 1280 by 800, and the narrowest the place to write is in one */
const WIDTH = 640, LINE = 340;

export const MiniHome = React.memo(function MiniHome({ look, photo, season, dark, things, width }: {
  look: HomeLook; photo: HomePhoto | null | undefined;
  /** the year being seen in, while the season has a scene of its own */
  season: number | null; dark: boolean;
  /** what stands on the page */
  things: readonly Thing[];
  /** how wide it is drawn, in px */
  width: number;
}) {
  const t = useT();
  const seasonal = look.wall === 'season' && season !== null, wall = (look.wall === 'season' && !seasonal) || (look.wall === 'own' && !photo) ? PICTURES[0] : look.wall, now = { ...look, wall };
  const ground = groundOf(now, dark, photo?.tone), sheet = surfaceOf(now, ground, dark) ?? (dark ? 'dark' : 'light');
  const picture = isPicture(wall) ? smallUrl(wall) : wall === 'own' ? photo?.url : undefined, soft = softOf(frostOf(now)) / 2;
  const { layout } = look, cards = layout === 'cards', most = look.most || MOST[layout].is;
  const line = LINE * look.wide / 100, side = Math.round((look.icon / 2) * (cards ? 0.62 : layout === 'close' ? 0.8 : 1));
  return (
    <span className={styles.mini} data-ink={ground?.ink ?? (dark ? 'light' : 'dark')} data-sheet={sheet} data-glass={look.glass} data-shape={look.shape} data-wall={wall} style={{ height: width * 0.625, background: paintOf(now) }} aria-hidden>
      <span className={styles.stage} style={{ '--line': `${line}px`, scale: String(width / WIDTH) } as React.CSSProperties}>
        {isLight(wall) ? <span className={home.light} data-light={wall} data-ground="" /> : null}
        {picture ? <img src={picture} alt="" draggable={false} data-ground="" style={soft ? { inset: soft * -2, width: `calc(100% + ${soft * 4}px)`, height: `calc(100% + ${soft * 4}px)`, filter: `blur(${soft}px) saturate(1.16)` } : undefined} /> : null}
        {ground && ground.veil !== 'transparent' ? <i data-ground="" style={{ background: ground.veil }} /> : null}
        <span className={styles.beside} data-glass={(look.under && wall !== 'none') || undefined} />
        <span className={styles.page} style={{ paddingTop: Math.max(0, look.place * 4) }}>
          <b data-top={look.top} data-font={look.font} style={{ fontSize: (look.top === 'clock' ? 46 : 19) * look.title / 100 }}>{seasonal && look.top === 'question' ? season : look.top === 'clock' ? '10:09' : look.top === 'none' ? null : (look.top === 'words' && look.words.trim()) || t('chatHome.title')}</b>
          <u style={{ borderRadius: Math.min(17, look.round / 2 + 3) }} />
          <span data-row={layout} data-names={look.names || undefined} style={{ gridTemplateColumns: `repeat(${most}, ${cards ? '1fr' : `${side}px`})`, rowGap: (cards ? 6 : 13) + look.gap / 2 }}>
            {things.slice(0, most * 2).map((thing) => <i key={thing.id}><ThingIcon thing={thing} size={side} /></i>)}
          </span>
          {look.shelf ? <s>{Array.from({ length: look.covers }, (_, i) => <i key={i} />)}</s> : null}
        </span>
      </span>
    </span>
  );
});
