import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { filmHtml } from './film-doc.mjs';
import { launch, serve } from './host.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const options = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 };

async function preview(run, { reverse = false, neighbours = [], layers = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'of-scrub-'));
  let site, browser;
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=24:d=2', '-pix_fmt', 'yuv420p', join(dir, 'clip.mp4')]);
    if (layers.length) {
      writeFileSync(join(dir, 'card.html'), '<body><script>window.film={width:160,height:90,duration:1,frame(t){window.last=t}}</script>');
      writeFileSync(join(dir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="32"/></svg>');
    }
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
      { clips: [{ id: 'v', src: 'clip.mp4', time: [0, 2], reverse }] },
      ...neighbours.map((at, i) => ({ clips: [{ id: 'v' + i, src: 'clip.mp4', at, time: [0, 0.25] }] })),
      ...layers.map(clip => ({ clips: [clip] })),
    ] }));
    site = await serve(dir);
    browser = await launch();
    const page = await browser.newPage();
    await page.goto(site.url + '/film.html?film-missing=skip');
    await page.waitForFunction(() => !!window.film);
    await page.evaluate(async () => {
      await window.film.ready;
      const v = document.getElementById('v');
      const { watch } = window.__filmEditor;
      await watch(0.1);
      const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
      window.seeks = [];
      Object.defineProperty(v, 'currentTime', {
        configurable: true,
        get() { return time.get.call(this); },
        set(t) { window.seeks.push(t); time.set.call(this, t); },
      });
      window.picture = () => {
        const frame = new VideoFrame(v);
        try { return frame.timestamp; } finally { frame.close(); }
      };
    });
    return await page.evaluate(run);
  } finally {
    await browser?.close();
    await site?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('dense scrubs show the same pictures as individual seeks and a commit positions the media inside a reused picture', options, async () => {
  const result = await preview(async () => {
    const { watch } = window.__filmEditor;
    const v = document.getElementById('v');
    const times = Array.from({ length: 31 }, (_, i) => 0.2 + i / 120);
    times.push(...times.slice(0, -1).reverse());
    const sweep = async (scrub) => {
      window.seeks.length = 0;
      const frames = [];
      for (const t of times) {
        if (!await watch(t, null, { scrub })) throw new Error('Incomplete draw at ' + t);
        frames.push(window.picture());
      }
      return { frames, seeks: window.seeks.length };
    };
    const committed = await sweep(false);
    const dragged = await sweep(true);
    await watch(0.101);
    window.seeks.length = 0;
    const drag = watch(0.115, null, { scrub: true });
    const seek = watch(0.115);
    await Promise.all([drag, seek]);
    const stopped = { seeks: window.seeks.slice(), time: v.currentTime, nudge: window.filmHost.seekNudge };
    await watch(0.15, null, { scrub: true });
    await window.film.frame(0.1);
    return { committed, dragged, stopped, exact: window.picture() };
  });
  assert.deepEqual(result.dragged.frames, result.committed.frames);
  assert.ok(result.dragged.seeks < result.committed.seeks / 2, JSON.stringify(result));
  assert.deepEqual(result.stopped.seeks, [0.115]);
  assert.ok(Math.abs(result.stopped.time - 0.115 - result.stopped.nudge) < 2e-6);
  assert.ok(Math.abs(result.exact - 1e6 / 12) < 2);
});

test('a pending scrub opens at most two cold layers, discards an obsolete target and leaves the picture alone', options, async () => {
  const result = await preview(async () => {
    const { watch, prepareScrub, stage } = window.__filmEditor;
    const clips = stage.clips();
    const active = () => clips.filter(c => c.awake).map(c => c.id).sort();
    const first = window.picture();
    let memory = 4;
    Object.defineProperty(navigator, 'deviceMemory', { get: () => memory });
    prepareScrub(12.1);
    const limited = active();
    memory = 8;
    prepareScrub(12.1);
    const initial = active();
    prepareScrub(14.1);
    const changed = active();
    const same = first === window.picture();
    const ready = await watch(14.1, null, { scrub: true });
    return { limited, initial, changed, same, ready, shown: clips.filter(c => c.seen).map(c => c.id) };
  }, { neighbours: [12, 12, 12, 14] });
  assert.deepEqual(result.limited, ['v']);
  assert.equal(result.initial.length, 3);
  assert.deepEqual(result.changed, ['v', 'v3']);
  assert.equal(result.same, true);
  assert.equal(result.ready, true);
  assert.deepEqual(result.shown, ['v3']);
});

test('a pending UHD cut keeps the old layer visible until the native seek completes', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const old = stage.clips().find(c => c.id === 'v');
    const next = stage.clips().find(c => c.id === 'v0');
    next.nw = 2160;
    next.nh = 3840;
    const draw = watch(2.12, null, { scrub:true, moving:true });
    const pending = [old.seen, !!next.seen];
    const ready = await draw;
    return [pending, ready, old.seen, next.seen, next.el.readyState >= 2];
  }, { neighbours:[2] });
  assert.deepEqual(result, [[true,false],true,false,true,true]);
});

