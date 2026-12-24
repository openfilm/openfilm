/**
 * The film made into a video file, with nothing to choose: one press, on the top bar while the film is shown, and it is
 * an MP4 as it plays here, at up to 1080p, in high quality, with its sound and the captions seen on it. How far it has
 * got is said on the button; made, its folder is opened on it. An export the agent was asked for in the chat is
 * followed the same way. Whoever wants a size, a codec or a stretch of it has the edit's export (plugins/cut).
 */
import * as React from 'react';
import { projectEvents, toast, topBar } from 'openfilm/studio';
import { basenameOf, cancelExport, jobIsActive, listExports, revealExport, startExports, type ExportJob, type ExportRequest, type Film } from '@openfilm/film/page';

/** The video asked for: the picture at the film's own size (1080 on its short side at most) and 30 frames a second, as a film is drawn. */
export const videoOf = (film: Film): ExportRequest => ({
  kind: 'video', codec: 'h264', quality: 'high', fps: 30, audio: true,
  shortEdge: Math.min(1080, film.stage?.w ?? 1920, film.stage?.h ?? 1080),
  ...(film.tracks.some((track) => track.captions && !track.hidden) ? { burnSubtitles: true } : {}),
});

/** How far `job` has got, in whole percents; null until it is measured. */
export const percentOf = (job: Pick<ExportJob, 'progress'>): number | null => {
  const done = Number.isFinite(job.progress) ? Math.floor(Math.max(0, job.progress) * 100) : 0;
  return done > 0 ? Math.min(99, done) : null;
};

/**
 * The button on the top bar, while `shown`: `owner`'s (the plugin's name). `film`: the film as it is now, null while
 * there is nothing to export.
 */
export function useExportButton({ projectId, owner, shown, film, w }: {
  projectId: string; owner: string; shown: boolean; film: Film | null; w: (key: string, values?: Record<string, string | number>) => string;
}): void {
  const [job, setJob] = React.useState<ExportJob | null>(null);
  const [asking, setAsking] = React.useState(false);
  const words = React.useRef(w);
  words.current = w;
  /* those seen running here: only one of them says that it ended */
  const running = React.useRef(new Set<string>());
  const told = React.useCallback((next: ExportJob) => {
    if (next.kind !== 'video') return;
    if (jobIsActive(next)) {
      running.current.add(next.id);
      setJob(next);
      return;
    }
    if (!running.current.delete(next.id)) return;
    setJob(next.status === 'done' ? next : null);
    if (next.status === 'done' && next.outputs[0]) {
      toast(words.current('exported', { name: basenameOf(next.outputs[0]) }));
      void revealExport(projectId, next.id).catch(() => {});
    } else if (next.status === 'failed') {
      toast(words.current(next.diskFull ? 'exportFull' : 'exportFailed'), { error: true });
    }
  }, [projectId]);
  React.useEffect(() => {
    let live = true;
    /* one still running from before the page was opened is followed too */
    void listExports(projectId).then(({ exports }) => { if (live) exports.filter(jobIsActive).forEach(told); }, () => {});
    const stop = projectEvents(projectId, (event) => {
      if (event.type !== 'plugin' || event.plugin !== 'film') return;
      const said = event.data as { type?: string; job?: ExportJob } | null;
      if (said?.type === 'export' && said.job?.project === projectId) told(said.job);
    });
    return () => { live = false; stop(); };
  }, [projectId, told]);

  const press = React.useCallback(async () => {
    if (!film) return;
    setAsking(true);
    try {
      for (const queued of await startExports(projectId, [videoOf(film)])) told(queued);
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : words.current('exportFailed'), { error: true });
    } finally { setAsking(false); }
  }, [projectId, film, told]);

  React.useEffect(() => {
    if (!shown) return undefined;
    const active = job && jobIsActive(job) ? job : null;
    const percent = active ? percentOf(active) : null;
    const text = !active ? w(asking ? 'exportStart' : 'exportVideo')
      : active.status === 'waiting' ? w('exportWaiting') : percent == null ? w('exportStart') : w('exporting', { n: percent });
    topBar.set(owner, { tools: [
      ...(job && !active ? [{ id: 'show-export', icon: 'folder', label: w('exportShow'), onClick: () => { void revealExport(projectId, job.id).catch(() => setJob(null)); } }] : []),
      ...(active ? [{ id: 'cancel-export', icon: 'close', label: w('exportCancel'), disabled: active.cancelling === true, onClick: () => { void cancelExport(projectId, active.id).catch(() => {}); } }] : []),
      { id: 'export', icon: 'export', text, label: w('exportVideo'), primary: true, disabled: !film || asking || active != null, onClick: () => { void press(); } },
    ] });
    return () => topBar.set(owner, null);
  }, [shown, owner, job, asking, film, press, projectId, w]);
}
