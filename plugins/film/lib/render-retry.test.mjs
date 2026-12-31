// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserMemoryError } from 'openfilm/kernel/browser-memory';
import { FootageDecodeError } from './encoder-wait.mjs';
import { FrameError, GraphicsStuck, PageFrameError } from './host.mjs';
import { failureOf, keepRendering } from './render-retry.mjs';

const CRASHED = new Error('the browser drawing the page closed (it crashed, or the system ended it)');
/* as Playwright throws it */
const NOT_LOADED = Object.assign(new Error('page.goto: Timeout 60000ms exceeded.\nCall log:\n  - navigating to "http://127.0.0.1:4000/film.html", waiting until "load"'), { name: 'TimeoutError' });
const coded = (/** @type {string} */ message, /** @type {string} */ code) => Object.assign(new Error(message), { code });

/**
 * A render of `total` frames whose tries end as `steps` say, each `[frames it finishes, the error that ends it]`, the
 * browsers drawing it `browsers` at most; past the last step it is drawn to its end.
 * @param {[number, Error][]} steps @param {{ browsers?: number, again?: boolean } & Partial<NonNullable<Parameters<typeof keepRendering>[1]>>} [o]
 */
async function drawn(steps, { browsers = 4, again = false, ...how } = {}) {
  let kept = 0, waited = 0;
  /** @type {import('./render-retry.mjs').Start[]} */
  const starts = [];
  /** @type {{ failure: string, memory: boolean, browsers: number, kept: number }[]} */
  const retries = [];
  const result = await keepRendering(async ({ partsOf, ...start }, onKept, onBrowsers) => {
    assert.equal(partsOf, process.pid);
    starts.push(start);
    onBrowsers(Math.min(browsers, start.startWith ?? Infinity));
    onKept(kept);
    const step = steps[starts.length - 1] ?? (again ? steps.at(-1) : undefined);
    if (!step) return 'movie';
    kept += step[0];
    onKept(kept);
    throw step[1];
  }, { wait: async (ms) => { waited += ms; }, onRetry: ({ failure, memory, browsers, kept }) => { retries.push({ failure, memory, browsers, kept }); }, ...how })
    .catch((error) => error);
  return { result, starts, retries, waited };
}

test('what a render failed for: what another try can mend, and what it cannot', () => {
  for (const error of [CRASHED, NOT_LOADED, new Error('page.goto: net::ERR_ABORTED; maybe frame was detached?'), new Error('frame(1.2) did not finish within 60 s'), new BrowserMemoryError(9000),
    new Error('browserType.launch: Target page, context or browser has been closed'), new Error('browserType.launch: spawn UNKNOWN'),
    coded("EBUSY: resource busy or locked, unlink 'drawing-0-30.mp4'", 'EBUSY'), coded('spawn UNKNOWN', 'UNKNOWN'),
    /* graphics that stopped answering (#705): new browsers, another way where there is one */
    new GraphicsStuck('the browser drawing the film did not say which graphics chip draws it in 30 s: its graphics stopped answering')]) {
    assert.equal(failureOf(error), 'passing', error.message);
  }
  for (const message of ['ffmpeg: x264 [error]: malloc of size 4406208 failed', 'ffmpeg: exit 3221225773', 'spawn ENOMEM', 'ffmpeg: Cannot allocate memory']) {
    assert.equal(failureOf(new Error(message)), 'memory', message);
  }
  assert.equal(failureOf(coded('ffmpeg ran out of memory with 4 browsers rendering at once', 'ENCODER_OOM')), 'memory');
  /* a graphics chip's own memory and its sessions are no shortage of the computer's */
  assert.equal(failureOf(new Error('ffmpeg: OpenEncodeSessionEx failed: out of memory (10)')), 'encoder');
  /* nor is a filter ffmpeg would not set up, as 0.6.1 had of a long volume line with 19 GB free */
  assert.equal(failureOf(new Error('ffmpeg: [Parsed_aeval_32 @ 000001ac] Failed to configure output pad on Parsed_aeval_32\r\n[fc#0 @ 000001ac] Error reinitializing filters!\r\n[fc#0 @ 000001ac] Task finished with error code: -12 (Cannot allocate memory)')), 'encoder');
  assert.equal(failureOf(coded('ffmpeg: encoder stopped responding for 60 s', 'ENCODER_STALLED')), 'encoder');
  assert.equal(failureOf(coded('write ENOSPC', 'ENOSPC')), 'disk');
  assert.equal(failureOf(new Error('ffmpeg: av_interleaved_write_frame(): No space left on device')), 'disk');
  assert.equal(failureOf(new PageFrameError('frame(1.2) threw: x is not defined')), 'film');
  assert.equal(failureOf(Object.assign(new FrameError('film.ready failed'), { missingFiles: ['assets/a.mp4'] })), 'film');
  assert.equal(failureOf(new FootageDecodeError('ffmpeg: corrupt input packet')), 'film');
  assert.equal(failureOf(new FrameError('frame(1.2) did not finish within 60 s (the page is still running code: a loop that never ends?)')), 'film');
  /* a video the browser did not have ready in time, a browser not installed, anything not known */
  assert.equal(failureOf(Object.assign(new PageFrameError('frame(3) threw: a video did not load'), { localVideoTimedOut: true })), 'other');
  assert.equal(failureOf(new Error("browserType.launch: Executable doesn't exist at /chromium")), 'other');
  assert.equal(failureOf('stopped'), 'other');
  /* as the process that drew it said it */
  assert.equal(failureOf(Object.assign(new Error('ffmpeg: odd'), { failure: 'passing' })), 'passing');
});

