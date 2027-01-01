/** Only Studio receives a project ID. The browser never supplies video bytes or a path to share. */
export type ScreeningProject = { id: string; name: string; current: boolean };

const base = '/api/plugins/film/festival/';
const validId = (id: string) => typeof id === 'string' && /^[\w-]+$/.test(id);

export async function listScreeningProjects(signal?: AbortSignal): Promise<ScreeningProject[]> {
  const response = await fetch(base + 'screening-projects', { signal, cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw new Error('Could not list screening projects.');
  const { projects } = await response.json() as { projects: { id: string; name: string }[] };
  const current = /^\/projects\/([\w-]+)(?:\/|$)/.exec(location.pathname)?.[1];
  return projects.filter(project => validId(project.id) && typeof project.name === 'string').map(({ id, name }) => ({ id, name, current: id === current }))
    .sort((a, b) => Number(b.current) - Number(a.current));
}

type Progress = (fraction: number) => void;

export async function shareScreening(projectId: string, owner: string, onProgress: Progress, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  if (!validId(projectId)) throw new Error('Choose a screening project.');
  if (!owner) throw { code: 'sign_in_required' };
  const url = base + 'screening-export/' + projectId;
  const polling = new AbortController();
  const active = AbortSignal.any([signal, polling.signal]);
  let last = 0;
  let timer: ReturnType<typeof setTimeout>;
  const progress = async () => {
    try {
      const response = await fetch(url, { signal: active, cache: 'no-store', redirect: 'error' });
      const fraction = response.ok ? (await response.json()).progress : 0;
      if (!active.aborted && Number.isFinite(fraction) && fraction > last && fraction < 1) onProgress(last = fraction);
    } catch { /* Only the movie request decides whether the export succeeded. */ }
    if (!active.aborted) timer = setTimeout(progress, 800);
  };
  onProgress(0);
  timer = setTimeout(progress, 800);
  try {
    const response = await fetch(base + 'screening-share/' + projectId, {
      method: 'POST', signal, cache: 'no-store', redirect: 'error', headers: { 'x-openfilm-account': owner },
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw { code: data?.code || data?.error, status: response.status };
    if (typeof data?.ref !== 'string') throw { code: 'invalid_video' };
    signal.throwIfAborted();
    onProgress(1);
    return data.ref;
  } finally {
    clearTimeout(timer);
    polling.abort();
  }
}

export const privateScreening = { list: listScreeningProjects, share: shareScreening };
