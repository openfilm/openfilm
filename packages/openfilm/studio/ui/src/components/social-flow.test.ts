import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendSamples, approvalFor, checkSample, eligible, preparationResult, queuedTargets, requestFor, samePlan, selectTargets, youtubeFields } from './library/social/flow.ts';
import { createDraft, platforms, postLink, type Draft, type Platform } from './library/social/model.ts';
import { replacePlatformReport, type Observation } from './library/social/metrics.ts';

const now = Date.parse('2026-05-10T16:01:20Z');
const postId = '7420000000000000001';
const bvid = 'BV1ab411c7XY';
const noteId = '64abcdef0000000012345001';
const reply = { status: 'read' as const, postId, observedAt: now - 60_000, values: { views: 11, likes: 0 } };
const sample: Observation = { asOf: '2026-05-11T00:00', period: 'lifetime', traffic: 'unknown', source: 'studio',
  recordedAt: now, observedAt: reply.observedAt, values: reply.values };

function plan(...sites: Platform[]) {
  const source = { path: '/clips/roll.mp4', name: 'roll.mp4', bytes: 25, duration: 2, modified: 8 };
  const draft = createDraft(source, sites.map(platform => ({ platform, id: platform, label: '' })));
  for (const t of draft.targets) t.selected = true;
  return draft;
}

function submitted() {
  const draft = plan('douyin', 'douyin', 'xiaohongshu');
  draft.targets[1].account = { platform: 'douyin', id: 'second', label: 'Daily' };
  for (const t of draft.targets) {
    t.status = 'submitted';
    t.link = postLink(t.account.platform, t.account.platform === 'douyin' ? postId : noteId);
  }
  return draft;
}

test('target presets replace only draft selections, preserving aliases and work in progress', () => {
  const draft = plan(...platforms, 'douyin');
  draft.targets.at(-1)!.account = { platform: 'douyin', label: 'Daily', id: 'second' };
  const original = structuredClone(draft);
  const selected = (d: Draft) => d.targets.filter(t => t.selected).map(t => t.account.id);
  const cleared = selectTargets(draft, 'clear');
  assert.deepEqual(selected(cleared), []);
  assert.deepEqual(selected(selectTargets(cleared, 'every')), [...platforms, 'second']);
  assert.deepEqual(selected(selectTargets(draft, 'domestic')), ['douyin', 'xiaohongshu', 'bilibili', 'weixin', 'kuaishou', 'second']);
  assert.deepEqual(selected(selectTargets(draft, 'global')), ['youtube', 'tiktok', 'instagram', 'facebook', 'threads', 'x', 'linkedin', 'pinterest']);
  assert.deepEqual(selected(selectTargets(draft, 'reuse', ['second', 'removed', 'second'])), ['second']);
  assert.deepEqual(draft, original);

  for (const [i, status] of (['checking', 'scheduled', 'submitted', 'live'] as const).entries()) {
    draft.targets[i].status = status;
  }
  const next = selectTargets(draft, 'clear');
  assert.deepEqual(selected(next), ['douyin', 'xiaohongshu', 'bilibili', 'weixin']);
  for (const i of [0, 1, 2, 3]) assert.equal(next.targets[i], draft.targets[i]);
});

test('preparation uses effective copy, a valid future schedule and a selected untouched draft', () => {
  const draft = plan(...platforms);
  for (const t of draft.targets) assert.equal(eligible(t, draft, 'prepare'), true);
  const [target] = draft.targets;
  assert.equal(eligible({ ...target, selected: false }, draft, 'prepare'), false);
  for (const status of ['checking', 'scheduled', 'submitted', 'live'] as const) {
    assert.equal(eligible({ ...target, status }, draft, 'prepare'), false);
  }
  target.overrides = { title: ' ', body: '\n', tags: '#sun' };
  assert.equal(eligible(target, draft, 'prepare'), false);
  target.overrides.body = 'Sunrise';
  for (const time of ['2000-01-01T00:00', 'invalid']) {
    target.overrides.time = time;
    assert.equal(eligible(target, draft, 'prepare'), false);
  }
  target.overrides.time = '2999-01-01T00:00';
  assert.equal(eligible(target, draft, 'prepare'), true);
});

