import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyBatch, comparisons, csvTemplate, portfolio, previewBatch } from './library/social/crossReadings.ts';
import { createDraft, platforms, postLink, type Account, type Draft, type Platform } from './library/social/model.ts';
import { replacePlatformReport, type Observation, type PlatformReport } from './library/social/metrics.ts';
import { readReport } from './library/social/report.ts';
import { crossWords } from '../i18n/social-cross-platform.ts';

const now = Date.parse('2026-05-10T16:02:03Z');
const source = { path: '/private/scenes/clip.mp4', name: 'clip.mp4', bytes: 123, duration: 2, modified: 10 };
const day = '2026-05-10';
const baseline: Observation = { asOf: day, period: 'lifetime', traffic: 'unknown', source: 'studio',
  recordedAt: now, observedAt: now, values: { views: 9, comments: 0 } };
const video = 'ABCdef4gh7X';

function submitted(...selected: Platform[]) {
  const draft = createDraft(source, selected.map(platform => ({ platform, label: '', id: platform })));
  for (const target of draft.targets) { target.status = 'submitted'; target.selected = true; }
  return draft;
}

function preview(text: string, draft: Draft, reports: PlatformReport[] = []) {
  const file = readReport(text);
  assert.ok(file);
  const result = previewBatch(file, draft, reports, now);
  assert.ok(result);
  return result;
}

test('comparisons show each submitted account independently, including unknown values and missing reports', () => {
  const draft = submitted('youtube', 'douyin', 'bilibili', 'xiaohongshu', 'weixin');
  const [youtube, douyin, bili, red, channels] = draft.targets;
  youtube.link = postLink('youtube', video);
  const reports = replacePlatformReport([], youtube.account, video, [
    { ...baseline, asOf: '2026-05-09', values: { views: 3 } },
    { ...baseline, asOf: day, traffic: 'organic', values: { views: 77 } },
    { ...baseline, asOf: day, values: { views: 9 } },
    { ...baseline, asOf: day + 'T12:00', values: { views: 12, comments: 0 } },
  ]);
  douyin.status = 'live';
  bili.status = 'checking';
  red.status = 'scheduled';
  channels.selected = false;
  const rows = comparisons(draft, reports);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].shared, true);
  assert.deepEqual(rows[0].point?.values, { views: 12, comments: 0 });
  assert.deepEqual(rows[0].point?.before, { views: 3 });
  assert.equal(rows[0].point?.previous, '2026-05-09');
  assert.equal(rows[1].point, undefined);
  assert.equal(rows[1].shared, false);
  const items = portfolio([createDraft(source, []), draft], reports);
  assert.equal(items.length, 1);
  assert.equal(items[0].draft, draft);
  assert.equal(items[0].missing, 1);
  assert.deepEqual(youtube.observations, []);
});

test('the template round-trips thirteen platforms and commits all new rows to a single immutable draft', () => {
  const draft = submitted(...platforms);
  assert.equal(draft.targets.length, 13);
  draft.revision = 17;
  draft.targets[0].account.label = '=HYPERLINK("short-url")';
  draft.targets[1].link = 'https://www.xiaohongshu.com/explore/64abcdef0000000000000001?from=private';
  const reports: PlatformReport[] = [];
  const csv = csvTemplate(draft, reports);
  assert.doesNotMatch(csv, /HYPERLINK|private|https:|clip\.mp4/);
  const file = readReport(csv)!;
  assert.deepEqual(file.rows.map(row => row[0]), [...platforms]);
  assert.equal(previewBatch(file, draft, reports, now)?.accepted.length, 0);
  for (const [i, row] of file.rows.entries()) {
    row[file.headers.indexOf('asOf')] = day;
    row[file.headers.indexOf('views')] = String(i);
  }
  const batch = previewBatch(file, draft, reports, now)!;
  assert.equal(batch.accepted.length, 13);
  assert.equal(batch.accounts, 13);
  const next = applyBatch(batch, draft, reports, now)!;
  assert.equal(next.revision, 17); // The store increments this once on save.
  assert.equal(next.id, draft.id);
  assert.equal(next.source, draft.source);
  assert.deepEqual(next.targets.map(t => t.observations[0].values), platforms.map((_, views) => ({ views })));
  assert.equal(new Set(next.targets.map(t => t.observations[0].batch)).size, 1);
  assert.ok(next.targets.every(t => t.observations.length === 1 && t.observations[0].source === 'csv' && t.observations[0].batch));
  assert.ok(draft.targets.every(t => t.observations.length === 0));
  const again = previewBatch(file, next, reports, now)!;
  assert.ok(again.rows.every(row => row.status === 'duplicate'));
  assert.equal(applyBatch(again, next, reports, now), undefined);
  assert.equal(applyBatch(batch, next, reports, now), undefined);
  assert.equal(applyBatch(batch, draft, [...reports], now), undefined);
});

