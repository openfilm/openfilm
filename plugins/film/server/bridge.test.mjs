import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const BRIDGE = readFileSync(new URL('./bridge.js', import.meta.url), 'utf8');
const EDITOR = 'http://127.0.0.1:4792';

/**
 * The bridge in a film page of its own: the film's draws held until let go, and what it says to the editor. Its clock
 * and its screen's refreshes are the test's: `refresh(ms)` moves the clock on and runs the frame callbacks waiting.
 * `alone`: a web page on its own (the media pane's viewer), with no timeline in it: its own frame(t) draws.
 * `duration` null: a page without one. `unplayed`: the videos its timeline could not play before the bridge listened.
 * `broken`: a page whose script stopped before it set window.film. `fire(type, event)`: the page's window has an event.
 * `behindWait`: the bridge's BEHIND_WAIT_MS, shorter for a test.
 */
function filmPage({ alone = false, duration = 10, unplayed = [], broken = false, behindWait = null } = {}) {
  const listeners = new Map();
  const said = [];
  const drawn = [];
  let now = 5000;
  let frames = new Map();
  let ids = 0;
  /* each draw waits until the test lets it go; `exact`: the film's own frame (an export's), not the editor's watch;
     `scrub`: asked as a drag's moment (the pages not open left out) */
  const held = (t, play = null, exact = false, how = undefined) => new Promise((done) => drawn.push({ t, play, done, exact, scrub: Boolean(how?.scrub) }));
  const window = {
    addEventListener: (type, fn) => listeners.set(type, fn),
    ...(broken ? {} : { film: { ...(duration == null ? {} : { duration }), width: 320, height: 180, ready: Promise.resolve(), frame: (t) => held(t, null, true) } }),
    ...(alone ? {} : { __filmEditor: { watch: (t, play = null, how = undefined) => held(t, play, false, how), update: async () => true, unplayed: () => unplayed } }),
  };
  const parent = { postMessage: (m) => said.push(m) };
  const performance = { now: () => now, timeOrigin: 1_700_000_000_000 };
  const requestAnimationFrame = (fn) => { frames.set(++ids, fn); return ids; };
  const cancelAnimationFrame = (id) => frames.delete(id);
  const document = { readyState: 'loading' };
  const warned = [];
  const console = { warn: (...args) => warned.push(args) };
  const source = behindWait == null ? BRIDGE : BRIDGE.replace(/const BEHIND_WAIT_MS = [\d_]+;/, `const BEHIND_WAIT_MS = ${behindWait};`);
  runInNewContext(source.replaceAll('__EDITOR__', JSON.stringify(EDITOR)), { window, document, console, parent, location: { origin: 'http://localhost:4793' }, setTimeout, clearTimeout, Promise, performance, requestAnimationFrame, cancelAnimationFrame });
  const fire = (type, event = {}) => {
    if (type === 'load') document.readyState = 'complete';
    listeners.get(type)?.(event);
  };
  const send = (data) => listeners.get('message')({ origin: EDITOR, data: { source: 'openfilm-studio', ...data } });
  const settle = () => new Promise((r) => setTimeout(r, 10));
  /** The screen refreshes `ms` from now: the frame callbacks waiting run, then the draws they start settle. */
  const refresh = async (ms = 1000 / 60) => {
    now += ms;
    const due = [...frames.values()];
    frames = new Map();
    for (const fn of due) fn(now);
    await settle();
  };
  return { send, said, drawn, settle, refresh, clock: () => now, window, fire, warned };
}

test('an error of the page\'s own once the film is up is not the film failing: the picture it draws stays', async () => {
  /* said as the film failing, the editor kept the version before on screen for it, as if the change was taken back */
  const page = filmPage();
  page.fire('load');
  await page.settle();
  page.fire('error', { error: new Error('a font it asked for did not come') });
  page.fire('unhandledrejection', { reason: new Error('a promise nobody waited on') });
  await page.settle();
  assert.equal(page.said.filter((m) => m.type === 'error').length, 0);
  assert.equal(page.warned.length, 2);
});

test('a page whose script stopped before the film was set says why, a moment after it loaded', async () => {
  const page = filmPage({ broken: true });
  page.fire('error', { error: new Error('film is not defined') });
  page.fire('load');
  await page.settle();
  assert.equal(page.said.filter((m) => m.type === 'error').length, 0, 'a module that awaits something may set it yet');
  await new Promise((r) => setTimeout(r, 1100));
  assert.deepEqual(page.said.filter((m) => m.type === 'error').map((m) => m.message), ['film is not defined']);
  /* the bridge looks for window.film until it comes: given one, the test's page stops looking */
  page.window.film = { width: 1, height: 1, ready: Promise.resolve(), frame: async () => {} };
  await page.settle();
});

test('a page opened after ready sends just its span without reading the whole timeline again', async () => {
  const page = filmPage();
  await page.settle();
  page.window.__filmSpans = () => { throw new Error('re-read unrelated clips'); };
  const span = { id: 'card', src: 'card.html', at: 0, end: 1, native: 4 };
  page.window.__filmEditor.learned(span);
  const update = page.said.find((m) => m.type === 'spans');
  assert.equal(update.span, span);
  assert.equal(update.spans, undefined);
});

test('playing a long film batches page metadata until pause, without delaying warnings or re-reading clips', async () => {
  const page = filmPage();
  await page.settle();
  page.window.__filmSpans = () => { throw new Error('re-read unrelated clips'); };
  const editor = page.window.__filmEditor;
  const pages = Array.from({ length: 456 }, (_, i) => ({ id: String(i), src: i + '.html', at: i, end: i + 1, native: 4 }));
  page.send({ type: 'play', t: 0, at: page.clock(), rate: 1, fps: 24 });
  for (const span of pages) editor.learned(span);
  const updates = () => page.said.filter((m) => m.type === 'spans');
  assert.equal(updates().length, 0);
  const missing = { ...pages[0], missingScript: 'gone.js' };
  editor.learned(missing);
  assert.deepEqual(updates().map((m) => m.span), [missing]);
  page.send({ type: 'seek', t: 4, seq: 1 });
  await page.settle();
  page.drawn[0].done();
  assert.equal(updates().length, 2);
  assert.deepEqual([...updates()[1].changes], pages.slice(1));
});

