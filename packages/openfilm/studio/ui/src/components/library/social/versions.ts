import type { HostSocialDerive } from '../../../lib/host.ts';
import { sameFile, type Draft, type Source, type Target } from './model.ts';

export type Frame = HostSocialDerive['frame'];
export type Fill = HostSocialDerive['fill'];
export const frames: readonly Frame[] = ['9:16', '16:9', '3:4', '4:5', '1:1'];

// Creative defaults, not upload requirements. A portrait note can reuse a Reel
// and still have a separately composed 3:4 cover.
export function recommendedFrame(target: Target): Frame {
  switch (target.account.platform) {
    case 'youtube': return target.placement === 'shorts' ? '9:16' : '16:9';
    case 'instagram': return target.placement === 'feed' ? '4:5' : '9:16';
    case 'bilibili':
    case 'x': return '16:9';
    case 'threads':
    case 'linkedin': return '1:1';
    default: return '9:16';
  }
}

export function frameOf(source: Pick<Source, 'width' | 'height'>) {
  const { width, height } = source;
  if (!width || !height) return '';
  return frames.find(f => {
    const [w, h] = f.split(':').map(Number);
    return Math.abs(width - height * w / h) <= 1;
  }) ?? (width + '×' + height);
}

const unavailable: Source = { path: '', name: '—', bytes: 0, modified: 0, duration: 0 };
function usable(v: Source | undefined): v is Source {
  return !!v && typeof v.path === 'string' && !!v.path && typeof v.name === 'string' &&
    Number.isSafeInteger(v.bytes) && v.bytes > 0 && Number.isFinite(v.duration) && v.duration > 0 &&
    Number.isFinite(v.modified) && (!Object.hasOwn(v, 'stamp') || typeof v.stamp === 'string' && !!v.stamp);
}

// Only absence means "follow the original". A malformed binding stays visibly
// unavailable until the creator deliberately resets or replaces that account.
export function videoFor(draft: Draft, target: Target): Source {
  if (!Object.hasOwn(target, 'video')) return draft.source;
  return usable(target.video) ? target.video : unavailable;
}

export function restoreVideos(draft: Draft): Draft {
  const targets = draft.targets.map(t => Object.hasOwn(t, 'video') && !usable(t.video) ?
    { ...t, video: unavailable } : t);
  const videos = Array.isArray(draft.videos) ? draft.videos.filter(usable) : [];
  return { ...draft, targets, videos };
}

export function videoKey(s: Source) {
  return JSON.stringify([s.path, s.modified, s.bytes, s.stamp ?? '']);
}

export function fileName(s: Source) {
  return s.path.split(/[\\/]/).pop() || s.name;
}

export function sourcesOf(draft: Draft): Source[] {
  const list = [draft.source, ...draft.videos ?? [], ...draft.targets.flatMap(t => Object.hasOwn(t, 'video') ? [videoFor(draft, t)] : [])];
  return [...new Map(list.map(s => [videoKey(s), s])).values()];
}

export function sharedCount(draft: Draft, source: Source) {
  return draft.targets.filter(t => t.selected && videoKey(videoFor(draft, t)) === videoKey(source)).length;
}

// One edit commits every binding. Reject a partial, ambiguous or stale map.
// Video changes never detach any of the other fields from the common copy.
export function assignVideos(draft: Draft, assignments: ReadonlyMap<string, Source>) {
  if (!assignments.size) return draft;
  const videos = new Map(sourcesOf(draft).slice(1).filter(usable).map(s => [videoKey(s), s]));
  let changed = false;
  for (const [id, source] of assignments) {
    const matches = draft.targets.filter(t => t.account.id === id);
    if (!usable(source) || matches.length !== 1 || matches[0].status !== 'draft') return draft;
    if (source.path === draft.source.path && !sameFile(draft.source, source)) return draft;
    if (source.path !== draft.source.path) videos.set(videoKey(source), source);
  }
  const targets = draft.targets.map(t => {
    const s = assignments.get(t.account.id);
    if (!s || videoKey(videoFor(draft, t)) === videoKey(s)) return t;
    const next = { ...t };
    if (s.path === draft.source.path) delete next.video;
    else next.video = s;
    changed = true;
    return next;
  });
  return changed ? { ...draft, targets, videos: [...videos.values()] } : draft;
}