test('paused scrubs and dense playback keep only a bounded set of cached preview decoders', options, async () => {
  const result = await preview(async () => {
    const { watch, renders, showCachedSeek } = window.__filmEditor;
    const segments = Array.from({ length: 12 }, (_, i) => ({ a: i / 8, b: (i + 1) / 8, src: 'clip.mp4?part=' + i }));
    renders(segments);
    const loaded = () => document.querySelectorAll('body > video[src*="?part="]').length;
    let peak = 0;
    for (const { a } of segments) {
      const t = a + 0.05;
      await showCachedSeek(t, () => true);
      peak = Math.max(peak, loaded());
      await watch(t, null, { scrub: true });
    }
    renders([]);
    renders(segments);
    await watch(0.05, { rate: 1, now: 0.05 });
    const playing = loaded();
    const first = await showCachedSeek(0.05, () => true);
    const visible = document.querySelector('body > video[src$="?part=0"]').style.visibility;
    return { peak, playing, first, visible };
  });
  assert.ok(result.peak > 0 && result.peak <= 4, JSON.stringify(result));
  assert.ok(result.playing >= 2 && result.playing <= 4, JSON.stringify(result));
  assert.equal(result.first, true);
  assert.equal(result.visible, 'visible');
});

test('a newer seek wins if a native 4K drag has not finished', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const next = stage.clips().find(c => c.id === 'v0');
    next.nw = 3840;
    next.nh = 2160;
    const stale = watch(2.12, null, { scrub:true, moving:true });
    const latest = await watch(.67);
    return [await stale, latest, !!next.seen, window.picture()];
  }, { neighbours:[2] });
  assert.deepEqual(result.slice(0,3),[false,true,false]);
  assert.ok(Math.abs(result[3]-666667)<3);
});

test('an approaching cut primes once, reversing drops it, a pause breaks the trend', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const upcoming = stage.clips().find(c => c.id === 'v0');
    Object.defineProperty(navigator, 'deviceMemory', { value: 8 });
    let now = 1000;
    window.filmHost.now = () => now;
    const move = async (t, dt = 16) => {
      now += dt;
      await watch(t, null, { scrub: true, moving: true });
      return [!!upcoming.awake, !!upcoming.seen];
    };
    return [await move(1.7), await move(1.8), await move(1.9), await move(1.8),
      await move(1.7), await move(1.8, 250), await move(1.9)];
  }, { neighbours: [2] });
  assert.deepEqual(result, [[false,false], [false,false], [true,false], [false,false],
    [false,false], [false,false], [false,false]]);
});