test('an edit while playing supersedes any pending page metadata', async () => {
  const page = filmPage();
  await page.settle();
  const span = { id: 'title', src: 'title.html', at: 0, end: 1, native: 4 };
  page.send({ type: 'play', t: 0, at: page.clock(), rate: 1, fps: 24 });
  page.window.__filmEditor.learned(span);
  const edited = { ...span, at: 2, end: 3 };
  page.window.__filmSpans = () => [edited];
  await page.send({ type: 'update', film: {}, seq: 1 });
  page.send({ type: 'seek', t: 2, seq: 2 });
  await page.settle();
  page.drawn[0].done();
  assert.equal(page.said.find((m) => m.type === 'updated').spans[0], edited);
  assert.equal(page.said.some((m) => m.type === 'spans'), false);
});

test('a video the timeline could not play is told to the editor, those from before the bridge listened too', async () => {
  const page = filmPage({ unplayed: ['media/a.mov'] });
  await page.settle();
  page.window.__filmEditor.undecoded('media/b.mp4');
  assert.deepEqual(page.said.filter((m) => m.type === 'undecoded').map((m) => m.src), ['media/a.mov', 'media/b.mp4']);
});

test('a pending background redraw cannot hold a drag or release behind the previous picture', async () => {
  for (const scrub of [true, false]) {
    const page = filmPage();
    await page.settle();
    page.window.__filmEditor.redraw();
    await page.refresh();
    assert.deepEqual(page.drawn.map(d => d.t), [0]);
    page.send({ type: 'seek', t: 2, seq: 1, scrub });
    await page.settle();
    assert.deepEqual(page.drawn.map(d => [d.t, d.scrub]), [[0, false], [2, scrub]]);
    page.drawn[1].done(true);
    page.drawn[0].done(false);
    await page.settle();
    assert.deepEqual(page.said.filter(m => m.type === 'seeked').map(m => [m.seq, m.drawn]), [[1, true]]);
  }
});

test('only waiting scrubs can pre-open the new cut, the committed seek still interrupts', async () => {
  const page = filmPage();
  await page.settle();
  const ahead = [];
  page.window.__filmEditor.prepareScrub = t => ahead.push(t);
  page.send({ type: 'seek', t: 2, seq: 1, scrub: true });
  await page.settle();
  page.send({ type: 'seek', t: 5, seq: 2, scrub: true });
  page.send({ type: 'seek', t: 7, seq: 3, scrub: true });
  await page.settle();
  assert.deepEqual(ahead, [5,7]);
  assert.deepEqual(page.drawn.map(d => d.t), [2]);
  page.send({ type: 'seek', t: 9, seq: 4 });
  await page.settle();
  assert.deepEqual(page.drawn.map(d => d.t), [2,9]);
  assert.deepEqual(ahead, [5,7]);
  for (const d of page.drawn) d.done();
});

test('release during load drops a drag that never reached the decoder and draws the whole latest frame', async () => {
  for (const end of [2, 4]) {
    const page = filmPage();
    let open;
    page.window.film.ready = new Promise(done => { open = done; });
    page.window.__filmEditor.seekingNative = () => true;
    page.send({ type: 'seek', t: 2, seq: 1, scrub: true });
    await page.settle();
    page.send({ type: 'seek', t: 7, seq: 2, scrub: true });
    page.send({ type: 'seek', t: end, seq: 3 });
    open();
    await page.settle();
    assert.deepEqual(page.drawn.map(d => [d.t, d.scrub]), [[end, false]]);
    assert.equal(page.said.some(m => m.type === 'seeked'), false);
    page.drawn[0].done(true);
    await page.settle();
    assert.deepEqual(page.said.filter(m => m.type === 'seeked').map(m => [m.seq, m.drawn]), [[3, true]]);
  }
});

test('release during scrub startup still waits for the committed chapter', async () => {
  const page = filmPage();
  await page.settle();
  const opened = Promise.withResolvers();
  page.window.__filmEditor.prepareSeekPages = t => t === 4 ? opened.promise : null;
  page.send({ type: 'seek', t: 2, seq: 1, scrub: true });
  page.send({ type: 'seek', t: 4, seq: 2 });
  await page.settle();
  assert.deepEqual(page.drawn, []);
  opened.resolve();
  await page.settle();
  assert.deepEqual(page.drawn.map(d => [d.t, d.scrub]), [[4, false]]);
  page.drawn[0].done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type === 'seeked').map(m => [m.seq, m.drawn]), [[2, true]]);
});

test('releasing on the in-flight native target keeps its decode and still requires a whole committed draw', async () => {
  const page = filmPage();
  await page.settle();
  const editor = page.window.__filmEditor;
  let decoding = true;
  editor.seekingNative = () => decoding;
  editor.needsPlayerCue = () => true;
  page.send({ type: 'seek', t: 2, seq: 1, scrub: true });
  await page.settle();
  page.send({ type: 'seek', t: 4, seq: 2, scrub: true });
  page.send({ type: 'seek', t: 2, seq: 3 });
  await page.settle();
  assert.deepEqual(page.drawn.map(d => d.t), [2], 'starting another watch would invalidate the native decode');
  decoding = false;
  page.drawn[0].done('partial');
  await page.settle();
  assert.deepEqual(page.drawn.map(d => [d.t, d.scrub]), [[2, true], [2, false]]);
  assert.equal(page.said.some(m => m.type === 'seeked'), false);
  page.drawn[1].done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type === 'seeked').map(m => [m.seq, m.seekSeq, m.drawn, m.playerCue]), [[3, 3, true, true]]);
});

