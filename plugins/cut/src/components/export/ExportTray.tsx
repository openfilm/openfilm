import { Ban, Check, CircleAlert, FolderOpen, Loader2, MoreHorizontal, Play, RotateCw, Share2, X } from 'lucide-react';
import React from 'react';

import { ContextMenu, Popover } from 'openfilm/studio/ui';

import { usePageInFront, useT } from 'openfilm/studio/react';
import { finishedJobs } from '@openfilm/film/page';
import { appHost as studioHost, projectEvents, studioConnection } from 'openfilm/studio';
import {
  basenameOf, cancelExport, endedHeadline, exportAgain, formatBytes, formatDuration, jobIsActive, listExports, listTimelineExports, openExport,
  revealExport, notifyExportSeek, type ExportJob,
} from '@openfilm/film/page';
import { captionSourceMessage } from '../../lib/video-sidecar';
import { compositionText } from '../../lib/composition-text';
import { capCutDraftHints } from '../../lib/nle-settings';
import { destinationAccessKey } from '../../lib/destination-access';

// The server also writes these English reasons to CLI receipts. Preserve unknown ones verbatim.
const encoderReasons = new Map([
  ['Apple hardware required. Software fallback disabled.', 'required'],
  ['Apple hardware required. Average bitrate target only.', 'average'],
  ['Software encoding requested.', 'software'],
  ['Hardware encoder selected automatically.', 'hardware'],
  ['Automatic mode uses software for constrained bitrate on macOS.', 'rateSoftware'],
  ['Automatic selection for the requested format.', 'format'],
  ['Retry after an encoder failure.', 'retry'],
  ['Unexpected encoder change during hardware-only export.', 'unexpected'],
  ['The renderer changed the encoder.', 'changed'],
]);
function reasonText(reason: string, t: (key: string) => string) {
  const audit = / Browser reported VideoToolbox for (\d+) players\.(?: Browser hardware sessions and FFmpeg decoding unverified\.)?$/.exec(reason);
  const base = audit ? reason.slice(0, audit.index) : reason;
  const caveat = ' Native MovieReader requires hardware decoding. Browser and FFmpeg decoding unverified.';
  const selection = base.endsWith(caveat) ? base.slice(0, -caveat.length) : base;
  const key = selection === 'Apple hardware encoding required.' ? 'required' : encoderReasons.get(selection);
  if (key && (audit || selection !== base)) {
    const prefix = 'plugin.cut.exportTray.encoderReasons.';
    const observed = audit ? t(prefix + 'browserVT').replace('{count}', audit[1]) : '';
    return [t(prefix + key), observed, t(prefix + 'decodeScope')].filter(Boolean).join(' ');
  }
  return key ? t(`plugin.cut.exportTray.encoderReasons.${key}`) : reason;
}

/* A card stays until the person closes it: a finished export is found where it was left, its file one click away.
   Closed, the tray is gone until the next export, under whose card the earlier ones are listed (kept by the film
   library, server/export-history.mjs); a project with only earlier exports shows none. It stayed as "Export history"
   (River, 2026-12-12: "I closed the export history, how is it still there", then "closing makes it go").
   Session storage remembers which cards were closed when the project tab is reopened: by the export, not the project, as
   a project's timelines show the same cards, each in its own tray (several kept in the window at once). */
const CLOSED_KEY = 'openfilm.exportTray.closed';
const CLOSED_MAX = 500;
let closedJobs: ReadonlySet<string> = readClosed();
const closedHeard = new Set<() => void>();
function readClosed(): ReadonlySet<string> {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(CLOSED_KEY) ?? '[]');
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []);
  } catch { return new Set(); }
}
function closeCards(ids: readonly string[]) {
  closedJobs = new Set([...new Set([...closedJobs, ...ids])].slice(-CLOSED_MAX));
  try { sessionStorage.setItem(CLOSED_KEY, JSON.stringify([...closedJobs])); } catch { /* kept for this page only */ }
  for (const told of closedHeard) told();
}
const subscribeClosed = (told: () => void) => { closedHeard.add(told); return () => { closedHeard.delete(told); }; };

