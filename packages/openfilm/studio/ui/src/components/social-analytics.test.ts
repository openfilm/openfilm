import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDraft, creatorRoute, postLink, supportsCreator, validPostId, type Account } from './library/social/model.ts';
import {
  biliPostId, cardReading, checkReadings, latestReadings, linkedPostId, linkedReport, listedCards, listedPosts, matchingExports, metricsFor, postIdFor,
  readMetrics, replacePlatformReport, reportTime, savedPostsFor, studioReading, type Observation, type Scope,
} from './library/social/metrics.ts';
import { guessColumn, previewReport, readReport } from './library/social/report.ts';

const now = Date.parse('2026-04-10T16:03:10Z');
const scope: Scope = { period: 'lifetime', traffic: 'unknown' };
const target = { platform: 'bilibili' as const, link: 'https://www.bilibili.com/video/BV1xyz/?share_source=copy' };
const keys = metricsFor(target.platform);
const saved: Observation = { ...scope, asOf: '2026-04-08', source: 'manual', values: { views: 0 }, recordedAt: now };
const studioLink = 'https://www.bilibili.com/video/BV1ab411c7XY/?p=2';
const reading = { status: 'read' as const, observedAt: now - 60_000, bvid: 'BV1ab411c7XY', values: { likes: 15, comments: 0 } };

const dyPost = { postId: '7420000000000000001', title: 'Ride' };
const dyOther = { ...dyPost, postId: '7420000000000000002' };
const dyLink = 'https://www.douyin.com/video/' + dyPost.postId;

test('creator browser keeps legacy Bilibili requests and routes all other platforms explicitly', () => {
  assert.equal(supportsCreator('douyin'), true);
  assert.equal(supportsCreator('bilibili'), true);
  assert.equal(supportsCreator('xiaohongshu'), true);
  assert.equal(supportsCreator('weixin'), true);
  assert.deepEqual(creatorRoute('xiaohongshu'), { platform: 'xiaohongshu' });
  assert.deepEqual(creatorRoute('douyin'), { platform: 'douyin' });
  assert.deepEqual(creatorRoute('bilibili'), {});
});

const red = 'xiaohongshu';
const note = { postId: '66abcdef000000000000001a', title: 'Ride' };
const anotherNote = { ...note, postId: '66abcdef000000000000001b' };
const noteLink = 'https://www.xiaohongshu.com/explore/' + note.postId;
const noteAccount: Account = { id: 'one', platform: red, label: 'Rides' };

test('RedNote recognizes full note links and stores the ID without transient query or fragment data', () => {
  const { postId } = note;
  const shared = 'https://www.xiaohongshu.com/discovery/item/' + postId + '/?from=share#section';
  for (const value of [postId, noteLink, shared]) assert.equal(postLink(red, '  ' + value + '  '), noteLink);
  assert.equal(linkedPostId(red, shared), postId);
  assert.equal(linkedPostId('douyin', noteLink), undefined);
  assert.equal(validPostId(red, Number(postId)), false);
  for (const input of [postId.slice(1), postId + '0', postId.toUpperCase(), postId.slice(0, -1) + 'g', dyPost.postId,
    'https://xhslink.com/' + postId, 'https://www.xiaohongshu.com/user/profile/' + postId, noteLink + '/more',
    'https://www.xiaohongshu.com.evil.test/explore/' + postId, 'http://www.xiaohongshu.com/explore/' + postId,
    'https://user@www.xiaohongshu.com/explore/' + postId, reading.bvid, dyLink]) {
    assert.equal(linkedPostId(red, postLink(red, input)), undefined);
  }
});

test('RedNote titles are transient, duplicate names keep separate IDs and only the selected note supplies counts', () => {
  const page = { status: 'listed' as const, posts: [dyPost, { ...note, values: { likes: 42 } }, anotherNote] };
  assert.deepEqual(listedPosts(page, red), [note, anotherNote]);
  assert.deepEqual(listedPosts(page, 'douyin'), [dyPost]);
  assert.deepEqual(listedPosts({ ...page, posts: [...page.posts, { ...note, title: 'Other' }] }, red), [anotherNote]);
  const values = { views: 0, likes: 8, comments: 3, shares: 1, saves: 4 };
  const reply = { status: 'read' as const, postId: note.postId, observedAt: now, values: { ...values, coins: 9, watch: 7, danmaku: 0 } };
  const checked = studioReading(noteLink, reply, [], now, red);
  assert.equal(checked.status, 'ready');
  assert.deepEqual(checked.record.values, values);
  assert.equal(studioReading(noteLink, reply, [checked.record], now, red).status, 'duplicate');
  for (const postId of [anotherNote.postId, dyPost.postId, reading.bvid]) {
    assert.equal(studioReading(noteLink, { ...reply, postId }, [], now, red).status, 'unverified');
  }
  assert.equal(studioReading(noteLink, { ...reply, values: { views: -1, likes: 1.5, coins: 1 } }, [], now, red).status, 'unverified');
});

