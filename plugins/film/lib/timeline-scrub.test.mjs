import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { filmHtml } from './film-doc.mjs';
import { launch, serve } from './host.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const options = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 };

/* The preview's module with a camera put on a surface of its own by window.surface(clip), as the HEVC preview does on
   Windows: the picture is on another element, and the clip's own has given up its file (hevc-preview.mjs). */
const SURFACES = `
import * as own from './hevc-preview.mjs?own';
export * from './hevc-preview.mjs?own';
const on = new Map();
window.left = [];
window.surface = (c) => {
  const el = document.createElement('canvas');
  c.el.after(el);
  c.el.removeAttribute('src');
  c.el.load();
  on.set(c, el);
};
window.stills = 0;
export const pointerClock = { ...own.pointerClock, reset() { window.stills++; own.pointerClock.reset(); } };
export const playerMisses = (c, want) => Boolean(window.missing?.(c.id, want));
export const indexing = () => window.reading;
export const previewSurface = (c) => on.get(c) ?? own.previewSurface(c);
export const parked = (c) => on.has(c) || own.parked(c);
export const showPreview = (c, park) => on.has(c) || own.showPreview(c, park);
/* a group's last picture, over its cameras while window.kept: what is on under it as it goes */
window.settled = [];
/* the camera whose player has shown nothing since its surface went, by its id */
export const outdated = (c) => window.outdated === c.id && (c.el.seeking || c.el.readyState < 2);
export const previewKept = () => Boolean(window.kept);
export const settlePreviews = (one, now) => {
  if (!window.kept) return;
  window.kept = false;
  window.atOnce = Boolean(now);
  window.settled.push(window.__filmEditor.stage.clips().flatMap((c) => ((one ? c === one : c.seen) ? [c.id] : [])).join(' '));
};
/* an exact frame: what is in sight as nothing is kept any more, and whether it has its picture */
export const clearKept = () => {
  if (!window.kept) return;
  window.kept = false;
  window.cleared = window.__filmEditor.stage.clips().flatMap((c) => (c.seen ? [[c.id, c.el.readyState >= 2 && !c.el.seeking]] : []));
};
/* window.cameras: every video is a camera, and what the preview is asked for is noted: its cameras, those said to be
   shown, and the pictures that have a say in how they are drawn; window.share, which pictures may be shown on the way */
window.asked = [];
export const previewable = (c) => Boolean(window.cameras) || own.previewable(c);
export const rollingAvc = () => window.rollingGroup || own.rollingAvc();
export const seekPreviews = (targets, current, nudge, moving, share, says) => {
  const ids = (list) => list.map((c) => c.id).join(' '), cameras = [...targets.keys()];
  window.share = share;
  if (window.cameras) window.asked.push([ids(cameras), ids(cameras.filter((c) => c.shown)), ids(window.__filmEditor.stage.clips().filter((c) => says.has(c.el)))]);
  return own.seekPreviews(targets, current, nudge, moving, share, says);
};
export const rollPreviews = (choose) => ([...on.keys()].every((c) => choose(c) != null) ? new Set(on.keys()) : undefined);
export function leavePreview(c) {
  if (!on.has(c)) return own.leavePreview(c);
  on.get(c).remove();
  on.delete(c);
  window.left.push(c.id);
  if (c.awake) c.el.src = c.row.src;
}`;

const LOGO = { id: 'logo', src: 'logo.svg', at: 1.5, time: [0, 0.4] };