test('one native confirmation carries IDs only, puts manual Studio last, and omits unavailable and frozen rows', () => {
  const draft = plan('youtube', 'tiktok', 'douyin', 'instagram', 'bilibili', 'x', 'douyin');
  draft.targets[3].selected = false;
  draft.targets[5].status = 'checking';
  draft.targets[6].account.id = 'other';
  draft.targets[6].overrides.body = 'Private text';
  draft.targets[6].overrides.cover = 'A sensitive cover';
  const pending = queuedTargets(draft, 'prepare', row => row.account.platform !== 'tiktok');
  assert.deepEqual(approvalFor(pending, draft, 'local'), {
    op: 'approveBatch', owner: 'local', draftId: draft.id, revision: draft.revision, targets: [
      { accountId: 'douyin', platform: 'douyin' }, { accountId: 'bilibili', platform: 'bilibili' },
      { accountId: 'other', platform: 'douyin' }, { accountId: 'youtube', platform: 'youtube' },
    ],
  });
  const request = requestFor(pending[0], draft, 'local', 'prepare', 'approved-id');
  assert.equal(request.batchId, 'approved-id');
  assert.equal(Object.hasOwn(requestFor(pending[0], draft, 'local', 'report', 'approved-id'), 'batchId'), false);
  assert.equal(Object.hasOwn(requestFor(pending[0], draft, 'local', 'prepare'), 'batchId'), false);
});

test('an exception affects one site, a changed draft invalidates approval, and an interrupted upload stays reserved', () => {
  const before = plan('douyin', 'instagram');
  const request = requestFor(before.targets[0], before, 'local', 'prepare', 'batch');
  for (const status of ['busy', 'unverified', 'unavailable'] as const) {
    assert.deepEqual(preparationResult(before, before, request, { status }, false), { status: 'needs', issue: status });
  }
  assert.deepEqual(preparationResult(before, before, request, { status: 'cancelled' }, false), { status: 'skipped' });
  assert.equal(preparationResult(before, before, request, { status: 'changed' }, false).stop, true);
  const next = structuredClone(before);
  next.revision++;
  assert.equal(preparationResult(before, next, request, { status: 'busy' }, false).stop, true);
  next.targets[0].status = 'checking';
  next.targets[0].handoff = { id: request.requestId, status: 'checking', startedAt: now };
  assert.deepEqual(preparationResult(before, next, request, { status: 'cancelled' }, true), { status: 'needs', issue: 'partial' });
  assert.deepEqual(queuedTargets(next, 'prepare').map(t => t.account.id), ['instagram']);
  const ready = { status: 'prepared', fields: {} } as const;
  next.revision++;
  next.targets[0].handoff.status = 'prepared';
  assert.deepEqual(preparationResult(before, next, request, ready, false), { status: 'prepared' });
  next.targets[0].handoff.fields = { siteCheck: 'pending' };
  assert.deepEqual(preparationResult(before, next, request, ready, false), { status: 'needs', issue: 'siteCheck' });
  next.targets[0].handoff.id = 'other-request';
  assert.equal(preparationResult(before, next, request, ready, false).stop, true);
  assert.notEqual(preparationResult(before, before, request, ready, false).status, 'prepared');
});

test('opening Studio is a manual handoff only; warnings do not alter the copied title, description or tags', () => {
  const before = plan('youtube');
  const request = requestFor(before.targets[0], before, 'local', 'prepare', 'batch');
  const next = structuredClone(before);
  next.revision++;
  next.targets[0].status = 'checking';
  next.targets[0].handoff = { id: request.requestId, status: 'checking', startedAt: now };
  assert.deepEqual(preparationResult(before, next, request, { status: 'manual' }, false), { status: 'manual' });
  assert.equal(preparationResult(before, before, request, { status: 'manual' }, false).status, 'needs');
  assert.equal(queuedTargets(next, 'prepare').length, 0);
  const copy = { title: '🌊'.repeat(100), body: 'a'.repeat(5000), tags: '#travel' };
  assert.ok(youtubeFields(copy).every(field => !field.over));
  copy.title += 'a';
  copy.body += 'b';
  assert.deepEqual(youtubeFields(copy).filter(field => field.over).map(field => field.value), [copy.title, copy.body]);
});

