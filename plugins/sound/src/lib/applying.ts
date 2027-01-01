import * as React from 'react';
import { audioRepairOf, type AudioRepair } from '@openfilm/film/page';
import { pluginApi } from 'openfilm/studio';
import type { CutAudioClip, cut } from 'openfilm/workbench/cut';
import type { RepairSettings } from './repair.ts';

/**
 * A whole recording being repaired for a clip. It goes on while the person works on other clips, so it is kept here and
 * not in the panel, which is there only while its clip is in hand; what went wrong waits for them there.
 */
export interface Applying { busy: boolean; share: number | null; error: string; stop: () => void }

const all = new Map<string, Applying>();
const heard = new Set<() => void>();
const put = (key: string, next: Applying | null) => { if (next) all.set(key, next); else all.delete(key); for (const listener of [...heard]) listener(); };

/** Words of what went wrong, by the answer's status. */
export function wentWrong(error: unknown): string {
  const status = (error as { status?: number } | null)?.status;
  return status === 409 ? 'changed' : status === 413 ? 'tooLong' : status === 415 ? 'channels' : status === 507 ? 'noSpace' : 'failed';
}

export const applyingKey = (projectId: string, clip: string) => `${projectId}\0${clip}`;
export function useApplying(key: string): Applying | null {
  return React.useSyncExternalStore((listener) => { heard.add(listener); return () => { heard.delete(listener); }; }, () => all.get(key) ?? null, () => null);
}
export const forget = (key: string) => { if (all.has(key) && !all.get(key)!.busy) put(key, null); };

/** The clip's repair written into the film, or taken out of it (null). What went wrong, said for the person, or null. */
export async function keepRepair(editor: typeof cut, projectId: string, clip: CutAudioClip, was: string | undefined, value: AudioRepair | null): Promise<string | null> {
  const now = editor.state();
  const target = now?.audio.find((c) => c.id === clip.id);
  const film = now?.film?.tracks.flatMap((track) => track.clips).find((c) => c.id === clip.id);
  if (now?.projectId !== projectId || !target || target.locked || target.src !== clip.src || target.stream !== clip.stream || audioRepairOf(film)?.src !== was) return 'changed';
  return editor.edit([{ clip: clip.id, prop: 'audioRepair', value }]);
}

/** Repair the clip's whole recording and play it in its place. `was`: the repair it has now. */
export async function applyRepair({ plugin, editor, projectId, clip, was, settings, revision, words, kept }: {
  plugin: string; editor: typeof cut; projectId: string; clip: CutAudioClip; was: string | undefined; settings: RepairSettings;
  /** The recording as it was listened to; one that is another by now is refused. */
  revision: string | undefined;
  words: (key: string) => string;
  kept?: () => void;
}): Promise<void> {
  const key = applyingKey(projectId, clip.id);
  if (all.get(key)?.busy) return;
  const api = pluginApi(plugin, { project: projectId });
  const request = new AbortController(), ticket = crypto.randomUUID();
  const at = (more: Partial<Applying>) => put(key, { busy: true, share: null, error: '', stop: () => request.abort(), ...more });
  at({});
  const quiet = api.events(projectId, (data) => {
    const said = data as { ticket?: string; duration: number; seconds: number };
    if (said?.ticket === ticket && said.duration > 0 && !request.signal.aborted) at({ share: Math.min(0.99, said.seconds / said.duration) });
  });
  try {
    const made = await api.post<{ src: string }>(`projects/${encodeURIComponent(projectId)}/repair-render`,
      { src: clip.src, stream: clip.stream, settings, ticket, ...(revision ? { revision } : {}) }, request.signal);
    if (request.signal.aborted) { put(key, null); return; }
    const problem = await keepRepair(editor, projectId, clip, was, { src: made.src, source: clip.src, stream: clip.stream, settings });
    if (!problem) kept?.();
    put(key, problem ? { busy: false, share: null, error: problem === 'changed' ? words('changed') : problem, stop: () => {} } : null);
  } catch (error) {
    put(key, request.signal.aborted ? null : { busy: false, share: null, error: words(wentWrong(error)), stop: () => {} });
  } finally { quiet(); }
}
