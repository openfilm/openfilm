/** One of one's own files on the wall: its picture and nothing else; under the pointer its name, and what can be done. */
import * as React from 'react';
import { Check, Copy, File as FileIcon, HardDrive, Maximize2, Play, Star, Unlink } from 'lucide-react';
import { useT } from '@/i18n';
import { comesAndGoes } from '@/lib/library-away';
import { useMediaImage } from '@/lib/media-queue';
import { useIsPicked } from '@/lib/library-picked';
import type { Moment } from '@/lib/library-seen';
import type { OwnFile } from '@/lib/library-wall';
import { shapeOf } from '@/lib/wall-layout';
import { savedSources } from '@/lib/saved';
import { loadWavePeaks, warmedWavePeaks } from '@/lib/workspace-resources';
import { useDesk, useStarred } from './desk';
import { middleOf, momentsCell } from './moments';
import css from './wall.module.css';
import { clock, fillIn, plainName } from './words';
import { useWait } from './wait';
import { opens, type ThingOf } from './things';

/** How large a small picture is made: sharp on a wall whose rows are about two hundred high, on a screen of two dots a point. */
const SMALL = 800;
const enc = encodeURIComponent;
const stamp = (file: OwnFile) => Math.round(file.mtimeMs);
/**
 * The small picture a wall shows of a file, and the one shown when that cannot be made. A photograph is never drawn
 * from its own twenty million dots; what may be clear in places keeps that, and a drawing is itself. `at`: a clip, at that
 * moment (ms).
 */
export function smallPicture(file: OwnFile, at?: number): [string | undefined, string | undefined] {
  if (file.bundle) { const poster = savedSources.poster?.(file); return [poster ?? savedSources.file(file), undefined]; }
  const small = (ms: number) => `/api/saved/media?what=frame&ms=${ms}&w=${SMALL}&path=${enc(file.path)}&v=${stamp(file)}`;
  const poster = `/api/saved/media?what=poster&path=${enc(file.path)}&v=${stamp(file)}`;
  if (file.kind === 'video') return [small(at ?? ((file.durationMs ?? 0) > 2200 ? 1000 : 0)), poster];
  if (file.kind !== 'image') return [undefined, undefined];
  const whole = savedSources.file(file);
  if (/\.(svg|gif)$/i.test(file.name) || file.size < 300_000) return [whole, poster];
  if (/\.(png|webp|avif)$/i.test(file.name)) return [poster, whole];
  return [small(0), whole];
}

/** Its picture as large as `w`, never drawn from a photograph's own twenty million dots: for a page of its own. */
export function stillOf(file: OwnFile, w: number): string {
  if (file.kind === 'image' && (/\.(svg|gif)$/i.test(file.name) || file.size < 1_500_000)) return savedSources.file(file);
  return `/api/saved/media?what=frame&ms=${file.kind === 'video' && (file.durationMs ?? 0) > 2200 ? 1000 : 0}&w=${w}&path=${enc(file.path)}&v=${stamp(file)}`;
}

/** A small picture, drawn once it is there: asked for in turn with the others (lib/media-queue), and there at once the next time. */
export function Small({ file, className, at }: { file: OwnFile; className?: string; at?: number | undefined }) {
  const [first, second] = file.link?.missing ? [undefined, undefined] : smallPicture(file, at);
  const [failed, setFailed] = React.useState(0);
  React.useEffect(() => setFailed(0), [first]);
  const url = failed === 0 ? first : failed === 1 ? second : undefined;
  const shown = useMediaImage(url, true, 'visible');
  if (file.link?.missing) return <Away to={file.link.to} />;
  if (!url) return <span className={css.mark}><FileIcon size={28} strokeWidth={1.4} /></span>;
  return shown ? <img className={className} src={shown} alt="" draggable={false} decoding="async" onError={() => setFailed(failed + 1)} /> : null;
}

/** One that is pointed at and is not there: its disk is away, or it was moved. */
function Away({ to }: { to: string }) {
  const t = useT();
  const disk = comesAndGoes(to);
  const Mark = disk ? HardDrive : Unlink;
  return <span className={css.mark}><Mark size={20} strokeWidth={1.6} /><small>{t(disk ? 'libraryKinds.away' : 'libraryKinds.lost')}</small></span>;
}

