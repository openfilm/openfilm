import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { profiles, postIdOf } from 'openfilm/kernel/social-profiles';
import { creatorLabels, socialWords } from '../i18n/social.ts';
import { prepareKit } from './library/social/kit.ts';
import {
  captionFor, createDraft, creatorPlatforms, creatorRoute, overseas, platforms, postLink, reportsUrl, sites,
  validLink, validPostId, withAccounts, withDefaultAccounts, type Account, type Platform,
} from './library/social/model.ts';
import {
  linkedPostId, listedPosts, matchingExports, replacePlatformReport, savedPostsFor, studioReading,
} from './library/social/metrics.ts';
import { previewReport } from './library/social/report.ts';

const source = { name: '雪.mp4', path: '/private/file.mp4', modified: 1234, duration: 8, bytes: 6000 };
const now = Date.parse('2026-04-10T04:03:10Z');
const examples: [keyof typeof profiles, string, string][] = [
  ['weixin', 'AB7x9cKmd', 'https://weixin.qq.com/sph/AB7x9cKmd'],
  ['kuaishou', '3xm5gjaabcd1234', 'https://www.kuaishou.com/short-video/3xm5gjaabcd1234'],
  ['youtube', 'A_12345-BcD', 'https://studio.youtube.com/video/A_12345-BcD/analytics/tab-overview/period-default'],
  ['tiktok', '7520000000000000011', 'https://www.tiktok.com/@studio.test/video/7520000000000000011'],
  ['instagram', 'Dtx1_cB2-89', 'https://www.instagram.com/reel/Dtx1_cB2-89/'],
  ['facebook', '123456789101112', 'https://www.facebook.com/watch/?v=123456789101112'],
  ['threads', 'Cx1C43-Y_q1', 'https://www.threads.net/@studio/post/Cx1C43-Y_q1'],
  ['x', '1800000000000000001', 'https://twitter.com/studio/status/1800000000000000001'],
  ['linkedin', '7361234567891234567', 'https://www.linkedin.com/posts/studio_hello-activity-7361234567891234567-abc/'],
  ['pinterest', '976312345678912345', 'https://www.pinterest.com/pin/976312345678912345/'],
];

test('creator catalog is complete and every localized action is defined', () => {
  assert.equal(new Set(platforms).size, 13);
  assert.equal(overseas.length, 8);
  assert.deepEqual(new Set(creatorPlatforms), new Set(platforms));
  assert.deepEqual(new Set(examples.map(([platform]) => platform)), new Set(Object.keys(profiles)));
  for (const language of ['en', 'zh-CN', 'ja', 'ko', 'es']) {
    const s = socialWords(language);
    for (const platform of platforms) {
      assert.ok(s(platform).trim());
      for (const key of Object.values(creatorLabels[platform])) assert.ok(s(key).trim());
    }
  }
});

test('old accounts and drafts gain each missing default once without changing aliases, edits or revisions', () => {
  const old = withDefaultAccounts([]).slice(0, 5);
  const alias: Account = { platform: 'douyin', id: 'travel', label: 'Travel' };
  const accounts = [...old, alias];
  const draft = createDraft(source, accounts);
  draft.revision = 37;
  draft.targets[1].overrides = { body: 'Keep this caption' };
  draft.targets[5].selected = true;
  draft.targets[5].status = 'submitted';
  draft.targets[5].link = 'https://www.douyin.com/video/7520000000000000001';
  const updated = withDefaultAccounts(accounts);
  assert.deepEqual(updated.slice(0, 6), accounts);
  assert.deepEqual(updated.slice(6).map(a => a.id), overseas);
  assert.deepEqual(withDefaultAccounts(updated), updated);
  const expanded = withAccounts(draft, updated);
  assert.equal(expanded.revision, 37);
  assert.equal(draft.targets.length, 6);
  assert.deepEqual(expanded.targets.slice(0, 6), draft.targets);
  assert.ok(expanded.targets.slice(6).every(t => !t.selected && t.status === 'draft' && !t.observations.length));
  assert.deepEqual(withAccounts(expanded, updated), expanded);
  assert.equal(withAccounts(expanded, withDefaultAccounts(old)).targets.find(t => t.account.id === alias.id)?.link, draft.targets[5].link);
});

