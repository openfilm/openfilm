/**
 * A film of the Community, as every place lists one (the Community's first page, Films, a maker's page, what a search
 * finds): its picture 16:9 with its length in the corner, playing its preview without sound while pointed at (one that
 * has none grows a little), then its name in at most two lines, whose it is (not on its maker's own page), its sort,
 * its play count and likes. River twice chose this card over another layout
 * (2026-12-05 and 2026-12-06: the new card was worse than the old; bring the old one back). Also its row in the column beside a
 * film (`FilmRow`): its name, whose, how often played and when.
 */
import * as React from 'react';
import { Clapperboard, CopyPlus, Heart, Play, VolumeX } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { publicationDay } from '@/lib/community-date';
import { byOpenFilm, makerName } from '@/lib/library';
import { commentsApi, useSocial } from '@/lib/community-social';
import { usePublicMaker } from '@/lib/community-profiles';
import { wordIn } from '@/lib/community-words';
import { openExample } from '@/lib/plugins-window';
import { canRemix, filmEntry, lengthOf, readFilmReadme, spokenMark, spokenName, useFilmKind, type FilmExample } from '@/lib/film-pages';
import { preconnect, warmStream } from '@/lib/film-stream';
import { MakerMark } from './CommunityHome';
import { MakerPicture, compactCount } from './WorkPage';
import { CardPicture } from './CardPicture';
import styles from './FilmCard.module.css';

/** Whose it is: their picture and name (the verified tick is on profiles only). */
function FilmBy({ owner, size = 18 }: { owner: string; size?: number }) {
  const profile = usePublicMaker(owner);
  return (
    <span className={styles.by}>
      <MakerPicture name={owner} size={size} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={size} />} />
      <span className={styles.byName}>{makerShown(owner, profile?.displayName)}</span>
    </span>
  );
}

/** The play count and likes share the film page's live numbers. Keep the full counts on hover. */
function FilmCounts({ film }: { film: FilmExample }) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const entry = filmEntry(film);
  const counts = entry ? social.counts[entry] : undefined;
  const likes = counts?.likes ?? 0;
  const plays = counts?.views;
  if (plays == null && !likes) return null;
  const liked = entry ? social.liked.has(entry) : false;
  const label = plays != null ? t('film.viewCount').replace('{n}', plays.toLocaleString(language)) : undefined;
  return (
    <span className={styles.counts}>
      {plays != null ? <span className={styles.count} data-film-views="" title={label} aria-label={label} role="img">
        <Play size={12.5} strokeWidth={2} aria-hidden />{compactCount(plays, language)}
      </span> : null}
      {likes ? <span className={styles.count} data-on={liked || undefined} title={t('communityHome.statLikesTip').replace('{n}', likes.toLocaleString(language))}>
        <Heart size={12.5} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />{compactCount(likes, language)}
      </span> : null}
    </span>
  );
}

/** Its maker's name, as Community pages name them. */
export function makerShown(owner: string, displayName: string | undefined): string {
  return displayName || (byOpenFilm(owner) ? 'OpenFilm' : makerName(owner));
}

/** Show the publication date first in the narrow sidebar, then plays. Fall back to the film's category. */
function useSeen(film: FilmExample): string[] {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const kind = useFilmKind()(film.category);
  const entry = filmEntry(film);
  const views = entry ? social.counts[entry]?.views : undefined;
  const said = [publicationDay(film.at, language), views != null ? t('film.viewCount').replace('{n}', compactCount(views, language)) : null].filter((w): w is string => Boolean(w));
  return said.length ? said : kind ? [kind] : [];
}

/**
 * Its picture: the poster, and its preview playing without sound once the pointer has rested on it a moment, a thin
 * line at the foot showing how far it is; its length in the corner.
 */
