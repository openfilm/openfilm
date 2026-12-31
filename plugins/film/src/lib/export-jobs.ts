/**
 * Exports run on this machine, in Studio's server (plugins/film/server/exports.mjs): the dialog queues them, the tray
 * follows them (the project's event stream says every change of a job), cancels them, and opens what they made.
 */
import { receipt } from './keepsake-live.ts';
import type { FilmFrameFill, FilmFrameId } from './film-frame';
import type { ExportQuality, ExportVideoCodec } from './export-spec';

/** `burnSubtitles`: the film's subtitles drawn into the picture, as the editor shows them. */
type Framing = { frame?: FilmFrameId; fill?: FilmFrameFill; burnSubtitles?: boolean };

/** One export, as the server takes it. `range` is [from, to] in seconds; `name` is what its files are called (the
 * project's name when there is none). */
/**
 * How an editing-program export writes its pages. A draft: `auto` (a page with no clear pixel in any frame as H.264, the
 * others as lossless PNG), `png`, or `prores` (422 HQ and 4444 the same way). An XML: ProRes 4444 or PNG.
 */
export type NleAlpha = 'auto' | 'png' | 'prores' | 'prores4444';

export type EncoderMode = 'auto' | 'apple-only' | 'software';

export type ExportRequest = { range?: [number, number]; ranges?: [number, number][]; label?: string; name?: string } & (
  /* `bitrate`: the picture's bits a second, on average, in place of `quality` (a delivery's rate or size);
     `maxrate`: its peaks (a size's are held to its bitrate) */
  | (Framing & { kind: 'video'; codec: ExportVideoCodec; hdr?: 'hlg'; hardware?: boolean; encoderMode?: EncoderMode; shortEdge?: number; fps: number; quality?: ExportQuality; bitrate?: number; maxrate?: number; audio: boolean;
    clip?: string; scale?: number; preset?: string; sidecar?: 'srt' | 'vtt' | 'txt'; timecodes?: boolean; sidecarTracks?: 'visible'; loudness?: number;
    /** a cover of the film (`covers/<name>`) drawn as the first frame (h264 and hevc) */
    cover?: string })
  | (Framing & { kind: 'gif'; width: number; fps: number })
  | { kind: 'audio'; format: 'wav' | 'm4a' | 'mp3'; mix: boolean; stems: boolean; loudness?: number }
  | { kind: 'media'; clip: string }
  | (Framing & { kind: 'stills'; as?: 'files' | 'zip'; format: 'png' | 'jpg'; shortEdge: number; at?: number[] })
  | (Framing & { kind: 'poster'; format: 'png' | 'jpg'; shortEdge: number; at?: number })
  | { kind: 'subtitles'; format: 'srt' | 'vtt'; sidecarTracks?: 'visible' }
  | { kind: 'subtitles'; format: 'txt'; timecodes?: boolean; sidecarTracks?: never }
  | (Framing & { kind: 'slides'; format: 'pptx' | 'pdf'; shortEdge: number; at?: number[] })
  /* for an editing program: an XML and media folder; `media: 'link'` points at the sources where they are instead of cloning them */
  | { kind: 'nle'; format?: 'xml' | 'fcpxml' | 'otio' | 'jianying' | 'capcut'; fps: number; audio: 'clips' | 'stems'; media?: 'copy' | 'link';
      /* how the pages, rendered with their alpha, are written */
      alpha?: NleAlpha;
      /** Deliver captions to Jianying through its standard local SRT import. */
      draftCaptions?: 'srt';
      /* several of the project's timelines (the ids they are opened as), all in one project, each a sequence of it */
      timelines?: string[] }
  /* the project itself: its work, and the parts of its .openfilm asked; a zip of its folder, or the folder */
  | { kind: 'project'; parts: ProjectPart[]; as: 'zip' | 'folder' }
);

/** What a project's export may take besides its work (studio/server/projects.mjs PROJECT_PARTS). */
export type ProjectPart = 'history' | 'chat' | 'logs';
export const PROJECT_PARTS: readonly ProjectPart[] = ['history', 'chat', 'logs'];

/** How big a project's export is: its work, and each part it has (null: none), in bytes. */
export type ProjectSizes = { work: number } & Record<ProjectPart, number | null>;