for (const [platform, id, sample] of examples) {
  test(platform + ' links refer to the same ID during selection, native refresh, CSV import and export matching', () => {
    const profile = profiles[platform];
    assert.equal(profile.platform, platform);
    assert.equal(sites[platform][0], profile.homeUrl);
    assert.equal(sites[platform].join(''), profile.uploadUrl);
    assert.equal(reportsUrl(platform), profile.managementUrl);
    assert.deepEqual(creatorRoute(platform), { platform });
    const link = sample + (sample.includes('?') ? '&' : '?') + 'source=share#footer';
    assert.equal(profile.postIdOf(link), id);
    assert.ok(validPostId(platform, id));
    assert.ok(validLink(platform, link));
    assert.equal(linkedPostId(platform, link), id);
    const canonical = postLink(platform, ' ' + id + ' ');
    assert.equal(linkedPostId(platform, canonical), id);
    assert.equal(postLink(platform, link), canonical);
    assert.equal(canonical.includes('source=share'), false);
    for (const bad of [link.replace('https:', 'http:'), link.replace('https://', 'https://me@'),
      link.replace('https://', 'https://other.invalid/'), link.replace(new URL(link).host, new URL(link).host + '.invalid'),
      link.replace(new URL(link).host, new URL(link).host + ':8443'), profile.managementUrl, canonical + '/other']) {
      assert.equal(linkedPostId(platform, bad), undefined, bad);
    }
    for (const bad of [12345, null, {}, id + '?', id + '/extra', id + ' ', link]) assert.equal(validPostId(platform, bad), false);
    const post = { postId: id, title: 'Same title' };
    assert.deepEqual(listedPosts({ status: 'listed', posts: [post, post] }, platform), [post]);
    assert.deepEqual(listedPosts({ status: 'listed', posts: [post, { ...post, title: 'Other' }] }, platform), []);
    const reply = { status: 'read' as const, postId: id, observedAt: now - 1000, values: { views: 0, likes: 7, coins: 9, saves: -1 } };
    const reading = studioReading(link, reply, [], now, platform);
    assert.equal(reading.status, 'ready');
    assert.deepEqual(reading.record.values, { views: 0, likes: 7 });
    assert.equal(studioReading(link, reply, [reading.record], now, platform).status, 'duplicate');
    const account = { platform, id: platform, label: '' };
    const reports = replacePlatformReport([], account, id, [reading.record], post.title);
    assert.deepEqual(savedPostsFor(reports, account).map(item => item.id), [id]);
    assert.deepEqual(savedPostsFor(reports, { ...account, id: 'alias' }), []);
    const draft = createDraft(source, [account]);
    draft.targets[0] = { ...draft.targets[0], selected: true, status: 'submitted', link };
    assert.deepEqual(matchingExports([draft], platform, account.id, id), [draft]);
    const result = previewReport({ headers: ['date', 'link', 'postId', 'views'], rows: [
      ['2026-04-01', link, id, '10'], ['2026-04-02', link, 'other', '99'], ['2026-04-03', profile.managementUrl, id, '7'],
    ] }, ['asOf', 'link', 'postId', 'views'], { platform, link: canonical }, { period: 'daily', traffic: 'unknown' }, [], now);
    assert.deepEqual(result.rows.map(item => item.status), ['ready', 'mismatch', 'mismatch']);
  });
}

test('ID-bearing URLs reject duplicate parameters, redirects, malformed paths and unrelated works', () => {
  const examples: [Platform, string][] = [
    ['youtube', 'https://www.youtube.com/watch?v=A_12345-BcD&v=A_12345-BcD'],
    ['youtube', 'https://youtube.com/user/../watch?v=A_12345-BcD'],
    ['youtube', 'https://studio.youtube.com/video/A_12345-BcD/edit?test=1'],
    ['tiktok', 'https://www.tiktok.com/@test/photo/7520000000000000011'],
    ['facebook', 'https://www.facebook.com/watch/?v=1234567890&v=0987654321'],
    ['linkedin', 'https://www.linkedin.com/in/7361234567891234567'],
    ['x', 'https://x.com/intent/post?text=1800000000000000001'],
  ];
  for (const [platform, link] of examples) {
    if (link.includes('/edit?')) assert.equal(postIdOf(platform, link), 'A_12345-BcD');
    else assert.equal(postIdOf(platform, link), undefined);
  }
  assert.equal(postIdOf('youtube', 'https://youtu.be/A_12345-BcD'), 'A_12345-BcD');
  assert.equal(postIdOf('youtube', 'https://www.youtube.com/shorts/A_12345-BcD'), 'A_12345-BcD');
});

test('copy, native fields and the kit agree on long, multilingual captions with repeated topics', () => {
  const draft = createDraft(source, withDefaultAccounts([]));
  const title = '雪の日';
  const body = title + '\n\n' + '동영상'.repeat(450) + ' #Viaje';
  draft.common = { ...draft.common, title, body, tags: '＃viaje #夜景，夜景  #겨울 #Winter' };
  const expected = body + '\n\n#夜景 #겨울 #Winter';
  for (const target of draft.targets) {
    target.selected = true;
    assert.equal(captionFor(target.account.platform, draft.common), expected);
  }
  const files = unzipSync(prepareKit(draft, 'es'));
  for (const [index, platform] of platforms.entries()) {
    const root = (index + 1) + '-' + platform + '/';
    assert.equal(strFromU8(files[root + 'caption.txt']), expected);
    const links = strFromU8(files[root + 'links.txt']);
    assert.ok(links.includes(sites[platform].join('')));
    assert.ok(links.includes(reportsUrl(platform)));
    assert.ok(links.includes(socialWords('es')('siteReports')));
    assert.ok(!links.includes(source.path));
  }
  for (const profile of Object.values(profiles)) {
    const copy = profile.copyOf(draft.common);
    assert.equal([copy.title, copy.body].filter(Boolean).join('\n\n'), expected);
    assert.equal(copy.tags, '#viaje #夜景 #겨울 #Winter');
  }
});