async function preview(run, { reverse = false, style = '', neighbours = [], layers = [], over = [], cuts = [], captions = '', surfaces = false, args = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'of-scrub-'));
  let site, browser;
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=24:d=2', '-pix_fmt', 'yuv420p', join(dir, 'clip.mp4')]);
    if (layers.length || over.length) {
      writeFileSync(join(dir, 'card.html'), '<body><script>window.film={width:160,height:90,duration:1,frame(t){window.last=t}}</script>');
      writeFileSync(join(dir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="32"/></svg>');
    }
    const film = { stage: { w: 160, h: 90 }, tracks: [
      ...over.map((clip) => ({ clips: [clip] })),
      { clips: [{ id: 'v', src: 'clip.mp4', time: [0, 2], ...(reverse && { reverse }), ...(style && { style }) }, ...cuts.map((at, i) => ({ id: 'n' + i, src: 'clip.mp4', at, time: [0.5, 1] }))] },
      ...neighbours.map((at, i) => ({ clips: [{ id: 'v' + i, src: 'clip.mp4', at, time: [0, 0.25] }] })),
      ...layers.map(clip => ({ clips: [clip] })),
      ...(captions ? [{ clips: [], captions: { src: 'captions/en.vtt', kind: 'captions' } }] : []),
    ] };
    if (captions) {
      mkdirSync(join(dir, 'captions'));
      writeFileSync(join(dir, 'captions/en.vtt'), 'WEBVTT\n\n' + captions);
    }
    writeFileSync(join(dir, 'film.html'), filmHtml(film));
    site = await serve(dir);
    browser = await launch();
    const page = await browser.newPage();
    if (surfaces) await page.route(/\/hevc-preview\.mjs$/, (route) => route.fulfill({ contentType: 'text/javascript', body: SURFACES }));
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
      /* a drag goes on while the shot it has left has its two refreshes */
      window.later = async () => { for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); };
      window.picture = () => {
        const frame = new VideoFrame(v);
        try { return frame.timestamp; } finally { frame.close(); }
      };
    });
    return await page.evaluate(run, args ?? film);
  } finally {
    await browser?.close();
    await site?.close();
    /* Windows lets go of a film's video a moment after the browser is closed */
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

test('repeated steps let a UHD seek land and coalesce to the latest request, without delaying proxies', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const clip = stage.clips().find(c => c.id === 'v');
    const v = clip.el;
    const time = Object.getOwnPropertyDescriptor(v, 'currentTime');
    const interrupted = [];
    let issued;
    Object.defineProperty(v, 'currentTime', { ...time, set(t) {
      if (this.seeking) interrupted.push(t);
      time.set.call(this, t);
      issued.resolve();
    } });
    clip.nw = 3840;
    clip.nh = 2160;
    let scale = 1;
    Object.defineProperty(v, 'videoWidth', { get: () => clip.nw / scale });
    Object.defineProperty(v, 'videoHeight', { get: () => clip.nh / scale });
    async function steps() {
      interrupted.length = 0;
      window.seeks.length = 0;
      issued = Promise.withResolvers();
      const first = watch(0.25);
      await issued.promise;
      const done = await Promise.all([first, watch(0.5), watch(0.75)]);
      return { interrupted: interrupted.length, total: window.seeks.length, last: done.at(-1), picture: window.picture() };
    }
    const uhd = await steps();
    scale = 3;
    const proxy = await steps();
    return { uhd, proxy };
  });
  assert.equal(result.uhd.interrupted, 0);
  assert.equal(result.uhd.total, 2);
  assert.ok(result.proxy.interrupted > 0, JSON.stringify(result));
  assert.ok(result.uhd.last && result.proxy.last);
  assert.equal(result.uhd.picture, result.proxy.picture);
  assert.equal(result.uhd.picture, 750000);
});

test('a moving scrub can join its UHD decode without issuing another seek or holding a proxy', options, async () => {
  const result = await preview(async () => {
    const { watch, pendingScrub, stage } = window.__filmEditor;
    const v = stage.clips().find(c => c.id === 'v').el;
    const time = Object.getOwnPropertyDescriptor(v, 'currentTime');
    let issued, scale = 1;
    Object.defineProperty(v, 'videoWidth', { get: () => 3840 / scale });
    Object.defineProperty(v, 'videoHeight', { get: () => 2160 / scale });
    Object.defineProperty(v, 'currentTime', { ...time, set(t) { time.set.call(this, t); issued.resolve(); } });
    const seek = async t => {
      issued = Promise.withResolvers();
      const draw = watch(t, null, { scrub: true, moving: true });
      await issued.promise;
      let checked = 0;
      const changed = () => { checked++; };
      const active = pendingScrub(t, changed);
      const stale = pendingScrub(t + 0.1, changed);
      const holds = Boolean(active?.(t + 0.1));
      const cut = Boolean(active?.(stage.clips().find(c => c.id === 'v').pictureEnd));
      await draw;
      return [holds, cut, Boolean(stale), Boolean(active?.(t)), checked, window.picture()];
    };
    const uhd = await seek(0.5);
    scale = 3;
    return [uhd, await seek(0.75), window.seeks];
  });
  assert.deepEqual(result, [[true, false, false, false, 1, 500000], [false, false, false, false, 0, 750000], [0.5, 0.75]]);
});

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

test('a warm cut keeps its previous visit hidden while a scrub and its release seek the new picture', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const [old, next] = ['v', 'n0'].map(id => stage.clips().find(c => c.id === id));
    await watch(2.4);
    await watch(1.6);
    const how = { scrub: true, moving: true };
    const drag = watch(2.1, null, how);
    const release = watch(2.1);
    const pending = [old.seen, next.seen, next.el.style.visibility];
    const ready = await Promise.all([drag, release]);
    const frame = new VideoFrame(next.el);
    const presented = [old.seen, next.seen, Math.round(frame.timestamp * 24 / 1e6)];
    frame.close();
    await watch(1.6);
    const stale = watch(2.3, null, how);
    const back = watch(1.7);
    await Promise.all([stale, back]);
    await window.later();
    return { pending, ready, presented, after: [old.seen, next.seen] };
  }, { cuts: [2] });
  assert.deepEqual(result, { pending: [true, false, 'hidden'], ready: [false, true], presented: [false, true, 14], after: [true, false] });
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
    const drawn = [old.seen, next.seen, next.el.readyState >= 2];
    await window.later();
    return [pending, ready, drawn, old.seen, next.seen];
  }, { neighbours:[2] });
  assert.deepEqual(result, [[true,false],true,[true,true,true],false,true]);
});