test('a moment drawn once more by itself says again whether Play has to wait for the players', async () => {
  const page = filmPage();
  await page.settle();
  const editor = page.window.__filmEditor;
  let parked = false;
  editor.needsPlayerCue = () => parked;
  const said = () => page.said.splice(0).filter((m) => /^seek/.test(m.type)).map((m) => [m.type, m.seekSeq, m.drawn, m.playerCue]);
  page.send({ type: 'seek', t: 2, seq: 1 });
  await page.settle();
  editor.redrawn(2);
  assert.deepEqual(said(), [], 'nothing of it is drawn yet');
  page.drawn[0].done(true);
  await page.settle();
  assert.deepEqual(said(), [['seeked', 1, true, undefined]]);
  parked = true;
  editor.redrawn(2);
  assert.deepEqual(said(), [['seek-ready', 1, undefined, true]]);
  page.send({ type: 'seek', t: 4, seq: 2 });
  await page.settle();
  editor.redrawn(2);
  editor.redrawn(4);
  assert.deepEqual(said(), [], 'another moment is asked for');
  page.drawn[1].done(true);
  await page.settle();
  said();
  page.send({ type: 'play', t: 4, at: page.clock(), rate: 1, fps: 30 });
  editor.redrawn(4);
  assert.deepEqual(said(), [], 'the film plays');
});

test('a new release at a different time preempts a native draw even after a same-time release', async () => {
  const page = filmPage();
  await page.settle();
  page.window.__filmEditor.seekingNative = () => true;
  page.send({ type: 'seek', t: 2, seq: 1, scrub: true });
  await page.settle();
  page.send({ type: 'seek', t: 2, seq: 2 });
  await page.settle();
  page.send({ type: 'seek', t: 2.001, seq: 3 });
  await page.settle();
  assert.deepEqual(page.drawn.map(d => d.t), [2, 2.001]);
  for (const d of page.drawn) d.done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type === 'seeked').map(m => m.seq), [3]);
});

test('a same-time release interrupts a scrub waiting on other work once native decoding ends', async () => {
  const page = filmPage();
  await page.settle();
  let decoding = true;
  page.window.__filmEditor.seekingNative = () => decoding;
  page.send({ type: 'seek', t: 2, seq: 1, scrub: true });
  await page.settle();
  decoding = false;
  page.send({ type: 'seek', t: 2, seq: 2 });
  await page.settle();
  assert.deepEqual(page.drawn.map(d => [d.t, d.scrub]), [[2, true], [2, false]]);
  for (const d of page.drawn) d.done(true);
});

test('an edit invalidates an in-flight native screen even at the same release time', async () => {
  const page = filmPage();
  await page.settle();
  page.window.__filmEditor.seekingNative = () => true;
  page.send({ type: 'seek', t: 2, seq: 1, scrub: true });
  await page.settle();
  await page.send({ type: 'update', film: {}, seq: 2 });
  page.send({ type: 'seek', t: 2, seq: 3 });
  await page.settle();
  assert.deepEqual(page.drawn.map(d => [d.t, d.scrub]), [[2, true], [2, false]]);
  for (const d of page.drawn) d.done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type === 'seeked').map(m => [m.seq, m.drew]), [[3, 2]]);
});

test('a stuck native decode cannot hold a release past the frame deadline or acknowledge it late', async () => {
  const page = filmPage();
  await page.settle();
  page.window.__filmEditor.seekingNative = () => true;
  page.send({ type: 'seek', t: 2, seq: 1, scrub: true });
  await page.settle();
  page.send({ type: 'seek', t: 2, seq: 2 });
  await new Promise(done => setTimeout(done, 1100));
  assert.deepEqual(page.drawn.map(d => [d.t, d.scrub]), [[2, true], [2, false]]);
  page.drawn[1].done(true);
  page.drawn[0].done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type.startsWith('seek')).map(m => [m.seq, m.drawn]), [[2, true]]);
});

test('a native seek spanning the scrub timeout keeps only the latest pending position', async () => {
  const page = filmPage();
  await page.settle();
  page.window.__filmEditor.seekingNative = () => true;
  for (const t of [2, 4, 6]) {
    page.send({ type: 'seek', t, seq: t, scrub: true });
    await page.settle();
  }
  await new Promise(done => setTimeout(done, 155));
  assert.deepEqual(page.drawn.map(d => d.t), [2]);
  page.drawn[0].done();
  await page.settle();
  assert.deepEqual(page.drawn.map(d => d.t), [2,6]);
  page.drawn[1].done();
});

test('play intent belongs only to the exact current seek and does not start playback', async () => {
  const page = filmPage();
  await page.settle();
  let calls = 0;
  page.window.__filmEditor.prioritizePlayback = () => { calls++; };
  page.send({ type: 'seek', t: 5, seq: 10, scrub: true });
  await page.settle();
  page.send({ type: 'play-intent', seq: 10 });
  page.send({ type: 'seek', t: 4, seq: 11 });
  await page.settle();
  page.send({ type: 'play-intent', seq: 10 });
  assert.equal(calls, 0);
  page.send({ type: 'play-intent', seq: 11 });
  assert.equal(calls, 1);
  assert.deepEqual(page.drawn.map(d => d.t), [5, 4]);
  for (const d of page.drawn) d.done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type === 'seeked').map(m => m.seq), [11]);
});

test('a redirectable reverse scrub supersedes the old drawing without acknowledging it late', async () => {
  const page = filmPage();
  await page.settle();
  page.window.__filmEditor.seekingNative = () => true;
  page.window.__filmEditor.redirectScrub = t => t < 5;
  for (const [seq, t] of [5, 6, 4].entries()) {
    page.send({ type: 'seek', t, seq: seq + 1, scrub: true });
    await page.settle();
  }
  assert.deepEqual(page.drawn.map(d => d.t), [5, 4]);
  page.drawn[1].done(true);
  page.drawn[0].done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type === 'seeked').map(m => m.seq), [3]);
});

function holdDecode(promise, covers = () => true) {
  return (_t, reconsider) => {
    let pending = true;
    const ready = () => { pending = false; reconsider(); };
    promise.then(ready, ready);
    return (t) => pending && covers(t);
  };
}

