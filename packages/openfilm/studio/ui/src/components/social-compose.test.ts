import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeCopy, changeTarget, followCommon, suggestedText, writingFrames } from './library/social/compose.ts';
import { changeStatus, copyFor, createDraft } from './library/social/model.ts';

function draft() {
  return createDraft({ path: '/project/movie.mp4', name: 'movie.mp4', bytes: 123, modified: 456, duration: 6 }, [
    { id: 'first', platform: 'douyin', label: 'Studio' },
    { id: 'second', platform: 'douyin', label: 'Behind the scenes' },
  ]);
}

test('accounts on one platform can keep separate overrides including deliberately empty fields', () => {
  const initial = draft();
  const common = { title: 'Title', body: 'Post', cover: 'image', tags: '#news', time: '2099-11-30T10:00' };
  let current = changeCopy(initial, undefined, common);
  current = changeCopy(current, 'first', { title: '', body: 'Short', time: '', cover: '' });
  current = changeTarget(current, 'first', target => ({ ...target, selected: true }));
  current = changeTarget(current, 'first', target => ({ ...target, selected: false }));
  current = changeCopy(current, undefined, { tags: '#today', body: 'Updated' });
  assert.deepEqual(copyFor(current, current.targets[0]), { title: '', body: 'Short', tags: '#today', time: '', cover: '' });
  assert.deepEqual(copyFor(current, current.targets[1]), { ...common, body: 'Updated', tags: '#today' });
  current = followCommon(current, 'first', 'time');
  current = changeCopy(current, undefined, { time: '2099-12-01T08:00' });
  assert.equal(copyFor(current, current.targets[0]).time, '2099-12-01T08:00');
  assert.deepEqual(current.targets[0].overrides, { title: '', body: 'Short', cover: '' });
  assert.equal(initial.common.title, 'movie');
  assert.deepEqual(initial.targets[0].overrides, {});
});

test('handoff freezes the effective post against shared edits, direct edits, resets and deselection', () => {
  let current = changeTarget(draft(), 'first', target => ({ ...target, selected: true }));
  current = changeCopy(current, 'first', { tags: '#locked' });
  const before = copyFor(current, current.targets[0]);
  current = changeStatus(current, 'first', 'checking');
  current = changeCopy(current, undefined, { title: 'Changed', body: 'New', cover: 'new', tags: '#draft', time: '2099-02-01T01:23' });
  assert.equal(current.targets[0].status, 'checking');
  assert.deepEqual(copyFor(current, current.targets[0]), before);
  assert.equal(changeCopy(current, 'first', { title: 'Override' }), current);
  assert.equal(changeTarget(current, 'first', target => ({ ...target, selected: false })), current);
  assert.equal(followCommon(current, 'first', 'tags'), current);
  assert.equal(changeCopy(current, 'missing', { body: 'Oops' }), current);
});

test('writing frames are sampled by the desktop host even for an export outside the project', async () => {
  const source = { ...draft().source, path: '/Desktop/private.mp4', projectId: 'example' };
  const signal = new AbortController().signal;
  const media = {
    inspect: async () => source,
    frame: async (path: string, time: number) => {
      assert.equal(path, source.path);
      return 'frame-' + time.toFixed(2);
    },
  };
  const encode = async (frame: string) => 'small-' + frame;
  assert.deepEqual(await writingFrames(source, media, encode, signal), [
    'small-frame-0.72', 'small-frame-3.00', 'small-frame-5.10',
  ]);
  assert.deepEqual(await writingFrames({ ...source, duration: 0.5 }, media, encode, signal), ['small-frame-0.25']);
});

test('stale, unavailable or interrupted video samples cannot be sent', async () => {
  const { source } = draft();
  const controller = new AbortController();
  let reads = 0;
  const media = {
    inspect: async () => source,
    frame: async () => { reads++; return 'frame'; },
  };
  const encode = async (value: string) => value;
  const sample = (host: Parameters<typeof writingFrames>[1]) => writingFrames(source, host, encode, controller.signal);
  assert.equal(await sample({ ...media, inspect: async () => null }), null);
  assert.equal(reads, 0);
  assert.equal(await sample({ ...media, frame: async () => null }), null);
  assert.equal(await sample({ ...media, inspect: async () => reads ? { ...source, modified: 999 } : source }), null);
  assert.equal(reads, 3);
  assert.equal(await sample({ ...media, frame: async () => { controller.abort(); return 'frame'; } }), null);
});

test('writing suggestions can only include non-empty plain text fields', () => {
  const data = { title: ' One\ntwo ', body: ' A\nB ', tags: ['#one', 4, '#two'], time: 'now', cover: 'url', selected: true };
  assert.deepEqual(suggestedText('```json\n' + JSON.stringify(data) + '\n```'), {
    title: 'One two', body: 'A\nB', tags: '#one #two',
  });
  assert.deepEqual(suggestedText('{"title": " ", "body":"Ok", "tags":false}'), { body: 'Ok' });
  for (const answer of ['Bad response', '[]', 'null', '{"title":{},"tags":"  "}']) {
    assert.throws(() => suggestedText(answer));
  }
});