test('a shot on a surface of its own stays through a cut until the next one is drawn, dragged or played', options, async () => {
  const dragged = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const [old, next] = ['v', 'v0'].map((id) => stage.clips().find((c) => c.id === id));
    const state = () => [old.seen, Boolean(old.awake), window.left.length, Boolean(next.seen)];
    next.nw = 3840;
    next.nh = 2160;
    window.surface(old);
    const draw = watch(2.12, null, { scrub: true, moving: true });
    const crossing = state();
    return { crossing, ready: await draw, after: state() };
  }, { neighbours: [2], surfaces: true });
  /* its element holds no file, which is no reason to take it for one still loading */
  assert.deepEqual(dragged, { crossing: [true, true, 0, false], ready: true, after: [false, true, 1, true] });
  const played = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const [old, next] = ['v', 'v0'].map((id) => stage.clips().find((c) => c.id === id));
    const state = () => [old.seen, Boolean(old.awake), window.left.length, Boolean(next.seen)];
    const play = (t) => watch(t, { rate: 1, now: t });
    window.surface(old);
    await play(1.5);
    const before = state();
    const ready = await play(2.02);
    const crossing = state();
    for (let i = 0; i < 300 && !next.seen; i++) { await new Promise((r) => setTimeout(r, 10)); await play(2.1); }
    return { before, ready, crossing, after: state(), file: old.el.hasAttribute('src') };
  }, { neighbours: [2], surfaces: true });
  /* and once the next one is there, the shot left does not load its file again beside it */
  assert.deepEqual(played, { before: [true, true, 0, false], ready: false, crossing: [true, true, 0, false],
    after: [false, false, 1, true], file: false });
});

test('a shot still seeking as a drag crosses a cut stays in sight until the next one is drawn', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const [old, next] = ['v', 'v0'].map((id) => stage.clips().find((c) => c.id === id));
    const drag = (t) => watch(t, null, { scrub: true, moving: true });
    await drag(0.5);
    for (let i = 0; i < 100 && old.presented == null; i++) await new Promise((r) => setTimeout(r, 10));
    void drag(1.5);
    const seeking = old.el.readyState < 2;
    const draw = drag(2.12);
    const crossing = [old.seen, Boolean(old.awake), old.el.hasAttribute('src')];
    await draw;
    /* the next moment is asked for at once */
    const on = drag(2.16);
    const left = [old.seen, old.el.hasAttribute('src')];
    await on;
    await window.later();
    return { seeking, crossing, left, after: [old.seen, next.seen] };
  }, { neighbours: [2] });
  assert.deepEqual(result, { seeking: true, crossing: [true, true, true], left: [true, true], after: [false, true] });
});

test('a picture kept over the cameras goes once every video under it is drawn, a page or not', options, async () => {
  const result = await preview(async () => {
    const { watch } = window.__filmEditor;
    const v = document.getElementById('v');
    const drag = (t) => watch(t, null, { scrub: true, moving: true });
    const over = async (work) => {
      window.kept = true;
      window.settled = [];
      const drawn = work(), then = window.settled.length;
      await drawn;
      return [then, ...window.settled];
    };
    const crossing = await over(() => drag(2.12));
    const back = await over(() => drag(0.5));
    const played = await over(() => watch(0.65, { rate: 1, now: 0.65 }));
    /* a camera already in sight whose file is being read again: a seek of the preview's failed as Play was pressed.
       One that has had its own picture since holds up nothing as it seeks. */
    window.outdated = 'v';
    v.load();
    const loading = await over(() => watch(0.7, { rate: 1, now: 0.7 }));
    while (v.seeking || v.readyState < 2) await new Promise((r) => setTimeout(r, 10));
    const loaded = await over(() => watch(0.75, { rate: 1, now: 0.75 }));
    window.outdated = null;
    v.currentTime = 1.6;
    const seeking = [v.readyState < 2, ...await over(() => watch(0.8, { rate: 1, now: 0.8 }))];
    /* a page that takes its time holds up no video */
    await watch(1.1);
    const card = document.getElementById('card').contentWindow.film, frame = card.frame, slow = Promise.withResolvers();
    card.frame = (t) => slow.promise.then(() => frame.call(card, t));
    let whole = false;
    const page = await over(() => {
      void watch(1.2).then(() => (whole = true));
      return new Promise((r) => setTimeout(r, 300));
    });
    const early = !whole;
    slow.resolve();
    return { crossing, back, played, loading, loaded, seeking, page, early };
  }, { neighbours: [2], layers: [{ id: 'card', src: 'card.html', at: 1, time: [0, 0.5] }], surfaces: true });
  /* the shot left goes with the frame, a moment later */
  assert.deepEqual(result, {
    crossing: [0, 'v v0'], back: [0, 'v v0'], played: [0, 'v'], loading: [0], loaded: [0, 'v'], seeking: [true, 0, 'v'], page: [0, 'v card'], early: true,
  });
});