/** The exports as they go out: the one running, those waiting in their turn, then the ended ones, the last first. */
function inTurn(jobs: readonly ExportJob[]): ExportJob[] {
  const rank = (job: ExportJob) => (job.status === 'running' ? 0 : job.status === 'waiting' ? 1 : 2);
  /* the server lists the last asked first */
  return [...jobs].reverse().sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? b.at - a.at : a.at - b.at));
}

export interface ExportTrayHandle {
  /** Track and reveal newly queued exports, even before the event stream catches up. */
  push: (jobs: ExportJob[]) => void;
}


/**
 * The exports of the whole project: those of the timeline shown and of its others (`timelines`), so going to another
 * timeline while they run still shows how far they have got.
 * `onError`: a finished export that could not be opened or shown (its file moved or deleted since), in a sentence.
 */
export const ExportTray = React.forwardRef<ExportTrayHandle, { projectId: string; onError?: (message: string) => void; timelines?: ReadonlyArray<{ id: string; label: string }>; waitingForSeek?: () => boolean }>(function ExportTray({ projectId, onError, timelines, waitingForSeek }, ref) {
  const t = useT();
  const fileAction = (run: Promise<void>) => {
    void run.catch((error) => onError?.(t(error?.code === 'export-open-failed' ? 'plugin.cut.exportTray.openFailed' : 'plugin.cut.exportTray.fileGone')));
  };
  const [jobs, setJobs] = React.useState<ExportJob[]>([]);
  React.useEffect(() => { finishedJobs(jobs); }, [jobs]);
  const [open, setOpen] = React.useState(false);
  const [more, setMore] = React.useState<{ job: ExportJob; trigger: HTMLButtonElement; x: number; y: number } | null>(null);
  const id = React.useId();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panel = React.useCallback((node: HTMLElement | null) => { node?.focus({ preventScroll: true }); }, []);
  const dismissed = React.useSyncExternalStore(subscribeClosed, () => closedJobs);
  /* Cancel was pressed: said at once, before the server's word that it is stopping arrives */
  const [cancelAsked, setCancelAsked] = React.useState<Set<string>>(() => new Set());
  const cancelling = (job: ExportJob) => jobIsActive(job) && (job.cancelling || cancelAsked.has(job.id));
  /* a failed export asked again: its button gone at once, so a second click queues nothing more; the new export shown
     in its place, the failed one under it with the earlier ones */
  const [againAsked, setAgainAsked] = React.useState<Set<string>>(() => new Set());
  const askAgain = (job: ExportJob) => {
    setAgainAsked((s) => new Set(s).add(job.id));
    void exportAgain(job.project || projectId, job.id).then((queued) => {
      merge([queued], true);
      closeCards([job.id]);
    }).catch(() => {
      setAgainAsked((s) => { const next = new Set(s); next.delete(job.id); return next; });
      onError?.(t('plugin.cut.exportTray.againFailed'));
    });
  };
  const cancel = (job: ExportJob) => {
    setCancelAsked((s) => new Set(s).add(job.id));
    void cancelExport(job.project || projectId, job.id).catch(() => setCancelAsked((s) => { const next = new Set(s); next.delete(job.id); return next; }));
  };

  /* in an app with tabs: this project's tab shows how far its exports have got (none running: nothing) */
  const running = jobs.filter(jobIsActive);
  const share = running.length ? Math.floor((running.reduce((sum, j) => sum + (j.progress ?? 0), 0) / running.length) * 100) / 100 : null;
  const current = running.find((job) => job.status === 'running' && !cancelling(job));
  /* the export's one bar, from its start to its end (not a step's own) */
  const pct = current ? overallPercent(current) : null;
  const currentPhase = current ? phaseLabel(current, t) : '';
  /* The desktop tab rounds the fraction to a whole percent unless it is given a label. */
  const exportStage = pct == null && running.length
    ? currentPhase || t(running.some(cancelling) ? 'plugin.cut.exportTray.cancelling' : 'plugin.cut.exportTray.queued')
    : pct != null && !Number.isInteger(pct) ? `${pct}%` : null;
  /* told by the page in front only, of those kept in the window (openfilm/studio keepPages) */
  const inFront = usePageInFront(projectId);
  // Piggyback on the existing progress updates. No polling or traffic for normal playback or fast seeks.
  const lastHint = React.useRef(-Infinity);
  React.useEffect(() => {
    if (!inFront || document.hidden || !current?.encoder?.endsWith('_nvenc') || current.phase !== 'rendering' || !waitingForSeek?.()) return;
    const now = performance.now();
    if (now - lastHint.current < 180) return;
    // Never queue hints behind a stalled server. The tray can also show a sibling timeline.
    lastHint.current = Infinity;
    void notifyExportSeek(current.project || projectId, current.id).catch(() => {}).finally(() => { lastHint.current = now; });
  }, [current, inFront, projectId, waitingForSeek]);
  React.useEffect(() => {
    if (inFront) studioHost?.tabs?.report({ exporting: pct == null ? share : pct / 100, exportStage });
  }, [share, pct, exportStage, inFront]);

  const merge = React.useCallback((incoming: readonly ExportJob[], seed = false) => {
    setJobs((prev) => {
      const told = new Map(incoming.map((j) => [j.id, j]));
      const known = new Set(prev.map((j) => j.id));
      /* each stays where it is in the list, the new ones before them, as the server lists them */
      return [...incoming.filter((j) => !known.has(j.id)), ...prev.map((prior) => {
        const j = told.get(prior.id);
        /* Queue responses can arrive after live progress for the same job. */
        return !j || seed || (!jobIsActive(prior) && jobIsActive(j)) ? prior : j;
      })];
    });
  }, []);

  React.useImperativeHandle(ref, () => ({
    push: (queued) => {
      merge([...queued].reverse(), true);
      if (queued.length) setOpen(true);
    },
  }), [merge]);

  /* when the project opens: exports still running from before are still shown; then every change as it happens */
  React.useEffect(() => {
    setJobs([]);
    setOpen(false);
    setCancelAsked(new Set());
    let live = true;
    const add = (r: { exports: ExportJob[] }) => {
      if (!live) return;
      setJobs((prev) => {
        const known = new Set(prev.map((j) => j.id));
        return [...prev, ...r.exports.filter((j) => !known.has(j.id))];
      });
    };
    void listExports(projectId, true).then(add).catch(() => {});
    void listTimelineExports(projectId).then(add).catch(() => {});
    /* the film library tells its pages of each export as it goes (plugins/film/server.mjs) */
    const stop = projectEvents(projectId, (event) => {
      if (event.type !== 'plugin' || event.plugin !== 'film') return;
      const said = event.data as { type?: string; job?: ExportJob } | null;
      if (said?.type !== 'export' || !said.job) return;
      if (said.job.project === projectId) merge([said.job]);
    });
    return () => { live = false; stop(); };
  }, [projectId, merge]);
  /* the project's other timelines: their exports as they go too, whichever of its pages queued them */
  const followed = (timelines ?? []).map((x) => x.id).filter((id) => id !== projectId).join('\n');
  React.useEffect(() => {
    if (!followed) return undefined;
    const stops = followed.split('\n').map((id) => projectEvents(id, (event) => {
      if (event.type !== 'plugin' || event.plugin !== 'film') return;
      const said = event.data as { type?: string; job?: ExportJob } | null;
      if (said?.type !== 'export' || !said.job || said.job.project !== id) return;
      merge([said.job]);
    }));
    return () => { for (const stop of stops) stop(); };
  }, [followed, merge]);

  /* Studio back after it was away: what it says now, and an export it no longer knows (it stopped while that ran, and
     its exports went with it) ended, said so, instead of "preparing" for ever */
  React.useEffect(() => {
    let was = studioConnection.get();
    return studioConnection.subscribe(() => {
      const now = studioConnection.get();
      const back = now === 'up' && was !== 'up';
      was = now;
      if (!back) return;
      void Promise.all([listExports(projectId), listTimelineExports(projectId)]).then((lists) => {
        const there = new Map(lists.flatMap((r) => r.exports).map((j) => [j.id, j]));
        setJobs((prev) => prev.map((j) => {
          if (!jobIsActive(j)) return j;
          const known = there.get(j.id);
          if (known) return known;
          return { ...j, status: 'failed', phase: null, etaMs: null, cancelling: false, error: t('plugin.cut.exportTray.studioStopped'), finishedAt: Date.now() };
        }));
      }).catch(() => {});
    });
  }, [projectId, t]);

  const visible = inTurn(jobs.filter((job) => !job.previousSession && !dismissed.has(job.id)));
  if (!visible.length) return null;
  const historical = inTurn(jobs.filter((job) => job.previousSession || dismissed.has(job.id)));
  const active = visible.filter(jobIsActive);
  /* which timeline a card is of, while the project has several; an export of the project, or of several of them, is none's */
  const timelineOf = (job: ExportJob) => ((timelines?.length ?? 0) > 1 && job.kind !== 'project' && !job.ask?.timelines
    ? timelines!.find((x) => x.id === (job.project || projectId))?.label : undefined);
  const stopping = active.filter(cancelling).length;
  const canEdit = active.length > stopping && active.every((job) => job.timelineCaptured);
  const ended = active.length ? null : endedHeadline(visible, t);

  const waiting = active.filter((job) => job.status === 'waiting' && !cancelling(job)).length;
  const executing = active.length - waiting - stopping;
  const depthWarning = visible.some(j => j.status === 'done' && j.hevcMasterDepth !== undefined && (j.hevcMasterDepth === null || j.hevcMasterDepth < 10));
  const headline = ended ? [ended.text, depthWarning && t('plugin.cut.exportTray.masterDepthCheck')].filter(Boolean).join(' · ') : [
    executing > 0 && t('plugin.cut.exportTray.running').replace('{n}', String(executing)),
    waiting > 0 && t('plugin.cut.exportTray.waitingCount').replace('{n}', String(waiting)),
    stopping > 0 && t('plugin.cut.exportTray.cancelling'),
  ].filter(Boolean).join(' · ');
  const badge = ended?.tone === 'ok' && depthWarning ? t('plugin.cut.exportTray.masterDepthCheck')
    : pct != null ? `${pct}%` : exportStage || visible.length;
  const detail = currentPhase || exportStage;
  const statusLabel = [headline, detail === headline ? '' : detail, pct != null ? `${pct}%` : ''].filter(Boolean).join(' · ');
  const icon = !ended ? <Loader2 size={14} className="shrink-0 animate-spin text-[var(--accent)]" />
    : ended.tone === 'err' ? <CircleAlert size={14} className="shrink-0 text-[var(--err)]" />
      : depthWarning ? <CircleAlert size={14} className="shrink-0 text-[var(--warn)]" />
      : ended.tone === 'muted' ? <Ban size={14} className="shrink-0 text-[var(--text-faint)]" />
        : <Check size={14} className="shrink-0 text-[var(--ok)]" />;

  return (
    <Popover open={open} onOpenChange={(next) => { if (!next) setMore(null); setOpen(next); }} align="end" clampToViewport layer={10060}
      onEscapeKeyDown={() => { if (more) return; setOpen(false); trigger.current?.focus({ preventScroll: true }); }}
      trigger={
      <button ref={trigger} type="button" data-export-queue-trigger="" aria-expanded={open} aria-controls={open ? id : undefined}
        aria-label={statusLabel}
        title={statusLabel}
        className="flex h-[26px] min-w-[48px] shrink-0 items-center justify-center gap-1 rounded-md bg-[var(--bg-hover)] px-1.5 text-[11px] font-medium tabular-nums text-[var(--text)] transition hover:bg-[var(--bg-pressed)]">
        {icon}
        <span className="max-w-32 truncate">{badge}</span>
      </button>
    }>
      <section ref={panel} id={id} tabIndex={-1} data-export-queue="" aria-label={headline}
        aria-describedby={canEdit ? `${id}-timeline` : undefined}
        className="pointer-events-auto flex max-h-[var(--popover-max-h)] w-[min(340px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border outline-none border-[var(--border)] bg-[var(--bg-raised)] shadow-[var(--shadow-lg)]">
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-3.5 py-2.5">
          {icon}
          <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[var(--text)]">{headline}</span>
          {!active.length && (
            <button
              type="button"
              onClick={() => { closeCards(jobs.map((j) => j.id)); setOpen(false); }}
              aria-label={t('plugin.cut.exportTray.close')}
              className="rounded-md p-1 text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
            >
              <X size={14} />
            </button>
          )}
        </div>
        {canEdit && (
          <p id={`${id}-timeline`} className="shrink-0 px-3.5 pt-2.5 text-[11.5px] leading-snug text-[var(--text-muted)]">
            {t('plugin.cut.exportTray.keepEditing')}
          </p>
        )}
        <ul className="min-h-0 max-h-[320px] overflow-y-auto">
          {[...visible, ...historical].map((job) => { const timeline = timelineOf(job); return (
            <li key={job.id} data-export-job={job.id} className="border-b border-[var(--border)] px-3.5 py-2.5 last:border-b-0">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[var(--text)]" title={timeline}>
                  {timeline ? <>{timeline}<span className="font-normal text-[var(--text-muted)]"> · {job.label || job.kind}</span></> : job.label || job.kind}
                </span>
                {jobIsActive(job) ? (
                  <button
                    type="button"
                    disabled={cancelling(job)}
                    onClick={() => cancel(job)}
                    className="shrink-0 rounded-md px-1.5 py-0.5 text-[11.5px] text-[var(--text-muted)] transition enabled:hover:bg-[var(--bg-hover)] enabled:hover:text-[var(--err)] disabled:cursor-default disabled:opacity-50"
                  >
                    {t('plugin.cut.exportTray.cancel')}
                  </button>
                ) : job.status === 'failed' && !job.previousSession && !job.againAs && !againAsked.has(job.id) ? (
                  <button
                    type="button"
                    data-export-again=""
                    onClick={() => askAgain(job)}
                    className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                  >
                    <RotateCw size={12} />
                    {t(job.resumable ? 'plugin.cut.exportTray.continue' : 'plugin.cut.exportTray.again')}
                  </button>
                ) : job.status === 'done' && job.outputs[0] ? (
                  <span className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => fileAction(openExport(job.project || projectId, job.id))}
                      title={t('plugin.cut.exportTray.open')}
                      aria-label={t('plugin.cut.exportTray.open')}
                      className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                    >
                      <Play size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => fileAction(revealExport(job.project || projectId, job.id))}
                      title={t('exportTray.reveal')}
                      aria-label={t('exportTray.reveal')}
                      className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                    >
                      <FolderOpen size={13} />
                    </button>
                    {studioHost?.social && job.kind === 'video' && !(job.ask && 'clip' in job.ask && job.ask.clip)
                      && /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(job.outputs[0]) ? (
                      <button type="button" data-export-more="" aria-haspopup="menu" aria-expanded={more?.job.id === job.id}
                        title={t('plugin.cut.exportTray.more')} aria-label={t('plugin.cut.exportTray.more')}
                        className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                        onClick={(event) => {
                          const button = event.currentTarget;
                          const r = button.getBoundingClientRect();
                          setMore(more?.job.id === job.id ? null : { job, trigger: button, x: r.right, y: r.bottom + 4 });
                        }}>
                        <MoreHorizontal size={13} />
                      </button>
                    ) : null}
                  </span>
                ) : null}
              </div>
              {(job.encoder || job.composition || job.encoderReason) && (
                <div className="mt-1 break-words text-[11.5px] leading-snug text-[var(--text-muted)]">
                  {[job.encoder && `${t('plugin.cut.exportTray.encoder')} · ${job.encoder}`,
                    job.composition && `${t('plugin.cut.exportTray.composition')} · ${compositionText(job.composition, t)}`].filter(Boolean).join('  /  ')}
                  {job.encoderReason && <p>{t('plugin.cut.exportTray.encoderReason')} · {reasonText(job.encoderReason, t)}</p>}
                </div>
              )}
              <JobLine job={job} cancelling={cancelling(job)} t={t} />
            </li>
          ); })}
        </ul>
        {more ? <ContextMenu x={more.x} y={more.y} align="end" trigger={{ current: more.trigger }} onClose={(event) => {
          setMore(null);
          if (event) more.trigger.focus({ preventScroll: true });
        }} items={[{
          id: 'social', icon: <Share2 size={15} />, label: t('plugin.cut.exportTray.social'),
          onSelect: () => {
            const { job } = more;
            const social = studioHost?.social;
            if (!social || !job.outputs[0]) return;
            setOpen(false);
            fileAction(social.fromExport({ projectId: job.project || projectId, jobId: job.id, path: job.outputs[0], name: job.name, finishedAt: job.finishedAt ?? 0 }));
          },
        }]} /> : null}
      </section>
    </Popover>
  );
});

