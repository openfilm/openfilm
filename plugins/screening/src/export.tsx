/**
 * The film's export: the edit's own, its button on the top bar, the window it opens and, beside the button, how far the
 * exports have got (Cut's FilmExport and ExportTray). An export the agent was asked for in the chat is followed the same
 * way. Cut is loaded for them alone, and only then: as the pointer comes to the button, or there is an export to show.
 */
import * as React from 'react';
import { Upload } from 'lucide-react';
import { projectEvents, toast } from 'openfilm/studio';
import { useT } from 'openfilm/studio/react';
import { Tooltip, TOP_BTN } from 'openfilm/studio/ui';
import { listExports, listTimelineExports, timelineLabel, type ExportJob, type FilmTimelines } from '@openfilm/film/page';
import type { ExportTrayHandle } from 'openfilm/workbench/cut';

const loadWindow = () => import('openfilm/workbench/cut').then((m) => ({ default: m.FilmExport }));
export const FilmExport = React.lazy(loadWindow);
const ExportTray = React.lazy(() => import('openfilm/workbench/cut').then((m) => ({ default: m.ExportTray })));

/** The tray, told of to `attach` once it is there and has begun its own list: what it is told before that it lets go of. */
function Tray({ attach, ...props }: { attach: (handle: ExportTrayHandle | null) => void } & Pick<React.ComponentProps<typeof ExportTray>, 'projectId' | 'onError' | 'timelines'>) {
  const own = React.useRef<ExportTrayHandle>(null);
  React.useEffect(() => { attach(own.current); return () => attach(null); }, [attach]);
  return <ExportTray ref={own} {...props} />;
}

const NONE: ReadonlyArray<{ id: string; label: string }> = [];
const showError = (message: string) => toast(message, { error: true });

/**
 * `ready`: whether there is a film to export. `before`: done as the window is asked for (the film stopped, what was
 * tried in it taken out). What it gives: whether the window is open, what closes it and takes what it queued, the
 * timelines it can export, and the buttons for the top bar, the same until what they show changes.
 */
export function useExport({ projectId, timelines, ready, label, before }: {
  projectId: string; timelines: Pick<FilmTimelines, 'list'>; ready: boolean; label: string; before: () => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  /* the project's timelines while there are two or more, the same array while they stay the same */
  const key = timelines.list && timelines.list.length > 1 ? JSON.stringify(timelines.list.map((x) => [x.id, timelineLabel(t, x)])) : '';
  const all = React.useMemo(() => (key ? (JSON.parse(key) as Array<[string, string]>).map(([id, name]) => ({ id, label: name })) : NONE), [key]);

  /* the exports' own button is there once there is one to show: running from before the page was opened, begun since by
     whichever of the project's pages or by the agent */
  const [followed, setFollowed] = React.useState(false);
  const ids = React.useMemo(() => [...new Set([projectId, ...all.map((x) => x.id)])], [projectId, all]);
  React.useEffect(() => {
    if (followed) return undefined;
    let live = true;
    const some = ({ exports }: { exports: ExportJob[] }) => { if (live && exports.some((job) => !job.previousSession)) setFollowed(true); };
    void listExports(projectId).then(some, () => {});
    void listTimelineExports(projectId).then(some, () => {});
    const stops = ids.map((id) => projectEvents(id, (event) => {
      if (event.type === 'plugin' && event.plugin === 'film' && (event.data as { type?: string } | null)?.type === 'export') setFollowed(true);
    }));
    return () => { live = false; for (const stop of stops) stop(); };
  }, [projectId, ids, followed]);
  /* those queued before it was there are told it as it comes */
  const tray = React.useRef<ExportTrayHandle | null>(null);
  const waiting = React.useRef<ExportJob[]>([]);
  const attach = React.useCallback((handle: ExportTrayHandle | null) => {
    tray.current = handle;
    if (handle && waiting.current.length) handle.push(waiting.current.splice(0));
  }, []);
  const queued = React.useCallback((jobs: ExportJob[]) => {
    if (tray.current) tray.current.push(jobs); else { waiting.current.push(...jobs); setFollowed(true); }
  }, []);

  const first = React.useRef(before);
  first.current = before;
  const press = React.useCallback(() => {
    first.current();
    /* the window got first: without it (it could not be loaded) the room stays as it is, and it is said */
    void loadWindow().then(() => setOpen(true), (error: unknown) => showError(error instanceof Error ? error.message : String(error)));
  }, []);
  const close = React.useCallback(() => setOpen(false), []);
  const tools = React.useMemo(() => (<>
    <Tooltip label={label} side="bottom">
      <button type="button" aria-label={label} aria-haspopup="dialog" aria-expanded={open} className={`${TOP_BTN} disabled:opacity-50`} data-film-export="" disabled={!ready}
        onPointerEnter={() => { void loadWindow().catch(() => {}); }} onClick={press}>
        <Upload size={16} />
      </button>
    </Tooltip>
    {followed ? <React.Suspense fallback={null}><Tray attach={attach} projectId={projectId} onError={showError} timelines={all} /></React.Suspense> : null}
  </>), [label, open, ready, press, followed, attach, projectId, all]);
  return { open, close, queued, timelines: all, tools };
}