export function defaultChoices(draft: Draft, source: Source, targets: Target[]) {
  const choices = new Map<string, string>();
  for (const t of targets) {
    const frame = recommendedFrame(t);
    const existing = Object.hasOwn(t, 'video') || frameOf(source) === frame;
    choices.set(t.account.id, existing ? videoKey(videoFor(draft, t)) : frame);
  }
  return choices;
}

export type Framing = { frame: Frame | 'original'; fill: Fill };
export type FramingPlan = Map<string, Framing>;

// No export paths, captions or cover data in a reusable recipe. Scope to
// the exact account + placement and never replace a hand-picked file.
function route(t: Target) {
  return JSON.stringify([t.account.platform, t.account.id, t.placement ?? '']);
}

export function planFor(draft: Draft, choices: ReadonlyMap<string, string>, crops: ReadonlySet<string>) {
  const plan: FramingPlan = new Map();
  for (const t of draft.targets) {
    const key = choices.get(t.account.id);
    if (key === videoKey(draft.source)) plan.set(route(t), { frame: 'original', fill: 'contain' });
    else if (key && isFrame(key)) plan.set(route(t), { frame: key, fill: crops.has(t.account.id) ? 'cover' : 'contain' });
  }
  return plan;
}

export function readPlan(value: string | null): FramingPlan {
  const plan: FramingPlan = new Map();
  try {
    const list = JSON.parse(value || '[]');
    if (Array.isArray(list)) for (const row of list) {
      if (!Array.isArray(row) || typeof row[0] !== 'string') continue;
      const { frame, fill } = row[1] ?? {};
      if ((frame === 'original' || isFrame(frame)) && (fill === 'contain' || fill === 'cover')) plan.set(row[0], { frame, fill });
    }
  } catch { /* Ignore a corrupt preference. */ }
  return plan;
}

export function fromPlan(draft: Draft, plan: FramingPlan) {
  const choices = new Map<string, string>();
  const crops = new Set<string>();
  for (const t of draft.targets) {
    const value = plan.get(route(t));
    if (!t.selected || t.status !== 'draft' || Object.hasOwn(t, 'video') || !value) continue;
    const original = value.frame === 'original' || value.frame === frameOf(draft.source);
    choices.set(t.account.id, original ? videoKey(draft.source) : value.frame);
    if (!original && value.fill === 'cover') crops.add(t.account.id);
  }
  return { choices, crops };
}

type Group = { choice: string; fill: Fill; ids: string[] };
export function groupChoices(choices: ReadonlyMap<string, string>, crops: ReadonlySet<string>) {
  const groups = new Map<string, Group>();
  for (const [id, choice] of choices) {
    const fill = isFrame(choice) && crops.has(id) ? 'cover' : 'contain';
    const key = JSON.stringify([choice, fill]);
    const group = groups.get(key) ?? { choice, fill, ids: [] as string[] };
    group.ids.push(id);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function isFrame(key: string): key is Frame {
  return frames.includes(key as Frame);
}

type Task = {
  choices: ReadonlyMap<string, string>;
  source: Source;
  videos: Source[];
  crops: ReadonlySet<string>;
  derive: (frame: Frame, fill: Fill) => Promise<Source | null>;
  inspect: (source: Source) => Promise<boolean>;
  signal: AbortSignal;
};

// Group by exact existing file identity or by transform of this one original.
// Never guess that an unrelated upload with the same aspect ratio is reusable.
export async function resolveVideos({ choices, source, videos, crops, derive, inspect, signal }: Task) {
  const groups = groupChoices(choices, crops);
  const result = new Map<string, Source>();
  for (const { choice: key, fill, ids } of groups) {
    signal.throwIfAborted();
    const input = isFrame(key) ? source : videos.find(s => videoKey(s) === key);
    if (!usable(input) || !await inspect(input)) throw new Error('Video unavailable');
    signal.throwIfAborted();
    const next = isFrame(key) ? await derive(key, fill) : input;
    if (!next || !usable(next) || (isFrame(key) && (frameOf(next) !== key || next.path === source.path))) throw new Error('Incorrect output');
    for (const id of ids) result.set(id, next);
  }
  signal.throwIfAborted();
  return result;
}
