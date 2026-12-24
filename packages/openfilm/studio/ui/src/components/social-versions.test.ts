import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { changeCopy, followCommon } from './library/social/compose.ts';
import { samePlan } from './library/social/flow.ts';
import { prepareKit } from './library/social/kit.ts';
import { changeStatus, copyFor, createDraft, type Draft, type Source } from './library/social/model.ts';
import { assignVideos, defaultChoices, frameOf, fromPlan, groupChoices, planFor, readPlan, recommendedFrame,
  resolveVideos, restoreVideos, sharedCount, sourcesOf, videoFor, videoKey } from './library/social/versions.ts';

const source: Source = { name: 'Current cut', path: '/private/coast.mp4', duration: 12.5, modified: 1, bytes: 900,
  width: 1920, height: 1080, stamp: 'original' };
const portrait: Source = { ...source, name: 'Short', path: '/private/vertical.mp4', width: 720, height: 1280, stamp: 'tall' };
const other: Source = { ...portrait, path: '/private/trimmed.mp4', duration: 5, stamp: 'shorter' };
function example() {
  const draft = createDraft(source, [
    { id: 'primary', platform: 'tiktok', label: 'Main' }, { id: 'alt', platform: 'tiktok', label: 'Other' },
    { id: 'yt', platform: 'youtube', label: '' }, { id: 'ig', platform: 'instagram', label: '' },
  ]);
  for (const t of draft.targets) t.selected = true;
  draft.common = { title: 'Evening ride', body: 'On the coast', cover: 'first', tags: '', time: '' };
  return draft;
}

test('one encode per identical transform, exact originals reused, same-ratio edits kept distinct', async () => {
  const draft = assignVideos(example(), new Map([['ig', other]]));
  const choices = defaultChoices(draft, source, draft.targets);
  const calls: string[] = [];
  const run = (crops: Set<string>) => resolveVideos({
    source, choices, crops, videos: sourcesOf(draft), signal: new AbortController().signal, inspect: async () => true,
    derive: async (frame, fill) => { calls.push(frame + ' ' + fill); return fill === 'cover' ?
      { ...portrait, path: '/private/crop.mp4' } : portrait; },
  });
  const assignment = await run(new Set());
  assert.deepEqual(calls, ['9:16 contain']);
  assert.equal(assignment.get('primary'), assignment.get('alt'));
  assert.equal(assignment.get('yt'), source);
  assert.equal(assignment.get('ig'), other);
  const next = assignVideos(draft, assignment);
  assert.equal(sharedCount(next, portrait), 2);
  assert.equal(sourcesOf(next).length, 3);
  assert.equal(assignVideos(next, assignment), next);
  calls.length = 0;
  await run(new Set(['primary']));
  assert.deepEqual(calls, ['9:16 cover', '9:16 contain']);
  assert.equal(groupChoices(choices, new Set(['yt'])).length, 3);
});

test('video override, copy and cover have separate lifetimes, including after reopening and submission', () => {
  const draft = example();
  const assigned = assignVideos(draft, new Map([['primary', portrait]]));
  const custom = changeCopy(assigned, 'primary', { cover: 'second' });
  const changed = changeCopy(custom, undefined, { title: 'New title' });
  assert.deepEqual(copyFor(changed, changed.targets[0]), { ...changed.common, cover: 'second' });
  assert.equal(followCommon(changed, 'primary', 'cover').targets[0].video, portrait);
  const reset = assignVideos(changed, new Map([['primary', source]]));
  assert.equal(Object.hasOwn(reset.targets[0], 'video'), false);
  assert.equal(reset.targets[0].overrides.cover, 'second');
  assert.equal(sourcesOf(reset).length, 2);
  const frozen = changeStatus(changeStatus(changed, 'primary', 'checking'), 'primary', 'submitted');
  const reopened = restoreVideos(JSON.parse(JSON.stringify(changeCopy(frozen, undefined, { title: 'Late', cover: 'late' }))));
  assert.equal(assignVideos(reopened, new Map([['alt', portrait], ['primary', source]])), reopened);
  assert.equal(copyFor(reopened, reopened.targets[0]).title, 'New title');
  assert.equal(copyFor(reopened, reopened.targets[0]).cover, 'second');
  assert.equal(videoFor(reopened, reopened.targets[0]).stamp, portrait.stamp);
  assert.equal(videoFor(reopened, reopened.targets[1]).path, source.path);
  assert.equal(draft.targets[0].video, undefined);
});

