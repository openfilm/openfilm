import type { HeldFile } from './held-files.ts';
import { localMediaPaths } from './resource-drag.ts';
import type { MediaSources, WorkspaceResource } from './workspace-resources.ts';

/** Until the first send there is no destination project. Keep the local path and the
 * original preview URL only. A linked item may have no file under the library root. */
export function heldPath(file: WorkspaceResource, root: string, saved: boolean): string | null {
  if (file.bundle || file.link?.missing || file.kind === 'mg') return null;
  return file.link?.to || localMediaPaths(root, [file.path], saved)[0] || null;
}

export function asHeld(file: WorkspaceResource, root: string, sources: MediaSources, saved: boolean): HeldFile | null {
  const path = heldPath(file, root, saved);
  if (!path) return null;
  const kind = file.kind === 'image' || file.kind === 'audio' || file.kind === 'video' ? file.kind : 'file';
  const url = kind === 'image' ? sources.still?.(file) ?? sources.file(file) : kind === 'video' ? sources.file(file) : null;
  return { key: path, path, name: file.name, kind, file: null, url };
}
