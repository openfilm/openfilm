import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { FilmPage, FrameError, launch, serve, VideoNotShown } from './host.mjs';
import { open } from './shared.mjs';
import { filmHead, filmHtml } from './film-doc.mjs';

const page = (word, seconds) => `<!doctype html><body style="margin:0;background:#123"><p>${word}</p>
<script>window.film={duration:${seconds},width:320,height:180,frame(){}}</script></body>`;

test('a disabled clip retains its length and level, stays on the timeline, and can be enabled without hiding its neighbours', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-disabled-'));
  writeFileSync(join(dir, 'card.html'), page('card', 4));
  writeFileSync(join(dir, 'tone.wav'), silence(4));
  const value = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'off', src: 'card.html', time: [0, 4], disabled: true }, { id: 'later', src: 'card.html', at: 4, time: [0, 4] }] },
    { clips: [{ id: 'sound', src: 'tone.wav', volume: 0.37, disabled: true }] },
  ] };
  writeFileSync(join(dir, 'film.html'), filmHtml(value));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    assert.equal(s.film.meta.duration, 8);
    assert.deepEqual(await s.film.page.evaluate(() => window.__filmSounds()), []);
    assert.equal(await s.film.page.locator('#off').evaluate((el) => el.style.visibility), 'hidden');
    assert.equal((await s.film.page.evaluate(() => window.__filmSpans())).length, 3);
    delete value.tracks[0].clips[0].disabled;
    delete value.tracks[1].clips[0].disabled;
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), value), true);
    await s.film.seek(1);
    assert.equal(await s.film.page.locator('#off').evaluate((el) => el.style.visibility), 'visible');
    assert.equal((await s.film.page.evaluate(() => window.__filmSounds()))[0].volume, 0.37);
    await s.film.seek(5);
    assert.equal(await s.film.page.locator('#later').evaluate((el) => el.style.visibility), 'visible');
  } finally { await s.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a hidden track\'s clips are still placed for an editor, but neither drawn nor counted in the film\'s length', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-hidden-'));
  writeFileSync(join(dir, 'top.html'), page('top', 3));
  writeFileSync(join(dir, 'under.html'), page('under', 2));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { hidden: true, clips: [{ src: 'top.html', id: 'top' }] },
    { clips: [{ src: 'under.html', id: 'under' }] },
  ] }));
  const s = await open(dir);
  try {
    const spans = await s.film.page.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end]));
    assert.deepEqual(spans, [['top', 0, 3], ['under', 0, 2]], 'the hidden clip is on the timeline');
    assert.equal(s.film.meta.duration, 2, 'its length is not the film\'s');
    await s.film.seek(1);
    const shown = await s.film.page.evaluate(() => [...document.querySelectorAll('body > section > *')].map((el) => el.style.visibility));
    assert.deepEqual(shown, ['hidden', 'visible']);
  } finally {
    await s.close();
  }
});

test('a graded picture or page an export leaves out does not stop the film from opening', { timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-graded-out-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'card.html'), page('card', 4));
  writeFileSync(join(dir, 'photo.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  writeFileSync(join(dir, 'look.cube'), `LUT_3D_SIZE 2\n${[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${r} ${g} ${b / 2}`))).join('\n')}\n`);
  const graded = { at: 4, time: [0, 2], style: "--of-lut: url('look.cube')" };
  const photo = { id: 'out', src: 'photo.png', ...graded };
  /* no ranges is the whole film, which leaves out hidden tracks and clips switched off */
  for (const [what, clip, track, renderRanges, length] of [
    ['a photo after the range', photo, {}, [[0, 3]], 6],
    ['a page after the range', { id: 'out', src: 'card.html', ...graded }, {}, [[0, 3]], 6],
    ['a photo on a hidden track', photo, { hidden: true }, [], 4],
    ['a photo switched off', { ...photo, disabled: true }, {}, [], 6],
  ]) {
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'base', src: 'card.html', time: [0, 4] }] }, { ...track, clips: [clip] },
    ] }));
    const s = await open(dir, { renderRanges }).catch((e) => assert.fail(`${what}: ${e.message}`));
    try {
      assert.equal(s.film.meta.duration, length, what);
      await s.film.seek(1);
      const shown = await s.film.page.evaluate(() => ['base', 'out'].map((id) => document.getElementById(id).style.visibility));
      assert.deepEqual(shown, ['visible', 'hidden'], what);
    } finally { await s.close(); }
  }
});

test('a film in a film: its picture is a page\'s, and its sound is heard where the clip plays that part of it', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-nested-'));
  writeFileSync(join(dir, 'title.html'), page('title', 4));
  writeFileSync(join(dir, 'hum.wav'), silence(4));
  mkdirSync(join(dir, 'parts', 'intro'), { recursive: true });
  /* its own sound from 1 to 4 of its 4 seconds, fading in and out */
  writeFileSync(join(dir, 'parts', 'intro', 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'title', src: '../../title.html' }] },
    { clips: [{ id: 'hum', src: '../../hum.wav', at: 1, time: [0, 3], volume: 0.5, overrides: [{ fade: [0.25, 0.25] }] }] },
  ] }));
  /* the clip plays 0.5 to 3.5 of it, from 2 on this film */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'intro', src: 'parts/intro/film.html', at: 2, time: [0.5, 3.5] }] },
  ] }));
  const s = await open(dir);
  try {
    const sounds = await s.film.page.evaluate(() => window.__filmSounds());
    assert.deepEqual(sounds.map(({ clip, src, at, from, to, volume, fade }) => ({ clip, src, at, from, to, volume, fade })), [
      /* its part from 1 to 3.5 of it: at 2.5 here, the file's 0 to 2.5, its fade out cut off with the clip's end */
      { clip: 'intro/hum', src: '/hum.wav', at: 2.5, from: 0, to: 2.5, volume: 0.5, fade: [0.25, 0] },
    ]);
    await s.film.seek(3);
    assert.equal(await s.film.page.evaluate(() => document.querySelector('#intro').style.visibility), 'visible');
  } finally {
    await s.close();
  }
});

test('a film in a film at a speed: its sounds that much faster, placed, faded and leveled in this film\'s seconds', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-nested-speed-'));
  writeFileSync(join(dir, 'title.html'), page('title', 4));
  writeFileSync(join(dir, 'hum.wav'), silence(4));
  mkdirSync(join(dir, 'parts', 'intro'), { recursive: true });
  writeFileSync(join(dir, 'parts', 'intro', 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'title', src: '../../title.html' }] },
    { clips: [{ id: 'hum', src: '../../hum.wav', at: 1, time: [0, 3], volume: 0.5, overrides: [{ fade: [0.5, 0.5], volume: [[1, 1], [2, 0.5]] }] }] },
  ] }));
  /* all 4 s of it in 2 here, from 2 on this film */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'intro', src: 'parts/intro/film.html', at: 2, speed: 2 }] },
  ] }));
  const s = await open(dir);
  try {
    assert.equal(s.film.meta.duration, 4);
    const sounds = await s.film.page.evaluate(() => window.__filmSounds());
    assert.deepEqual(sounds.map(({ clip, at, from, to, speed, fade, levels }) => ({ clip, at, from, to, speed, fade, levels })), [
      /* its 1 to 4 there: 2.5 to 4 here, the file's 0 to 3 twice as fast, its fades and volume line half as long */
      { clip: 'intro/hum', at: 2.5, from: 0, to: 3, speed: 2, fade: [0.25, 0.25], levels: [[0.5, 1], [1, 0.5]] },
    ]);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a film in a film from where one of its sounds ends has none of that sound: rounding leaves no piece of it', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-nested-edge-'));
  writeFileSync(join(dir, 'title.html'), page('title', 4));
  writeFileSync(join(dir, 'hum.wav'), silence(4));
  mkdirSync(join(dir, 'parts', 'intro'), { recursive: true });
  /* its first sound ends at 0.1 + 0.2 of it, which is 0.30000000000000004; its second starts at 0.3 */
  writeFileSync(join(dir, 'parts', 'intro', 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'title', src: '../../title.html' }] },
    { clips: [{ id: 'first', src: '../../hum.wav', at: 0.1, time: [0, 0.2] }] },
    { clips: [{ id: 'second', src: '../../hum.wav', at: 0.3, time: [0, 1] }] },
  ] }));
  /* the clip plays it from 0.3 */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'intro', src: 'parts/intro/film.html', time: [0.3, 2.3] }] },
  ] }));
  const s = await open(dir);
  try {
    const sounds = await s.film.page.evaluate(() => window.__filmSounds());
    assert.deepEqual(sounds.map(({ clip, at, from, to }) => ({ clip, at, from, to })), [{ clip: 'intro/second', at: 0, from: 0, to: 1 }]);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page at a speed is asked for its seconds that much faster, from its in point', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-page-speed-'));
  writeFileSync(join(dir, 'title.html'), page('title', 4));
  writeFileSync(join(dir, 'film.html'), filmHtml({
    stage: { w: 320, h: 180 },
    tracks: [{ clips: [{ id: 't', src: 'title.html', time: [0.5, 4], at: 1, speed: 2, overrides: [{ at: 'p', style: { animation: 't--e1--translate 2s linear both' } }] }] }],
    keyframes: { 't--e1--translate': '0% { translate: 0px 0px } 100% { translate: 100px 0px }' },
  }));
  const s = await open(dir);
  const moved = () => s.film.page.evaluate(() => getComputedStyle(document.querySelector('#t').contentDocument.querySelector('p')).translate);
  try {
    assert.equal(s.film.meta.duration, 2.75, '3.5 s of it in 1.75');
    /* 1.25 s into the film is 0.5 + 0.25 × 2 = 1 s into the page: half way */
    await s.film.seek(1.25);
    assert.equal(await moved(), '50px');
    await s.film.seek(1.5);
    assert.equal(await moved(), '75px');
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an element of a page moves by the film\'s keyframes an override\'s animation names, on the page\'s time', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-element-motion-'));
  writeFileSync(join(dir, 'title.html'), page('title', 4));
  writeFileSync(join(dir, 'film.html'), filmHtml({
    stage: { w: 320, h: 180 },
    tracks: [{ clips: [{ id: 't', src: 'title.html', at: 1, overrides: [{ at: 'p', style: { animation: 't--e1--translate 2s linear both' } }] }] }],
    keyframes: { 't--e1--translate': '0% { translate: 0px 0px } 100% { translate: 100px 0px }' },
  }));
  const s = await open(dir);
  const moved = () => s.film.page.evaluate(() => {
    const p = document.querySelector('#t').contentDocument.querySelector('p');
    return getComputedStyle(p).translate;
  });
  try {
    /* 1.5 s into the film is 0.5 s into the page: a quarter of the way */
    await s.film.seek(1.5);
    assert.equal(await moved(), '25px');
    await s.film.seek(3);
    assert.equal(await moved(), '100px');
  } finally {
    await s.close();
  }
});

test('an element\'s words animate part by part: each word its turn, the film\'s keyframes, on the page\'s time', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-split-'));
  writeFileSync(join(dir, 'title.html'), page('hello there', 4));
  writeFileSync(join(dir, 'film.html'), filmHtml({
    stage: { w: 320, h: 180 },
    tracks: [{ clips: [{ id: 't', src: 'title.html', overrides: [{ at: 'p', split: { by: 'word', animation: 'motion-text-fade 1s linear both', stagger: 1 } }] }] }],
    keyframes: { 'motion-text-fade': '0% { opacity: 0 } 100% { opacity: 1 }' },
  }));
  const s = await open(dir);
  const parts = () => s.film.page.evaluate(() => [...document.querySelector('#t').contentDocument.querySelectorAll('p [data-film-part]')]
    .map((el) => [el.textContent, Number(getComputedStyle(el).opacity).toFixed(2)]));
  try {
    await s.film.seek(1.5);
    assert.deepEqual(await parts(), [['hello', '1.00'], ['there', '0.50']]);
    await s.film.seek(0.5);
    assert.deepEqual(await parts(), [['hello', '0.50'], ['there', '0.00']]);
  } finally {
    await s.close();
  }
});

test('a picture in 3D turns about its middle under the film\'s camera; a flat film has neither', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-3d-'));
  writeFileSync(join(dir, 'title.html'), page('title', 4));
  writeFileSync(join(dir, 'film.html'), filmHtml({
    stage: { w: 320, h: 180 },
    tracks: [
      { clips: [{ id: 't', src: 'title.html', style: 'animation: t--ry 2s linear both' }] },
      { clips: [{ id: 'flat', src: 'title.html' }] },
    ],
    keyframes: { 't--ry': '0% { --fx-ry: 0deg } 100% { --fx-ry: 60deg }' },
  }));
  const s = await open(dir);
  const look = () => s.film.page.evaluate(() => ({
    turned: getComputedStyle(document.querySelector('#t')).transform,
    flat: document.querySelector('#flat').style.transform,
    camera: document.body.style.perspective,
  }));
  try {
    await s.film.seek(1);
    const at = await look();
    assert.match(at.turned, /^matrix3d\(/, '30° about Y: a 3D matrix');
    /* cos 30° on the X axis's first term */
    assert.ok(Math.abs(Number(at.turned.slice(9).split(',')[0]) - Math.cos(Math.PI / 6)) < 0.01, at.turned);
    assert.doesNotMatch(at.flat, /translateZ/, 'a flat clip is placed flat');
    assert.equal(at.camera, '444.44px');
  } finally {
    await s.close();
  }
});

test('a picture turns and scales about its anchor point, from its box\'s middle', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-anchor-'));
  writeFileSync(join(dir, 'chip.html'), page('chip', 2).replace('width:320,height:180', 'width:80,height:40'));
  /* its box 160 × 80 at (20, 30), its anchor at the box's top left: halved toward that corner, then also turned 90° */
  const anchored = '--fx-ax: -80px; --fx-ay: -40px; animation: half 2s linear both';
  writeFileSync(join(dir, 'film.html'), filmHtml({
    stage: { w: 320, h: 180 },
    tracks: [
      { clips: [{ id: 'a', src: 'chip.html', box: { x: 20, y: 30, w: 160 }, style: anchored }] },
      { clips: [{ id: 'b', src: 'chip.html', box: { x: 20, y: 30, w: 160, r: 90 }, style: anchored }] },
      { clips: [{ id: 'c', src: 'chip.html', box: { x: 20, y: 30, w: 160 }, style: 'animation: half 2s linear both' }] },
    ],
    keyframes: { half: '0%, 100% { scale: 0.5 }' },
  }));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const seen = await s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => {
      const r = el.getBoundingClientRect();
      return [r.left, r.top, r.width, r.height].map((n) => Math.round(n));
    }));
    assert.deepEqual(seen, [[20, 30, 80, 40], [-20, 30, 40, 80], [60, 50, 80, 40]]);
  } finally {
    await s.close();
  }
});

/** `seconds` of silence as a WAV (8 kHz, mono, 16 bit): a sound file the browser reads without a codec. */
function silence(seconds) {
  const data = Math.round(8000 * seconds) * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + data, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(data, 40);
  return wav;
}

test('the film\'s sounds are its sound clips: what a page lists in window.film.audio is not played', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-sounds-'));
  writeFileSync(join(dir, 'hum.wav'), silence(2));
  writeFileSync(join(dir, 'beep.wav'), silence(1));
  writeFileSync(join(dir, 'p.html'), `<!doctype html><body><script>window.film={duration:3,width:320,height:180,audio:[{src:'beep.wav'}],frame(){}}</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'p.html', id: 'p' }] },
    { clips: [{ src: 'hum.wav', id: 'hum', at: 0.5, time: [0.25, 1.5], volume: 0.5 }] },
  ] }));
  const s = await open(dir);
  try {
    assert.deepEqual(s.film.meta.sounds, [{ clip: 'hum', src: '/hum.wav', audioOnly: true, at: 0.5, from: 0.25, to: 1.5, volume: 0.5, speed: 1 }]);
  } finally {
    await s.close();
  }
});

test('a page without a size is the stage\'s, laid out for it; one with a size is that size, put in place by its box', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-box-'));
  writeFileSync(join(dir, 'full.html'), `<!doctype html><body style="margin:0"><script>window.film={duration:2,frame(){}}</script></body>`);
  writeFileSync(join(dir, 'chip.html'), page('chip', 2).replace('width:320,height:180', 'width:80,height:40'));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'chip.html', id: 'chip', box: { x: 20, y: 30, w: 160 } }] },
    { clips: [{ src: 'full.html', id: 'full' }] },
  ] }));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const seen = await s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => {
      const r = el.getBoundingClientRect();
      return [el.contentWindow.innerWidth, el.contentWindow.innerHeight, r.left, r.top, r.width, r.height];
    }));
    assert.deepEqual(seen, [[80, 40, 20, 30, 160, 80], [320, 180, 0, 0, 320, 180]]);
  } finally {
    await s.close();
  }
});

test('a page without a size of its own is laid out at its clip\'s size, scaled into its box as a video is', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-sized-'));
  writeFileSync(join(dir, 'wide.html'), `<!doctype html><body style="margin:0"><script>window.film={duration:2,frame(){}}</script></body>`);
  /* a 16:9 page on a 3:4 stage: laid out at 320 × 180 and scaled to the stage's width, not laid out again at 240 × 320 */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 240, h: 320 }, tracks: [
    { clips: [{ src: 'wide.html', id: 'wide', size: { w: 320, h: 180 }, box: { x: 0, y: 92, w: 240, h: 135 } }] },
  ] }));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const seen = await s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => {
      const r = el.getBoundingClientRect();
      return [el.contentWindow.innerWidth, el.contentWindow.innerHeight, r.left, r.top, r.width, r.height];
    }));
    assert.deepEqual(seen, [[320, 180, 0, 92, 240, 135]]);
    assert.deepEqual(await s.film.page.evaluate(() => window.__filmSpans().map((c) => [c.w, c.h, c.reflows])), [[320, 180, true]]);
  } finally {
    await s.close();
  }
});

test('a page without a size, opened on its own, is 1920 × 1080', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-alone-'));
  writeFileSync(join(dir, 'index.html'), `<!doctype html><body style="margin:0"><script>window.film={duration:2,frame(){}}</script></body>`);
  const s = await open(dir);
  try {
    assert.deepEqual([s.film.meta.width, s.film.meta.height], [1920, 1080]);
    assert.deepEqual(await s.film.page.evaluate(() => [innerWidth, innerHeight]), [1920, 1080]);
  } finally {
    await s.close();
  }
});

test('an exact frame of a page waits for its pictures, though its film is ready without them', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-picture-'));
  /* a picture that takes 2 s to come: the page's window.film is there long before */
  const slow = createServer((req, res) => setTimeout(() => res.writeHead(200, { 'content-type': 'image/svg+xml' })
    .end('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="red"/></svg>'), 2000));
  await new Promise((done) => slow.listen(0, '127.0.0.1', done));
  writeFileSync(join(dir, 'p.html'), page('p', 2).replace('<p>p</p>', `<img src="http://127.0.0.1:${slow.address().port}/red.svg" style="display:block">`));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'p.html', id: 'p' }] }] }));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const [r, g, b] = await middleColour(s.film);
    assert.ok(r > 200 && g < 80 && b < 80, `the page's picture, not its background (${r}, ${g}, ${b})`);
  } finally {
    await s.close();
    slow.closeAllConnections();
    await new Promise((done) => slow.close(done));
    rmSync(dir, { recursive: true, force: true });
  }
});

/* a page without a duration: it records the t it was last asked for */
const endless = `<!doctype html><body style="margin:0;background:#246"><script>window.film={frame(t){window.lastT=t}}</script></body>`;

test('a page without a duration has no end: its clip\'s time is its length, and without time it is said', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-endless-'));
  writeFileSync(join(dir, 'p.html'), endless);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'p.html', id: 'p', at: 1, time: [2, 9] }] }] }));
  const s = await open(dir);
  try {
    assert.equal(s.film.meta.duration, 8);
    await s.film.seek(7.5);
    assert.equal(await s.film.page.evaluate(() => document.querySelector('iframe').contentWindow.lastT), 8.5, 'past what a duration would allow, no hold');
  } finally {
    await s.close();
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'p.html', id: 'p' }] }] }));
  await assert.rejects(open(dir), /clip "p" \(p\.html\): this page has no duration, so it has no end of its own — say how long it plays with a media fragment, e\.g\. src="title\.html#t=0,4"/);
});

test('a page with a duration and no time plays all of it, and holds its last frame past its end', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-hold-'));
  writeFileSync(join(dir, 'p.html'), endless.replace('window.film={', 'window.film={duration:2,'));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'p.html', id: 'all' }, { src: 'p.html', id: 'held', at: 2, time: [0, 3] }] },
  ] }));
  const s = await open(dir);
  try {
    assert.deepEqual(await s.film.page.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end])), [['all', 0, 2], ['held', 2, 5]]);
    await s.film.seek(4.5);
    assert.equal(await s.film.page.evaluate(() => document.querySelectorAll('iframe')[1].contentWindow.lastT), 2 - 1e-3);
  } finally {
    await s.close();
  }
});

test('a film of a page without a duration renders for its clip\'s time, with its sound', { timeout: 120_000 }, async () => {
  const { execFileSync } = await import('node:child_process');
  const { render } = await import('./render.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'of-endless-render-'));
  writeFileSync(join(dir, 'p.html'), endless);
  writeFileSync(join(dir, 'hum.wav'), silence(1));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'p.html', id: 'p', time: [0, 1.5] }] },
    { clips: [{ src: 'hum.wav', id: 'hum' }] },
  ] }));
  const { out } = await render([dir], { fps: 10, workers: 1 });
  const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', out], { encoding: 'utf8' });
  const facts = JSON.parse(probe);
  assert.deepEqual(facts.streams.map((st) => st.codec_type).sort(), ['audio', 'video']);
  assert.ok(Math.abs(Number(facts.format.duration) - 1.5) < 0.1, facts.format.duration);
});

test('a film that cannot load says why when its host awaits `ready`, and is no uncaught error before', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-nolength-'));
  /* a page with no duration, in a clip with no time: no length at all */
  writeFileSync(join(dir, 'card.html'), '<!doctype html><script>window.film={frame(){}}</script>');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'card.html', id: 'card' }] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const uncaught = [];
    page.on('pageerror', (e) => uncaught.push(e.message));
    await page.goto(`${site.url}/film.html`);
    /* the host has not asked yet: the page loads, fails, and waits to be asked */
    await page.waitForFunction(() => Boolean(window.film));
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(uncaught, []);
    const why = await page.evaluate(() => window.film.ready.then(() => null, (e) => e.message));
    assert.match(why, /^clip "card" \(card\.html\): this page has no duration/);
    assert.deepEqual(uncaught, []);
  } finally {
    await browser.close();
    await site.close();
  }
});

test('a film whose read of its own file is cut (a load Studio drops) reads it again, and is no uncaught error', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-cut-read-'));
  writeFileSync(join(dir, 'card.html'), page('card', 2));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'card.html', id: 'card' }] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    const tab = await browser.newPage();
    const uncaught = [];
    tab.on('pageerror', (e) => uncaught.push(e.message));
    let cut = 0;
    await tab.route(/film\.html\?film-host=0$/, (route) => (cut++ ? route.continue() : route.abort()));
    await tab.goto(`${site.url}/film.html`);
    await tab.waitForFunction(() => Boolean(window.film));
    assert.equal(await tab.evaluate(() => window.film.ready.then(() => window.film.duration)), 2);
    assert.equal(cut, 2, 'read again once');
    assert.deepEqual(uncaught, []);
  } finally {
    await browser.close();
    await site.close();
  }
});