test('only unambiguous saved works from the selected account can be offered to link an export', () => {
  const first = replacePlatformReport([], noteAccount, note.postId, [saved], note.title);
  const other = replacePlatformReport(first, { ...noteAccount, id: 'two' }, note.postId, [saved], note.title);
  const mixed = replacePlatformReport(other, { ...noteAccount, platform: 'douyin' }, dyPost.postId, [saved], dyPost.title);
  const loaded = JSON.parse(JSON.stringify(mixed));
  assert.deepEqual(savedPostsFor(loaded, noteAccount), [{ id: note.postId, report: first[0] }]);
  assert.deepEqual(savedPostsFor([...loaded, ...first], noteAccount), []);
  const draft = createDraft({ path: '/movies/ride.mp4', name: 'Ride', bytes: 2000, duration: 2, modified: 1 }, [noteAccount]);
  const target = { ...draft.targets[0], selected: true, status: 'submitted' as const, link: noteLink };
  const submitted = { ...draft, targets: [target] };
  assert.deepEqual(linkedReport(loaded, target), first[0]);
  assert.deepEqual(matchingExports([draft, submitted], red, noteAccount.id, note.postId), [submitted]);
  assert.deepEqual(matchingExports([submitted], red, noteAccount.id, anotherNote.postId), []);
  assert.equal(linkedReport(loaded, { ...target, observations: [saved] }), undefined);
  assert.equal(linkedReport(loaded, { ...target, status: 'checking' }), undefined);
  assert.deepEqual(target.observations, []);
});

test('refreshing a linked RedNote post compares successive readings and preserves missing counts', () => {
  const first = studioReading(noteLink, {
    status: 'read', postId: note.postId, observedAt: now - 60_000, values: { views: 0, saves: 2 },
  }, [], now, red);
  assert.equal(first.status, 'ready');
  const reports = replacePlatformReport([], noteAccount, note.postId, [first.record], note.title);
  const original = createDraft({ path: '/movies/ride.mp4', name: 'Ride', bytes: 2000, duration: 2, modified: 1 }, [noteAccount]);
  const target = { ...original.targets[0], selected: true, status: 'submitted' as const, link: noteLink };
  const history = linkedReport(reports, target)!.observations;
  const next = studioReading(noteLink, {
    status: 'read', postId: note.postId, observedAt: now, values: { views: 12, likes: 0 },
  }, history, now, red);
  assert.equal(next.status, 'ready');
  const updated = replacePlatformReport(reports, noteAccount, note.postId, [...history, next.record]);
  const reloaded = linkedReport(JSON.parse(JSON.stringify(updated)), target)!;
  assert.equal(reloaded.title, note.title);
  assert.equal(reloaded.observations.length, 2);
  const point = latestReadings(reloaded.observations)!;
  assert.deepEqual(point.before, { views: 0, saves: 2 });
  assert.deepEqual(point.values, { views: 12, likes: 0 });
  assert.deepEqual(target.observations, []);
});

test('RedNote CSV column matching binds note IDs and full links even when the titles are identical', () => {
  assert.equal(guessColumn('观看量', red), 'views');
  assert.equal(guessColumn('曝光量', red), '');
  const file = readReport(['日期,笔记标题,笔记ID,笔记链接,点赞,收藏',
    ['2026-04-01', note.title, note.postId, noteLink + '?from=share', '0', '1'],
    ['2026-04-02', note.title, anotherNote.postId, noteLink, '2', '3'],
    ['2026-04-03', note.title, note.postId, postLink(red, anotherNote.postId), '3', '1'],
  ].map(line => typeof line === 'string' ? line : line.join(',')).join('\n'))!;
  const columns = file.headers.map(key => guessColumn(key, red));
  assert.deepEqual(columns, ['asOf', 'title', 'postId', 'link', 'likes', 'saves']);
  const { rows } = previewReport(file, columns, { platform: red, link: noteLink }, scope, [], now);
  assert.deepEqual(rows, [
    { status: 'ready', record: { asOf: '2026-04-01', values: { likes: 0, saves: 1 } } },
    { status: 'mismatch' }, { status: 'mismatch' },
  ]);
});

