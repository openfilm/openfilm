import { analyticsWords } from '../../../i18n/social-analytics.ts';
import { batchHeaders, platformAliases } from '../../../i18n/social-cross-platform.ts';
import { copyFor, platformLabel, platforms, validLink, type Draft, type Platform, type Target } from './model.ts';
import {
  ambiguousReport, checkReadings, latestReadings, linkedPostId, linkedReport, metricsFor, readMetrics,
  type Observation, type PlatformReport, type ReadingProblem, type Scope,
} from './metrics.ts';
import { guessColumn, type Column, type Report } from './report.ts';

function submitted(target: Target) {
  return target.selected && (target.status === 'submitted' || target.status === 'live');
}

/** A target can share a saved post with other exports. Never copy those readings into a draft. */
function history(target: Target, reports: PlatformReport[]) {
  const shared = linkedReport(reports, target);
  return { shared: !!shared || ambiguousReport(reports, target), point: latestReadings(shared?.observations ?? target.observations) };
}

export function comparisons(draft: Draft, reports: PlatformReport[]) {
  return draft.targets.filter(submitted).map(target => ({ target, ...history(target, reports) }));
}

export function portfolio(drafts: Draft[], reports: PlatformReport[]) {
  return drafts.flatMap(draft => {
    const rows = comparisons(draft, reports);
    return rows.length ? [{ draft, rows, missing: rows.filter(row => !row.point).length }] : [];
  });
}

type Field = Exclude<Column, ''> | 'platform' | 'version' | 'period' | 'traffic' | 'accountId';
type Fields = Partial<Record<Field, string>>;
type Pending = { status: ReadingProblem | 'shared' | 'wrongAccount' | 'wrongVersion' | 'wrongScope' | 'wrongMetric' };
type Ready = { status: 'ready'; target: Target; record: Omit<Observation, 'recordedAt' | 'source' | 'batch'> };
export type BatchRow = { index: number; platform: string; target?: Target; date: string } & (Pending | Ready);
export type BatchPreview = {
  draft: Draft; reports: PlatformReport[]; rows: BatchRow[]; accepted: Ready[]; accounts: number;
};

const languages = Object.keys(analyticsWords);
const known = new Map<string, Platform>(Object.entries(platformAliases));
const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase();
for (const platform of platforms) {
  known.set(platform, platform);
  for (const language of languages) known.set(normalize(platformLabel(platform, language)), platform);
}
const headerName = (value: string) => normalize(value).replace(/[\s_]/g, '');
const fields = new Map<string, Field>();
for (const key of Object.keys(batchHeaders) as (keyof typeof batchHeaders)[]) {
  for (const name of batchHeaders[key]) fields.set(headerName(name), key);
}
for (const words of Object.values(analyticsWords)) {
  for (const key of ['platform', 'period', 'traffic', 'account', 'asOf', 'title', 'link', 'postId', ...metricsFor('bilibili')] as const) {
    fields.set(headerName(words[key]), key);
  }
  fields.set(headerName(words.redNote.views), 'views');
}

function fieldOf(header: string) {
  const name = headerName(header);
  const key = fields.get(name) ?? guessColumn(header, 'bilibili');
  return name.includes('%') && key !== 'completion' ? '' : key;
}

function scopeValue<T extends Scope['traffic'] | Scope['period']>(raw: string | undefined, values: T[]) {
  if (!raw) return values[0];
  const value = normalize(raw);
  return values.find(key => value === key || Object.values(analyticsWords).some(words => normalize(words[key]) === value));
}

function samePost(target: Target, row: Fields) {
  const { platform } = target.account;
  if (('link' in row || 'postId' in row) && !row.link && !row.postId) return false;
  const identity = linkedPostId(platform, target.link);
  if (row.postId && row.postId !== identity) return false;
  if (row.link && (!validLink(platform, row.link) ||
      (identity ? linkedPostId(platform, row.link) !== identity : row.link !== target.link))) return false;
  return true;
}

