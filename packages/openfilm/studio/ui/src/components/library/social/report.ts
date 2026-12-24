import { reportHeaders, studioDay, studioTotal, youtubeHeaders } from '../../../i18n/social-analytics.ts';
import { noteId, type Account, type Platform } from './model.ts';
import { postIdOf } from 'openfilm/kernel/social-profiles';
import { checkReadings, metricsFor, readMetrics, type Metric, type Observation, type Scope } from './metrics.ts';

export type Report = { headers: string[]; rows: string[][] };
export type Column = Metric | 'asOf' | 'link' | 'postId' | 'account' | 'title' | '';
export const maxFileBytes = 2 * 1024 * 1024;

/** Single-work UTF-8 spreadsheets. Quoted separators, line breaks, and doubled quotes are data.
 * Keep the preview bounded and reject broken files rather than shifting cells into adjacent metrics. */
export function readReport(input: string): Report | null {
  const text = input.replace(/^\uFEFF/, '');
  if (!text || text.length > maxFileBytes || /[\0\uFFFD]/.test(text)) return null;
  const separator = text.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '').match(/[,\t;]/)?.[0];
  if (!separator) return null;
  const table: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n';
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === separator || ch === '\r' || ch === '\n') {
      row.push(cell.trim());
      if (row.length > 64) return null;
      cell = '';
      closed = false;
      if (ch !== separator) {
        if (row.some(Boolean)) table.push(row);
        if (table.length > 1001) return null;
        row = [];
      }
    } else if (closed && !ch.trim()) continue;
    else if (closed || (ch === '"' && cell.trim())) return null;
    else if (ch === '"') quoted = true;
    else cell += ch;
  }
  const [headers, ...rows] = table;
  if (quoted || !rows.length || headers.length < 2 || rows.some(line => line.length !== headers.length)) return null;
  return { headers, rows };
}

const normalized = (header: string) => header.toLowerCase().normalize('NFKC').replace(/[\s_]/g, '');

export function guessColumn(header: string, platform: Platform): Column {
  const raw = normalized(header);
  if (platform === 'youtube') {
    // A view percentage is not a completion rate. Likes as a percentage are not counts.
    if (raw.includes('%')) return '';
    for (const [key, names] of Object.entries(youtubeHeaders)) if (names.includes(raw)) return key as Column;
  }
  const name = raw.replace(/\(%\)|%$/, '');
  const available: Column[] = ['asOf', 'postId', 'link', 'account', 'title', ...metricsFor(platform)];
  return available.find(key => key && reportHeaders[key].includes(name)) || '';
}

export function identityColumn(key: Column) {
  return key === 'link' || key === 'postId' || key === 'account' || key === 'title';
}

// Compare IDs only when a recognized work URL carries one. Legacy manual links keep exact matching.
function postKey(platform: Platform, link: string): string {
  if (platform === 'xiaohongshu') return noteId(link) ?? '';
  if (platform !== 'bilibili' && platform !== 'douyin' && platform !== 'kuaishou' && platform !== 'weixin') {
    return postIdOf(platform, link) ?? '';
  }
  const workId = postIdOf(platform, link);
  if (workId) return workId;
  try {
    const url = new URL(link);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    const host = url.hostname.replace(/^(?:www|m)\./, '');
    const ids = {
      bilibili: host === 'bilibili.com' && /^\/video\/((?:BV|av)[a-zA-Z0-9]+)\/?$/.exec(url.pathname),
      douyin: host === 'douyin.com' && /^\/video\/(\d+)\/?$/.exec(url.pathname),
      kuaishou: host === 'kuaishou.com' && /^\/short-video\/([\w-]+)\/?$/.exec(url.pathname),
      weixin: false,
    };
    const id = ids[platform];
    return Array.isArray(id) ? id[1] : url.href;
  } catch { return ''; }
}

// The report day is a Pacific calendar day, including DST. Keep its date label intact.
// https://developers.google.com/youtube/analytics/dimensions#time-periods
function youtubeToday(now: number) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(now);
  const field = (name: string) => Number(parts.find(item => item.type === name)?.value);
  return Date.UTC(field('year'), field('month') - 1, field('day'));
}

function youtubeSeconds(value: string) {
  const match = /^(?:(\d+):)?([0-5]?\d):([0-5]\d)$/.exec(value);
  return match ? String(Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3])) : value;
}

export function previewReport(report: Report, mapping: Column[], target: { platform: Platform; link: string; account?: Account },
  scope: Scope, observations: Observation[], now: number) {
  const keys = metricsFor(target.platform);
  const selected = mapping.filter(Boolean);
  if (mapping.length !== report.headers.length || !mapping.includes('asOf') || !keys.some(key => mapping.includes(key))
      || new Set(selected).size !== selected.length) {
    return { error: 'invalidMapping' as const, rows: [] };
  }
  const youtube = target.platform === 'youtube';
  const daily = youtube && studioDay.has(normalized(report.headers[mapping.indexOf('asOf')]));
  if (daily && scope.period !== 'daily') return { error: 'youtubeDaily' as const, rows: [] };
  const dayLimit = daily ? youtubeToday(now) : now;
  const post = postKey(target.platform, target.link);
  const rows = report.rows.map(row => Object.fromEntries(mapping.map((column, index) => [column, row[index]])));
  // Keep skipped totals in the preview at their original row numbers. They must not
  // participate in identity, duplicate, or conflict checks against the detail rows.
  const summary = rows.map(fields => youtube && (studioTotal.test(fields.asOf) || studioTotal.test(fields.postId)
    || (!fields.asOf && !fields.postId && studioTotal.test(fields.title))));
  const details = rows.filter((_, index) => !summary[index]);
  // Local labels and titles cannot identify a post. Reject mixed reports and require a person to
  // confirm the selected work/account even when all rows have the same metadata.
  for (const [index, header] of report.headers.entries()) {
    const column = mapping[index];
    const detected = guessColumn(header, target.platform);
    // Never remap Video publish time to a report date or Watch time (hours) to average seconds.
    if ((identityColumn(detected) || (youtube && column)) && column !== detected) {
      return { error: 'invalidMapping' as const, rows: [] };
    }
    if ((column === 'account' || column === 'title') && new Set(details.map(row => row[column])).size > 1) {
      return { error: 'mixedReport' as const, rows: [] };
    }
  }
  if (youtube && mapping.includes('account') && details.length) {
    const { account } = target;
    const channel = details[0].account;
    if (!channel || account?.platform !== 'youtube' || (channel !== account.id && channel !== account.label.trim())) {
      return { error: 'youtubeAccount' as const, rows: [] };
    }
  }
  const candidates = rows.map((fields, index) => {
    if (summary[index] || (youtube && !post)) return { status: 'mismatch' as const };
    if (('link' in fields && (!post || postKey(target.platform, fields.link) !== post)) ||
        ('postId' in fields && (!post || post !== fields.postId))) return { status: 'mismatch' as const };
    if (youtube) {
      fields.asOf = fields.asOf.replace(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/, '$1-$2-$3');
      if (fields.watch) fields.watch = youtubeSeconds(fields.watch);
    }
    return readMetrics(fields, keys, scope.period, dayLimit);
  });
  return { rows: checkReadings(candidates, observations, scope).map((result, index) =>
    summary[index] ? { status: 'ignored' as const } : result) };
}