test('a Douyin lookup requires an exact string ID or full video permalink', () => {
  const { postId } = dyPost;
  assert.equal(postLink('douyin', '  ' + postId + '  '), dyLink);
  assert.equal(linkedPostId('douyin', dyLink + '/?from=share'), postId);
  assert.equal(linkedPostId('bilibili', dyLink), undefined);
  assert.equal(validPostId('douyin', Number(postId)), false);
  assert.equal(validPostId('douyin', '1'.repeat(15)), true);
  assert.equal(validPostId('douyin', '1'.repeat(20)), true);
  for (const input of ['1'.repeat(14), '1'.repeat(21), postId + 'x', '1e19', 'https://v.douyin.com/' + postId,
    'https://www.douyin.com.evil.test/video/' + postId, 'http://www.douyin.com/video/' + postId,
    'https://www.douyin.com/note/' + postId, dyLink + '/other', studioLink, reading.bvid]) {
    assert.equal(linkedPostId('douyin', postLink('douyin', input)), undefined);
  }
});

test('Douyin keeps exact IDs despite duplicate titles, rejects mixed identities and reads only the five exact counts', () => {
  const { postId } = dyPost;
  const bili = { bvid: reading.bvid, title: dyPost.title };
  const page = { status: 'listed' as const, posts: [bili, dyPost, dyOther, { ...dyPost, values: { views: 1 } }] };
  assert.deepEqual(listedPosts(page, 'douyin'), [dyPost, dyOther]);
  assert.deepEqual(listedPosts(page, 'bilibili'), [bili]);
  assert.deepEqual(listedPosts({ ...page, posts: [...page.posts, { ...dyOther, title: 'Other' }] }, 'douyin'), [dyPost]);
  assert.equal(postIdFor('douyin', JSON.parse(JSON.stringify({ ...bili, postId }))), undefined);
  const values = { views: 0, likes: 3, shares: 1, saves: 2, comments: 0 };
  const reply = { status: 'read' as const, postId, observedAt: now, values: { ...values, danmaku: 1, coins: 2, watch: 3 } };
  const checked = studioReading(dyLink, reply, [], now, 'douyin');
  assert.equal(checked.status, 'ready');
  assert.deepEqual(checked.record.values, values);
  assert.equal(studioReading(dyLink, reply, [checked.record], now, 'douyin').status, 'duplicate');
  assert.equal(studioReading(dyLink, { ...reply, postId: dyOther.postId }, [], now, 'douyin').status, 'unverified');
  assert.equal(studioReading(dyLink, { ...reply, values: { coins: 1, views: -1 } }, [], now, 'douyin').status, 'unverified');
  assert.equal(studioReading(dyLink, reading, [], now, 'douyin').status, 'unverified');
  assert.equal(studioReading(studioLink, reply, [], now, 'bilibili').status, 'unverified');
});

const dyCard = { key: crypto.randomUUID(), title: 'Ride', publishedAt: '2026-04-11 00:01', pending: false };
const cardReply = { status: 'read' as const, postId: dyPost.postId, cardKey: dyCard.key, values: { views: 36, likes: 0 }, observedAt: now };

test('a temporary RedNote card key never substitutes for a note ID or resolves to a Douyin video', () => {
  const card = { ...dyCard, key: crypto.randomUUID() };
  const reply = { ...cardReply, cardKey: card.key, postId: note.postId };
  assert.deepEqual(listedCards({ status: 'listed', posts: [], cards: [card] }, red), [card]);
  assert.equal(cardReading(card, noteAccount, [], cardReply, now), undefined);
  assert.equal(cardReading(card, noteAccount, [], { ...reply, postId: dyPost.postId }, now), undefined);
  assert.equal(cardReading({ ...card, pending: true }, noteAccount, [], reply, now), undefined);
  const result = cardReading(card, noteAccount, [], reply, now);
  assert.equal(result?.id, note.postId);
  assert.equal(result?.checked.status, 'ready');
  const reports = replacePlatformReport([], noteAccount, result.id, [result.checked.record], card.title);
  assert.ok(!JSON.stringify(reports).includes(card.key));
  assert.equal(cardReading(card, noteAccount, reports, reply, now)?.checked.status, 'duplicate');
});

