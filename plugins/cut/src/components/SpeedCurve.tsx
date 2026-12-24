/**
 * A clip's speed curve: a box as long as the clip plays, 1× along its middle, faster above it and slower below, the
 * speed a line through its points. A press puts a point there and holds it; a point is dragged, and taken out by a
 * double-click, by Delete, or dragged off the box; the ones at the clip's two ends only go up and down. Over the box
 * are the curves to start from, under it how long the clip lasts, as shot and along the curve, and a point put in (or
 * taken out) where the playhead is.
 *
 * What is in hand is only drawn; let go, it is written once (one undo step), the playhead kept on the picture it was
 * on. It runs along the box as the film plays.
 */
import * as React from 'react';
import { Ban, Minus, Plus } from 'lucide-react';
import { CURVE_POINTS, partEndMs, sourceMsAt, speedAtMs, type TimelineBlock } from '@openfilm/film/page';
import type { useT } from 'openfilm/studio/react';

import {
  averageOf, curveNamed, heightOf, momentWith, movedPoint, pointsOf, SPEED_CURVES, speedAtHeight, speedOnLine, withoutPoint, withPoint, type SpeedCurveId, type SpeedPoint,
} from '../lib/speed-curve';
import { fieldStyles, Tile, Tiles } from './inspector-fields';
import { useSteppedPlaybackTime } from './LiveTime';
import type { PlayheadHost } from './VolumeKeysField';

type T = ReturnType<typeof useT>;

/** A press this near a point (px) takes it; this near the line, the point put in lies on it. */
const NEAR = 11;
/** Dragged this far over or under the box, a point goes. */
const OFF = 26;
const WORDS: Record<SpeedCurveId, string> = {
  custom: 'curveCustom', montage: 'curveMontage', hero: 'curveHero', bullet: 'curveBullet', jump: 'curveJump', flashIn: 'curveFlashIn', flashOut: 'curveFlashOut',
};

const said = (v: number) => `${Number(v.toPrecision(v < 10 ? 2 : 3))}×`;
const seconds = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
/** The line through the points, in a box `w` by `h`. */
function line(points: readonly SpeedPoint[], w: number, h: number, steps: number): string {
  let d = '';
  for (let i = 0; i <= steps; i++) d += `${i ? 'L' : 'M'}${((i / steps) * w).toFixed(2)} ${((1 - heightOf(speedOnLine(points, i / steps))) * h).toFixed(2)}`;
  return d;
}

/** Where along a clip as it plays a moment of the film is, by its file (0 to 1): the box's own measure. Null: not on it. */
export function alongClip(block: TimelineBlock, ms: number): number | null {
  if (!(ms >= block.startMs && ms <= block.endMs && block.endMs > block.startMs)) return null;
  const from = block.inMs ?? 0, span = partEndMs(block) - from;
  if (!(span > 0)) return null;
  const x = (sourceMsAt(block, ms - block.startMs) - from) / span;
  return Math.min(1, Math.max(0, block.reverse ? 1 - x : x));
}

/** Where along its clip the playhead was kept as its curve changed, and the moment that asked for: the film goes by frames, and a fast clip's are far apart. */
let kept: { id: string | undefined; ms: number; x: number } | null = null;
/** Where along the clip the playhead at rest is (alongClip), the place it was kept at if it is there still. */
function headAlong(block: TimelineBlock, ms: number): number | null {
  const x = alongClip(block, ms);
  return x != null && kept && kept.id === block.clipId && Math.abs(kept.ms - ms) < 22 ? kept.x : x;
}

/** The point the keyboard last moved, and of which clip: the panel is drawn again as the write lands, and the point takes the keyboard back. */
let keyed: { id: string; i: number; at: number } | null = null;

export interface SpeedCurveProps {
  t: T;
  /** Whose it is (the clip's id). */
  id: string;
  /** Its points as it has them; two at its one speed without a curve. Null: several clips, each with its own. */
  points: readonly SpeedPoint[] | null;
  /** It has a curve. */
  on: boolean;
  /** How long the part it plays lasts as shot (ms); and, for several clips, how long they last together at an average speed. */
  sourceMs: number;
  lengthAt?: (speed: number) => number;
  /** The clip the playhead is followed on; without one (several clips) no playhead is drawn. */
  block?: TimelineBlock;
  playhead?: PlayheadHost | null;
  /** Writes the points (null: no curve, as shot); what comes back says why not. `fresh`: one of the curves to start from. */
  onCommit: (points: SpeedPoint[] | null, fresh: boolean) => Promise<string | null> | void;
}

