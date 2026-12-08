import React from 'react';
import { useT } from 'openfilm/studio/react';
import { type ReviewedGlbShot } from '../lib/glb-shot';
import { GlbShotProblem, mountGlbCamera } from '../lib/glb-shot-runtime.js';

export function glbShotError(e: unknown): string {
  if (e instanceof GlbShotProblem) {
    if (e.kind === 'unsupported') return 'plugin.cut.glbShot.unsupported';
    if (e.kind === 'limit') return 'plugin.cut.glbShot.limit';
    if (e.kind === 'webgl') return 'plugin.cut.glbShot.webgl';
    return 'plugin.cut.glbShot.invalid';
  }
  return 'plugin.cut.glbShot.changed';
}

export function GlbShotReview({ opener, name, read, apply, close }: {
  opener: HTMLButtonElement; name: string;
  read(signal: AbortSignal): Promise<ReviewedGlbShot>;
  apply(model: ReviewedGlbShot, signal: AbortSignal): Promise<string | null>;
  close(): void;
}) {
  const t = useT(), id = React.useId();
  const dialog = React.useRef<HTMLDialogElement>(null), canvas = React.useRef<HTMLCanvasElement>(null);
  const applyButton = React.useRef<HTMLButtonElement>(null);
  const readRef = React.useRef(read);
  const task = React.useRef(new AbortController());
  const [data, setData] = React.useState<ReviewedGlbShot | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [modelPosition, setModelPosition] = React.useState(3);
  const [busy, setBusy] = React.useState(false);
  const [preview, setPreview] = React.useState(false);
  const painting = React.useRef<ReturnType<typeof mountGlbCamera> | null>(null);
  const lock = React.useRef(false);
  React.useLayoutEffect(() => {
    const el = dialog.current!;
    const stop = new AbortController(); task.current = stop;
    el.showModal(); el.querySelector('button')?.focus();
    void readRef.current(stop.signal).then(value => {
      if (!stop.signal.aborted) setData(value);
    }, error => { if (!stop.signal.aborted) setProblem(glbShotError(error)); });
    return () => {
      stop.abort();
      el.close();
      if (opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);
  React.useLayoutEffect(() => {
    if (!data || !canvas.current) return;
    try { painting.current = mountGlbCamera(canvas.current, data.model); }
    catch (error) { setProblem(glbShotError(error)); }
    return () => { painting.current?.dispose(); painting.current = null; };
  }, [data]);
  React.useLayoutEffect(() => {
    if (!painting.current) return;
    try { painting.current.draw(modelPosition); setPreview(true); }
    catch (error) { setPreview(false); setProblem(glbShotError(error)); }
  }, [data, modelPosition]);
  const commit = async () => {
    if (!data || !preview || lock.current || problem) return;
    lock.current = true; setBusy(true);
    try {
      const issue = await apply(data, task.current.signal);
      if (!task.current.signal.aborted && issue) setProblem(issue);
    } catch (e) {
      if (!task.current.signal.aborted) setProblem(glbShotError(e));
    } finally { lock.current = false; setBusy(false); }
  };
  const btn = 'rounded-md border border-[var(--border)] bg-[var(--bg-field)] px-3 py-1.5 text-xs aria-disabled:opacity-45';
  return <dialog ref={dialog} role="dialog" aria-labelledby={id} aria-modal="true" aria-busy={busy || (!data && !problem)} data-glb-shot-review="" data-film-selection-tool=""
    onCancel={event => { event.preventDefault(); if (!lock.current) close(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); if (!lock.current) close(); }
    }}
    className="m-auto max-h-[90vh] w-[min(700px,94vw)] overflow-auto rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 text-[var(--text)] shadow-xl backdrop:bg-black/60">
    <h2 id={id} className="text-base font-semibold">{t('plugin.cut.glbShot.title')}</h2>
    <p className="my-1 break-all text-sm font-medium">{name}</p>
    <p className="my-2 text-xs text-[var(--text-muted)]">{t('plugin.cut.glbShot.hint')}</p>
    {!data && !problem ? <p role="status" className="my-4 text-sm">{t('plugin.cut.glbShot.reading')}</p> : null}
    {data ? <>
      <canvas data-glb-preview="" ref={canvas} className="mb-2 block aspect-video max-h-[45vh] w-full rounded-md bg-[#152439]" aria-label={t('plugin.cut.glbShot.preview')} />
      <div className="flex flex-wrap items-center gap-2">
        {[0, 3, 6].map((value, index) => <button key={value} type="button" data-glb-position={value} className={btn + ' aria-pressed:border-[var(--accent)]'}
          aria-pressed={modelPosition === value} onClick={() => setModelPosition(value)} disabled={busy}>
          {t(index === 0 ? 'plugin.cut.glbShot.first' : index === 1 ? 'plugin.cut.glbShot.middle' : 'plugin.cut.glbShot.last')}
        </button>)}
        <span data-glb-facts="" className="text-xs text-[var(--text-muted)]">{t('plugin.cut.glbShot.facts')
          .replace('{n}', String(data.model.triangles)).replace('{m}', String(data.model.meshes))}</span>
      </div>
    </> : null}
    {problem ? <p role="alert" className="my-2 text-xs text-[var(--err)]">{t(problem)}</p> : null}
    <div className="mt-4 flex justify-end gap-2">
      <button type="button" className={btn} aria-disabled={busy} onClick={() => { if (!lock.current) close(); }}>{t('confirm.cancel')}</button>
      <button ref={applyButton} type="button" data-glb-insert="" className={btn} aria-disabled={!preview || busy || !!problem} onClick={() => void commit()}>
        {t(busy ? 'plugin.cut.glbShot.checking' : 'plugin.cut.glbShot.insert')}
      </button>
    </div>
  </dialog>;
}
