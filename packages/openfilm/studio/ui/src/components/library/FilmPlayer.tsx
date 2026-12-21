/**
 * A film of the Community played on its page (library/FilmPage), as the big video sites play theirs (YouTube's, Bilibili's
 * watch pages): the picture filling its 16:9 box, one of another shape in the middle on black as YouTube shows it (River,
 * 2026-12-10: its own poster blurred behind it gave its two sides different colours, "完全按照一样的设计"), the
 * controls over its foot while the pointer moves or it is paused: the bar cut into its chapters (the chapter and time
 * under the pointer said over it; pressed or dragged, it goes there), play, the next chapter, the sound, the time, the
 * chapter playing (its list), and at the right, each said in words and a menu above it as Bilibili's, its size (quality) and
 * its speed, then full screen (River, 2026-12-06: a toolbar as YouTube's); going round and playing as the page opens
 * are in the menu a right press opens, as YouTube's. It plays the video as it is, its picture and its sound, and
 * nothing over it: a film's captions are those drawn in its picture by its export, no switch for them (River,
 * 2026-12-10: "cut the captions button from the Community player: what a person exports is a video file, it is what
 * was exported"); a stream that names subtitles
 * (a film shared before, with them beside it) is played without them.
 * A film being published (`simple`, its page's card) has fewer, as YouTube Studio's player: play, the sound, the time,
 * then a gear whose menu holds its size and speed, each with what it is at beside it and its choices a step in, and full
 * screen (River, 2026-12-11, of that card's buttons crowding each other: "just take YouTube's buttons; full screen can keep
 * our own style", and of the Community's own player: "leave the Community's player alone").
 * Space or K plays and pauses, ← → go 5 seconds, J L 10, F is full screen, M the sound, 0–9 a tenth of the way each.
 * It stops when the window is put away. With no video, its poster and what `empty` says.
 *
 * A film the Community streams (`src` an HLS playlist, `.m3u8`) is played by hls.js (loaded when one is), which picks
 * the size the connection carries piece by piece, starting at the one it carried last (lib/film-stream); its size menu
 * says the size playing and lets one be held. With its frames (`frames`), the bar's pointer shows the frame at that
 * moment.
 */
import * as React from 'react';
import { Loader2, Maximize, Minimize, Pause, Play, RotateCcw, Settings, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useT } from '@/i18n';
import { timeOf, type FilmChapter, type FilmFrames } from '@/lib/film-pages';
import { rememberSpeed, streamConfig, warmPicture, warmStream } from '@/lib/film-stream';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import styles from './FilmPlayer.module.css';

export interface FilmPlayerHandle {
  /** To `t` seconds, playing from there when `play`. */
  seek(t: number, play?: boolean): void;
  pause(): void;
  /** Where it is, in seconds. */
  time(): number;
}