test('an editor\'s preview asks for a video clip\'s file with the part the clip plays, and again once it plays another; an exact host asks for the file', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-part-asked-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-t', '6', '-pix_fmt', 'yuv420p', join(dir, 'clip.mp4')]);
  const value = { stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'clip.mp4', time: [1, 3] }] }] };
  writeFileSync(join(dir, 'film.html'), filmHtml(value));
  /** @type {(string | null)[]} the part each request for the video's picture said */
  const asked = [];
  // Count real picture requests. Mac also consults swap for a copy's packet clock.
  const site = await serve(dir, { prepare: (file, query) => {
    if (file.endsWith('clip.mp4') && !query?.has('sound')) asked.push(query?.get('of-time') ?? null);
    return undefined;
  } });
  const browser = await launch();
  try {
    const preview = await browser.newPage();
    await preview.goto(`${site.url}/film.html?film-missing=skip`);
    await preview.waitForFunction(() => Boolean(window.film));
    await preview.evaluate(() => window.film.ready);
    await preview.evaluate(() => window.film.frame(0.5));
    assert.ok(asked.length && asked.every((part) => part === '1,3'), `asked: ${asked.join(' ')}`);
    /* trimmed past it: its file asked for again, with the part it plays now, out to whole seconds */
    asked.length = 0;
    value.tracks[0].clips[0].time = [1.6, 4.2];
    assert.equal(await preview.evaluate((v) => window.__filmEditor.update(v), value), true);
    await preview.evaluate(() => window.film.frame(0.5));
    assert.ok(asked.includes('1,5') && !asked.includes('1,3'), `asked: ${asked.join(' ')}`);
    /* trimmed inside it: the file it has holds that part, nothing asked for anew */
    asked.length = 0;
    value.tracks[0].clips[0].time = [2.1, 3.9];
    assert.equal(await preview.evaluate((v) => window.__filmEditor.update(v), value), true);
    await preview.evaluate(() => window.film.frame(0.5));
    assert.ok(asked.every((part) => part === '1,5'), `asked: ${asked.join(' ')}`);
    /* an export's frames: the file, as ever */
    asked.length = 0;
    const exact = await FilmPage.open(browser, site.url, 'film.html');
    await exact.seek(0.5);
    await exact.close();
    assert.ok(asked.length && asked.every((part) => part === null), `asked: ${asked.join(' ')}`);
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('video export can skip timed audio in a nested film without relaxing picture or duration checks', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-nested-audio-'));
  const stage = { w: 320, h: 180 };
  const part = join(dir, 'parts', 'intro');
  mkdirSync(part, { recursive: true });
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage, tracks: [
    { clips: [{ id: 'intro', src: 'parts/intro/film.html' }] },
  ] }));
  const writePart = (src, time) => writeFileSync(join(part, 'film.html'), filmHtml({ stage, tracks: [
    { clips: [{ id: 'clip', src, time }] },
  ] }));
  const browser = await launch();
  const opts = { browser, skipMissingAudio: true };
  try {
    writePart('gone.mp3', [4, 7]);
    await assert.rejects(open(dir, { browser }), /gone\.mp3: there is no such file/);
    const session = await open(dir, opts);
    try {
      assert.equal(session.film.meta.duration, 3);
      assert.deepEqual(await session.film.page.evaluate(() => window.__filmSounds()), []);
    } finally { await session.close(); }
    writePart('gone.mp3');
    await assert.rejects(open(dir, opts), /gone\.mp3: there is no such file/);
    writePart('gone.html', [4, 7]);
    await assert.rejects(open(dir, opts), /gone\.html: there is no such file/);
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing file stops a film, said by its name; an editor\'s preview (film-missing=skip) plays on past it', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-missing-'));
  writeFileSync(join(dir, 'here.html'), page('here', 2));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { src: 'gone.html', id: 'gone', time: [0, 2] },
    { src: 'here.html', id: 'here', at: 2 },
  ] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    const strict = await browser.newPage();
    await strict.goto(`${site.url}/film.html`);
    await strict.waitForFunction(() => Boolean(window.film));
    assert.equal(await strict.evaluate(() => window.film.ready.then(() => null, (e) => e.message)), 'gone.html: there is no such file');
    const preview = await browser.newPage();
    await preview.goto(`${site.url}/film.html?film-missing=skip`);
    await preview.waitForFunction(() => Boolean(window.film));
    assert.equal(await preview.evaluate(() => window.film.ready.then(() => null, (e) => e.message)), null);
    /* the missing clip keeps its time and the film its length; it is never shown, the clip after it is */
    assert.deepEqual(await preview.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end])), [['gone', 0, 2], ['here', 2, 4]]);
    assert.equal(await preview.evaluate(() => window.film.duration), 4);
    await preview.evaluate(() => window.film.frame(1));
    assert.deepEqual(await preview.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => el.style.visibility)), ['hidden', 'hidden']);
    await preview.evaluate(() => window.film.frame(3));
    assert.deepEqual(await preview.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => el.style.visibility)), ['hidden', 'visible']);
  } finally {
    await browser.close();
    await site.close();
  }
});

test('an offline compound track with no out point does not hide the other tracks in the editor', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-compound-offline-'));
  const stage = { w: 320, h: 180 };
  mkdirSync(join(dir, 'part'));
  writeFileSync(join(dir, 'part', 'card.html'), page('Here', 3));
  writeFileSync(join(dir, 'part', 'film.html'), filmHtml({ stage, tracks: [
    { clips: [{ id: 'music', src: 'gone.mp3', time: [1] }] },
    { clips: [{ id: 'video', src: 'gone.mp4' }] },
    { clips: [{ id: 'picture', src: 'card.html' }] },
  ] }));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage, tracks: [{ clips: [{ id: 'part', src: 'part/film.html', time: [0, 3] }] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    await assert.rejects(open(dir, { browser }), /gone.mp3/);
    const preview = await browser.newPage();
    await preview.goto(`${site.url}/film.html?film-missing=skip`);
    await preview.waitForFunction(() => Boolean(window.film));
    assert.deepEqual(await preview.evaluate(async () => {
      await window.film.ready;
      await window.film.frame(1);
      const part = document.getElementById('part').contentWindow;
      const card = part.document.getElementById('picture');
      return [card.style.visibility, new URL(card.src).search, window.__filmSounds(), part.__filmSpans()[1].native];
    }), ['visible', '', [], null]);
  } finally {
    await browser.close(); await site.close(); rmSync(dir, { recursive: true, force: true });
  }
});

test('an invalid media trim is local to the editor clip and the warning clears after a live repair', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-repair-trim-'));
  writeFileSync(join(dir, 'voice.wav'), silence(1));
  writeFileSync(join(dir, 'here.html'), page('Here', 3));
  const value = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'voice', src: 'voice.wav', time: [2, 3] }] },
    { clips: [{ id: 'here', src: 'here.html' }] },
  ] };
  writeFileSync(join(dir, 'film.html'), filmHtml(value));
  const site = await serve(dir);
  const browser = await launch();
  try {
    await assert.rejects(open(dir, { browser }), /voice.*starts past/);
    const preview = await browser.newPage();
    await preview.goto(`${site.url}/film.html?film-missing=skip`);
    await preview.waitForFunction(() => Boolean(window.film));
    await preview.evaluate(async () => { await window.film.ready; await window.film.frame(0.5); });
    const state = () => preview.evaluate(() => [document.getElementById('here').style.visibility,
      !!window.__filmSpans()[0].trimOutside, window.__filmSounds().length]);
    assert.deepEqual(await state(), ['visible', true, 0]);
    value.tracks[0].clips[0].time = [0, 1.012];
    assert.ok(await preview.evaluate(value => window.__filmEditor.update(value), value));
    assert.deepEqual(await state(), ['visible', false, 1]);
  } finally {
    await browser.close(); await site.close(); rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing page script fails a strict load by name, but only affected clips are skipped in preview, with or without out points', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-missing-script-'));
  writeFileSync(join(dir, 'bad.html'), '<!doctype html><script src="lib/not-here.js"></script><script>window.film = makeFilm()</script>');
  writeFileSync(join(dir, 'here.html'), page('here', 2).replace('<script>', '<script src="optional.js"></script><script>'));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { src: 'bad.html', id: 'bad', time: [0, 2] },
    { src: 'here.html', id: 'here', at: 2 },
  ] }, { clips: [{ src: 'bad.html', id: 'unknown' }] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    const strict = await browser.newPage();
    await strict.goto(`${site.url}/film.html`);
    await strict.waitForFunction(() => Boolean(window.film));
    assert.match(await strict.evaluate(() => window.film.ready.then(() => '', (e) => e.message)), /bad\.html: missing script lib\/not-here\.js/);
    const preview = await browser.newPage();
    await preview.goto(`${site.url}/film.html?film-missing=skip`);
    await preview.waitForFunction(() => Boolean(window.film));
    await preview.evaluate(() => window.film.ready);
    await preview.evaluate(() => window.film.frame(1));
    assert.deepEqual(await preview.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end, c.missingScript ?? null])),
      [['bad', 0, 2, 'lib/not-here.js'], ['here', 2, 4, null], ['unknown', 0, 5, 'lib/not-here.js']]);
    await preview.evaluate(() => window.film.frame(3));
    assert.equal(await preview.locator('#here').evaluate((el) => el.style.visibility), 'visible');
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a video the browser can\'t decode fails an exact frame, said by its clip and file; watched, the film draws on, and an editor hears of it once', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-undecodable-'));
  writeFileSync(join(dir, 'bad.mp4'), Buffer.alloc(20_000, 'not a video '));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'bad.mp4', time: [0, 2] }] }] }));
  const s = await open(dir);
  try {
    await s.film.page.evaluate(() => { window.told = []; window.__filmEditor.undecoded = (src) => window.told.push(src); });
    await assert.rejects(s.film.seek(0.5), (e) => e instanceof FrameError && /^clip "v" \(bad\.mp4\): this browser can't play its video/.test(e.message));
    await s.film.page.evaluate(() => window.__filmEditor.watch(1));
    assert.deepEqual(await s.film.page.evaluate(() => [window.told, window.__filmEditor.unplayed()]), [['bad.mp4'], ['bad.mp4']]);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an editor\'s preview is up without opening a page whose time is its length: it opens at its moment, its own length and size told then', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-unread-'));
  writeFileSync(join(dir, 'a.html'), page('a', 2));
  writeFileSync(join(dir, 'b.html'), page('b', 3));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [
    { src: 'a.html', id: 'a' },
    { src: 'b.html', id: 'b', at: 2, time: [0, 3] },
  ] }] }));
  const site = await serve(dir);
  const browser = await launch();
  const opened = (p) => p.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => Boolean(el.contentWindow?.film)));
  try {
    /* an export, a check: every page opened before the film is up, as before */
    const strict = await browser.newPage();
    await strict.goto(`${site.url}/film.html`);
    await strict.waitForFunction(() => Boolean(window.film));
    await strict.evaluate(() => window.film.ready);
    assert.deepEqual(await opened(strict), [true, true]);
    const preview = await browser.newPage();
    await preview.goto(`${site.url}/film.html?film-missing=skip`);
    await preview.waitForFunction(() => Boolean(window.film));
    await preview.evaluate(() => {
      window.learned = []; window.__filmEditor.learned = (span) => window.learned.push(span);
      window.appeared = 0; window.__filmEditor.appeared = () => { window.appeared += 1; };
      return window.film.ready;
    });
    /* `a` has no time: opened for its length. `b`'s time is its length: its place known, the page not opened */
    assert.deepEqual(await opened(preview), [true, false]);
    assert.equal(await preview.evaluate(() => window.film.duration), 5);
    assert.deepEqual(await preview.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end, c.native, c.w, c.h, Boolean(c.reflows)])),
      [['a', 0, 2, 2, 320, 180, false], ['b', 2, 5, null, 640, 360, true]]);
    await preview.evaluate(() => window.__filmEditor.watch(3));
    assert.deepEqual(await opened(preview), [true, true]);
    assert.deepEqual(await preview.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end, c.native, c.w, c.h, Boolean(c.reflows)])),
      [['a', 0, 2, 2, 320, 180, false], ['b', 2, 5, 3, 320, 180, false]], 'opened: its own length and size');
    assert.deepEqual(await preview.evaluate(() => window.learned), await preview.evaluate(() => [window.__filmSpans()[1]]), 'the editor told once, only of the opened page');
    assert.equal(await preview.evaluate(() => document.querySelectorAll('iframe')[1].style.visibility), 'visible');
    /* shown once drawn, and the editor told then too (its Layers panel lists the page only from now on) */
    assert.equal(await preview.evaluate(() => window.appeared), 1, 'the editor told of the page shown');
    await preview.evaluate(() => window.__filmEditor.watch(4));
    assert.equal(await preview.evaluate(() => window.appeared), 1, 'a page already shown is not told again');
  } finally {
    await browser.close();
    await site.close();
  }
});

test('a long preview creates frames only near the playhead and keeps the placement and edits of closed pages', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-long-preview-'));
  writeFileSync(join(dir, 'card.html'), `<!doctype html><body style="margin:0"><b>card</b><p></p>
<script>window.film={duration:1,frame(t){document.querySelector('p').textContent=t.toFixed(2)}}</script></body>`);
  const clips = Array.from({ length: 72 }, (_, i) => ({ id: `p${i}`, src: 'card.html', at: i, time: [0, 1] }));
  const value = { stage: { w: 320, h: 180 }, tracks: [{ clips }] };
  const html = filmHtml(value);
  writeFileSync(join(dir, 'film.html'), html);
  const site = await serve(dir);
  const browser = await launch();
  try {
    const tab = await browser.newPage();
    const url = `${site.url}/film.html?film-missing=skip`;
    await tab.goto(url);
    await tab.waitForFunction(() => Boolean(window.film));
    await tab.evaluate(() => window.film.ready);
    assert.deepEqual(await tab.evaluate(() => [window.__filmSpans().length, window.frames.length]), [72, 0]);
    const view = (t) => tab.evaluate(async (at) => {
      await window.__filmEditor.watch(at);
      const shown = [...document.querySelectorAll('iframe')].filter((el) => el.style.visibility === 'visible');
      return shown.map((el) => [el.id, el.contentDocument.querySelector('b').textContent, el.contentDocument.querySelector('p').textContent, el.getBoundingClientRect().width, el.style.opacity]);
    }, t);
    assert.deepEqual(await view(0.25), [['p0', 'card', '0.25', 320, '']]);
    for (let i = 1; i <= 32; i++) await view(i + 0.5);
    assert.ok(await tab.evaluate(() => window.frames.length <= 24));
    assert.equal(await tab.locator('iframe#p0').count(), 0);
    clips[0] = { ...clips[0], box: { x: 3, y: 4, w: 160, h: 90 }, style: 'opacity: 0.6', overrides: [{ at: 'b', text: 'edited' }] };
    assert.equal(await tab.evaluate((v) => window.__filmEditor.update(v), value), true);
    assert.deepEqual(await view(0.75), [['p0', 'edited', '0.75', 160, '0.6']]);
    const held = await tab.evaluate(() => {
      window.__filmEditor.prepareSeekPages(71.5);
      return document.querySelector('iframe#p0')?.contentWindow?.film != null;
    });
    assert.equal(held, true, 'the visible page survives a cold seek across a full cache');
    assert.deepEqual(await view(71.5), [['p71', 'card', '0.50', 320, '']]);
    assert.equal(await tab.locator('body > section > *').count(), 72);
    assert.match(await (await fetch(site.url + '/film.html')).text(), /<iframe id="p0"/);
    assert.equal(await (await fetch(url + '&film-host=0')).text(), html);
    writeFileSync(join(dir, 'film.html'), html.replace('</head>', '<style>iframe:nth-of-type(2){opacity:.8}</style></head>'));
    assert.match(await (await fetch(url)).text(), /<iframe id="p0"/, 'a stylesheet can depend on the tags of clips out of sight');
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a preview replaces an evicted 3D page on demand and redraws a restored one in place', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-lost-page-'));
  writeFileSync(join(dir, 'scene.html'), `<!doctype html><canvas></canvas><script>
    window.film = { duration: 2, frame(t) { document.body.dataset.at = String(t) } }
  </script>`);
  writeFileSync(join(dir, 'late.html'), `<!doctype html><script>
    // Simulate the main thread being busy with other scenes for 11 seconds.
    (parent.filmHost ??= {}).now = () => parent.performance.now() + 11000;
  </script><script src="late.js"></script>`);
  writeFileSync(join(dir, 'late.js'), 'window.film = { duration: 1, frame() {} }');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'a', src: 'scene.html' }, { id: 'b', at: 2, src: 'scene.html' },
    { id: 'late', at: 8, time: [0, 1], src: 'late.html' },
  ] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    const p = await browser.newPage();
    await p.goto(`${site.url}/film.html?film-missing=skip`);
    await p.waitForFunction(() => Boolean(window.film));
    await p.evaluate(async () => {
      await window.film.ready;
      window.redraws = 0;
      window.__filmEditor.redraw = () => { window.redraws++; };
      await window.__filmEditor.watch(0.5);
      window.scene = id => document.getElementById(id).contentDocument;
      window.loss = id => scene(id).querySelector('canvas').dispatchEvent(new Event('webglcontextlost'));
      window.original = scene('a');
      loss('a');
      scene('a').querySelector('canvas').dispatchEvent(new Event('webglcontextrestored'));
      loss('b');
    });
    await p.waitForFunction(() => !scene('b')?.querySelector('canvas'));
    assert.deepEqual(await p.evaluate(() => [scene('a') === original, redraws]), [true, 1]);
    assert.equal(await p.evaluate(() => window.__filmEditor.watch(3.25)), true);
    assert.equal(await p.evaluate(() => scene('b').body.dataset.at), '1.25');
    await p.evaluate(() => { window.previous = scene('b'); loss('b'); });
    await p.waitForFunction(() => redraws === 2);
    await p.evaluate(() => window.__filmEditor.watch(3.5));
    assert.deepEqual(await p.evaluate(() => [scene('b') !== previous, scene('b').body.dataset.at]), [true, '1.5']);
    await p.route('**/late.js', async route => {
      await new Promise(resolve => setTimeout(resolve, 100));
      await route.continue();
    });
    assert.equal(await p.evaluate(() => window.__filmEditor.watch(8.5)), true, 'an incoming script gets time to finish under graphics pressure');
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** A folder with two short videos (a numbered test picture, `seconds` long at 10 fps) and a sound. */
function footage(prefix, seconds = 6) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  for (const [name, pattern] of [['a.mp4', 'testsrc'], ['b.mp4', 'testsrc2']]) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `${pattern}=size=320x180:rate=10:duration=${seconds}`, '-pix_fmt', 'yuv420p', '-g', '10', join(dir, name)]);
  }
  writeFileSync(join(dir, 'hum.wav'), silence(seconds));
  return dir;
}

/** Thirty half-second cuts of the two videos, alternating, and the sound under them: a film of many clips. */
const manyCuts = () => ({ stage: { w: 320, h: 180 }, tracks: [
  { clips: Array.from({ length: 30 }, (_, i) => ({ id: `v${i}`, src: i % 2 ? 'b.mp4' : 'a.mp4', at: i * 0.5, time: [(i * 0.37) % 5, (i * 0.37) % 5 + 0.5] })) },
  { clips: [{ id: 'hum', src: 'hum.wav', time: [0, 6] }] },
] });

/** What the film page holds of its videos now: which have their file, and the one on at t (its time, and if loaded). */
const videosNow = (film) => film.page.evaluate(() => [...document.querySelectorAll('video')].map((v) => ({
  id: v.id, file: v.hasAttribute('src'), shown: v.style.visibility === 'visible', ready: v.readyState >= 2, time: v.currentTime,
})));

test('a film of many video clips is ready without loading their pictures; a frame loads the videos near it, nearest first', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = footage('of-lazy-');
  writeFileSync(join(dir, 'film.html'), filmHtml(manyCuts()));
  const s = await open(dir);
  try {
    assert.equal(s.film.meta.duration, 15);
    assert.deepEqual((await videosNow(s.film)).filter((v) => v.file), [], 'ready: no video holds its file');
    await s.film.seek(7.25);
    const now = await videosNow(s.film);
    const on = now.find((v) => v.shown);
    assert.equal(on.id, 'v14');
    assert.ok(on.ready && Math.abs(on.time - ((14 * 0.37) % 5 + 0.25)) < 0.01, `the frame waited for its video: ${JSON.stringify(on)}`);
    const held = now.filter((v) => v.file).map((v) => Number(v.id.slice(1)));
    assert.ok(held.every((i) => i * 0.5 + 0.5 >= 7.25 - 1 && i * 0.5 <= 7.25 + 4), `only those near t hold their file: ${held}`);
    /* far on: those near the first moment let theirs go */
    await s.film.seek(14.2);
    const later = (await videosNow(s.film)).filter((v) => v.file).map((v) => Number(v.id.slice(1)));
    assert.ok(later.includes(28) && !later.includes(14), `${later}`);
  } finally {
    await s.close();
  }
});

