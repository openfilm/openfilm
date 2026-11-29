/**
 * A film of the Community, as every place lists one (the Community's first page, Films, a maker's page, what a search
 * finds), as the video sites list theirs: its picture 16:9 with its length in the corner, playing its preview without
 * sound while pointed at (one that has none grows a little), then its name in at most two lines, whose it is, its sort,
 * and how many like it (none said while nobody does). Also its row in the column beside a film (`FilmRow`) and the
 * one the Films place puts first, large (`FilmFeature`).
 */
import * as React from 'react';
import { Clapperboard, CopyPlus, Heart, Play, VolumeX } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm, makerName } from '@/lib/library';
import { useSocial } from '@/lib/community-social';
import { usePublicMaker } from '@/lib/community-profiles';
import { wordIn } from '@/lib/community-words';
import { openExample } from '@/lib/plugins-window';
import { filmEntry, lengthOf, spokenMark, spokenName, useFilmKind, type FilmExample } from '@/lib/film-pages';
import { MakerMark } from './CommunityHome';
import { MakerPicture, compactCount } from './WorkPage';
import { CardPicture } from './CardPicture';
import styles from './FilmCard.module.css';

/** Whose it is: their picture and name (the verified tick is on profiles only). */
export function FilmBy({ owner, size = 18 }: { owner: string | undefined; size?: number }) {
  const profile = usePublicMaker(owner ?? '');
  if (!owner) return null;
  const official = byOpenFilm(owner);
  return (
    <span className={styles.by}>
      <MakerPicture name={owner} size={size} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={size} />} />
      <span className={styles.byName}>{profile?.displayName || (official ? 'OpenFilm' : makerName(owner))}</span>
    </span>
  );
}

/** How many like it, its heart filled when the person does; nothing while nobody does. */
function Likes({ film }: { film: FilmExample }) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const entry = filmEntry(film);
  const likes = entry ? social.counts[entry]?.likes ?? 0 : 0;
  if (!likes) return null;
  const liked = entry ? social.liked.has(entry) : false;
  return (
    <span className={styles.likes} data-on={liked || undefined} title={t('communityHome.statLikesTip').replace('{n}', likes.toLocaleString(language))}>
      <Heart size={12.5} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />{compactCount(likes, language)}
    </span>
  );
}

/**
 * Its picture: the poster, and its preview playing without sound once the pointer has rested on it a moment, a thin
 * line at the foot showing how far it is; its length in the corner.
 */
function Cover({ film, pointed, radius }: { film: FilmExample; pointed: boolean; radius?: number }) {
  const t = useT();
  const [failed, setFailed] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  React.useEffect(() => {
    if (!pointed || !film.video) { setPlaying(false); setProgress(0); return undefined; }
    const wait = window.setTimeout(() => setPlaying(true), 350);
    return () => window.clearTimeout(wait);
  }, [pointed, film.video]);
  const length = lengthOf(film.duration);
  /* what is spoken in it, when that is not the person's language */
  const language = useLanguage();
  const spoken = spokenMark(film.spoken, language);
  return (
    <span className={styles.cover} data-previewing={playing || undefined} style={radius ? { borderRadius: radius } : undefined}>
      {(film.picture ?? film.poster) && !failed ? <CardPicture src={(film.picture ?? film.poster)!} look={film.look} onFailed={() => setFailed(true)} />
        : <span className={styles.placeholder}><Clapperboard size={24} strokeWidth={1.5} aria-hidden /></span>}
      {playing && film.video ? (
        <>
          <video src={film.video} autoPlay muted loop playsInline onTimeUpdate={(e) => { const v = e.currentTarget; if (v.duration) setProgress(v.currentTime / v.duration); }} />
          <span className={styles.muted} title={t('film.mutedPreview')}><VolumeX size={13} aria-hidden /></span>
          <span className={styles.progress} aria-hidden><i style={{ width: `${progress * 100}%` }} /></span>
        </>
      ) : null}
      {spoken ? <span className={styles.spoken} title={spokenName(film.spoken, language) ?? undefined} data-film-spoken={film.spoken}>{spoken}</span> : null}
      {length ? <span className={styles.length}>{length}</span> : null}
    </span>
  );
}