test('a slow video seek coalesces a drag only until decode, and obsolete draws never answer', async () => {
  const page = filmPage();
  await page.settle();
  const decoder = Promise.withResolvers();
  const checks = [];
  page.window.__filmEditor.pendingScrub = (t, check) => { checks.push(t); return t === 2 ? holdDecode(decoder.promise)(t, check) : null; };
  for (const t of [2, 4, 6]) {
    page.send({ type: 'seek', t, seq: t, scrub: true });
    await page.settle();
  }
  await new Promise(done => setTimeout(done, 155));
  assert.deepEqual(checks, [2]);
  assert.deepEqual(page.drawn.map(d => d.t), [2]);
  page.send({ type: 'seek', t: 7, seq: 7, scrub: true });
  decoder.resolve();
  await page.settle();
  assert.deepEqual(page.drawn.map(d => d.t), [2, 7]);
  // A stalled page or effect on its own still yields at the short deadline.
  page.send({ type: 'seek', t: 8, seq: 8, scrub: true });
  await new Promise(done => setTimeout(done, 155));
  assert.deepEqual(page.drawn.map(d => d.t), [2, 7, 8]);
  for (const d of page.drawn) d.done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type.startsWith('seek')).map(m => [m.seq, m.drawn]), [[8, true]]);
});

test('a drag slower than the short deadline still lets the active decoder reach a picture', async () => {
  const page = filmPage();
  await page.settle();
  const decoder = Promise.withResolvers();
  page.window.__filmEditor.pendingScrub = holdDecode(decoder.promise);
  page.send({ type: 'seek', t: 1, seq: 1, scrub: true });
  await new Promise(done => setTimeout(done, 160));
  page.send({ type: 'seek', t: 2, seq: 2, scrub: true });
  await page.settle();
  assert.deepEqual(page.drawn.map(d => d.t), [1]);
  decoder.resolve();
  await page.settle();
  assert.deepEqual(page.drawn.map(d => d.t), [1, 2]);
  for (const d of page.drawn) d.done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type.startsWith('seek')).map(m => [m.seq, m.drawn]), [[2, true]]);
});

test('a late cut leaves the previous decoder immediately, even if it is still seeking', async () => {
  const page = filmPage();
  await page.settle();
  const decoder = Promise.withResolvers();
  page.window.__filmEditor.pendingScrub = holdDecode(decoder.promise, t => t < 3);
  page.send({ type: 'seek', t: 1, seq: 1, scrub: true });
  await page.settle();
  page.send({ type: 'seek', t: 2, seq: 2, scrub: true });
  await new Promise(done => setTimeout(done, 160));
  assert.deepEqual(page.drawn.map(d => d.t), [1]);
  page.send({ type: 'seek', t: 3, seq: 3, scrub: true });
  await page.settle();
  assert.deepEqual(page.drawn.map(d => d.t), [1, 3]);
  decoder.resolve();
  for (const d of page.drawn) d.done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type.startsWith('seek')).map(m => [m.seq, m.drawn]), [[3, true]]);
});

test('releasing the playhead preempts an unfinished video seek and discards pending moves', async () => {
  const page = filmPage();
  await page.settle();
  const decoder = Promise.withResolvers();
  page.window.__filmEditor.pendingScrub = holdDecode(decoder.promise);
  page.send({ type: 'seek', t: 1, seq: 1, scrub: true });
  await page.settle();
  page.send({ type: 'seek', t: 2, seq: 2, scrub: true });
  await new Promise(done => setTimeout(done, 155));
  page.send({ type: 'seek', t: 3, seq: 3 });
  await page.settle();
  assert.deepEqual(page.drawn.map(d => [d.t, d.scrub]), [[1, true], [3, false]]);
  decoder.resolve();
  for (const d of page.drawn) d.done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type.startsWith('seek')).map(m => [m.seq, m.drawn]), [[3, true]]);
});

test('a stuck video seek still yields to the latest pointer at the frame deadline', async () => {
  const page = filmPage();
  await page.settle();
  page.window.__filmEditor.pendingScrub = holdDecode(new Promise(() => {}));
  page.send({ type: 'seek', t: 1, seq: 1, scrub: true });
  await page.settle();
  page.send({ type: 'seek', t: 2, seq: 2, scrub: true });
  await new Promise(done => setTimeout(done, 1050));
  assert.deepEqual(page.drawn.map(d => d.t), [1, 2]);
  for (const d of page.drawn) d.done(true);
  await page.settle();
  assert.deepEqual(page.said.filter(m => m.type.startsWith('seek')).map(m => [m.seq, m.drawn]), [[2, true]]);
});

test('scrubbing through cold pages draws each moment at once without loading them, until the final position is chosen', async () => {
  const page = filmPage();
  await page.settle();
  const prepared = [];
  page.window.__filmEditor.canScrub = (t) => t === 2;
  page.window.__filmEditor.prepareSeekPages = (t) => { prepared.push(t); return null; };
  page.send({ type: 'seek', t: 6, seq: 1, scrub: true });
  page.send({ type: 'seek', t: 7, seq: 2, scrub: true });
  await page.settle();
  /* the drag's first moment is drawn as a drag's (what is there, its pages not opened); the one after waits for it */
  assert.deepEqual(prepared, []);
  assert.deepEqual(page.drawn.map((d) => [d.t, d.scrub]), [[6, true]]);
  page.drawn[0].done();
  await page.settle();
  assert.deepEqual(page.drawn.map((d) => [d.t, d.scrub]), [[6, true], [7, true]]);
  /* the position chosen: its pages are opened, and it is drawn whole without waiting for the drag's frame */
  page.send({ type: 'seek', t: 2, seq: 3 });
  await page.settle();
  assert.deepEqual(prepared, [2]);
  assert.deepEqual(page.drawn.map((d) => [d.t, d.scrub]), [[6, true], [7, true], [2, false]]);
  page.drawn[2].done();
  await page.settle();
  assert.deepEqual(page.said.filter((m) => m.type === 'seeked').map((m) => m.seq), [3]);
});

test('a drag that rests on a cold page has it opened there, and the moment drawn whole', async () => {
  const page = filmPage();
  await page.settle();
  const prepared = [];
  page.window.__filmEditor.canScrub = () => false;
  page.window.__filmEditor.prepareSeekPages = (t) => { prepared.push(t); return null; };
  page.send({ type: 'seek', t: 6, seq: 1, scrub: true });
  await page.settle();
  page.drawn[0].done();
  await page.settle();
  assert.deepEqual(prepared, [], 'not while the drag may still be moving');
  await new Promise((r) => setTimeout(r, 160));
  assert.deepEqual(prepared, [6]);
  assert.deepEqual(page.drawn.map((d) => [d.t, d.scrub]), [[6, true], [6, false]]);
  page.drawn[1].done();
  await page.settle();
  /* a drag that moved on before it rested opens nothing there */
  page.send({ type: 'seek', t: 7, seq: 2, scrub: true });
  await page.settle();
  page.send({ type: 'seek', t: 8, seq: 3, scrub: true });
  page.drawn[2].done();
  await page.settle();
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(prepared, [6]);
});