test('a frame-accurate out point touching a millisecond start shows the incoming picture at the cut', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 30_000 }, async () => {
  const dir = footage('of-touching-cuts-');
  const cut = 32 / 30;
  const next = { id: 'in', src: 'b.mp4', at: 1.067, time: [2, 3] };
  const doc = { stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'out', src: 'a.mp4', time: [0, cut] }, next,
  ] }] };
  writeFileSync(join(dir, 'film.html'), filmHtml(doc));
  const s = await open(dir);
  try {
    const visible = async (time, preview = false) => {
      await s.film.seek(time, { preview });
      return (await videosNow(s.film)).filter(v => v.shown && v.ready).map(v => v.id);
    };
    assert.deepEqual(await visible(31 / 30), ['out']);
    assert.deepEqual(await visible(cut), ['in']);
    assert.deepEqual(await visible(cut, true), ['in']);
    assert.deepEqual(await visible(33 / 30), ['in']);
    // The authored time stays intact. A deliberate gap remains blank even after a live edit.
    assert.equal(await s.film.page.evaluate(() => window.__filmSpans().find(c => c.id === 'in').at), next.at);
    next.at = 1.068;
    assert.equal(await s.film.page.evaluate(v => window.__filmEditor.update(v), doc), true);
    assert.deepEqual(await visible(cut), []);
    next.at = 1.1;
    assert.equal(await s.film.page.evaluate(v => window.__filmEditor.update(v), doc), true);
    assert.deepEqual(await visible(cut), []);
    assert.deepEqual(await visible(1.1), ['in']);
    next.at = 1.067;
    assert.equal(await s.film.page.evaluate(v => window.__filmEditor.update(v), doc), true);
    assert.deepEqual(await visible(cut, true), ['in']);
    doc.tracks[0].clips.pop();
    doc.tracks.push({ clips: [next] });
    assert.equal(await s.film.page.evaluate(v => window.__filmEditor.update(v), doc), true);
    assert.deepEqual(await visible(cut), [], 'a different track cannot pull a layer forward');
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a cut to a lower video track releases the upper picture at the shared timeline millisecond', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 30_000 }, async () => {
  const dir = footage('of-stacked-cut-');
  // 00:01:08:12 at 30 fps. The last 166 frames starting at 62.867 end at 68.400333...
  const at = 68.4;
  const upper = { id: 'upper', src: 'a.mp4', at: 62.867, time: [0, 166 / 30] };
  const lower = { id: 'lower', src: 'b.mp4', at, time: [0, 1] };
  const doc = { stage: { w: 320, h: 180 }, tracks: [{ clips: [upper] }, { clips: [lower] }] };
  writeFileSync(join(dir, 'film.html'), filmHtml(doc));
  const s = await open(dir);
  try {
    const shown = async (t, preview = false) => {
      await s.film.seek(t, { preview });
      return (await videosNow(s.film)).filter(v => v.shown && v.ready).map(v => v.id);
    };
    assert.deepEqual(await shown(at - 1 / 30), ['upper']);
    assert.deepEqual(await shown(at, true), ['lower']);
    assert.deepEqual(await shown(at + 1 / 30), ['lower']);
    assert.deepEqual(await shown(at), ['lower']);
    const spans = await s.film.page.evaluate(() => window.__filmSpans());
    assert.ok(spans[0].end > at, 'the source trim and authored end stay intact');
    assert.equal(spans[1].at, at);
    lower.disabled = true;
    assert.equal(await s.film.page.evaluate(v => window.__filmEditor.update(v), doc), true);
    assert.deepEqual(await shown(at), ['upper'], 'a disabled incoming clip cannot hide a picture');
    delete lower.disabled;
    upper.time = [0, 5.534];
    assert.equal(await s.film.page.evaluate(v => window.__filmEditor.update(v), doc), true);
    assert.deepEqual(await shown(at), ['upper', 'lower'], 'a deliberate millisecond of overlap stays intact');
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('on-demand exact frames load every active layer and release previous decoders at the cut', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 30_000 }, async () => {
  const dir = footage('of-active-video-');
  const film = manyCuts();
  film.tracks.push({ clips: [{ id: 'overlay', src: 'b.mp4', at: 0.5, time: [2, 3] }] });
  writeFileSync(join(dir, 'film.html'), filmHtml(film));
  const s = await open(dir);
  try {
    const enabled = await s.film.page.evaluate(() => {
      const enabled = window.filmHost.videoOnDemand;
      window.filmHost.videoOnDemand = true;
      return enabled;
    });
    assert.equal(enabled, process.platform === 'win32');
    for (const [time, expected] of [[0, ['v0']], [0.5, ['v1', 'overlay']], [1, ['v2', 'overlay']], [1.5, ['v3']], [0, ['v0']]]) {
      await s.film.seek(time, { preview: time === 0 });
      const held = (await videosNow(s.film)).filter(v => v.file);
      assert.deepEqual(held.map(v => v.id), expected, `attached at ${time} s`);
      assert.ok(held.every(v => v.ready && v.shown));
    }
    // Studio can still cue the next cut while playing.
    await s.film.page.evaluate(() => window.__filmEditor.watch(0, { now: 0, rate: 1 }));
    assert.ok((await videosNow(s.film)).some(v => v.id === 'v1' && v.file && !v.shown));
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a video loaded only when its frame is asked draws the same picture as one long loaded: exact for export', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = footage('of-lazy-exact-');
  writeFileSync(join(dir, 'film.html'), filmHtml(manyCuts()));
  const s = await open(dir);
  try {
    const fresh = await FilmPage.open(s.browser, s.site.url, s.entry);
    const times = [9.3, 2.05, 13.85, 0.4];
    /* one page draws each moment cold; the other has drawn the film around it first */
    for (const t of [11, 1.2, 14.9, 5.5, 3.3]) await s.film.seek(t);
    for (const t of times) {
      await fresh.seek(t);
      const cold = await fresh.capture({ format: 'png' });
      await s.film.seek(t);
      const warm = await s.film.capture({ format: 'png' });
      assert.ok(cold.equals(warm), `the same picture at ${t}`);
      await fresh.close().catch(() => {});
      Object.assign(fresh, await FilmPage.open(s.browser, s.site.url, s.entry));
    }
  } finally {
    await s.close();
  }
});

test('Mac exact seeks respect a rational frame boundary at 24 and 30 fps', { skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 30_000 }, async () => {
  for (const [rate, scale, n] of [[24, 12288, 25], [30, 15360, 62]]) {
    const dir = mkdtempSync(join(tmpdir(), 'of-exact-edge-'));
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=s=96x54:r=${rate}:d=3`,
      '-c:v', 'libx264', '-g', String(rate), '-bf', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', String(scale), join(dir, 'a.mp4')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 96, h: 54 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 3] }] }] }));
    const s = await open(dir);
    try {
      const at = n / rate;
      for (const [when, index] of [[at - 8e-6, n - 1], [at, n], [at + 8e-6, n]]) {
        await s.film.seek(0.5);
        await s.film.seek(when);
        const held = await s.film.page.evaluate(() => {
          const frame = new VideoFrame(document.querySelector('video'));
          const stamp = frame.timestamp;
          frame.close();
          return stamp;
        });
        assert.equal(held, Math.round(index / rate * 1e6), `frame at ${when} seconds`);
      }
    } finally {
      await s.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('Mac exact seek resubmits the first advancing cut inside its held frame and restores its source time', { skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-native-frame-plane-'));
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=96x54:r=24:d=3',
      '-c:v', 'libx264', '-g', '24', '-bf', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', '12288', join(dir, 'a.mp4')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 96, h: 54 }, tracks: [{ clips: [
      { id: 'lead', src: 'a.mp4', time: [0, 2] }, { id: 'cut', src: 'a.mp4', time: [1, 2], at: 2 }
    ] }] }));
    const session = await open(dir);
    try {
      await session.film.seek(2);
      await session.film.page.evaluate(() => {
        const v = document.getElementById('cut'), descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
        window.recordedSourceSeeks = [];
        Object.defineProperty(v, 'currentTime', { configurable: true, get() { return descriptor.get.call(this); },
          set(time) { window.recordedSourceSeeks.push(time); descriptor.set.call(this, time); } });
      });
      await session.film.seek(2 + 1 / 24);
      const sample = await session.film.page.evaluate(() => {
        const video = document.getElementById('cut'), image = new VideoFrame(video);
        const stamp = image.timestamp; image.close();
        return { seeks: [...window.recordedSourceSeeks], time: video.currentTime, stamp };
      });
      assert.equal(sample.stamp, 1041667);
      assert.ok(sample.seeks.some(t => t > 1.06 && t < 1.065), 'resubmits within the measured source picture');
      assert.ok(Math.abs(sample.time - 25 / 24) < 0.000004, 'returns to the source clock at the cut');
      await session.film.page.evaluate(() => { window.recordedSourceSeeks.length = 0; });
      await session.film.seek(2 + 2 / 24);
      const later = await session.film.page.evaluate(() => window.recordedSourceSeeks);
      assert.ok(later.every(t => Math.abs(t - 26 / 24) < 0.001), 'ordinary progression does not add an interior seek');
    } finally { await session.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Mac exact seek resubmits an expired picture mid-clip without passing the trim or disturbing its neighbors', { skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-mid-clip-edge-'));
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=96x54:r=30:d=3',
      '-c:v', 'libx264', '-g', '30', '-bf', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', '15360', join(dir, 'a.mp4')]);
    const trim = 2.074;
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 96, h: 54 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, trim] }] }] }));
    const session = await open(dir);
    try {
      for (const i of [58, 59, 60]) await session.film.seek(i / 30);
      await session.film.page.evaluate(() => {
        const v = document.querySelector('video'), d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
        window.sourceSeeks = [];
        Object.defineProperty(v, 'currentTime', { configurable: true, get() { return d.get.call(this); },
          set(t) { window.sourceSeeks.push(t); d.set.call(this, t); } });
      });
      const sample = async (i) => {
        await session.film.seek(i / 30);
        return session.film.page.evaluate(() => {
          const v = document.querySelector('video'), image = new VideoFrame(v);
          const stamp = image.timestamp; image.close();
          return { stamp, time: v.currentTime, seeks: window.sourceSeeks.splice(0) };
        });
      };
      const prior = await sample(61);
      assert.equal(prior.stamp, 2033333);
      assert.ok(prior.seeks.every(t => Math.abs(t - 61 / 30) < 0.001));
      const edge = await sample(62);
      assert.equal(edge.stamp, 2066667);
      assert.ok(edge.seeks.every(t => t < trim));
      assert.ok(edge.seeks.some(t => t > 62 / 30 + 0.001));
      assert.ok(Math.abs(edge.time - 62 / 30) < 4e-6);
      assert.deepEqual((await sample(62)).seeks, [], 'requesting the held picture again needs no seek');
    } finally { await session.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Mac exact seek rejects a repeated presentation of the frame whose end triggered correction', { skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-expired-edge-'));
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=96x54:r=24:d=2',
      '-c:v', 'libx264', '-g', '24', '-bf', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', '12288', join(dir, 'a.mp4')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 96, h: 54 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 2] }] }] }));
    const s = await open(dir);
    try {
      await s.film.seek(1);
      const seen = await s.film.page.evaluate(async () => {
        const v = document.querySelector('video'), wanted = 25 / 24;
        const native = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
        const held = () => { const f = new VideoFrame(v); const timestamp = f.timestamp; f.close(); return timestamp; };
        // Present a real decoded old frame twice. After the correction, make the new real frame available later.
        const callbacks = new Map();
        let id = 0, tries = 0;
        v.requestVideoFrameCallback = (cb) => { callbacks.set(++id, cb); return id; };
        v.cancelVideoFrameCallback = (handle) => callbacks.delete(handle);
        v.addEventListener('seeked', () => setTimeout(() => {
          const stamp = held(), pending = [...callbacks.values()]; callbacks.clear();
          for (const cb of pending) cb(0, { mediaTime: stamp / 1e6 });
        }, 0));
        Object.defineProperty(v, 'currentTime', {
          configurable: true,
          get() { return tries === 1 ? 1.041666 : native.get.call(v); },
          set(time) {
            if (Math.abs(time - wanted) > 0.0000011) { native.set.call(v, time); return; }
            tries++;
            native.set.call(v, 1 + tries * 0.0002);
            if (tries === 2) setTimeout(() => native.set.call(v, wanted + 0.00001), 85);
          },
        });
        await window.film.frame(wanted);
        return { tries, held: held() };
      });
      assert.deepEqual(seen, { tries: 2, held: 1041667 });
    } finally { await s.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Mac exact seeks wait for the decoded neighbor when the old frame callback comes before seeked', { skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = footage('of-exact-neighbor-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    await s.film.seek(1);
    const seen = await s.film.page.evaluate(async () => {
      const v = document.querySelector('video');
      // The decoder processes real seeks. Deliver the previous presentation early, then its replacement after seeked.
      let early = true, lastPresented = 1, id = 0;
      const pending = new Map(), before = window.__filmVideos();
      v.requestVideoFrameCallback = (callback) => {
        if (early) {
          early = false;
          queueMicrotask(() => callback(0, { mediaTime: 1 }));
        } else pending.set(++id, callback);
        return id;
      };
      v.cancelVideoFrameCallback = (handle) => pending.delete(handle);
      v.addEventListener('seeked', () => setTimeout(() => {
        if (!pending.size) return;
        const frame = new VideoFrame(v);
        lastPresented = frame.timestamp / 1e6;
        frame.close();
        const callbacks = [...pending.values()];
        pending.clear();
        for (const cb of callbacks) cb(0, { mediaTime: lastPresented });
      }, 20), { once: true });
      await window.film.frame(1.1);
      return { lastPresented, shown: window.__filmVideos().shown - before.shown };
    });
    assert.deepEqual(seen, { lastPresented: 1.1, shown: 1 });
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Windows exact seeks reuse a decoded cut only when its first frame was also presented', { skip: process.platform !== 'win32' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = footage('of-wake-frame-');
  const clips = [10, 20, 30, 40, 50].map((at) => ({ id: `v${at}`, src: 'a.mp4', at, time: [at < 40 ? 1 : 1.025, 2] }));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async (cuts) => {
      const results = [];
      for (const [i, { id, at }] of cuts.entries()) {
        const v = document.getElementById(id);
        // Keep real Windows seeks and decoding. Control which pictures the compositor reports.
        const pending = new Map();
        let handle = 0;
        v.requestVideoFrameCallback = (cb) => { pending.set(++handle, cb); return handle; };
        v.cancelVideoFrameCallback = (key) => pending.delete(key);
        const present = (mediaTime) => {
          const callbacks = [...pending.values()];
          pending.clear();
          for (const cb of callbacks) cb(0, { mediaTime });
        };
        const loaded = new Promise((done) => v.addEventListener('loadeddata', done, { once: true }));
        // A live preview can preload this cut before the exact frame asks for it.
        await window.__filmEditor.watch(at - 0.25);
        await loaded;
        if (v.seeking) await new Promise((done) => v.addEventListener('seeked', done, { once: true }));
        const frame = new VideoFrame(v);
        const decoded = frame.timestamp;
        frame.close();
        const first = [1, null, 0.9, 1, 0.9][i];
        if (first != null) present(first);
        // A redundant seek has no callback. Only the retry gets a fresh presentation.
        const clock = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
        let seeks = 0;
        Object.defineProperty(v, 'currentTime', { configurable: true, get: clock.get, set(value) {
          clock.set.call(this, value);
          if (++seeks === 2) queueMicrotask(() => present(1));
        } });
        const before = window.__filmVideos().shown;
        await window.film.frame(at);
        results.push({ first, decoded, seeks, shown: window.__filmVideos().shown - before });
      }
      return results;
    }, clips);
    assert.deepEqual(seen, [
      { first: 1, decoded: 1_000_000, seeks: 0, shown: 1 },
      { first: null, decoded: 1_000_000, seeks: 2, shown: 1 },
      { first: 0.9, decoded: 1_000_000, seeks: 2, shown: 1 },
      // Both trims start inside a packet. Only the first has actually shown that packet.
      { first: 1, decoded: 1_000_000, seeks: 0, shown: 1 },
      { first: 0.9, decoded: 1_000_000, seeks: 2, shown: 1 },
    ]);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Windows immediate screenshots use a fresh video presentation only for settled layers and keep every pixel', {
  skip: process.platform !== 'win32' || !hasFfmpeg || !!process.env.PLAYWRIGHT_LEGACY_SCREENSHOT, timeout: 30_000,
}, async () => {
  const dir = footage('of-video-capture-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'badge', at: 0.5, src: 'badge.html', time: [0, 3] }] },
    { clips: [{ id: 'v', src: 'a.mp4', time: [0, 4] }] },
  ] }));
  writeFileSync(join(dir, 'badge.html'), `<i style="display:block;background:#fff8;width:18px;height:18px"></i>
    <script>window.film={width:320,height:180,duration:3,frame(t){
      const badge=document.querySelector('i');
      badge.style.transform='translateX('+Math.round(t*70)+'px)';
      badge.style.filter=t===1?'blur(3px)':'none';
      if(t>=1.5) requestAnimationFrame(()=>requestAnimationFrame(()=>{badge.style.opacity='.5'}));
    }}</script>`);
  const times = [0.2, 0.5, 0.7, 0.8, 1, 1.25, 1.5, 1.75, 2];
  const waits = await compareCaptures(dir, times, (t) => ({ preview: t === 0.8, samples: t === 1 ? 2 : 1 }));
  assert.deepEqual(waits, [1, 2, 1, 2, 2, 1, 2, 1, 2]);
});

test('Windows screenshots keep timed captions, static SVG shadows, colour filters and hidden animations exact', {
  skip: process.platform !== 'win32' || !hasFfmpeg || !!process.env.PLAYWRIGHT_LEGACY_SCREENSHOT, timeout: 30_000,
}, async () => {
  const dir = footage('of-capture-layers-');
  execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, 'b.mp4'), '-frames:v', '1', join(dir, 'photo.jpg')]);
  execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, 'a.mp4'), '-frames:v', '1', join(dir, 'label.png')]);
  writeFileSync(join(dir, 'film.html'), `<!doctype html><meta name="viewport" content="width=320,height=180">
    <style>@keyframes pop {from {opacity:0} to {opacity:1}}</style>
    <section><track kind="captions" src="text.vtt"></section>
    <section><iframe id="card" src="card.html#t=0,4"></iframe></section>
    <section><img id="later" src="photo.jpg#t=0,0.4" at="1" style="width:40px;animation:pop .4s both"></section>
    <section><img id="photo" src="photo.jpg#t=0,4" style="width:44px;left:90px"></section>
    <section><video id="v" src="a.mp4#t=0,4" style="filter:brightness(.9) contrast(1.05) saturate(1.1)"></video></section>`);
  writeFileSync(join(dir, 'text.vtt'), `WEBVTT

STYLE
::cue(:future) { opacity:0.2; }

00:00:00.000 --> 00:00:00.950
First <00:00:00.500>second
`);
  writeFileSync(join(dir, 'card.html'), `<svg width="120" height="40">
    <defs><filter id="shadow"><feDropShadow dx="2" dy="2" stdDeviation="1"/></filter></defs>
    <text x="5" y="24" fill="white" filter="url(#shadow)"></text></svg>
    <i style="display:block;filter:drop-shadow(0 2px 1px #999)">Test<img width="30" src="label.png"></i>
    <script>window.film={width:320,height:180,duration:4,frame(t){
      document.querySelector('text').textContent=t<.3?'A':'B';
      document.querySelector('i').style.transform=t>=1.8?'rotateX(45deg)':'none';
    }}</script>`);
  // Repeated text is stable, a new glyph, a word turning, a moving picture or 3D still needs two waits.
  const times = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 1, 1.2, 1.5, 1.6, 1.7, 1.8, 1.9, 0.2, 0.1];
  const waits = await compareCaptures(dir, times);
  assert.deepEqual(waits, [2, 0, 2, 0, 2, 2, 0, 2, 2, 2, 0, 0, 2, 2, 2, 0]);
});

test('Windows video-only captures retain every pixel through a dense SVG card, edits and reverse seeks', {
  skip: process.platform !== 'win32' || !hasFfmpeg || !!process.env.PLAYWRIGHT_LEGACY_SCREENSHOT, timeout: 30_000,
}, async () => {
  const dir = footage('of-video-card-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'card', src: 'card.html', time: [0, 4] }] },
    { clips: [{ id: 'v', src: 'b.mp4', time: [0, 4] }] },
  ] }));
  writeFileSync(join(dir, 'card.html'), `<svg width="180" height="36">
    ${Array.from({ length: 70 }, (_, i) => `<circle cx="${2 * i}" cy="12" r="2" fill="white"/>`).join('')}
    <g></g></svg>
    <script>window.film={width:320,height:180,duration:4,frame(t){
      document.querySelector('svg').style.opacity=t<.3?'1':'.5';
      document.querySelector('g').innerHTML=t>=.5?'<circle cx="40" cy="22" r="5"/>'.repeat(40):'';
    }}</script>`);
  const waits = await compareCaptures(dir, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.4, 0.3, 0.2, 0.1]);
  assert.deepEqual(waits, [2, 0, 2, 0, 2, 2, 2, 0, 2, 0]);
});

test('Windows page PNG checks reject APNG and a first buffer without image data, without another source read', {
  skip: process.platform !== 'win32' || !hasFfmpeg || !!process.env.PLAYWRIGHT_LEGACY_SCREENSHOT, timeout: 30_000,
}, async () => {
  const dir = footage('of-png-capture-');
  const image = execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, 'b.mp4'), '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', '-']);
  writeFileSync(join(dir, 'plain.png'), image);
  const text = Buffer.alloc(72 * 1024, 97);
  text.writeUInt32BE(text.length - 12);
  text.write('tEXtComment\0', 4);
  text.writeUInt32BE(crc32(text.subarray(4, -4)), text.length - 4);
  writeFileSync(join(dir, 'long.png'), Buffer.concat([image.subarray(0, 33), text, image.subarray(33)]));
  execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, 'a.mp4'), '-frames:v', '2', '-f', 'apng', join(dir, 'animated.png')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'card', src: 'card.html', time: [0, 4] }] },
    { clips: [{ id: 'v', src: 'a.mp4', time: [0, 4] }] },
  ] }));
  writeFileSync(join(dir, 'card.html'), `<img src="plain.png"><img src="animated.png"><img src="long.png">
    <script>window.film={width:320,height:180,duration:4,frame(){}}</script>`);
  const s = await open(dir);
  try {
    const { film } = s;
    await film.seek(0);
    await film.capture();
    await film.seek(0.1, { captureNext: true });
    await film.capture();
    await film.seek(0.2, { captureNext: true });
    const names = film.stillPictures();
    assert.deepEqual(names, [s.site.url + '/plain.png']);
    const checks = await film.page.evaluate((pngs) => {
      const doc = document.querySelector('iframe').contentDocument;
      return { reads: doc.defaultView.performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.png')).length,
        loaded: [...doc.images].every((img) => img.complete && img.naturalWidth), fast: window.__filmPresentedVideo(pngs) };
    }, names);
    assert.deepEqual(checks, { reads: 3, loaded: true, fast: false });
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Windows SVG over video waits for both layers on entry and after unsupported changes', {
  skip: process.platform !== 'win32' || !hasFfmpeg || !!process.env.PLAYWRIGHT_LEGACY_SCREENSHOT, timeout: 30_000,
}, async () => {
  const dir = footage('of-video-svg-overlay-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'mark', src: 'mark.html', time: [0, 2] }] },
    { clips: [{ id: 'video', src: 'b.mp4', time: [0, 1] }] },
  ] }));
  writeFileSync(join(dir, 'mark.html'), `<!doctype html><style>body{margin:0}</style>
    <svg width="320" height="180"><g><path d="M5 8H60L36 54Z" fill="white" stroke="#ed3040" stroke-width="2.5"/></g></svg>
    <script>window.film={width:320,height:180,duration:2,frame(t){
      const g=document.querySelector("g");
      g.setAttribute("transform","translate("+(6.5+t*95)+" 15.25) scale("+(.65+t/2)+")");
      g.setAttribute("opacity",1-t/3);
      g.style.filter=t===.3?"blur(2px)":"none";
    }}</script>`);
  // Force the source hint even through a live filter change. The original
  // full-wait PNG must match on both sides of it, including backwards seeks.
  const times = [.1, .2, .3, .4, .5, .6, .4, .2, .1, 1, 1.1, 1.2, .7, .8];
  const waits = await compareCaptures(dir, times, () => ({ svgOverlay: true }));
  // The cut to SVG alone needs both waits. Bringing video back additionally
  // shows its element for two frames before seeking the requested picture.
  assert.deepEqual(waits, [2, 1, 2, 2, 1, 1, 1, 1, 1, 2, 1, 1, 4, 1]);
});

test('Windows SVG capture preserves fractional moves, scale and opacity on every tick and reverse seek', {
  skip: process.platform !== 'win32' || !!process.env.PLAYWRIGHT_LEGACY_SCREENSHOT, timeout: 60_000,
}, async () => {
  const shape = '<svg width="320" height="180"><g><path fill="#1dc" d="M3 2h60L23 47Z"/><circle cx="36.25" cy="18" r="13.5" fill="#f54"/></g></svg>';
  const times = [0, .02, .125, .25, .501, .75, .875, .99, .51, .125, 0];
  for (const [css, frame] of [
    ['', 'const g=document.querySelector("g"); g.setAttribute("transform","translate("+t*210+" 12.5) scale("+(1-t*.6)+")"); g.style.opacity=t;'],
    ['g{animation:slide 1s linear both}@keyframes slide{from{opacity:0;transform:translateX(1.5px) scale(.4)}to{opacity:1;transform:translateX(171px) scale(2)}}', ''],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), 'of-svg-motion-'));
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'p', src: 'card.html', time: [0, 1] }] }] }));
    writeFileSync(join(dir, 'card.html'), '<!doctype html><style>body{margin:0;background:#234}' + css + '</style>' + shape
      + '<script>window.film={width:320,height:180,duration:1,frame(t){' + frame + '}}</script>');
    const waits = await compareCaptures(dir, times);
    assert.deepEqual(waits, times.map((_, i) => i ? 1 : 2));
  }
});

test('Windows SVG capture waits for independent clocks, filters and authored animation callbacks', {
  skip: process.platform !== 'win32' || !!process.env.PLAYWRIGHT_LEGACY_SCREENSHOT, timeout: 30_000,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-svg-clocks-'));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'p', src: 'card.html', time: [0, 1] }] }] }));
  writeFileSync(join(dir, 'card.html'), '<svg width="320" height="180"><rect width="90" height="50" fill="red"/></svg>'
    + '<script>window.film={width:320,height:180,duration:1,frame(t){'
    + 'const r=document.querySelector("rect");r.setAttribute("x",t*100);r.style.filter=t===.2?"blur(2px)":"none";'
    + 'r.style.translate=t===.3?"0 0 12px":"none";r.style.scale=t===.5?"1 1 2":"none";'
    + 'r.innerHTML=t===.4?\'<set attributeName="fill" to="blue" begin="10s"/>\':"";'
    + 'if(t>=.6)requestAnimationFrame(()=>r.setAttribute("fill","blue"))}}</script>');
  const times = [0, .1, .2, .21, .22, .3, .31, .32, .4, .41, .42, .5, .51, .52, .6, .7];
  assert.deepEqual(await compareCaptures(dir, times), [2, 1, 2, 2, 1, 2, 2, 1, 2, 2, 1, 2, 2, 1, 2, 2]);
});

async function compareCaptures(dir, times, options = () => ({})) {
  const s = await open(dir);
  try {
    const { film } = s;
    const expected = [];
    await film.seek(0);
    await film.capture();
    for (const t of times) {
      await film.seek(t);
      expected.push(await film.capture());
    }
    // A page that requested an animation frame stays on the conservative path. Open a fresh tab for the comparison.
    const fresh = await FilmPage.open(s.browser, s.site.url, 'film.html');
    try {
      await fresh.seek(0);
      await fresh.capture();
      await fresh.page.evaluate(() => {
        const raf = window.requestAnimationFrame;
        window.waits = 0;
        window.requestAnimationFrame = (cb) => { window.waits++; return raf(cb); };
      });
      const counts = [];
      for (const [i, t] of times.entries()) {
        await fresh.seek(t, { captureNext: true, ...options(t) });
        const picture = await fresh.capture();
        assert.ok(picture.equals(expected[i]), `picture at ${t}`);
        counts.push(await fresh.page.evaluate(() => { const n = window.waits; window.waits = 0; return n; }));
      }
      return counts;
    } finally { await fresh.close(); }
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('Windows exact seeks release decoder waits and a repeated sample keeps the same presented picture', { skip: process.platform !== 'win32' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = footage('of-repeat-frame-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    await s.film.seek(0);
    const seen = await s.film.page.evaluate(async () => {
      const v = document.querySelector('video');
      const listeners = new Set(), timers = new Set();
      let seeks = 0;
      v.addEventListener('seeking', () => seeks++);
      const add = v.addEventListener, remove = v.removeEventListener;
      v.addEventListener = function (type, fn, ...args) {
        if (type === 'loadeddata') listeners.add(fn);
        add.call(this, type, fn, ...args);
      };
      v.removeEventListener = function (type, fn, ...args) {
        if (type === 'loadeddata') listeners.delete(fn);
        remove.call(this, type, fn, ...args);
      };
      const timer = window.setTimeout, clear = window.clearTimeout;
      window.setTimeout = (fn, ms, ...args) => {
        const key = timer(fn, ms, ...args);
        if (ms === 10000) timers.add(key);
        return key;
      };
      window.clearTimeout = (key) => { timers.delete(key); clear(key); };
      const frames = [];
      for (const t of [1.025, 1.025, 1.125, 1.125]) {
        await window.film.frame(t);
        const frame = new VideoFrame(v);
        frames.push([frame.timestamp, seeks]);
        frame.close();
      }
      return { frames, listeners: listeners.size, timers: timers.size };
    });
    assert.deepEqual(seen, { frames: [[1_000_000, 1], [1_000_000, 1], [1_100_000, 2], [1_100_000, 2]], listeners: 0, timers: 0 });
  } finally { await s.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('Windows slow seeks accept only a matching picture presented on this attempt after the timeout', { skip: process.platform !== 'win32' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = footage('of-slow-seek-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 5] }] }] }));
  const s = await open(dir);
  try {
    await s.film.seek(0.5);
    const seen = await s.film.page.evaluate(async () => {
      const v = document.getElementById('v');
      const clock = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
      const pending = new Map(), results = [];
      let handle = 0, tries = 0, mode, target;
      v.requestVideoFrameCallback = (cb) => { pending.set(++handle, cb); return handle; };
      v.cancelVideoFrameCallback = (id) => pending.delete(id);
      // Expire the presentation wait before Chromium finishes its real seek. No wall-clock race.
      const timer = window.setTimeout;
      window.setTimeout = (cb, ms, ...args) => {
        if (ms === 1000 && pending.size && (!tries || (mode === 'previous' && tries === 1))) {
          queueMicrotask(cb);
          return 0;
        }
        return timer(cb, ms, ...args);
      };
      Object.defineProperty(v, 'currentTime', { configurable: true, get: clock.get, set(value) {
        const stale = ++tries === 1 && (mode === 'expired' || mode === 'previous');
        clock.set.call(this, stale ? value - 0.1 : value);
      } });
      v.addEventListener('seeked', () => {
        if (mode === 'previous' && tries === 2) return;
        const frame = new VideoFrame(v);
        let mediaTime = frame.timestamp / 1e6;
        frame.close();
        if (tries === 1 && mode === 'mismatch') mediaTime -= 0.1;
        if (tries === 1 && mode === 'previous') mediaTime = target;
        const callbacks = [...pending.values()];
        pending.clear();
        for (const cb of callbacks) cb(0, { mediaTime });
      });
      for ([mode, target] of [['match', 1], ['mismatch', 2], ['expired', 3], ['previous', 4]]) {
        tries = 0;
        const before = window.__filmVideos().shown;
        await window.film.frame(target);
        const frame = new VideoFrame(v);
        results.push([mode, tries, frame.timestamp, window.__filmVideos().shown - before]);
        frame.close();
      }
      return results;
    });
    assert.deepEqual(seen, [
      ['match', 1, 1_000_000, 1],
      ['mismatch', 2, 2_000_000, 1],
      ['expired', 2, 3_000_000, 1],
      ['previous', 3, 4_000_000, 1],
    ]);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Windows exact seeks show the active 30000/1001 source picture at 30 fps and on its own boundaries', {
  skip: process.platform !== 'win32' || !hasFfmpeg, timeout: 30_000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ntsc-browser-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30000/1001:d=2',
    '-c:v', 'libx264', '-threads', '1', '-g', '30', '-video_track_timescale', '30000', join(dir, 'a.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 2] }] }] }));
  const s = await open(dir);
  try {
    const times = [1 / 30, 1001 / 30000, 2 / 30, 0.5, 1, 1.001, 31 / 30, 1 / 30];
    const seen = await s.film.page.evaluate(async (times) => {
      const v = document.getElementById('v'), stamps = [];
      for (const time of times) {
        await window.film.frame(time);
        const frame = new VideoFrame(v);
        stamps.push(frame.timestamp);
        frame.close();
      }
      return stamps;
    }, times);
    assert.deepEqual(seen.map(us => Math.round(us * 30000 / 1001e6)), [0, 1, 1, 14, 29, 30, 30, 0]);
  } finally { await s.close(); }
});

test('Windows presentation retries stay on frame 9 of a 25 fps trim of 60000/1001 footage', { skip: process.platform !== 'win32' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-retry-edge-'));
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=96x54:r=60000/1001:d=4.3',
      '-c:v', 'libx264', '-threads', '1', '-g', '30', '-bf', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', '60000', join(dir, 'a.mp4')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 96, h: 54 }, tracks: [
      { clips: [{ id: 's2-v1', src: 'a.mp4', time: [3.566, 4.266], muted: true }] },
    ] }));
    const s = await open(dir);
    try {
      await s.film.seek(7 / 25);
      const seen = await s.film.page.evaluate(async () => {
        const v = document.getElementById('s2-v1');
        const pending = new Map(), pictures = [];
        let handle = 0;
        // Only the last attempt gets a presentation callback. Keep the real seek,
        // host offset and decoded packet on all three attempts.
        v.requestVideoFrameCallback = (cb) => { pending.set(++handle, cb); return handle; };
        v.cancelVideoFrameCallback = (id) => pending.delete(id);
        v.addEventListener('seeked', () => {
          const frame = new VideoFrame(v);
          const stamp = frame.timestamp;
          frame.close();
          pictures.push([v.currentTime, stamp]);
          if (pictures.length === 3) {
            const callbacks = [...pending.values()];
            pending.clear();
            for (const cb of callbacks) cb(0, { mediaTime: stamp / 1e6 });
          }
        });
        const before = window.__filmVideos().shown;
        await window.film.frame(8 / 25);
        return { pictures, shown: window.__filmVideos().shown - before };
      });
      // 3.566 + 8/25 is just 1.217 ms before the next picture.
      assert.deepEqual(seen.pictures.map(([, stamp]) => stamp), [3870533, 3870533, 3870533]);
      assert.equal(new Set(seen.pictures.map(([time]) => time)).size, 3);
      assert.equal(seen.shown, 1);
    } finally { await s.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Windows strip samples release distant decoders and reuse only a presented picture covering the requested time', { skip: process.platform !== 'win32' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = footage('of-strip-sample-');
  const clips = [10, 11, 12].map((at) => ({ id: `v${at}`, src: 'a.mp4', at, time: [1.025, 1.925] }));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async (cuts) => {
      window.filmHost.stillFrames = true;
      const clock = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
      const results = [];
      for (const { id, at } of cuts) {
        const v = document.getElementById(id);
        let seeks = 0, key = 0;
        const waiting = new Map();
        const present = (mediaTime) => {
          const callbacks = [...waiting.values()];
          waiting.clear();
          for (const cb of callbacks) cb(0, { mediaTime });
        };
        v.requestVideoFrameCallback = (cb) => { waiting.set(++key, cb); return key; };
        v.cancelVideoFrameCallback = (key) => waiting.delete(key);
        // The middle cut reports the wrong frame until explicitly sought again.
        v.addEventListener('loadeddata', () => present(at === 11 ? 0.9 : 1), { once: true });
        Object.defineProperty(v, 'currentTime', { configurable: true, get: clock.get, set(value) {
          clock.set.call(this, value);
          if (++seeks >= 2) queueMicrotask(() => present(1));
        } });
        await window.film.frame(at);
        const frame = new VideoFrame(v);
        results.push({ attached: [...document.querySelectorAll('video[src]')].map((e) => e.id), seeks, decoded: frame.timestamp });
        frame.close();
      }
      return results;
    }, clips);
    assert.deepEqual(seen, [
      { attached: ['v10'], seeks: 1, decoded: 1_000_000 },
      { attached: ['v11'], seeks: 2, decoded: 1_000_000 },
      { attached: ['v12'], seeks: 1, decoded: 1_000_000 },
    ]);
  } finally { await s.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('an exact frame of a video sought there waits for its own frame on screen, not one presented before the seek was done', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-sought-frame-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', at: 1, time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const v = document.querySelector('video');
      await window.film.frame(1);
      /* every frame presented from here, and one more presentation before the seek is done: the old frame shown again
         (a video turning visible), as a slow machine has it */
      const real = v.requestVideoFrameCallback.bind(v);
      const presented = [];
      const watch = () => real((now, meta) => { presented.push(meta.mediaTime); watch(); });
      watch();
      const old = v.currentTime;
      let early = true;
      v.requestVideoFrameCallback = (callback) => {
        if (!early) return real(callback);
        early = false;
        queueMicrotask(() => callback(performance.now(), { mediaTime: old }));
        return 0;
      };
      await window.film.frame(3.25);
      return presented;
    });
    /* 10 frames a second: the frame at 2.25 s of the video is the one from 2.2 s */
    assert.ok(seen.some((m) => Math.abs(m - 2.2) < 0.01), `the frame at 2.25 s was on screen when the frame was done: ${seen}`);
  } finally {
    await s.close();
  }
});

test('a sought frame that is decoded but never presented (a seek just after loading, Chromium) is sought again until it shows', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-unshown-frame-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', at: 1, time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const v = document.querySelector('video');
      await window.film.frame(1);
      /* the first seek's frame is never said to be presented (the picture stays where it was); the next ones are */
      const real = v.requestVideoFrameCallback.bind(v);
      let swallowed = false;
      v.requestVideoFrameCallback = (callback) => {
        if (swallowed) return real(callback);
        swallowed = true;
        return 0;
      };
      const seeks = [];
      v.addEventListener('seeking', () => seeks.push(v.currentTime));
      const t0 = performance.now();
      await window.film.frame(3.25);
      return { seeks, ms: performance.now() - t0, at: v.currentTime };
    });
    assert.equal(seen.seeks.length, 2, `sought again once: ${JSON.stringify(seen)}`);
    assert.ok(Math.abs(seen.at - 2.25) < 0.002, `on the frame for 2.25 s: ${seen.at}`);
    /* the second seek is shown at once: not the last try's long wait */
    assert.ok(seen.ms < 2500, `${Math.round(seen.ms)} ms`);
  } finally {
    await s.close();
  }
});

test('a video clip whose file has no picture (a song kept as an .mp4) is put at its time and not waited for: an export no longer waits five seconds a frame for it', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-sound-video-');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:a', 'aac', join(dir, 'song.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'v', src: 'a.mp4', time: [0, 4] }] },
    { clips: [{ id: 'song', src: 'song.mp4', time: [0, 4] }] },
  ] }));
  const s = await open(dir);
  try {
    assert.equal(await s.film.page.evaluate(() => document.getElementById('song')?.tagName), 'VIDEO', 'placed as a video clip');
    /* the first frame loads the files */
    await s.film.seek(1);
    const took = [];
    for (let f = 11; f < 21; f++) {
      const t0 = performance.now();
      await s.film.seek(f / 10);
      took.push(performance.now() - t0);
    }
    /* before, each ran out every try of the wait for a frame it never presents: five seconds */
    assert.ok(took.every((ms) => ms < 900), `${took.map(Math.round)} ms`);
    const at = await s.film.page.evaluate(() => ['v', 'song'].map((id) => /** @type {HTMLVideoElement} */ (document.getElementById(id)).currentTime));
    assert.ok(at.every((time) => Math.abs(time - 2) < 0.01), `both at 2 s: ${at}`);
    assert.ok(s.film.meta.sounds.some((sound) => /song\.mp4/.test(JSON.stringify(sound))), 'its sound is still the film\'s');
  } finally {
    await s.close();
  }
});

test('a browser that never shows a film\'s video frames: after a few, the film is drawn again where video is shown another way, when there is one; else it fails', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = footage('of-never-shown-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 4] }] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    let asked = 0;
    const film = await FilmPage.open(browser, site.url, 'film.html', { onVideoNotShown: async () => { asked++; return true; } });
    await film.page.evaluate(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0; });
    await film.seek(0.5);
    assert.deepEqual(await film.page.evaluate(() => window.__filmVideos()), { shown: 0, unshown: 1 });
    await film.seek(1.5);
    await assert.rejects(film.seek(2.5), (e) => e instanceof VideoNotShown && /never showed the film's video frames \(3 sought\)/.test(e.message));
    assert.equal(asked, 1);
    assert.deepEqual(await film.page.evaluate(() => window.__filmVideos()), { shown: 0, unshown: 3 });
    await film.close();
    /* with no other way (not Windows, or moved already) it goes on a while, then fails rather than be drawn black */
    const as = await FilmPage.open(browser, site.url, 'film.html', { onVideoNotShown: async () => false });
    await as.page.evaluate(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0; });
    for (let n = 1; n < 12; n++) await as.seek((n * 0.3) % 4);
    await assert.rejects(as.seek(3.9), (e) => e instanceof FrameError && !(e instanceof VideoNotShown) && /never showed the film's video frames \(12 sought\), so its picture would be black/.test(e.message));
    await as.close();
  } finally {
    await browser.close();
    await site.close();
  }
});

/**
 * A folder with a video whose frames do not all last alike, as a phone's screen recording has them: 30 a second, but
 * the one at 0.5 s held a second (a still screen), so they last 44 ms on average, as ffprobe says.
 */
function heldFootage(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=4', '-vf', 'select=lt(n\\,16)+gte(n\\,45)',
    '-fps_mode', 'passthrough', '-pix_fmt', 'yuv420p', '-g', '30', join(dir, 'held.mp4')]);
  return dir;
}

test('a video whose frames do not all last alike (a phone\'s screen recording): a frame held a second is the one shown there at once, not five seconds a frame and counted never shown', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = heldFootage('of-held-frame-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'held.mp4', time: [0, 4] }] }] }));
  const s = await open(dir);
  /* the frame last presented on screen, as the frame callback says it */
  const onScreen = () => s.film.page.evaluate(() => window.__presented);
  try {
    await s.film.seek(0.25);
    await s.film.page.evaluate(() => {
      const v = document.querySelector('video');
      const watch = () => v.requestVideoFrameCallback((_now, meta) => { window.__presented = meta.mediaTime; watch(); });
      watch();
    });
    await s.film.seek(0.5);
    assert.equal(await onScreen(), 0.5);
    const ms = [];
    let picture = null;
    for (const t of [0.9, 1, 1.1, 1.2, 1.3]) {
      const t0 = Date.now();
      await s.film.seek(t);
      ms.push(Date.now() - t0);
      assert.equal(await onScreen(), 0.5, `at ${t}: the frame from 0.5 s`);
      const now = await s.film.capture({ format: 'png' });
      assert.ok(!picture || now.equals(picture), `at ${t}: the same picture`);
      picture = now;
    }
    assert.deepEqual(await s.film.page.evaluate(() => window.__filmVideos()), { shown: 7, unshown: 0 });
    assert.ok(Math.max(...ms) < 900, `${ms} ms`);
    /* past the held frame, the next one: still told from the frame before */
    await s.film.seek(1.55);
    assert.ok(Math.abs(await onScreen() - 1.5333) < 0.001, `at 1.55: the frame from 1.533 s, not ${await onScreen()}`);
    /* watched: a moment in the held frame is not sought again and again for a frame already on screen */
    const seeks = await s.film.page.evaluate(async () => {
      const v = document.querySelector('video');
      await window.__filmEditor.watch(0.6);
      await new Promise((r) => setTimeout(r, 500));
      const sought = [];
      v.addEventListener('seeking', () => sought.push(v.currentTime));
      await window.__filmEditor.watch(1.25);
      await new Promise((r) => setTimeout(r, 2500));
      return sought;
    });
    assert.equal(seeks.length, 1, `sought once: ${seeks}`);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('watched, a still moment whose video frame is decoded but never presented (Chromium) is sought again until it shows', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-unshown-watched-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', at: 1, time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const v = document.querySelector('video');
      /* every frame said presented goes through here; `swallow`: the next one is never said to be (the picture stays
         where it was) */
      const real = v.requestVideoFrameCallback.bind(v);
      let swallow = false;
      v.requestVideoFrameCallback = (callback) => real((now, meta) => {
        if (!swallow) { callback(now, meta); return; }
        swallow = false;
        v.requestVideoFrameCallback(callback);
      });
      await window.__filmEditor.watch(1.5);
      await new Promise((r) => setTimeout(r, 500));
      const seeks = [];
      v.addEventListener('seeking', () => seeks.push(v.currentTime));
      swallow = true;
      const t0 = performance.now();
      await window.__filmEditor.watch(3.25);
      /* the editor is told the moment is drawn at once: the scrub goes on as fast as the decoder */
      const told = performance.now() - t0;
      await new Promise((r) => setTimeout(r, 2500));
      return { seeks, told, swallowed: !swallow };
    });
    assert.ok(seen.swallowed, 'the frame was presented, and not said to be');
    assert.equal(seen.seeks.length, 2, `sought again once: ${JSON.stringify(seen)}`);
    assert.ok(Math.abs(seen.seeks[1] - 2.25) < 0.002, `the same frame: ${seen.seeks[1]}`);
    assert.ok(seen.told < 900, `${Math.round(seen.told)} ms`);
  } finally {
    await s.close();
  }
});

test('a video woken ahead while hidden, then shown: its old frame presented again after the seek is not taken for the sought one', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-stale-frame-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', at: 2, time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const v = document.querySelector('video');
      /* before the clip: its video is woken at its first frame, hidden */
      await window.film.frame(1.5);
      const real = v.requestVideoFrameCallback.bind(v);
      const presented = [];
      const watch = () => real((now, meta) => { presented.push(meta.mediaTime); watch(); });
      watch();
      /* the clip comes on and the browser presents the frame the video holds once more, late: after the seek under
         way is done, as a slow machine has it */
      let late = true;
      v.requestVideoFrameCallback = (callback) => {
        if (!late) return real(callback);
        late = false;
        const old = v.currentTime;
        const fire = () => callback(performance.now(), { mediaTime: old });
        setTimeout(() => (v.seeking ? v.addEventListener('seeked', fire, { once: true }) : fire()), 0);
        return 0;
      };
      await window.film.frame(2.75);
      return presented;
    });
    /* 10 frames a second: the frame at 0.75 s of the video is the one from 0.7 s */
    assert.ok(seen.some((m) => Math.abs(m - 0.7) < 0.01), `the frame at 0.75 s was on screen when the frame was done: ${seen}`);
  } finally {
    await s.close();
  }
});

test('a video coming on is drawn visible before it is sought: a frame made current as it turns visible kept the old picture', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-coming-on-');
  /* `u` first, so how long the file's frames last is known before `v` comes on */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'u', src: 'a.mp4', time: [0, 1] }, { id: 'v', src: 'a.mp4', at: 2, time: [0, 4] },
  ] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const v = document.getElementById('v');
      await window.film.frame(0.5);
      /* before the clip: its video is woken at its first frame, hidden */
      await window.film.frame(1.5);
      let drawn = 0;
      let on = true;
      const count = () => { drawn++; if (on) requestAnimationFrame(count); };
      requestAnimationFrame(count);
      let shown = null;
      new MutationObserver(() => { if (shown == null && v.style.visibility === 'visible') shown = drawn; }).observe(v, { attributeFilter: ['style'] });
      const seeks = [];
      v.addEventListener('seeking', () => seeks.push({ drawn: drawn - shown, visible: v.style.visibility }));
      await window.film.frame(2.75);
      on = false;
      return seeks;
    });
    assert.equal(seen.length, 1, JSON.stringify(seen));
    assert.equal(seen[0].visible, 'visible');
    assert.ok(seen[0].drawn >= 2, `drawn visible ${seen[0].drawn} times before the seek`);
  } finally {
    await s.close();
  }
});

test('on-demand exact frames: a video coming on is drawn visible before it is sought', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = footage('of-coming-on-demand-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'u', src: 'a.mp4', time: [0, 1] }, { id: 'v', src: 'a.mp4', at: 2, time: [0, 4] },
  ] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      window.filmHost.videoOnDemand = true;
      const v = document.getElementById('v');
      await window.film.frame(0.5);
      /* before the clip: its video is woken at its first frame, hidden */
      await window.film.frame(1.5);
      let drawn = 0;
      let on = true;
      const count = () => { drawn++; if (on) requestAnimationFrame(count); };
      requestAnimationFrame(count);
      let shown = null;
      new MutationObserver(() => { if (shown == null && v.style.visibility === 'visible') shown = drawn; }).observe(v, { attributeFilter: ['style'] });
      const seeks = [];
      v.addEventListener('seeking', () => seeks.push({ drawn: drawn - shown, visible: v.style.visibility }));
      await window.film.frame(2.75);
      on = false;
      return seeks;
    });
    assert.equal(seen.length, 1, JSON.stringify(seen));
    assert.equal(seen[0].visible, 'visible');
    assert.ok(seen[0].drawn >= 2, `drawn visible ${seen[0].drawn} times before the seek`);
  } finally {
    await s.close();
  }
});

test('an edit that splits, adds, removes or moves clips to a new track changes the film in place, without loading it again', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = footage('of-inplace-');
  writeFileSync(join(dir, 'title.html'), page('title', 2));
  const film = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'v0', src: 'a.mp4', time: [0, 2] }, { id: 'v1', src: 'b.mp4', at: 2 }] },
    { clips: [{ id: 'hum', src: 'hum.wav', time: [0, 6] }] },
  ] };
  writeFileSync(join(dir, 'film.html'), filmHtml(film));
  const s = await open(dir);
  const update = (value) => s.film.page.evaluate((v) => window.__filmEditor.update(v), value);
  const spans = () => s.film.page.evaluate(() => window.__filmSpans().map((c) => [c.id, c.at, c.end]));
  const ids = () => s.film.page.evaluate(() => [...document.querySelectorAll('body > section')].map((sec) => [...sec.children].map((el) => el.id)));
  try {
    await s.film.page.evaluate(() => { window.__same = true; });
    assert.deepEqual(await spans(), [['v0', 0, 2], ['v1', 2, 8], ['hum', 0, 6]]);
    /* ⌘B at 5 in the clip that plays to its file's end: its second half plays to the end too */
    film.tracks[0].clips = [{ id: 'v0', src: 'a.mp4', time: [0, 2] }, { id: 'v1', src: 'b.mp4', at: 2, time: [0, 3] }, { id: 'v1-2', src: 'b.mp4', at: 5, time: [3] }];
    assert.equal(await update(film), true);
    assert.deepEqual(await spans(), [['v0', 0, 2], ['v1', 2, 5], ['v1-2', 5, 8], ['hum', 0, 6]]);
    assert.deepEqual(await ids(), [['v0', 'v1', 'v1-2'], ['hum']]);
    await s.film.seek(6);
    const second = (await videosNow(s.film)).find((v) => v.id === 'v1-2');
    assert.ok(second.shown && second.ready && Math.abs(second.time - 4) < 0.01, JSON.stringify(second));
    /* a page added, the first video deleted, the sound detached to a track of its own */
    film.tracks = [
      { clips: [{ id: 'title', src: 'title.html', at: 0.5 }] },
      { clips: [{ id: 'v1', src: 'b.mp4', at: 2, time: [0, 3] }, { id: 'v1-2', src: 'b.mp4', at: 5, time: [3] }] },
      { clips: [{ id: 'hum', src: 'hum.wav', time: [0, 6] }] },
      { clips: [{ id: 'v1-sound', src: 'b.mp4', sound: true, at: 2, time: [0, 3] }] },
    ];
    assert.equal(await update(film), true);
    assert.deepEqual(await spans(), [['title', 0.5, 2.5], ['v1', 2, 5], ['v1-2', 5, 8], ['hum', 0, 6], ['v1-sound', 2, 5]]);
    assert.deepEqual((await s.film.page.evaluate(() => window.__filmSounds())).map((x) => x.clip), ['v1', 'v1-2', 'hum', 'v1-sound']);
    assert.equal(await s.film.page.evaluate(() => document.querySelector('#v0')), null, 'the deleted clip\'s element is gone');
    await s.film.seek(1);
    assert.equal(await s.film.page.evaluate(() => document.querySelector('#title').style.visibility), 'visible', 'the new page draws');
    /* a file that is not there: the film is loaded again (which says why) */
    assert.equal(await update({ ...film, tracks: [...film.tracks, { clips: [{ id: 'gone', src: 'gone.mp4' }] }] }), false);
    assert.equal(await s.film.page.evaluate(() => window.__same), true, 'the same page all along');
  } finally {
    await s.close();
  }
});

test('another stage size changes the film in place: the body, the film\'s size and every clip placed again', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-reshape-'));
  writeFileSync(join(dir, 'wide.html'), `<!doctype html><body style="margin:0"><script>window.film={duration:2,frame(){}}</script></body>`);
  writeFileSync(join(dir, 'chip.html'), page('chip', 2).replace('width:320,height:180', 'width:80,height:40'));
  const film = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'chip', src: 'chip.html', box: { x: 20, y: 30, w: 80 } }] },
    { clips: [{ id: 'wide', src: 'wide.html' }] },
  ] };
  writeFileSync(join(dir, 'film.html'), filmHtml(film));
  const s = await open(dir);
  const frames = () => s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].map((el) => {
    const r = el.getBoundingClientRect();
    return [el.id, el.contentWindow.innerWidth, el.contentWindow.innerHeight, r.left, r.top, r.width, r.height];
  }));
  try {
    await s.film.page.evaluate(() => { window.__same = true; });
    /* 3:4, as Studio writes it: the wide page keeps 320 × 180 as its size, scaled into its box */
    film.stage = { w: 240, h: 320 };
    film.tracks[1].clips[0] = { id: 'wide', src: 'wide.html', size: { w: 320, h: 180 }, box: { x: 0, y: 92, w: 240, h: 135 } };
    /* the head as Studio tells it after writing the file: only its viewport changed */
    const head = filmHead(filmHtml(film));
    assert.equal(await s.film.page.evaluate(([v, h]) => window.__filmEditor.update(v, h), [film, head]), true);
    await s.film.seek(1);
    assert.deepEqual(await s.film.page.evaluate(() => [document.body.style.width, document.body.style.height, window.film.width, window.film.height]), ['240px', '320px', 240, 320]);
    assert.deepEqual(await frames(), [['chip', 80, 40, 20, 30, 80, 40], ['wide', 320, 180, 0, 92, 240, 135]]);
    /* a page without a size of its own or of its clip is laid out at the new stage */
    film.tracks[1].clips[0] = { id: 'wide', src: 'wide.html' };
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), film), true);
    await s.film.seek(1);
    assert.deepEqual((await frames())[1], ['wide', 240, 320, 0, 0, 240, 320]);
    /* other styles in the head: the film has to be loaded again */
    assert.equal(await s.film.page.evaluate(([v, h]) => window.__filmEditor.update(v, h), [film, filmHead(filmHtml(film)).replace('</head>', '<style>p{color:red}</style></head>')]), false);
    assert.equal(await s.film.page.evaluate(() => window.__same), true, 'the same page all along');
  } finally {
    await s.close();
  }
});

test('a text override with line breaks: all the words of an element of <br>s, a <br> at each break; taken away, it is as it was', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-lines-'));
  writeFileSync(join(dir, 'title.html'), `<!doctype html><body style="margin:0"><h1 id="a">Start here,<br>make your film.</h1><p id="b">One line</p><p id="c">Quiet <em>you</em></p>
<script>window.film={duration:2,frame(){}}</script></body>`);
  const film = { stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'title', src: 'title.html', overrides: [
    { at: '#a', text: 'From here,\nyour own\nfilm.' }, { at: '#b', text: 'Two\nlines' }, { at: '#c', text: 'Loud' },
  ] }] }] };
  writeFileSync(join(dir, 'film.html'), filmHtml(film));
  const s = await open(dir);
  const html = () => s.film.page.evaluate(() => {
    const doc = document.querySelector('iframe').contentDocument;
    return ['a', 'b', 'c'].map((id) => doc.getElementById(id).innerHTML);
  });
  try {
    await s.film.seek(1);
    assert.deepEqual(await html(), ['From here,<br>your own<br>film.', 'Two<br>lines', 'Loud<em>you</em>']);
    film.tracks[0].clips[0].overrides = [];
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), film), true);
    await s.film.seek(1);
    assert.deepEqual(await html(), ['Start here,<br>make your film.', 'One line', 'Quiet <em>you</em>']);
  } finally {
    await s.close();
  }
});

test('a film of many pages keeps only a few open: one far from the playhead is closed, and opened again draws as before', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-pages-'));
  const clips = [];
  for (let i = 0; i < 12; i++) {
    /* each with a canvas: a page that may draw in 3D, of which a browser keeps few (one of words alone is light: below) */
    writeFileSync(join(dir, `p${i}.html`), `<!doctype html><body style="margin:0"><canvas width="4" height="4"></canvas><p id="w"></p><p id="o">own</p>
<script>window.film={duration:1,frame(t){document.getElementById('w').textContent='p${i} '+t.toFixed(2)}}</script></body>`);
    clips.push({ id: `p${i}`, src: `p${i}.html`, at: i, ...(i === 11 ? { overrides: [{ at: '#o', text: 'tweaked' }] } : {}) });
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  const s = await open(dir);
  const now = () => s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => {
    const doc = f.contentWindow?.film ? f.contentDocument : null;
    return doc ? `${doc.getElementById('w').textContent}|${doc.getElementById('o').textContent}` : null;
  }));
  try {
    assert.equal(s.film.meta.duration, 12, 'every page\'s length is known, the closed ones\' too');
    assert.ok((await now()).filter(Boolean).length <= 8, 'loaded: no more than 8 open');
    await s.film.seek(11.5);
    let pages = await now();
    assert.equal(pages[11], 'p11 0.50|tweaked', 'opened, drawn at its moment, its tweak on it');
    assert.ok(pages.filter(Boolean).length <= 8, `no more than 8 open: ${pages}`);
    await s.film.seek(0.25);
    pages = await now();
    assert.equal(pages[0], 'p0 0.25|own');
    assert.ok(pages.filter(Boolean).length <= 8, `${pages}`);
    const retained = await s.film.page.evaluate(() => window.__filmEditor.stage.clips()
      .filter((c) => !c.awake && (c.weighed || c.primed || c.child || c.win)).map((c) => c.id));
    assert.deepEqual(retained, [], 'closing the page also releases its document from the weight and warm-up caches');
    await s.film.seek(11.75);
    assert.equal((await now())[11], 'p11 0.75|tweaked', 'closed and opened again: the same page');
  } finally {
    await s.close();
  }
});

test('drawn at 4K for an export, a film keeps a quarter of its pages in 3D open (two at least), loaded and drawn: each holds four times as much', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-pages-4k-'));
  const clips = [];
  for (let i = 0; i < 6; i++) {
    writeFileSync(join(dir, `p${i}.html`), `<!doctype html><body style="margin:0"><canvas width="4" height="4"></canvas><p id="w"></p>
<script>window.film={duration:1,frame(t){document.getElementById('w').textContent='p${i} '+t.toFixed(2)}}</script></body>`);
    clips.push({ id: `p${i}`, src: `p${i}.html`, at: i });
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips }] }));
  const opened = (s) => s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => (f.contentWindow?.film ? f.contentDocument.getElementById('w').textContent || 'open' : null)));
  try {
    /* One Prompt's eight such pages, all open as loaded, took over 4 GB of the browser's GPU process at 4K: stopped */
    const big = await open(dir, { scale: 2 });
    try {
      assert.ok((await opened(big)).filter(Boolean).length <= 2, `loaded: ${await opened(big)}`);
      for (let i = 0; i < 6; i++) {
        await big.film.seek(i + 0.5);
        const pages = await opened(big);
        assert.equal(pages[i], `p${i} 0.50`);
        assert.ok(pages.filter(Boolean).length <= 2, `at ${i + 0.5}: ${pages}`);
      }
    } finally { await big.close(); }
    /* at 1080p as before: all of them */
    const small = await open(dir);
    try {
      await small.film.seek(5.5);
      assert.equal((await opened(small)).filter(Boolean).length, 6);
    } finally { await small.close(); }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pages of words and pictures alone are light: many more of them stay open, so a jump back to one draws at once', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-light-pages-'));
  const clips = [];
  for (let i = 0; i < 30; i++) {
    writeFileSync(join(dir, `p${i}.html`), `<!doctype html><body style="margin:0"><p id="w"></p>
<script>window.opened=(window.opened??0)+1;window.film={duration:1,frame(t){document.getElementById('w').textContent='p${i} '+t.toFixed(2)}}</script></body>`);
    clips.push({ id: `p${i}`, src: `p${i}.html`, at: i });
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  const s = await open(dir);
  const open_ = () => s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => (f.contentWindow?.film ? `open ${f.contentDocument.getElementById('w').textContent}` : null)));
  try {
    const loaded = (await open_()).filter(Boolean).length;
    assert.ok(loaded > 8 && loaded <= 24, `more than the few a film in 3D keeps, never more than 24: ${loaded}`);
    await s.film.seek(2.5);
    await s.film.seek(20.5);
    /* back to one shown before: still open, the same document (not loaded again), drawn at its moment */
    const mark = await s.film.page.evaluate(() => { const w = document.querySelectorAll('iframe')[2].contentWindow; w.kept = true; return Boolean(w.film); });
    assert.equal(mark, true, 'the page shown before stayed open');
    await s.film.seek(2.25);
    assert.deepEqual(await s.film.page.evaluate(() => { const w = document.querySelectorAll('iframe')[2].contentWindow; return [w.kept, w.opened, w.document.getElementById('w').textContent]; }), [true, 1, 'p2 0.25']);
    assert.ok((await open_()).filter(Boolean).length <= 24);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a clip\'s animation without a fill plays again when the playhead goes back before its end: the same t, the same picture', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-anim-again-'));
  writeFileSync(join(dir, 'card.html'), page('card', 6));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, keyframes: { slide: 'from { translate: 0 0 } to { translate: 100px 0 }' }, tracks: [
    { clips: [{ id: 'a', src: 'card.html', time: [0, 6], style: 'animation: slide 1s linear' }] },
    { clips: [{ id: 'b', src: 'card.html', at: 6, time: [0, 2], style: 'animation: slide 1s linear both' }] },
  ] }));
  const s = await open(dir);
  const at = async (t, id = 'a') => { await s.film.seek(t); return s.film.page.evaluate((id) => getComputedStyle(document.getElementById(id)).translate, id); };
  try {
    assert.equal(await at(0.5), '50px');
    /* past its end it is neither running nor in effect: its element is where it was without it */
    assert.equal(await at(3), 'none');
    assert.equal(await at(0.5), '50px', 'held again once the playhead is back inside it');
    assert.equal(await at(0.25), '25px');
    /* a clip that is off is not held frame after frame, yet is at its own time as soon as it comes on */
    assert.equal(await at(6.5, 'b'), '50px');
    assert.equal(await at(0.75), '75px');
    assert.equal(await at(7.5, 'b'), '100px');
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a drag\'s moment is drawn at once with what is there: a page not open is left out of that frame, begins to open then, and is drawn in once it is', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-drag-'));
  const clips = [];
  for (let i = 0; i < 12; i++) {
    writeFileSync(join(dir, `p${i}.html`), `<!doctype html><body style="margin:0"><canvas width="4" height="4"></canvas><p id="w"></p>
<script>window.film={duration:1,frame(t){document.getElementById('w').textContent='p${i} '+t.toFixed(2)}}</script></body>`);
    clips.push({ id: `p${i}`, src: `p${i}.html`, at: i });
  }
  writeFileSync(join(dir, 'under.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#0a0"/></svg>');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }, { clips: [{ id: 'under', src: 'under.svg', time: [0, 12] }] }] }));
  const s = await open(dir);
  const state = () => s.film.page.evaluate(() => ({
    open: [...document.querySelectorAll('iframe')].map((f) => (f.contentWindow?.film ? f.contentDocument.getElementById('w').textContent : null)),
    seen: [...document.querySelectorAll('iframe, img')].filter((el) => el.style.visibility === 'visible').map((el) => el.id),
  }));
  try {
    /* shown at its start: the page there is open, and of twelve that each draw on a canvas no more than eight, even
       once the film has stood long enough to open the ones it may keep (see the next test) */
    await s.film.page.evaluate(() => window.__filmEditor.watch(0.5));
    await new Promise((r) => setTimeout(r, 2500));
    const shut = (await state()).open.flatMap((text, i) => (text == null ? [i] : []));
    assert.equal(shut.length, 4, `eight are open, four are not: ${shut}`);
    const [pass] = shut;
    /* a drag passes over a page not open: drawn at once, without it; what is under it shows, and with that picture
       in the frame the page before it goes */
    const passed = await s.film.page.evaluate(async ({ t, pass }) => {
      /* the film's asks to draw again, counted from the drag on (a small page can open before the test could look
         again: on the Mac runner one opened between two round trips, and an ask counted only from then never came):
         those made once the page is open */
      window.askedOpen = 0;
      window.__filmEditor.redraw = () => { if (document.querySelectorAll('iframe')[pass].contentWindow?.film) window.askedOpen += 1; };
      const whole = window.__filmEditor.canScrub(t);
      const t0 = performance.now();
      const drawn = await window.__filmEditor.watch(t, null, { scrub: true });
      return { whole, drawn, quick: performance.now() - t0 < 100 };
    }, { t: pass + 0.5, pass });
    /* drawn, and said to be without a page: whoever asked may have the whole picture of the moment to show */
    assert.deepEqual(passed, { whole: false, drawn: 'partial', quick: true });
    let now = await state();
    assert.deepEqual(now.seen, ['under'], 'the rest of the picture is drawn, and the page left behind is gone');
    /* the page begins to open at that frame, with no wait for the drag to slow: the film says to draw again once it
       is open, and the next frame has it */
    const opened = await s.film.page.evaluate(async (at) => {
      const clock = window.filmHost?.now ?? performance.now.bind(performance);
      const t0 = clock();
      while (!window.askedOpen && clock() - t0 < 5000) await new Promise((r) => setTimeout(r, 20));
      await window.__filmEditor.watch(at + 0.5, null, { scrub: true });
      return window.askedOpen;
    }, pass);
    assert.ok(opened >= 1, 'the film asks for the moment to be drawn again once the page is open');
    now = await state();
    assert.equal(now.open[pass], `p${pass} 0.50`);
    assert.deepEqual(now.seen.sort(), [`p${pass}`, 'under']);
    /* a drag across the others opens one at a time, and never more than may stay open */
    const others = shut.slice(1);
    await s.film.page.evaluate(async (list) => { for (const t of list) await window.__filmEditor.watch(t, null, { scrub: true }); }, others.map((i) => i + 0.5));
    const opening = await s.film.page.evaluate(() => [...document.querySelectorAll('iframe')].filter((f) => f.getAttribute('src') && f.getAttribute('src') !== 'about:blank' && !f.contentWindow?.film).length);
    assert.ok(opening <= 1, `one page opening at a time while the drag moves: ${opening}`);
    /* the drag rests (or ends) on a page not open: a host has it opened (prepareSeekPages), then the moment is whole */
    const rest = others.at(-1);
    await s.film.page.evaluate(async (t) => { await window.__filmEditor.watch(t, null, { scrub: true }); await window.__filmEditor.prepareSeekPages(t); await window.__filmEditor.watch(t); }, rest + 0.5);
    now = await state();
    assert.equal(now.open[rest], `p${rest} 0.50`);
    assert.deepEqual(now.seen.sort(), [`p${rest}`, 'under']);
    assert.ok(now.open.filter((text) => text != null).length <= 8, `no more than 8 open: ${now.open}`);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a film that stands opens the pages it may keep before they are needed; a drag onto one still opening keeps the picture that was there', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-warm-'));
  const clips = [];
  /* twelve pages of words, each a scene with two pages of its own: light together, all of them may stay open. The
     last one takes a while to come ready, as a scene with many pictures does */
  writeFileSync(join(dir, 'card.html'), '<!doctype html><body style="margin:0"><p>card</p><script>window.film={duration:1,frame(){}}</script></body>');
  for (let i = 0; i < 12; i++) {
    writeFileSync(join(dir, `p${i}.html`), `<!doctype html><body style="margin:0;background:#${i % 2 ? '246' : '642'}"><iframe src="card.html"></iframe><iframe src="card.html"></iframe><p id="w"></p>
<script>window.film={duration:1,${i === 11 ? 'ready:new Promise((r)=>setTimeout(r,1800)),' : ''}frame(t){document.getElementById('w').textContent='p${i} '+t.toFixed(2)}}</script></body>`);
    /* its length is said, so the film need not open it to know */
    clips.push({ id: `p${i}`, src: `p${i}.html`, at: i, time: [0, 1] });
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  /* as an editor's preview loads it (film-missing=skip): up without opening the pages whose length is said */
  const site = await serve(dir);
  const browser = await launch();
  const film = await browser.newPage();
  const s = { film: { page: film }, close: async () => { await browser.close(); await site.close(); } };
  const state = () => s.film.page.evaluate(() => ({
    open: [...document.querySelectorAll('iframe')].map((f) => (f.contentWindow?.film ? f.contentDocument.getElementById('w').textContent : null)),
    seen: [...document.querySelectorAll('iframe, img')].filter((el) => el.style.visibility === 'visible').map((el) => el.id),
  }));
  try {
    await film.goto(`${site.url}/film.html?film-missing=skip`);
    await film.waitForFunction(() => Boolean(window.film));
    await film.evaluate(() => window.film.ready);
    await s.film.page.evaluate(() => window.__filmEditor.watch(0.5));
    let now = await state();
    assert.equal(now.open[11], null, 'the last page is not open as the first frame is drawn');
    /* a drag onto the page still opening, with no other picture in the film there: the frame is said to be without
       it, and the page that was in sight stays (a moment of the scene before, not a black picture) */
    const dragged = await s.film.page.evaluate(() => window.__filmEditor.watch(11.5, null, { scrub: true }));
    assert.equal(dragged, 'partial');
    now = await state();
    assert.deepEqual(now.seen, ['p0'], 'the picture that was there stays until the page is open');
    /* nothing more asked of it: standing, the film opens the rest, nearest first, the slow one too */
    for (let i = 0; i < 100 && (await state()).open.some((text) => text == null); i++) await new Promise((r) => setTimeout(r, 100));
    now = await state();
    assert.deepEqual(now.open.map((text) => text != null), Array(12).fill(true), `every page is open: ${now.open}`);
    /* the slow one is ready a moment after its document is there */
    await s.film.page.waitForFunction(() => window.__filmEditor.canScrub(11.5), null, { timeout: 10_000 });
    /* and a drag anywhere is whole at once */
    const whole = await s.film.page.evaluate(async () => {
      const said = [];
      for (const t of [11.5, 3.5, 8.5, 0.5]) { const t0 = performance.now(); said.push([await window.__filmEditor.watch(t, null, { scrub: true }), performance.now() - t0 < 100]); }
      return said;
    });
    assert.deepEqual(whole, Array(4).fill([true, true]));
    assert.deepEqual((await state()).seen, ['p0']);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('watched, a video is given its file at the frame it is wanted at, and a file still loading for a moment left behind is let go', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-wake-at-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=12', '-pix_fmt', 'yuv420p', '-g', '15', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'a', src: 'clip.mp4', time: [1, 3] }, { id: 'b', src: 'clip.mp4', at: 2, time: [6, 8] }, { id: 'c', src: 'clip.mp4', at: 4, time: [9, 11] },
  ] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const el = (id) => document.getElementById(id);
      const seeks = { a: 0, b: 0, c: 0 };
      for (const id of ['a', 'b', 'c']) el(id).addEventListener('seeking', () => { seeks[id] += 1; });
      /* the first one shown: how long this file's frames last is asked of the host with it */
      await window.__filmEditor.watch(0.5);
      await new Promise((r) => setTimeout(r, 600));
      seeks.b = 0;
      /* another clip of the file, cold: loaded at its frame, which is not sought a second time */
      const presented = new Promise((done) => { el('b').requestVideoFrameCallback((now, meta) => done(meta.mediaTime)); setTimeout(() => done(null), 3000); });
      const drawn = await window.__filmEditor.watch(3, null, { scrub: true });
      const b = { drawn, at: el('b').currentTime, seeks: seeks.b, frame: await presented, ready: el('b').readyState };
      /* a moment asked for and left at once: its file, still loading, is let go for the one wanted now */
      void window.__filmEditor.watch(5, null, { scrub: true });
      const loadingC = el('c').hasAttribute('src');
      const back = await window.__filmEditor.watch(3.5, null, { scrub: true });
      return { b, loadingC, back, cLetGo: !el('c').hasAttribute('src'), bAt: el('b').currentTime };
    });
    assert.equal(seen.b.drawn, true);
    assert.ok(Math.abs(seen.b.at - 7.001) < 2e-3, `the clip's frame at 3 s is its file's 7 s: ${seen.b.at}`);
    assert.equal(seen.b.seeks, 1, 'sought once, as its file loaded');
    assert.ok(seen.b.frame != null && Math.abs(seen.b.frame - 7) < 0.04, `and that frame is the one on screen: ${seen.b.frame}`);
    assert.equal(seen.loadingC, true);
    assert.equal(seen.back, true);
    assert.equal(seen.cLetGo, true, 'the file for the moment left behind is not left to load');
    assert.ok(Math.abs(seen.bAt - 7.501) < 2e-3);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page Windows had no network buffer for (net::ERR_NO_BUFFER_SPACE) is loaded again; another failure is not', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-no-buffer-'));
  writeFileSync(join(dir, 'p.html'), page('hello', 1));
  const site = await serve(dir);
  const browser = await launch();
  /** The browser, its pages' first `n` loads failing with `why` as Chromium says it. */
  const failing = (/** @type {number} */ n, /** @type {string} */ why) => {
    const loads = { count: 0 };
    return { loads, browser: /** @type {any} */ ({ newContext: async (/** @type {any} */ o) => {
      const context = await browser.newContext(o);
      const newPage = context.newPage.bind(context);
      context.newPage = async () => {
        const p = await newPage();
        const goto = p.goto.bind(p);
        p.goto = async (url, opts) => (++loads.count <= n ? Promise.reject(new Error(`page.goto: ${why} at ${url}`)) : goto(url, opts));
        return p;
      };
      return context;
    } }) };
  };
  try {
    let f = failing(2, 'net::ERR_NO_BUFFER_SPACE');
    const film = await FilmPage.open(f.browser, site.url, 'p.html');
    assert.equal(film.meta.duration, 1);
    assert.equal(f.loads.count, 3);
    await film.close();
    f = failing(3, 'net::ERR_NO_BUFFER_SPACE');
    await assert.rejects(FilmPage.open(f.browser, site.url, 'p.html'), /ERR_NO_BUFFER_SPACE/);
    /* one cut off as it loaded, too (#899) */
    f = failing(1, 'net::ERR_ABORTED');
    await (await FilmPage.open(f.browser, site.url, 'p.html')).close();
    assert.equal(f.loads.count, 2);
    f = failing(1, 'net::ERR_CONNECTION_REFUSED');
    await assert.rejects(FilmPage.open(f.browser, site.url, 'p.html'), /ERR_CONNECTION_REFUSED/);
    assert.equal(f.loads.count, 1);
  } finally {
    await browser.close();
    await site.close();
  }
});

test('a host waits for a film as long as it keeps loading; a page that never gets further fails in time', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-progress-'));
  /* five pages ready one after another, 0.5 s apart: 2.5 s in all, longer than the host waits without news */
  for (let i = 1; i <= 5; i++) {
    writeFileSync(join(dir, `p${i}.html`), `<!doctype html><script>window.film={duration:1,width:320,height:180,ready:new Promise((r)=>setTimeout(r,${i * 500})),frame(){}}</script>`);
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: Array.from({ length: 5 }, (_, i) => ({ clips: [{ src: `p${i + 1}.html` }] })) }));
  writeFileSync(join(dir, 'slow.html'), '<!doctype html><script>window.film={duration:1,ready:new Promise((r)=>setTimeout(r,2500)),frame(){}}</script>');
  const site = await serve(dir);
  const browser = await launch();
  try {
    const film = await FilmPage.open(browser, site.url, 'film.html', { readyMs: 1200 });
    assert.equal(film.meta.duration, 1);
    await film.close();
    await assert.rejects(FilmPage.open(browser, site.url, 'slow.html', { readyMs: 1200 }), /film\.ready did not finish within 1\.2 s/);
  } finally {
    await browser.close();
    await site.close();
  }
});

test('look\'s check and a render of a film of many video clips: the same t draws the same picture, every frame there', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const { look } = await import('./look.mjs');
  const { render } = await import('./render.mjs');
  const dir = footage('of-lazy-look-');
  writeFileSync(join(dir, 'film.html'), filmHtml(manyCuts()));
  const r = await look([dir], { count: 8 });
  /* a check that failed keeps what it drew for CI to upload: the two pictures of the t that differed */
  if (r.ok === false && process.env.OPENFILM_TEST_ARTIFACTS) {
    const kept = join(process.env.OPENFILM_TEST_ARTIFACTS, 'many-video-clips');
    cpSync(join(dir, '.openfilm/cache/look'), kept, { recursive: true });
    writeFileSync(join(kept, 'look.txt'), `${r.lines.join('\n')}\n`);
  }
  assert.notEqual(r.ok, false, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /same t, same picture/);
  const { out } = await render([dir], { fps: 10, workers: 2, onProgress: () => {} });
  const facts = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames:format=duration', '-of', 'json', out], { encoding: 'utf8' }));
  assert.equal(Number(facts.streams.find((st) => st.codec_type === 'video').nb_read_frames), 150);
  assert.ok(Math.abs(Number(facts.format.duration) - 15) < 0.1, facts.format.duration);
});

test('fades: a clip\'s picture shows its own opacity times its ramp at t, the same at the same t; its sound carries them', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-fade-'));
  writeFileSync(join(dir, 'red.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="red"/></svg>');
  writeFileSync(join(dir, 'p.html'), page('p', 4));
  writeFileSync(join(dir, 'hum.wav'), silence(3));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'red.svg', id: 'red', at: 1, time: [0, 4], style: 'opacity: 0.8', overrides: [{ fade: [1, 0.5] }] }] },
    { clips: [{ src: 'p.html', id: 'p', overrides: [{ fade: [0, 2] }] }] },
    { clips: [{ src: 'hum.wav', id: 'hum', time: [0, 2], overrides: [{ fade: [0.25, 0.5] }] }] },
  ] }));
  const s = await open(dir);
  try {
    const opacity = async (t) => {
      await s.film.seek(t);
      return s.film.page.evaluate(() => [...document.querySelectorAll('img, iframe')].map((el) => Math.round(Number(getComputedStyle(el).opacity) * 1000) / 1000));
    };
    /* red: 1 s in from its start at 1 s, 0.5 s out to its end at 5 s, of its own 0.8; p: 2 s out to its end at 4 s */
    assert.deepEqual(await opacity(1.5), [0.4, 1]);
    assert.deepEqual(await opacity(3), [0.8, 0.5]);
    assert.equal((await opacity(4.75))[0], 0.4);
    assert.deepEqual(await opacity(1.5), [0.4, 1], 'the same t, the same picture, whatever came before');
    /* an editor reads the clip's own opacity, not the fade's */
    const look = await s.film.page.evaluate(() => window.__filmSpans().find((c) => c.id === 'red').look.opacity);
    assert.equal(look, '0.8');
    assert.deepEqual(s.film.meta.sounds.map((x) => x.fade), [[0.25, 0.5]]);
  } finally {
    await s.close();
  }
});

test('watched, a film shows the video on at the moment first asked for, sought once its file is there (at its first second too)', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-first-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=10:duration=4', '-pix_fmt', 'yuv420p', join(dir, 'red.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'first', src: 'red.mp4', time: [0, 2] },
    { id: 'later', src: 'red.mp4', at: 2, time: [1, 3] },
  ] }] }));
  const s = await open(dir);
  try {
    for (const [t, id, want] of [[0, 'first', 0], [2.5, 'later', 1.5]]) {
      /* a page just loaded, as Studio's preview comes up: nothing drawn yet, the first moment asked for by a person */
      await s.film.page.reload();
      /* window.film may not be there yet when the reload resolves */
      await s.film.page.waitForFunction(() => Boolean(window.film));
      await s.film.page.evaluate(() => window.film.ready);
      const seen = await s.film.page.evaluate(async ([t, id]) => {
        const v = document.getElementById(id);
        let seeks = 0;
        v.addEventListener('seeked', () => { seeks++; });
        await window.__filmEditor.watch(t);
        return { shown: v.style.visibility, ready: v.readyState >= 2, time: v.currentTime, seeks };
      }, [t, id]);
      assert.equal(seen.shown, 'visible');
      assert.ok(seen.ready && Math.abs(seen.time - want) < 0.01 && seen.seeks >= 1, `${id} at ${t}: ${JSON.stringify(seen)}`);
      /* a person sees it: sought is decoded, and the compositor shows it a moment later (not black until the
         playhead moves) */
      const centre = async () => {
        const png = (await s.film.capture({ format: 'png' })).toString('base64');
        return s.film.page.evaluate(async (data) => {
          const img = new Image();
          img.src = `data:image/png;base64,${data}`;
          await img.decode();
          const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
          const g2 = c.getContext('2d');
          g2.drawImage(img, 0, 0);
          return [...g2.getImageData(img.width >> 1, img.height >> 1, 1, 1).data];
        }, png);
      };
      let [r, g, b] = await centre();
      for (let i = 0; i < 20 && !(r > 200); i++) {
        await new Promise((done) => setTimeout(done, 100));
        [r, g, b] = await centre();
      }
      assert.ok(r > 200 && g < 80 && b < 80, `${id} at ${t}: the video's picture, not black (${r}, ${g}, ${b})`);
    }
  } finally {
    await s.close();
  }
});

/** The colour at the middle of the film's picture now, as a person sees it (r, g, b). */
async function middleColour(film) {
  const png = (await film.capture({ format: 'png' })).toString('base64');
  return film.page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return [...g.getImageData(img.width >> 1, img.height >> 1, 1, 1).data].slice(0, 3);
  }, png);
}

