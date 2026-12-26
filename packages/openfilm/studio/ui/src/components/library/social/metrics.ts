import { accountRef, noteId, postLink, supportsCreator, validPostId, type Account, type CreatorPlatform, type Draft, type Platform, type Target } from './model.ts';
import type { CreatorPost, CreatorResult, CreatorCard } from '../../../lib/host.ts';
import { postIdOf } from 'openfilm/kernel/social-profiles';

const common = ['views', 'likes', 'comments', 'shares', 'saves', 'completion', 'watch'] as const;
export type Metric = typeof common[number] | 'coins' | 'danmaku';
export type Values = Partial<Record<Metric, number>>;
export type Scope = { period: 'lifetime' | 'daily'; traffic: 'unknown' | 'organic' | 'all' };

/** A reading belongs to one local export task or to a standalone platform report. A date without time keeps the report's precision.
 * Timestamped observations use UTC+8. Day-only values keep the date printed in the source report. */
export type Observation = Scope & {
  asOf: string;
  values: Values;
  recordedAt: number;
  source: 'manual' | 'csv' | 'studio';
  observedAt?: number;
  batch?: string;
};

/** Existing online work need not have a local export or a submission event. */
export type PlatformReport = CreatorPost & { account: Account; title?: string; observations: Observation[] };

function postKey(platform: Platform, id: string): CreatorPost {
  return platform === 'bilibili' ? { bvid: id } : { postId: id };
}

// Reject a cross-platform response even if the title or account label matches.
export function postIdFor(platform: Platform, item: CreatorPost) {
  const id = platform === 'bilibili' ? item.bvid : item.postId;
  return validPostId(platform, id) && !(item.postId !== undefined && item.bvid !== undefined) ? id : undefined;
}

export function replacePlatformReport(reports: PlatformReport[], account: Account, id: string, observations: Observation[], selectedTitle?: string) {
  if (!validPostId(account.platform, id)) return reports;
  const same = (r: PlatformReport) => r.account.platform === account.platform && r.account.id === account.id &&
    postIdFor(account.platform, r) === id;
  const others = reports.filter(r => !same(r));
  if (!observations.length) return others;
  // A saved reading can keep its own display title. Never persist the rest of a picker page.
  const title = selectedTitle?.trim() || reports.find(same)?.title;
  return [{ account: accountRef(account), ...postKey(account.platform, id), ...(title ? { title } : {}), observations }, ...others];
}

// A linked export and its saved work must refer to exactly the same account and platform.
export function savedPostsFor(reports: PlatformReport[], account: Account) {
  const posts = new Map<string, PlatformReport | null>();
  for (const report of reports) {
    if (report.account.platform !== account.platform || report.account.id !== account.id || !report.observations.length) continue;
    const id = postIdFor(account.platform, report);
    if (id) posts.set(id, posts.has(id) ? null : report);
  }
  return [...posts].flatMap(([id, report]) => report ? [{ id, report }] : []);
}

/** Show a previously saved work on its linked export without copying the record.
 * A version that already has its own measurements keeps its separate history. */
export function linkedReport(reports: PlatformReport[], target: Target) {
  if (!target.selected || target.observations.length || !['submitted', 'live'].includes(target.status)) return;
  const postId = linkedPostId(target.account.platform, target.link);
  if (!postId) return;
  return savedPostsFor(reports, target.account).find(item => item.id === postId)?.report;
}

export function ambiguousReport(reports: PlatformReport[], target: Target) {
  if (target.observations.length) return false;
  const { id, platform } = target.account;
  const post = linkedPostId(platform, target.link);
  return !!post && reports.filter(r => r.account.id === id && r.account.platform === platform &&
    postIdFor(platform, r) === post && r.observations.length).length > 1;
}

export function matchingExports(drafts: Draft[], platform: CreatorPlatform, accountId: string, id: string) {
  return drafts.filter(draft => draft.targets.some(t => t.selected && t.account.id === accountId &&
    t.account.platform === platform && (t.status === 'submitted' || t.status === 'live') && linkedPostId(platform, t.link) === id));
}

export function metricsFor(platform: Platform): readonly Metric[] {
  return platform === 'bilibili' ? [...common, 'coins', 'danmaku'] : common;
}

export function reportTime(now: number): string {
  return new Date(now + 8 * 3600_000).toISOString().slice(0, 16);
}