test('a render goes on from what it finished, from the second crash with half the browsers, for as long as it gets further', async () => {
  const crashes = Array.from({ length: 12 }, () => /** @type {[number, Error]} */ ([60, CRASHED]));
  const { result, starts, retries, waited } = await drawn(crashes, { browsers: 5 });
  assert.equal(result, 'movie', 'twelve crashes, each after a part more: never given up');
  assert.deepEqual(starts.map((s) => s.startWith), [undefined, undefined, 2, ...Array(10).fill(1)]);
  assert.deepEqual(starts.slice(0, 8).map((s) => s.growAfterMs), [undefined, undefined, 120_000, 240_000, 480_000, 960_000, 1_920_000, 1_920_000],
    'more browsers later after each failure');
  assert.deepEqual(retries[0], { failure: 'passing', memory: false, browsers: 5, kept: 60 });
  assert.equal(retries.at(-1)?.kept, 720);
  assert.equal(waited, 0, 'it got further: nothing to wait for');
});

test('a page that did not load in time is loaded again, even before anything is kept (#899)', async () => {
  const { result, retries } = await drawn([[0, NOT_LOADED]]);
  assert.equal(result, 'movie');
  assert.deepEqual(retries.map(({ failure, kept }) => ({ failure, kept })), [{ failure: 'passing', kept: 0 }]);
  /* one that never loads is given up */
  assert.equal((await drawn([[0, NOT_LOADED]], { again: true })).result, NOT_LOADED);
});

test('a render drawn in a folder of its own goes on from it, and takes it away in the end (#899)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-apart-'));
  try {
    for (const drawnToItsEnd of [true, false]) {
      const own = join(dir, `.parts-${process.pid}-ab`);
      /** @type {(string | undefined)[]} */
      const given = [];
      const result = await keepRendering(async ({ partsIn }, onKept) => {
        given.push(partsIn);
        mkdirSync(own, { recursive: true });
        onKept(partsIn ? 300 : 0, own);
        if (!partsIn) onKept(300, own);
        /* an error not known: tried again only because something was finished */
        if (given.length < 3 || !drawnToItsEnd) throw new Error('something else');
        return 'movie';
      }, { wait: async () => {} }).catch((error) => error);
      assert.deepEqual(given, [undefined, own, own]);
      assert.equal(existsSync(own), false);
      if (drawnToItsEnd) assert.equal(result, 'movie');
      else assert.equal(result.kept, 0, 'nothing is left for a later render');
    }
    /* the folder it shares with later renders stays */
    const shared = join(dir, '.chunks-ab');
    mkdirSync(shared);
    const stopped = await keepRendering(async (_, onKept) => { onKept(300, shared); throw new PageFrameError('frame(9) threw: x'); }).catch((error) => error);
    assert.equal(stopped.kept, 300);
    assert.ok(existsSync(shared));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a render that gets no further is given up, with what is kept', async () => {
  const nowhere = await drawn([[0, CRASHED]], { again: true });
  assert.equal(nowhere.result, CRASHED);
  assert.equal(nowhere.result.kept, 0);
  assert.equal(nowhere.starts.length, 4);
  assert.equal(nowhere.waited, 7000);

  const stuck = await drawn([[300, CRASHED], [0, new Error('browser has been closed')]], { again: true });
  assert.equal(stuck.starts.length, 5, 'the part it fails at four times over');
  assert.equal(stuck.result.kept, 300);
  assert.equal(stuck.result.message, 'browser has been closed');
  assert.equal(stuck.result.code, undefined);
});