/* how the person likes to watch, kept for the window's life and on this computer */
type Habits = { volume: number; muted: boolean; rate: number; loop: boolean; autoplay: boolean };
const HABITS_KEY = 'openfilm.filmPlayer';
const habits: Habits = (() => {
  const plain: Habits = { volume: 1, muted: false, rate: 1, loop: false, autoplay: true };
  try { return { ...plain, ...(JSON.parse(localStorage.getItem(HABITS_KEY) ?? '{}') as Partial<Habits>) }; } catch { return plain; }
})();
const keepHabits = (patch: Partial<Habits>) => {
  Object.assign(habits, patch);
  try { localStorage.setItem(HABITS_KEY, JSON.stringify(habits)); } catch { /* kept for this window only */ }
};
/* the speeds, the fastest first as B站's menu lists them */
const RATES = [2, 1.5, 1.25, 1, 0.75, 0.5] as const;
const rateWord = (r: number) => `${Number.isInteger(r) ? r.toFixed(1) : r}x`;
/* a size by its short side (a tall film's 1080P is 1080 wide), as the video sites name theirs */
const sizeWord = (h: number) => `${h}P`;
const IDLE_MS = 2500;
/** A stream's playlist: played by hls.js (or by the browser itself where it can) */
const isStream = (src: string | null) => Boolean(src && /\.m3u8(\?|#|$)/i.test(src));
type HlsLike = import('hls.js').default;

/* a key pressed where words are typed, or on a button or link, is theirs */
const theirs = (target: EventTarget | null) => target instanceof HTMLElement
  && (target.isContentEditable || Boolean(target.closest('input,textarea,select,button,a,[role="button"],[role="textbox"],[role="menu"]')));

/** The film's stretches on the bar: its chapters from start to end, or the whole of it as one. */
function stretchesOf(chapters: readonly FilmChapter[], duration: number): FilmChapter[] {
  if (!duration) return [];
  const sorted = [...chapters].filter((c) => c.to > c.from && c.from < duration).sort((a, b) => a.from - b.from);
  if (!sorted.length) return [{ title: '', from: 0, to: duration }];
  return sorted.map((c, i) => ({ title: c.title, from: i === 0 ? 0 : c.from, to: i === sorted.length - 1 ? duration : sorted[i + 1]!.from }));
}

/**
 * The frame of `frames` nearest moment `t`, as a picture's part (its place in the one picture of them all), drawn
 * `scale` times its size (a chapter's picture on the film's page is drawn larger than the bar's).
 */
export function frameStyle(frames: FilmFrames, t: number, scale = 1): React.CSSProperties {
  const i = Math.max(0, Math.min(frames.count - 1, Math.floor(t / frames.step)));
  const rows = Math.ceil(frames.count / frames.columns);
  const w = frames.width * scale, h = frames.height * scale;
  return {
    width: w, height: h, backgroundImage: `url("${frames.url}")`,
    backgroundSize: `${frames.columns * w}px ${rows * h}px`,
    backgroundPosition: `-${(i % frames.columns) * w}px -${Math.floor(i / frames.columns) * h}px`,
  };
}

export const FilmPlayer = React.forwardRef<FilmPlayerHandle, {
  src: string | null; poster: string | null; duration: number | null; chapters: readonly FilmChapter[];
  /** its name, for those who hear the page read */
  label: string;
  /** what sits at its top left (the film or a board it was made on) */
  top?: React.ReactNode;
  /** said over the poster when there is no video */
  empty?: React.ReactNode;
  /** told each time another chapter starts playing (null: it has none) */
  onChapter?: (chapter: FilmChapter | null) => void;
  /** its frames in one picture, for the bar's pointer */
  frames?: FilmFrames | undefined;
  /**
   * never starts by itself, whatever the person's habit (Publish: a film being published plays when asked); no big
   * button over it either, its bar's Play is the one, and it is read ahead whole so a press plays it at once (River,
   * 2026-12-10: "the play button is slow to come after a click; cut it, the player has a play button, a click that
   * plays at once is enough")
   */
  still?: boolean | undefined;
  /**
   * told each time the film starts to play, as YouTube counts a view (lib/community-views): its first play, a play
   * after it ended, a loop come round; not a play after a pause, nor a seek
   */
  onStart?: (() => void) | undefined;
  /** told when it stops: paused, ended or gone */
  onStop?: (() => void) | undefined;
  /**
   * the chapter playing, pressed beside the time: its page's list of chapters opened, as YouTube's "In this video"
   * opens beside its player (without it, and in full screen, a menu of them)
   */
  onChapters?: (() => void) | undefined;
  /** told when it has played to its end (not while it goes round by itself): a collection's next film starts (library/FilmCollections) */
  onEnded?: (() => void) | undefined;
  /** the few controls of a film being published: play, the sound, the time, a gear (its size and speed), full screen */
  simple?: boolean | undefined;
}>(function FilmPlayer({ src, poster: posterGiven, duration: given, chapters, label, top, empty, onChapter, frames, still = false, onStart, onStop, onChapters, onEnded, simple = false }, ref) {
  /* a poster that does not load (a film not drawn yet has none) is left out, not drawn as a broken picture */
  const [unloaded, setUnloaded] = React.useState<string | null>(null);
  const poster = posterGiven && posterGiven !== unloaded ? posterGiven : null;
  const t = useT();
  const root = React.useRef<HTMLDivElement>(null);
  const video = React.useRef<HTMLVideoElement>(null);
  const bar = React.useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const [started, setStarted] = React.useState(false);
  const [ended, setEnded] = React.useState(false);
  const [time, setTime] = React.useState(0);
  const [length, setLength] = React.useState(given ?? 0);
  const [waiting, setWaiting] = React.useState(Boolean(src));
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const [volume, setVolume] = React.useState(habits.volume);
  const [muted, setMuted] = React.useState(habits.muted);
  const [rate, setRate] = React.useState(habits.rate);
  const [loop, setLoop] = React.useState(habits.loop);
  const [autoplay, setAutoplay] = React.useState(habits.autoplay);
  const [full, setFull] = React.useState(false);
  const [idle, setIdle] = React.useState(false);
  const [hover, setHover] = React.useState<{ x: number; t: number } | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [menu, setMenu] = React.useState<{ kind: 'quality' | 'speed' | 'settings' | 'chapters' | 'more'; x: number; y: number; top?: number } | null>(null);
  /* a stream: its sizes (by their short side), the one playing, the one held (-1: chosen as it plays) */
  const hls = React.useRef<HlsLike | null>(null);
  const [sizes, setSizes] = React.useState<number[]>([]);
  const [size, setSize] = React.useState(-1);
  const [held, setHeld] = React.useState(-1);
  const stream = isStream(src);
  /* whether its next play starts it (first, or after it ended); where it was last; when the person last moved it */
  const fresh = React.useRef(true);
  const last = React.useRef(0);
  const sought = React.useRef(0);
  React.useEffect(() => { fresh.current = true; last.current = 0; }, [src]);
  React.useEffect(() => {
    const v = video.current;
    setSizes([]); setSize(-1); setHeld(-1);
    if (!stream || !src || !v || failed) return undefined;
    /* the browser plays it itself where it can (Safari); else hls.js, loaded as the first stream is played */
    if (v.canPlayType('application/vnd.apple.mpegurl') && !/Chrome|Electron/.test(navigator.userAgent)) { v.src = src; return undefined; }
    /* its playlists asked for while hls.js loads (they are kept in the browser's cache for it) */
    warmStream(src);
    let gone = false;
    void import('hls.js').then(({ default: Hls }) => {
      if (gone) return;
      if (!Hls.isSupported()) { setFailed(true); return; }
      /* started at the size the connection carried last, no test piece first, a minute held ahead (lib/film-stream) */
      const h = new Hls(streamConfig());
      h.subtitleDisplay = false;
      hls.current = h;
      /* how fast each piece came, kept for the next film's start */
      h.on(Hls.Events.FRAG_LOADED, (_e, data) => {
        if (data.frag.sn === 'initSegment') return;
        const { loading, loaded } = data.frag.stats;
        rememberSpeed(loaded, loading.end - loading.start);
      });
      h.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        h.subtitleTrack = -1;
        setSizes(data.levels.map((level) => Math.min(level.width || level.height, level.height)));
        if (habits.autoplay && !still) void v.play().catch(() => {});
      });
      h.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => setSize(data.level));
      h.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) h.recoverMediaError();
        else { setFailed(true); setWaiting(false); }
      });
      h.loadSource(src);
      h.attachMedia(v);
    }, () => setFailed(true));
    return () => { gone = true; hls.current?.destroy(); hls.current = null; };
  }, [src, stream, attempt, failed]);
  const hold = (level: number) => { const h = hls.current; if (!h) return; h.currentLevel = level; setHeld(level); };

  /* playing: its frames for the bar read ahead, so the first point at the bar shows one */
  React.useEffect(() => { if (started && frames?.url) warmPicture(frames.url); }, [started, frames?.url]);

  /* another film: from its start */
  React.useEffect(() => {
    setPlaying(false); setStarted(false); setEnded(false); setTime(0); setFailed(false); setWaiting(Boolean(src)); setLength(given ?? 0);
  }, [src, given, attempt]);

  const stretches = React.useMemo(() => stretchesOf(chapters, length), [chapters, length]);
  const named = stretches.length > 1 || Boolean(stretches[0]?.title);
  const chapterAt = React.useCallback((at: number) => (named ? stretches.findIndex((s, i) => at >= s.from && (at < s.to || i === stretches.length - 1)) : -1), [named, stretches]);
  const current = chapterAt(time);
  const told = React.useRef(-2);
  React.useEffect(() => { if (told.current !== current) { told.current = current; onChapter?.(current >= 0 ? stretches[current] ?? null : null); } }, [current, onChapter, stretches]);

  /* the clock, smooth while it plays */
  React.useEffect(() => {
    if (!playing) return undefined;
    let frame = 0;
    const tick = () => { const v = video.current; if (v) setTime(v.currentTime); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const play = React.useCallback(() => { const v = video.current; if (v) void v.play().catch(() => {}); }, []);
  const pause = React.useCallback(() => { video.current?.pause(); }, []);
  const toggle = React.useCallback(() => { const v = video.current; if (!v) return; if (v.paused || v.ended) play(); else pause(); }, [play, pause]);
  const seek = React.useCallback((at: number, andPlay = false) => {
    const v = video.current;
    if (!v) return;
    const end = Number.isFinite(v.duration) ? v.duration : length;
    sought.current = Date.now();
    v.currentTime = Math.max(0, Math.min(end || at, at));
    setTime(v.currentTime);
    setEnded(false);
    if (andPlay) play();
  }, [length, play]);
  React.useImperativeHandle(ref, () => ({ seek, pause, time: () => video.current?.currentTime ?? 0 }), [seek, pause]);

  const fullscreen = React.useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void root.current?.requestFullscreen().catch(() => {});
  }, []);
  React.useEffect(() => {
    const changed = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);

  /* put away (another tab, the window hidden): it stops */
  React.useEffect(() => {
    const away = () => { if (document.hidden) video.current?.pause(); };
    document.addEventListener('visibilitychange', away);
    return () => document.removeEventListener('visibilitychange', away);
  }, []);

  /* the controls go after a while of the pointer still over a playing film, and come back as it moves */
  const idleTimer = React.useRef<number | null>(null);
  const poke = React.useCallback(() => {
    setIdle(false);
    if (idleTimer.current) window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), IDLE_MS);
  }, []);
  React.useEffect(() => () => { if (idleTimer.current) window.clearTimeout(idleTimer.current); }, []);
  const hidden = idle && playing && !menu && !dragging && !hover;

  const setSound = (next: { volume?: number; muted?: boolean }) => {
    const v = video.current;
    const vol = next.volume ?? volume, mute = next.muted ?? (next.volume !== undefined ? next.volume === 0 : muted);
    if (v) { v.volume = vol; v.muted = mute; }
    setVolume(vol); setMuted(mute);
    keepHabits({ volume: vol, muted: mute });
  };

  /* the keys, while it is on the page and nothing else has them */
  React.useEffect(() => {
    if (!src) return undefined;
    const key = (e: KeyboardEvent) => {
      const player = root.current;
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || menu || !player?.getClientRects().length) return;
      if (player.closest('[inert],[aria-hidden="true"]') || theirs(e.target)) return;
      // The Community itself can be a dialog. Only a different window above the player owns the keys.
      if ([...document.querySelectorAll('[aria-modal="true"],[role="dialog"],[data-popover-panel]')]
        .some(d => !d.contains(player) && d.getClientRects().length)) return;
      const v = video.current;
      if (!v) return;
      const end = Number.isFinite(v.duration) ? v.duration : length;
      const by = (s: number) => seek(v.currentTime + s);
      const k = e.key;
      if (k === ' ' || k === 'k' || k === 'K') { if (!e.repeat) toggle(); }
      else if (k === 'ArrowLeft') by(-5);
      else if (k === 'ArrowRight') by(5);
      else if (k === 'j' || k === 'J') by(-10);
      else if (k === 'l' || k === 'L') by(10);
      else if (k === 'f' || k === 'F') fullscreen();
      else if (k === 'm' || k === 'M') setSound({ muted: !v.muted });
      else if (/^[0-9]$/.test(k) && end) seek((Number(k) / 10) * end);
      else if (k === 'Home') seek(0);
      else if (k === 'End' && end) seek(end);
      else return;
      e.preventDefault();
      e.stopPropagation();
      poke();
    };
    // A click on the picture can leave focus on body. Handle playback before the timeline underneath.
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  /* the bar: where the pointer is, as a moment */
  const timeAt = (clientX: number) => {
    const box = bar.current?.getBoundingClientRect();
    return box && length ? Math.max(0, Math.min(length, ((clientX - box.left) / box.width) * length)) : 0;
  };
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !length) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    seek(timeAt(e.clientX));
  };

  const vol = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const next = current >= 0 && current < stretches.length - 1 ? stretches[current + 1]! : null;
  /* its sizes, the largest first, each named as B站 names them (1080P 高清), then 自动 with the size playing */
  const tier = (h: number) => t(h >= 1440 ? 'film.qualityUltra' : h >= 1080 ? 'film.qualityHigh' : h >= 720 ? 'film.qualityMid' : h >= 480 ? 'film.qualityStandard' : 'film.qualityLow');
  const playingSize = size >= 0 ? sizes[size] : undefined;
  const qualityItems: ContextMenuEntry[] = [
    ...sizes.map((h, i) => ({ h, i })).sort((a, b) => b.h - a.h).map(({ h, i }) => ({ id: `size-${i}`, label: `${sizeWord(h)} ${tier(h)}`, checked: held === i, onSelect: () => hold(i) })),
    { id: 'size-auto', label: `${t('film.qualityAuto')}${held < 0 && playingSize ? ` (${sizeWord(playingSize)})` : ''}`, checked: held < 0, onSelect: () => hold(-1) },
  ];
  const qualityShown = held >= 0 && sizes[held] ? `${sizeWord(sizes[held]!)} ${tier(sizes[held]!)}` : `${t('film.qualityAuto')}${playingSize ? ` ${sizeWord(playingSize)}` : ''}`;
  const speedsSaid = (word: (r: number) => string): ContextMenuEntry[] => RATES.map((r) => ({ id: `rate-${r}`, label: word(r), checked: r === rate,
    onSelect: () => { if (video.current) video.current.playbackRate = r; setRate(r); keepHabits({ rate: r }); } }));
  const speedItems = speedsSaid(rateWord);
  /* a film being published: its size and speed in the gear's menu, each line what it sets, what it is at (1 as Normal, as
     YouTube's), its choices a step in */
  const speedWord = (r: number) => (r === 1 ? t('film.speedNormal') : rateWord(r));
  const settingsItems: ContextMenuEntry[] = [
    ...(sizes.length > 1 ? [{ id: 'quality', label: t('film.quality'), shortcut: qualityShown, submenu: qualityItems }] : []),
    { id: 'speed', label: t('film.playbackSpeed'), shortcut: speedWord(rate), submenu: speedsSaid(speedWord) },
  ];
  /* what a right press on it opens, as YouTube's: going round, playing as the page opens */
  const moreItems: ContextMenuEntry[] = [
    { id: 'loop', label: t('film.loop'), checked: loop, onSelect: () => { setLoop(!loop); keepHabits({ loop: !loop }); } },
    { id: 'autoplay', label: t('film.autoplay'), checked: autoplay, onSelect: () => { setAutoplay(!autoplay); keepHabits({ autoplay: !autoplay }); } },
  ];
  const chapterItems: ContextMenuEntry[] = stretches.map((s, i) => ({ id: `chapter-${i}`, label: s.title || timeOf(s.from), note: timeOf(s.from), checked: i === current, onSelect: () => seek(s.from, true) }));
  const openMenu = (kind: 'quality' | 'speed' | 'settings' | 'chapters', e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu(menu?.kind === kind ? null : { kind, x: kind === 'chapters' ? r.left : r.right, y: window.innerHeight, top: r.top - 8 });
  };
  const hoverStretch = hover ? chapterAt(hover.t) : -1;

  return (
    <div ref={root} className={styles.player} data-film-player="" data-playing={playing || undefined} data-full={full || undefined} data-hidden={hidden || undefined}
      role="region" aria-label={label} onPointerMove={poke} onPointerLeave={() => setIdle(true)}
      onContextMenu={(e) => { if (!src || failed) return; e.preventDefault(); setMenu({ kind: 'more', x: e.clientX, y: e.clientY }); }}>
      {src && !failed ? (
        <video key={`${src}#${attempt}`} ref={video} className={styles.video} src={stream ? undefined : src} poster={poster ?? undefined} playsInline preload={still ? 'auto' : 'metadata'}
          autoPlay={!stream && habits.autoplay && !still} loop={loop} muted={muted}
          onLoadedMetadata={(e) => { const v = e.currentTarget; v.volume = volume; v.playbackRate = rate; if (Number.isFinite(v.duration) && v.duration > 0) setLength(v.duration); }}
          onPlay={() => { setPlaying(true); setStarted(true); setEnded(false); poke(); if (fresh.current) { fresh.current = false; onStart?.(); } }}
          onPause={(e) => { setPlaying(false); setTime(e.currentTarget.currentTime); onStop?.(); }}
          onEnded={() => { setPlaying(false); setEnded(true); fresh.current = true; onStop?.(); onEnded?.(); }}
          onWaiting={() => setWaiting(true)} onCanPlay={() => setWaiting(false)} onPlaying={() => setWaiting(false)}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (!playing) setTime(v.currentTime);
            /* a loop come round by itself (from its last moments to its first, the person not moving it): started again */
            const end = Number.isFinite(v.duration) ? v.duration : length;
            if (v.loop && !fresh.current && end > 2 && last.current > end - 1.5 && v.currentTime < 1 && Date.now() - sought.current > 1500) onStart?.();
            last.current = v.currentTime;
          }}
          onError={() => { setFailed(true); setWaiting(false); }}
          onClick={toggle} onDoubleClick={fullscreen} />
      ) : poster ? <img className={styles.poster} src={poster} alt="" draggable={false} onError={() => setUnloaded(poster)} /> : <span className={styles.blank} aria-hidden />}

      {top ? <div className={styles.top}>{top}</div> : null}

      {!src ? (empty ? <div className={styles.note}>{empty}</div> : null)
        : failed ? (
          <div className={styles.note} role="alert">
            <p>{t('film.loadFailed')}</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)}><RotateCcw size={14} aria-hidden />{t('film.retry')}</button>
          </div>
        ) : waiting && started && !ended ? <Loader2 className={styles.spin} size={36} aria-hidden />
          : (!started || ended) && !still ? (
            <button type="button" className={styles.big} onClick={() => (ended ? seek(0, true) : play())} aria-label={t(ended ? 'film.replay' : 'film.play')} data-film-big-play="">
              {ended ? <RotateCcw size={28} aria-hidden /> : <Play size={30} fill="currentColor" aria-hidden />}
            </button>
          ) : null}

      {src && !failed ? (
        <div className={styles.chrome} data-film-controls="">
          <div ref={bar} className={styles.bar} role="slider" tabIndex={-1} aria-label={t('film.seek')} aria-valuemin={0} aria-valuemax={Math.round(length)} aria-valuenow={Math.round(time)} aria-valuetext={timeOf(time)}
            onPointerDown={scrub}
            onPointerMove={(e) => { const at = timeAt(e.clientX); const box = bar.current?.getBoundingClientRect(); setHover({ x: box ? e.clientX - box.left : 0, t: at }); if (dragging) seek(at); }}
            onPointerUp={(e) => { if (dragging) { e.currentTarget.releasePointerCapture(e.pointerId); setDragging(false); } }}
            onPointerLeave={() => { if (!dragging) setHover(null); }}>
            {stretches.map((s, i) => (
              <span key={`${s.from}-${i}`} className={styles.stretch} style={{ flexGrow: s.to - s.from }} data-on={i === hoverStretch || undefined}>
                <i style={{ width: `${Math.max(0, Math.min(1, (time - s.from) / (s.to - s.from))) * 100}%` }} />
              </span>
            ))}
            <b className={styles.knob} style={{ left: `${length ? (time / length) * 100 : 0}%` }} aria-hidden />
            {hover ? (
              <em className={styles.tip} style={{ left: hover.x }} aria-hidden data-framed={frames ? '' : undefined}>
                {frames ? <i className={styles.frame} style={frameStyle(frames, hover.t)} /> : null}
                <span className={styles.tipWords}>{hoverStretch >= 0 && stretches[hoverStretch]?.title ? <b>{stretches[hoverStretch]!.title}</b> : null}<span>{timeOf(hover.t)}</span></span>
              </em>
            ) : null}
          </div>
          <div className={styles.row}>
            <button type="button" className={styles.button} onClick={() => (ended ? seek(0, true) : toggle())} aria-label={t(playing ? 'film.pause' : ended ? 'film.replay' : 'film.play')} title={t(playing ? 'film.pause' : ended ? 'film.replay' : 'film.play')} data-film-play={playing ? 'on' : 'off'}>
              {playing ? <Pause size={20} fill="currentColor" aria-hidden /> : ended ? <RotateCcw size={19} aria-hidden /> : <Play size={20} fill="currentColor" aria-hidden />}
            </button>
            {next && !simple ? (
              <button type="button" className={styles.button} onClick={() => seek(next.from, true)} aria-label={t('film.nextChapter')} title={`${t('film.nextChapter')} · ${next.title}`}>
                <SkipForward size={19} aria-hidden />
              </button>
            ) : null}
            <span className={styles.sound}>
              <button type="button" className={styles.button} onClick={() => setSound({ muted: !muted })} aria-label={t(muted ? 'film.unmute' : 'film.mute')} title={t(muted ? 'film.unmute' : 'film.mute')}>
                {React.createElement(vol, { size: 20, 'aria-hidden': true })}
              </button>
              <input type="range" className={styles.volume} min={0} max={1} step={0.05} value={muted ? 0 : volume} aria-label={t('film.volume')}
                style={{ '--level': `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties}
                onChange={(e) => setSound({ volume: Number(e.target.value) })} />
            </span>
            <span className={styles.time}>{timeOf(time)} / {timeOf(length)}</span>
            {current >= 0 && stretches[current]?.title && !simple ? (
              <button type="button" className={styles.chapter} onClick={(e) => (onChapters && !full ? onChapters() : openMenu('chapters', e))} aria-haspopup={onChapters && !full ? undefined : 'menu'} aria-expanded={onChapters && !full ? undefined : menu?.kind === 'chapters'} data-film-chapter-chip="">
                <span aria-hidden>·</span>{stretches[current]!.title}<span aria-hidden className={styles.chev}>›</span>
              </button>
            ) : null}
            <span className={styles.end}>
              {simple ? (
                <button type="button" className={styles.button} onClick={(e) => openMenu('settings', e)} aria-label={t('film.settings')} title={t('film.settings')} aria-haspopup="menu" aria-expanded={menu?.kind === 'settings'} data-film-settings="">
                  <Settings size={19} aria-hidden />
                </button>
              ) : null}
              {sizes.length > 1 && !simple ? (
                <button type="button" className={styles.word} onClick={(e) => openMenu('quality', e)} title={t('film.quality')} aria-haspopup="menu" aria-expanded={menu?.kind === 'quality'} data-film-quality="">
                  {qualityShown}
                </button>
              ) : null}
              {simple ? null : <button type="button" className={styles.word} onClick={(e) => openMenu('speed', e)} title={t('film.speed')} aria-haspopup="menu" aria-expanded={menu?.kind === 'speed'} data-film-speed="">
                {rate === 1 ? t('film.speed') : rateWord(rate)}
              </button>}
              <button type="button" className={styles.button} onClick={fullscreen} aria-label={t(full ? 'film.exitFullscreen' : 'film.fullscreen')} title={t(full ? 'film.exitFullscreen' : 'film.fullscreen')}>
                {full ? <Minimize size={19} aria-hidden /> : <Maximize size={19} aria-hidden />}
              </button>
            </span>
          </div>
        </div>
      ) : null}

      {/* a film being published: its menus drawn inside it in full screen, as nothing outside the element shown full screen is */}
      {menu ? <ContextMenu x={menu.x} y={menu.y} flipTo={menu.top} align={menu.kind === 'quality' || menu.kind === 'speed' || menu.kind === 'settings' ? 'end' : 'start'}
        container={simple && full ? root.current : null}
        items={menu.kind === 'quality' ? qualityItems : menu.kind === 'speed' ? speedItems : menu.kind === 'settings' ? settingsItems : menu.kind === 'more' ? moreItems : chapterItems} onClose={() => setMenu(null)} /> : null}
    </div>
  );
});
