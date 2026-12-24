/**
 * A clip as large as the room lets it be, and under it all of it from its beginning to its end in the pictures it goes
 * through: a press goes there, what plays is seen going along it. Where the opener says so (`work`), it is looked
 * through more closely, a frame on or back, slower, faster, round and round, and something can be done with what is
 * seen: a part of it taken by the two ends of the strip, the frame in sight kept as a picture.
 *
 * Space plays and stops it. With `work`: `[` and `]` a frame back and on (and `,` and `.`, as in the editor), I and O
 * from here and to here, X all of it again.
 */
import * as React from 'react';
import { Camera, Maximize, Pause, Play, Repeat, StepBack, StepForward, Volume2, VolumeX, X } from 'lucide-react';
import { useT } from '@/i18n';
import { cameToEnd, carried, framesOn, marked, momentOf, playsFrom, type Stretch } from '@/lib/clip-stretch';
import { useMediaImage } from '@/lib/media-queue';
import { useVideoPlayback } from '@/lib/video-playback';
import type { MediaSources, WorkspaceResource } from '@/lib/workspace-resources';
import { fillIn, seconds } from '../library-page/words';
import { Tooltip } from '../Tooltip';
import css from './viewer.module.css';

/** What the opener lets be done with a clip beside playing it. */
export interface ClipWork {
  /** the part of it that is meant (null: all of it), and taking another */
  part?: { now: Stretch | null; take: (next: Stretch | null) => void } | undefined;
  /** the frame in sight at a moment (s) kept as a picture of its own */
  keep?: ((at: number) => Promise<unknown>) | undefined;
}

const PICTURES = 12;
const SPEEDS = [1, 1.5, 2, 0.5];
/* how clips are looked at, the same from one to the next while the window is open */
let manner = { speed: 1, round: false, quiet: false };
export const between = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));
export const share = (at: number, long: number) => `${long ? (between(at / long, 0, 1) * 100).toFixed(3) : 0}%`;

function Still({ src }: { src: string }) {
  const shown = useMediaImage(src, true, 'visible');
  const [late] = React.useState(!shown);
  return <span>{shown ? <img src={shown} alt="" draggable={false} data-late={late || undefined} /> : null}</span>;
}

/** Pressed with the pointer it does not take the keyboard, which stays with the clip. */
export function Does({ label, shortcut, on, className, disabled, onPress, children }: { label: string; shortcut?: string; on?: boolean; className?: string | undefined; disabled?: boolean; onPress: () => void; children: React.ReactNode }) {
  return (
    <Tooltip label={label} {...(shortcut ? { shortcut } : {})}>
      <button type="button" className={className} aria-label={label} aria-pressed={on} data-on={on || undefined} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={onPress}>{children}</button>
    </Tooltip>
  );
}

