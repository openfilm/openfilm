import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { probe, startFrame, stopFrame, summarizeFrames, summarizeTree } from './measure.mjs';
import { report } from './report.mjs';

// Run the same serialized page functions as the bench, with independent display and video clocks.
async function scenario(...elements) {
  const listeners = new Map(), raf = new Map();
  let id = 0;
  const document = {
    hidden: false, elements,
    querySelectorAll: () => document.elements,
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
  };
  const ctx = createContext({
    window: {}, document,
    MutationObserver: class {
      constructor(fn) { this.fn = fn; }
      observe() { listeners.set('arrival', this.fn); }
      disconnect() { listeners.delete('arrival'); }
    },
    requestAnimationFrame(fn) { raf.set(++id, fn); return id; },
    cancelAnimationFrame: i => raf.delete(i),
  });
  const frame = { evaluate: async fn => structuredClone(runInContext('(' + fn + ')()', ctx)) };
  await probe({ frames: () => [frame] });
  assert.equal(raf.size, 0);
  const begin = async () => {
    await startFrame(frame);
    for (const now of [0, 10, 20]) {
      const callbacks = [...raf.values()];
      raf.clear();
      for (const fn of callbacks) fn(now);
    }
  };
  await begin();
  return {
    document, begin, fire(type, target) { listeners.get(type)?.({ type, target }); },
    insert(v) { listeners.get('arrival')([{ addedNodes: [v] }]); },
    async end() {
      const raw = await stopFrame(frame);
      assert.equal(raf.size, 0);
      assert.equal(listeners.size, 0);
      return summarizeFrames(raw);
    },
  };
}

function player(total = 0) {
  let id = 0;
  const pending = new Map();
  return {
    tagName: 'VIDEO', isConnected: true, paused: false, seen: true, total, dropped: 0, pending,
    checkVisibility() { return this.seen; },
    getVideoPlaybackQuality() { return { totalVideoFrames: this.total, droppedVideoFrames: this.dropped }; },
    requestVideoFrameCallback(fn) { pending.set(++id, fn); return id; },
    cancelVideoFrameCallback(i) { pending.delete(i); },
    show(presentedFrames, expectedDisplayTime) {
      const callbacks = [...pending.values()];
      pending.clear();
      for (const fn of callbacks) fn(0, { presentedFrames, expectedDisplayTime });
    },
  };
}

test('video submissions use each presentation clock, not callback count or display rate', async () => {
  const a = player(10), b = player(20);
  const run = await scenario(a, b);
  a.show(91, 1000); a.show(92, 1033); a.show(94, 1100);
  b.show(7, 150); b.show(9, 230);
  a.total += 4; b.total += 4; b.dropped++;
  const result = await run.end();
  assert.equal(result.fps, 100);
  assert.deepEqual(result.video, {
    decoded: 8, dropped: 1,
    streams: [
      { decoded: 4, dropped: 0, callbacks: 3, coalesced: 1, submittedFps: 30 },
      { decoded: 4, dropped: 1, callbacks: 2, coalesced: 1, submittedFps: 25 },
    ],
  });
  assert.equal(a.pending.size + b.pending.size, 0);
});

test('a cut replacing an element in the same slot keeps independent counter baselines', async () => {
  const old = player(120), next = player(4);
  const run = await scenario(old);
  old.show(1, 0); old.show(2, 40); old.total += 2;
  old.isConnected = false;
  run.document.elements = [next];
  run.insert(next); // the replacement's stream was playing before it joined the page
  next.show(1, 600); next.show(2, 650); next.total += 2;
  const { video } = await run.end();
  assert.equal(video.decoded, 4);
  assert.deepEqual(video.streams.map(s => s.submittedFps), [25, 20]);
  assert.equal(old.pending.size + next.pending.size, 0);
});

test('buffering counts toward elapsed time and an invisible stream has no submission estimate', async () => {
  const v = player(), hidden = player();
  hidden.seen = false;
  const run = await scenario(v, hidden);
  v.show(1, 0); hidden.show(1, 0);
  run.fire('playing', v);
  v.show(2, 500); hidden.show(2, 500);
  v.total = hidden.total = 2;
  const { video } = await run.end();
  assert.deepEqual(video.streams.map(s => [s.callbacks, s.submittedFps]), [[2, 2], [0, null]]);
});