export function SpeedCurve({ t, id, points, on, sourceMs, lengthAt, block, playhead, onCommit }: SpeedCurveProps) {
  const [live, setLive] = React.useState<readonly SpeedPoint[] | null>(null);
  const [hot, setHot] = React.useState<number | null>(null);
  const plot = React.useRef<HTMLDivElement | null>(null);
  const handles = React.useRef<(HTMLElement | null)[]>([]);
  const drag = React.useRef<{ i: number; points: readonly SpeedPoint[]; was: readonly SpeedPoint[]; gone: boolean } | null>(null);
  const writing = React.useRef(0);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const waiting = React.useRef<readonly SpeedPoint[] | null>(null);
  const shown = live ?? points ?? pointsOf('custom');
  /* the clip's points as they are now, by value: written, undone, or another edit */
  const now = points?.map((p) => `${p.x} ${p.v}`).join(',') ?? '';
  React.useEffect(() => { writing.current++; if (!waiting.current && !drag.current) setLive(null); }, [now]);
  React.useEffect(() => {
    if (keyed?.id === id && performance.now() - keyed.at < 2000 && document.activeElement === document.body) handles.current[keyed.i]?.focus();
  }, [id, now]);

  const write = (next: readonly SpeedPoint[] | null, fresh = false) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    waiting.current = null;
    setLive(next ?? [{ x: 0, v: 1 }, { x: 1, v: 1 }]);
    const mine = ++writing.current;
    const seen = block && playhead && next && !fresh && !playhead.store.get().playing ? headAlong(block, playhead.store.get().ms) : null;
    void Promise.resolve(onCommit(next && [...next], fresh)).then((failed) => {
      if (writing.current === mine) setLive(null);
      if (failed || seen == null || playhead!.store.get().playing) return;
      kept = { id: block!.clipId, ms: momentWith(next!, block!, seen), x: seen };
      playhead!.onSeek(kept.ms);
    });
  };
  /* the keyboard's write waits for the last key; leaving, it is made now */
  const later = (next: readonly SpeedPoint[]) => {
    setLive(next);
    waiting.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => write(next), 400);
  };
  const flush = React.useRef(() => {});
  flush.current = () => { if (waiting.current) write(waiting.current); };
  React.useEffect(() => () => flush.current(), []);

  const place = (e: { clientX: number; clientY: number }) => {
    const r = plot.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: 1 - (e.clientY - r.top) / r.height, off: e.clientY < r.top - OFF || e.clientY > r.bottom + OFF, r };
  };
  const nearest = (e: { clientX: number; clientY: number }) => {
    const { r } = place(e);
    let best = -1, far = NEAR;
    shown.forEach((p, i) => {
      const d = Math.hypot(r.left + p.x * r.width - e.clientX, r.top + (1 - heightOf(p.v)) * r.height - e.clientY);
      if (d < far) { far = d; best = i; }
    });
    return best;
  };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    flush.current();
    let i = nearest(e), list = shown;
    if (i < 0) {
      if (shown.length >= CURVE_POINTS[1]) return;
      const { x, y, r } = place(e);
      const there = speedOnLine(shown, x);
      const added = withPoint(shown, x, Math.abs(heightOf(there) - y) * r.height < NEAR ? there : speedAtHeight(y));
      if (!added) return;
      ({ i, points: list } = added);
      setLive(list);
    }
    drag.current = { i, points: list, was: shown, gone: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    setHot(i);
    requestAnimationFrame(() => handles.current[i]?.focus({ preventScroll: true }));
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) { const i = nearest(e); setHot(i < 0 ? null : i); return; }
    e.stopPropagation();
    const { x, y, off } = place(e);
    const rest = off ? withoutPoint(d.points, d.i) : null;
    d.gone = Boolean(rest);
    setHot(rest ? null : d.i);
    setLive(rest ?? movedPoint(d.points, d.i, x, speedAtHeight(y)));
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    drag.current = null;
    const next = live;
    /* a point pressed and let go where it was writes nothing */
    if (!next || (next.length === d.was.length && next.every((p, i) => p.x === d.was[i]!.x && p.v === d.was[i]!.v))) { setLive(null); return; }
    write(next);
  };
  const cancel = () => { drag.current = null; setLive(null); setHot(null); };
  const drop = (i: number) => { const rest = withoutPoint(shown, i); if (rest) write(rest); };
  const key = (i: number) => (e: React.KeyboardEvent) => {
    const p = shown[i]!, far = e.shiftKey;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); drop(i); return; }
    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0, dy = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopPropagation();
    keyed = { id, i, at: performance.now() };
    later(movedPoint(shown, i, p.x + dx * (far ? 0.05 : 0.01), p.v * 10 ** (dy * (far ? 0.2 : 0.05))));
  };

  /* several clips, each with a curve of its own: the curves to start from alone, none of them on */
  const apart = !live && !points;
  const named = !apart && (on || live) ? curveNamed(shown) : null;
  const lasts = lengthAt ? lengthAt(averageOf(shown)) : sourceMs / averageOf(shown);
  return (
    <div data-speed-curve={apart ? 0 : shown.length} className={fieldStyles.rows}>
      <Tiles cols={4} ratio={1.7} label={t('plugin.cut.inspector.speedCurves')}>
        <Tile label={t('plugin.cut.inspector.curveNone')} on={!on && !live} onPick={() => { if (on) write(null, true); }} data-speed-curve-pick="none">
          <Ban size={18} strokeWidth={1.4} />
        </Tile>
        {SPEED_CURVES.map((c) => (
          <Tile key={c.id} label={t(`plugin.cut.inspector.${WORDS[c.id]}`)} on={named === c.id} onPick={() => write(pointsOf(c.id), true)} data-speed-curve-pick={c.id}>
            <svg viewBox="0 0 48 28" className={fieldStyles.sketch} aria-hidden><path d={line(pointsOf(c.id), 48, 28, 48)} /></svg>
          </Tile>
        ))}
      </Tiles>
      {apart ? null : (<>
      <div data-speed-box="" className={fieldStyles.curve} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onPointerLeave={() => { if (!drag.current) setHot(null); }}
        onDoubleClick={(e) => { const i = nearest(e); if (i >= 0) drop(i); }}>
        <span className={fieldStyles.scale} aria-hidden><b>10×</b><b>1×</b><b>0.1×</b></span>
        <div ref={plot} className={fieldStyles.plot}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            <path d="M0 0H100M0 100H100" className={fieldStyles.edge} />
            <path d="M0 50H100" className={fieldStyles.edge} data-one="" />
            <path d={line(shown, 100, 100, 200)} className={fieldStyles.bend} />
          </svg>
          {block && playhead ? <Head block={block} playhead={playhead} /> : null}
          {shown.map((p, i) => (
            <span key={i} ref={(el) => { handles.current[i] = el; }} tabIndex={0} role="slider" data-speed-point={i}
              aria-label={t('plugin.cut.inspector.curvePoint')} aria-orientation="vertical" aria-valuemin={0.1} aria-valuemax={10} aria-valuenow={p.v} aria-valuetext={said(p.v)}
              onKeyDown={key(i)} onBlur={() => flush.current()}
              {...(hot === i ? { 'data-hot': '' } : {})}
              className={fieldStyles.point} style={{ left: `${p.x * 100}%`, top: `${(1 - heightOf(p.v)) * 100}%` }}>
              <b style={{ translate: `calc(-50% + ${(0.5 - p.x) * 26}px) ${heightOf(p.v) > 0.78 ? '16px' : '-22px'}` }}>{said(p.v)}</b>
            </span>
          ))}
        </div>
      </div>
      <div className={fieldStyles.under}>
        <span data-speed-lasts="" title={t('plugin.cut.inspector.curveLengthTip')}>{seconds(sourceMs)}{on || live ? <> → <b>{seconds(lasts)}</b></> : null}</span>
        {block && playhead ? <AtHead t={t} block={block} playhead={playhead} points={shown} onPoints={(next) => write(next)} /> : null}
      </div>
      </>)}
    </div>
  );
}

