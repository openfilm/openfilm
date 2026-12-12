/**
 * Taking a project off the Projects list also removes it from every sidebar and closes its tab
 * (main.mjs projectsGone, `onGone`). Opening its folder lists it again. The sidebar's own Remove
 * project command only hides a row until the project is reopened and never calls this function.
 */
import { api } from '@/api';
import { studioHost } from '@/lib/host';

/** What came of it: the projects taken off, those an agent is at work in (closing their tabs would stop it), those refused. */
export interface OffList { removed: string[]; working: string[]; failed: string[] }

/** Take `ids` off the list, except those an agent is at work in right now (read afresh: one may have started since). */
export async function takeOffList(ids: readonly string[]): Promise<OffList> {
  const now = await api.projects().catch(() => null);
  const busy = new Set((now ?? []).filter((p) => p.working).map((p) => p.id));
  const asked = ids.filter((id) => !busy.has(id));
  const results = await Promise.allSettled(asked.map((id) => api.unlistProject(id)));
  const removed = asked.filter((_, i) => results[i]?.status === 'fulfilled');
  if (removed.length) void studioHost?.tabs?.gone?.(removed);
  return { removed, working: ids.filter((id) => busy.has(id)), failed: asked.filter((_, i) => results[i]?.status !== 'fulfilled') };
}