export function biliPostId(link: string) {
  return /^https:\/\/(?:(?:www|m)\.)?bilibili\.com\/video\/(BV[A-Za-z0-9]{10})\/?(?:[?#].*)?$/.exec(link)?.[1];
}

export function linkedPostId(platform: Platform, link: string) {
  if (platform === 'bilibili') return biliPostId(link);
  if (platform === 'xiaohongshu') return noteId(link);
  if (platform === 'douyin') return /^https:\/\/(?:www\.)?douyin\.com\/video\/([0-9]{15,20})\/?(?:[?#].*)?$/.exec(link)?.[1];
  return postIdOf(platform, link);
}

/** The picker receives a temporary page of titles only. Never use a title as the post ID. */
export function listedPosts(reply: CreatorResult | undefined, platform: CreatorPlatform = 'bilibili') {
  if (reply?.status !== 'listed' || !Array.isArray(reply.posts)) return [];
  const titles = new Map<string, string>();
  for (const item of reply.posts) {
    if (typeof item?.title !== 'string') continue;
    const id = postIdFor(platform, item);
    if (!id) continue;
    const title = item.title.trim();
    if (!title) continue;
    // Suppress inconsistent duplicates instead of choosing a title for the user.
    titles.set(id, titles.has(id) && titles.get(id) !== title ? '' : title);
  }
  return [...titles].filter(([, title]) => title).map(([id, title]) => ({ ...postKey(platform, id), title }));
}

const cardKey = (key: unknown) => typeof key === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key);

/** Cards never carry counts or a trusted video ID. Duplicate titles are allowed, duplicate keys are ambiguous. */
export function listedCards(reply: CreatorResult | undefined, platform: CreatorPlatform): CreatorCard[] {
  if (platform === 'bilibili' || reply?.status !== 'listed' || !Array.isArray(reply.cards)) return [];
  const cards = new Map<string, CreatorCard | null>();
  for (const item of reply.cards) {
    if (!cardKey(item?.key)) continue;
    const { key, title, publishedAt, pending } = item;
    if (cards.has(key) || typeof title !== 'string' || !title.trim() || typeof publishedAt !== 'string' ||
        !publishedAt.trim() || typeof pending !== 'boolean') {
      cards.set(key, null);
    } else {
      cards.set(key, { key, title: title.trim(), publishedAt: publishedAt.trim(), pending });
    }
  }
  return [...cards.values()].filter((card): card is CreatorCard => !!card);
}

/** Resolve the permanent identity only after the person selects a card and the site confirms it. */
export function cardReading(card: CreatorCard, account: Account, reports: PlatformReport[],
  reply: Extract<CreatorResult, { status: 'read' }>, now: number) {
  const { platform } = account;
  if (!supportsCreator(platform) || platform === 'bilibili' || card.pending !== false ||
      !cardKey(card.key) || reply.cardKey !== card.key) return;
  const id = postIdFor(platform, reply);
  if (!id) return;
  const history = reports.find(r => r.account.platform === platform && r.account.id === account.id &&
    postIdFor(platform, r) === id)?.observations ?? [];
  const checked = studioReading(postLink(platform, id), reply, history, now, platform, card.key);
  return { id, history, checked };
}

/** Check the returned identity again and reuse the same conflict rules as manual / CSV readings.
 * This timestamp describes what the person saw, not the platform's last refresh. */
export function studioReading(link: string, reply: Extract<CreatorResult, { status: 'read' }>, history: Observation[], now: number,
  platform: Platform = 'bilibili', expectedCardKey?: string) {
  const { observedAt } = reply;
  const id = postIdFor(platform, reply);
  if (!id || reply.cardKey !== expectedCardKey || id !== linkedPostId(platform, link) ||
      !Number.isSafeInteger(observedAt) || observedAt <= 0 || observedAt > now) {
    return { status: 'unverified' } as const;
  }
  const values: Values = {};
  for (const key of ['views', 'likes', 'comments', 'shares', 'saves', 'coins', 'danmaku'] as const) {
    if (platform !== 'bilibili' && (key === 'coins' || key === 'danmaku')) continue;
    const value = reply.values?.[key];
    if (Number.isSafeInteger(value) && value >= 0) values[key] = value;
  }
  if (!Object.keys(values).length) return { status: 'unverified' } as const;
  const scope: Scope = { period: 'lifetime', traffic: 'unknown' };
  const [result] = checkReadings([{ status: 'ready', record: { asOf: reportTime(observedAt), values } }], history, scope);
  if (result.status !== 'ready') return result;
  const record: Observation = { ...result.record, ...scope, observedAt, recordedAt: now, source: 'studio' };
  return { status: 'ready', record } as const;
}

function parseDate(value: string, period: Scope['period'], now: number): string | null {
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(value.trim());
  if (!match || (period === 'daily' && match[4])) return null;
  const [, year, month, day, hour, minute, second] = match;
  const date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  const time = hour ? 'T' + hour.padStart(2, '0') + ':' + minute + (second && second !== '00' ? ':' + second : '') : '';
  const asOf = date + time;
  const stamp = Date.parse(date + (time || 'T00:00') + '+08:00');
  if (!Number.isFinite(stamp) || stamp > now) return null;
  // Date.parse silently carries February 30 or 24:00 into the following day.
  return new Date(stamp + 8 * 3600_000).toISOString().startsWith(asOf) ? asOf : null;
}

function readValue(key: Metric, value: string): number | null {
  if (key === 'completion' || key === 'watch') {
    const decimal = key === 'completion' ? value.replace(/\s*[%％]$/, '') : value;
    if (!/^\d+(?:[.,]\d+)?$/.test(decimal)) return null;
    const count = Number(decimal.replace(',', '.'));
    return count <= (key === 'completion' ? 100 : Number.MAX_SAFE_INTEGER) ? count : null;
  }
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) return null;
  const count = Number(value.replaceAll(',', ''));
  return Number.isSafeInteger(count) ? count : null;
}

export type ReadingProblem = 'invalidDate' | 'invalidValue' | 'missingValues' | 'mismatch' | 'duplicate' | 'conflict';
type Candidate = Pick<Observation, 'asOf' | 'values'>;
type Result = { status: 'ready'; record: Candidate } | { status: ReadingProblem };

export function readMetrics(fields: Partial<Record<Metric | 'asOf', string>>, keys: readonly Metric[], period: Scope['period'], now: number): Result {
  const asOf = parseDate(fields.asOf || '', period, now);
  if (!asOf) return { status: 'invalidDate' };
  const values: Values = {};
  for (const key of keys) {
    const cell = fields[key]?.trim();
    if (!cell || /^(?:[-—–]+|N\/A)$/i.test(cell)) continue;
    const value = readValue(key, cell);
    if (value === null) return { status: 'invalidValue' };
    values[key] = value;
  }
  return Object.keys(values).length ? { status: 'ready', record: { asOf, values } } : { status: 'missingValues' };
}

function series(observations: Observation[], scope: Scope) {
  const points = new Map<string, Values>();
  for (const row of observations) {
    if (row.period !== scope.period || row.traffic !== scope.traffic) continue;
    if (!points.has(row.asOf)) points.set(row.asOf, {});
    Object.assign(points.get(row.asOf)!, row.values);
  }
  return points;
}

/** Compare only two actual readings from this task with the same scope. A day-only reading cannot
 * establish an ordering against a timestamp on the same day. */
export function latestReadings(observations: Observation[]) {
  const latest = observations.reduce<Observation | undefined>((best, row) =>
    !best || row.asOf > best.asOf || (row.asOf === best.asOf && row.recordedAt > best.recordedAt) ? row : best, undefined);
  if (!latest) return;
  const points = series(observations, latest);
  const sources = new Set(observations.filter(row => row.asOf === latest.asOf && row.period === latest.period &&
    row.traffic === latest.traffic).map(row => row.source));
  const previous = [...points.keys()].sort().reverse().find(at =>
    at < latest.asOf && !(at.length === 10 && latest.asOf.startsWith(at)));
  return { latest, sources: [...sources], values: points.get(latest.asOf)!, previous, before: previous ? points.get(previous) : undefined };
}

/** Ignore exact duplicates, accept supplemental fields, never overwrite a reading. With contradictory
 * rows in one file, reject all conflicting claims rather than letting file order pick the winner. */
export function checkReadings(rows: Result[], observations: Observation[], scope: Scope): Result[] {
  const saved = series(observations, scope);
  const incoming = new Map<string, Map<Metric, Set<number>>>();
  for (const row of rows) {
    if (row.status !== 'ready') continue;
    const { asOf, values } = row.record;
    if (!incoming.has(asOf)) incoming.set(asOf, new Map());
    const claims = incoming.get(asOf)!;
    for (const key of Object.keys(values) as Metric[]) {
      if (!claims.has(key)) claims.set(key, new Set());
      claims.get(key)!.add(values[key]!);
    }
  }
  return rows.map(row => {
    if (row.status !== 'ready') return row;
    const { asOf, values } = row.record;
    const existing = saved.get(asOf) ?? {};
    const extra: Values = {};
    for (const key of Object.keys(values) as Metric[]) {
      if (existing[key] !== undefined) {
        if (existing[key] !== values[key]) return { status: 'conflict' };
      } else if (incoming.get(asOf)!.get(key)!.size > 1) return { status: 'conflict' };
      else extra[key] = values[key];
    }
    if (!Object.keys(extra).length) return { status: 'duplicate' };
    saved.set(asOf, { ...existing, ...extra });
    return { status: 'ready', record: { asOf, values: extra } };
  });
}