test('a shot going off keeps what is drawn around it until the next one is there', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const old = stage.clips().find((c) => c.id === 'v');
    await watch(0.5);
    const bars = document.querySelector('canvas[data-film-fill="v"]');
    const state = () => [old.el.style.visibility, bars.style.visibility];
    const before = state();
    const draw = watch(2.12, null, { scrub: true, moving: true });
    const crossing = state();
    await draw;
    await window.later();
    return { before, crossing, after: state() };
  }, { style: 'left: 0; width: 80px; object-fit: contain; --of-fill: blur', neighbours: [2] });
  assert.deepEqual(result, { before: ['visible', 'visible'], crossing: ['visible', 'visible'], after: ['hidden', 'hidden'] });
});

test('what is drawn around a still goes with it, whatever takes it out of sight', options, async () => {
  const result = await preview(async (film) => {
    const { watch, stage, update } = window.__filmEditor;
    const [pic, next] = ['pic', 'v0'].map((id) => stage.clips().find((c) => c.id === id));
    await pic.el.decode();
    await watch(0.5);
    const bars = document.querySelector('canvas[data-film-fill="pic"]');
    const state = () => [pic.el.style.visibility, bars.style.visibility];
    const before = state();
    /* an edit as the film plays past its end, the next shot not there yet */
    Object.defineProperty(next.el, 'readyState', { configurable: true, get: () => 1 });
    await watch(2.12, { rate: 1, now: 2.12 });
    const playing = state();
    delete next.el.readyState;
    film.tracks.at(-1).clips[0].style += '; opacity: 0.9';
    const inPlace = await update(film);
    return { before, playing, inPlace, edited: state() };
  }, { neighbours: [2], layers: [{ id: 'pic', src: 'logo.svg', at: 0, time: [0, 2], style: 'left: 0; width: 80px; object-fit: contain; --of-fill: blur' }] });
  assert.deepEqual(result, { before: ['visible', 'visible'], playing: ['visible', 'visible'], inPlace: true, edited: ['hidden', 'hidden'] });
});

test('an effect finished once its shot is off leaves it there until the next one is', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const [old, next] = ['v', 'v0'].map((id) => stage.clips().find((c) => c.id === id));
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const play = (t) => watch(t, { rate: 1, now: t });
    const frames = () => stage.vision('v').frames;
    await watch(1.8);
    while (stage.vision('v').refining || !frames()) await pause(10);
    /* the effect of the last frame before the cut is still being worked out as the film crosses it */
    const real = window.createImageBitmap;
    let go;
    const held = new Promise((r) => { go = r; });
    window.createImageBitmap = async (...given) => { const picture = await real(...given); await held; return picture; };
    Object.defineProperty(next.el, 'readyState', { configurable: true, get: () => 1 });
    await play(1.9);
    const before = frames();
    const ready = await play(2.02);
    go();
    for (let i = 0; i < 200 && frames() === before; i++) await pause(10);
    const finished = frames() > before;
    const crossing = [old.seen, document.querySelector('canvas[data-film-vision="v"]').style.visibility];
    delete next.el.readyState;
    for (let i = 0; i < 300 && old.seen; i++) { await pause(10); await play(2.05); }
    return { ready, finished, crossing, after: [old.seen, document.querySelector('canvas[data-film-vision="v"]').style.visibility, next.seen] };
  }, { style: '--of-cutout: 1; --of-cutout-mode: 3; --of-cutout-color: #00ff00', neighbours: [2] });
  assert.deepEqual(result, { ready: false, finished: true, crossing: [true, 'visible'], after: [false, 'hidden', true] });
});

