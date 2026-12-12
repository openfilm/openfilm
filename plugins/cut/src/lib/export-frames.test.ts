import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { filmFrames } from './export-frames.ts';

function requests(windows = true) {
  const calls: { url: string; signal: AbortSignal; finish: (response: Response) => void }[] = [];
  const load: typeof fetch = (url, options) => new Promise((finish) => {
    calls.push({ url: String(url), signal: options!.signal!, finish });
  });
  let draws = 0;
  const frames = filmFrames(() => draws++, windows, load);
  const finish = async (index: number, status = 200) => {
    const call = calls[index]!;
    call.finish(new Response(call.url, { status }));
    await setImmediate();
  };
  return { frames, finish, calls, sent: () => calls.map((c) => c.url), draws: () => draws };
}

test('Windows starts the stage and strip together, reusing only the exact sharp moment', async (t) => {
  const { frames, sent, finish } = requests();
  t.after(frames.clear);
  const stage = { url: '33.366&w=1920', thumb: '33.366&w=240' };
  const strip = [stage.thumb, '33&w=240', 'b', 'b', 'c'];
  frames.request(stage, strip);
  frames.request(stage, strip);
  assert.deepEqual(sent(), [stage.url, '33&w=240', 'b']);
  await finish(2);
  assert.deepEqual(sent(), [stage.url, '33&w=240', 'b', 'c']);
  assert.ok(frames.get('b'));
  assert.equal(frames.get(stage.url), undefined);
  await finish(0);
  assert.ok(frames.get(stage.url));
  assert.equal(frames.get(stage.thumb), frames.get(stage.url));
  await finish(1);
  assert.notEqual(frames.get('33&w=240'), frames.get(stage.url));
  await finish(3);
  assert.equal(sent().length, 4);
});

test('dragging keeps only the latest stage and strip work, each can progress independently', async (t) => {
  const { frames, sent, finish } = requests();
  t.after(frames.clear);
  frames.request(null, ['a', 'b', 'old']);
  frames.request({ url: 'first', thumb: 'a' }, ['a', 'b', 'old']);
  frames.request({ url: 'past', thumb: 'past-small' }, ['past-strip']);
  frames.request({ url: 'latest', thumb: 'latest-small' }, ['latest-small', 'now']);
  assert.deepEqual(sent(), ['a', 'b', 'first']);
  await finish(2);
  assert.deepEqual(sent(), ['a', 'b', 'first', 'latest']);
  await finish(0);
  assert.deepEqual(sent(), ['a', 'b', 'first', 'latest', 'now']);
  assert.notEqual(frames.get('a'), frames.get('first'));
});

test('a failed stage releases its exact thumbnail and a failed thumbnail does not stall the strip', async (t) => {
  const { frames, sent, finish } = requests();
  t.after(frames.clear);
  frames.request({ url: 'stage', thumb: 'small' }, ['small', 'a', 'b', 'c']);
  await finish(0, 500);
  assert.equal(frames.failed('stage'), true);
  await finish(1, 404);
  await finish(2);
  assert.deepEqual(sent(), ['stage', 'a', 'b', 'small', 'c']);
  await finish(3);
  assert.ok(frames.get('small'));
  assert.equal(frames.get('stage'), undefined);
});

test('closing aborts work, revokes old pictures and ignores late completions on reopen', async (t) => {
  const { frames, calls, draws, finish } = requests();
  t.after(frames.clear);
  const stage = { url: 'same', thumb: 'small' };
  frames.request(stage, ['old']);
  await finish(0);
  const old = frames.get('same')!;
  frames.clear();
  assert.ok(calls[1]!.signal.aborted);
  assert.equal(frames.get('small'), undefined);
  await assert.rejects(fetch(old));
  frames.request(stage, ['old']);
  await finish(1);
  assert.equal(draws(), 1);
  assert.equal(frames.get('old'), undefined);
  await finish(2);
  assert.notEqual(frames.get('same'), old);
  assert.equal(draws(), 2);
});

test('other platforms keep the serial stage-first request order', async (t) => {
  const { frames, sent, finish } = requests(false);
  t.after(frames.clear);
  frames.request({ url: 'stage', thumb: 'small' }, ['small', 'b']);
  assert.deepEqual(sent(), ['stage']);
  await finish(0);
  assert.deepEqual(sent(), ['stage', 'small']);
  await finish(1);
  assert.deepEqual(sent(), ['stage', 'small', 'b']);
});

test('retry prioritizes the failed stage, cancels stale requests, and recovers failed strip frames', async (t) => {
  const { frames, calls, sent, finish } = requests();
  t.after(frames.clear);
  const stage = { url: 'frame?w=1920&v=7', thumb: 'small' };
  frames.request(stage, ['ready', 'missing', 'busy']);
  await finish(1);
  await finish(2, 503);
  await finish(0, 503);
  const ready = frames.get('ready');
  assert.ok(ready);
  assert.ok(frames.failed(stage.url) && frames.failed('missing'));
  frames.retry();
  assert.ok(calls[3]!.signal.aborted);
  assert.equal(frames.failed(stage.url), false);
  assert.equal(sent().at(-1), stage.url + '&retry=1');
  await finish(4);
  assert.ok(frames.get(stage.url));
  assert.deepEqual(sent().slice(5), ['missing', 'busy']);
  await finish(3, 503);
  await finish(5);
  await finish(6);
  assert.ok(frames.get('missing') && frames.get('busy'));
  assert.equal(frames.failed('busy'), false);
  assert.equal(frames.get('ready'), ready);
});