/* The render worker reports preparation separately from the whole export. Before the first report the queue
   may still be opening the destination or waiting for its tools, so it has no measured progress to show. */
function preparationOf(job: ExportJob) {
  const k = job.phaseProgress;
  return job.phase === 'preparing' && typeof k === 'number' && k >= 0 && k <= 1 ? k : null;
}

function phaseLabel(job: ExportJob, t: (key: string) => string) {
  if (job.kind === 'nle' && job.phase === 'encoding') {
    return t(job.phaseProgress != null ? 'plugin.cut.exportTray.processingLayers' : 'plugin.cut.exportTray.processingMedia');
  }
  const k = preparationOf(job);
  if (k == null) return t(`plugin.cut.exportTray.phase.${job.phase ?? 'preparing'}`);
  const step = k < 0.2 ? 'reading' : k < 0.5 ? 'planning' : k < 0.8 ? 'media' : 'starting';
  return t(`plugin.cut.exportTray.preparation.${step}`);
}

/** Keep tenths during preparation and when many layers share a small part of the bar. */
function overallPercent(job: ExportJob) {
  const value = Number.isFinite(job.progress) ? Math.max(0, job.progress) : 0;
  if (job.phase === 'preparing' || job.phase == null) return Math.min(99, Math.floor(value * 1000) / 10) || null;
  if (job.kind === 'nle') return Math.min(99.9, Math.floor(value * 1000) / 10);
  return Math.min(99, Math.floor(value * 100));
}

