import { makeMedia, project, type ModelPick, type ProjectFile, type ProjectState } from 'openfilm/studio';
import { mediaResult, type speechRequest, type videoRequest } from './generation';
import { portraitUrl } from './portraits';
import type { Presenter } from './presenters';

export type Asset = Pick<ProjectFile, 'path' | 'mtimeMs' | 'durationMs'>;
export type Take = Asset & { key: string };

/** Project indexing can lag both an import and a generation receipt. */
async function indexed(id: string, path: string, signal: AbortSignal, message: string) {
  const source = project(id);
  for (let retry = 0; retry < 100; retry++) {
    signal.throwIfAborted();
    const file = source.get()?.files.find((f) => f.path === path);
    if (file) return file;
    await new Promise((resolve) => window.setTimeout(resolve, 100));
  }
  throw new Error(message);
}

export function current(files: readonly ProjectFile[], asset?: Asset) {
  return asset && files.find(f => f.path === asset.path && f.mtimeMs === asset.mtimeMs);
}

/** Preview the packaged file directly. Only the selected presenter needs a copy in the project.
 * Never trust an unrelated project file just because it happens to have the same name. */
export async function preparePortrait(id: string, presenter: Presenter, cache: Map<string, Asset>, signal: AbortSignal, message: string) {
  const source = project(id);
  const copy = current(source.get()?.files ?? [], cache.get(presenter.id));
  if (copy) return copy;
  const response = await fetch(portraitUrl(presenter.id), { signal });
  if (!response.ok) throw new Error(message);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Error(message);
  signal.throwIfAborted();
  const name = 'openfilm-' + presenter.id + '.jpg';
  const [path] = await source.importFiles([new File([bytes], name, { type: 'image/jpeg' })], { into: 'assets' });
  if (!path) throw new Error(message);
  const file = await indexed(id, path, signal, message);
  cache.set(presenter.id, file);
  return file;
}

export async function produce(
  state: ProjectState, request: NonNullable<ReturnType<typeof speechRequest | typeof videoRequest>>,
  pick: ModelPick, signal: AbortSignal, message: string,
): Promise<Asset> {
  signal.throwIfAborted();
  const response = await makeMedia(state.folder, request.verb, request.args, { ...pick, yes: true }, signal);
  signal.throwIfAborted();
  const made = mediaResult(response, request.verb);
  if (!made) throw new Error(message);
  const file = await indexed(state.id, made.src, signal, message);
  return { path: file.path, mtimeMs: file.mtimeMs, durationMs: file.durationMs ?? made.durationMs };
}
