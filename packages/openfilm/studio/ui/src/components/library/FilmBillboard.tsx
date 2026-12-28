/**
 * The top of the Community's Films (library/FilmsPage), as a cinema's billboard (River, 2026-12-06, choosing it of
 * three: "用C"): one of the week's most liked across the page's width, playing without sound behind its words (that, its name,
 * what it is, whose, its sort, length and likes, how many made their own), 做同款 and 观看; the others small at its
 * right foot. It plays from its stream (hls.js), at the size the billboard shows, not the card's small preview (River,
 * 2026-12-06: "这顶部卡片的视频太糊了"): 12 seconds from a fifth of the way in, where its preview is cut, once, then the
 * next fades in over it ("为什么一个视频轮播了好几遍"). A film with no stream plays its preview once; one with neither
 * stays 10 seconds. Nothing moves on while the pointer or focus is on it, and nothing plays or moves on when the person
 * asks for less motion, the window is put away or the billboard is scrolled out of sight.
 */
import * as React from 'react';
import { CopyPlus, Play } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useSocial } from '@/lib/community-social';
import { usePublicMaker } from '@/lib/community-profiles';
import { wordIn } from '@/lib/community-words';
import { openExample } from '@/lib/plugins-window';
import { withoutTags } from '@/lib/film-tags';
import { filmEntry, lengthOf, useFilmKind, type FilmExample } from '@/lib/film-pages';
import { lastSpeed, rememberSpeed, waitedPicture } from '@/lib/film-stream';
import { MakerMark } from './CommunityHome';
import { MakerPicture, compactCount } from './WorkPage';
import { makerShown } from './FilmCard';
import { CardPicture } from './CardPicture';
import styles from './FilmBillboard.module.css';

