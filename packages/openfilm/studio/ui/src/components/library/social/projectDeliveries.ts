import type { HostSocialExport, StudioHost } from '../../../lib/host.ts';
import { sameFile, type Draft, type Source, type Target } from './model.ts';
import { frameOf, type Frame, type Fill } from './versions.ts';

type Framing = { frame: Frame; fill: Fill; shortEdge: number };
export type Timeline = { id: string; name: string; main: boolean };
type Preset = { frame: Frame; fps: number };
export type DeliveryJob = {
  id: string; project: string; name: string; kind: string; outputs: string[]; finishedAt: number | null;
  status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'; progress: number; diskFull?: boolean;
};
type Video = Framing & { kind: 'video'; codec: 'h264'; quality: 'high'; fps: number; audio: true; label: string };

// Studio loads the built-in film library via its import map, without taking a package dependency on a workbench.
export interface CoverDesign {
  folder: string;
  name: string;
  stage: { w: number; h: number };
  changed: number;
}
export interface FilmExports {
  coversApi: {
    list(projectId: string): Promise<{ covers: CoverDesign[]; main: string | null }>;
    still(projectId: string, folder: string): Promise<{ url: string }>;
  };
  coverThumb(projectId: string, cover: CoverDesign, width: number): string;
  filmApi: {
    timelines(id: string): Promise<Timeline[]>;
    film(id: string, signal?: AbortSignal): Promise<{ rev: string; filmMissing?: boolean; value: { stage?: { w: number; h: number } } | null }>;
    settings(id: string): Promise<{ fps?: number }>;
  };
  exportSettings(id: string, signal: AbortSignal): Promise<{ folder: string; can: { h264: boolean } }>;
  exportPreset(id: string): Preset | null;
  presetFps(preset: Preset, fps: number): number;
  DISPLAY_FPS: number;
  startExports(projectId: string, jobs: Video[], folder: string, filmRev: string): Promise<DeliveryJob[]>;
  listExports(projectId: string): Promise<{ exports: DeliveryJob[] }>;
  cancelExport(projectId: string, jobId: string): Promise<void>;
}

export function loadFilmExports(): Promise<FilmExports> {
  const library = '@openfilm/film/page';
  return import(/* @vite-ignore */ library);
}

export type Selection = { id: string; frame: Frame };
export type Delivery = { request: Video; ids: string[] };

// Explicitly render one full saved timeline per batch. A prior export may have been trimmed or edited since.
export function deliveries(picks: Selection[], settings: Omit<Framing, 'frame'>, fps: number, page: Pick<FilmExports, 'exportPreset' | 'presetFps'>) {
  const groups = new Map<Frame, Delivery>();
  const accounts = new Set<string>();
  const presets: Record<Frame, string> = {
    '16:9': 'youtube', '9:16': 'reels', '3:4': 'xiaohongshu', '4:5': 'instagram', '1:1': 'square',
  };
  for (const { id, frame } of picks) {
    if (!id || accounts.has(id)) throw new Error('Duplicate assignment');
    accounts.add(id);
    const preset = page.exportPreset(presets[frame]);
    if (preset?.frame !== frame) throw new Error('Unknown frame');
    const group = groups.get(frame);
    if (group) { group.ids.push(id); continue; }
    const request: Video = { kind: 'video', frame, ...settings, codec: 'h264', audio: true, quality: 'high',
      fps: page.presetFps(preset, fps), label: frame + ' · ' + settings.shortEdge + 'p' };
    groups.set(frame, { request, ids: [id] });
  }
  return [...groups.values()];
}

export function sameSelection(before: Draft, latest: Draft, ids: string[], editing?: string) {
  const sameVideo = (a: Source | undefined, b: Source | undefined) =>
    !a || !b ? a === b : a.path === b.path && sameFile(a, b) && a.jobId === b.jobId && a.projectId === b.projectId;
  const single = (draft: Draft, id: string): Target | undefined => {
    const matches = draft.targets.filter(t => t.account.id === id);
    return matches.length === 1 ? matches[0] : undefined;
  };
  return before.id === latest.id && before.revision === latest.revision && sameVideo(before.source, latest.source) &&
    ids.every(id => {
      const a = single(before, id), b = single(latest, id);
      return !!a && !!b && a.selected === b.selected && (a.selected || id === editing) && a.status === 'draft' && b.status === 'draft' &&
        a.account.platform === b.account.platform && a.account.label === b.account.label &&
        a.placement === b.placement && sameVideo(a.video, b.video);
    });
}

export function orderedJobs(project: string, ids: string[], available: DeliveryJob[]) {
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate export IDs');
  return ids.map(id => {
    const matches = available.filter(j => j.id === id && j.project === project && j.kind === 'video');
    if (!id || matches.length !== 1) throw new Error('Missing export');
    return matches[0];
  });
}

type MediaHost = Pick<NonNullable<StudioHost['social']>, 'authorizeExport' | 'inspect'>;

// A job ID, its output and completion time must all refer to the same verified native receipt.
export async function outputOf(job: DeliveryJob, frame: Frame, host: MediaHost): Promise<Source | undefined> {
  if (job.kind !== 'video' || job.status !== 'done' || !job.finishedAt || !job.outputs[0]) return;
  const receipt: HostSocialExport = { projectId: job.project, jobId: job.id, name: job.name,
    path: job.outputs[0], finishedAt: job.finishedAt };
  const grant = await host.authorizeExport(receipt);
  if (!grant || grant.jobId !== receipt.jobId || grant.projectId !== receipt.projectId ||
      grant.finishedAt !== receipt.finishedAt || grant.path !== receipt.path) return;
  const info = await host.inspect(grant.path);
  if (!info || !(info.duration > 0) || !(info.bytes > 0) || !Number.isFinite(info.modified)) return;
  const video = { ...grant, ...info, name: grant.path.split(/[\\/]/).pop() || grant.name };
  if (frameOf(video) !== frame) return;
  return video;
}

export async function verifyBatch(groups: Delivery[], jobs: DeliveryJob[], host: MediaHost) {
  if (!jobs.length || jobs.length !== groups.length || jobs.some(j => j.status !== 'done')) return;
  const paths = new Set<string>();
  const assignments = new Map<string, Source>();
  for (const [i, group] of groups.entries()) {
    const output = await outputOf(jobs[i], group.request.frame, host);
    if (!output || paths.has(output.path) || Math.min(output.width!, output.height!) !== group.request.shortEdge) return;
    paths.add(output.path);
    for (const id of group.ids) assignments.set(id, output);
  }
  return assignments;
}