test('a drag\'s frame with a page left out does not keep a render of the moment from showing; a whole frame does', async () => {
  const page = filmPage();
  await page.settle();
  const lookups = [];
  /* a render has this stretch: the editor says the drag cannot be drawn whole, and looks the moment up in it */
  page.window.__filmEditor.canScrub = () => false;
  page.window.__filmEditor.showCachedSeek = (t, isCurrent) => new Promise((resolve) => lookups.push({ t, isCurrent, resolve }));
  page.send({ type: 'seek', t: 4, seq: 1, scrub: true });
  await page.settle();
  assert.deepEqual(lookups.map((l) => l.t), [4]);
  /* drawn at once without its page: said drawn, and the render may still take its place */
  page.drawn[0].done('partial');
  await page.settle();
  assert.equal(page.said.some((m) => m.type === 'seeked' && m.seq === 1 && m.drawn === true && m.partial === true), true);
  assert.equal(lookups[0].isCurrent(), true, 'the render of the moment is still wanted');
  /* the next moment drawn whole (its pages were open): no older picture goes over it */
  page.send({ type: 'seek', t: 5, seq: 2, scrub: true });
  await page.settle();
  page.drawn[1].done(true);
  await page.settle();
  assert.equal(lookups[1].isCurrent(), false);
  assert.equal(page.said.some((m) => m.type === 'seeked' && m.seq === 2 && m.drawn && !m.partial), true);
});

test('a drag can draw its own frame while a superseded playback frame is still pending', async () => {
  const page = filmPage();
  await page.settle();
  page.send({ type: 'play', t: 0, at: page.clock(), rate: 1, fps: 30 });
  await page.refresh();
  assert.equal(page.drawn.length, 1);
  assert.ok(page.drawn[0].play);
  page.send({ type: 'seek', t: 5, seq: 1, scrub: true });
  await page.settle();
  assert.equal(page.drawn.at(-1).t, 5);
  page.drawn.at(-1).done();
  page.drawn[0].done();
  await page.settle();
  assert.deepEqual(page.said.filter((m) => m.type === 'seeked').map((m) => [m.t, m.drawn]), [[5, true]]);
});

test('playback starts on the next refresh when a cached still answered a slow live seek', async () => {
  const page = filmPage();
  await page.settle();
  page.window.__filmEditor.showCachedSeek = async () => true;
  page.send({ type: 'seek', t: 2, seq: 1 });
  await new Promise((resolve) => setTimeout(resolve, 160));
  assert.equal(page.said.find((m) => m.type === 'seeked')?.drawn, true);
  page.send({ type: 'play', t: 2, at: page.clock(), rate: 1, fps: 24 });
  await page.settle();
  await page.refresh();
  assert.equal(page.drawn.length, 2);
  assert.ok(page.drawn[1].play);
  page.drawn[0].done();
  page.drawn[1].done();
  await page.settle();
  assert.equal(page.said.filter((m) => m.type === 'seeked').length, 1);
});

test('playback starts on the next refresh while a drag still waits for its native picture', async () => {
  const page = filmPage();
  await page.settle();
  page.window.__filmEditor.seekingNative = () => true;
  page.send({ type: 'seek', t: 2, seq: 1, scrub: true });
  await page.settle();
  assert.deepEqual(page.drawn.map((d) => [d.t, d.scrub]), [[2, true]]);
  /* Play is no release of the drag at its own moment: nothing says which frame it keeps */
  page.send({ type: 'play', t: 2, at: page.clock(), rate: 1, fps: 30 });
  await page.settle();
  await page.refresh();
  assert.equal(page.drawn.length, 2);
  assert.ok(page.drawn[1].play);
  for (const d of page.drawn) d.done(true);
  await page.settle();
  assert.equal(page.said.some((m) => m.type === 'seeked'), false, 'the drag\'s picture came after Play');
});

test('a pending redraw of a still after an image loads also yields to playback', async () => {
  const page = filmPage();
  await page.settle();
  page.window.__filmEditor.redraw();
  await page.refresh();
  assert.equal(page.drawn[0].play, null);
  page.send({ type: 'play', t: 0, at: page.clock(), rate: 1, fps: 24 });
  await page.settle();
  await page.refresh();
  assert.ok(page.drawn[1].play);
  page.drawn[0].done();
  page.drawn[1].done();
});

test('a cold clip that leaves the old picture on screen counts toward the preview cache on each missed refresh', async () => {
  const page = filmPage();
  await page.settle();
  page.send({ type: 'play', t: 0, at: page.clock(), rate: 1, fps: 24 });
  for (let i = 0; i < 6; i++) {
    await page.refresh();
    page.drawn.at(-1).done(false);
    await page.settle();
  }
  assert.ok(page.drawn.length < 6, 'some refreshes shared a film frame');
  page.send({ type: 'seek', t: 1, seq: 1 });
  await page.settle();
  page.drawn.at(-1).done();
  const report = page.said.find((m) => m.type === 'played');
  assert.equal(report.frames, 6);
  assert.equal(report.drawn, 0);
  assert.equal(report.late, 6);
  assert.deepEqual([...report.spans[0]], [0, 6, 6]);
});

test('clock corrections reuse the current picture and detail checks follow drawn frames, not refreshes', async () => {
  const page = filmPage();
  await page.settle();
  const anchor = { type: 'play', t: 0, at: page.clock(), rate: 1, fps: 24 };
  let checks = 0;
  page.window.__filmEditor.needsDetailedPreview = (budget) => {
    assert.equal(budget, 1000 / 24);
    return ++checks === 2;
  };
  page.send(anchor);
  for (let i = 0; i < 20; i++) {
    await page.refresh(1000 / 120);
    page.send({ ...anchor, at: anchor.at + i / 10 });
    page.drawn.at(-1).done();
    await page.settle();
  }
  const ts = page.drawn.map((d) => d.t);
  assert.deepEqual(ts, [...new Set(ts)], 'no duplicate draws on a correction');
  assert.equal(checks, 2, 'one check per new frame until this half second is marked');
  page.send({ type: 'seek', t: 1, seq: 1 });
  await page.settle();
  page.drawn.at(-1).done();
  const report = page.said.find((m) => m.type === 'played');
  assert.equal(report.frames, 20);
  assert.equal(report.drawn, ts.length, 'a correction during the draw keeps its statistics');
  assert.deepEqual(Array.from(report.detailSpans, (span) => [...span]), [[0, 0.5]]);
});