test('the first exact frame of a trimmed page shows the video frame its own seek awaited', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-first-page-seek-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=24:d=1',
      '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=24:d=1', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0',
      '-c:v', 'libx264', '-g', '48', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', join(dir, 'source.mp4')]);
    writeFileSync(join(dir, 'page.html'), `<!doctype html><body style="margin:0">
      <video id="v" muted preload="auto" src="source.mp4" style="width:320px;height:180px"></video>
      <script>const v=document.querySelector('video'); window.film={width:320,height:180,duration:2,
        ready:v.readyState>=2?Promise.resolve():new Promise(r=>v.addEventListener('loadeddata',r,{once:true})),
        async frame(t){const target=(Math.floor(t*24)+0.5)/24;
          if(Math.abs(v.currentTime-target)<0.00001)return;
          const landed=new Promise(r=>v.addEventListener('seeked',r,{once:true}));v.currentTime=target;await landed;}};</script>`);
    const clips = Array.from({ length: 6 }, (_, i) => {
      const from = i % 2 ? 0.25 : 1.5;
      return { id: 'page-' + i, src: 'page.html', at: i * 0.25, time: [from, from + 0.25] };
    });
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
    const s = await open(dir);
    try {
      for (let i = 0; i < clips.length; i++) {
        await s.film.seek(i * 0.25);
        const [red, , blue] = await middleColour(s.film);
        assert.ok(i % 2 ? red - blue > 140 : blue - red > 140, `first frame of page ${i} has red ${red}, blue ${blue}`);
      }
    } finally { await s.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an edit that puts a new video on at the moment shown has its frame ready before the edit shows: the picture is never black for it', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-cue-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=10:duration=4', '-pix_fmt', 'yuv420p', join(dir, 'red.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'r', src: 'red.mp4', time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    await s.film.page.evaluate(() => window.__filmEditor.watch(2.5));
    /* ⌘B at 2: the second half is a clip of its own, a new element whose file is not loaded */
    const split = { stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'r', src: 'red.mp4', time: [0, 2] }, { id: 'r-2', src: 'red.mp4', at: 2, time: [2, 4] }] }] };
    const changed = await s.film.page.evaluate(async (film) => {
      const ok = await window.__filmEditor.update(film);
      const fresh = document.getElementById('r-2'), old = document.getElementById('r');
      return { ok, ready: fresh.readyState >= 2, time: fresh.currentTime, fresh: fresh.style.visibility, old: old.style.visibility };
    }, split);
    /* changed: the new video was loaded and sought to its frame before the change showed, and shows at once (the old
       one is let go when the moment is drawn again) */
    assert.deepEqual({ ...changed, time: Math.round(changed.time * 100) / 100 }, { ok: true, ready: true, time: 2.5, fresh: 'visible', old: 'visible' });
    const drawn = await s.film.page.evaluate(async () => {
      await window.__filmEditor.watch(2.5);
      return { fresh: document.getElementById('r-2').style.visibility, old: document.getElementById('r').style.visibility };
    });
    assert.deepEqual(drawn, { fresh: 'visible', old: 'hidden' }, 'drawn again: the new video shows the frame it was given');
    let [r, g, b] = await middleColour(s.film);
    for (let i = 0; i < 20 && !(r > 200); i++) {
      await new Promise((done) => setTimeout(done, 100));
      [r, g, b] = await middleColour(s.film);
    }
    assert.ok(r > 200 && g < 80 && b < 80, `the video's picture, not black (${r}, ${g}, ${b})`);
  } finally {
    await s.close();
  }
});

