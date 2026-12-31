/** Precise preview renders are explicit, observable, cancellable, and yield to playback. */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { addHeat, joinStretches, lateStretches, sameStretches, type Heat } from '../lib/preview-renders';
import type { PlayedReport, PreviewHandle, PreviewRender } from '@openfilm/film/page';
export type MadePreview = { a: number; b: number; key: string; state: 'waiting' | 'making' | 'ready' | 'failed'; ratio?: number; reason?: string };
export type PreviewRenderControl = {
  render(clipId?: string): void; cancel(): void; clear(): void;
  phase: 'idle' | 'waiting' | 'making' | 'ready' | 'failed' | 'paused'; progress: number; ready: number; total: number; error?: string;
};
const chunks = (ranges: [number, number][]) => ranges.flatMap(([a, b]) => {
  const result: [number, number][] = [];
  for (let start = a; start < b - .000001 && result.length < 1000; start += 4) result.push([start, Math.min(b, start + 4)]);
  return result;
});
export function usePreviewRenders({ projectId, folder, fps, playing, on, lowMemory, film, files, preview, duration: filmDuration }: {
  projectId: string; folder: string; fps: number; playing: boolean; on: boolean; lowMemory: boolean; film: unknown; files: unknown; preview: RefObject<PreviewHandle | null>; duration?: number;
}) {
  const end = useRef(filmDuration); end.current = filmDuration;
  const [editing, setEditing] = useState(false);
  const heat = useRef<Heat>(new Map()), known = useRef<[number, number][]>([]), stopped = useRef(false), revision = useRef(0);
  const [late, setLate] = useState<[number, number][]>([]), [made, setMade] = useState<MadePreview[]>([]), [error, setError] = useState(false);
  const madeRef = useRef(made); madeRef.current = made;
  const lateNow = () => chunks(joinStretches([...known.current, ...lateStretches(heat.current)]).map(([a,b]) => [a, Math.min(end.current ?? Infinity, b)] as [number,number]).filter(([a,b])=>b>a));
  const endpoint = `/api/plugins/film/projects/${encodeURIComponent(projectId)}/preview-cache`;
  const command = useCallback(async (action: string) => {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) });
    if (!response.ok) throw new Error('Preview command failed');
  }, [endpoint]);
  const onPlayed = useCallback((report: PlayedReport) => {
    if (stopped.current) return;
    const rendered = madeRef.current.filter((r) => r.state === 'ready');
    addHeat(heat.current, report.spans.filter(([t]) => !rendered.some((r) => t + .5 > r.a && t < r.b)));
    for (const [a] of report.detailSpans ?? []) { if (!rendered.some((r) => a >= r.a && a < r.b)) addHeat(heat.current, [[a, 20, 20]]); }
    const next = lateNow(); setLate((old) => sameStretches(old, next) ? old : next);
  }, []);
  useEffect(() => { revision.current++; setMade([]); }, [film, files]);
  useEffect(() => {
    heat.current = new Map(); known.current = []; stopped.current = false; setLate([]); setMade([]); setError(false);
    if (!(fps > 0)) return;
    const version = revision.current;
    const request = new AbortController();
    void fetch(`${endpoint}?fps=${fps}`, { signal: request.signal }).then((r) => r.ok ? r.json() : null).then((answer) => {
      if (request.signal.aborted || stopped.current || !answer?.late?.length) return;
      known.current = joinStretches([...known.current, ...answer.late]);
      setLate(lateNow());
      if (version === revision.current) setMade(answer.ranges ?? []);
    }).catch(() => {});
    return () => request.abort();
  }, [endpoint, fps]);
  /* Most films have no detailed preview work. Do not redraw the editor on every gesture just to pause
     an empty render queue. */
  const hasWork = late.length > 0;
  useEffect(() => {
    if (!on || lowMemory || !hasWork) { setEditing(false); return; }
    let timer = 0, busy = false;
    const idle = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { busy = false; setEditing(false); }, 1200); };
    const active = () => { if (!busy) { busy = true; setEditing(true); } idle(); };
    /* A drag can last much longer than the idle delay. Ordinary hover must not keep aborting renders. */
    const drag = (event: PointerEvent) => { if (event.buttons) active(); };
    window.addEventListener('pointerdown', active, true); window.addEventListener('pointerup', idle, true);
    window.addEventListener('pointermove', drag, true);
    window.addEventListener('keydown', active, true); window.addEventListener('wheel', active, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', active, true); window.removeEventListener('pointerup', idle, true);
      window.removeEventListener('pointermove', drag, true);
      window.removeEventListener('keydown', active, true); window.removeEventListener('wheel', active, true);
    };
  }, [on, lowMemory, hasWork]);
  const paused = !on || lowMemory || (hasWork && (playing || editing));
  useEffect(() => { if (paused) void command('pause').catch(() => setError(true)); }, [paused, command]);
  useEffect(() => {
    /* pause already stopped the worker. Sending ranges too would synchronously fingerprint the whole
       project in Studio, even with scheduling disabled. Revalidate them once editing and playback stop. */
    if (paused || !late.length || !(fps > 0) || stopped.current) return;
    let timer = 0;
    const request = new AbortController();
    const version = revision.current;
    // The first request after any edit or file event always checks the full project. Only subsequent
    // polls of the same work can report progress without walking the project folder again.
    let pending: string[] | undefined;
    const ask = async () => {
      try {
        const response = await fetch(endpoint, { method: 'POST', signal: request.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ranges: late, fps, pending }) });
        if (!response.ok) throw new Error();
        const answer: { ranges?: MadePreview[]; progress?: Pick<MadePreview, 'key' | 'state' | 'ratio'>[] } = await response.json();
        if (request.signal.aborted || version !== revision.current) return;
        if (answer.progress) {
          const progress = new Map(answer.progress.map((r) => [r.key, r]));
          setMade((old) => old.map((r) => ({ ...r, ...progress.get(r.key) })));
        } else {
          const ranges: MadePreview[] = answer.ranges ?? [];
          setMade(ranges);
          pending = ranges.filter((r) => r.state === 'waiting' || r.state === 'making').map((r) => r.key);
        }
        setError(false);
        if (pending?.length) timer = window.setTimeout(() => void ask(), 800);
      } catch { if (!request.signal.aborted) setError(true); }
    };
    timer = window.setTimeout(() => void ask(), 1200);
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [paused, late, fps, endpoint, film, files]);
  const request = useCallback((ranges: [number, number][]) => {
    stopped.current = false; void command('retry').catch(() => {}); known.current = joinStretches([...known.current, ...ranges]); setLate(lateNow()); setError(false);
  }, [command]);
  const stop = useCallback((clear: boolean) => {
    stopped.current = true; revision.current++; known.current = []; heat.current.clear(); setLate([]); setMade(clear ? [] : madeRef.current.filter((r) => r.state === 'ready')); setError(false);
    void command(clear ? 'clear' : 'cancel').catch(() => setError(true));
    if (clear) void preview.current?.stage?.('visionClear');
  }, [command, preview]);
  const list = useMemo<PreviewRender[]>(() => on ? made.filter((r) => r.state === 'ready').map((r) => ({ a: r.a, b: r.b, src: `${folder}__film/preview/${r.key}.mp4` })) : [], [on, made, folder]);
  useEffect(() => { preview.current?.renders?.(list); }, [list, preview]);
  const total = made.length || late.length, ready = made.filter((r) => r.state === 'ready').length;
  const duration = made.reduce((n, r) => n + r.b - r.a, 0);
  const progress = duration ? made.reduce((n, r) => n + (r.b - r.a) * (r.state === 'ready' ? 1 : r.ratio ?? 0), 0) / duration : 0;
  const phase: PreviewRenderControl['phase'] = error || made.some((r) => r.state === 'failed') ? 'failed' : total && ready === total ? 'ready' : (playing || editing || lowMemory) && total ? 'paused' : made.some((r) => r.state === 'making') ? 'making' : total ? 'waiting' : 'idle';
  return { onPlayed, request, cancel: () => stop(false), clear: () => stop(true), phase, progress, ready, total, made, error: made.find((r) => r.reason)?.reason };
}