test('reporting requires a selected submitted or live work and a readable link on that platform', () => {
  const draft = plan('xiaohongshu', 'youtube', 'x');
  const [note, youtube, x] = draft.targets;
  note.link = postLink('xiaohongshu', noteId);
  for (const status of ['draft', 'checking', 'scheduled', 'submitted', 'live'] as const) {
    assert.equal(eligible({ ...note, status }, draft, 'report'), status === 'submitted' || status === 'live');
  }
  note.status = 'submitted';
  assert.equal(eligible({ ...note, selected: false }, draft, 'report'), false);
  for (const link of ['', 'https://xhslink.com/abcd', postLink('douyin', postId)]) {
    assert.equal(eligible({ ...note, link }, draft, 'report'), false);
  }
  assert.equal(eligible({ ...youtube, status: 'live', link: postLink('youtube', 'ABCdef4gh7X') }, draft, 'report'), false);
  assert.equal(eligible({ ...x, status: 'live', link: postLink('x', postId) }, draft, 'report'), true);
});

test('each native request uses the latest revision, account ID and a fresh request ID', () => {
  const draft = plan('bilibili', 'douyin');
  const [bili, alias] = draft.targets;
  alias.account.id = 'second';
  draft.revision = 7;
  const prep = requestFor(bili, draft, 'local', 'prepare');
  assert.deepEqual(prep, { op: 'prepare', accountId: 'bilibili', draftId: draft.id, owner: 'local', requestId: prep.requestId, revision: 7 });
  const read = requestFor(alias, { ...draft, revision: 9 }, 'user:123', 'report');
  assert.deepEqual(read, { op: 'report', accountId: 'second', platform: 'douyin', draftId: draft.id, owner: 'user:123', requestId: read.requestId, revision: 9 });
  assert.ok(prep.requestId && read.requestId);
  assert.notEqual(prep.requestId, read.requestId);
});

test('samePlan tolerates unrelated handoffs and compares the final copy including account overrides', () => {
  const start = plan('bilibili', 'douyin');
  start.targets[1].overrides.title = 'Frozen title';
  const next = structuredClone(start);
  next.revision += 2;
  next.targets[0].status = 'checking';
  next.common.title = 'Updated title';
  next.targets.reverse();
  assert.equal(samePlan(start, next, 'douyin'), true);
  assert.equal(samePlan(start, next, 'bilibili'), false);
  for (const key of ['title', 'body', 'tags', 'cover', 'time'] as const) {
    const changed = structuredClone(next);
    if (key === 'title') delete changed.targets[0].overrides.title;
    else changed.common[key] = 'changed';
    assert.equal(samePlan(start, changed, 'douyin'), false, key);
  }
});

test('samePlan stops on source, account, selection, link or status drift', () => {
  const start = submitted();
  const changes: ((d: Draft) => void)[] = [
    d => { d.id = 'another'; }, d => { d.source.path += '.mov'; },
    d => { d.source.bytes++; }, d => { d.source.modified++; },
    d => { d.targets.shift(); }, d => { d.targets[0].selected = false; },
    d => { d.targets[0].account.label = 'Renamed'; }, d => { d.targets[0].account.platform = 'x'; },
    d => { d.targets[0].link = postLink('douyin', '7420000000000000002'); },
    d => { d.targets[0].status = 'live'; },
  ];
  for (const change of changes) {
    const next = structuredClone(start);
    change(next);
    assert.equal(samePlan(start, next, 'douyin'), false, String(change));
    assert.equal(samePlan(next, start, 'douyin'), false, String(change));
  }
  assert.equal(samePlan(start, start, 'unknown'), false);
});

test('samePlan rejects duplicate account IDs even when the first matching target is unchanged', () => {
  const draft = submitted();
  const ambiguous = structuredClone(draft);
  ambiguous.targets[1].account.id = 'douyin';
  assert.equal(samePlan(draft, ambiguous, 'douyin'), false);
  assert.equal(samePlan(ambiguous, draft, 'douyin'), false);
  assert.equal(samePlan(ambiguous, ambiguous, 'douyin'), false);
});

