/**
 * A film of the Community played on its page (library/FilmPage), as the big video sites play theirs (YouTube's, Bilibili's
 * watch pages): the picture filling its 16:9 box (a tall film in the middle, its own picture blurred behind it), the
 * controls over its foot while the pointer moves or it is paused: the bar cut into its chapters (the chapter and time
 * under the pointer said over it; pressed or dragged, it goes there), play, the next chapter, the sound, the time, the
 * chapter playing (its list), and at the right the settings (speed, loop, playing as the page opens) and full screen.
 * Space or K plays and pauses, ← → go 5 seconds, J L 10, F is full screen, M the sound, 0–9 a tenth of the way each.
 * It stops when the window is put away. With no video, its poster and what `empty` says.
 *
 * A film the Community streams (`src` an HLS playlist, `.m3u8`) is played by hls.js (loaded when one is), which picks
 * the size the connection carries piece by piece; the settings say the size playing and let one be held. With its
 * frames (`frames`), the bar's pointer shows the frame at that moment.
 */
import * as React from 'react';
import { Loader2, Maximize, Minimize, Pause, Play, RotateCcw, Settings, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useT } from '@/i18n';
import { timeOf, type FilmChapter, type FilmFrames } from '@/lib/film-pages';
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
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const IDLE_MS = 2500;
/** A stream's playlist: played by hls.js (or by the browser itself where it can) */
const isStream = (src: string | null) => Boolean(src && /\.m3u8(\?|#|$)/i.test(src));
type HlsLike = import('hls.js').default;

/* a key pressed where words are typed, or on a button or link, is theirs */
const theirs = (target: EventTarget | null) => target instanceof HTMLElement
  && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName) || Boolean(target.closest('[role="menu"],[role="dialog"]')));

/** The film's stretches on the bar: its chapters from start to end, or the whole of it as one. */
function stretchesOf(chapters: readonly FilmChapter[], duration: number): FilmChapter[] {
  if (!duration) return [];
  const sorted = [...chapters].filter((c) => c.to > c.from && c.from < duration).sort((a, b) => a.from - b.from);
  if (!sorted.length) return [{ title: '', from: 0, to: duration }];
  return sorted.map((c, i) => ({ title: c.title, from: i === 0 ? 0 : c.from, to: i === sorted.length - 1 ? duration : sorted[i + 1]!.from }));
}