test('plans save only preferences, respect placement and do not overwrite a chosen file or a frozen account', () => {
  const draft = example();
  const plan = planFor(draft, defaultChoices(draft, source, draft.targets), new Set(['alt']));
  const saved = JSON.stringify([...plan]);
  assert.doesNotMatch(saved, /private|mp4|Evening|Main|first/);
  const next = assignVideos(example(), new Map([['primary', other]]));
  next.targets[2].placement = 'shorts';
  next.targets[3].placement = 'feed';
  assert.equal(recommendedFrame(next.targets[2]), '9:16');
  assert.equal(recommendedFrame(next.targets[3]), '4:5');
  const { choices, crops } = fromPlan(next, readPlan(saved));
  assert.deepEqual([...choices], [['alt', '9:16']]);
  assert.deepEqual([...crops], ['alt']);
  assert.equal(fromPlan(changeStatus(next, 'alt', 'checking'), plan).choices.size, 0);
  assert.equal(fromPlan({ ...next, source: portrait }, plan).choices.get('alt'), videoKey(portrait));
  assert.equal(readPlan('{').size, 0);
  assert.equal(readPlan('[["alt", {"frame":"2:1","fill":"arbitrary"}],null]').size, 0);
  assert.equal(frameOf({ width: 1000, height: 487 }), '1000×487');
});

test('changing the selected upload, its identity, or destination invalidates a queued handoff', () => {
  const draft = assignVideos(example(), new Map([['ig', portrait]]));
  assert.equal(samePlan(draft, assignVideos(draft, new Map([['alt', other]])), 'ig'), true);
  for (const change of [source, other, { ...portrait, stamp: 'replacement' }]) {
    assert.equal(samePlan(draft, assignVideos(draft, new Map([['ig', change]])), 'ig'), false);
  }
  const latest = structuredClone(draft);
  latest.targets[3].placement = 'feed';
  assert.equal(samePlan(draft, latest, 'ig'), false);
  assert.equal(assignVideos(draft, new Map([['primary', { ...source, stamp: 'stale' }]])), draft);
  assert.equal(assignVideos(draft, new Map([['primary', other], ['deleted', portrait]])), draft);
});

test('a missing binding is compatible with older drafts, an explicitly corrupt binding never resolves to the source', () => {
  const before = example();
  assert.equal(videoFor(before, before.targets[0]), source);
  for (const value of [null, true, {}, { ...other, stamp: '' }, { ...portrait, path: 3 }]) {
    const raw = JSON.parse(JSON.stringify(before));
    raw.targets[0].video = value;
    raw.videos = [null, other];
    const restored: Draft = restoreVideos(raw);
    assert.equal(videoFor(restored, restored.targets[0]).path, '');
    assert.deepEqual(restored.videos, [other]);
    const reset = assignVideos(restored, new Map([['primary', source]]));
    assert.equal(videoFor(reset, reset.targets[0]).path, source.path);
  }
});

test('unavailable sources, wrong output frames and cancellation cannot partially apply a batch', async () => {
  const controller = new AbortController();
  const task = { source, choices: new Map([['yt', videoKey(source)], ['alt', '9:16']]), videos: [source],
    crops: new Set<string>(), derive: async () => portrait, inspect: async () => true, signal: controller.signal };
  await assert.rejects(resolveVideos({ ...task, inspect: async () => false }), /unavailable/);
  await assert.rejects(resolveVideos({ ...task, derive: async () => source }), /Incorrect/);
  await assert.rejects(resolveVideos({ ...task, derive: async () => null }), /Incorrect/);
  await assert.rejects(resolveVideos({ ...task, derive: async () => { controller.abort(); return portrait; } }), { name: 'AbortError' });
});

test('the caption archive identifies variants without local directories, media bytes or internal receipts', () => {
  const draft = example();
  assert.equal(unzipSync(prepareKit(draft))['1-tiktok/video.txt'], undefined);
  const files = unzipSync(prepareKit(assignVideos(draft, new Map([['primary', portrait]]))));
  assert.equal(strFromU8(files['1-tiktok/video.txt']), 'vertical.mp4\n9:16\n12.5 s');
  assert.match(strFromU8(files['2-tiktok/video.txt']), /^coast\.mp4/);
  assert.doesNotMatch(Object.values(files).map(v => strFromU8(v)).join(' '), /private|tall/);
  assert.ok(!Object.keys(files).some(f => f.endsWith('.mp4')));
});
