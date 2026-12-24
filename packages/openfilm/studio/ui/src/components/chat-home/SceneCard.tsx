/**
 * The cards of Chat's home: what is made, shown (Shown), over its name and what one will see. A card plays while it is
 * pointed at, and opens its dialog. Those of a kind have that kind's frame on its own page; among others they share one,
 * and say their kind. Films of the Community stand as cards too, for whoever wants one like them.
 */
import * as React from 'react';
import { Clapperboard, Snowflake, TrendingUp } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { usePublicMaker } from '@/lib/community-profiles';
import { wordIn } from '@/lib/community-words';
import { filmEntry, lengthOf, type FilmExample } from '@/lib/film-pages';
import { itemByCid } from '@/lib/library';
import { useSocial } from '@/lib/community-social';
import { pickedFirst, type Scene } from '@/lib/scenes';
import { CardPicture } from '../library/CardPicture';
import { makerShown } from '../library/FilmCard';
import { KindMark } from './Kinds';
import type { Own } from './sample/Sample';
import { Cover, Shown } from './Shown';
import styles from './SceneCard.module.css';

/** The frame's shape: one for cards of every kind together, or a kind's own. */
export type Frame = 'mixed' | 'wide' | 'tall';

/** Opens a card's dialog; `from`: its picture, which the dialog's grows out of. */
export type OpenScene = (scene: Scene, from: HTMLElement | null, look?: string) => void;

/* the pointer resting on a card a moment, or its having the focus, plays it */
const REST_MS = 90;
function usePointed() {
  const [pointed, setPointed] = React.useState(false);
  const wait = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(wait.current), []);
  const leave = () => { window.clearTimeout(wait.current); setPointed(false); };
  return { pointed, on: { onPointerEnter: () => { wait.current = window.setTimeout(() => setPointed(true), REST_MS); }, onPointerLeave: leave, onFocus: (event: React.FocusEvent) => { if (event.currentTarget.matches(':focus-visible')) setPointed(true); }, onBlur: leave } };
}
const frameOf = (card: HTMLElement) => card.querySelector<HTMLElement>('[data-frame]');

export function SceneCard({ scene, look, frame = 'mixed', place, why, kind = false, own = [], onOpen }: {
  scene: Scene;
  /** one of its looks, the card being of that */
  look?: string | undefined;
  frame?: Frame;
  /** where it stands among the most wanted, and why */
  place?: number | undefined; why?: 'season' | 'rising' | 'always' | undefined;
  /** its kind said on it, among cards of others */
  kind?: boolean;
  /** the person's pictures, to show it of */
  own?: readonly Own[] | undefined; onOpen: OpenScene;
}) {
  const t = useT();
  const language = useLanguage();
  const { pointed, on } = usePointed();
  const [name = '', gist = ''] = scene.words[language] ?? scene.words.en ?? [];
  const title = look ? t(`chatPick.${scene.look!}_${look}`) : name;
  const item = scene.template ? itemByCid(`template/${scene.template}`) : null;
  const first = pickedFirst(scene, language);
  /* what is made of many is not shown of one again and again */
  const mine = own.length >= Math.min(3, scene.shows.slice(1).filter((name) => !name.endsWith('-cut')).length) ? own : undefined;
  return (
    <button type="button" className={styles.card} onClick={(event) => onOpen(scene, frameOf(event.currentTarget), look)} {...on} data-scene-card={scene.id} data-scene-look={look} data-shape={frame}>
      <span className={styles.frame} data-frame="">
        {/* one that is of every look shows them all until one is picked */}
        <Shown scene={scene} look={look ?? (scene.spread ? undefined : scene.look && first[scene.look])} picks={first} own={mine} playing={pointed} />
        {why && why !== 'always' ? <span className={styles.why} data-why={why}>{why === 'season' ? <Snowflake strokeWidth={2.2} aria-hidden /> : <TrendingUp strokeWidth={2.4} aria-hidden />}{t(`chatHome.why_${why}`)}</span> : null}
        {item?.slots ? <span className={styles.holds}>{t('chatHome.holds').replace('{n}', String(item.slots))}{item.durationMs ? <><i />{t('chatHome.seconds').replace('{n}', String(Math.round(item.durationMs / 1000)))}</> : null}</span> : null}
      </span>
      <span className={styles.words}>
        {place ? <em data-first={place <= 3 || undefined}>{place}</em> : null}
        <span><b>{title}</b>{gist && !look ? <small>{gist}</small> : null}{kind ? <KindMark kind={scene.kind} named /> : null}</span>
      </span>
    </button>
  );
}

/** A film of the Community: its preview plays, and how many made one like it is said once someone has. */
export function FilmCard({ film, onOpen }: { film: FilmExample; onOpen: (film: FilmExample, from: HTMLElement | null) => void }) {
  const t = useT();
  const language = useLanguage();
  const { pointed, on } = usePointed();
  const [failed, setFailed] = React.useState<string | null>(null);
  const profile = usePublicMaker(film.owner ?? '');
  const entry = filmEntry(film);
  const remixes = useSocial().counts[entry ?? '']?.remixes ?? 0;
  const poster = film.picture ?? film.poster, length = lengthOf(film.duration);
  return (
    <button type="button" className={styles.card} data-shape="wide" onClick={(event) => onOpen(film, frameOf(event.currentTarget))} {...on} data-remake-film={film.id}>
      <span className={styles.frame} data-frame="">
        <Cover film={film.video ?? null} playing={pointed}>
          {poster && poster !== failed ? <CardPicture src={poster} direct={film.pictureAt} look={film.look} onFailed={() => setFailed(poster)} /> : <Clapperboard className={styles.none} strokeWidth={1.5} aria-hidden />}
        </Cover>
        {length ? <span className={styles.holds}>{length}</span> : null}
      </span>
      <span className={styles.words}><span>
        <b data-one="">{wordIn(film.words, 'title', language, film.title)}</b>
        <small data-one="">{[film.owner ? makerShown(film.owner, profile?.displayName) : '', remixes ? t('chatHome.remade').replace('{n}', remixes.toLocaleString(language)) : ''].filter(Boolean).join(' · ')}</small>
      </span></span>
    </button>
  );
}

/** Where a card will be, while what is in it is fetched. */
export const CardToCome = ({ frame = 'wide' }: { frame?: Frame }) => <span className={styles.card} data-shape={frame} data-to-come="" aria-hidden><span className={styles.frame} /><span className={styles.words}><span><b /><small /></span></span></span>;