test('a shot stays two refreshes after the one that takes its place is shown, and lets it be drawn', options, async () => {
  const both = /^(1 [-1] )*(0\.999 1 ){2,}(- 1 )+$/, atOnce = /^((0\.5|1) [-1] )*(- [-1] )+$/;
  for (const [name, shots, expected] of [
    ['the next one lies under it', { neighbours: [2] }, both],
    ['the next one lies over it', { cuts: [2] }, both],
    ['it lay over one that goes on', { neighbours: [1.9] }, both],
    /* the two would add up */
    ['others show through it', { neighbours: [2], style: 'opacity: .5' }, atOnce],
    /* a layer after the shot is on a track under it: what lies over all of a video keeps the screen from having it */
    ['a still goes that lay over all of a shot that goes on', { over: [LOGO] }, /^(1 1 )*(0\.999 1 ){2,}(- 1 )+$/],
    ['a small one goes, which never hid the shot', { over: [{ ...LOGO, box: { x: 8, y: 8, w: 32, h: 32 } }] }, /^(1 1 )*(- 1 )+$/],
    ['one goes that lay under it', { layers: [LOGO] }, /^(1 1 )*(1 - )+$/],
  ]) for (const how of [{ scrub: true, moving: true }, null]) {
    const { said, seen, drawn, after } = await preview(async ({ how, to }) => {
      const { watch, stage } = window.__filmEditor;
      const state = () => stage.clips().slice(0, 2).map(({ el }) => {
        const { visibility, opacity } = getComputedStyle(el);
        return visibility === 'visible' ? opacity : '-';
      }).join(' ') + ' ';
      await watch(1.8);
      let seen = '', done = false;
      const look = () => { if (done) return; requestAnimationFrame(look); seen += state(); };
      requestAnimationFrame(look);
      const said = await watch(to, null, how), drawn = state();
      await window.later();
      done = true;
      return { said, seen, drawn, after: state() };
    }, { ...shots, args: { how, to: shots.layers || shots.over ? 1.95 : 2.05 } });
    assert.equal(said, true, name);
    assert.match(seen, expected, name);
    assert.equal(after, shots.layers ? '1 - ' : '- 1 ', name);
    /* a drag is not held up by it */
    assert.equal(drawn, how && seen.includes('0.999') ? '0.999 1 ' : after, name);
  }
});

test('a shot left goes though one moment after another is asked for, each before the last has let it go', options, async () => {
  for (const [name, shots] of [['the next one lies under it', { neighbours: [2] }], ['the next one lies over it', { cuts: [2] }]]) {
    const { gone, drawn, back } = await preview(async () => {
      const { watch, stage } = window.__filmEditor;
      const [old, next] = stage.clips();
      const refresh = () => new Promise(requestAnimationFrame);
      const look = ({ el }) => [getComputedStyle(el).visibility, getComputedStyle(el).opacity].join(' ');
      await watch(1.8);
      let gone = null, asked = 0;
      void watch(2.02);
      /* a key held down: the next moment as soon as the one before has only the shot left to wait for */
      for (let n = 0; n < 60 && gone == null; n++) {
        await refresh();
        if (!old.seen) gone = n;
        else if (look(old) === 'visible 0.999' && next.el.readyState >= 2 && !next.el.seeking && asked < 40) void watch(2.02 + ++asked * 0.004);
      }
      const drawn = await watch(2.2), left = look(old);
      /* turned round before the wait is over */
      await watch(1.8);
      void watch(2.05);
      while (look(old) !== 'visible 0.999') await refresh();
      const again = watch(1.9), at = look(old);
      return { gone, drawn: [drawn, left, look(next)], back: [at, await again, look(old), look(next)] };
    }, shots);
    assert.ok(gone != null && gone < 20, `${name}: gone after ${gone} refreshes`);
    assert.deepEqual(drawn, [true, 'hidden 1', 'visible 1'], name);
    assert.deepEqual(back, ['visible 1', true, 'visible 1', 'hidden 1'], name);
  }
});

test('a shot goes at once when there is no video left for it to make way for', options, async () => {
  /* a video in sight all along is none, if the shot did not lie over it */
  const corner = { id: 'corner', src: 'clip.mp4', at: 1, time: [0, 2], box: { x: 4, y: 4, w: 40, h: 20 } };
  for (const over of [[], [corner]]) for (const cameras of [false, true]) {
    const result = await preview(async (cameras) => {
      if (cameras) window.filmHost.reuseWakeFrame = window.cameras = true;
      const { watch, stage } = window.__filmEditor;
      const [old, short] = ['v', 'v0'].map((id) => stage.clips().find((c) => c.id === id)), how = cameras ? null : { scrub: true, moving: true };
      const look = ({ el }) => [getComputedStyle(el).visibility, getComputedStyle(el).opacity].join(' ');
      await watch(1.9);
      /* the gap after a short shot is asked for while the one before it has its two refreshes */
      void watch(2.1, null, how);
      while (look(old) !== 'visible 0.999') await new Promise(requestAnimationFrame);
      return [await watch(2.3, null, how), look(old), look(short)];
    }, { neighbours: [2, 3], over, surfaces: cameras, args: cameras });
    assert.deepEqual(result, [true, 'hidden 1', 'hidden 1'], [cameras ? 'cameras' : 'a drag', ...over.map((c) => c.id)].join(', '));
  }
});