test('Douyin cards retain title, time and pending status without borrowing IDs or counts from the list', () => {
  const pending = { ...dyCard, key: crypto.randomUUID(), pending: true };
  const page = { status: 'listed' as const, posts: [dyPost], cards: [
    { ...dyCard, postId: dyOther.postId, values: { likes: 7 } }, pending,
    { ...dyCard, key: dyPost.postId }, { ...dyCard, key: crypto.randomUUID(), publishedAt: '' },
  ] };
  assert.deepEqual(listedCards(page, 'bilibili'), []);
  assert.deepEqual(listedCards(page, 'douyin'), [dyCard, pending]);
  assert.deepEqual(listedPosts(page, 'douyin'), [dyPost]);
  assert.deepEqual(listedCards({ ...page, cards: [...page.cards, dyCard] }, 'douyin'), [pending]);
  assert.deepEqual(listedCards({ status: 'listed', posts: [dyPost] }, 'douyin'), []);
  assert.deepEqual(listedCards(undefined, 'douyin'), []);
});

test('a card reading requires an available card, its exact key and a real Douyin video ID', () => {
  const account: Account = { id: 'first', platform: 'douyin', label: 'Ride' };
  assert.equal(cardReading({ ...dyCard, pending: true }, account, [], cardReply, now), undefined);
  assert.equal(cardReading(dyCard, { ...account, platform: 'bilibili' }, [], cardReply, now), undefined);
  for (const bad of [{ cardKey: crypto.randomUUID() }, { cardKey: undefined }, { postId: dyCard.key },
    { postId: Number(dyPost.postId) }, { postId: '12' }, { bvid: reading.bvid }]) {
    assert.equal(cardReading(dyCard, account, [], JSON.parse(JSON.stringify({ ...cardReply, ...bad })), now), undefined);
  }
  assert.equal(studioReading(dyLink, cardReply, [], now, 'douyin').status, 'unverified');
});

test('only the resolved ID and selected account identify card history, and no temporary key is persisted', () => {
  const account: Account = { id: 'first', platform: 'douyin', label: 'Main' };
  const other = { ...account, id: 'second' };
  const first = cardReading(dyCard, account, [], cardReply, now);
  assert.ok(first);
  assert.equal(first.id, dyPost.postId);
  assert.equal(first.checked.status, 'ready');
  assert.deepEqual(first.checked.record.values, { views: 36, likes: 0 });
  const stored = replacePlatformReport([], account, first.id, [...first.history, first.checked.record], dyCard.title);
  assert.equal(stored[0].title, dyCard.title);
  assert.equal(stored[0].postId, dyPost.postId);
  assert.ok(!JSON.stringify(stored).includes(dyCard.key));
  const fresh = { ...dyCard, key: crypto.randomUUID() };
  const same = { ...cardReply, cardKey: fresh.key };
  assert.equal(cardReading(fresh, account, stored, same, now)?.checked.status, 'duplicate');
  const different = { ...same, values: { views: 37 } };
  assert.equal(cardReading(fresh, account, stored, different, now)?.checked.status, 'conflict');
  assert.equal(cardReading(fresh, other, stored, different, now)?.checked.status, 'ready');
  assert.equal(cardReading(fresh, account, stored, { ...different, postId: dyOther.postId }, now)?.checked.status, 'ready');
});

test('Douyin reports keep the selected title and link only the correct account, platform and published export', () => {
  const account: Account = { id: 'one', platform: 'douyin', label: 'Travel' };
  const alias = { ...account, id: 'two' };
  const legacy = replacePlatformReport([], { ...account, platform: 'bilibili' }, reading.bvid, [saved]);
  const first = replacePlatformReport(legacy, account, dyPost.postId, [saved], dyPost.title);
  const second = replacePlatformReport(first, alias, dyPost.postId, [saved]);
  const edited = replacePlatformReport(second, account, dyPost.postId, [saved]);
  assert.deepEqual(edited, [{ account, postId: dyPost.postId, observations: [saved], title: dyPost.title },
    { account: alias, postId: dyPost.postId, observations: [saved] }, ...legacy]);
  assert.deepEqual(replacePlatformReport(edited, account, dyPost.postId, []), [edited[1], ...legacy]);
  assert.equal(replacePlatformReport(edited, account, reading.bvid, [saved]), edited);
  const draft = createDraft({ path: '/movies/Ride.mp4', name: 'Ride', bytes: 2000, duration: 2, modified: 1234 }, [account]);
  const completed = { ...draft, targets: [{ ...draft.targets[0], selected: true, link: dyLink, status: 'submitted' as const }] };
  const rows = [draft, completed];
  assert.deepEqual(matchingExports(rows, 'douyin', account.id, dyPost.postId), [completed]);
  assert.deepEqual(matchingExports(rows, 'douyin', alias.id, dyPost.postId), []);
  assert.deepEqual(matchingExports(rows, 'douyin', account.id, dyOther.postId), []);
  assert.deepEqual(matchingExports(rows, 'bilibili', account.id, dyPost.postId), []);
});