test('checkSample rejects other operations, mismatched IDs, picker replies, future times and invalid metrics', () => {
  const [target] = submitted().targets;
  assert.equal(checkSample(target, [], { status: 'cancelled' }, now), null);
  assert.equal(checkSample(target, [], { status: 'listed', posts: [] }, now), null);
  for (const wrong of [
    { ...reply, postId: '7420000000000000002' },
    { ...reply, cardKey: '00000000-0000-4000-8000-000000000001' },
    { ...reply, observedAt: now + 1 },
    { ...reply, values: { views: -1, likes: 1.1, coins: 3 } },
  ]) assert.equal(checkSample(target, [], wrong, now)?.status, 'unverified');
  const [bili] = plan('bilibili').targets;
  bili.status = 'submitted';
  bili.link = postLink('bilibili', bvid);
  assert.equal(checkSample(bili, [], { ...reply, postId: bvid }, now)?.status, 'unverified');
  const checked = checkSample(bili, [], { status: 'read', bvid, observedAt: reply.observedAt, values: { coins: 0 } }, now);
  assert.deepEqual(checked, { status: 'ready', record: { ...sample, values: { coins: 0 } } });
});

test('checkSample uses the linked history only for the exact account and preserves zeroes and missing values', () => {
  const [target, alias] = submitted().targets;
  const reports = replacePlatformReport([], target.account, postId, [sample]);
  assert.equal(checkSample(target, reports, reply, now)?.status, 'duplicate');
  assert.equal(checkSample(target, reports, { ...reply, values: { likes: 1 } }, now)?.status, 'conflict');
  assert.deepEqual(checkSample(target, reports, { ...reply, values: { views: 11, comments: 3 } }, now),
    { status: 'ready', record: { ...sample, values: { comments: 3 } } });
  assert.deepEqual(checkSample(alias, reports, { ...reply, values: { ...reply.values, coins: 2 } }, now), { status: 'ready', record: sample });
  target.observations = [{ ...sample, values: { views: 4 } }];
  assert.equal(checkSample(target, reports, reply, now)?.status, 'conflict');
});

test('checking and saving both reject two shared reports claiming the same post', () => {
  const draft = submitted();
  const [target, alias] = draft.targets;
  const [report] = replacePlatformReport([], target.account, postId, [sample]);
  const reports = [report, { ...report, title: 'Other copy' }];
  assert.equal(checkSample(target, reports, reply, now), null);
  assert.equal(checkSample(alias, reports, reply, now)?.status, 'ready');
  assert.deepEqual(appendSamples(draft, reports, new Map([['douyin', sample]])), { draft: undefined, reports: undefined });
});

test('appendSamples updates only affected stores, keeping shared reports and per-export history separate', () => {
  const draft = submitted();
  const [primary, alias, note] = draft.targets;
  const previous = { ...sample, asOf: '2026-05-10T23:58', observedAt: now - 180_000 };
  alias.observations = [previous];
  const reports = replacePlatformReport(replacePlatformReport([], alias.account, postId, [previous]), primary.account, postId, [previous], 'Roll');
  const original = structuredClone({ draft, reports });
  const second = { ...sample, values: { shares: 2 } };
  const primaryOnly = appendSamples(draft, reports, new Map([['douyin', sample]]));
  assert.equal(primaryOnly.draft, undefined);
  assert.deepEqual(primaryOnly.reports?.[0], { ...reports[0], observations: [previous, sample] });
  const aliasOnly = appendSamples(draft, reports, new Map([['second', second]]));
  assert.equal(aliasOnly.reports, undefined);
  assert.deepEqual(aliasOnly.draft?.targets[1].observations, [previous, second]);
  const mixed = appendSamples(draft, reports, new Map([['second', second], ['douyin', sample]]));
  assert.deepEqual(mixed.draft, aliasOnly.draft);
  assert.deepEqual(mixed.reports, primaryOnly.reports);
  assert.equal(mixed.draft?.targets[0], primary);
  assert.equal(mixed.draft?.targets[2], note);
  assert.equal(mixed.reports?.[1], reports[1]);
  assert.deepEqual(appendSamples(draft, reports, new Map([['missing', sample]])), { draft: undefined, reports: undefined });
  assert.deepEqual({ draft, reports }, original);
});