test('a clip\'s look changed (an inspector\'s value, an edit) keeps its fade on screen; a clip added is out of sight until drawn', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-fade-look-'));
  writeFileSync(join(dir, 'red.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="red"/></svg>');
  /* a page that takes a while to be ready: added by an edit, it loads where nobody sees it */
  writeFileSync(join(dir, 'slow.html'), '<!doctype html><body style="margin:0;background:#0f0"><script>window.film={duration:1,width:320,height:180,ready:new Promise((r)=>setTimeout(r,800)),frame(){}}</script></body>');
  const red = { src: 'red.svg', id: 'red', at: 1, time: [0, 4], style: 'opacity: 0.8', overrides: [{ fade: [1, 0.5] }] };
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [red] }] }));
  const s = await open(dir);
  const opacity = () => s.film.page.evaluate(() => Math.round(Number(getComputedStyle(document.getElementById('red')).opacity) * 1000) / 1000);
  try {
    await s.film.page.evaluate(() => window.__filmEditor.watch(1.5));
    assert.equal(await opacity(), 0.4, 'half way in, of its own 0.8');
    await s.film.page.evaluate(() => window.__filmEditor.stage.look('red', 'opacity: 0.5'));
    assert.equal(await opacity(), 0.25, 'a look shown: its own 0.5, still half way in');
    await s.film.page.evaluate(() => window.__filmEditor.stage.look('red', null));
    assert.equal(await opacity(), 0.4);
    /* the edit kept: changed in place, before the moment is drawn again */
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), { stage: { w: 320, h: 180 }, tracks: [{ clips: [{ ...red, style: 'opacity: 0.6' }] }] }), true);
    assert.equal(await opacity(), 0.3);
    const film = { stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'slow.html', id: 'slow', at: 3 }] }, { clips: [{ ...red, style: 'opacity: 0.6' }] }] };
    const seen = await s.film.page.evaluate(async (v) => {
      const done = window.__filmEditor.update(v);
      await new Promise((r) => setTimeout(r, 300));
      const loading = document.getElementById('slow')?.style.visibility;
      return { loading, ok: await done, after: document.getElementById('slow').style.visibility };
    }, film);
    assert.deepEqual(seen, { loading: 'hidden', ok: true, after: 'hidden' });
  } finally {
    await s.close();
  }
});