/** A film on a shelf or in a grid. Pressed: its page. */
export function FilmCard({ film }: { film: FilmExample }) {
  const language = useLanguage();
  const kind = useFilmKind()(film.category);
  const [pointed, setPointed] = React.useState(false);
  const title = wordIn(film.words, 'title', language, film.title);
  return (
    <button type="button" className={styles.card} onClick={() => openExample(film.id)} onPointerEnter={() => setPointed(true)} onPointerLeave={() => setPointed(false)}
      onFocus={() => setPointed(true)} onBlur={() => setPointed(false)} title={film.description || undefined} data-community-example={film.id} data-film-card={film.id}>
      <Cover film={film} pointed={pointed} />
      <span className={styles.title}>{title}</span>
      <span className={styles.meta}>
        <FilmBy owner={film.owner} />
        {kind ? <><span className={styles.dot} aria-hidden>·</span><span className={styles.kind}>{kind}</span></> : null}
        <Likes film={film} />
      </span>
    </button>
  );
}

/** A film in the column beside another's page: its small picture at the left, its name, whose, its sort and likes. */
export function FilmRow({ film, onOpen }: { film: FilmExample; onOpen?: () => void }) {
  const language = useLanguage();
  const kind = useFilmKind()(film.category);
  const [pointed, setPointed] = React.useState(false);
  return (
    <button type="button" className={styles.row} onClick={onOpen ?? (() => openExample(film.id))} onPointerEnter={() => setPointed(true)} onPointerLeave={() => setPointed(false)} data-film-row={film.id}>
      <Cover film={film} pointed={pointed} radius={8} />
      <span className={styles.rowWords}>
        <span className={styles.rowTitle}>{wordIn(film.words, 'title', language, film.title)}</span>
        <span className={styles.rowBy}><FilmBy owner={film.owner} size={16} /></span>
        <span className={styles.rowMeta}>{kind ? <span>{kind}</span> : null}<Likes film={film} /></span>
      </span>
    </button>
  );
}

/** The film the Films place puts first: large, its preview playing without sound, its words and 做同款 beside it. */
export function FilmFeature({ film, onRemix }: { film: FilmExample; onRemix: () => void }) {
  const t = useT();
  const language = useLanguage();
  const kind = useFilmKind()(film.category);
  const length = lengthOf(film.duration);
  return (
    <section className={styles.feature} data-film-feature={film.id} aria-label={t('film.pick')}>
      <button type="button" className={styles.featureCover} onClick={() => openExample(film.id)} aria-label={film.title}>
        <Cover film={film} pointed radius={16} />
      </button>
      <div className={styles.featureWords}>
        <span className={styles.pick}>{t('film.pick')}</span>
        <button type="button" className={styles.featureTitle} onClick={() => openExample(film.id)}>{wordIn(film.words, 'title', language, film.title)}</button>
        {film.description ? <p className={styles.featureAbout}>{wordIn(film.words, 'description', language, film.description)}</p> : null}
        <span className={`${styles.meta} ${styles.featureMeta}`}>
          <FilmBy owner={film.owner} size={20} />
          {kind ? <><span className={styles.dot} aria-hidden>·</span><span>{kind}</span></> : null}
          {length ? <><span className={styles.dot} aria-hidden>·</span><span>{length}</span></> : null}
          <Likes film={film} />
        </span>
        <span className={styles.featureActs}>
          <button type="button" className={styles.remix} onClick={onRemix} title={t('film.remixHow')} data-film-remix=""><CopyPlus size={16} aria-hidden />{t('film.remix')}</button>
          <button type="button" className={styles.watch} onClick={() => openExample(film.id)}><Play size={15} fill="currentColor" aria-hidden />{t('film.watch')}</button>
        </span>
      </div>
    </section>
  );
}
