/**
 * Something heard, as wide as the room: all of it from its beginning to its end by how loud it is, and lit as far as it
 * has been heard. A press goes there; Space plays and stops it. A song has its cover over it.
 */
import * as React from 'react';
import { Pause, Play } from 'lucide-react';
import { useT } from '@/i18n';
import { momentOf } from '@/lib/clip-stretch';
import { useMediaImage } from '@/lib/media-queue';
import { loadWavePeaks, warmedWavePeaks } from '@/lib/workspace-resources';
import { barsOf } from '../library-page/FileCell';
import { between, Does, share } from './ClipStage';
import css from './viewer.module.css';

const BARS = 160;

/** How loud it is along the way, read off its drawn wave (`picture`, clear where it is still) or asked for (`wave`); null: not known. */
function usePeaks({ wave, picture }: { wave?: string | undefined; picture?: string | undefined }): readonly number[] | null {
  const drawn = useMediaImage(picture, true, 'visible');
  const [peaks, setPeaks] = React.useState<readonly number[] | null>(() => (wave ? warmedWavePeaks(wave) : null) ?? null);
  React.useEffect(() => {
    if (!wave) return undefined;
    let live = true;
    void loadWavePeaks(wave).then((read) => { if (live) setPeaks(read); }, () => {});
    return () => { live = false; };
  }, [wave]);
  React.useEffect(() => {
    if (!drawn) return undefined;
    let live = true;
    const image = new Image();
    image.onload = () => {
      const paper = Object.assign(document.createElement('canvas'), { width: BARS * 3, height: 64 });
      const ink = paper.getContext('2d', { willReadFrequently: true });
      if (!live || !ink) return;
      ink.drawImage(image, 0, 0, paper.width, paper.height);
      const { data } = ink.getImageData(0, 0, paper.width, paper.height);
      setPeaks(Array.from({ length: paper.width }, (_, x) => { let high = 0; for (let y = 0; y < paper.height; y += 1) if (data[(y * paper.width + x) * 4 + 3]! > 64) high += 1; return high / paper.height; }));
    };
    image.src = drawn;
    return () => { live = false; };
  }, [drawn]);
  return peaks;
}

export function SoundStage({ src, name, cover, wave, picture }: { src: string; name: string; cover?: string | undefined; wave?: string | undefined; picture?: string | undefined }) {
  const t = useT();
  const sound = React.useRef<HTMLAudioElement>(null);
  const strip = React.useRef<HTMLDivElement>(null);
  const heard = React.useRef<SVGSVGElement>(null);
  const line = React.useRef<HTMLElement>(null);
  const told = React.useRef<HTMLSpanElement>(null);
  const over = React.useRef<HTMLElement>(null);
  const [long, setLong] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);
  /* a cover that can not be had is left out: the wave is what it is known by */
  const [lost, setLost] = React.useState('');
  const peaks = usePeaks({ wave, picture });
  const bars = React.useMemo(() => barsOf(peaks?.length ? peaks : [0], BARS), [peaks]);

  const show = () => {
    const el = sound.current;
    if (!el) return;
    const gone = share(el.currentTime, el.duration || 0);
    if (line.current) line.current.style.left = gone;
    if (heard.current) heard.current.style.clipPath = `inset(0 calc(100% - ${gone}) 0 0)`;
    if (told.current) told.current.textContent = momentOf(el.currentTime);
    strip.current?.setAttribute('aria-valuenow', String(Math.round(el.currentTime)));
  };
  const start = () => { void sound.current?.play().catch(() => {}); };
  const play = () => { const el = sound.current; if (el && !el.paused) el.pause(); else start(); };
  const seek = (to: number) => { const el = sound.current; if (el && Number.isFinite(el.duration)) { el.currentTime = between(to, 0, el.duration); show(); } };
  React.useEffect(() => {
    if (!playing) return undefined;
    let next = requestAnimationFrame(function go() { show(); next = requestAnimationFrame(go); });
    return () => cancelAnimationFrame(next);
  }, [playing]);
  const space = React.useRef(play);
  space.current = play;
  React.useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== ' ' || event.metaKey || event.ctrlKey || event.altKey || (event.target as Element | null)?.closest?.('input, textarea, [data-asset-viewer] button, .of-menu')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) space.current();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  const placeOf = (x: number) => { const box = strip.current!.getBoundingClientRect(); return between((x - box.left) / box.width, 0, 1); };
  const press = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = strip.current;
    if (event.button !== 0 || !el || !long) return;
    const ran = Boolean(sound.current && !sound.current.paused);
    seek(placeOf(event.clientX) * long);
    try { el.setPointerCapture(event.pointerId); } catch { /* it is up again already */ }
    const move = (to: PointerEvent) => seek(placeOf(to.clientX) * long);
    const up = () => {
      for (const [on, fn] of [['pointermove', move], ['pointerup', up], ['pointercancel', up]] as const) el.removeEventListener(on, fn as EventListener);
      if (!ran) start();
    };
    for (const [on, fn] of [['pointermove', move], ['pointerup', up], ['pointercancel', up]] as const) el.addEventListener(on, fn as EventListener);
  };
  const point = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = over.current;
    if (!el || !long) return;
    const place = placeOf(event.clientX);
    el.style.opacity = '1';
    el.style.left = share(place, 1);
    el.firstElementChild!.textContent = momentOf(place * long);
  };

  return (
    <div className={css.sound} data-viewer-sound="">
      {cover && cover !== lost ? <img src={cover} alt="" draggable={false} onError={() => setLost(cover)} /> : null}
      <div ref={strip} className={css.wave} data-viewer-wave="" role="slider" tabIndex={0} aria-label={name} aria-valuemin={0} aria-valuemax={Math.round(long)} aria-valuenow={0}
        onPointerDown={press} onPointerMove={point} onPointerLeave={() => { if (over.current) over.current.style.opacity = '0'; }}
        onKeyDown={(event) => { const by = { ArrowLeft: -5, ArrowRight: 5 }[event.key]; if (by) { event.preventDefault(); seek((sound.current?.currentTime ?? 0) + by); } }}>
        <svg viewBox={`0 0 ${BARS * 3} 30`} preserveAspectRatio="none" fill="currentColor" aria-hidden><path d={bars} /></svg>
        <svg ref={heard} viewBox={`0 0 ${BARS * 3} 30`} preserveAspectRatio="none" fill="currentColor" aria-hidden data-heard=""><path d={bars} /></svg>
        <i ref={over} className={css.over}><small /></i>
        <b ref={line} className={css.now} />
      </div>
      <div className={css.does}>
        <span ref={told} data-viewer-at="">0:00.0</span>
        <Does className={css.play} label={t(playing ? 'assetDrawer.pause' : 'assetDrawer.play')} shortcut={t('libraryPage.space')} onPress={play}>{playing ? <Pause size={20} fill="currentColor" strokeWidth={0} /> : <Play size={20} fill="currentColor" strokeWidth={0} />}</Does>
        <span>{long ? momentOf(long) : ''}</span>
      </div>
      <audio ref={sound} src={src} autoPlay preload="auto" onLoadedMetadata={(event) => { if (Number.isFinite(event.currentTarget.duration)) setLong(event.currentTarget.duration); show(); }}
        onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); show(); }} onEnded={() => setPlaying(false)} />
    </div>
  );
}