test('watched, a page coming on shows once its frame is drawn, the picture going off staying until then; a later frame keeps what it shows', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-cut-'));
  writeFileSync(join(dir, 'a.html'), page('a', 1));
  /* a page whose frame takes a while, and that looks unlike its frame before it is drawn */
  writeFileSync(join(dir, 'b.html'), `<!doctype html><body style="margin:0;background:#f00"><script>window.seen=[];
window.film={duration:1,width:320,height:180,async frame(t){const look=()=>[frameElement.style.visibility,parent.document.getElementById('a').style.visibility];
window.seen.push(look());await new Promise((r)=>setTimeout(r,150));window.seen.push(look());document.body.style.background='#0f0'}}</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { src: 'a.html', id: 'a' }, { src: 'b.html', id: 'b', at: 1 },
  ] }] }));
  const s = await open(dir);
  const shown = () => s.film.page.evaluate(() => ['a', 'b'].map((id) => document.getElementById(id).style.visibility));
  try {
    await s.film.page.evaluate(() => window.__filmEditor.watch(0.5));
    await s.film.page.evaluate(() => window.__filmEditor.watch(1.25));
    const seen = await s.film.page.evaluate(() => document.getElementById('b').contentWindow.seen);
    assert.deepEqual(seen, [['hidden', 'visible'], ['hidden', 'visible']], 'while its frame was drawn, it was out of sight and the one before on screen');
    assert.deepEqual(await shown(), ['hidden', 'visible'], 'drawn: it shows, the one before has gone');
    /* back before the cut: the earlier frame, still drawing, does not put its picture back over the later one */
    await s.film.page.evaluate(() => window.__filmEditor.watch(0.5));
    const order = await s.film.page.evaluate(async () => {
      const slow = window.__filmEditor.watch(1.5);
      await new Promise((r) => setTimeout(r, 30));
      await window.__filmEditor.watch(0.75);
      await slow;
      return ['a', 'b'].map((id) => document.getElementById(id).style.visibility);
    });
    assert.deepEqual(order, ['visible', 'hidden']);
  } finally {
    await s.close();
  }
});

/**
 * Play the film in its page as Studio's preview does (src/../studio/server/bridge.js): a frame each refresh, on the
 * film's frame grid, for `seconds` (or until `frames` were drawn, if sooner), from film second 0. Says how long each
 * frame took to draw (ms).
 */
async function playFor(film, seconds, fps = 30, frames = 0) {
  return film.page.evaluate(async ([seconds, fps, frames]) => {
    const clock = window.filmHost?.now ?? performance.now.bind(performance);
    const t0 = clock();
    const took = [];
    let last = -1;
    while (clock() - t0 < seconds * 1000 && (!frames || took.length < frames)) {
      await new Promise((r) => requestAnimationFrame(r));
      const now = (clock() - t0) / 1000;
      const t = Math.floor((now + 1 / 60) * fps + 1e-6) / fps;
      if (t === last) continue;
      last = t;
      const s = clock();
      await window.__filmEditor.watch(t, { rate: 1, now });
      took.push(clock() - s);
    }
    return took;
  }, [seconds, fps, frames]);
}

test('fast clips play, preroll and scrub at the correct source time even beyond the browser rate limit', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-fast-roll-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=24', '-pix_fmt', 'yuv420p', '-g', '5', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'clip', src: 'clip.mp4', at: 1, time: [8, 24], speed: 16 }] },
  ] }));
  const s = await open(dir);
  try {
    const result = await s.film.page.evaluate(async () => {
      const v = document.getElementById('clip');
      const draw = async (t, rate) => {
        await window.__filmEditor.watch(t, { rate, now: t });
        if (v.seeking) await new Promise((resolve) => v.addEventListener('seeked', resolve, { once: true }));
        return { time: v.currentTime, rate: v.playbackRate, paused: v.paused };
      };
      await window.__filmEditor.watch(0);
      /* In the early-start interval: preroll must not try to assign 64×. */
      await draw(0.6, 4);
      await draw(1.1, 4);
      const fast = await draw(1.5, 4);
      await window.__filmEditor.watch(1.25);
      const still = { time: v.currentTime, paused: v.paused };
      /* A video behind by 0.1 s is nudged faster on its second draw: 16 × 1.03 must not throw. */
      await draw(1.26, 1);
      await draw(1.26, 1);
      const boundary = { rate: v.playbackRate };
      const resumed = await draw(1.4, 0.5);
      return { fast, still, boundary, resumed };
    });
    assert.ok(result.fast.paused && Math.abs(result.fast.time - 16) < 0.05, JSON.stringify(result));
    assert.ok(result.still.paused && Math.abs(result.still.time - 12) < 0.05, JSON.stringify(result));
    assert.ok(result.boundary.rate <= 16, JSON.stringify(result));
    assert.ok(result.resumed.rate <= 8.24 && result.resumed.rate >= 7.76, JSON.stringify(result));
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a clip slower than a browser plays (0.1× at the viewer\'s 0.25×) is followed by its frames; at 1× it rolls at 0.1×', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-slow-roll-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=4', '-pix_fmt', 'yuv420p', '-g', '5', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'clip', src: 'clip.mp4', time: [1, 3], speed: 0.1 }] },
  ] }));
  const s = await open(dir);
  try {
    const result = await s.film.page.evaluate(async () => {
      const v = document.getElementById('clip');
      const errors = [];
      window.addEventListener('error', (e) => errors.push(e.message));
      const draw = async (t, rate) => {
        await window.__filmEditor.watch(t, { rate, now: t });
        if (v.seeking) await new Promise((resolve) => v.addEventListener('seeked', resolve, { once: true }));
        return { time: v.currentTime, rate: v.playbackRate, paused: v.paused };
      };
      await window.__filmEditor.watch(0);
      /* 1/40: no rate the browser takes; sought instead, 5 film seconds into it being half a source second in */
      await draw(4.9, 0.25);
      const slow = await draw(5, 0.25);
      /* at the viewer's 1× it is 0.1×, which a browser plays */
      await draw(6, 1);
      const rolling = await draw(6.05, 1);
      return { slow, rolling, errors };
    });
    assert.ok(result.slow.paused && Math.abs(result.slow.time - 1.5) < 0.05, JSON.stringify(result));
    assert.ok(!result.rolling.paused && result.rolling.rate >= 1 / 16 && Math.abs(result.rolling.rate - 0.1) < 0.01, JSON.stringify(result));
    assert.deepEqual(result.errors, []);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('playing, a video plays by itself on the film\'s clock, not sought frame by frame; a still moment stops it there', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-roll-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=4', '-pix_fmt', 'yuv420p', '-g', '15', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'clip', src: 'clip.mp4' }] }] }));
  const s = await open(dir);
  try {
    await s.film.page.evaluate(() => {
      const v = document.getElementById('clip');
      window.seeks = 0;
      v.addEventListener('seeking', () => { window.seeks += 1; });
    });
    await playFor(s.film, 2);
    const playing = await s.film.page.evaluate(() => { const v = document.getElementById('clip'); return { seeks: window.seeks, paused: v.paused, time: v.currentTime }; });
    assert.ok(playing.seeks <= 2, `sought ${playing.seeks} times in two seconds of playing`);
    assert.ok(!playing.paused && playing.time > 1.5, JSON.stringify(playing));
    /* stopped: a still moment is the exact frame, the video paused there */
    const still = await s.film.page.evaluate(async () => {
      await window.__filmEditor.watch(1.25);
      const v = document.getElementById('clip');
      return { paused: v.paused, time: v.currentTime };
    });
    assert.ok(still.paused && Math.abs(still.time - 1.25) < 0.01, JSON.stringify(still));
  } finally {
    await s.close();
  }
});

test('playing into a trimmed end never displays an earlier source frame', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-roll-trim-order-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=60000/1001:duration=4', '-pix_fmt', 'yuv420p', '-g', '15', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
    { id: 'clip', src: 'clip.mp4', time: [1, 3] },
  ] }] }));
  const s = await open(dir);
  try {
    await s.film.page.evaluate(async () => {
      await window.__filmEditor.watch(0);
      const v = document.getElementById('clip');
      const clock = window.filmHost.now;
      const started = clock();
      window.trimOrder = { recording: true, frames: [] };
      const note = (_now, meta) => {
        if (window.trimOrder.recording) window.trimOrder.frames.push({ film: (clock() - started) / 1000, media: meta.mediaTime, paused: v.paused });
        v.requestVideoFrameCallback(note);
      };
      v.requestVideoFrameCallback(note);
    });
    await playFor(s.film, 1.96, 60000 / 1001);
    const frames = await s.film.page.evaluate(() => {
      window.trimOrder.recording = false;
      document.getElementById('clip').pause();
      return window.trimOrder.frames;
    });
    assert.ok(frames.length >= 60, `expected real playback, got only ${frames.length} presented frames`);
    const period = 1001 / 60000;
    const backwards = [];
    for (let i = 1; i < frames.length; i++) {
      const delta = frames[i].media - frames[i - 1].media;
      if (frames[i].film > 1.5 && delta < -period * 0.1) backwards.push({ before: frames[i - 1], after: frames[i], deltaFrames: delta / period });
    }
    assert.deepEqual(backwards, [], 'forward 1x playback must not step back at the continuous-to-trimmed handoff');
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const speed of [1, 0.25]) {
  test(`a short loop at a trimmed end returns to its first picture at ${speed}×`, { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'of-roll-trim-loop-'));
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=60:duration=4', '-pix_fmt', 'yuv420p', '-g', '15', join(dir, 'clip.mp4')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
      { id: 'clip', src: 'clip.mp4', time: [1, 3], speed },
    ] }] }));
    const s = await open(dir);
    try {
      const frames = await s.film.page.evaluate(async speed => {
        const v = document.getElementById('clip');
        const { watch } = window.__filmEditor;
        // The bridge asks for the next display tick while the clock is one tick behind.
        // Looping starts a new playback line without a stopped seek in between.
        const ticks = speed === 1 ? [116, 117] : [475, 476, 477, 478, 479];
        await watch(ticks[0] / 60);
        const frames = [];
        for (const tick of [...ticks, ...ticks]) {
          await watch(tick / 60, { rate: 1, now: (tick - 1) / 60 });
          if (v.seeking) await new Promise(done => v.addEventListener('seeked', done, { once: true }));
          const frame = new VideoFrame(v);
          frames.push(Math.round(frame.timestamp * 60 / 1e6));
          frame.close();
        }
        return frames;
      }, speed);
      const expected = speed === 1 ? [176, 177] : [178, 179, 179, 179, 179];
      assert.deepEqual(frames, [...expected, ...expected]);
    } finally {
      await s.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('a short preview keeps the two-frame lead already shown at a cut until the timeline catches up', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-roll-lead-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=30:duration=3', '-g', '10', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
    { id: 'before', src: 'clip.mp4', time: [0, 1] },
    { id: 'after', src: 'clip.mp4', at: 1, time: [2, 3] },
  ] }] }));
  const s = await open(dir);
  try {
    const result = await s.film.page.evaluate(async () => {
      const v = document.getElementById('before');
      const next = document.getElementById('after');
      const { watch } = window.__filmEditor;
      const sought = el => el.seeking ? new Promise(done => el.addEventListener('seeked', done, { once: true })) : Promise.resolve();
      const frame = el => {
        const image = new VideoFrame(el);
        try { return Math.round(image.timestamp * 30 / 1e6); } finally { image.close(); }
      };
      await watch(0.7);
      await watch(0.7, { rate: 1, now: 0.7 });
      await Promise.all([v.play(), sought(next)]);
      // Simulate a rolling decoder two pictures ahead of the first guarded draw.
      v.currentTime = 0.94;
      await sought(v);
      const frames = [frame(v)];
      for (const tick of [26, 27, 28, 29]) {
        await watch(tick / 30, { rate: 1, now: tick / 30 });
        await sought(v);
        frames.push(frame(v));
      }
      await watch(1, { rate: 1, now: 1 });
      return { frames, incoming: frame(next), visible: [v.style.visibility, next.style.visibility] };
    });
    assert.deepEqual(result.frames, [28, 28, 28, 28, 29]);
    assert.equal(result.incoming, 60);
    assert.deepEqual(result.visible, ['hidden', 'visible']);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('playback skips the removed frames between two cuts of the same video', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-roll-trim-'));
  execFileSync('ffmpeg', ['-v', 'error',
    '-f', 'lavfi', '-i', 'color=blue:s=160x90:r=30:d=1',
    '-f', 'lavfi', '-i', 'color=red:s=160x90:r=30:d=1',
    '-f', 'lavfi', '-i', 'color=green:s=160x90:r=30:d=1',
    '-filter_complex', 'concat=n=3:v=1', '-pix_fmt', 'yuv420p', join(dir, 'clip.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
    { id: 'before', src: 'clip.mp4', time: [0, 1] },
    { id: 'after', src: 'clip.mp4', at: 1, time: [2, 3] },
  ] }] }));
  const s = await open(dir);
  try {
    const result = await s.film.page.evaluate(async () => {
      const before = document.getElementById('before');
      const after = document.getElementById('after');
      const sought = (v) => !v.seeking ? Promise.resolve() : new Promise((done) => v.addEventListener('seeked', done, { once: true }));
      const watch = (t, now = t) => window.__filmEditor.watch(t, { rate: 1, now });
      const pixel = (v) => {
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.drawImage(v, 0, 0);
        return [...ctx.getImageData(80, 45, 1, 1).data].slice(0, 3);
      };
      await window.__filmEditor.watch(0.8);
      // Exercise steady playback with a presented frame and two closely spaced draws.
      // A slow first frame would otherwise keep the conservative trim guard by accident.
      const presented = new Promise((done) => before.requestVideoFrameCallback(done));
      await watch(0.8);
      await Promise.all([before.play(), presented, sought(after)]);
      await watch(0.83);
      /* A small lead doesn't justify a normal drift seek, but would let the red frames reach the screen early. */
      before.currentTime = 0.95;
      await sought(before);
      await watch(0.9);
      await new Promise((done) => setTimeout(done, 140));
      const outgoing = pixel(before);
      await watch(1, 0.99);
      const incoming = pixel(after);
      return { outgoing, incoming, visible: [before.style.visibility, after.style.visibility] };
    });
    assert.ok(result.outgoing[2] > 200 && result.outgoing[0] < 50, JSON.stringify(result));
    assert.ok(result.incoming[1] > 100 && result.incoming[0] < 50, JSON.stringify(result));
    assert.deepEqual(result.visible, ['hidden', 'visible']);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a reversed video draws the last trimmed frame first, in exact frames and live playback', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-reverse-'));
  execFileSync('ffmpeg', ['-v', 'error',
    '-f', 'lavfi', '-i', 'color=blue:s=160x90:r=30:d=1',
    '-f', 'lavfi', '-i', 'color=red:s=160x90:r=30:d=1',
    '-f', 'lavfi', '-i', 'color=green:s=160x90:r=30:d=1',
    '-filter_complex', 'concat=n=3:v=1', '-pix_fmt', 'yuv420p', join(dir, 'clip.mp4')]);
  const value = { stage: { w: 160, h: 90 }, tracks: [{ clips: [
    { id: 'back', src: 'clip.mp4', time: [0, 2], speed: 2, reverse: true },
  ] }] };
  writeFileSync(join(dir, 'film.html'), filmHtml(value));
  const s = await open(dir);
  const color = () => s.film.page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(document.getElementById('back'), 0, 0);
    const [r, g, b] = ctx.getImageData(80, 45, 1, 1).data;
    return g > 100 ? 'green' : r > b ? 'red' : 'blue';
  });
  try {
    assert.equal(s.film.meta.duration, 1);
    assert.equal(s.film.meta.sounds[0].reverse, true);
    await s.film.seek(0);
    assert.equal(await color(), 'red');
    await s.film.seek(0.75);
    assert.equal(await color(), 'blue');
    for (const [t, expected] of [[0, 'red'], [0.75, 'blue']]) {
      await s.film.page.evaluate(async (t) => {
        const v = document.getElementById('back');
        await window.__filmEditor.watch(t, { rate: 1, now: t });
        if (v.seeking) await new Promise(done => v.addEventListener('seeked', done, { once: true }));
      }, t);
      assert.equal(await color(), expected);
    }
    delete value.tracks[0].clips[0].reverse;
    assert.equal(await s.film.page.evaluate(value => window.__filmEditor.update(value), value), true);
    await s.film.seek(0);
    assert.equal(await color(), 'blue');
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('playing, a page\'s own video asked for frame by frame plays by itself, each frame drawn at once; stopped, it is where the page asked', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-footage-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=5', '-pix_fmt', 'yuv420p', '-g', '15', join(dir, 'rec.mp4')]);
  /* a page that draws its footage as SPEC §4 says: its time set to the frame wanted, then waited for */
  writeFileSync(join(dir, 'page.html'), `<!doctype html><body style="margin:0"><video id="v" src="rec.mp4" muted playsinline preload="auto" style="width:320px;height:180px"></video>
<script>
const v = document.getElementById('v');
window.asked = [];
const seekTo = (want) => new Promise((ok) => {
  const go = () => {
    if (!v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - want) < 0.002) return ok();
    v.addEventListener('seeked', go, { once: true });
    if (Math.abs(v.currentTime - want) >= 0.002) v.currentTime = want;
  };
  go();
});
window.film = {
  duration: 4, width: 320, height: 180,
  ready: new Promise((r) => (v.readyState >= 2 ? r() : v.addEventListener('loadeddata', r, { once: true }))),
  frame(t) { const want = Math.floor(t * 30 + 1e-6) / 30 + 0.5 / 30; window.asked.push(want); return seekTo(want); },
};
</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'page', src: 'page.html' }] }] }));
  const s = await open(dir);
  try {
    await s.film.page.evaluate(() => {
      const v = document.getElementById('page').contentDocument.getElementById('v');
      window.seeks = 0;
      v.addEventListener('seeking', () => { window.seeks += 1; });
    });
    /* forty frames and more, however fast this machine draws them: the Mac runner drew 35 to 39 in the two seconds this
       played for before (its animation frames slower, the video's first frames longer to come) */
    const took = await playFor(s.film, 3.5, 30, 45);
    const playing = await s.film.page.evaluate(() => {
      const page = document.getElementById('page').contentWindow;
      const v = page.document.getElementById('v');
      return { seeks: window.seeks, frames: page.asked.length, paused: v.paused, time: v.currentTime, said: v.currentTime === page.asked.at(-1) };
    });
    assert.ok(playing.frames >= 40, `${playing.frames} frames drawn`);
    assert.ok(playing.seeks <= 4, `sought ${playing.seeks} times for ${playing.frames} frames`);
    assert.ok(!playing.paused && playing.said, `it plays, and the page reads the time it asked for: ${JSON.stringify(playing)}`);
    took.sort((a, b) => a - b);
    assert.ok(took[Math.floor(took.length * 0.9)] < 20, `each frame drawn at once, not after a seek: ${took.slice(-5)}`);
    /* stopped: the still moment is exact, as an export's */
    const still = await s.film.page.evaluate(async () => {
      await window.__filmEditor.watch(1.25);
      const page = document.getElementById('page').contentWindow;
      const v = page.document.getElementById('v');
      return { paused: v.paused, time: v.currentTime, want: page.asked.at(-1) };
    });
    assert.ok(still.paused && Math.abs(still.time - still.want) < 0.002 && Math.abs(still.want - (37 / 30 + 0.5 / 30)) < 1e-6, JSON.stringify(still));
  } finally {
    await s.close();
  }
});