test('playback statistics count completed frames and report the current playback source', async () => {
  const page = filmPage();
  let rendered = true;
  page.window.__filmEditor.rendering = () => rendered;
  await page.settle();
  page.send({ type: 'play', t: 0, at: page.clock(), rate: 1, fps: 30 });
  await page.refresh();
  page.drawn.at(-1).done(true);
  await page.settle();
  await page.refresh(40);
  page.drawn.at(-1).done(false);
  await page.settle();
  rendered = false;
  await page.refresh(1000);
  const live = page.said.find((message) => message.type === 'played');
  assert.equal(live.drawn, 1);
  assert.ok(live.late > 0);
  assert.equal(live.rendered, false);

  page.drawn.at(-1).done(true);
  await page.settle();
  rendered = true;
  await page.refresh();
  page.drawn.at(-1).done(true);
  await page.settle();
  await page.refresh(1000);
  assert.equal(page.said.filter((message) => message.type === 'played').at(-1).rendered, true);
  page.drawn.at(-1).done(true);
  page.send({ type: 'pause' });
});

test('a terminal still-frame failure is reported separately from a slow seek', async () => {
  const page = filmPage();
  await page.settle();
  page.send({ type: 'seek', t: 3, seq: 1 });
  await page.settle();
  page.drawn[0].done(false);
  await page.settle();
  assert.deepEqual(page.said.filter((m) => m.type === 'seeked').map((m) => [m.t, m.seekSeq, m.drawn, m.terminal]), [[3, 1, false, true]]);
});

test('a cached frame can answer a cold seek but cannot answer a superseded seek', async () => {
  const page = filmPage();
  await page.settle();
  const cold = new Promise(() => {});
  const lookups = [];
  page.window.__filmEditor.prepareSeekPages = (t) => t > 2 ? cold : null;
  page.window.__filmEditor.showCachedSeek = (t, isCurrent) => new Promise((resolve) => lookups.push({ t, isCurrent, resolve }));
  page.send({ type: 'seek', t: 7, seq: 1 });
  page.send({ type: 'seek', t: 6, seq: 2 });
  assert.equal(lookups[0].isCurrent(), false);
  assert.equal(lookups[1].isCurrent(), true);
  lookups[0].resolve(true);
  lookups[1].resolve(true);
  await page.settle();
  assert.deepEqual(page.said.filter((m) => m.type === 'seeked').map((m) => [m.t, m.seekSeq, m.drawn]), [[6, 2, true]]);
  page.send({ type: 'seek', t: 2, seq: 3 });
  await page.settle();
  page.drawn[0].done();
  await page.settle();
});

test('an edit changed in place while the first moment is still drawing is drawn at that moment, not at 0 s', async () => {
  const page = filmPage();
  await page.settle();
  page.send({ type: 'seek', t: 5, seq: 1 });
  await page.settle();
  assert.deepEqual(page.drawn.map((d) => d.t), [5]);
  /* the film changes while 5 s is drawing */
  await page.send({ type: 'update', film: {}, seq: 2 });
  await page.settle();
  page.drawn[0].done();
  await page.settle();
  assert.deepEqual(page.drawn.map((d) => d.t), [5, 5], 'drawn again where the playhead is');
  page.drawn[1].done();
  await page.settle();
  assert.deepEqual(page.said.filter((m) => m.type === 'seeked').map((m) => m.t), [5, 5]);
});

test('edits that come one after another while a moment is drawing: the draw that shows them says so under the last edit\'s seq', async () => {
  const page = filmPage();
  await page.settle();
  page.send({ type: 'seek', t: 2, seq: 1, behind: true });
  await page.settle();
  /* two edits while 2 s is still drawing: the first queues a draw, the second finds it waiting */
  await page.send({ type: 'update', film: {}, seq: 2 });
  await page.settle();
  await page.send({ type: 'update', film: {}, seq: 3 });
  await page.settle();
  page.drawn[0].done();
  await page.settle();
  page.drawn[1].done();
  await page.settle();
  assert.deepEqual(page.said.filter((m) => m.type === 'seeked').map((m) => [m.t, m.seq]), [[2, 1], [2, 3]]);
});

test('a load of the film behind the picture shown says its first moment is drawn only once it is, however long that takes', async () => {
  const page = filmPage();
  await page.settle();
  /* behind: the editor swaps it in at its first picture; a video's file still loading must not make that black */
  page.send({ type: 'seek', t: 3, seq: 1, behind: true });
  await new Promise((r) => setTimeout(r, 1300));
  assert.deepEqual(page.said.filter((m) => m.type === 'seeked'), [], 'not let go after the second a shown frame is given');
  /* drawn whole, as an exact frame is (its videos on screen, its pages drawn), not as a watcher's moment, which does
     not wait for them: swapped in that way it came up white, then without its pages */
  assert.equal(page.drawn[0].exact, true);
  page.drawn[0].done();
  await page.settle();
  assert.deepEqual(page.said.filter((m) => m.type === 'seeked').map((m) => m.t), [3]);
  /* shown: a moment that does not come within a second is let go, so one stuck video cannot stop the picture */
  page.send({ type: 'seek', t: 4, seq: 2 });
  await new Promise((r) => setTimeout(r, 1300));
  assert.deepEqual(page.said.filter((m) => m.type === 'seeked').map((m) => m.t), [3, 4]);
  assert.equal(page.drawn[1].exact, false, 'shown, a moment is drawn for the person watching');
});

