import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftProgress } from './draft-progress.mjs';

function fixture(total) {
  let now = 0;
  const events = [];
  const draft = draftProgress(total, (event) => events.push(event), () => now);
  return { draft, events, last: () => events.at(-1), at: (seconds) => { now = seconds * 1000; } };
}

test('cached layers advance progress without becoming rendering speed samples', () => {
  const { draft, last, at } = fixture(11_000);
  const page = draft.start(1000, 1, false);
  for (let t = 0; t <= 12; t++) {
    at(t);
    page.report(t * 10);
    if (t < 12) assert.equal(last().etaMs, null);
  }
  draft.cached(10_000);
  assert.equal(last().framesDone, 10_120);
  assert.equal(last().rate, 10);
  assert.equal(last().etaMs, 88_000);
  page.drawn();
  assert.equal(last().phase, 'encoding');
  assert.equal(last().etaMs, null);
  assert.ok(last().progress < 0.88);
  page.finished();
  assert.equal(last().progress, 0.88);
  assert.equal(last().phaseProgress, 1);
});

test('a fast parallel caption cannot shorten the slowest layer or set the rate of queued pages', () => {
  const { draft, at, last } = fixture(5000);
  const motion = draft.start(1000, 2, false);
  const captions = draft.start(2000, 1, true);
  for (let t = 0; t <= 12; t++) {
    at(t);
    motion.report(t * 10);
    at(t + 0.25);
    captions.report(t * 100);
  }
  // Per-worker cost 200 ms. 176 + 8 + 400 worker-seconds spread over three workers.
  assert.equal(last().etaMs, 194_667);
  draft.cached(2000);
  assert.equal(last().etaMs, 88_000);
  captions.drawn();
  captions.finished();
  assert.equal(last().etaMs, 88_000);
  assert.equal(last().phase, 'rendering');
});

test('a held run advances the frame counter but does not predict the rest at its burst rate', () => {
  const { draft, at, last } = fixture(2000);
  const page = draft.start(2000, 1, false);
  for (let t = 0; t <= 12; t++) {
    at(t);
    page.report(t * 10 + (t >= 10 ? 1000 : 0));
  }
  assert.equal(last().framesDone, 1120);
  assert.ok(last().etaMs >= 75_000 && last().etaMs <= 88_000);
});

test('retries, short renders and overlapping postprocessing never double-count frames', () => {
  const { draft, at, last, events } = fixture(200);
  const a = draft.start(100, 1, false);
  const b = draft.start(100, 1, false);
  a.report(97);
  at(1);
  a.report(1);
  assert.equal(last().framesDone, 97);
  at(2);
  a.report(101);
  a.drawn();
  b.report(99);
  b.drawn();
  assert.equal(last().framesDone, 200);
  assert.equal(last().progress, 0.78);
  assert.equal(last().phase, 'encoding');
  b.finished();
  assert.equal(last().phaseProgress, 0.5);
  assert.equal(last().progress, 0.83);
  a.finished();
  assert.equal(last().progress, 0.88);
  assert.ok(events.every((e, i) => !i || (e.progress >= events[i - 1].progress && e.framesDone <= e.framesTotal)));
});

test('a full cache hit has no guessed speed or time remaining', () => {
  const { draft, last } = fixture(300);
  draft.cached(300);
  assert.deepEqual(last(), { phase: 'encoding', phaseProgress: 1, framesDone: 300, framesTotal: 300, rate: 0, etaMs: null, progress: 0.88 });
});

test('many short pages learn a shared pace without using completed static holds', () => {
  const { draft, at, last } = fixture(10_300);
  for (let i = 0; i < 2; i++) {
    const page = draft.start(100, 1, false);
    at(6 * (i + 1));
    page.report(100);
    page.drawn();
    page.finished();
  }
  for (let i = 0; i < 2; i++) {
    const still = draft.start(5000, 1, false);
    at(13 + i);
    still.report(5000);
    still.drawn(4999);
    still.finished();
  }
  const motion = draft.start(100, 1, false);
  at(15);
  motion.report(10);
  assert.equal(last().etaMs, 5400);
});