test('an exact frame of a page that moved its own video and did not wait is drawn once that frame is on screen: no second lost on one presented before `seeked`, or there already', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-own-moved-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=3', '-pix_fmt', 'yuv420p', '-g', '15', join(dir, 'rec.mp4')]);
  /* a page that sets its video's time and leaves the seek to the host: a frame on each time for a second, then held
     on one (a seek to where the video already is presents nothing) */
  writeFileSync(join(dir, 'page.html'), `<!doctype html><body style="margin:0"><video id="v" src="rec.mp4" muted playsinline preload="auto" style="width:320px;height:180px"></video>
<script>
const v = document.getElementById('v');
window.film = {
  duration: 3, width: 320, height: 180,
  ready: new Promise((r) => (v.readyState >= 2 ? r() : v.addEventListener('loadeddata', r, { once: true }))),
  frame(t) { v.currentTime = Math.min(t, 1); },
};
</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'page', src: 'page.html' }] }] }));
  const s = await open(dir);
  try {
    /* the first seek after the file loaded may never be presented (Chromium): not counted */
    await s.film.seek(0.4);
    const took = [];
    const pictures = [];
    for (let f = 15; f < 45; f++) {
      const t0 = performance.now();
      await s.film.seek(f / 30);
      took.push(performance.now() - t0);
      pictures.push(await s.film.capture());
      /* now and then, the same moment once every wait would have run out: the picture taken was the settled one */
      if (f % 7 === 0) {
        await new Promise((r) => setTimeout(r, 1500));
        assert.ok(pictures.at(-1).equals(await s.film.capture()), `frame ${f}: the picture taken is the one that stays`);
      }
    }
    /* the wait's limit is a second: before, most moving frames and every held one ran it out */
    const slow = took.filter((ms) => ms >= 900);
    assert.ok(slow.length <= 2, `${slow.length} of ${took.length} frames waited a second: ${took.map(Math.round)}`);
    /* each moving frame is its own picture, and the held ones the last of them */
    for (let i = 1; i <= 15; i++) assert.ok(!pictures[i].equals(pictures[i - 1]), `frame ${15 + i} is not frame ${14 + i}'s picture`);
    for (let i = 16; i < 30; i++) assert.ok(pictures[i].equals(pictures[15]), `frame ${15 + i}, held, is frame 30's picture`);
  } finally {
    await s.close();
  }
});

test('an advancing preview parks covered video and hands back a running source before the end', {
  skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-handover-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=5',
    '-g', '15', '-pix_fmt', 'yuv420p', join(dir, 'source.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 },
    tracks: [{ clips: [{ id: 'shot', src: 'source.mp4', time: [0, 5] }] }] }));
  const s = await open(dir);
  try {
    const result = await s.film.page.evaluate(async () => {
      const editor = window.__filmEditor;
      const source = document.getElementById('shot');
      await editor.watch(.05);
      editor.renders([{ a: 0, b: 3.5, src: 'source.mp4' }]);
      const now = window.filmHost.now, start = now();
      let parked = 0, warmed = 0, live = 0;
      while (now()-start < 3900) {
        await new Promise(done => requestAnimationFrame(done));
        const t = .05+(now()-start)/1000;
        await editor.watch(t, { rate: 1, now: t });
        if (t > .5 && t < 2.5 && editor.rendering() && source.paused) parked++;
        if (t > 3.2 && t < 3.5 && editor.rendering() && !source.paused) warmed++;
        if (t > 3.6 && !editor.rendering() && !source.paused && Math.abs(source.currentTime-t)<.2) live++;
      }
      await editor.watch(1.25);
      return { parked, warmed, live, paused: source.paused, time: source.currentTime };
    });
    assert.ok(result.parked && result.warmed && result.live, JSON.stringify(result));
    assert.ok(result.paused && Math.abs(result.time-1.25)<.04, JSON.stringify(result));
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('playing through a stretch rendered for the preview, its render shows, the clips under it drawn only now and then; stopped, they are', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=30:duration=2', '-pix_fmt', 'yuv420p', join(dir, 'render.mp4')]);
  /* a page that counts the frames it is asked for */
  writeFileSync(join(dir, 'p.html'), `<!doctype html><body style="margin:0;background:#00f"><script>window.drawn=[];window.film={duration:4,width:320,height:180,frame(t){window.drawn.push(t)}}</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'p', src: 'p.html' }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async () => {
      const page = document.getElementById('p').contentWindow;
      window.__filmEditor.renders([{ a: 0.5, b: 2.5, src: 'render.mp4' }]);
      const clock = window.filmHost?.now ?? performance.now.bind(performance);
      const t0 = clock();
      const log = [];
      let last = -1;
      while (clock() - t0 < 2700) {
        await new Promise((r) => requestAnimationFrame(r));
        const now = (clock() - t0) / 1000;
        const t = Math.floor((now + 1 / 60) * 30 + 1e-6) / 30;
        if (t === last) continue;
        last = t;
        const before = page.drawn.length;
        await window.__filmEditor.watch(t, { rate: 1, now });
        const render = [...document.querySelectorAll('body > video')].at(-1);
        log.push({ t, drew: page.drawn.length > before, render: render.style.visibility });
      }
      const render = [...document.querySelectorAll('body > video')].at(-1);
      const stale = await window.__filmEditor.showCachedSeek(1.25, () => false);
      const cached = await window.__filmEditor.showCachedSeek(1.5, () => true);
      const beforeLive = { cached, render: render.style.visibility, paused: render.paused };
      const media = { time: render.currentTime, ready: render.readyState, seeking: render.seeking, error: render.error?.message, src: render.currentSrc, network: render.networkState };
      await window.__filmEditor.watch(1.5);
      return { log, stale, beforeLive, media, still: { drew: page.drawn.at(-1), render: render.style.visibility, paused: render.paused } };
    });
    const inside = seen.log.filter((f) => f.t >= 1 && f.t < 1.9);
    assert.ok(inside.length > 10 && inside.every((f) => f.render === 'visible'), `inside the render: ${JSON.stringify(inside.slice(0, 3))}`);
    /* under it, the clips are drawn only a few times a second, out of sight, so what they load comes as it would */
    const drew = inside.filter((f) => f.drew).length;
    assert.ok(drew >= 2 && drew <= 6, `drawn under the render ${drew} times in 0.9 s`);
    assert.ok(seen.log.filter((f) => f.t < 0.4).every((f) => f.drew && f.render === 'hidden'), 'before it: the film itself');
    assert.ok(seen.log.filter((f) => f.t >= 2.1 && f.t < 2.45).every((f) => f.drew), 'just before it ends: the clips are drawn again under it');
    assert.ok(seen.log.filter((f) => f.t >= 2.55).every((f) => f.drew && f.render === 'hidden'), 'after it: the film itself');
    assert.equal(seen.stale, false, 'a superseded seek cannot show a cached picture');
    assert.deepEqual(seen.beforeLive, { cached: true, render: 'visible', paused: true }, `a decoded cached frame is shown before the live draw ${JSON.stringify(seen.media)}`);
    assert.deepEqual(seen.still, { drew: 1.5, render: 'hidden', paused: true }, 'stopped: the film itself, exact');
  } finally {
    await s.close();
  }
});

for (const playing of [true, false]) test(`${playing ? 'playing' : 'scrubbing'}, frames asked before the last is drawn (a host giving up on a slow one) do not leave a page's footage sought back and forth`, { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-giveup-'));
  /* a heavy recording, a key frame in five seconds: each seek takes a while, so frames overlap */
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=5', '-pix_fmt', 'yuv420p', '-g', '150', join(dir, 'rec.mp4')]);
  writeFileSync(join(dir, 'page.html'), `<!doctype html><body style="margin:0"><video id="v" src="rec.mp4" muted playsinline preload="auto"></video>
<script>
const v = document.getElementById('v');
const seekTo = (want) => new Promise((ok) => {
  const go = () => {
    if (!v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - want) < 0.002) return ok();
    v.addEventListener('seeked', go, { once: true });
    if (Math.abs(v.currentTime - want) >= 0.002) v.currentTime = want;
  };
  go();
});
window.film = { duration: 4, width: 320, height: 180,
  ready: new Promise((r) => (v.readyState >= 2 ? r() : v.addEventListener('loadeddata', r, { once: true }))),
  frame(t) { return seekTo(Math.floor(t * 30 + 1e-6) / 30 + 0.5 / 30); } };
</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'page', src: 'page.html' }] }] }));
  const s = await open(dir);
  try {
    const seen = await s.film.page.evaluate(async (playing) => {
      const v = document.getElementById('page').contentDocument.getElementById('v');
      let seeks = 0;
      v.addEventListener('seeking', () => { seeks += 1; });
      /* ten frames, each asked before the one before is drawn, far apart in the file (each one a real seek), as a
         host that gave up on each in turn would */
      const drawn = [];
      for (const t of [0, 2, 0.7, 3.1, 1.4, 2.6, 0.2, 1.9, 3.5, 1]) {
        drawn.push(window.__filmEditor.watch(t, playing ? { rate: 1, now: t } : null));
        await new Promise((r) => setTimeout(r, 5));
      }
      const all = await Promise.race([Promise.all(drawn.slice(-1)).then(() => true), new Promise((r) => setTimeout(() => r(false), 5000))]);
      /* left alone a moment: nothing goes on seeking by itself */
      const after = seeks;
      await new Promise((r) => setTimeout(r, 1000));
      return { all, seeks, more: seeks - after };
    }, playing);
    assert.ok(seen.all, 'the last frame drawn');
    assert.equal(seen.more, 0, `still seeking on its own: ${JSON.stringify(seen)}`);
  } finally {
    await s.close();
  }
});

test('an exact frame is drawn when the frame duration never answers', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 40_000 }, async () => {
  const dir = footage('of-duration-stall-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 4] }] }] }));
  const stall = createServer(() => {});
  await new Promise((done) => stall.listen(0, '127.0.0.1', done));
  const s = await open(dir);
  try {
    const port = stall.address().port;
    await s.film.page.route('**/__film/frame-duration?*', (route) => route.continue({ url: `http://127.0.0.1:${port}/stall` }));
    const cancelled = s.film.page.waitForEvent('requestfailed', {
      predicate: (request) => request.url() === `http://127.0.0.1:${port}/stall`, timeout: 25_000,
    });
    await Promise.all([s.film.seek(0.4), cancelled]);
    const [video] = await videosNow(s.film);
    assert.ok(video.shown && video.ready && Math.abs(video.time - 0.4) < 0.01, JSON.stringify(video));
  } finally {
    await s.close();
    stall.closeAllConnections();
    await new Promise((done) => stall.close(done));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a frame-duration lookup given up on is not a problem: the frame is drawn from the guess', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 40_000 }, async () => {
  const dir = footage('of-duration-held-');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mp4', time: [0, 4] }] }] }));
  const s = await open(dir);
  try {
    /* held, never answered: frameOf gives it up after 10 s */
    await s.film.page.route('**/__film/frame-duration?*', () => {});
    const given = s.film.page.waitForEvent('requestfailed', {
      predicate: (request) => new URL(request.url()).pathname.endsWith('/__film/frame-duration'), timeout: 25_000,
    });
    await Promise.all([s.film.seek(0.4), given]);
    const [video] = await videosNow(s.film);
    assert.ok(video.shown && video.ready && Math.abs(video.time - 0.4) < 0.01, JSON.stringify(video));
    assert.deepEqual(s.film.problems, []);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a caption track draws its cues on the film\'s time: its STYLE by ::cue, a cue by its id, its words past and future, placed by its settings', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-captions-'));
  writeFileSync(join(dir, 'bg.html'), page('bg', 6));
  mkdirSync(join(dir, 'captions'));
  writeFileSync(join(dir, 'captions', 'zh.vtt'), `WEBVTT

STYLE
::cue { color: rgb(255, 255, 255); background: none; }
::cue(.em) { color: rgb(43, 240, 106); }
::cue(#c2) { color: rgb(255, 212, 0); }
::cue(:future) { opacity: 0.5; }
::cue(v[voice="Ana"]) { font-weight: 900; }
@keyframes rise { from { translate: 0 20px; } to { translate: 0 0; } }
::cue(c.pop) { display: inline-block; animation: rise 1s linear both; }

c1
00:00:00.500 --> 00:00:02.000
Cut a film in <c.em>three</c> seconds

c2
00:00:02.000 --> 00:00:04.000 line:20% align:left
<00:00:02.000>No <00:00:02.500><c.pop>drag</c> <00:00:03.000><v Ana>timeline</v>
`);
  writeFileSync(join(dir, 'film.html'), `<!doctype html>
<html><head><meta name="viewport" content="width=320, height=180"></head><body>
<section>
  <track kind="captions" src="captions/zh.vtt" srclang="en" label="Captions">
</section>
<section>
  <iframe id="bg" src="bg.html"></iframe>
</section>
</body></html>
`);
  const s = await open(dir);
  try {
    const at = async (t) => { await s.film.seek(t); return s.film.page.evaluate(() => [...document.querySelectorAll('[data-film-captions] .cue-text')].map((el) => {
      const box = el.parentElement.getBoundingClientRect();
      const of = (sel) => { const n = el.querySelector(sel); return n ? { color: getComputedStyle(n).color, opacity: getComputedStyle(n).opacity, weight: getComputedStyle(n).fontWeight, translate: getComputedStyle(n).translate } : null; };
      return { id: el.dataset.cueId, text: el.textContent, color: getComputedStyle(el).color, top: Math.round(box.top), left: Math.round(box.left), em: of('c.em'), pop: of('c.pop'), ana: of('v[voice="Ana"]') };
    })); };
    assert.deepEqual(await at(0.2), [], 'nothing before the first cue');
    const [one] = await at(1);
    assert.equal(one.text, 'Cut a film in three seconds');
    assert.equal(one.color, 'rgb(255, 255, 255)');
    assert.equal(one.em.color, 'rgb(43, 240, 106)', '::cue(.em)');
    assert.ok(one.top > 120, 'no line: at the bottom');
    const [two] = await at(2.6);
    assert.equal(two.id, 'c2');
    assert.equal(two.color, 'rgb(255, 212, 0)', '::cue(#c2)');
    assert.equal(two.top, 36, 'line:20% of 180');
    assert.equal(two.left, 0, 'align:left');
    assert.equal(two.pop.opacity, '1', 'said: past');
    assert.equal(two.ana.opacity, '0.5', 'not said yet: future');
    assert.equal(two.ana.weight, '900', 'a voice by its name');
    assert.equal(two.pop.translate, '0px 18px', 'its animation 0.1 s in, from its timestamp');
    assert.equal((await at(3.5))[0].ana.opacity, '1');
    assert.deepEqual(await at(4.5), [], 'after its end');
    assert.equal((await at(1.9))[0].id, 'c1', 'a jump back from a gap');
    assert.equal((await at(2))[0].id, 'c2', 'the next cue starts exactly where the previous one ended');
    assert.equal(s.film.meta.duration, 6, 'a caption track is not the film\'s length');
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cue ID escapes and literal voice names select the intended text in the player', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-caption-ids-'));
  writeFileSync(join(dir, 'bg.html'), page('bg', 6));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [], captions: { src: 'text.vtt' } }, { clips: [{ id: 'bg', src: 'bg.html' }] },
  ] }));
  writeFileSync(join(dir, 'text.vtt'), [
    'WEBVTT', '', 'STYLE', '::cue { color: white; }',
    '::cue(#\\31 章), ::cue(#片\\:past), ::cue(#\\82b1), ::cue(v[voice="#旁白:future"]) { color: gold; }',
    '', '1章', '00:00.000 --> 00:01.000', 'one',
    '', '片:past', '00:01.000 --> 00:02.000', 'two',
    '', '花', '00:02.000 --> 00:03.000', 'three',
    '', 'other', '00:03.000 --> 00:04.000', '<v #旁白:future>four</v>',
    '', '片.past', '00:04.000 --> 00:05.000', 'five',
    '', '82b1', '00:05.000 --> 00:06.000', '<v #旁白.future>six</v>', '',
  ].join('\n'));
  const s = await open(dir);
  try {
    const gold = 'rgb(255, 215, 0)', white = 'rgb(255, 255, 255)';
    for (const [index, id] of ['1章', '片:past', '花', 'other', '片.past', '82b1'].entries()) {
      await s.film.seek(index + .5);
      const result = await s.film.page.evaluate(() => {
        const el = document.querySelector('[data-film-captions] .cue-text');
        return [el.dataset.cueId, getComputedStyle(el.querySelector('v') ?? el).color, getComputedStyle(el).color];
      });
      assert.deepEqual(result, [id, index < 4 ? gold : white, index < 3 ? gold : white]);
    }
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a caption background covers every wrapped line and stays narrow for short text', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-caption-wrap-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'bg.html'), page('bg', 4));
  writeFileSync(join(dir, 'text.vtt'), `WEBVTT

STYLE
::cue { --box: #ff0; --box-pad: 2px 8px; --size: 18px; }

00:00:00.000 --> 00:00:01.000 size:60%
These words need more than one line

00:00:01.000 --> 00:00:02.000 size:60%
First line
Second line

00:00:02.000 --> 00:00:03.000 size:60%
oneLongWordWithoutAnySpaces

00:00:03.000 --> 00:00:04.000 size:60%
Short
`);
  const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [], captions: { src: 'text.vtt' } }, { clips: [{ id: 'bg', src: 'bg.html' }] },
  ] });
  const { film, close } = await open(dir, { timeline });
  t.after(() => close());
  for (const time of [0.5, 1.5, 2.5, 3.5]) {
    await film.seek(time);
    const { cue, bg, words, color } = await film.page.locator('.cue-text').evaluate(el => ({
      cue: el.parentElement.getBoundingClientRect().toJSON(),
      bg: el.getBoundingClientRect().toJSON(),
      words: el.querySelector('.cue-words').getBoundingClientRect().toJSON(),
      color: getComputedStyle(el).backgroundColor,
    }));
    assert.equal(color, 'rgb(255, 255, 0)');
    assert.equal(words.height > 30, time < 3, 'the first three cues wrap');
    assert.ok(bg.top <= words.top - 2 && bg.bottom >= words.bottom + 2, 'the background covers all lines and their padding');
    assert.ok(bg.left >= cue.left && bg.right <= cue.right, 'padding fits inside the cue width');
    assert.equal(bg.width, words.width + 16, 'the background follows the words');
    if (time > 3) assert.ok(bg.width < cue.width, 'short text keeps a compact background');
  }
});