export type ExportJobStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
export type ExportPhase = 'preparing' | 'destination' | 'audio' | 'loudness' | 'rendering' | 'encoding' | 'retrying' | 'memory' | 'muxing' | 'cover' | 'subtitles' | 'copying' | 'packaging' | 'saving' | 'checking' | 'finishing';

export interface ExportJob {
  /** A completed receipt from an earlier Studio session, visible in the tray on request. */
  previousSession?: boolean;
  id: string;
  project: string;
  /** The project's name. */
  name: string;
  /** What the dialog called it ("YouTube", "ProRes 4444", "Full mix"…); empty for an export asked elsewhere. */
  label: string;
  kind: ExportRequest['kind'];
  /** The queued timeline is fixed. Its source files are still read during export. */
  timelineCaptured?: boolean;
  /** Use the requested format to explain a draft fallback, even when the job has no display label. */
  ask?: { kind: ExportRequest['kind']; format?: string; timelines?: readonly string[] };
  status: ExportJobStatus;
  phase: ExportPhase | null;
  phaseAt?: number | null;
  progressAt?: number;
  /** A fraction of the current stage, when the server can measure that stage. */
  phaseProgress?: number | null;
  packageFile?: string;
  packageFolder?: string;
  openingFolder?: string;
  /** Sound may be worked on concurrently with picture rendering. */
  audioPhase?: 'audio' | 'loudness' | null;
  /** 0 to 1. */
  progress: number;
  framesDone: number;
  framesTotal: number;
  /** Frames per second drawn. */
  rate: number;
  etaMs: number | null;
  encoder: string | null;
  composition?: string;
  encoderReason?: string;
  /** Absolute paths of the files made (one, or the mix and its stems). */
  outputs: string[];
  bytes: number | null;
  /** Whether a transparent export lets anything through (sampled frames); null when not measured. */
  alpha: { any: boolean } | null;
  /** A draft's app's drafts folder that refused the write: the draft is in the exports folder instead. */
  draftsRefused?: string;
  /** Pixel depth in the completed Mac HEVC master. Null means the stream could not be verified. */
  hevcMasterDepth?: number | null;
  /** The export stopped because the disk is full. */
  diskFull?: boolean;
  /** The export stopped because the computer ran out of memory, and waiting for it did not help. */
  lowMemory?: boolean;
  /** The export stopped because the graphics stopped answering as it got ready, whichever way the browser drew. */
  graphicsStuck?: boolean;
  /** What a failed export finished is kept: the same export asked again goes on from there. */
  resumable?: boolean;
  /** A failed export asked again (exportAgain): the export it was asked again as. */
  againAs?: string;
  destinationAccess?: 'denied' | 'readOnly' | 'notDirectory';
  /** Timeline files missing from a project archive or folder. */
  missingProjectFiles?: string[];
  captionSourceFailure?: { source: string; track: number; reason: 'location' | 'missing' | 'unreadable' };
  timelineFailure?: 'noAudio' | 'outsideTimeline' | 'emptyTimeline';
  /** An unavailable stream selected on a clip in an editing-project export. */
  missingAudioTrack?: { clip: string; source: string; requested: number; available: number };
  /** The page could not register its frame function or finish loading. */
  pageReadyFailure?: { clip: string; source: string; reason?: 'script' | 'missingScript' | 'timeout' };
  /** A pooled renderer stopped on this NLE clip, optionally at a known instant on the individual render clock. */
  rendererClipFailure?: { clip: string; source: string; renderTime?: number };
  pageFrameFailure?: { clip: string; source: string; time: number };
  unavailableMedia?: { clip: string; source: string; reason: 'location' | 'missing' | 'unreadable' | 'noAudio' | 'trimPastEnd' | 'probeStart' | 'probeParse'; probeDetail?: string };
  /** The frames are drawn without a graphics chip (no driver that reaches it): the export is slow. */
  software?: boolean;
  /** Shared browser limit selected for an editing-project export. */
  renderWorkers?: number;
  /** Maximum simultaneous postprocessing tasks in an editing-project pipeline. */
  postWorkers?: number;
  error?: string;
  /** Cancel was asked and the export is stopping (still `running` until it has). */
  cancelling?: boolean;
  at: number;
  startedAt: number | null;
  finishedAt: number | null;
}

