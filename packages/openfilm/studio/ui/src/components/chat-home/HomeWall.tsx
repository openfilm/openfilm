/**
 * What stands behind Chat's home (lib/home-page `wall`): a picture the app brings, soft light, the person's own picture or
 * film, a colour or two; frosted as much as one likes. `under`: it goes on behind the docked sidebar, which is glass then
 * (ProjectTabs.module.css), and everything there is as it is anywhere else.
 */
import * as React from 'react';
import { frostOf, isBare, isLight, isPicture, type HomeLook, type Picture } from '@/lib/home-page';
import type { HomePhoto } from '@/lib/home-photo';
import { watchRest } from './HomeAir';
import styles from './Home.module.css';

/* each as large as a screen, and as small as it is on the card it is picked on (walls/README.md) */
const LARGE = import.meta.glob<string>('./walls/*.avif', { eager: true, query: '?url', import: 'default' });
const SMALL = import.meta.glob<string>('./walls/small/*.avif', { eager: true, query: '?url', import: 'default' });
export const wallUrl = (wall: Picture): string | undefined => LARGE[`./walls/${wall}.avif`];
export const smallUrl = (wall: Picture): string | undefined => SMALL[`./walls/small/${wall}.avif`];
export const pictureOf = (wall: HomeLook['wall'], photo: HomePhoto | null | undefined): string | undefined => (wall === 'own' ? photo?.url : isPicture(wall) ? wallUrl(wall) : undefined);
/** What a wall of one colour, or of two, is painted with. */
export const paintOf = ({ wall, colour, second }: Pick<HomeLook, 'wall' | 'colour' | 'second'>): string | undefined => (wall === 'colour' ? colour : wall === 'mix' ? `linear-gradient(150deg, ${colour}, ${second})` : undefined);
/** How far what is behind the glass is blurred, in px, at each `frost`. */
export const softOf = (frost: number): number => Math.round(frost * 0.56);

/* a film behind the page: it goes round without a sound, and stands still while it is not seen, and for who asked for less motion */
function Film({ src, style }: { src: string; style: React.CSSProperties }) {
  const film = React.useRef<HTMLVideoElement>(null);
  React.useEffect(() => {
    const node = film.current!, less = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return watchRest(node, (resting) => { if (resting || less) node.pause(); else void node.play().catch(() => { /* it stands on its first picture */ }); });
  }, []);
  return <video ref={film} src={src} muted loop playsInline preload="auto" style={style} data-home-film="" />;
}

export function HomeWall({ look, photo, veil }: { look: HomeLook; photo: HomePhoto | null | undefined; veil: string }) {
  if (isBare(look.wall)) return null;
  const picture = pictureOf(look.wall, photo), small = isPicture(look.wall) ? smallUrl(look.wall) : undefined, paint = paintOf(look);
  const frost = frostOf(look), soft = picture ? softOf(frost) : 0, rich = (look.rich / 100) * (1 + (picture ? frost / 250 : 0));
  /* what is blurred is drawn larger than the page, so that its edges are not seen thinning out */
  const drawn: React.CSSProperties = {
    objectPosition: `50% ${look.high}%`,
    ...(soft || rich !== 1 ? { filter: [soft ? `blur(${soft}px)` : '', rich !== 1 ? `saturate(${rich.toFixed(2)})` : ''].filter(Boolean).join(' ') } : {}),
    ...(soft ? { inset: soft * -2, width: `calc(100% + ${soft * 4}px)`, height: `calc(100% + ${soft * 4}px)` } : {}),
  };
  const colours = !picture && look.rich !== 100 ? { filter: `saturate(${look.rich / 100})` } : {};
  return (
    <div className={styles.wall} data-under={look.under || undefined} aria-hidden data-home-wall={look.wall}>
      {paint ? <span style={{ background: paint, ...colours }} /> : null}
      {isLight(look.wall) ? <span key={look.wall} className={styles.light} style={colours} data-light={look.wall} /> : null}
      {small ? <img key={small} src={small} alt="" draggable={false} style={drawn} data-small="" /> : null}
      {!picture ? null : look.wall === 'own' && photo?.film ? <Film key={picture} src={picture} style={drawn} /> : <img key={picture} src={picture} alt="" draggable={false} style={drawn} />}
      {veil !== 'transparent' ? <i style={{ background: veil }} data-veil="" /> : null}
      {look.grain ? <i style={{ opacity: look.grain / 100 }} data-grain="" /> : null}
    </div>
  );
}

/** While `on`, the page goes on behind the docked sidebar: said on the document, for the sidebar to be drawn as glass. */
export function useUnder(on: boolean): void {
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    if (!on) return undefined;
    root.dataset.homeUnder = '';
    return () => { delete root.dataset.homeUnder; };
  }, [on]);
}