test('a shared report is visible but cannot be silently replaced or split by a CSV batch', () => {
  const draft = submitted('youtube', 'x');
  const [youtube, x] = draft.targets;
  youtube.link = postLink('youtube', video);
  const reports = replacePlatformReport([], youtube.account, video, [baseline]);
  assert.doesNotMatch(csvTemplate(draft, reports), /youtube/);
  const text = 'platform,date,views\nyoutube,2026-05-09,10\nX,2026-05-09,0';
  const batch = preview(text, draft, reports);
  assert.deepEqual(batch.rows.map(r => r.status), ['shared', 'ready']);
  const next = applyBatch(batch, draft, reports, now)!;
  assert.equal(next.targets[0], youtube);
  assert.deepEqual(next.targets[1].observations[0].values, { views: 0 });
  assert.deepEqual(reports[0].observations, [baseline]);
  assert.deepEqual(x.observations, []);
  assert.equal(preview(text, draft, [...reports, ...reports]).rows[0].status, 'shared');
  youtube.observations = [{ ...baseline, source: 'manual' }];
  assert.equal(comparisons(draft, reports)[0].shared, false);
  assert.equal(preview(text, draft, reports).rows[0].status, 'ready');
});

test('matching checks the version, platform and account, with no fallback to title or the first active account', () => {
  const draft = submitted('tiktok', 'tiktok', 'instagram', 'pinterest');
  const alias: Account = { platform: 'tiktok', label: 'Daily, HQ', id: 'account-2' };
  draft.targets[1].account = alias;
  draft.targets[3].status = 'draft';
  const batch = preview([
    '平台,账号,版本ID,日期,点赞',
    'TikTok,,' + draft.id + ',2026-05-01,1',
    'TikTok,"Daily, HQ",' + draft.id + ',2026-05-01,2',
    'TikTok,account-2,' + draft.id + ',2026-05-01,2',
    'TikTok,tiktok,' + draft.id + ',2026-05-01,3',
    'TikTok,account-2,different-id,2026-05-01,4',
    'instagram,account-2,' + draft.id + ',2026-05-01,5',
    'pinterest,pinterest,' + draft.id + ',2026-05-01,6',
    'unknown,,' + draft.id + ',2026-05-01,7',
  ].join('\n'), draft);
  assert.deepEqual(batch.rows.map(r => r.status), [
    'wrongAccount', 'ready', 'duplicate', 'ready', 'wrongVersion', 'wrongAccount', 'wrongAccount', 'wrongAccount',
  ]);
  assert.equal(batch.accepted[0].target.account, alias);
  assert.equal(batch.accepted[1].target, draft.targets[0]);
  assert.equal(batch.accounts, 2);
});