test('what another try cannot mend is told at once', async () => {
  for (const error of [new PageFrameError('frame(9) threw: x is not defined'), coded('write ENOSPC', 'ENOSPC'), new FootageDecodeError('ffmpeg: corrupt input packet')]) {
    const { result, starts } = await drawn([[600, error]]);
    assert.equal(result, error);
    assert.equal(starts.length, 1);
    assert.equal(result.kept, 600);
  }
  /* an encoder that never finished a part here, or an error not known: the caller may have another way */
  for (const error of [new Error('ffmpeg: Unknown encoder'), new Error('window.film with a frame() function did not appear within 10 s')]) {
    assert.equal((await drawn([[0, error]])).starts.length, 1, error.message);
    assert.equal((await drawn([[60, error]])).result, 'movie', `${error.message}: once it worked, it is tried again`);
    assert.equal((await drawn([[60, error], [0, error]], { again: true })).starts.length, 3);
  }
});

test('a program that says it has no memory while there is a lot of it met another limit: its own error is told, and soon', async () => {
  const refused = new Error('ffmpeg: Cannot allocate memory');
  const { result, starts } = await drawn([[60, refused], [0, refused]], { again: true, plenty: () => true });
  assert.equal(result, refused);
  assert.equal(result.code, undefined, 'not said to be short of memory');
  assert.equal(starts.length, 3);
  assert.equal(result.kept, 60);
});

test('short memory is waited for, then tried in all the same', async () => {
  const oom = new Error('ffmpeg: Cannot allocate memory');
  let free = false;
  let asked = 0;
  const back = await drawn([[0, oom]], { browsers: 4, room: () => { asked++; return free || asked > 4; } });
  assert.equal(back.result, 'movie');
  assert.deepEqual(back.starts.at(-1), { startWith: 2, growAfterMs: 60_000 }, 'with half the browsers at once');
  assert.equal(back.waited, 6000, 'as soon as there is room again');

  const never = await drawn([[60, oom], [0, oom]], { again: true, room: () => free });
  assert.equal(never.starts.length, 9);
  assert.equal(never.waited, (5 + 10 + 20 + 40 + 60 * 4) * 1000);
  assert.equal(never.result.code, 'EXPORT_MEMORY_LOW');
  assert.equal(never.result.kept, 60);

  /* a browser that crashed as memory ran short died of it */
  free = true;
  const crashed = await drawn([[0, CRASHED]], { again: true, short: () => true, room: () => free });
  assert.equal(crashed.starts.length, 8);
  assert.equal(crashed.result.code, 'EXPORT_MEMORY_LOW');
  assert.ok(crashed.retries.every((r) => r.memory));
  /* the film's own error did not */
  assert.equal((await drawn([[0, new PageFrameError('frame(9) threw: x')]], { short: () => true })).result.code, undefined);
});

test('a cancelled render is not tried again, nor one cancelled while it waits', async () => {
  const stop = new AbortController();
  let tries = 0;
  await assert.rejects(keepRendering(async () => { tries++; stop.abort(); throw CRASHED; }, { signal: stop.signal }), CRASHED);
  assert.equal(tries, 1);

  const waiting = new AbortController();
  tries = 0;
  await assert.rejects(keepRendering(async () => { tries++; throw CRASHED; }, { signal: waiting.signal, onRetry: () => { setTimeout(() => waiting.abort(), 20); } }), { name: 'AbortError' });
  assert.equal(tries, 1);
});