/** The frame of `frames` nearest moment `t`, as a picture's part (its place in the one picture of them all). */
function frameStyle(frames: FilmFrames, t: number): React.CSSProperties {
  const i = Math.max(0, Math.min(frames.count - 1, Math.floor(t / frames.step)));
  const rows = Math.ceil(frames.count / frames.columns);
  return {
    width: frames.width, height: frames.height, backgroundImage: `url("${frames.url}")`,
    backgroundSize: `${frames.columns * frames.width}px ${rows * frames.height}px`,
    backgroundPosition: `-${(i % frames.columns) * frames.width}px -${Math.floor(i / frames.columns) * frames.height}px`,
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
  /** never starts by itself, whatever the person's habit (Publish: a film being published plays when asked) */
  still?: boolean | undefined;
}>(function FilmPlayer({ src, poster, duration: given, chapters, label, top, empty, onChapter, frames, still = false }, ref) {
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
  const [menu, setMenu] = React.useState<{ kind: 'settings' | 'chapters'; x: number; y: number; top: number } | null>(null);
  /* a stream: its sizes (by height), the one playing, the one held (-1: chosen as it plays) */
  const hls = React.useRef<HlsLike | null>(null);
  const [sizes, setSizes] = React.useState<number[]>([]);
  const [size, setSize] = React.useState(-1);
  const [held, setHeld] = React.useState(-1);
  const stream = isStream(src);
  React.useEffect(() => {
    const v = video.current;
    setSizes([]); setSize(-1); setHeld(-1);
    if (!stream || !src || !v || failed) return undefined;
    /* the browser plays it itself where it can (Safari); else hls.js, loaded as the first stream is played */
    if (v.canPlayType('application/vnd.apple.mpegurl') && !/Chrome|Electron/.test(navigator.userAgent)) { v.src = src; return undefined; }
    let gone = false;
    void import('hls.js').then(({ default: Hls }) => {
      if (gone) return;
      if (!Hls.isSupported()) { setFailed(true); return; }
      const h = new Hls({ capLevelToPlayerSize: true, startLevel: -1, maxBufferLength: 30 });
      hls.current = h;
      h.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        setSizes(data.levels.map((level) => level.height));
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
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !root.current?.getClientRects().length) return;
      if (theirs(e.target) && !root.current.contains(e.target as Node)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const v = video.current;
      if (!v) return;
      const end = Number.isFinite(v.duration) ? v.duration : length;
      const by = (s: number) => seek(v.currentTime + s);
      const k = e.key;
      if (k === ' ' || k === 'k' || k === 'K') toggle();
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
      poke();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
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
  const sizeWord = (h: number) => `${h}p`;
  const settings: ContextMenuEntry[] = [
    ...(sizes.length > 1 ? [{ id: 'size', label: `${t('film.quality')} · ${held >= 0 ? sizeWord(sizes[held] ?? 0) : `${t('film.qualityAuto')}${size >= 0 && sizes[size] ? ` (${sizeWord(sizes[size]!)})` : ''}`}`,
      submenu: [{ id: 'size-auto', label: t('film.qualityAuto'), checked: held < 0, onSelect: () => hold(-1) },
        ...sizes.map((h, i) => ({ id: `size-${i}`, label: sizeWord(h), checked: held === i, onSelect: () => hold(i) })).sort((a, b) => Number(b.label.replace('p', '')) - Number(a.label.replace('p', '')))] } as ContextMenuEntry] : []),
    { id: 'speed', label: `${t('film.speed')} · ${rate === 1 ? t('film.speedNormal') : `${rate}×`}`, submenu: RATES.map((r) => ({ id: `rate-${r}`, label: r === 1 ? t('film.speedNormal') : `${r}×`, checked: r === rate,
      onSelect: () => { if (video.current) video.current.playbackRate = r; setRate(r); keepHabits({ rate: r }); } })) },
    { id: 'loop', label: t('film.loop'), checked: loop, onSelect: () => { setLoop(!loop); keepHabits({ loop: !loop }); } },
    { id: 'autoplay', label: t('film.autoplay'), checked: autoplay, onSelect: () => { setAutoplay(!autoplay); keepHabits({ autoplay: !autoplay }); } },
  ];
  const chapterItems: ContextMenuEntry[] = stretches.map((s, i) => ({ id: `chapter-${i}`, label: s.title || timeOf(s.from), note: timeOf(s.from), checked: i === current, onSelect: () => seek(s.from, true) }));
  const openMenu = (kind: 'settings' | 'chapters', e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu(menu?.kind === kind ? null : { kind, x: kind === 'settings' ? r.right : r.left, y: window.innerHeight, top: r.top - 8 });
  };
  const hoverStretch = hover ? chapterAt(hover.t) : -1;

  return (
    <div ref={root} className={styles.player} data-film-player="" data-playing={playing || undefined} data-full={full || undefined} data-hidden={hidden || undefined}
      role="region" aria-label={label} onPointerMove={poke} onPointerLeave={() => setIdle(true)}>
      {poster ? <img className={styles.backdrop} src={poster} alt="" draggable={false} aria-hidden /> : null}
      {src && !failed ? (
        <video key={`${src}#${attempt}`} ref={video} className={styles.video} src={stream ? undefined : src} poster={poster ?? undefined} playsInline preload="metadata"
          autoPlay={!stream && habits.autoplay && !still} loop={loop} muted={muted}
          onLoadedMetadata={(e) => { const v = e.currentTarget; v.volume = volume; v.playbackRate = rate; if (Number.isFinite(v.duration) && v.duration > 0) setLength(v.duration); }}
          onPlay={() => { setPlaying(true); setStarted(true); setEnded(false); poke(); }}
          onPause={(e) => { setPlaying(false); setTime(e.currentTarget.currentTime); }}
          onEnded={() => { setPlaying(false); setEnded(true); }}
          onWaiting={() => setWaiting(true)} onCanPlay={() => setWaiting(false)} onPlaying={() => setWaiting(false)}
          onTimeUpdate={(e) => { if (!playing) setTime(e.currentTarget.currentTime); }}
          onError={() => { setFailed(true); setWaiting(false); }}
          onClick={toggle} onDoubleClick={fullscreen} />
      ) : poster ? <img className={styles.poster} src={poster} alt="" draggable={false} /> : <span className={styles.blank} aria-hidden />}

      {top ? <div className={styles.top}>{top}</div> : null}

      {!src ? (empty ? <div className={styles.note}>{empty}</div> : null)
        : failed ? (
          <div className={styles.note} role="alert">
            <p>{t('film.loadFailed')}</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)}><RotateCcw size={14} aria-hidden />{t('film.retry')}</button>
          </div>
        ) : waiting && started && !ended ? <Loader2 className={styles.spin} size={36} aria-hidden />
          : !started || ended ? (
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
            {next ? (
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
            {current >= 0 && stretches[current]?.title ? (
              <button type="button" className={styles.chapter} onClick={(e) => openMenu('chapters', e)} aria-haspopup="menu" aria-expanded={menu?.kind === 'chapters'}>
                <span aria-hidden>·</span>{stretches[current]!.title}<span aria-hidden className={styles.chev}>›</span>
              </button>
            ) : null}
            <span className={styles.end}>
              <button type="button" className={styles.button} onClick={(e) => openMenu('settings', e)} aria-label={t('film.settings')} title={t('film.settings')} aria-haspopup="menu" aria-expanded={menu?.kind === 'settings'}>
                <Settings size={19} aria-hidden />
              </button>
              <button type="button" className={styles.button} onClick={fullscreen} aria-label={t(full ? 'film.exitFullscreen' : 'film.fullscreen')} title={t(full ? 'film.exitFullscreen' : 'film.fullscreen')}>
                {full ? <Minimize size={19} aria-hidden /> : <Maximize size={19} aria-hidden />}
              </button>
            </span>
          </div>
        </div>
      ) : null}

      {menu ? <ContextMenu x={menu.x} y={menu.y} flipTo={menu.top} align={menu.kind === 'settings' ? 'end' : 'start'}
        items={menu.kind === 'settings' ? settings : chapterItems} onClose={() => setMenu(null)} /> : null}
    </div>
  );
});