test('the picture kept of cameras has its time before a video that takes its place, and none where there is no video', options, async () => {
  const result = await preview(async () => {
    const { watch } = window.__filmEditor;
    const drawn = async (...how) => {
      window.kept = true;
      window.atOnce = null;
      return [await watch(...how), window.atOnce];
    };
    const drag = { scrub: true, moving: true };
    return { cut: await drawn(2.1), gap: await drawn(2.4), back: await drawn(1.9, null, drag), past: await drawn(2.5, null, drag) };
  }, { neighbours: [2, 3], surfaces: true });
  assert.deepEqual(result, { cut: [true, false], gap: [true, true], back: [true, false], past: [true, true] });
});

test('a frame drawn exactly has nothing kept over it, once each of its videos has its picture', options, async () => {
  const result = await preview(async () => {
    window.kept = true;
    await window.film.frame(2.1);
    return { cleared: window.cleared, settled: window.settled };
  }, { neighbours: [2, 3], surfaces: true });
  assert.deepEqual(result, { cleared: [['v0', true]], settled: [] });
});

test('a page kept for one that is not open yet stays, though it was on its way out for a short shot', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const [old, short, , page, next] = stage.clips(), how = { scrub: true, moving: true };
    const look = ({ el }) => [getComputedStyle(el).visibility, getComputedStyle(el).opacity].join(' ');
    await watch(1.9);
    await watch(2.1, null, how);
    const leaving = look(page), said = await watch(2.3, null, how);
    await window.later();
    return { ids: [page.id, next.id], leaving, said, then: [look(page), look(old), look(short), Boolean(next.seen)] };
  }, { neighbours: [2, 3], layers: [{ id: 'before', src: 'card.html', at: 0, time: [0, 2] }, { id: 'after', src: 'card.html', at: 2.25, time: [0, 0.5] }] });
  assert.deepEqual(result, { ids: ['before', 'after'], leaving: 'visible 0.999', said: 'partial', then: ['visible 1', 'hidden 1', 'hidden 1', false] });
});

test('a shot taken out of sight on its way out is as opaque as before when it is on again', options, async () => {
  const result = await preview(async (film) => {
    const { watch, stage, update } = window.__filmEditor;
    const [old] = stage.clips();
    const look = () => [getComputedStyle(old.el).visibility, getComputedStyle(old.el).opacity].join(' ');
    await watch(1.8);
    await watch(2.05, null, { scrub: true, moving: true });
    const leaving = look();
    /* an edit, as it still has its two refreshes */
    film.tracks[0].clips[0].style = 'left: 1px';
    const edited = await update(film);
    await window.later();
    const left = look();
    await watch(1.8);
    return { leaving, edited, left, again: look() };
  }, { neighbours: [2] });
  assert.deepEqual(result, { leaving: 'visible 0.999', edited: true, left: 'hidden 1', again: 'visible 1' });
});

test('a clip that comes on playing backwards is drawn from its first picture on', options, async () => {
  const said = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const back = stage.clips().find((c) => c.id === 'back');
    await watch(0.4);
    const start = performance.now(), said = [];
    while (said.length < 20) {
      await new Promise(requestAnimationFrame);
      const t = 0.4 + (performance.now() - start) / 1000;
      const drawn = await watch(t, { rate: 1, now: t });
      if (back.seen) said.push(drawn);
    }
    return said;
  }, { layers: [{ id: 'back', src: 'clip.mp4', at: 0.6, time: [0.2, 1.8], reverse: true }] });
  assert.deepEqual(said, Array(20).fill(true));
});

test('Play pressed before the shot asked for has a picture keeps the one there until it has', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const [old, next] = ['v', 'v0'].map((id) => stage.clips().find((c) => c.id === id));
    const play = (t) => watch(t, { rate: 1, now: t });
    const state = () => [old.seen, Boolean(next.pictured) || next.el.readyState >= 2];
    await watch(0.5);
    void watch(2.05);
    const ready = await play(2.06);
    const crossing = state();
    for (let i = 0; i < 300 && old.seen; i++) { await new Promise((r) => setTimeout(r, 10)); await play(2.1); }
    return { ready, crossing, after: state() };
  }, { neighbours: [2] });
  assert.deepEqual(result, { ready: false, crossing: [true, false], after: [false, true] });
});