test('lookup accepts only a full post ID or permalink and isolates saved reports by account and post', () => {
  const account: Account = { id: 'bilibili', platform: 'bilibili', label: '' };
  const other: Account = { ...account, id: 'b', label: 'Travel' };
  const id = biliPostId(postLink('bilibili', '  BV1ab411c7XY  '));
  assert.equal(id, reading.bvid);
  assert.equal(id, biliPostId(studioLink));
  for (const bad of ['BV1', 'https://b23.tv/' + id, 'https://www.bilibili.com.evil.test/video/' + id, 'BV1ab411c7XY/../']) {
    assert.equal(biliPostId(postLink('bilibili', bad)), undefined);
  }
  const preview = studioReading(studioLink, reading, [], now);
  assert.equal(preview.status, 'ready');
  const first = replacePlatformReport([], account, id, [preview.record]);
  const second = replacePlatformReport(first, other, id, [preview.record]);
  const third = replacePlatformReport(second, account, 'BV1ab411c7XZ', [preview.record]);
  assert.equal(first.length, 1);
  assert.equal(second.length, 2);
  assert.equal(third.length, 3);
  assert.equal(replacePlatformReport(third, account, '../', [preview.record]), third);
  assert.equal(replacePlatformReport(third, { ...account, platform: 'weixin' }, id, [preview.record]), third);
  assert.deepEqual(replacePlatformReport(third, account, id, []).map(r => [r.account.id, r.bvid]),
    [['bilibili', 'BV1ab411c7XZ'], ['b', id]]);
  const later = { ...preview.record, asOf: reportTime(now), observedAt: now };
  assert.deepEqual(replacePlatformReport(third, other, id, [preview.record, later]).map(r => r.observations.length),
    [2, 1, 1]);
  assert.equal(studioReading(studioLink, reading, first[0].observations, now).status, 'duplicate');
});

test('only a saved selection gets its title, keyed by account and BV even when later readings omit the title', () => {
  const account: Account = { id: 'bilibili', platform: 'bilibili', label: '' };
  const other = { ...account, id: 'another' };
  const first = replacePlatformReport([], account, reading.bvid, [saved], ' Selected work ');
  assert.equal(first[0].title, 'Selected work');
  const next = replacePlatformReport(first, other, reading.bvid, [saved]);
  assert.equal(next[0].title, undefined);
  const edited = replacePlatformReport(next, account, reading.bvid, [saved]);
  assert.equal(edited[0].title, 'Selected work');
  const renamed = replacePlatformReport(edited, account, reading.bvid, [saved], 'New title');
  assert.equal(renamed.length, 2);
  assert.equal(renamed[0].title, 'New title');
  assert.deepEqual(replacePlatformReport(renamed, account, reading.bvid, []), [next[0]]);
});

test('a picker page identifies posts by BV, keeps unselected titles ephemeral and never supplies counts', () => {
  const a = { title: 'My post', bvid: 'BV1ab411c7XY' };
  const b = { ...a, bvid: 'BV1ab411c7XZ' };
  const withCounts = { ...a, values: { views: 42 } };
  assert.deepEqual(listedPosts(undefined), []);
  assert.deepEqual(listedPosts(reading), []);
  assert.deepEqual(listedPosts({ status: 'listed', posts: [
    withCounts, a, b, { ...a, bvid: studioLink }, { ...a, bvid: 'BVabc' }, { ...a, title: '  ' },
  ] }), [a, b]);
  assert.deepEqual(listedPosts({ status: 'listed', posts: [a, { ...a, title: 'Different' }, a, b] }), [b]);
  assert.equal(studioReading(postLink('bilibili', b.bvid), reading, [], now).status, 'unverified');
});

test('lookup offers links to matching submitted exports only and leaves local tasks unchanged', () => {
  const account: Account = { id: 'bilibili', platform: 'bilibili', label: '' };
  const source = { path: '/movies/Ride.mp4', name: 'Ride', bytes: 2000, duration: 2, modified: 1234 };
  const draft = createDraft(source, [account]);
  const target = { ...draft.targets[0], selected: true, link: studioLink, status: 'submitted' as const };
  const submitted = { ...draft, targets: [target] };
  const rows = [
    draft,
    { ...submitted, targets: [{ ...target, account: { ...account, id: 'different' } }] },
    { ...submitted, targets: [{ ...target, link: postLink('bilibili', 'BV1ab411c7XZ') }] },
    { ...submitted, targets: [{ ...target, status: 'checking' as const }] },
    { ...submitted, targets: [{ ...target, selected: false }] },
    submitted,
  ];
  const before = structuredClone(rows);
  assert.deepEqual(matchingExports(rows, 'bilibili', account.id, reading.bvid), [submitted]);
  assert.deepEqual(matchingExports(rows, 'bilibili', account.id, 'BV1ab411c7XX'), []);
  assert.deepEqual(rows, before);
});

