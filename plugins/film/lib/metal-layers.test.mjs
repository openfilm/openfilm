import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { clipSpan, filmHtml, sourceAt } from './film-doc.mjs';
import { metalLayers, metalWindows } from './metal-layers.mjs';
import { SEEK_NUDGE_SECONDS } from './rate.mjs';
import { open } from './shared.mjs';

const ffmpeg = { skip: spawnSync('ffmpeg', ['-version']).status !== 0 && 'no ffmpeg' };

test('flat video layers use the film clock for placement and the source clock for pictures without changing the page', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-metal-layers-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=160x90:r=16:d=2',
      '-c:v', 'libx264', '-preset', 'ultrafast', join(dir, 'shot.mp4')]);
    writeFileSync(join(dir, 'mark.html'), '<script>window.film={width:320,height:180,duration:1,frame(){}}</script>');
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, keyframes: {
      strobe: 'from { opacity: 1; clip-path: inset(0%); } 50%, to { opacity: 0; clip-path: inset(20%); }',
      push: 'from { scale: 1; } to { scale: 1.2; }',
    }, tracks: [
      { clips: [{ id: 'mark', src: 'mark.html', time: [0, 1] }] },
      { clips: [{ id: 'inset', src: 'shot.mp4', time: [0.5, 1.5], at: 0.25, speed: 2, box: { x: 7, y: 16, w: 60, h: 120 },
        style: 'object-fit: cover; object-position: 65% 25%; mix-blend-mode: screen; filter: contrast(1.1); animation: strobe var(--clip-length) steps(1) both' }] },
      { clips: [{ id: 'base', src: 'shot.mp4', time: [0, 1], style: 'object-fit: cover; animation: push 1s linear both' }] },
    ] }));
    const session = await open(dir);
    try {
      const page = session.film.page;
      const state = () => page.evaluate(() => [document.body.outerHTML, document.getAnimations().map(a => [a.playState, a.currentTime])]);
      const before = await state();
      const { frames, overlay } = await metalLayers(page, 8, 8, 1);
      assert.deepEqual(await state(), before);
      assert.equal(overlay, true);
      assert.deepEqual(frames.map(l => l.length), [1, 1, 2, 2, 2, 2, 1, 1]);
      assert.deepEqual(frames[4].map(l => l.id), ['base', 'inset']);
      assert.equal(frames[4][0].scale, 1.1);
      assert.deepEqual(frames[2][1], { id: 'inset', src: 'shot.mp4', time: 500000 + SEEK_NUDGE_SECONDS * 1e6,
        box: [7, 16, 60, 120], position: [0.65, 0.25], scale: 1, opacity: 1, blend: 'screen',
        filter: 'contrast(1.1)', clip: 'inset(0%)', mask: 'none' });
      assert.equal(frames[4][1].time, 1000000 + SEEK_NUDGE_SECONDS * 1e6);
      assert.equal(frames[4][1].opacity, 0);
      assert.equal(frames[4][1].clip, 'inset(20%)');
      assert.deepEqual(await metalWindows(page, 3, 7, 8, 1), [
        { a: 3, b: 7, id: 'mark', kind: 'page', track: 0, src: 'mark.html' },
        { a: 3, b: 6, id: 'inset', kind: 'video', track: 1, src: 'shot.mp4' },
        { a: 3, b: 7, id: 'base', kind: 'video', track: 2, src: 'shot.mp4' },
      ]);
      assert.deepEqual(await metalLayers(page, 4, 8, 1, 3), { frames: frames.slice(3, 7), overlay: true });
      assert.deepEqual(await state(), before);

      // A tab that draws the pages as they are composed lays them out itself: any look but one that reads the footage.
      for (const [css, blocked] of /** @type {const} */ ([['#mark { filter: contrast(.8); border-radius: 9px; box-shadow: 2px 2px red; animation: strobe 1s both; rotate: 3deg; left: 5px }', undefined],
        ['#mark { mix-blend-mode: screen }', true], ['#mark { backdrop-filter: blur(5px) }', true]])) {
        const sheet = await page.addStyleTag({ content: css });
        assert.deepEqual((await metalWindows(page, 0, 8, 8, 1, false, false, false, true)).filter(w => w.kind === 'page').map(w => w.blocked), [blocked], css);
        assert.equal((await metalWindows(page, 0, 8, 8, 1)).find(w => w.kind === 'page').blocked, true, css);
        assert.deepEqual((await metalLayers(page, 8, 8, 1, 0, false, false, [], true))?.frames.map(f => f.length), blocked ? undefined : [1, 1, 2, 2, 2, 2, 1, 1], css);
        await sheet.evaluate(el => el.remove());
      }
      // Refuse the whole plan on an unsupported layer, even after reading earlier clips' animations.
      for (const css of ['#inset { object-fit: scale-down !important }', '#inset { mix-blend-mode: multiply !important }',
        '#mark { filter: contrast(.8) }', '#mark { mix-blend-mode: screen }', '#mark { backdrop-filter: blur(5px) }',
        'video { box-shadow: 2px 2px red }',
        '@keyframes turn { to { rotate: 3deg } } #inset { animation: turn 1s both paused !important }']) {
        const sheet = await page.addStyleTag({ content: css });
        const current = await state();
        assert.equal(await metalLayers(page, 8, 8, 1), null, css);
        assert.deepEqual(await state(), current);
        await sheet.evaluate(el => el.remove());
      }
      await page.evaluate(() => { document.body.style.borderRadius = '50%'; });
      assert.equal(await metalLayers(page, 8, 8, 1), null);
      assert.equal(await metalWindows(page, 0, 8, 8, 1), null);
    } finally { await session.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Metal draws the incoming picture at a rounded cut and keeps its original source clock', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-metal-cut-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=160x90:r=30:d=2',
      '-c:v', 'libx264', '-preset', 'ultrafast', join(dir, 'shot.mp4')]);
    const timeline = filmHtml({ stage: { w: 160, h: 90 }, tracks: [
      { clips: [{ id: 'tail', src: 'shot.mp4', time: [0, 32 / 30] }, { id: 'next', src: 'shot.mp4', time: [0.5, 1], at: 1.067 }] },
    ] });
    const session = await open(dir, { timeline });
    try {
      const { page, meta } = session.film;
      const { frames } = await metalLayers(page, 2, 30, meta.duration, 31);
      assert.deepEqual(frames.map(frame => frame.map(l => l.id)), [['tail'], ['next']]);
      assert.equal(frames[1][0].time, 500000 + SEEK_NUDGE_SECONDS * 1e6);
      const next = await metalLayers(page, 1, 30, meta.duration, 33);
      assert.equal(next.frames[0][0].time, 533000 + SEEK_NUDGE_SECONDS * 1e6);
    } finally { await session.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Metal holds the last picture through a short overrun without moving the next cut', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-metal-trim-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=160x90:r=30:d=1',
      '-c:v', 'libx264', '-preset', 'ultrafast', join(dir, 'shot.mp4')]);
    // In both edits, the tick at one second still belongs to the first clip.
    for (const { time, speed, cut, heldFrames } of [
      { time: [0.5, 1.012], speed: 0.5, cut: 1.024, heldFrames: 2 },
      { time: [0, 1.001], speed: 1, cut: 1.001, heldFrames: 1 },
    ]) {
      const clip = { id: 'tail', src: 'shot.mp4', time, speed };
      const timeline = filmHtml({ stage: { w: 160, h: 90 }, tracks: [
        { clips: [clip, { id: 'next', src: 'shot.mp4', time: [0, 0.5], at: cut }] },
      ] });
      const session = await open(dir, { timeline });
      try {
        const { frames } = await metalLayers(session.film.page, heldFrames + 2, 60, session.film.meta.duration, 59);
        const held = Math.round((sourceAt(clipSpan(clip, 1), 1, clip) + SEEK_NUDGE_SECONDS) * 1e6);
        assert.deepEqual(frames.map(frame => frame.map(l => l.id)), [...Array(heldFrames + 1).fill(['tail']), ['next']]);
        assert.ok(frames[0][0].time < held && held < 1e6, `seek ${held} µs at cut ${cut} s`);
        assert.deepEqual(frames.slice(1, -1).map(([l]) => l.time), Array(heldFrames).fill(held));
      } finally { await session.close(); }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Metal windows ignore other cuts, keep stacked page overlays and distinguish fill, contain and black gaps', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-metal-windows-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=160x90:r=16:d=2',
      '-c:v', 'libx264', '-preset', 'ultrafast', join(dir, 'shot.mp4'), '-frames:v', '1', join(dir, 'photo.png')]);
    writeFileSync(join(dir, 'mark.html'), '<script>window.film={width:320,height:180,duration:2,frame(){}}</script>');
    const timeline = filmHtml({ stage: { w: 320, h: 180 }, keyframes: {
      grow: 'from { scale: 0.5; opacity: 0; } to { scale: 1; opacity: 1; }',
    }, tracks: [
      { clips: [{ id: 'top', src: 'mark.html', time: [0, .75] },
        { id: 'next', src: 'mark.html', at: .75, time: [.25, 1], box: { x: 25, y: 8, w: 140, h: 75 },
          style: 'opacity: .8; animation: grow .5s both' }] },
      { clips: [{ id: 'upper', src: 'mark.html', at: .5, time: [0, .75] }] },
      { clips: [{ id: 'contained', src: 'shot.mp4', at: .25, time: [0, .5] },
        { id: 'filled', src: 'shot.mp4', at: .75, time: [0, .75], style: 'object-fit: fill' },
        { id: 'soft', src: 'shot.mp4', at: 1.5, time: [0, .25], class: 'soft' },
        { id: 'still', src: 'photo.png', at: 1.75, time: [0, .25] },
        { id: 'last', src: 'shot.mp4', at: 2.25, time: [0, .25] }] },
      { clips: [{ id: 'between', src: 'mark.html', at: .51, time: [0, .05] },
        { id: 'under', src: 'mark.html', at: 2.25, time: [0, .25] }] },
    ] }).replace('</head>', '<style>.soft { filter: blur(2px) } #still { border-radius: 50% }</style></head>');
    const session = await open(dir, { timeline });
    try {
      const page = session.film.page;
      const windows = await metalWindows(page, 0, 20, 8, 2.5);
      assert.deepEqual(windows.filter(w => w.blocked).map(w => [w.id, w.a, w.b]), [['soft', 12, 14], ['still', 14, 16]]);
      assert.deepEqual(windows.filter(w => w.moving).map(w => w.id), ['next'], 'a static page can have an animated iframe');
      assert.ok(!windows.some(w => w.id === 'between'), 'a short page between ticks never covers a sampled frame');
      assert.deepEqual(await metalLayers(page, 2, 8, 2.5), { frames: [[], []], overlay: true });
      const part = await metalLayers(page, 10, 8, 2.5, 2);
      assert.equal(part.overlay, true);
      assert.deepEqual(part.frames.map(([l]) => l.fit), [...Array(4).fill('contain'), ...Array(6).fill('fill')]);
      assert.equal(await metalLayers(page, 1, 8, 2.5, 12), null, 'a spatial filter');
      assert.equal(await metalLayers(page, 1, 8, 2.5, 14), null, 'a still');
      assert.equal(await metalLayers(page, 2, 8, 2.5, 16), null, 'no picture');
      assert.equal(await metalLayers(page, 2, 8, 2.5, 18), null, 'a page behind a video');
      await page.addStyleTag({ content: 'body { background: blue }' });
      assert.equal(await metalWindows(page, 0, 20, 8, 2.5), null, 'stage-wide CSS');
    } finally { await session.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Metal shares a fixed photo only within one sample and keeps fades and masked motion frame-specific',
  { skip: process.platform !== 'darwin' || process.arch !== 'arm64' }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'of-metal-photo-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'photo.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const timeline = filmHtml({ stage: { w: 160, h: 90 }, keyframes: { push: 'from { scale: 1 } to { scale: 1.2 }' },
      tracks: [
        { id: 'moving', style: 'mask-image:linear-gradient(black,transparent);animation:push 1s linear both' },
        { id: 'fading', overrides: [{ fade: [0.5, 0] }] },
        { id: 'badge' },
      ].map(clip => ({ clips: [{ ...clip, src: 'photo.png', time: [0, 1] }] })) });
    const session = await open(dir, { timeline });
    t.after(() => session.close());
    const page = session.film.page;
    const read = () => metalLayers(page, 8, 8, 1, 0, false, true);
    const { frames } = await read();
    const [badge, fade, motion] = frames[0];
    assert.equal(badge, frames[7][0]);
    assert.notEqual(fade.look.opacity, frames[7][1].look.opacity);
    assert.notDeepEqual(motion.look.matrix, frames[7][2].look.matrix);
    assert.match(motion.look.mask, /linear-gradient/);
    await page.addStyleTag({ content: '#badge { opacity: .25 !important }' });
    assert.equal((await read()).frames[0][0].look.opacity, 0.25);
    assert.equal(badge.look.opacity, 1);
  });
