import { reportHeaders } from '../../../i18n/social-analytics.ts';
import { noteId, type Platform } from './model.ts';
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

export function guessColumn(header: string, platform: Platform): Column {
  const name = header.toLowerCase().normalize('NFKC').replace(/[\s_]/g, '').replace(/\(%\)|%$/, '');
  const available: Column[] = ['asOf', 'postId', 'link', 'account', 'title', ...metricsFor(platform)];
  return available.find(key => key && reportHeaders[key].includes(name)) || '';
}

export function identityColumn(key: Column) {
  return key === 'link' || key === 'postId' || key === 'account' || key === 'title';
}

// Only strip tracking data when a known URL structure carries a stable post ID in the path.
function postKey(platform: Platform, link: string): string {
  if (platform === 'xiaohongshu') return noteId(link) ?? '';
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

export function previewReport(report: Report, mapping: Column[], target: { platform: Platform; link: string },
  scope: Scope, observations: Observation[], now: number) {
  const keys = metricsFor(target.platform);
  const selected = mapping.filter(Boolean);
  if (!mapping.includes('asOf') || !keys.some(key => mapping.includes(key)) || new Set(selected).size !== selected.length) {
    return { error: 'invalidMapping' as const, rows: [] };
  }
  // Local labels and titles cannot identify a post. Reject mixed reports and require a person to
  // confirm the selected work/account even when all rows have the same metadata.
  for (const [index, header] of report.headers.entries()) {
    const column = mapping[index];
    const detected = guessColumn(header, target.platform);
    if (identityColumn(detected) && column !== detected) return { error: 'invalidMapping' as const, rows: [] };
    if ((column === 'account' || column === 'title') && new Set(report.rows.map(row => row[index])).size > 1) {
      return { error: 'mixedReport' as const, rows: [] };
    }
  }
  const post = postKey(target.platform, target.link);
  const candidates = report.rows.map(row => {
    const fields = Object.fromEntries(mapping.map((column, index) => [column, row[index]]));
    if (('link' in fields && (!post || postKey(target.platform, fields.link) !== post)) ||
        ('postId' in fields && (!post || post !== fields.postId))) return { status: 'mismatch' as const };
    return readMetrics(fields, keys, scope.period, now);
  });
  return { rows: checkReadings(candidates, observations, scope) };
}