test('a long jump to a mixed cut opens the incoming layers only and preserves warm footage for a scrub back', options, async () => {
  const result = await preview(async () => {
    const { watch, prepareSeekPages, stage } = window.__filmEditor;
    const ids = predicate => stage.clips().filter(predicate).map(c => c.id);
    const shown = () => ids(c => c.seen);
    const opening = prepareSeekPages(17);
    const discarded = ids(c => c.id.startsWith('previous') && c.awake);
    await opening;
    await watch(17);
    const atCut = shown();
    const titleTime = document.getElementById('title').contentWindow.last;
    await watch(17.1, { rate: 1, now: 17.1 });
    const speculative = ids(c => c.kind === 'video' && c.id.startsWith('previous') && c.awake);
    await watch(16.75);
    const before = shown();
    await watch(17, null, { scrub: true });
    const warm = ids(c => c.kind === 'video' && c.id.startsWith('previous') && c.awake);
    await window.film.frame(16.75);
    const exactBefore = shown();
    await window.film.frame(17);
    return { discarded, atCut, titleTime, speculative, before, warm, exactBefore, exactCut: shown() };
  }, { layers: [
    { id: 'previousA', src: 'clip.mp4', at: 16, time: [0.25, 1.25] },
    { id: 'previousB', src: 'clip.mp4', at: 16, time: [0.5, 1.5] },
    { id: 'previousTitle', src: 'card.html', at: 16, time: [0, 1] },
    { id: 'across', src: 'clip.mp4', at: 16.5, time: [0, 1] },
    { id: 'incoming', src: 'clip.mp4', at: 17, time: [0.75, 1.75] },
    { id: 'logo', src: 'logo.svg', at: 17, time: [0, 1] },
    { id: 'title', src: 'card.html', at: 17, time: [0, 1] },
  ] });
  assert.deepEqual(result.discarded, []);
  assert.deepEqual(result.speculative, []);
  assert.deepEqual(result.atCut, ['across', 'incoming', 'logo', 'title']);
  assert.equal(result.titleTime, 0);
  assert.deepEqual(result.before, ['previousA', 'previousB', 'previousTitle', 'across']);
  assert.deepEqual(result.warm, ['previousA', 'previousB']);
  assert.deepEqual(result.exactBefore, result.before);
  assert.deepEqual(result.exactCut, result.atCut);
});

test('playback preroll keeps a decoded trim cue after a jump and still corrects a different held picture', options, async () => {
  const result = await preview(async () => {
    const { watch } = window.__filmEditor;
    const v = document.getElementById('next');
    const playBefore = () => watch(8.75, { rate: 1, now: 8.75 });
    await watch(9.5);
    await watch(9);
    const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    const seeks = [];
    Object.defineProperty(v, 'currentTime', {
      configurable: true,
      get() { return time.get.call(this); },
      set(t) { seeks.push(t); time.set.call(this, t); },
    });
    await playBefore();
    const held = seeks.slice();
    await watch(9.5);
    seeks.length = 0;
    await playBefore();
    return { held, corrected: seeks };
  }, { layers: [{ id: 'next', src: 'clip.mp4', at: 9, time: [0.5, 1.5] }] });
  assert.deepEqual(result, { held: [], corrected: [0.5] });
});

test('scrubbing seeks across the effective packet boundary and falls back if the packet duration cannot be read', options, async () => {
  const result = await preview(async () => {
    const { watch } = window.__filmEditor;
    const drag = (t) => watch(t, null, { scrub: true });
    await drag(0.115);
    const inside = window.seeks.length;
    await drag(0.125 - window.filmHost.seekNudge + 0.0000005);
    const boundary = window.seeks.length;
    const original = window.VideoFrame;
    window.VideoFrame = class extends original { get duration() { return null; } };
    await drag(0.132);
    window.VideoFrame = class { constructor() { throw new Error('unreadable'); } };
    await drag(0.145);
    window.VideoFrame = original;
    return { inside, boundary, fallback: window.seeks.slice(-2) };
  });
  assert.deepEqual(result, { inside: 0, boundary: 1, fallback: [0.132, 0.145] });
});

test('reverse playback seeks as each source picture changes and still draws every requested film time', options, async () => {
  const result = await preview(async () => {
    const { watch } = window.__filmEditor;
    const v = document.getElementById('v');
    const sweep = async (play) => {
      window.seeks.length = 0;
      const frames = [];
      for (let i = 0; i <= 24; i++) {
        const t = 0.2 + i / 120;
        await watch(t, play ? { rate: 1, now: t } : null);
        if (v.seeking) await new Promise((done) => v.addEventListener('seeked', done, { once: true }));
        frames.push(window.picture());
      }
      return { frames, seeks: window.seeks.length };
    };
    return { committed: await sweep(false), playing: await sweep(true) };
  }, { reverse: true });
  assert.deepEqual(result.playing.frames, result.committed.frames);
  assert.ok(result.playing.frames[0] > result.playing.frames.at(-1));
  assert.ok(result.playing.seeks < result.committed.seeks / 2, JSON.stringify(result));
});