/** What this machine's ffmpeg encodes, for the choices that depend on it. */
export interface ExportCapabilities {
  appleHardwareOnly?: boolean;
  appleH264?: boolean;
  appleHevc?: boolean;
  h264: boolean;
  /** Quality-based H.264 delivery on this machine can choose VideoToolbox. */
  h264VideoToolbox?: boolean;
  h264EncoderChoice?: boolean;
  hevcEncoderChoice?: boolean;
  hevcHlg?: boolean;
  proresEncoderChoice?: boolean;
  hevc: boolean;
  /** HEVC held to a bitrate (libx265) */
  hevcBitrate: boolean;
  hevcAlpha: boolean;
  vp9: boolean;
  prores: boolean;
  /** ProRes encoded by the Mac's media engine, not by ffmpeg's prores_ks */
  proresChip: boolean;
  mp3: boolean;
}

// A saved strict request must stay strict even after a preset or machine change.
export function appleEncoderIssue(can: ExportCapabilities | null, codec: ExportVideoCodec,
  target: 'bitrate' | 'size' | null, cover: boolean) {
  if (!can?.appleHardwareOnly) return 'appleUnavailable';
  const supported = codec === 'h264' ? can.h264 && can.appleH264 !== false : codec === 'hevc' && can.hevc && can.appleHevc !== false;
  if (!supported) return 'appleUnavailable';
  if (target === 'size' || cover) return 'appleLimits';
  return null;
}

const endpoint = (projectId: string) => `/api/plugins/film/projects/${encodeURIComponent(projectId)}/exports`;

async function call<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(url, {
    ...init,
    ...(init?.json !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.json) } : {}),
  });
  const body = await res.json().catch(() => ({})) as { error?: string; code?: string };
  if (!res.ok) throw Object.assign(new Error(body.error || `Studio answered ${res.status}`), { code: body.code });
  return body as T;
}

/** The queue is fetched independently of media probes and project folder scans. */
export function listExports(projectId: string, includeHistory = false): Promise<{ exports: ExportJob[] }> {
  return call(`${endpoint(projectId)}?view=${includeHistory ? 'history' : 'queue'}`, { cache: 'no-store' });
}

/** The exports of the project's other timelines, since Studio started: a page shows them beside its own. */
export function listTimelineExports(projectId: string): Promise<{ exports: ExportJob[] }> {
  return call(`${endpoint(projectId)}?view=timelines`, { cache: 'no-store' });
}

export function exportSettings(projectId: string, signal: AbortSignal): Promise<{ folder: string; can: ExportCapabilities; drafts: { jianying: boolean; capcut: boolean } }> {
  return call(`${endpoint(projectId)}?view=settings`, { signal, cache: 'no-store' });
}

export function exportCaptions(projectId: string, signal: AbortSignal): Promise<{
  subtitles: number | null;
  captionTracks: boolean;
  captionSourceFailure?: ExportJob['captionSourceFailure'];
}> {
  return call(`${endpoint(projectId)}?view=captions`, { signal, cache: 'no-store' });
}

export function exportProjectSizes(projectId: string, signal: AbortSignal): Promise<ProjectSizes> {
  return call(`${endpoint(projectId)}?view=project`, { signal, cache: 'no-store' });
}