test('pause, hidden time, seek and counter resets never bridge discontinuities', async () => {
  const v = player(100);
  const run = await scenario(v);
  v.show(10, 10); v.show(11, 60);
  v.paused = true; run.fire('pause', v);
  assert.equal(v.pending.size, 0);
  v.paused = false; run.fire('playing', v);
  v.show(42, 600);
  run.document.hidden = true; run.fire('visibilitychange');
  assert.equal(v.pending.size, 0);
  run.document.hidden = false; run.fire('visibilitychange');
  v.show(52, 900);
  v.seeking = true; run.fire('seeking', v);
  v.seeking = false; run.fire('seeked', v);
  v.show(60, 1300);
  v.seen = false; v.show(61, 1350); v.seen = true;
  v.show(64, 1400); v.show(1, 1600); v.show(3, 1700);
  v.total = 3;
  const { video } = await run.end();
  assert.deepEqual(video.streams, [{ decoded: 3, dropped: 0, callbacks: 8, coalesced: 1, submittedFps: 20 }]);
});

test('no estimate from a single callback, an unsupported player or a callback from a superseded run', async () => {
  const v = player(), other = player();
  delete other.requestVideoFrameCallback;
  const run = await scenario(v, other);
  const [stale] = v.pending.values();
  await run.begin();
  stale(0, { presentedFrames: 1, expectedDisplayTime: 1 });
  v.show(50, 999);
  v.total++; other.total++;
  const result = await run.end();
  assert.deepEqual(result.video.streams.map(s => [s.callbacks, s.submittedFps]), [[1, null], [0, null]]);
  assert.equal(v.pending.size, 0);
  assert.equal(summarizeFrames({ gaps: [], long: [] }), null);
});

test('Windows working sets count only the app tree once, even with a cycle and repeat rows', () => {
  const rows = [
    '10 12 2097152 helpers',
    '11 10 1048576 pages',
    '12 11 1048576 helpers',
    '12 11 1048576 helpers',
    '13 11 524288 pages',
    '14 11 524288 pages',
    '15 10 3145728 studioBrowser',
    '16 15 1048576 agents',
    '17 17 99999999 agents',
  ].join('\r\n');
  assert.deepEqual(summarizeTree(10, rows, true), {
    totalMB: 9, processes: 7, byKind: { main: 2, pages: 2, helpers: 1, studioBrowser: 3, agents: 1 },
  });
  assert.throws(() => summarizeTree(18, rows, true), /missing/);
});

test('ps retains KiB units and distinguishes renderer, helper and headless browser', () => {
  const rows = [
    ' 10 1 1024 /Applications/OpenFilm',
    ' 11 10 2048 /Applications/OpenFilm Helper (Renderer)',
    ' 12 10 1024 /Applications/OpenFilm Helper (GPU)',
    ' 13 12 3072 /opt/chrome-headless-shell',
  ];
  assert.deepEqual(summarizeTree(10, rows.join('\n'), false), {
    totalMB: 7, processes: 4, byKind: { main: 1, pages: 2, helpers: 1, studioBrowser: 3 },
  });
});

test('reports keep UI cadence separate from each video submission rate and accept older runs', () => {
  const film = (fps, rates) => ({ film: { fps, video: { dropped: 0, streams: rates.map(submittedFps => ({ submittedFps })) } } });
  const old = { label: 'old', runs: [{ play: { film: { fps: 90, video: { dropped: 1 } } } }] };
  const fresh = { label: 'new', runs: [
    { play: film(120, [29, null]), stream: film(60, [24]) },
    { play: film(120, [30, 25]), stream: film(60, [24]) },
    { play: film(120, [31, 25]), stream: film(60, [24]) },
  ] };
  const both = report(old, fresh);
  assert.match(both, /Play · preview UI refresh \(rAF\) \| 90 fps \| 120 fps/);
  assert.match(both, /Play · video 1 submitted to compositor \| — fps \| 30 fps/);
  assert.match(both, /Play · video 2 submitted to compositor \| — fps \| 25 fps/);
  assert.match(both, /Stream\+play · video 1 submitted to compositor \| — fps \| 24 fps/);
  assert.doesNotMatch(report(old), /submitted to compositor/);
});