function Cover({ film, pointed, radius }: { film: FilmExample; pointed: boolean; radius?: number }) {
  const t = useT();
  const poster = film.picture ?? film.poster;
  const [failed, setFailed] = React.useState<string | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  React.useEffect(() => {
    if (!pointed || !film.video) { setPlaying(false); setProgress(0); return undefined; }
    /* resting a moment: its preview plays, and the first piece of the film itself is read ahead (lib/film-stream) */
    const wait = window.setTimeout(() => { setPlaying(true); warmStream(film.playback?.master, true); }, 350);
    return () => window.clearTimeout(wait);
  }, [pointed, film.video, film.playback?.master]);
  const length = lengthOf(film.duration);
  /* what is spoken in it, when that is not the person's language */
  const language = useLanguage();
  const spoken = spokenMark(film.spoken, language);
  return (
    <span className={styles.cover} data-previewing={playing || undefined} style={radius ? { borderRadius: radius } : undefined}>
      {poster && failed !== poster ? <CardPicture src={poster} direct={film.pictureAt} look={film.look} onFailed={() => setFailed(poster)} />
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

/** Its picture alone, as small lists show it (a collection's, library/FilmCollections): the poster and its length. */
export function FilmThumb({ film, radius = 8 }: { film: FilmExample; radius?: number }) {
  return <Cover film={film} pointed={false} radius={radius} />;
}

/* a film the pointer rests on: its comments read ahead (unless read in the last half minute), and once it rests a
   moment its 说明 (lib/film-pages readFilmReadme) and the start of its stream (lib/film-stream: the connection at once,
   then its playlists), so its page opens with them and plays at once */
let resting: number | undefined;
function readAhead(film: FilmExample, language: string) {
  const entry = filmEntry(film);
  if (entry) commentsApi.readAhead(entry);
  preconnect(film.playback?.master);
  window.clearTimeout(resting);
  resting = window.setTimeout(() => {
    if (!film.videoOnly) void readFilmReadme(film.id, language).catch(() => {});
    warmStream(film.playback?.master);
  }, 120);
}
/* the pointer gone, or the film opened: what was to be read once it rested is not (its page asks for what it needs,
   and a preview read now would share the connection with the film's start) */
const passedBy = () => window.clearTimeout(resting);

/**
 * A film on a shelf or in a grid. Pressed: its page. `own`: on its maker's page, where whose it is goes without saying.
 * `onRemix`: 做同款 on its picture while it is pointed at or reached by the keyboard, a button of its own over the card's.
 */
export function FilmCard({ film, own = false, onRemix }: { film: FilmExample; own?: boolean; onRemix?: (film: FilmExample) => void }) {
  const t = useT();
  const language = useLanguage();
  const kind = useFilmKind()(film.category);
  const [pointed, setPointed] = React.useState(false);
  const owner = own ? '' : film.owner ?? '';
  const title = wordIn(film.words, 'title', language, film.title);
  return (
    <div className={styles.box} onPointerEnter={() => { setPointed(true); readAhead(film, language); }} onPointerLeave={() => { setPointed(false); passedBy(); }}
      onFocus={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) { setPointed(true); readAhead(film, language); } }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPointed(false); }}>
      <button type="button" className={styles.card} onClick={() => { passedBy(); openExample(film.id); }} title={film.description || undefined} data-community-example={film.id} data-film-card={film.id}>
        <Cover film={film} pointed={pointed} />
        <span className={styles.title}>{title}</span>
        <span className={styles.meta}>
          {owner ? <FilmBy owner={owner} /> : null}
          {kind ? <>{owner ? <span className={styles.dot} aria-hidden>·</span> : null}<span className={styles.kind}>{kind}</span></> : null}
          <FilmCounts film={film} />
        </span>
      </button>
      {onRemix && canRemix(film) ? (
        <span className={styles.over}>
          <button type="button" className={styles.remix} aria-label={`${t('film.remix')} ${title}`} title={t('film.remixHow')} onClick={() => { passedBy(); onRemix(film); }} data-film-remix={film.id}>
            <CopyPlus size={15} aria-hidden />{t('film.remix')}
          </button>
        </span>
      ) : null}
    </div>
  );
}

/** A film in the column beside another's page: its small picture at the left, its name, whose, how often played and when. */
export function FilmRow({ film, onOpen }: { film: FilmExample; onOpen?: () => void }) {
  const language = useLanguage();
  const [pointed, setPointed] = React.useState(false);
  const owner = film.owner ?? '';
  const profile = usePublicMaker(owner);
  const seen = useSeen(film);
  return (
    <button type="button" className={styles.row} onClick={() => { passedBy(); (onOpen ?? (() => openExample(film.id)))(); }} onPointerEnter={() => { setPointed(true); readAhead(film, language); }} onPointerLeave={() => { setPointed(false); passedBy(); }} data-film-row={film.id}>
      <Cover film={film} pointed={pointed} radius={8} />
      <span className={styles.rowWords}>
        <span className={styles.rowTitle}>{wordIn(film.words, 'title', language, film.title)}</span>
        {owner ? <span className={styles.rowBy}>{makerShown(owner, profile?.displayName)}</span> : null}
        {seen.length ? <span className={styles.rowMeta}>{seen.join(' · ')}</span> : null}
      </span>
    </button>
  );
}
