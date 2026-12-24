import { copyFor, creatorRoute, overseas, reviewable, supportsCreator, type Draft, type Target } from './model.ts';
import { ambiguousReport, linkedPostId, linkedReport, studioReading, type Observation, type PlatformReport } from './metrics.ts';
import { videoFor, videoKey } from './versions.ts';
import type { CreatorRequest, CreatorResult } from '../../../lib/host';

export type Mode = 'prepare' | 'report';
export type Group = 'every' | 'domestic' | 'global' | 'clear' | 'reuse';

export function selectTargets(draft: Draft, group: Group, favorites: readonly string[] = []) {
  return { ...draft, targets: draft.targets.map(item => {
    if (item.status !== 'draft') return item;
    const selected = group === 'reuse' ? favorites.includes(item.account.id) :
      group === 'global' ? overseas.includes(item.account.platform) :
      group === 'domestic' ? !overseas.includes(item.account.platform) : group === 'every';
    return selected === item.selected ? item : { ...item, selected };
  }) };
}

export function eligible(target: Target, draft: Draft, mode: Mode) {
  const { platform } = target.account;
  if (!target.selected || !supportsCreator(platform) || platform === 'youtube') return false;
  if (mode === 'prepare') return target.status === 'draft' && reviewable(copyFor(draft, target));
  return (target.status === 'submitted' || target.status === 'live') && !!linkedPostId(platform, target.link);
}

export function requestFor(target: Target, draft: Draft, owner: string, mode: Mode) {
  return { op: mode, ...creatorRoute(target.account.platform), owner, accountId: target.account.id,
    requestId: crypto.randomUUID(), draftId: draft.id, revision: draft.revision } satisfies CreatorRequest;
}

// Every queued operation uses a fresh native revision. Never follow changes
// to the source, an account or the frozen copy in a different Studio view.
export function samePlan(start: Draft, current: Draft, accountId: string) {
  const [a, extraStart] = start.targets.filter(t => t.account.id === accountId);
  const [b, extraCurrent] = current.targets.filter(t => t.account.id === accountId);
  if (extraStart || extraCurrent) return false;
  return start.id === current.id && videoKey(start.source) === videoKey(current.source) &&
    !!a && !!b && a.selected && b.selected && a.status === b.status && a.link === b.link &&
    a.placement === b.placement && videoKey(videoFor(start, a)) === videoKey(videoFor(current, b)) &&
    a.account.label === b.account.label && a.account.platform === b.account.platform &&
    (['title', 'body', 'tags', 'time', 'cover'] as const).every(k => copyFor(start, a)[k] === copyFor(current, b)[k]);
}

export function checkSample(t: Target, reports: PlatformReport[], result: CreatorResult, now: number) {
  if (result.status !== 'read' || ambiguousReport(reports, t)) return null;
  const history = linkedReport(reports, t)?.observations ?? t.observations;
  return studioReading(t.link, result, history, now, t.account.platform);
}

export function appendSamples(draft: Draft, reports: PlatformReport[], readings: Map<string, Observation>) {
  const updates = new Map<PlatformReport, Observation>();
  let direct = false;
  const targets = draft.targets.map(target => {
    const sample = readings.get(target.account.id);
    if (!sample || ambiguousReport(reports, target)) return target;
    const shared = linkedReport(reports, target);
    if (shared) { updates.set(shared, sample); return target; }
    direct = true;
    return { ...target, observations: [...target.observations, sample] };
  });
  return {
    draft: direct ? { ...draft, targets } : undefined,
    reports: updates.size ? reports.map(r => {
      const sample = updates.get(r);
      return sample ? { ...r, observations: [...r.observations, sample] } : r;
    }) : undefined,
  };
}