test('a moment asked for again after another is drawn, though its first seek gave way to that one', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const [v, v0] = ['v', 'v0'].map((id) => stage.clips().find((c) => c.id === id));
    await watch(2.05);
    const across = [watch(2.12), watch(0.5), watch(2.12)];
    const said = await Promise.all(across);
    return { said, seen: [v.seen, v0.seen], at: Math.round(v0.el.currentTime * 100) };
  }, { neighbours: [2] });
  assert.deepEqual(result, { said: [false, false, true], seen: [false, true], at: 12 });
});

test('the preview is told what is on, in sight or not, and of a camera that is on again', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    window.filmHost.reuseWakeFrame = window.cameras = true;
    const asked = async (work) => { window.asked = []; await work(); return window.asked.splice(0); };
    const both = await asked(() => watch(0.2));
    /* one of them needs its own player, for the bars around it: it is on all the same */
    stage.look('v', '--of-fill: blur');
    const alone = await asked(() => watch(0.2));
    stage.look('v', null);
    /* back over a cut before the shot past it is drawn */
    await watch(1);
    const again = await asked(() => { void watch(2.12); return watch(1); });
    return { both, alone, again };
  }, { neighbours: [0, 2], surfaces: true });
  assert.deepEqual(result, { both: [['v v0', 'v v0', 'v v0']], alone: [['v0', 'v0', 'v v0']], again: [['v', 'v', 'v']] });
});

test('a drag may show pictures on its way unless something else in sight changes there', options, async () => {
  const title = { id: 'title', src: 'card.html', at: 1, time: [0, 1] }, fading = { id: 'fading', src: 'logo.svg', at: 1.2, time: [0, 0.5], overrides: [{ fade: [0.2, 0] }] };
  const caption = '00:00.000 --> 00:00.200\na caption\n\n00:00.300 --> 00:01.000\nthe next one\n';
  const words = '00:00.000 --> 00:00.200\nword <00:00.050>by <00:00.150>word\n';
  const allowed = (set) => preview(async () => {
    const { watch } = window.__filmEditor;
    window.filmHost.reuseWakeFrame = window.cameras = true;
    await watch(0.05);
    await watch(0.1, null, { scrub: true, moving: true });
    /* at 0.25 s two of the cameras end */
    return window.share && [0.15, 0.22, 0.3].map((t) => window.share(t * 1e6));
  }, { neighbours: [0, 0], surfaces: true, ...set });
  const film = await Promise.all([{}, { layers: [title, fading] }, { captions: caption }, { captions: words },
    { layers: [{ ...title, at: 0 }] }, { layers: [{ ...fading, at: 0 }] }].map(allowed));
  assert.deepEqual(film, [
    [true, true, false], // nothing but cameras
    [true, true, false], // a title page and a fade later in the film
    [true, false, false], // a caption that goes on the way
    false, // one whose words turn as they are said
    false, // the title page in sight
    false, // the fade in sight
  ]);
});

test('an effect tried on a camera shows once its player has the picture', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const v = stage.clips().find((c) => c.id === 'v');
    await watch(0.5);
    window.surface(v);
    window.kept = true;
    stage.look('v', v.row.style + '; --of-fill: blur');
    const then = window.settled.length;
    for (let i = 0; i < 300 && window.kept; i++) await new Promise((r) => setTimeout(r, 10));
    return { then, settled: window.settled, ready: v.el.readyState >= 2, bars: document.querySelector('canvas[data-film-fill="v"]')?.style.visibility };
  }, { style: 'left: 0; width: 80px; object-fit: contain', neighbours: [0], surfaces: true });
  /* its own picture kept over it, and no other camera's */
  assert.deepEqual(result, { then: 0, settled: ['v'], ready: true, bars: 'visible' });
});

test('a drag over several cuts lets go of the shots that never showed, and keeps the picture in sight', options, async () => {
  const result = await preview(async () => {
    const { watch, stage } = window.__filmEditor;
    const [a, b, c] = ['v', 'n0', 'n1'].map((id) => stage.clips().find((clip) => clip.id === id));
    const drag = (t) => watch(t, null, { scrub: true, moving: true });
    const file = () => [a, b, c].map((clip) => clip.el.hasAttribute('src'));
    await drag(0.5);
    void drag(1.5);
    void drag(2.2);
    const first = file();
    /* b was asked for and left with nothing shown: only its file goes */
    const draw = drag(2.7);
    const second = file(), still = a.seen;
    await draw;
    await window.later();
    const drawn = [a, b, c].map((clip) => Boolean(clip.seen));
    /* Both of these seek. b has shown its picture since a was left, so a has nothing more to do on screen. */
    await drag(0.5);
    await window.later();
    for (const clip of [a, b]) Object.defineProperty(clip.el, 'readyState', { configurable: true, get: () => 1 });
    b.awake = true; b.seen = b.shown = b.pictured = true; b.el.src = a.el.src; a.shown = false;
    void drag(2.7);
    return { first, second, still, drawn, third: file() };
  }, { cuts: [2, 2.5] });
  assert.deepEqual(result, {
    first: [true, true, false], second: [true, false, true], still: true, drawn: [false, false, true], third: [false, true, true],
  });
});

