/**
 * A file of the project as the app's chat names it (its pill and card, what the agent is told: lib/host.ts StudioRef),
 * and a still of it as a picture on Studio's own origin. What the chat names of a plugin's things (a clip, a moment of
 * the film) is that plugin's.
 */
import type { StudioRef } from './host';
import type { WorkspaceResource } from './workspace-resources';

const sec = (ms: number) => Math.round(ms) / 1000;
const media = (projectId: string, path: string, ms: number, w: number) =>
  `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(path)}&ms=${Math.round(ms)}&w=${w}`;

/**
 * A still as a picture on Studio's own origin (the server cuts it as it cuts a video's frame): the chat crops and
 * sends pictures, and one from the projects' origin, another origin, cannot be read back from a canvas.
 */
export function stillUrl(projectId: string, path: string, version?: number): string {
  return `${media(projectId, path, 0, 640)}${version != null ? `&v=${version}` : ''}`;
}

/** A file of the project, with its picture (`image`) and how it was made, when that is known. */
export function fileRef(file: WorkspaceResource, image?: string, made?: { words?: string; by?: string; model?: string; found?: boolean }): StudioRef {
  const how = made && !made.found ? { ...(made.words ? { prompt: made.words } : {}), ...(made.by ? { by: made.by } : {}), ...(made.model ? { model: made.model } : {}) } : null;
  return {
    kind: 'file', path: file.path, fileKind: file.kind === 'mg' ? 'page' : file.kind,
    ...(file.durationMs ? { duration: sec(file.durationMs) } : {}),
    ...(file.w && file.h ? { w: file.w, h: file.h } : {}),
    ...(how && Object.keys(how).length ? { made: how } : {}),
    ...(image ? { image: { src: image } } : {}),
  };
}