/* how much of a film's stream it plays, from where its preview is cut (community-playback.mjs: a fifth of the way in) */
const SHOW_S = 12;
/* how long a film stays that has only its preview, or nothing to play */
const DWELL_MS = 10_000;
/* how long the one before stays under the next while it fades in */
const FADE_MS = 700;
const lessMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function FilmBillboard({ label, films, onRemix }: { /** what its films are: the week's most liked */ label: string; films: readonly FilmExample[]; onRemix: (film: FilmExample) => void }) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const kindOf = useFilmKind();
  const box = React.useRef<HTMLElement>(null);
  const [at, setAt] = React.useState(0);
  const [held, setHeld] = React.useState(false);
  const [seen, setSeen] = React.useState(true);
  const [away, setAway] = React.useState(() => typeof document !== 'undefined' && document.hidden);
  const [playing, setPlaying] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const still = React.useMemo(lessMotion, []);
  const film = films[Math.min(at, films.length - 1)];
  /* the next pick, once for each film shown (a video tells its time many times past the end of its stretch) */
  const turned = React.useRef<string | null>(null);
  const next = React.useCallback(() => {
    if (turned.current === film?.id) return;
    turned.current = film?.id ?? null;
    setAt((n) => (n + 1) % Math.max(1, films.length));
  }, [films.length, film?.id]);
  /* another film, or other picks: from its start */
  const since = React.useRef(0);
  React.useEffect(() => { setPlaying(false); setProgress(0); since.current = Date.now(); }, [film?.id]);
  /* the pictures shown: the one before under the one now while it fades in */
  const [layers, setLayers] = React.useState<string[]>(() => (film ? [film.id] : []));
  React.useEffect(() => {
    if (!film) return undefined;
    setLayers((now) => (now[now.length - 1] === film.id ? now : [...now.filter((id) => id !== film.id), film.id]));
    const done = window.setTimeout(() => setLayers([film.id]), FADE_MS);
    return () => window.clearTimeout(done);
  }, [film?.id]);
  React.useEffect(() => { if (at >= films.length) setAt(0); }, [at, films.length]);

  /* in sight, and the window shown: only then does it play */
  React.useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const watch = new IntersectionObserver(([entry]) => setSeen(Boolean(entry?.isIntersecting)), { threshold: 0.25 });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  React.useEffect(() => {
    const changed = () => setAway(document.hidden);
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);
  const live = seen && !away && !still;
  const moving = live && !held && films.length > 1;

  /* what it plays: its stream, else its preview, unless it could not be played */
  const [failed, setFailed] = React.useState<readonly string[]>([]);
  const stream = !still && film?.playback?.master && !failed.includes(film.playback.master) ? film.playback.master : null;
  const clip = !still && !stream && film?.video && !failed.includes(film.video) ? film.video : null;
  const fail = (src: string) => setFailed((was) => [...was, src]);
  const from = stream && film?.duration && film.duration > 10 ? Math.round(film.duration * 2) / 10 : 0;
  /* its preview played through: the rest of its stay still */
  const [ended, setEnded] = React.useState(false);
  React.useEffect(() => { setEnded(false); }, [film?.id]);
  React.useEffect(() => {
    if (!moving || stream || (clip && !ended)) return undefined;
    const wait = window.setTimeout(next, Math.max(0, DWELL_MS - (Date.now() - since.current)));
    return () => window.clearTimeout(wait);
  }, [moving, stream, clip, ended, next, film?.id]);
  /* a stream that will not start or stalls: no longer than its stretch and a stay */
  React.useEffect(() => {
    if (!moving || !stream) return undefined;
    const wait = window.setTimeout(next, Math.max(0, SHOW_S * 1000 + DWELL_MS - (Date.now() - since.current)));
    return () => window.clearTimeout(wait);
  }, [moving, stream, next, film?.id]);

  /* the film's video, drawn a moment after it is chosen (once its picture is a layer): held as state, so its stream is
     attached when it is there */
  const [v, setVideo] = React.useState<HTMLVideoElement | null>(null);
  const liveRef = React.useRef(live);
  liveRef.current = live;
  /* its stream, by hls.js, from `from`, at the size that covers the billboard (no more is held than it plays) */
  React.useEffect(() => {
    if (!stream || !v) return undefined;
    let gone = false;
    let hls: import('hls.js').default | null = null;
    void import('hls.js').then(({ default: Hls }) => {
      if (gone) return;
      if (!Hls.isSupported()) { fail(stream); return; }
      const carried = lastSpeed();
      const h = new Hls({ capLevelToPlayerSize: true, startPosition: from, maxBufferLength: SHOW_S, maxMaxBufferLength: SHOW_S + 6, ...(carried ? { abrEwmaDefaultEstimate: carried } : {}) });
      hls = h;
      h.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        const need = (box.current?.clientWidth ?? 1280) * (window.devicePixelRatio || 1);
        /* the size that covers it, no larger than the connection carried last (lib/film-stream): a slow one starts
           smaller and plays, rather than waiting on 1080p pieces */
        const sizes = data.levels.map((level, i) => ({ i, w: level.width, bits: level.bitrate })).sort((a, b) => a.w - b.w);
        const carriedSizes = carried ? sizes.filter((l) => l.bits <= carried) : sizes;
        const among = carriedSizes.length ? carriedSizes : sizes.slice(0, 1);
        const size = among.find((l) => l.w >= need) ?? among[among.length - 1];
        if (size) h.startLevel = size.i;
        if (liveRef.current) void v.play().catch(() => {});
      });
      /* how fast its pieces came, kept for the films opened from here (their first size) */
      h.on(Hls.Events.FRAG_LOADED, (_e, data) => {
        if (data.frag.sn === 'initSegment') return;
        rememberSpeed(data.frag.stats.loaded, data.frag.stats.loading.end - data.frag.stats.loading.start);
      });
      h.on(Hls.Events.ERROR, (_e, data) => { if (data.fatal) fail(stream); });
      h.loadSource(stream);
      h.attachMedia(v);
    }, () => fail(stream));
    return () => { gone = true; hls?.destroy(); };
  }, [stream, from, v]);
  React.useEffect(() => {
    if (!v) return;
    if (live) void v.play().catch(() => {});
    else v.pause();
  }, [live, v]);

  if (!film) return null;
  const entry = filmEntry(film);
  const counts = entry ? social.counts[entry] : undefined;
  const kind = kindOf(film);
  const length = lengthOf(film.duration);
  const title = wordIn(film.words, 'title', language, film.title);
  const about = film.description ? withoutTags(wordIn(film.words, 'description', language, film.description)) : '';
  return (
    <section ref={box} className={styles.bill} aria-roledescription="carousel" aria-label={label} data-film-billboard=""
      onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false); }}>
      {layers.map((id) => films.find((f) => f.id === id)).map((f) => (f ? (
        <button key={f.id} type="button" className={styles.picture} data-now={f.id === film.id || undefined} onClick={() => openExample(f.id)}
          aria-label={wordIn(f.words, 'title', language, f.title)} tabIndex={-1} data-film-billboard-picture="">
          {(f.picture ?? f.poster) ? <CardPicture src={(f.picture ?? f.poster)!} direct={f.pictureAt} look={f.look} lazy={false} /> : null}
          {f.id === film.id && (stream || clip) ? (
            <video ref={setVideo} src={clip ?? undefined} muted playsInline autoPlay={live && Boolean(clip)} data-on={playing || undefined}
              onPlaying={() => setPlaying(true)}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (clip) { if (v.duration) setProgress(v.currentTime / v.duration); return; }
                const played = v.currentTime - from;
                setProgress(Math.max(0, Math.min(1, played / SHOW_S)));
                if (moving && played >= SHOW_S) next();
              }}
              onEnded={() => { if (clip) setEnded(true); else if (moving) next(); }}
              onError={() => fail((stream ?? clip)!)} />
          ) : null}
        </button>
      ) : null))}
      <div className={styles.shade} aria-hidden />
      <div className={styles.words}>
        <span className={styles.pick}>{label}</span>
        <button type="button" className={styles.title} onClick={() => openExample(film.id)}>{title}</button>
        {about ? <p className={styles.about}>{about}</p> : null}
        <p className={styles.meta}>
          {film.owner ? <Maker owner={film.owner} /> : null}
          {[kind, length, counts?.likes ? `♡ ${compactCount(counts.likes, language)}` : null, !film.videoOnly && counts?.remixes ? t('film.remixes').replace('{n}', counts.remixes.toLocaleString(language)) : null]
            .filter((w): w is string => Boolean(w)).map((w) => <span key={w}>{w}</span>)}
        </p>
        <span className={styles.acts}>
          {!film.videoOnly && film.remixable !== false ? <button type="button" className={styles.remix} onClick={() => onRemix(film)} title={t('film.remixHow')} data-film-remix=""><CopyPlus size={16} aria-hidden />{t('film.remix')}</button> : null}
          <button type="button" className={styles.watch} onClick={() => openExample(film.id)}><Play size={15} fill="currentColor" aria-hidden />{t('film.watch')}</button>
        </span>
      </div>
      {films.length > 1 ? (
        <div className={styles.picks} role="tablist" aria-label={label}>
          {films.map((f, i) => (
            <button key={f.id} type="button" role="tab" aria-selected={i === at} className={styles.thumb} onClick={() => setAt(i)}
              title={wordIn(f.words, 'title', language, f.title)} data-film-billboard-pick={f.id}>
              {(f.picture ?? f.poster) ? <img src={(f.picture ?? f.poster)!} alt="" draggable={false}
                onError={(e) => { const waited = waitedPicture(e.currentTarget.getAttribute('src') ?? ''); if (waited) e.currentTarget.src = waited; }} /> : null}
              {i === at && (stream || clip) ? <i style={{ width: `${progress * 100}%` }} aria-hidden /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** Whose it is: their picture and name, in the billboard's light words. */
function Maker({ owner }: { owner: string }) {
  const profile = usePublicMaker(owner);
  return (
    <span className={styles.maker}>
      <MakerPicture name={owner} size={20} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={20} />} />
      <b>{makerShown(owner, profile?.displayName)}</b>
    </span>
  );
}
