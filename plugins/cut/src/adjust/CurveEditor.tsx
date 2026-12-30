/**
 * A curve of a layer, edited by its points: the RGB curves (all three, red, green, blue: output against input, both in
 * ACEScct) and the hue curves (hue against hue, saturation against hue, luma against hue, saturation against luma and
 * against saturation). It is drawn as OpenColorIO fits and applies it (src/color/bspline), so what is seen is what plays.
 *
 * A click on the curve's box adds a point there; a point is dragged, and taken out by a double-click or dragged off
 * the box. Curves that bend a value round its own (hue, saturation, luma gains) are drawn flat at "as it is", up and down
 * from it: a colorist's hue curves. The others, and hue against hue, never go down (OpenColorIO takes no other, and the
 * whole grade would be lost): a point goes no higher or lower than those beside it.
 */
import * as React from 'react';
import { evalCurve, fitCurve, isIdentityCurve, type Points } from 'openfilm/color';
import { constrainDragPoint, constrainInsertPoint, curveSplineType, preciseCurvePoint, removesCurvePoint, type CurveKind } from './curve-constraints';

export type { CurveKind };

/** How a curve is shown: a line from corner to corner (output against input), or flat at as-it-is with a range. */
const SHOWN: Record<CurveKind, { flat: false } | { flat: true; mid: number; span: number }> = {
  master: { flat: false }, red: { flat: false }, green: { flat: false }, blue: { flat: false }, satSat: { flat: false },
  /* hue against hue: how far the hue turns, half a turn either way */
  hueHue: { flat: true, mid: 0, span: 0.5 },
  hueSat: { flat: true, mid: 1, span: 1 }, hueLum: { flat: true, mid: 1, span: 1 }, lumSat: { flat: true, mid: 1, span: 1 },
  satLum: { flat: true, mid: 1, span: 1 }, lumLum: { flat: false },
};
/** The line's color for each: the channel's, or the text's. */
const STROKE: Partial<Record<CurveKind, string>> = { red: '#ff6b5e', green: '#4fd47a', blue: '#5b8cff' };
/** Hue round from magenta, as OpenColorIO's hue curves count it: what the strip under a hue curve shows. */
const HUE_STRIP = 'linear-gradient(90deg, #ff00ff 0%, #ff0000 16.7%, #ffff00 33.3%, #00ff00 50%, #00ffff 66.7%, #0000ff 83.3%, #ff00ff 100%)';