test('a linked work reuses its exact account history until the export has separate readings', () => {
  const account: Account = { id: 'douyin', platform: 'douyin', label: '' };
  const draft = createDraft({ path: '/movies/film.mp4', name: 'Film', bytes: 2000, duration: 2, modified: 1 }, [account]);
  const target = { ...draft.targets[0], selected: true, link: dyLink, status: 'submitted' as const };
  const report = { ...dyPost, account, observations: [saved] };
  assert.equal(linkedReport([report], target), report);
  assert.equal(linkedReport([report], { ...target, account: { ...account, id: 'other' } }), undefined);
  assert.equal(linkedReport([report], { ...target, link: postLink('douyin', dyOther.postId) }), undefined);
  assert.equal(linkedReport([report], { ...target, observations: [saved] }), undefined);
  assert.equal(linkedReport([report], { ...target, status: 'checking' }), undefined);
  assert.equal(linkedReport([report, report], target), undefined);
  assert.deepEqual(target.observations, []);
});

test('studio readings require the selected post and retain only exact platform counts', () => {
  assert.equal(biliPostId(studioLink), reading.bvid);
  assert.equal(biliPostId('https://b23.tv/' + reading.bvid), undefined);
  for (const bad of [{ bvid: 'BV1ab411c7XX' }, { observedAt: now + 5000 }, { values: { views: 1.2, shares: -1 } }]) {
    assert.equal(studioReading(studioLink, { ...reading, ...bad }, [], now).status, 'unverified');
  }
  const reply = { ...reading, values: { ...reading.values, shares: NaN, reach: 200, watch: 5 } };
  assert.deepEqual(studioReading(studioLink, reply, [], now), {
    status: 'ready', record: { ...scope, asOf: '2026-04-11T00:02', source: 'studio', values: reading.values,
      recordedAt: now, observedAt: reading.observedAt },
  });
});

test('studio, manual and imported values use the same duplicate and conflict checks', () => {
  const previous = { ...saved, asOf: reportTime(reading.observedAt), values: reading.values };
  assert.equal(studioReading(studioLink, reading, [previous], now).status, 'duplicate');
  assert.equal(studioReading(studioLink, reading, [{ ...previous, source: 'csv', values: { likes: 0 } }], now).status, 'conflict');
  const supplement = studioReading(studioLink, reading, [{ ...previous, values: { likes: 15 } }], now);
  assert.equal(supplement.status, 'ready');
  assert.deepEqual(supplement.record.values, { comments: 0 });
});
const preview = (text: string, readings: Observation[] = []) => {
  const file = readReport(text)!;
  return previewReport(file, file.headers.map(key => guessColumn(key, target.platform)), target, scope, readings, now);
};

test('a real zero survives and a missing or unsupported metric stays absent', () => {
  assert.deepEqual(readMetrics({ asOf: '2026/4/1', likes: '0', comments: '', shares: '—', completion: '48.6%', watch: '12.2', coins: '3' },
    metricsFor('weixin'), scope.period, now), {
    status: 'ready', record: { asOf: '2026-04-01', values: { likes: 0, completion: 48.6, watch: 12.2 } },
  });
  assert.equal(readMetrics({ asOf: '2026-04-01', coins: '0' }, metricsFor('xiaohongshu'), scope.period, now).status, 'missingValues');
  for (const views of ['1.5', '-1', '=1+2', '1,02', '0xA', '1e3', '9007199254740992']) {
    assert.equal(readMetrics({ asOf: '2026-04-01', views }, keys, scope.period, now).status, 'invalidValue');
  }
  assert.equal(readMetrics({ asOf: '2026-04-01', completion: '101%' }, keys, scope.period, now).status, 'invalidValue');
});

test('China report days survive a machine in another timezone, invalid or future dates do not', () => {
  assert.equal(reportTime(now), '2026-04-11T00:03');
  for (const asOf of ['2026-04-11T00:04', '2026/2/29', '2026-04-02T24:00', '10/04/2026', '']) {
    assert.equal(readMetrics({ asOf, views: '1' }, keys, 'lifetime', now).status, 'invalidDate');
  }
  assert.equal(readMetrics({ asOf: '2026-04-11', views: '1' }, keys, 'daily', now).status, 'ready');
  assert.equal(readMetrics({ asOf: '2026-04-11 00:01', views: '1' }, keys, 'daily', now).status, 'invalidDate');
});

