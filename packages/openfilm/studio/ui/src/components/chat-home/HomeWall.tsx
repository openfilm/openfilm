/** What stands behind Chat's home (lib/home-page `wall`): soft light, a picture the app brings, the person's own, or a colour. */
import { isLight, type HomeLook, type Picture } from '@/lib/home-page';
import type { HomePhoto } from '@/lib/home-photo';
import forest from './walls/forest.webp';
import hills from './walls/hills.webp';
import road from './walls/road.webp';
import sea from './walls/sea.webp';
import styles from './Home.module.css';

export const WALL_URLS: Readonly<Record<Picture, string>> = { hills, sea, forest, road };
const pictureOf = (wall: HomeLook['wall'], photo: HomePhoto | null | undefined): string | undefined => (wall === 'own' ? photo?.url : WALL_URLS[wall as Picture]);

export function HomeWall({ look, photo, veil }: { look: HomeLook; photo: HomePhoto | null | undefined; veil: string }) {
  const picture = pictureOf(look.wall, photo), out = look.blur * 2;
  return (
    <div className={styles.wall} style={look.wall === 'colour' ? { background: look.colour } : undefined} aria-hidden data-home-wall={look.wall}>
      {isLight(look.wall) ? <span key={look.wall} className={styles.light} data-light={look.wall} /> : null}
      {picture ? <img key={picture} src={picture} alt="" draggable={false} style={look.blur ? { inset: -out, width: `calc(100% + ${out * 2}px)`, height: `calc(100% + ${out * 2}px)`, filter: `blur(${look.blur}px)` } : undefined} /> : null}
      {picture ? <i style={{ background: veil }} /> : null}
      {picture || isLight(look.wall) ? <i data-grain="" /> : null}
    </div>
  );
}