/** How long the progress may stand still before the person is told the export is still working. */
const STALLED_MS = 30_000;

/** A clock for a running export: the time since it began, and whether its progress has stood still a long while. */
function useRunningClock(job: ExportJob) {
  const [now, setNow] = React.useState(Date.now);
  const moved = React.useRef({ progress: job.progress, at: Date.now() });
  if (job.progress !== moved.current.progress) moved.current = { progress: job.progress, at: Date.now() };
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const lastChange = job.progressAt ?? moved.current.at;
  return { elapsed: Math.max(0, now - (job.startedAt ?? job.at)), stalled: now - lastChange > STALLED_MS };
}

/**
 * A running export as an editor shows one: how far the whole of it has got, on one bar that moves
 * on steadily (each step it is told glides to it in the time to the next), and what is left; the steps it goes
 * through are said in a word, and its details (frames, rate, encoder) are there to point at.
 */
function RunningLine({ job, t }: { job: ExportJob; t: (k: string) => string }) {
  const { elapsed, stalled } = useRunningClock(job);
  const pct = overallPercent(job);
  const prepared = preparationOf(job);
  const drawing = job.framesTotal > 0 && job.framesDone > 0 && job.framesDone < job.framesTotal;
  const preparing = !job.framesDone && (job.phase == null || job.phase === 'preparing');
  const finishing = job.framesTotal > 0 && job.framesDone >= job.framesTotal;
  const status = job.phase === 'destination' && job.openingFolder
    ? t('plugin.cut.exportTray.volumeAccess').replace('{folder}', job.openingFolder)
    : job.packageFolder && job.kind === 'project' && job.phase === 'packaging'
    ? t('plugin.cut.exportTray.openingDestination').replace('{folder}', job.packageFolder)
    : job.packageFile && job.kind === 'project' && job.phase === 'packaging'
    ? t(stalled ? 'plugin.cut.exportTray.waitingForSource' : 'plugin.cut.exportTray.packingSource').replace('{file}', job.packageFile)
    : job.phase === 'memory' ? phaseLabel(job, t)
    : stalled ? t('plugin.cut.exportTray.stalled').replace('{stage}', phaseLabel(job, t))
    : preparing || job.kind === 'nle' ? phaseLabel(job, t)
      : finishing ? t('plugin.cut.exportTray.almostDone')
        : t('plugin.cut.exportTray.exporting');
  const left = prepared != null && prepared > 0 ? t('plugin.cut.exportTray.preparation.progress').replace('{n}', String(Math.floor(prepared * 100)))
    : drawing && !stalled && job.phase !== 'memory' ? (job.etaMs != null ? t('plugin.cut.exportTray.remaining').replace('{time}', formatDuration(Math.max(1000, job.etaMs))) : t('plugin.cut.exportTray.estimating')) : '';
  const details = [
    job.framesTotal ? `${job.framesDone}/${job.framesTotal}` : '',
    job.rate ? `${job.rate.toFixed(job.rate < 10 ? 1 : 0)} fps` : '',
    job.encoder ?? '',
    job.phase ? phaseLabel(job, t) : '',
  ].filter(Boolean).join(' · ');
  return (
    <div className="mt-2" title={details || undefined}>
      {job.software ? <p className="mb-1.5 text-[11.5px] leading-snug text-[var(--warn)]">{t('plugin.cut.exportTray.software')}</p> : null}
      {pct != null && <div className="flex items-baseline justify-between gap-2 tabular-nums">
        <span className="text-[20px] font-semibold leading-none text-[var(--text)]">{pct}%</span>
        <span className="text-[11.5px] text-[var(--text-muted)]">{left}</span>
      </div>}
      <div role="progressbar" aria-label={status} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}
        className="mt-2 h-[4px] overflow-hidden rounded-full bg-[var(--bg-field)]">
        {pct == null ? <div className="h-full bg-[var(--accent)]/30 motion-safe:animate-pulse" />
          : <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-[600ms] ease-linear motion-reduce:transition-none" style={{ width: `${pct}%` }} />}
      </div>
      <div className="mt-1.5 flex items-baseline justify-between gap-2 text-[11px] tabular-nums">
        <span role="status" data-export-phase={job.phase ?? 'preparing'} className={stalled ? 'text-[var(--warn)]' : 'text-[var(--text-faint)]'}>{status}</span>
        <span className="shrink-0 text-[var(--text-faint)]">{t('plugin.cut.exportTray.elapsed').replace('{time}', formatDuration(elapsed))}</span>
      </div>
    </div>
  );
}