/** A video file's frame rate (`media?what=probe`); null when it has none or can't be read. */
export async function probeFps(projectId: string, path: string): Promise<number | null> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/media?what=probe&path=${encodeURIComponent(path)}`, { cache: 'no-store' });
  if (!res.ok) return null;
  const body = await res.json().catch(() => null) as { fps?: number } | null;
  return typeof body?.fps === 'number' && body.fps > 0 ? body.fps : null;
}

/** Queue exports, all or none. `folder`: where to write them (absolute, or ~/…); missing = the default folder. */
export async function startExports(projectId: string, jobs: readonly ExportRequest[], folder?: string, filmRev?: string): Promise<ExportJob[]> {
  const record = receipt(projectId);
  let queue: ((jobs: ExportJob[]) => void) | undefined;
  record?.((session) => {
    const snapshots = jobs.map((ask) => session.capture(ask));
    queue = (results) => results.forEach((job, index) => session.queue(job.id, snapshots[index] ?? null, jobs[index]));
  });
  const body = await call<{ exports: ExportJob[] }>(endpoint(projectId), { method: 'POST', json: { jobs, folder, filmRev } });
  record?.(() => queue?.(body.exports));
  return body.exports;
}

/** A failed export asked again as it was, to the same folder and name: it goes on from the parts it finished. Asked
 * twice, the export it was asked again as. */
export async function exportAgain(projectId: string, jobId: string): Promise<ExportJob> {
  const record = receipt(projectId);
  let queued: ((job: ExportJob) => void) | undefined;
  record?.((session) => { queued = session.retry(jobId); });
  const body = await call<{ export: ExportJob }>(`${endpoint(projectId)}/${encodeURIComponent(jobId)}/again`, { method: 'POST', json: {} });
  record?.(() => queued?.(body.export));
  return body.export;
}

export async function cancelExport(projectId: string, jobId: string): Promise<void> {
  await call(`${endpoint(projectId)}/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
}

/** A stalled foreground seek can briefly share the video decoder with this job. */
export async function notifyExportSeek(projectId: string, jobId: string): Promise<void> {
  await call(`${endpoint(projectId)}/${encodeURIComponent(jobId)}/seeking`, { method: 'POST', json: {} });
}

/** Show the export's file in the system's file manager. */
export async function revealExport(projectId: string, jobId: string): Promise<void> {
  await call(`${endpoint(projectId)}/${encodeURIComponent(jobId)}/reveal`, { method: 'POST', json: {} });
}

/** Open the export's file in the app the system opens it with. */
export async function openExport(projectId: string, jobId: string): Promise<void> {
  await call(`${endpoint(projectId)}/${encodeURIComponent(jobId)}/open`, { method: 'POST', json: {} });
}

export function jobIsActive(job: ExportJob): boolean {
  return job.status === 'waiting' || job.status === 'running';
}

export function basenameOf(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '—';
  const kb = n / 1024;
  if (kb < 1023.5) return `${Math.max(1, Math.round(kb))} KB`;
  const mb = n / (1024 * 1024);
  if (mb < 1023.5) return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  return `${(n / (1024 ** 3)).toFixed(2)} GB`;
}

import { formatDuration } from 'openfilm/studio';

export { formatDuration };

/**
 * A moment or a length of the film in the export dialog: m:ss, with tenths where it is not a whole second (0:07.5),
 * so a film of 7.5 s doesn't read as 0:08.
 */
export function formatFilmTime(ms: number): string {
  const tenths = Math.max(0, Math.round(ms / 100));
  const whole = formatDuration(Math.floor(tenths / 10) * 1000);
  return tenths % 10 ? `${whole}.${tenths % 10}` : whole;
}

/**
 * What the tray's head says once nothing runs: how the exports ended, in the person's words. `tone` picks its mark:
 * a failure needs reading; all cancelled is neither good nor bad; anything made is done.
 */
export function endedHeadline(jobs: readonly ExportJob[], t: (key: string) => string): { tone: 'ok' | 'err' | 'muted'; text: string } {
  const n = (status: ExportJobStatus) => jobs.filter((j) => j.status === status).length;
  const done = n('done');
  const cancelled = n('cancelled');
  const failed = n('failed');
  if (failed === jobs.length) return { tone: 'err', text: t(failed === 1 ? 'plugin.film.exportTray.failedOne' : 'plugin.film.exportTray.failedAll') };
  if (cancelled === jobs.length) return { tone: 'muted', text: t(cancelled === 1 ? 'plugin.film.exportTray.cancelledOne' : 'plugin.film.exportTray.cancelledAll') };
  if (done === jobs.length) return { tone: 'ok', text: t('plugin.film.exportTray.finished') };
  const parts = [
    done ? t('plugin.film.exportTray.countDone').replace('{n}', String(done)) : '',
    cancelled ? t('plugin.film.exportTray.countCancelled').replace('{n}', String(cancelled)) : '',
    failed ? t('plugin.film.exportTray.countFailed').replace('{n}', String(failed)) : '',
  ].filter(Boolean);
  return { tone: failed ? 'err' : done ? 'ok' : 'muted', text: parts.join(', ') };
}
