import { copyFor, creatorRoute, overseas, reviewable, supportsCreator, type Draft, type Target } from './model.ts';
import { ambiguousReport, linkedPostId, linkedReport, studioReading, type Observation, type PlatformReport } from './metrics.ts';
import { coverSlots } from './coverImage.ts';
import { videoFor, videoKey } from './versions.ts';
import type { CreatorRequest, CreatorResult } from '../../../lib/host';

export type Mode = 'prepare' | 'report';
export type Group = 'every' | 'domestic' | 'global' | 'clear' | 'reuse';

export function selectTargets(draft: Draft, group: Group, favorites: readonly string[] = []) {
  return { ...draft, targets: draft.targets.map(item => {
    if (item.removed || item.status !== 'draft') return item;
    const selected = group === 'reuse' ? favorites.includes(item.account.id) :
      group === 'global' ? overseas.includes(item.account.platform) :
      group === 'domestic' ? !overseas.includes(item.account.platform) : group === 'every';
    return selected === item.selected ? item : { ...item, selected };
  }) };
}

export function eligible(target: Target, draft: Draft, mode: Mode) {
  const { platform } = target.account;
  if (target.removed || !target.selected || !supportsCreator(platform)) return false;
  if (mode === 'prepare') return target.status === 'draft' && reviewable(copyFor(draft, target));
  return platform !== 'youtube' && (target.status === 'submitted' || target.status === 'live') && !!linkedPostId(platform, target.link);
}

export function queuedTargets(draft: Draft, mode: Mode, accepts?: (target: Target) => boolean) {
  const items = draft.targets.filter(t => eligible(t, draft, mode) && (!accepts || accepts(t)));
  // Keep the external Studio window out of the way until automatic preparation has finished.
  return [...items.filter(t => t.account.platform !== 'youtube'), ...items.filter(t => t.account.platform === 'youtube')];
}

// Send IDs only. The desktop reads the saved files and copy for the native confirmation.
export function approvalFor(targets: Target[], draft: Draft, owner: string) {
  return { op: 'approveBatch', owner, draftId: draft.id, revision: draft.revision,
    targets: targets.map(({ account }) => ({ accountId: account.id, platform: account.platform })) } satisfies CreatorRequest;
}

export function requestFor(target: Target, draft: Draft, owner: string, mode: Mode, batchId?: string) {
  return { op: mode, ...creatorRoute(target.account.platform), owner, accountId: target.account.id,
    ...(mode === 'prepare' && batchId ? { batchId } : {}),
    requestId: crypto.randomUUID(), draftId: draft.id, revision: draft.revision } satisfies CreatorRequest;
}

export type BatchIssue = 'unverified' | 'busy' | 'partial' | 'siteCheck' | 'unavailable' | 'changed';
export type BatchResult = { status: 'skipped' | 'prepared' | 'manual' | 'needs'; issue?: BatchIssue; stop?: boolean };

// Trust only the saved handoff for this exact request. Closing one window or hitting a login
// challenge skips that site, while a conflicting edit invalidates the rest of the approval.
export function preparationResult(before: Draft, after: Draft | undefined, request: ReturnType<typeof requestFor>,
  reply: CreatorResult, skipped: boolean): BatchResult {
  const conflict: BatchResult = { status: 'needs', issue: 'changed', stop: true };
  if (!after || before.id !== after.id || before.id !== request.draftId || before.revision !== request.revision) return conflict;
  const [saved, duplicate] = after.targets.filter(t => t.account.id === request.accountId);
  if (duplicate || !saved?.selected || saved.account.platform !== (request.platform ?? 'bilibili')) return conflict;
  const ours = saved.status === 'checking' && saved.handoff?.id === request.requestId;
  if (reply.status === 'changed' || (ours ? ![1, 2].includes(after.revision - before.revision) :
    after.revision !== before.revision || !samePlan(before, after, request.accountId))) return conflict;
  if (ours) {
    if (saved.account.platform === 'youtube') return reply.status === 'manual' ? { status: 'manual' } :
      { status: 'needs', issue: 'unavailable' };
    if (saved.handoff?.status === 'prepared') return saved.handoff.fields?.siteCheck === 'pending' ?
      { status: 'needs', issue: 'siteCheck' } : { status: 'prepared' };
    return { status: 'needs', issue: 'partial' };
  }
  if (skipped || reply.status === 'cancelled' || reply.status === 'closed') return { status: 'skipped' };
  if (reply.status === 'busy' || reply.status === 'unverified') return { status: 'needs', issue: reply.status };
  return { status: 'needs', issue: 'unavailable' };
}

// Soft warnings only. Keep the creator's exact text when copying to Studio.
export function youtubeFields(copy: Pick<Draft['common'], 'title' | 'body' | 'tags'>) {
  return (['title', 'body', 'tags'] as const).filter(key => copy[key]).map(key => {
    const length = Array.from(copy[key]).length;
    const limit = key === 'title' ? 100 : key === 'body' ? 5000 : undefined;
    return { key, value: copy[key], length, limit, over: !!limit && length > limit };
  });
}

// Every queued operation uses a fresh native revision. Never follow changes
// to the source, an account or the frozen copy in a different Studio view.
export function samePlan(start: Draft, current: Draft, accountId: string) {
  const [a, extraStart] = start.targets.filter(t => t.account.id === accountId);
  const [b, extraCurrent] = current.targets.filter(t => t.account.id === accountId);
  if (!a || !b || extraStart || extraCurrent) return false;
  const x = copyFor(start, a), y = copyFor(current, b);
  return start.id === current.id && videoKey(start.source) === videoKey(current.source) &&
    a.selected && b.selected && a.status === b.status && a.link === b.link &&
    a.placement === b.placement && videoKey(videoFor(start, a)) === videoKey(videoFor(current, b)) &&
    a.account.label === b.account.label && a.account.platform === b.account.platform &&
    (['title', 'body', 'tags', 'time', 'cover', 'coverRatio'] as const).every(k => x[k] === y[k]) &&
    coverSlots.every(slot => x.covers?.[slot] === y.covers?.[slot]);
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