export function CurveEditor({ kind, points, onPreview, onCommit, histogram, precision }: {
  precision?: { zh: boolean; disabled: boolean; keyed?: boolean };
  kind: CurveKind;
  points: Points;
  onPreview: (points: Points) => void;
  onCommit: (points: Points) => void;
  /** luma of the picture as graded, 256 bins: drawn behind an RGB curve */
  histogram?: readonly number[] | null;
}) {
  const shown = SHOWN[kind];
  const box = React.useRef<HTMLDivElement | null>(null);
  const canvas = React.useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = React.useState(0);
  const [live, setLive] = React.useState<Points | null>(null);
  const [hot, setHot] = React.useState<number | null>(null);
  const [selected, setSelected] = React.useState<{ index: number; count: number } | null>(null);
  const [locked, setLocked] = React.useState(false);
  const [warning, setWarning] = React.useState('');
  // Static CTF omits a straight curve. Keep a newly placed neutral point editable here.
  const [straight, setStraight] = React.useState<Points | null>(null);
  const identity = (p: Points) => isIdentityCurve({ points: p, slopes: p.map(() => 0) }, curveSplineType(kind));
  const neutral = precision && !precision.keyed && identity(points);
  React.useLayoutEffect(() => { if (!neutral) setStraight(null); }, [neutral]);
  const pts = live ?? (neutral && straight ? straight : points);
  const index = selected?.count === pts.length ? selected.index : -1;
  const point = pts[index];
  const pinned = (i: number) => !shown.flat && (i === 0 || i === pts.length - 1);
  const zh = precision?.zh;
  const focusGraph = () => box.current?.focus({ preventScroll: true });
  const select = (i: number, count = pts.length) => {
    setSelected(i < 0 ? null : { index: i, count });
    setWarning('');
  };
  const commit = (next: Points) => {
    if (precision) setStraight(!precision.keyed && identity(next) ? next : null);
    onCommit(next);
  };
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const h = shown.flat ? Math.round(size * 0.62) : size;

  /* a point's place in the box, and back: y up; a flat curve's value against its middle */
  const toBox = React.useCallback(([x, y]: [number, number]): [number, number] => {
    const v = shown.flat ? (kind === 'hueHue' ? y - x : y) : y;
    const yy = shown.flat ? 0.5 - (v - shown.mid) / (2 * shown.span) : 1 - v;
    return [x * size, yy * h];
  }, [shown, kind, size, h]);
  const fromBox = React.useCallback((px: number, py: number): [number, number] => {
    const x = Math.min(1, Math.max(0, px / size));
    const t = py / h;
    if (!shown.flat) return [x, Math.min(1, Math.max(0, 1 - t))];
    const v = shown.mid + (0.5 - t) * 2 * shown.span;
    const clamped = Math.min(shown.mid + shown.span, Math.max(shown.mid - shown.span, v));
    return [x, kind === 'hueHue' ? x + clamped : Math.max(0, clamped)];
  }, [shown, kind, size, h]);

  React.useEffect(() => {
    const c = canvas.current;
    if (!c || !size) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size * dpr); c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size, h);
    /* the picture's luma behind an RGB curve, faint */
    if (histogram && !shown.flat) {
      let max = 1;
      for (let i = 2; i < 254; i++) max = Math.max(max, histogram[i]!);
      g.fillStyle = 'rgba(255,255,255,0.06)';
      g.beginPath(); g.moveTo(0, h);
      for (let i = 0; i < 256; i++) g.lineTo((size * i) / 255, h - h * Math.min(1, Math.sqrt(histogram[i]! / max)));
      g.lineTo(size, h); g.closePath(); g.fill();
    }
    g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 1;
    for (const k of [0.25, 0.5, 0.75]) {
      g.beginPath(); g.moveTo(Math.round(size * k) + 0.5, 0); g.lineTo(Math.round(size * k) + 0.5, h); g.stroke();
      g.beginPath(); g.moveTo(0, Math.round(h * k) + 0.5); g.lineTo(size, Math.round(h * k) + 0.5); g.stroke();
    }
    /* as it is: the diagonal, or the middle */
    g.strokeStyle = 'rgba(255,255,255,0.16)'; g.setLineDash([3, 3]);
    g.beginPath();
    if (shown.flat) { g.moveTo(0, h / 2); g.lineTo(size, h / 2); } else { g.moveTo(0, h); g.lineTo(size, 0); }
    g.stroke(); g.setLineDash([]);
    /* the curve, as it is fitted and applied */
    const type = curveSplineType(kind);
    const fit = fitCurve({ points: pts.map(([x, y]) => [Math.fround(x), Math.fround(y)]), slopes: pts.map(() => 0) }, type);
    g.strokeStyle = STROKE[kind] ?? 'rgba(255,255,255,0.9)'; g.lineWidth = 1.5;
    g.beginPath();
    for (let i = 0; i <= 160; i++) {
      const x = i / 160;
      const identity = kind === 'hueHue' || !shown.flat ? x : shown.mid;
      const y = evalCurve(fit, x, identity);
      const [bx, by] = toBox([x, y]);
      if (i) g.lineTo(bx, by); else g.moveTo(bx, by);
    }
    g.stroke();
  }, [pts, kind, size, h, histogram, shown, toBox]);

  const drag = React.useRef<{ i: number; controller: AbortController } | null>(null);
  React.useEffect(() => () => drag.current?.controller.abort(), []);
  // Like inspector sliders, preview successive arrow presses immediately and save the burst as one step.
  const nudge = React.useRef<{ timer: ReturnType<typeof setTimeout>; points: Points } | null>(null);
  const finishNudge = (save: boolean) => {
    if (!nudge.current) return;
    const { timer, points } = nudge.current;
    clearTimeout(timer);
    nudge.current = null;
    setLive(null);
    if (save) commit(points);
  };
  React.useEffect(() => () => { if (nudge.current) clearTimeout(nudge.current.timer); }, []);
  const adjust = (axis: 0 | 1, value: string | number, step = false) => {
    if (!point || precision?.disabled || (axis === 0 && (locked || pinned(index)))) return;
    const next = preciseCurvePoint(kind, pts, index, axis, value);
    if (!next) {
      setWarning(zh ? '坐标无效或越过相邻点，已保留原值。' : 'Invalid coordinate or crossed neighbor. Kept the previous value.');
      return;
    }
    setWarning('');
    if (next[index]![axis] === point[axis]) return;
    if (!step) { commit(next); return; }
    if (nudge.current) clearTimeout(nudge.current.timer);
    nudge.current = { points: next, timer: setTimeout(() => finishNudge(true), 240) };
    setLive(next);
    onPreview(next);
  };
  const remove = (i: number) => {
    if (i < 0 || pinned(i) || pts.length <= 2 || precision?.disabled) return;
    finishNudge(false);
    select(-1);
    commit(pts.filter((_, k) => k !== i));
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) { finishNudge(true); return; }
    if (!['Delete', 'Backspace', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') { finishNudge(true); select(-1); return; }
    if (!point || drag.current || precision?.disabled) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { focusGraph(); remove(index); return; }
    const axis = e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? 0 : 1;
    const sign = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 1;
    adjust(axis, Math.round((point[axis] + sign * (e.shiftKey ? 0.05 : 0.01)) * 1e5) / 1e5, true);
  };
  const near = (px: number, py: number) => pts.findIndex((p) => { const [bx, by] = toBox(p); return Math.hypot(bx - px, by - py) < 8; });
  const local = (e: Pick<PointerEvent, 'clientX' | 'clientY'>) => { const r = box.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || drag.current || precision?.disabled) return;
    finishNudge(true);
    const [px, py] = local(e);
    let i = near(px, py);
    let list = pts.map((p) => [...p] as [number, number]);
    if (i < 0) {
      const [x, y] = fromBox(px, py);
      const inserted = constrainInsertPoint(kind, list, x, y);
      list = inserted.points;
      i = inserted.index;
    }
    const inserted = list.length !== pts.length;
    if (precision) {
      e.preventDefault();
      focusGraph();
      select(i, list.length);
    }
    const controller = new AbortController();
    drag.current = { i, controller };
    const { pointerId } = e;
    e.currentTarget.setPointerCapture(pointerId);
    let latest = list;
    let changed = inserted || !precision;
    if (changed) { setLive(list); onPreview(list); }
    // Some hosts stop delivering events to the box as soon as the pointer leaves it.
    const options = { capture: true, signal: controller.signal };
    const at = (event: PointerEvent) => {
      const [x, y] = local(event);
      if (removesCurvePoint(kind, i, list.length, x, y, size, h)) return list.filter((_, k) => k !== i);
      return constrainDragPoint(kind, list, i, ...fromBox(x, y), locked);
    };
    window.addEventListener('pointermove', (event) => {
      if (event.pointerId !== pointerId) return;
      changed = true;
      latest = at(event);
      setLive(latest); onPreview(latest);
    }, options);
    const finish = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      controller.abort();
      drag.current = null;
      setLive(null);
      const dropped = event.type === 'pointerup' && removesCurvePoint(kind, i, list.length, ...local(event), size, h);
      if (!changed && !dropped) return;
      const next = dropped ? at(event) : latest;
      if (next.length !== list.length) select(-1);
      commit(next);
    };
    window.addEventListener('pointerup', finish, options);
    window.addEventListener('pointercancel', finish, options);
  };
  const dbl = (e: React.MouseEvent) => {
    const r = box.current!.getBoundingClientRect();
    const i = near(e.clientX - r.left, e.clientY - r.top);
    remove(i);
  };

  return (
    <div className="flex flex-col gap-1" data-curve-precision={precision ? '' : undefined}>
      <div ref={box} className="relative w-full cursor-crosshair touch-none select-none overflow-visible rounded-[6px] bg-black/40" style={{ height: h || undefined, aspectRatio: h ? undefined : shown.flat ? '1 / 0.62' : '1 / 1' }}
        // Undo briefly disables editing while the layer reloads. Removing tabIndex would send Delete to the timeline.
        tabIndex={precision ? (precision.disabled ? -1 : 0) : undefined} aria-disabled={precision?.disabled} onKeyDown={precision ? onKey : undefined}
        onBlur={() => finishNudge(true)} onPointerDown={down} onPointerMove={(e) => { if (!drag.current) setHot(near(...local(e))); }} onPointerLeave={() => setHot(null)} onDoubleClick={dbl}>
        <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
        {pts.map((p, i) => {
          const [bx, by] = toBox(p);
          const dot = `pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border ${hot === i || drag.current?.i === i ? 'border-white bg-white' : 'border-white/80 bg-black'}`;
          if (!precision) return <span key={i} className={dot} style={{ left: bx, top: by }} />;
          return <button key={i} type="button" className={`${dot} aria-pressed:ring-2 aria-pressed:ring-[var(--accent)]`} style={{ left: bx, top: by }}
            aria-pressed={index === i} aria-label={`${zh ? '控制点' : 'Point'} ${i + 1}`} disabled={precision.disabled}
            onFocus={() => select(i)} onClick={() => select(i)} />;
        })}
      </div>
      {kind.startsWith('hue') ? <div className="h-1.5 rounded-full opacity-70" style={{ background: HUE_STRIP }} /> : null}
      {precision && <div className="mt-1 flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
        <div className="flex items-center gap-2">
          {([0, 1] as const).map(axis => {
            const label = axis === 0 ? (zh ? '输入' : 'Input') : (zh ? '输出' : 'Output');
            const value = point ? String(Number(point[axis].toFixed(5))) : '';
            return <label key={axis} className="flex min-w-0 flex-1 items-center gap-1 whitespace-nowrap">{label}
              <input key={`${index}-${value}`} inputMode="decimal" placeholder="—" defaultValue={value}
                className="min-w-0 flex-1 rounded-[4px] bg-[var(--bg-field)] px-1.5 py-1 text-right tabular-nums text-[var(--text)] disabled:opacity-50"
                disabled={precision.disabled || !point || (axis === 0 && (locked || pinned(index)))}
                onFocus={e => e.currentTarget.select()}
                onKeyDown={e => {
                  if (e.key !== 'Escape' && e.key !== 'Enter') return;
                  e.preventDefault(); e.stopPropagation();
                  if (e.key === 'Escape') e.currentTarget.value = value;
                  focusGraph();
                }}
                onBlur={e => {
                  if (e.currentTarget.value !== value) adjust(axis, e.currentTarget.value);
                  e.currentTarget.value = value;
                }} />
            </label>;
          })}
        </div>
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-1"><input type="checkbox" checked={locked} disabled={precision.disabled}
            onChange={e => { setLocked(e.currentTarget.checked); focusGraph(); }} />{zh ? '锁输入' : 'Lock input'}</label>
          <button type="button" disabled={precision.disabled || !point || pinned(index) || pts.length <= 2}
            className="hover:text-[var(--text)] disabled:opacity-40" onClick={() => { remove(index); focusGraph(); }}>{zh ? '删除点' : 'Delete point'}</button>
        </div>
        <span role="status" className={warning ? 'text-amber-400' : ''}>{warning || (zh ? '选点后用方向键微调 0.01，按住 Shift 调 0.05。' : 'Select a point. Arrows move 0.01, Shift moves 0.05.')}</span>
      </div>}
    </div>
  );
}