/** A recording by its sound: one's own is told apart by its loud and quiet, not by a name. */
export function WaveOf({ file, bars = 72 }: { file: OwnFile; bars?: number }) {
  const url = savedSources.wave(file);
  const [peaks, setPeaks] = React.useState<readonly number[] | null | undefined>(() => warmedWavePeaks(url));
  React.useEffect(() => {
    let live = true;
    void loadWavePeaks(url, true).then((read) => { if (live) setPeaks(read); }, () => {});
    return () => { live = false; };
  }, [url]);
  const path = React.useMemo(() => (peaks?.length ? barsOf(peaks, bars) : null), [peaks, bars]);
  return <svg viewBox={`0 0 ${bars * 3} 30`} preserveAspectRatio="none" fill="currentColor" aria-hidden>{path ? <path d={path} /> : null}</svg>;
}
/** `count` bars about a middle line, the loudest as high as there is. */
export function barsOf(peaks: readonly number[], count: number): string {
  const each = peaks.length / count;
  const heights = Array.from({ length: count }, (_, i) => { let high = 0; for (let at = Math.floor(i * each); at < Math.max(Math.floor(i * each) + 1, (i + 1) * each) && at < peaks.length; at++) high = Math.max(high, Math.abs(peaks[at]!)); return high; });
  const loudest = Math.max(...heights, 0.0001);
  return heights.map((high, i) => { const h = Math.max(0.8, (high / loudest) * 14); return `M${i * 3 + 0.5} ${(15 - h).toFixed(2)}h1.7v${(h * 2).toFixed(2)}h-1.7z`; }).join('');
}

/** Something to read: a sheet with its name on it. */
export function Sheet({ name }: { name: string }) {
  return <div className={css.sheet} aria-hidden><div><b>{name.replace(/\.[a-z0-9]{1,8}$/i, '')}</b>{Array.from({ length: 9 }, (_, i) => <i key={i} />)}</div></div>;
}

/** A clip looked through as the pointer goes along it: where the pointer is, that moment is shown. */
export function Along({ file, box }: { file: OwnFile; box: React.RefObject<HTMLElement | null> }) {
  const video = React.useRef<HTMLVideoElement>(null);
  const [at, setAt] = React.useState<number | null>(null);
  React.useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    let wanted: number | null = null;
    const seek = () => {
      const v = video.current;
      if (!v || wanted === null || v.seeking || !Number.isFinite(v.duration)) return;
      const to = wanted * v.duration;
      wanted = null;
      v.currentTime = Math.min(to, Math.max(0, v.duration - 0.05));
    };
    const move = (event: PointerEvent) => {
      const { left, width } = el.getBoundingClientRect();
      wanted = Math.min(1, Math.max(0, (event.clientX - left) / width));
      setAt(wanted);
      seek();
    };
    const v = video.current;
    el.addEventListener('pointermove', move);
    v?.addEventListener('seeked', seek);
    v?.addEventListener('loadedmetadata', seek);
    return () => { el.removeEventListener('pointermove', move); v?.removeEventListener('seeked', seek); v?.removeEventListener('loadedmetadata', seek); };
  }, [box]);
  return <>
    <video ref={video} src={savedSources.file(file)} muted playsInline preload="auto" style={{ opacity: at === null ? 0 : 1 }} />
    {at !== null ? <span className={css.along} style={{ width: `${at * 100}%` }} /> : null}
  </>;
}

/** A clip played from the moment that was looked for, again and again for as long as it is seen. */
function From({ file, moment }: { file: OwnFile; moment: Moment }) {
  const [on, setOn] = React.useState(false);
  const [now, setNow] = React.useState(moment.at);
  const from = moment.at / 1000;
  return <>
    <video src={`${savedSources.file(file)}#t=${from.toFixed(2)}`} autoPlay muted playsInline preload="auto" style={{ opacity: on ? 1 : 0 }} onPlaying={() => setOn(true)}
      onTimeUpdate={(event) => { const video = event.currentTarget; if (video.currentTime * 1000 >= moment.until - 60 || video.ended) { video.currentTime = from; void video.play().catch(() => {}); } setNow(video.currentTime * 1000); }} />
    {on ? <span className={css.head} style={{ left: `${Math.min(100, (now / Math.max(1, file.durationMs ?? 1)) * 100)}%` }} /> : null}
  </>;
}

/** How wide a file stands on the wall for its height. */
const fileShape = (file: OwnFile): number => (file.kind === 'audio' ? 1.9 : file.kind === 'other' ? 1 : shapeOf(file.w, file.h, file.kind === 'image' ? 4 / 3 : 16 / 9));
export const cellShape = ({ file }: ThingOf<'file' | 'liked'>): number => fileShape(file);
/** And one that was thrown away (Bin). */
export const goneShape = ({ gone: { folder, file } }: ThingOf<'gone'>): number => (folder ? 4 / 3 : file ? fileShape(file) : 1);