export function ClipStage({ file, sources, from, work, onBroken }: { file: WorkspaceResource; sources: MediaSources; /** it begins there (s) */ from?: number | undefined; work?: ClipWork | undefined; onBroken: () => void }) {
  const t = useT();
  const played = useVideoPlayback(file, sources);
  const video = React.useRef<HTMLVideoElement>(null);
  const strip = React.useRef<HTMLDivElement>(null);
  const line = React.useRef<HTMLElement>(null);
  const told = React.useRef<HTMLSpanElement>(null);
  const over = React.useRef<HTMLElement>(null);
  const [long, setLong] = React.useState((file.durationMs ?? 0) / 1000);
  const [fps, setFps] = React.useState(30);
  const [playing, setPlaying] = React.useState(false);
  const [how, setHow] = React.useState(manner);
  const [keeping, setKeeping] = React.useState(false);
  const [holds, setHolds] = React.useState(false);
  const part = work?.part?.now ?? null;
  const { failed } = played;
  React.useEffect(() => { if (failed) onBroken(); }, [failed, onBroken]);
  const facts = work ? sources.probe?.(file) : undefined;
  React.useEffect(() => {
    if (!facts) return undefined;
    const gone = new AbortController();
    void fetch(facts, { signal: gone.signal }).then((answer) => answer.json()).then((found: { fps?: number }) => { if (found.fps && found.fps >= 1) setFps(found.fps); }).catch(() => {});
    return () => gone.abort();
  }, [facts]);

  const latest = React.useRef({ long, fps, part, how, work });
  latest.current = { long, fps, part, how, work };
  /* where it is going: asked for once the seek before it is done, so that it keeps up with the hand */
  const want = React.useRef<number | null>(null);
  const asked = React.useRef(0);
  const at = () => want.current ?? video.current?.currentTime ?? 0;
  const show = () => {
    if (line.current) line.current.style.left = share(at(), latest.current.long);
    if (told.current) told.current.textContent = momentOf(at());
  };
  const seek = (to: number) => {
    const el = video.current;
    if (!el) return;
    want.current = between(to, 0, Number.isFinite(el.duration) ? el.duration : latest.current.long);
    if (!el.seeking) { asked.current = want.current; el.currentTime = want.current; }
    show();
  };
  const sought = () => {
    const el = video.current;
    if (el && want.current !== null && want.current !== asked.current) { asked.current = want.current; el.currentTime = want.current; } else want.current = null;
    show();
  };
  const start = () => { void video.current?.play().catch(() => {}); };
  const play = () => {
    const el = video.current;
    if (!el) return;
    if (!el.paused) { el.pause(); return; }
    const begin = playsFrom(at(), latest.current.part, latest.current.fps);
    if (begin !== at()) seek(begin);
    start();
  };
  const step = (by: number) => { video.current?.pause(); seek(framesOn(at(), by, latest.current.long, latest.current.fps)); };
  /* one of its ends somewhere else, and what is there in sight */
  const take = (next: Stretch | null, end: 'from' | 'to') => {
    const { work: does, long: all, fps: rate } = latest.current;
    does?.part?.take(next);
    latest.current.part = next;
    seek(end === 'from' ? (next?.from ?? 0) + 1e-3 : (next?.to ?? all) - 0.5 / rate);
  };
  const mark = (end: 'from' | 'to') => { const now = latest.current; if (now.work?.part && now.long) now.work.part.take(marked(now.part, end, at(), now.long, now.fps)); };
  const change = (next: Partial<typeof manner>) => { manner = { ...manner, ...next }; setHow(manner); };
  const keep = async () => {
    video.current?.pause();
    setKeeping(true);
    try { await latest.current.work?.keep?.(at()); } finally { setKeeping(false); }
  };

  const { speed, round, quiet } = how;
  const close = Boolean(work);
  React.useEffect(() => { if (video.current) { video.current.playbackRate = close ? speed : 1; video.current.muted = quiet; } }, [speed, quiet, close, played.src]);
  React.useEffect(() => {
    if (!playing) return undefined;
    let was = at();
    let next = requestAnimationFrame(function go() {
      const now = at();
      const { part: meant, fps: rate, how: { round: again } } = latest.current;
      if (want.current === null && meant && cameToEnd(was, now, meant, rate)) {
        if (again) seek(meant.from); else { video.current?.pause(); seek(meant.to - 0.5 / rate); }
      }
      was = at();
      show();
      next = requestAnimationFrame(go);
    });
    return () => cancelAnimationFrame(next);
  }, [playing]);

  const keys = React.useRef<Record<string, (() => void) | undefined>>({});
  keys.current = {
    ' ': play,
    ...(work ? { '[': () => step(-1), ',': () => step(-1), ']': () => step(1), '.': () => step(1) } : {}),
    ...(work?.part ? { i: () => mark('from'), o: () => mark('to'), x: () => work.part!.take(null) } : {}),
  };
  React.useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || (event.target as Element | null)?.closest?.('input, textarea, [data-asset-viewer] button, .of-menu')) return;
      const does = keys.current[event.key.toLowerCase()];
      if (!does) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      /* held down it goes on frame by frame, and does not play and stop */
      if (event.repeat && event.key === ' ') return;
      does();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  const press = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = strip.current;
    if (event.button !== 0 || !el || !long) return;
    const end = (event.target as Element).closest<HTMLElement>('[data-end]')?.dataset.end as 'from' | 'to' | undefined;
    const box = el.getBoundingClientRect();
    const moment = (x: number) => between((x - box.left) / box.width, 0, 1) * long;
    /* an end stays under the hand as it was taken hold of */
    const off = end ? event.clientX - box.left - ((end === 'from' ? part?.from ?? 0 : part?.to ?? long) / long) * box.width : 0;
    const ran = Boolean(video.current && !video.current.paused);
    video.current?.pause();
    if (!end) seek(moment(event.clientX));
    try { el.setPointerCapture(event.pointerId); } catch { /* it is up again already */ }
    setHolds(true);
    const move = (to: PointerEvent) => { if (end) take(carried(latest.current.part, end, moment(to.clientX - off), long, fps), end); else seek(moment(to.clientX)); };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setHolds(false);
      if (ran && !end) start();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const point = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = over.current;
    if (!el) return;
    const box = strip.current!.getBoundingClientRect();
    const place = (event.clientX - box.left) / box.width;
    const shown = !holds && place >= 0 && place <= 1 && !(event.target as Element).closest('[data-end]');
    el.style.opacity = shown ? '1' : '0';
    if (!shown) return;
    el.style.left = share(place, 1);
    el.firstElementChild!.textContent = momentOf(place * long);
  };

  const pictures = React.useMemo(() => (long ? Array.from({ length: PICTURES }, (_, i) => sources.frame?.(file, ((i + 0.5) / PICTURES) * long * 1000, 160)) : []), [file.path, file.mtimeMs, long]); // eslint-disable-line react-hooks/exhaustive-deps
  const poster = sources.poster?.(file);
  const ends = work?.part && long ? (['from', 'to'] as const) : [];
  const edge = { from: part?.from ?? 0, to: part?.to ?? long };
  return (
    <div className={css.clip} data-viewer-room="" data-viewer-clip="">
      <div className={css.screen} data-viewer-room="">
        {played.src ? (
          <video ref={video} key={played.src} src={played.src} poster={poster} autoPlay playsInline muted={quiet} loop={round && !part} onError={played.onError} onClick={play}
            onLoadedMetadata={(event) => { const el = event.currentTarget; if (Number.isFinite(el.duration)) setLong(el.duration); el.playbackRate = work ? speed : 1; const begin = from ?? part?.from ?? 0; if (begin) seek(begin); else show(); }}
            onSeeked={sought} onTimeUpdate={show} onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); show(); }} onEnded={() => { if (round && part) { seek(part.from); start(); } else setPlaying(false); }} />
        ) : <figure>{poster ? <img src={poster} alt="" /> : null}<figcaption role="status">{played.message(t)}</figcaption></figure>}
      </div>
      <div className={css.desk} data-viewer-desk="">
        <div ref={strip} className={css.strip} data-taken={part ? '' : undefined} data-bare={sources.frame ? undefined : ''} data-viewer-strip="" onPointerDown={press} onPointerMove={point} onPointerLeave={() => { if (over.current) over.current.style.opacity = '0'; }}>
          <div className={css.frames}>{pictures.map((src, i) => (src ? <Still key={i} src={src} /> : <span key={i} />))}</div>
          {part ? <><i className={css.out} style={{ left: 0, width: share(part.from, long) }} /><i className={css.out} style={{ right: 0, width: share(long - part.to, long) }} /><b className={css.part} style={{ left: share(part.from, long), right: share(long - part.to, long) }} /></> : null}
          <i ref={over} className={css.over}><small /></i>
          <b ref={line} className={css.now} />
          {ends.map((end) => {
            const says = t(end === 'from' ? 'viewer.fromHere' : 'viewer.toHere');
            return (
              <Tooltip key={end} label={holds ? undefined : says} shortcut={end === 'from' ? 'I' : 'O'}>
                <span className={css.end} style={{ left: share(edge[end], long) }} role="slider" tabIndex={0} aria-label={says} aria-valuemin={0} aria-valuemax={Number(long.toFixed(2))} aria-valuenow={Number(edge[end].toFixed(2))} aria-valuetext={momentOf(edge[end])} data-end={end}
                  onKeyDown={(event) => {
                    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
                    if (!by) return;
                    event.preventDefault();
                    take(carried(part, end, edge[end] + by / fps, long, fps), end);
                  }} />
              </Tooltip>
            );
          })}
        </div>
        <div className={css.does}>
          <Does className={css.play} label={t(playing ? 'assetDrawer.pause' : 'assetDrawer.play')} shortcut={t('libraryPage.space')} onPress={play}>{playing ? <Pause size={17} fill="currentColor" strokeWidth={0} /> : <Play size={17} fill="currentColor" strokeWidth={0} />}</Does>
          {work ? <>
            <Does label={t('viewer.frameBack')} shortcut="[" onPress={() => step(-1)}><StepBack size={16} strokeWidth={1.8} /></Does>
            <Does label={t('viewer.frameOn')} shortcut="]" onPress={() => step(1)}><StepForward size={16} strokeWidth={1.8} /></Does>
          </> : null}
          <span className={css.time}><span ref={told} data-viewer-at="">0:00.0</span> <small>/ {momentOf(long)}</small></span>
          {part ? <span className={css.taken} data-viewer-part=""><span>{fillIn(t('viewer.part'), { n: seconds((part.to - part.from) * 1000, t) })}</span><Does label={t('viewer.allOfIt')} shortcut="X" onPress={() => work!.part!.take(null)}><X size={14} strokeWidth={2} /></Does></span> : null}
          <span className={css.rest}>
            {work ? <>
              <Does className={css.speed} label={t('viewer.speed')} on={speed !== 1} onPress={() => change({ speed: SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]! })}>{speed}×</Does>
              <Does label={t('viewer.round')} on={round} onPress={() => change({ round: !round })}><Repeat size={16} strokeWidth={1.8} /></Does>
            </> : null}
            <Does label={t(quiet ? 'viewer.loud' : 'viewer.quiet')} onPress={() => change({ quiet: !quiet })}>{quiet ? <VolumeX size={17} strokeWidth={1.8} /> : <Volume2 size={17} strokeWidth={1.8} />}</Does>
            {work?.keep ? <Does label={t('viewer.keepFrame')} disabled={keeping || !played.src} onPress={() => void keep()}><Camera size={17} strokeWidth={1.8} /></Does> : null}
            <Does label={t('viewer.full')} disabled={!played.src} onPress={() => void video.current?.requestFullscreen().catch(() => {})}><Maximize size={16} strokeWidth={1.8} /></Does>
          </span>
        </div>
      </div>
    </div>
  );
}