test('a load behind the picture of a page out of sight waits while nothing is drawn, and is shown once the page draws again', async () => {
  /* the desktop app's tab behind the one in front draws nothing: its film's first frame neither (a video coming on
     waits for the page to draw it). Counted on the clock, its load failed after 35 s, "did not draw its first frame in
     time", and the tab came back to the version before under "this change could not be drawn" */
  const page = filmPage({ behindWait: 300 });
  await page.settle();
  page.send({ type: 'seek', t: 3, seq: 1, behind: true, publish: true });
  await new Promise((r) => setTimeout(r, 1100));
  assert.deepEqual(page.said.filter((m) => m.type === 'error' || m.type === 'seeked'), [], 'out of sight, no time passed for it');
  /* in sight again: the page draws, and its first frame comes */
  await page.refresh();
  page.drawn[0].done();
  await page.settle();
  assert.deepEqual(page.said.filter((m) => m.type === 'seeked').map((m) => [m.t, m.drawn]), [[3, true]]);
  assert.deepEqual(page.said.filter((m) => m.type === 'error'), []);
});

test('a load behind the picture whose first frame never comes while the page draws fails once it has been drawn that long', async () => {
  const page = filmPage({ behindWait: 300 });
  await page.settle();
  page.send({ type: 'seek', t: 3, seq: 1, behind: true, publish: true });
  for (let i = 0; i < 12 && !page.said.some((m) => m.type === 'error'); i++) {
    await page.refresh();
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.deepEqual(page.said.filter((m) => m.type === 'error').map((m) => m.message), ['The new film did not draw its first frame in time.']);
});

test('a load shown over the one it replaces says when it is on screen: two refreshes on', async () => {
  const page = filmPage();
  await page.settle();
  page.send({ type: 'shown' });
  await page.refresh();
  assert.deepEqual(page.said.filter((m) => m.type === 'painted'), [], 'the first refresh draws it');
  await page.refresh();
  assert.deepEqual(page.said.filter((m) => m.type === 'painted').map((m) => m.type), ['painted']);
});

test('a cued preview starts rolling at the audio start, even if the first refresh is much earlier', async () => {
  const page = filmPage();
  await page.settle();
  const at = page.clock() + 100;
  page.send({ type: 'play', t: 2, at, rate: 1, fps: 30 });
  for (const ms of [16, 32, 32, 19]) await page.refresh(ms);
  assert.equal(page.drawn.length, 0, 'a play draw would start the video before the sound');
  await page.refresh(1);
  assert.equal(page.drawn.length, 1);
  assert.equal(page.drawn[0].t, 2);
  assert.equal(page.drawn[0].play.now, 2);
  page.drawn[0].done();
  await page.settle();
  await page.refresh(34);
  assert.ok(page.drawn[1].t > 2);
  page.drawn[1].done();
});

test('a paused seek cancels a preview that is waiting for audio', async () => {
  const page = filmPage();
  await page.settle();
  page.send({ type: 'play', t: 2, at: page.clock() + 100, rate: 1, fps: 30 });
  await page.refresh(20);
  page.send({ type: 'seek', t: 7, seq: 1 });
  await page.settle();
  assert.deepEqual(page.drawn.map(d => [d.t, d.play]), [[7, null]]);
  page.drawn[0].done();
  await page.refresh(120);
  assert.equal(page.drawn.length, 1);
});

test('playing, the film draws its own frames from the line it was given, each frame of its rate once, a refresh ahead', async () => {
  const page = filmPage();
  await page.settle();
  /* film second 2 at the page's 5000 ms, at 1x, a 30 fps film, on a 60 Hz screen */
  page.send({ type: 'play', t: 2, at: page.clock(), rate: 1, fps: 30 });
  for (let i = 0; i < 6; i++) {
    await page.refresh();
    page.drawn.at(-1)?.done();
  }
  await page.settle();
  const ts = page.drawn.map((d) => Math.round(d.t * 30));
  assert.deepEqual(ts, [...new Set(ts)], 'no frame drawn twice');
  assert.ok(ts.every((f, i) => i === 0 || f === ts[i - 1] + 1), `one frame after another: ${ts}`);
  /* each frame is where the film will be as it reaches the screen; its videos keep to where it is now */
  const last = page.drawn.at(-1);
  assert.ok(last.play && last.play.rate === 1 && last.play.now < last.t + 1 / 30 && last.play.now > 2, JSON.stringify(last.play));
  /* a still moment stops it: no frame after it */
  page.send({ type: 'seek', t: 7, seq: 1 });
  await page.settle();
  page.drawn.at(-1).done();
  const before = page.drawn.length;
  await page.refresh();
  await page.refresh();
  assert.equal(page.drawn.length, before);
  assert.equal(page.drawn.at(-1).t, 7);
  assert.equal(page.drawn.at(-1).play, null);
});

test('a 30 Hz live surface holds its frame grid through callback jitter and catches up after a stall', async () => {
  const page = filmPage();
  await page.settle();
  const at = page.clock(), period = 1000 / 30;
  page.send({ type: 'play', t: 0, at, rate: 1, fps: 30 });
  for (const jitter of [0,0,0,-.4,.4,-.3,.3,-.6,.6]) {
    await page.refresh(period + jitter);
    page.drawn.at(-1)?.done();
    await page.settle();
  }
  await page.settle();
  const shown = page.drawn.map(d => Math.round(d.t * 30));
  assert.deepEqual(shown.slice(-7), [4,5,6,7,8,9,10]);
  await page.refresh(period * 4);
  const last = page.drawn.at(-1);
  assert.ok(last.t >= (page.clock() - at) / 1000 - 1e-6);
  last.done();
  await page.settle();
  page.send({ type: 'seek', t: 1, seq: 1 });
  await page.settle();
  page.drawn.at(-1).done();
  assert.ok(page.said.some(m => m.type === 'played' && m.late >= 2));
});

test('a clock correction keeps the frame grid a 30 Hz live surface is locked to', async () => {
  const page = filmPage();
  await page.settle();
  const at = page.clock(), period = 1000 / 30;
  const anchor = { type: 'play', t: 0, at, rate: 1, fps: 30 };
  page.send(anchor);
  for (const jitter of [0,0,0,-.4,.4,-.3,.3,-.6,.6]) {
    await page.refresh(period + jitter);
    page.drawn.at(-1)?.done();
    /* the sound's clock read again, a hair away from the last time */
    page.send({ ...anchor, at: at + jitter / 100 });
    await page.settle();
  }
  assert.deepEqual(page.drawn.map((d) => Math.round(d.t * 30)).slice(-7), [4,5,6,7,8,9,10]);
  page.send({ type: 'seek', t: 1, seq: 1 });
  await page.settle();
  page.drawn.at(-1).done();
});

test('playing, a frame still drawing when the screen refreshes is let finish, and the next one drawn is where the film is then', async () => {
  const page = filmPage();
  await page.settle();
  page.send({ type: 'play', t: 0, at: page.clock(), rate: 1, fps: 60 });
  await page.refresh();
  assert.equal(page.drawn.length, 1);
  /* four refreshes while the first frame draws: nothing queued behind it */
  for (let i = 0; i < 4; i++) await page.refresh();
  assert.equal(page.drawn.length, 1);
  page.drawn[0].done();
  await page.settle();
  await page.refresh();
  assert.equal(page.drawn.length, 2);
  assert.ok(page.drawn[1].t - page.drawn[0].t > 4 / 60, 'the frames between were dropped, not drawn late');
  /* the editor hears how it went: frames the screen got late */
  page.drawn[1].done();
  await page.settle();
  page.send({ type: 'seek', t: 1, seq: 1 });
  await page.settle();
  const played = page.said.filter((m) => m.type === 'played');
  assert.ok(played.length && played.reduce((n, m) => n + m.late, 0) >= 3, JSON.stringify(played));
});

test('the film\'s clock is read with a ping, and an edit while playing is drawn by the next frame, not as a still', async () => {
  const page = filmPage();
  await page.settle();
  page.send({ type: 'clock', ping: 123 });
  assert.deepEqual(page.said.filter((m) => m.type === 'clock').map((m) => ({ ...m })), [{ source: 'openfilm-film', type: 'clock', ping: 123, now: page.clock() }]);
  assert.equal(page.said.find((m) => m.type === 'ready').origin, 1_700_000_000_000, 'where its clock starts, said as it is ready');
  page.send({ type: 'play', t: 1, at: page.clock(), rate: 1, fps: 30 });
  await page.refresh();
  page.drawn[0].done();
  await page.settle();
  await page.send({ type: 'update', film: {}, seq: 2 });
  await page.settle();
  assert.ok(page.drawn.every((d) => d.play), 'no still moment drawn for it');
  await page.refresh();
  assert.equal(page.drawn.length, 2, 'the next frame is drawn, the film as it is now');
});

test('a web page on its own plays from the line too, drawn by its own frame(t): each frame of the rate once, never past its end, until a seek', async () => {
  /* 0.2 s long at 30 fps: its frames up to the last one before its end */
  const page = filmPage({ alone: true, duration: 0.2 });
  await page.settle();
  page.send({ type: 'play', t: 0, at: page.clock(), rate: 1, fps: 30 });
  for (let i = 0; i < 20; i++) {
    await page.refresh();
    page.drawn.at(-1)?.done();
  }
  await page.settle();
  assert.deepEqual(page.drawn.map((d) => Math.round(d.t * 30)), [1, 2, 3, 4, 5], 'a refresh ahead, each frame once, none past its end');
  assert.ok(page.drawn.every((d) => Math.abs(d.t * 30 - Math.round(d.t * 30)) < 1e-6), 'on the frame grid');
  /* a still moment stops it: drawn, and no frame after it */
  page.send({ type: 'seek', t: 0.1, seq: 1 });
  await page.settle();
  page.drawn.at(-1).done();
  await page.settle();
  await page.refresh();
  await page.refresh();
  assert.deepEqual(page.drawn.slice(5).map((d) => d.t), [0.1]);
  assert.deepEqual(page.said.filter((m) => m.type === 'seeked').map((m) => m.t), [0.1]);

  /* a page without a duration has no end of its own: it plays on until the viewer stops it */
  const endless = filmPage({ alone: true, duration: null });
  await endless.settle();
  endless.send({ type: 'play', t: 0, at: endless.clock(), rate: 1, fps: 30 });
  for (let i = 0; i < 20; i++) {
    await endless.refresh();
    endless.drawn.at(-1)?.done();
  }
  await endless.settle();
  assert.equal(Math.round(endless.drawn.at(-1).t * 30), 10, 'a third of a second in, a refresh ahead');
});

test('a film loaded behind the picture is waited for longer than the film waits for a page\'s pictures and fonts, or a video', () => {
  /* the film settles one that never comes (a page drawn without it, a video named in its error); waited for less, a
     blocked web font failed the update first, "did not draw its first frame in time", and Export was refused */
  const ms = (text, name) => Number(new RegExp(`const ${name} = ([\\d_]+);`).exec(text)?.[1].replaceAll('_', ''));
  const timeline = readFileSync(new URL('../lib/timeline.mjs', import.meta.url), 'utf8');
  const behind = ms(BRIDGE, 'BEHIND_WAIT_MS');
  assert.ok(behind > ms(timeline, 'PAGE_LOAD_MS') && behind > ms(timeline, 'LOAD_MS'), `${behind} ms`);
});

test('a clock-driven group can spend a spare refresh on just one missed position', async () => {
  for (const recover of [false, true]) {
    const page = filmPage();
    await page.settle();
    const at = page.clock();
    page.window.__filmEditor.canRecoverFrame = (from, to) => recover;
    page.send({ type: 'play', t: 0, at, rate: 1, fps: 30 });
    for (const ms of [1, 10, 10, 10, 10, 10, 10, 70, 10, 10, 10, 10, 10]) {
      await page.refresh(ms);
      page.drawn.at(-1)?.done();
      await page.settle();
    }
    const frames = page.drawn.map(d => Math.round(d.t * 30));
    assert.deepEqual(frames.slice(0, 5), recover ? [0,1,2,3,4] : [0,1,2,4,5]);
    assert.equal(frames.at(-1), 5);
    assert.equal(new Set(frames).size, frames.length);
    // A long gap must catch up at once even on an eligible camera group.
    await page.refresh(120);
    assert.ok(page.drawn.at(-1).t >= (page.clock() - at) / 1000 - 1/30);
    page.drawn.at(-1).done();
    await page.settle();
  }
});
