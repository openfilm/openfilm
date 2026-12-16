import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from './film-doc.mjs';
import { launch, serve } from './host.mjs';
import { metalPages } from './metal-pages.mjs';

const entrance = 'enter .5s linear both';
const title = (animation = entrance, script = '', markup = '') =>
  '<!doctype html><style>body{margin:0}div{height:24px;width:40px;background:#c40;animation:' + animation + '}'
  + '@keyframes enter{from{opacity:0;transform:translateX(0px)}to{opacity:1;transform:translateX(60px)}}'
  + '@keyframes exit{from{opacity:1}to{opacity:0}}</style><div></div>' + markup
  + '<script>window.film={width:160,height:90,duration:4,frame(t){' + script + '}}</script>';

async function setup(t, { keyframes, tracks = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'of-metal-motion-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // The renderer loads the iframe lazily on its first seek.
  const site = await serve(dir, { renderRanges: [] });
  t.after(() => site.close());
  const browser = await launch();
  t.after(() => browser.close());
  const entry = 'film.html';
  return async (content, clip = {}, fps = 24) => {
    writeFileSync(join(dir, 'title.html'), content);
    writeFileSync(join(dir, entry), filmHtml({ stage: { w: 160, h: 90 }, keyframes, tracks: [
      { clips: [{ id: 'title', src: 'title.html', time: [0, 4], ...clip }] },
      ...tracks,
    ] }));
    let captures = 0;
    const tab = await metalPages({ browser, site, entry, fps, scale: 1, end: 4, onCapture() { captures++; } });
    assert.ok(tab);
    t.after(() => tab.close());
    return async (a, b, shots, compare = true) => {
      const before = captures;
      const ink = await tab.draw(a, b);
      assert.ok(ink);
      assert.equal(captures - before, shots);
      if (!compare) return ink;
      assert.ok(shots === 1 ? ink.overlay : ink.overlays?.length > 1, 'active effects must keep moving');
      // One-frame windows never qualify for CSS reuse. Compare all their PNGs
      // in the same compositor, including the very first and last held frames.
      for (let f = a; f < b; f++) {
        const reference = await tab.draw(f, f + 1);
        const actual = ink.overlay ?? ink.overlays[ink.overlayIndices[f - a]];
        assert.equal(actual, reference.overlay, 'overlay at frame ' + f);
      }
      assert.equal(captures - before, shots + b - a);
      return ink;
    };
  };
}

test('a moving title becomes a single transparent picture once its CSS entrance finishes', async t => {
  const open = await setup(t);
  const draw = await open(title());
  const first = await draw(0, 24, 13);
  await draw(48, 72, 1);
  await draw(5, 17, 8);
  const other = await open(title());
  const later = await other(24, 25, 1, false);
  const blank = await open(title().replace('<div></div>', ''));
  const empty = await blank(0, 1, 1, false);
  assert.equal(first.overlays[first.overlayIndices[0]], empty.overlay, 'first frame should be transparent');
  assert.equal(first.overlays[first.overlayIndices[12]], later.overlay, 'a fresh tab paints the same stopped title');
});

test('a delayed exit resumes on the actual trimmed and retimed clock', async t => {
  const open = await setup(t);
  const draw = await open(title(entrance + ',exit .25s linear 1.5s forwards'), { time: [0.5, 4], speed: 2 });
  await draw(0, 24, 5);
});

test('sampling never seeks past a CSS entrance that drops out of getAnimations at its end', async t => {
  const open = await setup(t);
  for (const fill of ['', ' backwards']) {
    const content = title('enter .5s linear' + fill);
    const draw = await open(content, {}, 8);
    const ink = await draw(0, 8, 8, false);
    // A separate, forward-only tab still has the animation when it draws the early frames.
    const reference = await open(content, {}, 8);
    for (let f = 0; f < 8; f++) {
      const one = await reference(f, f + 1, 1, false);
      assert.equal(ink.overlay ?? ink.overlays[ink.overlayIndices[f]], one.overlay, 'frame ' + f + fill);
    }
  }
});

test('paused animation on hidden footage leaves the CSS title free to hold', async t => {
  const open = await setup(t, {
    keyframes: { zoom: 'from { scale: 1 } to { scale: 1.2 }' },
    tracks: [{ hidden: true, clips: [{ id: 'footage', src: 'clip.mp4', time: [0, 4], style: 'animation: zoom 4s linear both' }] }],
  });
  const draw = await open(title(), {}, 8);
  await draw(0, 8, 5);
});

test('CSS on a scripted or independently animated page does not authorize a hold', async t => {
  const open = await setup(t);
  for (const content of [
    title(entrance, 'document.body.style.background = t>.6&&t<.8?"blue":"white"'),
    title(entrance, '', '<progress></progress>'),
    title('enter .3s infinite alternate both'),
  ]) {
    const draw = await open(content);
    await draw(12, 24, 12, false);
  }
});