test('only compare adjacent actual points of the same scope, independent of import order', () => {
  const history: Observation[] = [
    { ...saved, asOf: '2026-04-10T11:30', values: { views: 12 } },
    { ...saved, asOf: '2026-04-10T11:30', values: { comments: 0 } },
    { ...saved, asOf: '2026-04-10', values: { views: 9 } },
    { ...saved, asOf: '2026-04-09', traffic: 'all', values: { views: 8 } },
    { ...saved, asOf: '2026-04-09', period: 'daily', values: { views: 4 } },
    saved,
  ];
  assert.deepEqual(latestReadings(history)?.values, { views: 12, comments: 0 });
  assert.deepEqual(latestReadings(history)?.before, { views: 0 });
  assert.equal(latestReadings(history)?.previous, saved.asOf);
  assert.equal(latestReadings([]), undefined);
});

test('read a spreadsheet with BOM, escaped quotes, line breaks and quoted thousands without shifting columns', () => {
  const file = readReport('\ufeff日期,标题,播放量\r\n2026-04-03,"This, ""works""\r\nhere","1,002"\r\n');
  assert.deepEqual(file?.rows, [['2026-04-03', 'This, "works"\r\nhere', '1,002']]);
  assert.equal(preview('统计日期;播放量;完播率（%）\n2026-04-03;400;22,3%').rows[0].status, 'ready');
  assert.equal(preview('统计日期\t播放量\n2026-04-03\t"1,002"').rows[0].status, 'ready');
  for (const text of ['date,views', 'date,views\n2026-04-03,"1', 'date,views\n2026-04-03,1,2', 'date,views\n2026-04-03,"1"2',
    'date,views\n' + '2026-04-01,1\n'.repeat(1001)]) assert.equal(readReport(text), null);
});

test('manually mapped columns require a date and unique metrics', () => {
  const report = readReport('a,b,c\n2026-04-01,3,4')!;
  assert.equal(previewReport(report, ['asOf', 'likes', 'likes'], target, scope, [], now).error, 'invalidMapping');
  assert.equal(previewReport(report, ['asOf', '', ''], target, scope, [], now).error, 'invalidMapping');
  assert.deepEqual(previewReport(report, ['asOf', 'comments', 'likes'], target, scope, [], now).rows, [
    { status: 'ready', record: { asOf: '2026-04-01', values: { comments: 3, likes: 4 } } },
  ]);
});

test('protect post identity and never join on a shared title or a local alias', () => {
  const csv = '日期,视频链接,播放量\n2026-04-01,https://m.bilibili.com/video/BV1xyz,12\n2026-04-02,https://www.bilibili.com/video/BV2other,34';
  assert.deepEqual(preview(csv).rows.map(row => row.status), ['ready', 'mismatch']);
  assert.equal(previewReport(readReport(csv)!, ['asOf', '', 'views'], target, scope, [], now).error, 'invalidMapping');
  assert.equal(preview('日期,标题,作品ID,播放量\n2026-04-01,Same,BV2other,2').rows[0].status, 'mismatch');
  assert.equal(preview('日期,账号,播放量\n2026-04-01,A,2\n2026-04-02,B,3').error, 'mixedReport');
});

test('a batch can fill missing cells once without adding up repeats or overwriting conflicting values', () => {
  const csv = '日期,播放量,评论数\n2026-04-08,0,5\n2026-04-08,0,5\n2026-04-08,9,\n2026-04-09,2,\n2026-04-09,3,';
  const { rows } = preview(csv, [saved]);
  assert.deepEqual(rows.map(row => row.status), ['ready', 'duplicate', 'conflict', 'conflict', 'conflict']);
  assert.deepEqual(rows[0], { status: 'ready', record: { asOf: saved.asOf, values: { comments: 5 } } });
  const next: Observation = { ...saved, source: 'csv', values: { comments: 5 } };
  assert.equal(preview(csv, [saved, next]).rows[0].status, 'duplicate');
  assert.deepEqual(saved.values, { views: 0 });
  const anotherScope = checkReadings(rows.slice(0, 1), [saved, next], { ...scope, traffic: 'organic' });
  assert.equal(anotherScope[0].status, 'ready');
});

const youtube = {
  platform: 'youtube' as const,
  account: { platform: 'youtube' as const, label: 'Documentary', id: 'travel-42' },
  link: 'https://www.youtube.com/shorts/A_12345-BcD',
};
const singleDay = { ...scope, period: 'daily' as const };
function studioCSV(text: string, target = youtube, period = singleDay, at = now) {
  const file = readReport(text)!;
  return previewReport(file, file.headers.map(key => guessColumn(key, target.platform)), target, period, [], at);
}