export const FileCell = React.memo(function FileCell({ thing, width, named, heap = 0, spread, onHeap }: {
  thing: ThingOf<'file' | 'liked'>; width: number;
  /** its name stands under it (the wall leaves the room, `under`) */
  named?: boolean | undefined;
  /** how many there are of it, nearly the same, it among them; `spread`: the others stand beside it */
  heap?: number | undefined; spread?: boolean | undefined; onHeap?: ((path: string) => void) | undefined;
}) {
  const t = useT();
  const { chat } = useDesk();
  const { file } = thing;
  const picked = useIsPicked(thing.key);
  const starred = useStarred(thing);
  const box = React.useRef<HTMLDivElement>(null);
  const [over, setOver] = React.useState(false);
  const rests = useWait(over && file.kind === 'video' && !file.bundle && !file.link?.missing, 90);
  /* saved to look at: it is opened by a press, so it has no tick and nothing to enlarge it with */
  const aside = thing.kind === 'liked';
  const name = chat ? plainName(file, t) : aside ? thing.name : file.name;
  const reads = file.kind === 'other';
  const moment = momentsCell.use().get(file.path);
  return (
    <div ref={box} className={`${css.cell} ${chat ? css.chat : css.studio} ${heap && !spread ? css.heap : ''}`} data-heap={heap ? (spread ? 'open' : 'closed') : undefined} data-plain={reads || file.kind === 'audio' || undefined} style={{ width }} data-thing={thing.key} {...(moment ? { 'data-seen-at': moment.at / 1000 } : {})} data-picked={picked || undefined} role="button" tabIndex={0} draggable aria-pressed={picked} aria-label={name}
      onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      <div className={css.in}>
        {file.kind === 'audio' && !file.link?.missing ? <span className={css.sound}><WaveOf file={file} /></span> : reads && !file.link?.missing ? <Sheet name={file.name} /> : <Small file={file} at={moment && middleOf(moment)} />}
        {rests ? moment ? <From file={file} moment={moment} /> : <Along file={file} box={box} /> : null}
        {reads || file.kind === 'audio' ? null : <span className={css.shade} />}
        {named ? null : <span className={`${css.name} ${reads || file.kind === 'audio' ? css.said : ''}`}><b>{name}</b></span>}
        {file.durationMs && (file.kind === 'video' || file.kind === 'audio') ? <span className={css.length} style={file.kind === 'audio' ? { color: 'inherit', textShadow: 'none' } : undefined}>{moment ? <Play size={10} fill="currentColor" strokeWidth={0} aria-hidden /> : null}{clock(moment?.at ?? file.durationMs)}</span> : null}
        {moment && file.durationMs ? <span className={css.found}>{moment.all.map(([from, until]) => <i key={from} style={{ left: `${(from / file.durationMs!) * 100}%`, width: `${((until - from) / file.durationMs!) * 100}%` }} />)}</span> : null}
      </div>
      {named ? <span className={css.under} title={name}>{name}</span> : null}
      {chat && !aside ? <span className={css.tick}><Check size={14} strokeWidth={2.6} /></span> : null}
      {starred && !(chat && picked) ? <span className={css.starred}><Star size={14} fill="currentColor" strokeWidth={0} /></span> : null}
      {heap ? <button type="button" className={css.count} data-library-heap="" title={spread ? undefined : fillIn(t('libraryPage.nearSame'), { n: heap })} onClick={(event) => { event.stopPropagation(); onHeap?.(file.path); }}><Copy size={13} strokeWidth={1.8} />{spread ? t('libraryPage.foldBack') : heap}</button> : null}
      <span className={css.acts}>
        <button type="button" className={css.act} data-act="star" data-starred={starred || undefined} aria-label={t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star')} title={t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star')} tabIndex={-1}><Star size={14} fill={starred ? 'currentColor' : 'none'} strokeWidth={starred ? 0 : 1.8} /></button>
        {opens(thing) ? null : <button type="button" className={css.act} data-act="enlarge" aria-label={t('libraryPage.enlarge')} title={t('libraryPage.enlarge')} tabIndex={-1}><Maximize2 size={13} strokeWidth={1.9} /></button>}
      </span>
    </div>
  );
});