test('every supplied identity must match, including full links, post IDs and the platform-specific title', () => {
  const draft = submitted('youtube');
  draft.targets[0].link = postLink('youtube', video);
  draft.targets[0].overrides.title = 'Evening';
  const link = 'https://youtu.be/' + video + '?src=example';
  const batch = preview([
    'platform,date,url,postId,title,views',
    'youtube,2026-05-10,' + link + ',' + video + ',Evening,20',
    'youtube,2026-05-10,' + link + ',ABCdef4gh7Y,Evening,21',
    'youtube,2026-05-10,https://example.com/' + video + ',' + video + ',Evening,22',
    'youtube,2026-05-10,' + link + ',' + video + ',clip,23',
    'youtube,2026-05-10,,,Evening,24',
  ].join('\n'), draft);
  assert.deepEqual(batch.rows.map(r => r.status), ['ready', 'mismatch', 'mismatch', 'mismatch', 'mismatch']);
  assert.equal(batch.accepted[0].record.values.views, 20);
});

test('same-scope conflicts skip both claims, duplicates add nothing and supplements keep only new values', () => {
  const draft = submitted('weixin', 'bilibili');
  draft.targets[0].observations.push(baseline);
  const batch = preview([
    '平台,日期,统计范围,流量口径,播放量,收藏,投币',
    '微信视频号,2026-05-10,累计,未区分,9,,',
    '视频号,2026-05-10,累计,未区分,9,3,',
    'weixin,2026-05-10,lifetime,unknown,7,,',
    'weixin,2026-05-10,daily,unknown,7,,',
    'weixin,2026-05-10,lifetime,organic,8,,',
    'weixin,2026-05-10,lifetime,all,11,,1',
    'B站,2026-05-10,lifetime,unknown,14,,0',
    '哔哩哔哩,2026-05-10,lifetime,unknown,15,,0',
    'Bilibili,2026-05-10,lifetime,unknown,,,5',
  ].join('\n'), draft);
  assert.deepEqual(batch.rows.map(r => r.status), [
    'duplicate', 'ready', 'conflict', 'ready', 'ready', 'wrongMetric', 'conflict', 'conflict', 'conflict',
  ]);
  assert.deepEqual(batch.accepted.map(row => row.record.values), [{ saves: 3 }, { views: 7 }, { views: 8 }]);
  assert.equal(batch.accounts, 1);
});

test('invalid units, malformed headers, dates and missing figures cannot become numbers', () => {
  const draft = submitted('threads');
  for (const fields of ['platform,views,likes', 'date,views,likes', 'platform,date,account',
    'platform,date,views,播放', 'platform,date,views,impressions', 'platform,date,views(%)']) {
    const file = readReport(fields + '\n' + fields.split(',').map(() => '1').join(','))!;
    assert.equal(previewBatch(file, draft, [], now), null);
  }
  const batch = preview([
    'platform,asOf,period,traffic,completion(%),avgWatchSeconds',
    'threads,2026-05-10 10:00,lifetime,unknown,23.5%,9.2',
    'threads,2026-05-10 10:00,daily,unknown,1,0',
    'threads,2026-05-10,weekly,unknown,0,0',
    'threads,2026-05-10,daily,paid,2,3',
    'threads,2026-05-10,daily,unknown,—,',
    'threads,2026-05-10,daily,organic,101,10',
    'threads,2026-05-10,daily,all,0,-9',
    'threads,2027-05-10,lifetime,organic,0,10',
  ].join('\n'), draft);
  assert.deepEqual(batch.rows.map(row => row.status), [
    'ready', 'invalidDate', 'wrongScope', 'wrongScope', 'missingValues', 'invalidValue', 'invalidValue', 'invalidDate',
  ]);
  assert.deepEqual(batch.accepted[0].record.values, { completion: 23.5, watch: 9.2 });
});

test('the cross-platform experience has a complete translation for all five Studio languages', () => {
  assert.deepEqual(Object.keys(crossWords).sort(), ['en', 'es', 'ja', 'ko', 'zh-CN']);
  for (const dictionary of Object.values(crossWords)) {
    assert.deepEqual(Object.keys(dictionary).sort(), Object.keys(crossWords.en).sort());
    assert.ok(Object.values(dictionary).every(value => value.trim()));
  }
});