test('YouTube Studio retains row numbers and real zeroes, skips totals and never treats a duration or percentage as a count', () => {
  const header = 'Date,Content,Video title,Video publish time,Channel,Views,Likes,Comments added,Shares,Average view duration,Watch time (hours),Average percentage viewed (%),Impressions';
  const csv = [header,
    'Total,,,,,2500,100,20,3,0:02:00,10,50,20000',
    '2026-04-01,A_12345-BcD,"Dawn, at sea","Dec 23, 2025",Documentary,"1,210",0,7,2,0:01:03,21.2,42,9000',
    '2026-04-02,A_12345-BcD,"Dawn, at sea","Dec 23, 2025",Documentary,9,1,0,,00:47,1,72,50',
    '2026-04-02,A_12345-BcD,"Dawn, at sea","Dec 23, 2025",Documentary,9,1,0,,00:47,1,72,50',
  ].join('\r\n');
  assert.deepEqual(studioCSV(csv).rows, [
    { status: 'ignored' },
    { status: 'ready', record: { asOf: '2026-04-01', values: { views: 1210, likes: 0, comments: 7, shares: 2, watch: 63 } } },
    { status: 'ready', record: { asOf: '2026-04-02', values: { views: 9, likes: 1, comments: 0, watch: 47 } } },
    { status: 'duplicate' },
  ]);
  for (const name of ['Video publish time', 'Video publish date', 'Watch time (hours)', 'Duration', 'Views (%)',
    'Average percentage viewed (%)', 'Likes (vs. dislikes) (%)', 'Impressions', 'Subscribers', '视频发布时间']) {
    assert.equal(guessColumn(name, 'youtube'), '');
  }
  assert.equal(guessColumn('Content', 'douyin'), '');
  assert.equal(guessColumn('内容', 'bilibili'), '');
});

test('YouTube Studio recognizes Chinese headers and filters other IDs without using the title as identity', () => {
  const csv = ['日期,内容,视频标题,视频发布日期,观看次数,点赞次数,平均观看时长,分享次数',
    ',总计,,,1200,10,0:01:45,5',
    '2026年4月3日,A_12345-BcD,足迹,2026年3月20日,15,0,0:01:45,1',
    '2026年4月4日,A_12345-BcE,足迹,2026年3月20日,8,1,0:01:45,2',
    '2026-04-05,,足迹,2026年3月20日,18,0,0:01:45,0',
    '2026-04-06,A_12345-BcD,足迹,2026年3月20日,19,2,0:60:45,0'].join('\n');
  assert.deepEqual(studioCSV(csv).rows, [
    { status: 'ignored' },
    { status: 'ready', record: { asOf: '2026-04-03', values: { views: 15, likes: 0, watch: 105, shares: 1 } } },
    { status: 'mismatch' }, { status: 'mismatch' }, { status: 'invalidValue' },
  ]);
});

test('YouTube Studio requires a statistic date, checks explicit account metadata, and keeps the report day in Pacific time', () => {
  const noDate = readReport('Content,Video publish time,Views\nA_12345-BcD,2026-04-01,19')!;
  assert.equal(previewReport(noDate, ['postId', 'asOf', 'views'], youtube, singleDay, [], now).error, 'invalidMapping');
  const wrongUnits = readReport('Date,Watch time (hours)\n2026-04-01,14')!;
  assert.equal(previewReport(wrongUnits, ['asOf', 'watch'], youtube, singleDay, [], now).error, 'invalidMapping');
  const channel = 'Date,Channel ID,Content,Views\n2026-04-01,travel-42,A_12345-BcD,17';
  assert.equal(studioCSV(channel).rows[0].status, 'ready');
  assert.equal(studioCSV(channel.replace('travel-42', 'travel-99')).error, 'youtubeAccount');
  assert.equal(studioCSV(channel + '\n2026-04-02,travel-99,A_12345-BcD,4').error, 'mixedReport');
  assert.equal(studioCSV(channel, { ...youtube, link: '' }).rows[0].status, 'mismatch');
  assert.equal(studioCSV(channel, youtube, scope).error, 'youtubeDaily');
  const current = 'Date,Views\n2026-04-01,1\n2026-04-02,2';
  assert.deepEqual(studioCSV(current, youtube, singleDay, Date.parse('2026-04-02T06:59Z')).rows.map(row => row.status),
    ['ready', 'invalidDate']);
  assert.deepEqual(studioCSV(current, youtube, singleDay, Date.parse('2026-04-02T07:00Z')).rows.map(row => row.status),
    ['ready', 'ready']);
});
