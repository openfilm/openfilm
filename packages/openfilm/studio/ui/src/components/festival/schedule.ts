import { statusLabels } from './i18n/calendar.ts';
import { contestIds } from './prizes.ts';

/** All deadlines are half-open instants at Beijing midnight, independent of the desktop timezone. */
export const boundaries = [
  ['early', '2026-12-30T00:00:00+08:00'],
  ['open', '2027-01-01T00:00:00+08:00'],
  ['review', '2027-01-11T00:00:00+08:00'],
  ['payout', '2027-01-18T00:00:00+08:00'],
  ['ended', '2027-01-25T00:00:00+08:00'],
] as const;
export type Phase = 'before' | typeof boundaries[number][0];

export function phaseAt(time: number): Phase {
  return boundaries.findLast(([, start]) => Date.parse(start) <= time)?.[0] ?? 'before';
}

// Publication and joint-film selections have their own results, outside the four fixed pools.
export const publishedIds = [...contestIds, 'promo', 'joint'];

// The Jan 1 schedule is independent of the installed app version. Sharing and Ambassador II have separate rewards.
export const startsAtRelease = (id: string) => contestIds.includes(id) || ['share', 'promo', 'joint', 'red'].includes(id);

export const DAY = 86_400_000;
const offset = 8 * 3_600_000;
export const beijingMidnight = (time: number) => Math.floor((time + offset) / DAY) * DAY - offset;
export const beijingDate = (time: number) => new Date(time + offset).toISOString().slice(0, 10);
export const opensAt = (id: string, startsAt: number) =>
  Math.max(startsAt, Date.parse(boundaries[id === 'beta' || startsAtRelease(id) ? 1 : 0][1]));

export function eventOpen(phase: Phase, id: string): boolean {
  if (id === 'beta') return false; // awarded automatically in batches from Jan 1
  return phase === 'open' || (phase === 'early' && !startsAtRelease(id));
}

export function eventStatus(phase: Phase, id: string, en = false): string {
  const copy = statusLabels(en);
  if (id === 'beta') return copy.issueDate;
  if (eventOpen(phase, id)) return copy.live;
  if (phase === 'before' || phase === 'early') return startsAtRelease(id) ? copy.contests : copy.perks;
  if (!publishedIds.includes(id)) return copy.ended;
  return phase === 'review' ? copy.review : phase === 'payout' ? copy.payout : copy.results;
}

// Sample each preview phase at its first Beijing midnight. Never re-open a closed server activity.
const previewStart = new Map<Phase, string>([['before', '2026-12-29T00:00:00+08:00'], ...boundaries]);
type CommunityWindow = { running: boolean; from: string; closes: string | null; until: string | null };

export function communityOpen(item: CommunityWindow, selected: Phase | null): boolean {
  if (!item.running || !selected) return item.running;
  const start = previewStart.get(selected)!;
  const day = start.slice(0, 10);
  if (item.closes) {
    const at = Date.parse(start);
    return Date.parse(item.from) <= at && at < Date.parse(item.closes);
  }
  return item.from <= day && (!item.until || day <= item.until);
}
