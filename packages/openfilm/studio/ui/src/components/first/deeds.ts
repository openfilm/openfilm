/** What ticks the list: each line by having been done, wherever in the app that was. */
import * as React from 'react';
import { api, projectEvents } from '@/api';
import { firstTime, type FirstTime } from '@/lib/first-time';
import { useLibraryWall } from '@/lib/library-wall';

type Clip = { src?: unknown };
type Doc = { tracks?: ReadonlyArray<{ clips?: readonly Clip[] }> } | null | undefined;
/** What is in a project's film. */
export async function clipsOf(project: string): Promise<readonly Clip[]> {
  try { return ((await api.read(project)).doc as Doc)?.tracks?.flatMap((track) => track.clips ?? []) ?? []; } catch { return []; }
}
const MEDIA = /\.(jpe?g|png|webp|heic|heif|gif|avif|tiff?|mp4|mov|m4v|webm|mkv|avi|mp3|m4a|wav|aac|flac|ogg)$/i;
/** Whether something of the person's own is among them: a file nobody made for them here, nor came with a thing of the library. */
async function hasOwn(project: string, clips: readonly Clip[]): Promise<boolean> {
  const files = clips.flatMap(({ src }) => (typeof src === 'string' && !/^([a-z]+:|\.?\/?(openfilm|parts)\/)/i.test(src) && MEDIA.test(src) ? [src.replace(/^\.?\//, '')] : []));
  if (!files.length) return false;
  const made = await api.mediaMade(project).catch(() => null);
  return made !== null && files.some((file) => !(file in made));
}

/** A film changes many times while it is made: looked at once it has been still for so long (ms). */
const STILL = 700;
export function useDeeds({ done }: FirstTime, project: string | null): void {
  const waits = (deed: 'put' | 'make' | 'save') => done !== null && !done.includes(deed);
  const film = project !== null && (waits('make') || waits('put'));
  React.useEffect(() => {
    if (!film) return undefined;
    let live = true;
    let timer = 0;
    const look = async () => {
      const clips = await clipsOf(project!);
      if (!live || !clips.length) return;
      firstTime.did('make');
      if (await hasOwn(project!, clips) && live) firstTime.did('put');
    };
    void look();
    const stop = projectEvents(project!, (event) => {
      /* `followed`: the film's own file, whoever wrote it, an agent straight into it too */
      if (event.type !== 'history' && (event.type !== 'followed' || event.missing)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void look(), STILL);
    });
    return () => { live = false; window.clearTimeout(timer); stop(); };
  }, [film, project]);

  const saves = project !== null && waits('save');
  React.useEffect(() => {
    if (!saves) return undefined;
    return projectEvents(project!, (event) => {
      if (event.type !== 'plugin' || event.plugin !== 'film') return;
      const { type, job } = event.data as { type?: string; job?: { kind?: string; status?: string } };
      if (type === 'export' && job?.kind === 'video' && job.status === 'done') firstTime.did('save');
    });
  }, [saves, project]);
}

/** For the list, which is there only as long as it is wanted: what is in the Library already was put there. */
export function useHasFiles(waits: boolean): boolean {
  const { ready, files } = useLibraryWall();
  const any = ready && files.length > 0;
  React.useEffect(() => { if (waits && any) firstTime.did('put'); }, [waits, any]);
  return any;
}