test('a still moment that a player cannot show is drawn once more, a drag\'s only where it rests', options, async () => {
  const result = await preview(async () => {
    const { watch } = window.__filmEditor;
    const drag = (t) => watch(t, null, { scrub: true, moving: true });
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    /* how many still moments are drawn, a drag's own not among them: as the work is said done, and in the end */
    const stills = async (work) => { window.stills = 0; const said = await work(); const then = window.stills; await pause(400); return [said, then, window.stills]; };
    window.missing = (id, want) => want === 1;
    /* each time one is drawn by itself after it was said to be */
    const told = [];
    window.__filmEditor.redrawn = (t) => told.push(t);
    const plain = await stills(() => watch(0.5));
    const missed = await stills(() => watch(1));
    const left = await stills(() => { void watch(1); return watch(1.5); });
    const back = await stills(() => watch(1));
    const passed = await stills(async () => { await drag(1); return drag(1.5); });
    const rested = await stills(() => drag(1));
    /* its file still being read */
    const read = (ms) => { window.reading = pause(ms).then(() => { window.reading = undefined; }); };
    read(20);
    const quick = await stills(() => watch(1));
    read(100);
    const cold = await stills(() => watch(1));
    read(100);
    const coldPlain = await stills(() => watch(0.5));
    read(100);
    const coldLeft = await stills(async () => { await watch(1); return watch(1.5); });
    /* a drag's draw that takes longer than the pointer needs to rest */
    const v = document.getElementById('v'), time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    Object.defineProperty(v, 'currentTime', { configurable: true, get: time.get, set(t) { setTimeout(() => time.set.call(this, t), 400); } });
    const slow = await stills(() => drag(1));
    return { plain, missed, left, back, passed, rested, quick, cold, coldPlain, coldLeft, slow, told };
  }, { surfaces: true });
  assert.deepEqual(result, {
    plain: [true, 1, 1], missed: [true, 2, 2], left: [true, 2, 2], back: [true, 2, 2], passed: [true, 0, 0], rested: [true, 0, 1],
    quick: [true, 2, 2], cold: [true, 1, 2], coldPlain: [true, 1, 1], coldLeft: [true, 2, 2], slow: [true, 0, 1], told: [1, 1, 1],
  });
});

test('a film stopped right where its player stands shows that moment, not the picture chosen for the next refresh', options, async () => {
  const result = await preview(async () => {
    const { watch } = window.__filmEditor, v = document.getElementById('v'), nudge = window.filmHost?.seekNudge ?? 0;
    const at = (t) => Math.floor((t + nudge) * 24 + 1e-6), shown = () => Math.round(window.picture() * 24 / 1e6), out = [];
    for (let k = 0; k < 5; k++) {
      const from = 0.2 + k * 0.3;
      await watch(from);
      const began = performance.now();
      let now = from;
      while (performance.now() - began < 250 + k * 9) {
        now = from + (performance.now() - began) / 1000;
        await watch(now, { rate: 1, now });
        await new Promise(requestAnimationFrame);
      }
      v.pause();
      /* the very microsecond its clock stands at: a seek there does nothing by itself */
      const t = v.currentTime - nudge + 3e-7;
      /* the last moment drawn as it played, every other time */
      if (k % 2) await watch(t, { rate: 1, now: t });
      v.pause();
      window.seeks.length = 0;
      await watch(t);
      const stopped = shown() - at(t), seeks = window.seeks.length;
      await watch(t);
      out.push({ stopped, again: window.seeks.length - seeks });
    }
    return out;
  });
  assert.deepEqual(result, Array(5).fill({ stopped: 0, again: 0 }));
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

test('a spare refresh never delays the entrance or exit of a layer or crosses a cut', options, async () => {
  const result = await preview(() => {
    const { canRecoverFrame } = window.__filmEditor;
    const ordinary = canRecoverFrame(0.4, 0.45);
    window.rollingGroup = true;
    return [ordinary, canRecoverFrame(0.4, 0.45), canRecoverFrame(0.96, 1.02),
      canRecoverFrame(1.45, 1.5), canRecoverFrame(1.85, 1.91)];
  }, { cuts: [1], layers: [LOGO], surfaces: true });
  assert.deepEqual(result, [false, true, false, false, false]);
});