function JobLine({ job, cancelling, t }: { job: ExportJob; cancelling: boolean; t: (k: string) => string }) {
  const [whole, setWhole] = React.useState(false);
  if (cancelling) {
    return <p className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">{t('plugin.cut.exportTray.cancelling')}</p>;
  }
  if (job.status === 'waiting') {
    return <p className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">{t('plugin.cut.exportTray.queued')}</p>;
  }
  if (job.status === 'running') return <RunningLine job={job} t={t} />;
  if (job.status === 'done') {
    const took = job.startedAt && job.finishedAt ? formatDuration(job.finishedAt - job.startedAt) : '';
    /* a transparent export with nothing see-through: the file is fine, the element paints its own background */
    const opaque = job.alpha != null && !job.alpha.any;
    const refused = job.draftsRefused;
    const hints = refused && job.kind === 'nle' ? capCutDraftHints(job.ask?.format, studioHost != null) : null;
    const depth = job.hevcMasterDepth;
    const depthNotice = depth === null ? t('plugin.cut.exportTray.masterDepthUnknown')
      : depth !== undefined && depth < 10 ? t('plugin.cut.exportTray.masterDepthReduced').replace('{n}', String(depth)) : null;
    return (
      <>
        {depthNotice && <p data-export-master-depth={depth ?? 'unknown'} className="mt-0.5 text-[11.5px] leading-snug text-[var(--warn)]">{depthNotice}</p>}
        {opaque && <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--warn)]">{t('plugin.cut.exportTray.notTransparent')}</p>}
        {refused ? (
          <p className="mt-0.5 break-words text-[11.5px] leading-snug text-[var(--warn)]">
            {hints ? t(hints.refused).replace('{folder}', () => refused)
              : t('plugin.cut.exportTray.draftsRefused').replace('{folder}', refused)}
          </p>
        ) : null}
        <p className="mt-0.5 truncate text-[11.5px] text-[var(--text-faint)]" title={job.outputs.join('\n')}>
          {[job.outputs.length === 1 ? basenameOf(job.outputs[0]!) : t('plugin.cut.exportTray.files').replace('{n}', String(job.outputs.length)),
            depth != null && depth >= 10 ? t('plugin.cut.exportTray.masterDepth').replace('{n}', String(depth)) : '',
            job.bytes ? formatBytes(job.bytes) : '', took ? t('plugin.cut.exportTray.took').replace('{time}', took) : ''].filter(Boolean).join(' · ')}
        </p>
      </>
    );
  }
  if (job.status === 'cancelled') {
    return <p className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">{t('plugin.cut.exportTray.cancelled')}</p>;
  }
  /* a long failure is cut to three lines: a click (or the pointer resting on it) shows all of it */
  const track = job.missingAudioTrack;
  const media = job.unavailableMedia;
  const caption = job.captionSourceFailure;
  const page = job.pageReadyFailure;
  const frame = job.pageFrameFailure;
  const interrupted = job.rendererClipFailure;
  const error = job.diskFull ? t('plugin.cut.exportTray.diskFull')
    : job.lowMemory ? t('plugin.cut.exportTray.lowMemory')
    : job.graphicsStuck ? t('plugin.cut.exportTray.graphicsStuck')
    : job.destinationAccess ? [t(`plugin.cut.exportTray.destinationAccess.${destinationAccessKey(job.destinationAccess)}`), job.error].filter(Boolean).join('\n')
    : job.missingProjectFiles?.length ? [t('plugin.cut.exportTray.missingProjectFiles'), ...job.missingProjectFiles].join('\n')
    : job.timelineFailure ? t(`plugin.cut.exportTray.timelineFailure.${job.timelineFailure}`)
    : track ? t('plugin.cut.exportTray.missingAudioTrack').replace(/\{(clip|source|requested|available)\}/g,
      (_, key: keyof typeof track) => String(track[key]))
    : caption ? captionSourceMessage(t, caption)
    : media ? t(`plugin.cut.exportTray.mediaError.${media.reason}`).replace(/\{(clip|source|probeDetail)\}/g,
      (_, key: 'clip' | 'source' | 'probeDetail') => String(media[key] ?? ''))
    : interrupted?.renderTime !== undefined ? [t('plugin.cut.exportTray.clipFrameFailure').replace(/\{(clip|source|time)\}/g,
      (_, key: 'clip' | 'source' | 'time') => String(key === 'time' ? Number(interrupted.renderTime?.toFixed(3)) : interrupted[key])), job.error].filter(Boolean).join('\n')
    : interrupted ? [t('plugin.cut.exportTray.rendererClipFailure').replace(/\{(clip|source)\}/g,
      (_, key: 'clip' | 'source') => interrupted[key]), job.error].filter(Boolean).join('\n')
    : page ? [t(page.reason ? `plugin.cut.exportTray.pageLoad.${page.reason}` : 'plugin.cut.exportTray.pageReadyFailure').replace(/\{(clip|source)\}/g,
      (_, key: 'clip' | 'source') => page[key]), job.error].filter(Boolean).join('\n')
    : frame ? [t('plugin.cut.exportTray.pageFrameFailure').replace(/\{(clip|source|time)\}/g,
      (_, key: keyof typeof frame) => String(key === 'time' ? Number(frame.time.toFixed(3)) : frame[key])), job.error].filter(Boolean).join('\n')
    : job.error ? null : t('plugin.cut.exportTray.failed');
  const summary = error ?? t('plugin.cut.exportTray.showFailureDetails');
  const details = error ?? summary + '\n' + job.error;
  return (
    <>
      <p
        role="button"
        tabIndex={0}
        aria-expanded={whole}
        title={whole ? undefined : details}
        onClick={() => { if (!window.getSelection()?.toString()) setWhole((w) => !w); }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setWhole((w) => !w); } }}
        className={`mt-0.5 cursor-pointer whitespace-pre-wrap break-words text-[11.5px] leading-snug text-[var(--err)] ${whole ? 'select-text' : 'line-clamp-3'}`}
      >
        {whole ? details : summary}
      </p>
      {job.resumable && <p data-export-resumable className="mt-0.5 text-[11.5px] leading-snug text-[var(--text-muted)]">{t('plugin.cut.exportTray.resumable')}</p>}
    </>
  );
}