/** The playhead on the box, moved as the film plays. */
function Head({ block, playhead }: { block: TimelineBlock; playhead: PlayheadHost }) {
  const paused = React.useSyncExternalStore(playhead.store.subscribe, playhead.store.get, playhead.store.get);
  const ms = useSteppedPlaybackTime(paused.playing ? playhead.clock : null, paused.ms, (at) => Math.round((alongClip(block, at) ?? -1) * 500));
  const x = paused.playing ? alongClip(block, ms) : headAlong(block, ms);
  return x == null ? null : <i data-speed-head="" className={fieldStyles.now} style={{ left: `${x * 100}%` }} />;
}

/** A point put in where the playhead is, on the line; or the one there taken out. */
function AtHead({ t, block, playhead, points, onPoints }: { t: T; block: TimelineBlock; playhead: PlayheadHost; points: readonly SpeedPoint[]; onPoints: (next: SpeedPoint[]) => void }) {
  const paused = React.useSyncExternalStore(playhead.store.subscribe, playhead.store.get, playhead.store.get);
  const x = headAlong(block, paused.ms);
  /* on a point: as near as a picture of the film gets to it, where the clip runs fast */
  const near = x == null ? 0 : Math.max(0.012, (speedAtMs(block, paused.ms - block.startMs) * 20) / (partEndMs(block) - (block.inMs ?? 0)));
  const here = x == null || paused.playing ? -1 : points.findIndex((p) => Math.abs(p.x - x) < near);
  const rest = here < 0 ? null : withoutPoint(points, here);
  const added = x == null || here >= 0 || points.length >= CURVE_POINTS[1] ? null : withPoint(points, x);
  const press = () => {
    const at = paused.playing ? alongClip(block, playhead.clock.get()) : x;
    const next = rest ?? (at == null ? null : withPoint(points, at)?.points ?? null);
    if (next) onPoints(next);
  };
  return (
    <button type="button" data-speed-at-head={rest ? 'remove' : 'add'} disabled={!rest && !added} onClick={press} className={fieldStyles.link}>
      {rest ? <Minus size={13} /> : <Plus size={13} />}
      {t(rest ? 'plugin.cut.inspector.curveRemove' : 'plugin.cut.inspector.curveAdd')}
    </button>
  );
}
