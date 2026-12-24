import React from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Minus, Plus, Scan, Undo2 } from 'lucide-react';
import { filmApi, partEndMs, sourceMsAt, speedRange, type CutoutKey, type CutoutResult, type TimelineBlock } from '@openfilm/film/page';
import type { MediaSources, ProjectFile } from 'openfilm/studio';
import { useT, useVideoPlayback } from 'openfilm/studio/react';
import { Card, CardActions, CardButton } from 'openfilm/studio/ui';

export type TrackSelection = {
  block: TimelineBlock; file: ProjectFile; id: string | undefined; timeMs: number; apply: (id: string) => void;
};
type Tool = 'include' | 'exclude' | 'box';
type XY = [number, number];
const bound = (x: number) => Math.max(0, Math.min(1, x));
function position(e: React.PointerEvent<HTMLDivElement>): XY {
  const r = e.currentTarget.getBoundingClientRect();
  return [bound((e.clientX - r.left) / r.width), bound((e.clientY - r.top) / r.height)];
}
function rectangle(a: XY, b: XY): NonNullable<CutoutKey['box']> {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

export function TrackDialog({ selection, sources, projectId, fps, onClose }: {
  selection: TrackSelection; sources: MediaSources; projectId: string; fps: number; onClose: () => void;
}) {
  const t = useT();
  const label = (key: string) => t('plugin.cut.tracking.' + key);
  const { file, block } = selection;
  const video = useVideoPlayback(file, sources);
  const player = React.useRef<HTMLVideoElement>(null);
  const from = (block.inMs ?? 0) / 1000;
  const to = partEndMs(block) / 1000;
  /* a mask for each picture of the file the film shows; along a curve as close together as its slowest part needs them,
     and no closer than footage is mostly shot */
  const rate = Math.min(block.curve ? 60 : 240, fps / speedRange(block)[0]);
  const count = Math.max(1, Math.ceil((to - from) * rate - 1e-7));
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, i));
  const [frame, setFrame] = React.useState(() =>
    clamp(Math.round((sourceMsAt(block, selection.timeMs - block.startMs) / 1000 - from) * rate) - (block.reverse ? 1 : 0)));
  const [keys, setKeys] = React.useState<CutoutKey[]>([]);
  const [undo, setUndo] = React.useState<CutoutKey[][]>([]);
  const [tool, setTool] = React.useState<Tool>('include');
  const [drag, setDrag] = React.useState<{ start: XY; end: XY } | null>(null);
  const [track, setTrack] = React.useState<string>();
  const [mask, setMask] = React.useState<string>();
  const [problem, setProblem] = React.useState('');
  const [busy, setBusy] = React.useState<'start' | 'preview' | 'read' | null>(selection.id ? 'read' : null);
  const [status, setStatus] = React.useState<CutoutResult>({});
  const run = React.useRef(0);
  const token = React.useRef<string | undefined>(undefined);
  const current = keys.find(k => k.frame === frame);
  const box = drag ? rectangle(drag.start, drag.end) : current?.box;
  const seek = () => { if (player.current?.readyState) player.current.currentTime = from + frame / rate; };
  React.useEffect(seek, [frame, from, rate]);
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
    if (!track) return;
    let disposed = false;
    const timer = window.setTimeout(() => {
      void filmApi.cutout(projectId, { action: 'read', id: track, frame }).then(result => {
        if (!disposed) setMask(result.png);
      }).catch(e => { if (!disposed) { setProblem(e.message); setTrack(undefined); } });
    }, 50);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [projectId, frame, track]);
  function change(next: CutoutKey[], remember = true) {
    if (remember) setUndo(history => [...history.slice(-63), keys]);
    setKeys(next.sort((a, b) => a.frame - b.frame));
    setTrack(undefined);
    setMask(undefined);
    setProblem('');
  }
  function pick(e: React.PointerEvent<HTMLDivElement>) {
    if (busy || !drag) return;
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
  async function process(action: 'preview' | 'start') {
    const generation = ++run.current;
    setStatus({}); setProblem(''); setBusy(action);
    try {
      const spec = { src: file.path, fps: rate, from, to, keys: action === 'preview' && current ? [current] : keys };
      let result = await filmApi.cutout(projectId, { action, spec });
      if (!result.token) throw new Error(label('failed'));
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
      if (result.error) throw new Error(result.error);
      if (result.png) setMask(result.png);
      if (result.id) setTrack(result.id);
      setStatus(result);
    } catch (error) {
      if (generation === run.current) setProblem(error instanceof Error ? error.message : label('failed'));
    } finally {
      if (generation === run.current) { token.current = undefined; setBusy(null); }
    }
  }
  const tools = [['include', Plus], ['exclude', Minus], ['box', Scan]] as const;
  const iconButton = 'grid h-7 w-7 place-items-center rounded hover:bg-[var(--bg-hover)] disabled:opacity-40';
  return createPortal(
    <div data-popover-panel="" className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div role="dialog" aria-modal="true" aria-label={label('title')} data-track-dialog=""
        className="max-h-full w-full max-w-[800px] overflow-auto text-[var(--text)]"
        onKeyDown={e => e.stopPropagation()}>
        <Card title={label('title')} body={label('hint')} onClose={onClose}>
          <div className="my-3 flex flex-wrap items-center gap-2 text-[11.5px]">
            {tools.map(([name, Icon]) => <button key={name} type="button" aria-pressed={tool === name}
              disabled={!!busy} onClick={() => setTool(name)}
              className="flex h-7 items-center gap-1.5 rounded-md px-2 hover:bg-[var(--bg-hover)] aria-pressed:bg-[var(--primary)] aria-pressed:text-[var(--on-primary)]">
              <Icon size={14} />{label(name)}
            </button>)}
            <button type="button" className={iconButton + ' ml-auto'} aria-label={label('undo')} title={label('undo')}
              disabled={!undo.length || !!busy} onClick={() => { change(undo.at(-1)!, false); setUndo(undo.slice(0, -1)); }}>
              <Undo2 size={14} />
            </button>
            <CardButton weight="quiet" disabled={!current || !!busy} onClick={() => change(keys.filter(k => k.frame !== frame))}>{label('clear')}</CardButton>
            <CardButton weight="secondary" disabled={!current || !!busy} onClick={() => void process('preview')}>{label('preview')}</CardButton>
          </div>
          <div className="flex min-h-28 items-center justify-center overflow-hidden rounded-lg bg-black">
            {video.failed || video.preparing ? <p className="text-xs text-white/80">{video.failed ? t('plugin.cut.media.cannotPreview') : video.message(t)}</p> :
              <div className="relative max-w-full select-none">
                <video key={video.src} src={video.src} ref={player} muted playsInline preload="auto" onLoadedMetadata={seek}
                  onError={video.onError} className="block max-h-[51vh] max-w-full" />
                <div className="absolute inset-0 cursor-crosshair touch-none" data-track-picture=""
                  onPointerDown={e => {
                    if (busy || !e.isPrimary || e.button !== 0) return;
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
                </div>
              </div>}
          </div>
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
          </div>
          {problem ? <p role="alert" className="mt-2 break-words text-xs text-[var(--err)]">{problem}</p> : null}
          <CardActions>
            <div role="status" className="mr-auto text-[11px] text-[var(--text-muted)]">
              {busy ? (status.bytes ? t('plugin.cut.videoEffects.downloading') + ' · ' + Math.round((status.received ?? 0) / 1e6) + ' / ' + Math.ceil(status.bytes / 1e6) + ' MB'
                : label('working') + (status.done ? ' · ' + status.done + ' / ' + status.total : ''))
                : track ? label('ready') : label('download')}
              {status.backend ? ' · ' + status.backend : ''}
              {busy ? <progress className="mt-1 block h-1 w-full" max={status.bytes || status.total || 1} value={status.bytes ? status.received : status.done || undefined} /> : null}
            </div>
            {busy && busy !== 'read' ? <CardButton weight="quiet" onClick={() => { stop(); setBusy(null); }}>{label('stop')}</CardButton>
              : <CardButton weight="quiet" onClick={onClose}>{t('plugin.cut.confirm.cancel')}</CardButton>}
            {track ? <CardButton weight="primary" data-track-apply="" disabled={!!busy} onClick={() => { selection.apply(track); onClose(); }}>{label('apply')}</CardButton>
              : <CardButton weight="primary" data-track-start="" disabled={!!busy || !keys.length} onClick={() => void process('start')}>{label('start')}</CardButton>}
          </CardActions>
        </Card>
      </div>
    </div>, document.body);
}