// Template cells are identifiers only. No account names, file paths, URLs, metrics or guessed timestamps.
export function csvTemplate(draft: Draft, reports: PlatformReport[]) {
  const targets = comparisons(draft, reports).filter(row => !row.shared).map(row => row.target);
  const metrics = metricsFor('bilibili').filter(key => targets.some(t => metricsFor(t.account.platform).includes(key)));
  const headers = ['platform', 'accountId', 'version', 'asOf', 'period', 'traffic',
    ...metrics.map(key => key === 'watch' ? 'avgWatchSeconds' : key)];
  const identifier = (value: string) => /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value) ? value : '';
  const rows = targets.map(({ account }) =>
    [account.platform, identifier(account.id), identifier(draft.id), '', 'lifetime', 'unknown', ...metrics.map(() => '')]);
  return '\uFEFF' + [headers, ...rows].map(row => row.join(',')).join('\r\n') + '\r\n';
}

/** Resolve each row inside the selected version, then compare readings only within the same account and scope. */
export function previewBatch(report: Report, draft: Draft, reports: PlatformReport[], now: number): BatchPreview | null {
  const columns = report.headers.map(fieldOf);
  const metrics = metricsFor('bilibili');
  if (!columns.includes('platform') || !columns.includes('asOf') || !metrics.some(key => columns.includes(key)) ||
      columns.includes('') || new Set(columns).size !== columns.length) return null;
  const candidates = comparisons(draft, reports);
  type Group = { scope: Scope; target: Target; indices: number[]; readings: ReturnType<typeof readMetrics>[] };
  const groups = new Map<string, Group>();
  const rows = report.rows.map((cells, index): BatchRow => {
    const row: Fields = Object.fromEntries(columns.map((column, i) => [column, cells[i]]));
    const line = { index, platform: row.platform || '', date: row.asOf || '' };
    const platform = known.get(normalize(line.platform));
    if ('version' in row && row.version !== draft.id) return { ...line, status: 'wrongVersion' };
    const matches = candidates.filter(({ target: { account } }) => account.platform === platform &&
      (!('accountId' in row) || account.id === row.accountId) &&
      (!row.account || row.account === account.id || row.account === account.label));
    if (!platform || matches.length !== 1) return { ...line, status: 'wrongAccount' };
    const { target, shared } = matches[0];
    const item = { ...line, target };
    if ((row.title && row.title !== copyFor(draft, target).title.trim()) || !samePost(target, row)) {
      return { ...item, status: 'mismatch' };
    }
    if (shared) return { ...item, status: 'shared' };
    const period = scopeValue(row.period, ['lifetime', 'daily']);
    const traffic = scopeValue(row.traffic, ['unknown', 'organic', 'all']);
    if (!period || !traffic) return { ...item, status: 'wrongScope' };
    const available = metricsFor(platform);
    if (metrics.some(key => row[key] && !available.includes(key))) return { ...item, status: 'wrongMetric' };
    const reading = readMetrics(row, available, period, now);
    if (reading.status !== 'ready') return { ...item, status: reading.status };
    const scope = { period, traffic };
    const key = JSON.stringify([platform, target.account.id, period, traffic]);
    const group: Group = groups.get(key) ?? { target, scope, indices: [], readings: [] };
    group.indices.push(index);
    group.readings.push(reading);
    groups.set(key, group);
    return { ...item, status: 'ready', record: { ...reading.record, ...scope } };
  });

  for (const { target, scope, indices, readings } of groups.values()) {
    const results = checkReadings(readings, target.observations, scope);
    results.forEach((result, i) => {
      const index = indices[i];
      const { platform, date } = rows[index];
      rows[index] = result.status === 'ready'
        ? { index, platform, date, target, status: 'ready', record: { ...result.record, ...scope } }
        : { index, platform, date, target, status: result.status };
    });
  }
  const accepted = rows.filter(row => row.status === 'ready');
  return { draft, reports, rows, accepted, accounts: new Set(accepted.map(row => row.target)).size };
}

/** One revision-checked draft write for every accepted row. Invalidate a stale preview before constructing it. */
export function applyBatch(preview: BatchPreview, draft: Draft, reports: PlatformReport[], now: number) {
  if (!preview.accepted.length || draft !== preview.draft || reports !== preview.reports) return;
  const batch = crypto.randomUUID();
  const targets = draft.targets.map(target => {
    const rows = preview.accepted.filter(row => row.target === target);
    if (!rows.length) return target;
    const incoming: Observation[] = rows.map(({ record }) => ({ ...record, source: 'csv', recordedAt: now, batch }));
    return { ...target, observations: [...target.observations, ...incoming] };
  });
  return { ...draft, targets };
}