test('a full-size WebVTT cue positions its text relative to its region', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-caption-region-position-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'bg.html'), page('bg', 2));
  writeFileSync(join(dir, 'text.vtt'), `WEBVTT

REGION
id:low
width:50%
viewportanchor:25%,90%

00:00:00.000 --> 00:00:02.000 region:low size:100% position:30%,line-left align:start
Hello
`);
  const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [], captions: { src: 'text.vtt' } }, { clips: [{ id: 'bg', src: 'bg.html' }] },
  ] });
  const { film, close } = await open(dir, { timeline });
  t.after(() => close());
  await film.seek(1);
  const layout = await film.page.locator('.cue-text').evaluate((el) => {
    const region = el.closest('.cue-region')?.getBoundingClientRect();
    const cue = el.parentElement.getBoundingClientRect();
    return [region?.left, region?.width, cue.left, cue.width, el.getBoundingClientRect().left];
  });
  // The region starts at 80px. The cue starts another 30% of its 160px in and fills the remaining 70%.
  assert.deepEqual(layout, [80, 160, 128, 112, 128]);
});

test('a caption in a region is never cut off at its top, however large its type or the box around it', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-caption-region-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'bg.html'), '<!doctype html><body><script>window.film={duration:4,frame(){}}</script></body>');
  writeFileSync(join(dir, 'text.vtt'), `WEBVTT

REGION
id:main
width:90%
lines:1
regionanchor:50%,100%
viewportanchor:50%,94%

STYLE
::cue { font: 4cqh/1.25 sans-serif; background: #ff0; }
::cue(#boxed) { font-size: 6cqh; padding: 0.3em 0.5em; }

plain
00:00:00.000 --> 00:00:01.000 region:main
Plain

boxed
00:00:01.000 --> 00:00:02.000 region:main
Boxed
`);
  const timeline = filmHtml({ stage: { w: 1280, h: 720 }, tracks: [
    { clips: [], captions: { src: 'text.vtt' } }, { clips: [{ id: 'bg', src: 'bg.html' }] },
  ] });
  const { film, close } = await open(dir, { timeline });
  t.after(() => close());
  const at = async (/** @type {number} */ time) => {
    await film.seek(time);
    return film.page.locator('.cue-text').evaluate((el) => {
      const region = el.closest('.cue-region'), box = el.getBoundingClientRect(), all = region.getBoundingClientRect();
      return { over: all.top - box.top, below: box.bottom - all.bottom, held: getComputedStyle(region).overflow };
    });
  };
  const plain = await at(0.5), boxed = await at(1.5);
  assert.ok(plain.over < 1 && plain.held === 'hidden', JSON.stringify(plain));
  assert.ok(boxed.over > 2 && boxed.held === 'visible', `shown whole: ${JSON.stringify(boxed)}`);
  assert.ok(Math.abs(boxed.below - plain.below) < 1, 'its foot stays where the region has it');
});

test('a clip that is not on draws none of its filter (Chromium paints a hidden element\'s filter, a mask\'s stroke with it)', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-hidden-filter-'));
  writeFileSync(join(dir, 'bg.html'), '<!doctype html><body style="margin:0;background:#000"><script>window.film={duration:3,width:320,height:180,frame(){}}</script></body>');
  writeFileSync(join(dir, 'dot.html'), page('dot', 1));
  const red = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='f'%3E%3CfeFlood flood-color='red'/%3E%3C/filter%3E%3C/svg%3E#f")`;
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'dot', src: 'dot.html', box: { x: 0, y: 0, w: 160, h: 90 }, style: `filter: ${red}` }] },
    { clips: [{ id: 'bg', src: 'bg.html' }] },
  ] }));
  const s = await open(dir);
  try {
    const at = async (t) => { await s.film.seek(t); return s.film.page.evaluate(() => getComputedStyle(document.getElementById('dot')).filter); };
    assert.match(await at(0.5), /^url\(/, 'on: its filter as written');
    assert.equal(await at(2), 'none', 'off: none of it');
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an animated AVIF uses the clip clock for forward and backward seeks', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-avif-'));
  try {
    /* Two 32×32 pictures encoded at 5 fps, red then blue. */
    cpSync(new URL('../test/animation/two-frames.avif', import.meta.url), join(dir, 'two.avif'));
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 32, h: 32 }, tracks: [
      { clips: [{ id: 'picture', src: 'two.avif', time: [0, 1] }] },
    ] }));
    const s = await open(dir);
    try {
      for (const [time, red] of [[0.01, true], [0.25, false], [0.42, true], [0.25, false]]) {
        await s.film.seek(time);
        const sample = await s.film.page.locator('#picture').evaluate((el) => {
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          context.drawImage(el, 0, 0);
          const [r, , b] = context.getImageData(16, 16, 1, 1).data;
          return { locked: el.src.startsWith('blob:'), red: r > b };
        });
        assert.deepEqual(sample, { locked: true, red });
      }
    } finally { await s.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a moving picture (a GIF) shows the frame its own timing has at the clip\'s time, looping as the file says: the same t, the same frame', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-gif-'));
  /* red for 0.1 s, then blue for 0.1 s, looping; and the same played once, then holding blue */
  for (const [name, loop] of [['loop.gif', '0'], ['once.gif', '-1']]) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=32x32:d=0.1:r=10', '-f', 'lavfi', '-i', 'color=blue:s=32x32:d=0.1:r=10',
      '-filter_complex', '[0][1]concat=n=2:v=1', '-loop', loop, join(dir, name)]);
  }
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'loop.gif', id: 'loop', at: 1, time: [0, 3], style: 'left: 0px; top: 0px; width: 160px; height: 180px' }] },
    { clips: [{ src: 'once.gif', id: 'once', at: 1, time: [0, 3], style: 'left: 160px; top: 0px; width: 160px; height: 180px' }] },
  ] }));
  const s = await open(dir);
  try {
    const colours = async (t) => {
      await s.film.seek(t);
      return s.film.page.evaluate(() => [...document.querySelectorAll('img')].map((img) => {
        const c = document.createElement('canvas');
        c.width = 4; c.height = 4;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, 4, 4);
        const [r, , b] = g.getImageData(2, 2, 1, 1).data;
        return r > b ? 'red' : 'blue';
      }));
    };
    assert.deepEqual(await colours(1.05), ['red', 'red']);
    assert.deepEqual(await colours(1.15), ['blue', 'blue']);
    assert.deepEqual(await colours(1.25), ['red', 'blue'], 'the loop starts again; the one played once holds its last frame');
    assert.deepEqual(await colours(2.95), ['blue', 'blue']);
    assert.deepEqual(await colours(1.15), ['blue', 'blue'], 'the same t, the same frame, whatever came before');
    assert.deepEqual(await colours(1.05), ['red', 'red']);
    const src = await s.film.page.evaluate(() => document.querySelector('#loop').src);
    assert.match(src, /^blob:/, 'the clip shows a frame of it, never the file playing by itself');
  } finally {
    await s.close();
  }
});


test('a module without a network buffer is retried with the page; a permanent failure is reported once', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-module-buffer-'));
  writeFileSync(join(dir, 'p.html'), '<!doctype html><script type="module">import { duration } from "./needed.mjs"; window.film={duration,frame(){}};</script>');
  writeFileSync(join(dir, 'needed.mjs'), 'export const duration = 1;');
  const site = await serve(dir);
  const browser = await launch();
  const failing = (n, why) => {
    const requests = { count: 0 };
    const wrapped = { newContext: async (opts) => {
      const context = await browser.newContext(opts);
      const newPage = context.newPage.bind(context);
      context.newPage = async () => {
        const p = await newPage();
        await p.route('**/needed.mjs', (route) => (++requests.count <= n ? route.abort('failed') : route.continue()));
        const on = p.on.bind(p);
        /* Chromium's Windows-only error code, on a real module request whose failure prevents initialization. */
        p.on = (event, listener) => on(event, event !== 'requestfailed' ? listener : (request) => {
          if (!request.url().endsWith('/needed.mjs')) return listener(request);
          const failure = request.failure;
          request.failure = () => ({ errorText: why });
          try { listener(request); } finally { request.failure = failure; }
        });
        return p;
      };
      return context;
    } };
    return { browser: wrapped, requests };
  };
  try {
    let f = failing(1, 'net::ERR_NO_BUFFER_SPACE');
    const film = await FilmPage.open(f.browser, site.url, 'p.html', { waitMs: 300 });
    assert.equal(film.meta.duration, 1);
    assert.equal(f.requests.count, 2);
    assert.deepEqual(film.problems, [], 'a recovered attempt leaves no old errors');
    await film.close();
    f = failing(3, 'net::ERR_NO_BUFFER_SPACE');
    await assert.rejects(FilmPage.open(f.browser, site.url, 'p.html', { waitMs: 300 }), /ERR_NO_BUFFER_SPACE needed.mjs/);
    assert.equal(f.requests.count, 3, 'bounded retries');
    f = failing(1, 'net::ERR_CONNECTION_REFUSED');
    await assert.rejects(FilmPage.open(f.browser, site.url, 'p.html', { waitMs: 300 }), /ERR_CONNECTION_REFUSED needed.mjs/);
    assert.equal(f.requests.count, 1, 'a permanent failure is not retried');
    assert.equal(browser.contexts().length, 0, 'failed pages are closed');
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an exact frame reports a broken visible remote image after letting the page draw its fallback', { timeout: 30000 }, async (t) => {
  const server = createServer((_req, res) => { res.writeHead(404); res.end(); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const dir = mkdtempSync(join(tmpdir(), 'of-network-image-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const photo = 'http://127.0.0.1:' + server.address().port + '/photo.png?token=private-test';
  writeFileSync(join(dir, 'scene.html'), `<body style="margin:0"><img id="photo" style="width:120px;height:65px" src="${photo}"><div id="cover" style="position:absolute;inset:0;background:teal"></div>
    <script>window.film={duration:2,width:320,height:180,frame(t){photo.hidden=t<0.5;cover.hidden=t<0.5||t>=1}}</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'online-title', src: 'scene.html', time: [0, 2] }] },
  ] }));
  const opened = await open(dir);
  try {
    await opened.film.seek(0.25);
    await opened.film.seek(0.75);
    await assert.rejects(opened.film.seek(1.25), /online-title.*visible image could not load: http:\/\/127\.0\.0\.1:\d+\/photo\.png/);
    await opened.film.seek(0.5);
  } finally { await opened.close(); }
});

test('Mac WebM seeks use the stored timestamp for a nominal frame but preserve off-grid times and VFR holds', { skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-packet-rounding-'));
  const source = join(dir, 'source.webm');
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24:duration=0.5',
      '-c:v', 'libvpx-vp9', '-threads', '1', '-deadline', 'realtime', source]);
    for (const held of [false, true]) {
      const file = held ? 'held.webm' : 'source.webm';
      if (held) {
        const hold = "setts=pts='PTS+if(gte(N,7),83,0)':dts='DTS+if(gte(N,7),83,0)'";
        execFileSync('ffmpeg', ['-v', 'error', '-i', source, '-map', '0:v:0', '-c', 'copy', '-bsf:v', hold, join(dir, file)]);
      }
      writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ id: 'v', src: file }] }] }));
      const film = await open(dir);
      try {
        for (const [time, pts] of [[0, 0], [1 / 24, 42000], [0.0412, 0], [4 / 24, 167000], [7 / 24, held ? 250000 : 292000], [0.2912, 250000], [1 / 24, 42000]]) {
          await film.film.seek(time);
          const captured = await film.film.page.locator('#v').evaluate((video) => {
            const frame = new VideoFrame(video);
            try { return frame.timestamp; } finally { frame.close(); }
          });
          assert.equal(captured, pts, file + ' at ' + time);
        }
      } finally { await film.close(); }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Mac exact video retries keep the second half-speed frame after two missing presentation callbacks', { skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-retry-picture-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=96x54:r=120000/1001:d=1',
      '-c:v', 'libx264', '-threads', '1', '-bf', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', '120000', join(dir, 'a.mp4')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 96, h: 54 }, tracks: [{ clips: [
      { id: 'cut', src: 'a.mp4', time: [0.25, 0.75], speed: 0.5 },
    ] }] }));
    const session = await open(dir);
    try {
      await session.film.seek(0);
      await session.film.page.locator('#cut').evaluate((v) => {
        const real = v.requestVideoFrameCallback.bind(v);
        window.retrySeeks = [];
        v.addEventListener('seeking', () => window.retrySeeks.push(v.currentTime));
        // A separate observer may request the same presentation. Suppress both seek attempts by time of delivery.
        v.requestVideoFrameCallback = (callback) => real((...args) => { if (window.retrySeeks.length >= 3) callback(...args); });
      });
      // The target is 258333 μs. A 500 μs retry crosses into picture 31 at 258592 μs.
      await session.film.seek(1 / 60);
      const { seeks, stamp } = await session.film.page.locator('#cut').evaluate((v) => {
        const frame = new VideoFrame(v);
        try { return { seeks: window.retrySeeks, stamp: frame.timestamp }; } finally { frame.close(); }
      });
      assert.equal(seeks.length, 3, 'both retries were exercised');
      assert.equal(stamp, 250250, 'picture 30 after retries at ' + seeks);
    } finally { await session.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Mac preview and export seek the stored WebM packet behind a MOV without moving an off-grid edit', {
  skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 60_000,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-alpha-clock-'));
  try {
    const source = join(dir, 'source.mov');
    const vp9 = join(dir, '.openfilm', 'cache', 'seek', '012345abcdef.webm');
    mkdirSync(join(dir, '.openfilm', 'cache', 'seek'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24:duration=0.5',
      '-c:v', 'libx264', '-threads', '1', '-video_track_timescale', '24000', source]);
    execFileSync('ffmpeg', ['-v', 'error', '-i', source, '-c:v', 'libvpx-vp9', '-threads', '1', '-deadline', 'realtime', vp9]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ id: 'v', src: 'source.mov' }] }] }));
    const film = await open(dir, { swap: file => file === source ? vp9 : null });
    try {
      for (const preview of [false, true]) {
        for (const [time, pts] of [[0, 0], [1 / 24, 42000], [0.0412, 0], [4 / 24, 167000], [7 / 24, 292000], [0.2912, 250000]]) {
          if (preview) await film.film.page.evaluate(t => window.__filmEditor.watch(t), time);
          else await film.film.seek(time);
          const frame = await film.film.page.locator('#v').evaluate(v => {
            const decoded = new VideoFrame(v);
            try { return decoded.timestamp; } finally { decoded.close(); }
          });
          assert.equal(frame, pts, (preview ? 'preview' : 'export') + ' at ' + time);
        }
      }
    } finally { await film.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Mac paused preview lets a nested timeline correct its expired picture at frame 32', { skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-nested-picture-'));
  try {
    const sub = join(dir, 'timelines', 'sub'), stage = { w: 96, h: 54 };
    mkdirSync(sub, { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=96x54:r=30:d=4',
      '-c:v', 'libx264', '-threads', '1', '-g', '30', '-bf', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', '15360', join(sub, 'clock.mp4')]);
    writeFileSync(join(sub, 'film.html'), filmHtml({ stage, tracks: [{ clips: [
      { id: 'first', src: 'clock.mp4', time: [1, 2.5] }, { id: 'last', src: 'clock.mp4', at: 1.5, time: [0, 0.5] },
    ] }] }));
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage, tracks: [{ clips: [
      { id: 'subfilm', src: 'timelines/sub/film.html', time: [0, 2] },
    ] }] }));
    const session = await open(dir);
    try {
      const pictures = await session.film.page.evaluate(async () => {
        // A top-level film.seek() is an export draw. Only the live parent steers the child's media.
        const watch = t => window.__filmEditor.watch(t);
        await watch(30 / 30);
        const child = document.getElementById('subfilm').contentWindow;
        const video = child.document.getElementById('first');
        const seeks = [], results = [];
        video.addEventListener('seeking', () => seeks.push(video.currentTime));
        for (const i of [31, 32, 33]) {
          const before = child.__filmVideos();
          const ready = await watch(i / 30);
          const after = child.__filmVideos(), frame = new child.VideoFrame(video);
          results.push({ ready, stamp: frame.timestamp, at: video.currentTime, seeks: seeks.splice(0),
            shown: after.shown - before.shown, unshown: after.unshown - before.unshown });
          frame.close();
        }
        return results;
      });
      assert.deepEqual(pictures.map(p => p.stamp), [2033333, 2066667, 2100000], JSON.stringify(pictures));
      assert.ok(pictures.every(p => p.ready === true && p.shown === 1 && p.unshown === 0), JSON.stringify(pictures));
      const edge = pictures[1];
      assert.ok(edge.seeks.some(t => t > 62 / 30 + 0.001), 'the corrected picture was resubmitted: ' + edge.seeks);
      assert.ok(edge.seeks.every(t => t < 63 / 30) && Math.abs(edge.at - 62 / 30) < 4e-6);
    } finally { await session.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Mac nested preview never resubmits an obsolete correction after the parent cut', { skip: process.platform !== 'darwin' || !hasFfmpeg, timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-nested-picture-'));
  try {
    const sub = join(dir, 'timelines', 'sub'), stage = { w: 96, h: 54 };
    mkdirSync(sub, { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=96x54:r=30:d=4',
      '-c:v', 'libx264', '-threads', '1', '-g', '30', '-bf', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', '15360', join(sub, 'clock.mp4')]);
    writeFileSync(join(sub, 'film.html'), filmHtml({ stage, tracks: [{ clips: [
      { id: 'first', src: 'clock.mp4', time: [1, 2.5] }, { id: 'last', src: 'clock.mp4', at: 1.5, time: [0, 0.5] },
    ] }] }));
    writeFileSync(join(dir, 'title.html'), page('end', 1));
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage, tracks: [{ clips: [
      { id: 'subfilm', src: 'timelines/sub/film.html', time: [0, 2] }, { id: 'end', src: 'title.html', at: 2 },
    ] }] }));
    const session = await open(dir);
    try {
      const result = await session.film.page.evaluate(async () => {
        const watch = t => window.__filmEditor.watch(t);
        await watch(31 / 30);
        const child = document.getElementById('subfilm').contentWindow;
        const video = child.document.getElementById('first');
        let changed = null;
        const lateWrites = [];
        // Move the parent past the child exactly when the correction visits the middle of the packet.
        // The old child no longer draws, so its own draw count stays unchanged.
        video.addEventListener('seeking', () => {
          if (changed) lateWrites.push(video.currentTime);
          else if (video.currentTime > 62 / 30 + 0.001) changed = watch(2.25);
        });
        const old = await watch(32 / 30);
        const current = await changed;
        return { old, current, lateWrites };
      });
      assert.deepEqual(result, { old: false, current: true, lateWrites: [] });
    } finally { await session.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a failed remote decode identifies the visible resource without its signed query', { timeout: 60000 }, async (t) => {
  const server = createServer((req, res) => {
    const font = req.url.startsWith('/title.');
    res.writeHead(req.url.startsWith('/missing.') ? 503 : 200, {
      'access-control-allow-origin': '*', 'content-type': font ? 'font/woff2' : 'image/png',
    });
    res.end('invalid bytes');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const root = mkdtempSync(join(tmpdir(), 'of-page-decode-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const site = await serve(root);
  t.after(() => site.close());
  const browser = await launch();
  t.after(() => browser.close());
  for (const [file, expected] of [['title.woff2', 'font-decode'], ['photo.png', 'visible image'], ['missing.png', '503']]) {
    const src = origin + '/' + file + '?signature=private-example';
    const draw = file === 'title.woff2'
      ? `await new FontFace("Heading", 'url("${src}")').load()`
      : `const image = document.querySelector('img'); image.src = '${src}'; await image.decode()`;
    writeFileSync(join(root, 'scene.html'), `<body style="margin:0"><img width="140" height="80">
      <script>window.film={duration:2,width:320,height:180,async frame(){${draw}}}</script></body>`);
    writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'caption', src: 'scene.html', time: [0, 2] }] },
    ] }));
    const movie = await FilmPage.open(browser, site.url, 'film.html');
    try {
      await assert.rejects(movie.seek(0.25), error => {
        assert.deepEqual(error.pageFrameFailure, { clip: 'caption', source: 'scene.html', time: 0.25 });
        assert.ok(error.message.includes(expected), error.message);
        assert.ok(error.message.includes(origin + '/' + file), error.message);
        assert.doesNotMatch(error.message, /signature|private-example/);
        return true;
      });
    } finally { await movie.close(); }
  }
});