test('scrubbing within one picture reuses effect pixels while updating layout, masks and effect settings', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const drag = t => watch(t, null, { scrub: true });
    const v = document.getElementById('v');
    v.style.setProperty('--of-cutout', '1');
    v.style.setProperty('--of-cutout-mode', '3');
    v.style.setProperty('--of-cutout-color', '#00ff00');
    const post = Worker.prototype.postMessage;
    let drafts = 0;
    Worker.prototype.postMessage = function (message, ...args) {
      // A changed key color can re-run the shader using an existing worker texture without sending another bitmap.
      if (message.settings && message.policy === 'smooth') drafts++;
      return post.call(this, message, ...args);
    };
    await drag(0.13);
    const first = drafts;
    v.style.clipPath = 'inset(10%)';
    v.style.transform = 'translateX(8px)';
    for (const t of [0.135, 0.14, 0.15, 0.16]) await drag(t);
    const held = drafts;
    const canvas = document.querySelector('canvas[data-film-vision]');
    if (!canvas) throw new Error(stage.vision('v').error || 'Missing preview');
    const follows = ['clip-path', 'transform'].every(k => canvas.style.getPropertyValue(k) === getComputedStyle(v).getPropertyValue(k));
    v.style.setProperty('--of-cutout-color', '#0000ff');
    await drag(0.161);
    const changed = drafts;
    await drag(0.18);
    return { first, held, follows, changed, next: drafts };
  });
  assert.deepEqual(result, { first: 1, held: 1, follows: true, changed: 2, next: 3 });
});

test('preview reserves the next cut, budgets by decoded dimensions and recovers after playback pressure', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const v = document.getElementById('v');
    const clips = stage.clips();
    let now = 1000, memory = 32, scale = 1;
    window.filmHost.now = () => now;
    Object.defineProperty(navigator, 'deviceMemory', { get: () => memory });
    for (const c of clips) {
      c.nw = 3840; c.nh = 2160;
      Object.defineProperty(c.el, 'videoWidth', { get: () => c.nw / scale });
      Object.defineProperty(c.el, 'videoHeight', { get: () => c.nh / scale });
    }
    const held = () => clips.filter(c => c.el.hasAttribute('src')).map(c => c.id);
    const play = async (t) => { await watch(t, { rate: 1, now: t }); return held(); };
    v.getVideoPlaybackQuality = () => ({ totalVideoFrames: 20, droppedVideoFrames: 0 });
    const warm = await play(0.1);
    await v.play();
    await play(0.11);
    now += 1100;
    v.getVideoPlaybackQuality = () => ({ totalVideoFrames: 44, droppedVideoFrames: 5 });
    await play(0.12);
    const pressure = await play(0.13);
    now += 6000;
    const recovered = await play(0.14);
    memory = 8;
    const limited = await play(0.15);
    scale = 2;
    const proxies = await play(0.16);
    scale = 1;
    memory = 4;
    await watch(3.1, null, { scrub: true });
    const visible = clips.filter(c => c.seen && c.el.readyState >= 2).map(c => c.id);
    return { warm, pressure, recovered, limited, proxies, visible };
  }, { neighbours: [2, 2.25, 2.5, 2.75, 3, 3, 3, 3, 3, 3, 3.25] });
  assert.equal(result.warm.length, 12);
  assert.deepEqual(result.pressure, ['v', 'v0']);
  assert.deepEqual(result.recovered, result.warm);
  assert.deepEqual(result.limited, ['v', 'v0', 'v1', 'v2']);
  assert.deepEqual(result.proxies, result.warm);
  assert.deepEqual(result.visible, ['v4', 'v5', 'v6', 'v7', 'v8', 'v9']);
});
