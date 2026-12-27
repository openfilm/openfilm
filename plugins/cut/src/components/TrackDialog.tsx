import React from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Minus, Paintbrush, Pause, Play, Plus, Scan, ShieldCheck, Undo2 } from 'lucide-react';
import { filmApi, partEndMs, sourceMsAt, speedRange, type CutoutKey, type CutoutResult, type EraseStroke, type TimelineBlock } from '@openfilm/film/page';
import type { MediaSources, ProjectFile } from 'openfilm/studio';
import { useT, useVideoPlayback } from 'openfilm/studio/react';
import { Card, CardActions, CardButton } from 'openfilm/studio/ui';

export type TrackSelection = {
  block: TimelineBlock; file: ProjectFile; id: string | undefined; timeMs: number; apply: (id: string) => void;
  erase?: boolean;
};
type Brush = 'paint' | 'protect';
type Tool = 'include' | 'exclude' | 'box' | Brush;
type XY = [number, number];
const bound = (x: number) => Math.max(0, Math.min(1, x));
function position(e: React.PointerEvent<HTMLElement>): XY {
  const r = e.currentTarget.getBoundingClientRect();
  return [bound((e.clientX - r.left) / Math.max(1, r.width)), bound((e.clientY - r.top) / Math.max(1, r.height))];
}
function rectangle(a: XY, b: XY): NonNullable<CutoutKey['box']> {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

const MAX_STROKES = 256, MAX_POINTS = 8192;
/** Draw the latest segment directly while dragging. Repaint the whole frame only on a resize, undo or frame change. */
function drawStroke(canvas: HTMLCanvasElement, stroke: EraseStroke, start = 0) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  const radius = stroke.radius * Math.min(width, height);
  ctx.fillStyle = ctx.strokeStyle = stroke.keep ? '#22c55e' : '#0ea5e9';
  ctx.lineWidth = radius * 2;
  ctx.lineCap = ctx.lineJoin = 'round';
  const [x, y] = stroke.points[start]!;
  ctx.beginPath();
  if (stroke.points.length === 1) {
    ctx.arc(x * width, y * height, radius, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.moveTo(x * width, y * height);
    for (let i = start + 1; i < stroke.points.length; i++) {
      const [px, py] = stroke.points[i]!;
      ctx.lineTo(px * width, py * height);
    }
    ctx.stroke();
  }
}

function BrushOverlay({ frame, brush, strokes, radius, all, onCommit, onLimit }: {
  frame: number; brush: Brush | null; strokes: EraseStroke[]; radius: number; all: boolean;
  onCommit: (stroke: EraseStroke) => void; onLimit: () => void;
}) {
  const base = React.useRef<HTMLCanvasElement>(null);
  const surface = React.useRef<HTMLCanvasElement>(null);
  const cursor = React.useRef<HTMLDivElement>(null);
  const drawing = React.useRef<{ pointer: number; stroke: EraseStroke; room: number; full: boolean } | null>(null);
  const redraw = React.useCallback(() => {
    const canvas = surface.current;
    if (!canvas || !base.current) return;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    base.current.width = canvas.width = Math.round(canvas.clientWidth * scale);
    base.current.height = canvas.height = Math.round(canvas.clientHeight * scale);
    /* The renderer always applies single-frame corrections on top, regardless of drawing order. */
    for (const stroke of strokes) {
      if (stroke.all) drawStroke(base.current, stroke);
      else if (stroke.frame === frame) drawStroke(canvas, stroke);
    }
    if (drawing.current) drawStroke(drawing.current.stroke.all ? base.current : canvas, drawing.current.stroke);
  }, [frame, strokes]);
  React.useLayoutEffect(() => {
    const observer = new ResizeObserver(redraw);
    observer.observe(surface.current!);
    redraw();
    return () => observer.disconnect();
  }, [redraw]);
  const addPoint = (e: React.PointerEvent<HTMLCanvasElement>, point: XY) => {
    const current = drawing.current;
    if (!current || current.pointer !== e.pointerId || current.full) return;
    const { points } = current.stroke;
    const [x, y] = points.at(-1)!;
    const canvas = e.currentTarget;
    const distance = Math.hypot((point[0] - x) * canvas.width, (point[1] - y) * canvas.height);
    if (distance < Math.max(1, current.stroke.radius * Math.min(canvas.width, canvas.height) / 5)) return;
    if (points.length >= current.room) { current.full = true; onLimit(); return; }
    points.push(point);
    drawStroke(current.stroke.all ? base.current! : canvas, current.stroke, points.length - 2);
  };
  return <>
    <div className="pointer-events-none absolute inset-0 opacity-60">
      <canvas ref={base} data-erase-base="" className="absolute inset-0 h-full w-full" />
      <canvas ref={surface} data-erase-strokes="" className="absolute inset-0 h-full w-full touch-none"
        style={{ pointerEvents: brush ? 'auto' : 'none' }}
        onPointerDown={e => {
          e.stopPropagation();
          if (!brush || !e.isPrimary || e.button !== 0 || drawing.current) return;
          const room = MAX_POINTS - strokes.reduce((n, stroke) => n + stroke.points.length, 0);
          if (strokes.length >= MAX_STROKES || room <= 0) { onLimit(); return; }
          e.currentTarget.setPointerCapture(e.pointerId);
          const stroke = { frame, radius, keep: brush === 'protect', points: [position(e)], ...(all ? { all: true } : {}) };
          drawing.current = { pointer: e.pointerId, stroke, room, full: false };
          drawStroke(all ? base.current! : e.currentTarget, stroke);
        }}
        onPointerMove={e => {
          const point = position(e);
          if (cursor.current) {
            const diameter = radius * 2 * Math.min(e.currentTarget.clientWidth, e.currentTarget.clientHeight);
            Object.assign(cursor.current.style, { display: 'block', left: point[0] * 100 + '%', top: point[1] * 100 + '%', width: diameter + 'px', height: diameter + 'px' });
          }
          addPoint(e, point);
        }}
        onPointerLeave={() => { if (cursor.current) cursor.current.style.display = 'none'; }}
        onPointerUp={e => {
          e.stopPropagation();
          const current = drawing.current;
          if (!current || current.pointer !== e.pointerId) return;
          addPoint(e, position(e));
          drawing.current = null;
          onCommit(current.stroke);
        }}
        onLostPointerCapture={e => {
          if (drawing.current?.pointer === e.pointerId) { drawing.current = null; redraw(); }
        }} />
    </div>
    {brush ? <div ref={cursor} className="pointer-events-none absolute hidden -translate-x-1/2 -translate-y-1/2 rounded-full border border-white ring-1 ring-black/60" /> : null}
  </>;
}

/** Only prepare a playback copy when the clip can actually be selected. */
function TrackPicture({ file, sources, time, children }: {
  file: ProjectFile; sources: MediaSources; time: number; children: React.ReactNode;
}) {
  const t = useT();
  const video = useVideoPlayback(file, sources);
  const player = React.useRef<HTMLVideoElement>(null);
  const seek = () => { if (player.current?.readyState) player.current.currentTime = time; };
  React.useEffect(seek, [time]);
  return <div className="flex min-h-28 items-center justify-center overflow-hidden rounded-lg bg-black">
    {video.failed || video.preparing ? <p className="text-xs text-white/80">{video.failed ? t('plugin.cut.media.cannotPreview') : video.message(t)}</p> :
      <div className="relative max-w-full select-none">
        <video key={video.src} src={video.src} ref={player} muted playsInline preload="auto" onLoadedMetadata={seek}
          onError={video.onError} className="block max-h-[51vh] max-w-full" />
        {children}
      </div>}
  </div>;
}

/** Compare at the same source time. The new file starts at zero, the original can start far into a longer video. */
function EraseReview({ path, file, sources, from, to, last }: {
  path: string; file: ProjectFile; sources: MediaSources; from: number; to: number; last: number;
}) {
  const t = useT();
  const [original, setOriginal] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const [time, setTime] = React.useState(0);
  const player = React.useRef<HTMLVideoElement>(null);
  const offset = original ? from : 0;
  const length = to - from;
  const video = useVideoPlayback(original ? file : {
    path, name: path.split('/').pop()!, dir: path.slice(0, Math.max(0, path.lastIndexOf('/'))), kind: 'video', size: 0, mtimeMs: 0,
  }, sources);
  const seek = (seconds: number) => {
    setTime(seconds);
    if (player.current?.readyState) player.current.currentTime = offset + Math.min(seconds, last);
  };
  const toggle = () => {
    const v = player.current;
    if (!v) return;
    if (!v.paused) { v.pause(); return; }
    if (time >= last || v.ended) seek(0);
    void v.play().catch(() => setPlaying(false));
  };
  const compare = (before: boolean) => {
    if (before === original) return;
    const v = player.current;
    if (v?.readyState) {
      v.pause();
      setTime(Math.max(0, Math.min(length, v.currentTime - offset)));
    }
    setPlaying(false);
    setOriginal(before);
  };
  const tab = 'rounded-md px-3 py-1 text-xs aria-pressed:bg-[var(--primary)] aria-pressed:text-[var(--on-primary)]';
  /* timeupdate alone may arrive several frames into the next shot of the source. */
  React.useEffect(() => {
    const v = player.current;
    if (!playing || !original || !v) return;
    let request: number;
    const check = () => {
      if (v.paused) return;
      if (v.currentTime >= to) { v.pause(); v.currentTime = from + last; }
      else request = requestAnimationFrame(check);
    };
    request = requestAnimationFrame(check);
    return () => cancelAnimationFrame(request);
  }, [playing, original, from, to, last]);
  return <>
    <div className="my-2 flex items-center justify-center gap-1">
      <button type="button" data-erase-original="" className={tab} aria-pressed={original} onClick={() => compare(true)}>{t('plugin.cut.erase.original')}</button>
      <button type="button" data-erase-after="" className={tab} aria-pressed={!original} onClick={() => compare(false)}>{t('plugin.cut.erase.after')}</button>
    </div>
    <div className="flex min-h-28 items-center justify-center overflow-hidden rounded-lg bg-black">
      {video.failed || video.preparing ? <p className="text-xs text-white/80">{video.failed ? t('plugin.cut.media.cannotPreview') : video.message(t)}</p> :
        <video key={video.src} ref={player} src={video.src} data-erase-result={original ? 'original' : 'after'} muted playsInline preload="auto"
          onError={video.onError} className="block max-h-[51vh] max-w-full" onLoadedMetadata={() => seek(time)}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onTimeUpdate={e => {
            const v = e.currentTarget;
            if (v.currentTime >= offset + length) { v.pause(); seek(length); }
            else setTime(Math.max(0, v.currentTime - offset));
          }} />}
    </div>
    <div className="mt-2 flex items-center gap-2 text-xs">
      <button type="button" data-erase-play="" disabled={video.failed || video.preparing} className="grid h-7 w-7 place-items-center rounded hover:bg-[var(--bg-hover)] disabled:opacity-40"
        aria-label={t(playing ? 'plugin.cut.assetDrawer.pause' : 'plugin.cut.assetDrawer.play')} onClick={toggle}>
        {playing ? <Pause size={15} /> : <Play size={15} />}
      </button>
      <input type="range" min={0} max={length} step="any" value={time} aria-label={t('plugin.cut.assetDrawer.seek')} disabled={video.failed || video.preparing}
        onChange={e => seek(Number(e.target.value))} className="min-w-0 flex-1 accent-[var(--accent)]" />
      <span className="tabular-nums">{time.toFixed(1)} / {length.toFixed(1)} s</span>
    </div>
    <p className="mt-1 break-all text-[11px] text-[var(--text-muted)]" data-erase-path="">{path}</p>
  </>;
}

export function TrackDialog({ selection, sources, projectId, fps, onClose, onEraseApply }: {
  selection: TrackSelection; sources: MediaSources; projectId: string; fps: number; onClose: () => void;
  onEraseApply?: (path: string) => Promise<string | null>;
}) {
  const t = useT();
  const { file, block, erase } = selection;
  const eraseLabel = (key: string) => t('plugin.cut.erase.' + key);
  const label = (key: string) => erase && ['title', 'hint', 'include', 'exclude', 'needPositive', 'ready', 'stop'].includes(key)
    ? eraseLabel(key) : t('plugin.cut.tracking.' + key);
  const from = (block.inMs ?? 0) / 1000;
  const to = partEndMs(block) / 1000;
  /* a mask for each picture of the file the film shows; along a curve as close together as its slowest part needs them,
     and no closer than footage is mostly shot */
  const rate = Math.min(block.curve ? 60 : 240, fps / speedRange(block)[0]);
  const count = Math.max(1, Math.ceil((to - from) * rate - 1e-7));
  const tooLong = erase && (to - from > 15 + 1e-7 || count > 450);
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, i));
  const [frame, setFrame] = React.useState(() =>
    clamp(Math.round((sourceMsAt(block, selection.timeMs - block.startMs) / 1000 - from) * rate) - (block.reverse ? 1 : 0)));
  const [keys, setKeys] = React.useState<CutoutKey[]>([]);
  const [undo, setUndo] = React.useState<CutoutKey[][]>([]);
  const [chosen, setTool] = React.useState<Tool>(erase ? 'box' : 'include');
  const [drag, setDrag] = React.useState<{ start: XY; end: XY } | null>(null);
  const [track, setTrack] = React.useState<string>();
  /* These belong to the source frames. Changing an anchor invalidates only the generated masks. */
  const [strokes, setStrokes] = React.useState<EraseStroke[]>([]);
  const [reference, setReference] = React.useState<number>();
  const [radius, setRadius] = React.useState(.035);
  const [allFrames, setAllFrames] = React.useState(false);
  const refine = Boolean(erase && track);
  const tool = !refine && (chosen === 'paint' || chosen === 'protect') ? 'box' : chosen;
  const brush = tool === 'paint' || tool === 'protect' ? tool : null;
  const painted = React.useMemo(() => [...new Set(strokes.filter(s => !s.all).map(s => s.frame))].sort((a, b) => a - b), [strokes]);
  const globalCount = strokes.filter(s => s.all).length;
  const undoIndex = strokes.findLastIndex(s => s.all || s.frame === frame);
  const undoLabel = eraseLabel(strokes[undoIndex]?.all ? 'undoAllFrames' : 'undo');
  const [mask, setMask] = React.useState<string>();
  const [problem, setProblem] = React.useState('');
  const [busy, setBusy] = React.useState<'start' | 'preview' | 'read' | 'erase' | 'apply' | null>(selection.id ? 'read' : null);
  const [path, setPath] = React.useState<string>();
  const [status, setStatus] = React.useState<CutoutResult>({});
  const run = React.useRef(0);
  const token = React.useRef<string | undefined>(undefined);
  const current = keys.find(k => k.frame === frame);
  const box = drag ? rectangle(drag.start, drag.end) : current?.box;
  const stop = React.useCallback(() => {
    run.current++;
    if (token.current) void filmApi.cutout(projectId, { action: 'cancel', token: token.current }).catch(() => {});
    token.current = undefined;
  }, [projectId]);
  React.useEffect(() => stop, [stop]);
  React.useEffect(() => {
    if (!selection.id) return;
    let disposed = false;
    void filmApi.cutout(projectId, { action: 'read', id: selection.id }).then(({ spec }) => {
      if (disposed || !spec) return;
      if (spec.src !== file.path) { setProblem(label('changed')); return; }
      // Preserve source coordinates after a trim or a project frame-rate change.
      const adjusted = spec.keys.map(k => ({ ...k, frame: Math.round((spec.from + k.frame / spec.fps - from) * rate) }));
      setKeys([...new Map(adjusted.filter(k => k.frame >= 0 && k.frame < count).map(k => [k.frame, k])).values()]);
      if (spec.from === from && spec.to === to && spec.fps === rate) setTrack(selection.id);
      else setProblem(label('changed'));
    }).catch(e => { if (!disposed) setProblem(e.message); }).finally(() => { if (!disposed) setBusy(null); });
    return () => { disposed = true; };
  }, [selection.id, projectId, file.path, from, to, rate, count]);
  React.useEffect(() => {
    setMask(undefined);
    if (!track || path) return;
    let disposed = false;
    const timer = window.setTimeout(() => {
      void filmApi.cutout(projectId, { action: 'read', id: track, frame }).then(result => {
        if (!disposed) setMask(result.png);
      }).catch(e => { if (!disposed) { setProblem(e.message); setTrack(undefined); } });
    }, 50);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [projectId, frame, track, path]);
  function change(next: CutoutKey[], remember = true) {
    if (remember) setUndo(history => [...history.slice(-63), keys]);
    setKeys(next.sort((a, b) => a.frame - b.frame));
    setTrack(undefined);
    setMask(undefined);
    setProblem('');
  }
  function pick(e: React.PointerEvent<HTMLDivElement>) {
    if (busy || brush || !drag) return;
    const [x, y] = position(e);
    setDrag(null);
    const next: CutoutKey = current ? { ...current } : { frame, points: [] };
    if (tool === 'box') {
      const [l, top, r, b] = rectangle(drag.start, [x, y]);
      if (r - l < .005 || b - top < .005) return;
      next.box = [l, top, r, b];
    } else {
      if (!current && tool === 'exclude') { setProblem(label('needPositive')); return; }
      next.points = [...next.points, [x, y, tool === 'include' ? 1 : 0]];
    }
    change([...keys.filter(k => k.frame !== frame), next]);
  }
  async function process(action: 'preview' | 'start' | 'erase') {
    if (busy || tooLong || (action === 'erase' && !track)) return;
    const generation = ++run.current;
    setStatus({}); setProblem(''); setBusy(action);
    try {
      const spec = { src: file.path, fps: rate, from, to, keys: action === 'preview' && current ? [current] : keys };
      let result = await filmApi.cutout(projectId, action === 'erase' ? {
        action, id: track!, spec, ...(reference != null ? { reference } : {}), ...(strokes.length ? { strokes } : {}),
      } : { action, spec });
      if (!result.token) throw new Error(result.error || (action === 'erase' ? eraseLabel('failed') : label('failed')));
      const job = result.token;
      if (run.current !== generation) {
        await filmApi.cutout(projectId, { action: 'cancel', token: job });
        return;
      }
      token.current = job;
      while (result.running && generation === run.current) {
        setStatus(result);
        await new Promise(resolve => window.setTimeout(resolve, 350));
        if (generation !== run.current) return;
        result = await filmApi.cutout(projectId, { action: 'status', token: job });
      }
      if (generation !== run.current) return;
      token.current = undefined;
      if (result.error) throw new Error(result.error);
      if (action === 'erase') {
        if (!result.path) throw new Error(eraseLabel('failed'));
        setPath(result.path);
      } else {
        if (result.png) setMask(result.png);
        if (result.id) setTrack(result.id);
      }
      setStatus(result);
    } catch (error) {
      if (generation === run.current) {
        if (token.current) stop();
        setBusy(null);
        const message = error instanceof Error ? error.message : action === 'erase' ? eraseLabel('failed') : label('failed');
        if (message === 'eraseChanged') setTrack(undefined);
        setProblem(message);
      }
    } finally {
      if (generation === run.current) { token.current = undefined; setBusy(null); }
    }
  }
  async function applyErase() {
    if (!onEraseApply || !path || busy) return;
    setBusy('apply');
    setProblem('');
    try {
      const error = await onEraseApply(path);
      if (error === null) onClose();
      else setProblem(error || eraseLabel('failed'));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : eraseLabel('failed'));
    } finally { setBusy(null); }
  }
  const tools = [['include', Plus], ['exclude', Minus], ['box', Scan]] as const;
  const brushes = [['paint', Paintbrush], ['protect', ShieldCheck]] as const;
  const iconButton = 'grid h-7 w-7 place-items-center rounded hover:bg-[var(--bg-hover)] disabled:opacity-40';
  const toolButton = 'flex h-7 items-center gap-1.5 rounded-md px-2 hover:bg-[var(--bg-hover)] aria-pressed:bg-[var(--primary)] aria-pressed:text-[var(--on-primary)]';
  const message = erase && ['eraseMotion', 'eraseEmpty', 'eraseChanged'].includes(problem) ? eraseLabel(problem) : problem;
  const error = message ? <p role="alert" className="mt-2 break-words text-xs text-[var(--err)]">{message}</p> : null;
  const dialog = (body: string, children: React.ReactNode) => createPortal(
    <div data-popover-panel="" className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div role="dialog" aria-modal="true" aria-label={label('title')} data-track-dialog="" data-erase-dialog={erase ? '' : undefined}
        className="max-h-full w-full max-w-[800px] overflow-auto text-[var(--text)]"
        onKeyDown={e => e.stopPropagation()}>
        <Card title={label('title')} body={body} {...(busy !== 'apply' ? { onClose } : {})}>{children}</Card>
      </div>
    </div>, document.body);
  if (tooLong) return dialog(eraseLabel('limit'), <>
    <p data-erase-limit="" className="mt-2 text-xs tabular-nums text-[var(--text-muted)]">
      {eraseLabel('range').replace('{seconds}', (to - from).toFixed(2)).replace('{frames}', String(count))}
    </p>
    <CardActions><CardButton weight="primary" onClick={onClose}>{t('plugin.cut.confirm.cancel')}</CardButton></CardActions>
  </>);
  if (path) return dialog(eraseLabel('saved'), <>
    <EraseReview path={path} file={file} sources={sources} from={from} to={to} last={(count - 1) / rate} />
    {error}
    <CardActions className="flex-wrap">
      <CardButton weight="secondary" data-erase-edit="" disabled={!!busy} className="mr-auto"
        onClick={() => { setPath(undefined); setProblem(''); setStatus({}); }}>{eraseLabel('edit')}</CardButton>
      <CardButton weight="quiet" disabled={!!busy} onClick={onClose}>{t('plugin.cut.confirm.cancel')}</CardButton>
      <CardButton weight="primary" data-erase-apply="" disabled={!!busy || !onEraseApply}
        onClick={() => void applyErase()}>{eraseLabel(busy ? 'applying' : 'apply')}</CardButton>
    </CardActions>
  </>);
  return dialog(label('hint'), <>
    {erase ? <p className="mt-1 text-[11px] text-[var(--text-muted)]">{eraseLabel('models')}</p> : null}
    <div className="my-3 flex flex-wrap items-center gap-2 text-[11.5px]">
      {tools.map(([name, Icon]) => <button key={name} type="button" data-track-tool={name} aria-pressed={tool === name}
        disabled={!!busy} onClick={() => setTool(name)} className={toolButton}>
        <Icon size={14} />{label(name)}
      </button>)}
      <button type="button" className={iconButton + ' ml-auto'} aria-label={label('undo')} title={label('undo')}
        disabled={!undo.length || !!busy} onClick={() => { change(undo.at(-1)!, false); setUndo(undo.slice(0, -1)); }}>
        <Undo2 size={14} />
      </button>
      <CardButton weight="quiet" disabled={!current || !!busy} onClick={() => change(keys.filter(k => k.frame !== frame))}>{label('clear')}</CardButton>
      <CardButton weight="secondary" data-track-preview="" disabled={!current || !!busy} onClick={() => void process('preview')}>{label('preview')}</CardButton>
    </div>
    {refine ? <div className="mb-2 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-2 text-[11.5px]">
      {brushes.map(([name, Icon]) => <button key={name} type="button" data-track-tool={name} aria-pressed={tool === name}
        disabled={!!busy} onClick={() => setTool(name)} className={toolButton}>
        <Icon size={14} className={name === 'paint' ? 'text-sky-500' : 'text-green-500'} />{eraseLabel(name)}
      </button>)}
      {brush ? <label className="flex min-w-32 flex-1 items-center gap-2">
        {eraseLabel('radius')}
        <input type="range" min={.005} max={.15} step={.005} value={radius} data-erase-radius=""
          disabled={!!busy} className="min-w-12 flex-1 accent-[var(--accent)]" onChange={e => setRadius(Number(e.target.value))} />
        <span className="w-9 text-right tabular-nums">{Math.round(radius * 1000) / 10}%</span>
      </label> : null}
      <button type="button" className={iconButton} aria-label={undoLabel} title={undoLabel} data-erase-undo=""
        disabled={!!busy || undoIndex < 0} onClick={() => { setStrokes(items => items.filter((_, i) => i !== undoIndex)); setProblem(''); }}>
        <Undo2 size={14} />
      </button>
      {brush ? <label className="flex items-center gap-1.5">
        <input type="checkbox" data-erase-all="" className="accent-[var(--accent)]" checked={allFrames} disabled={!!busy}
          onChange={e => setAllFrames(e.target.checked)} />
        {eraseLabel('allFrames')}
      </label> : <span className="text-[11px] text-[var(--text-muted)]">{eraseLabel('brushHint')}</span>}
    </div> : erase && (strokes.length || reference != null) ? (
      <p className="mb-2 text-[11px] text-[var(--text-muted)]">{eraseLabel('retained')}</p>
    ) : null}
    <TrackPicture file={file} sources={sources} time={from + frame / rate}>
      <div className="absolute inset-0 cursor-crosshair touch-none" data-track-picture=""
        onPointerDown={e => {
          if (busy || brush || !e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ start: position(e), end: position(e) });
        }}
        onPointerMove={e => { if (drag && tool === 'box') setDrag({ ...drag, end: position(e) }); }}
        onPointerUp={pick} onPointerCancel={() => setDrag(null)}>
        {mask ? <div data-track-mask="" className="pointer-events-none absolute inset-0 bg-cyan-400/45"
          style={{ maskImage: 'url(' + mask + ')', maskSize: '100% 100%' }} /> : null}
        {box ? <div className="pointer-events-none absolute border-2 border-cyan-300 bg-cyan-200/10"
          style={{ left: box[0] * 100 + '%', top: box[1] * 100 + '%', width: (box[2] - box[0]) * 100 + '%', height: (box[3] - box[1]) * 100 + '%' }} /> : null}
        {current?.points.map(([x, y, plus], i) => (
          <span key={i} className={'pointer-events-none absolute grid h-5 w-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white text-white shadow-md ' + (plus ? 'bg-emerald-600' : 'bg-red-600')}
            style={{ left: x * 100 + '%', top: y * 100 + '%' }}>{plus ? <Plus size={13} /> : <Minus size={13} />}</span>
        ))}
        {refine ? <BrushOverlay key={frame} frame={frame} strokes={strokes} radius={radius} all={allFrames} brush={busy ? null : brush}
          onCommit={stroke => setStrokes(items => [...items, stroke])} onLimit={() => setProblem(eraseLabel('limitBrush'))} /> : null}
      </div>
    </TrackPicture>
    <div className="mt-2 flex items-center gap-1 text-xs">
      <button type="button" className={iconButton} aria-label={label('prev')} disabled={!!busy || frame === 0} onClick={() => setFrame(frame - 1)}><ChevronLeft size={15} /></button>
      <input type="range" min={0} max={count - 1} step={1} disabled={!!busy} value={frame} aria-label={label('frame')}
        onChange={e => setFrame(Number(e.target.value))} className="min-w-0 flex-1 accent-[var(--accent)]" />
      <button type="button" className={iconButton} aria-label={label('next')} disabled={!!busy || frame === count - 1} onClick={() => setFrame(frame + 1)}><ChevronRight size={15} /></button>
      <span className="tabular-nums">{frame + 1} / {count}</span>
    </div>
    <div className="mt-1 flex max-h-16 flex-wrap items-center gap-1 overflow-auto text-[11px] text-[var(--text-muted)]">
      {keys.length ? label('anchors') : label('needPositive')}
      {keys.map(k => <button type="button" key={k.frame} disabled={!!busy} onClick={() => setFrame(k.frame)}
        className="rounded bg-[var(--bg-field)] px-2 py-1 tabular-nums hover:text-[var(--accent)] aria-pressed:text-[var(--accent)]"
        aria-pressed={frame === k.frame}>{k.frame + 1}</button>)}
      {refine && painted.length ? <>
        <span className="ml-2">{eraseLabel('painted')}</span>
        {painted.map(index => <button type="button" key={index} disabled={!!busy} onClick={() => setFrame(index)}
          className="rounded bg-[var(--bg-field)] px-2 py-1 tabular-nums hover:text-[var(--accent)] aria-pressed:text-[var(--accent)]"
          aria-pressed={frame === index}>{index + 1}</button>)}
      </> : null}
      {refine && globalCount > 0 ? <span className="ml-2" data-erase-all-count="">{eraseLabel('allFrames')} × {globalCount}</span> : null}
    </div>
    {refine ? <div className="mt-2 flex flex-wrap items-center gap-1 text-[11.5px]">
      <span className="mr-1">{eraseLabel('reference')}</span>
      <button type="button" className={toolButton} data-erase-auto="" aria-pressed={reference == null}
        disabled={!!busy} onClick={() => setReference(undefined)}>{eraseLabel('auto')}</button>
      <button type="button" className={toolButton} data-erase-reference="" aria-pressed={reference === frame}
        disabled={!!busy} onClick={() => setReference(reference === frame ? undefined : frame)}>{eraseLabel('thisFrame')}</button>
      {reference != null ? <button type="button" className="h-7 rounded bg-[var(--bg-field)] px-2 tabular-nums hover:text-[var(--accent)]"
        disabled={!!busy} onClick={() => setFrame(reference)}>{label('frame')} {reference + 1}</button> : null}
      <span className="ml-1 text-[11px] text-[var(--text-muted)]">{eraseLabel('referenceHint')}</span>
    </div> : null}
    {error}
    <CardActions className="flex-wrap">
      <div role="status" data-track-status={busy ?? 'idle'} className="mr-auto min-w-0 flex-[1_1_180px] text-[11px] text-[var(--text-muted)]">
        {busy ? (status.bytes ? t('plugin.cut.videoEffects.downloading') + ' · ' + Math.round((status.received ?? 0) / 1e6) + ' / ' + Math.ceil(status.bytes / 1e6) + ' MB'
          : (busy === 'erase' && status.phase ? eraseLabel(status.phase) : label('working')) + (status.total ? ' · ' + (status.done ?? 0) + ' / ' + status.total : ''))
          : track ? label('ready') : erase ? eraseLabel('local') : label('download')}
        {status.backend ? ' · ' + status.backend : ''}
        {busy ? <progress className="mt-1 block h-1 w-full" max={status.bytes || status.total || 1} value={status.bytes ? status.received : status.done} /> : null}
      </div>
      {busy && busy !== 'read' ? <CardButton weight="quiet" data-track-stop="" onClick={() => { stop(); setBusy(null); setStatus({}); }}>{label('stop')}</CardButton>
        : <CardButton weight="quiet" onClick={onClose}>{t('plugin.cut.confirm.cancel')}</CardButton>}
      {track && erase ? <CardButton weight="primary" data-erase-start="" disabled={!!busy} onClick={() => void process('erase')}>{eraseLabel('start')}</CardButton>
        : track ? <CardButton weight="primary" data-track-apply="" disabled={!!busy} onClick={() => { selection.apply(track); onClose(); }}>{label('apply')}</CardButton>
        : <CardButton weight="primary" data-track-start="" disabled={!!busy || !keys.length} onClick={() => void process('start')}>{label('start')}</CardButton>}
    </CardActions>
  </>);
}
