import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createColorAssist, pictureStageRect, samePlaybackLine, stagePointToSamplePixel } from './color-assist.ts';

test('meter uses a 5×5 neighborhood, Rec.709 luma, and rejects bars and transparent pixels', async () => {
  const { meterReading } = await import('./color-assist.ts');
  const stage = { w: 7, h: 7 };
  const frame = { width: 7, height: 7, placement: { box: { x: 1, y: 0, w: 5, h: 7 }, picture: null } };
  const pixels = new Uint8Array(7 * 7 * 4).fill(255);
  for (let y = 1; y <= 5; y++) for (let x = 1; x <= 5; x++) pixels.set([100, 50, 20, 255], (y * 7 + x) * 4);
  pixels.set([225, 50, 20, 255], 24 * 4);
  assert.deepEqual(meterReading(pixels, frame, stage, .5, .5), [105, 50, 20, 60]);
  assert.equal(meterReading(pixels, frame, stage, .04, .5), null);
  pixels[24 * 4 + 3] = 0;
  assert.equal(meterReading(pixels, frame, stage, .5, .5), null);
});

test('meter keeps three stable letters, rebases only the moved point and drops stale samples', () => {
  const a = createColorAssist();
  const points = () => a.getSnapshot().meter.points;
  a.syncClip('one');
  a.setWbActive(true);
  a.setMeterActive(true);
  assert.equal(a.getSnapshot().wb.active, false);
  for (const u of [.1, .2, .3, .4]) a.placeMeterPoint(u, .5, [10, 10, 10, 10]);
  assert.deepEqual(points().map(p => [p.id, p.u]), [['A', .1], ['B', .2], ['C', .3]]);
  a.measure('one', () => [50, 50, 50, 50]);
  a.placeMeterPoint(.6, .4, [80, 80, 80, 80], 'B');
  assert.deepEqual(points().map(p => [p.base[3], p.current?.[3]]), [[10, 50], [80, 80], [10, 50]]);
  a.removeMeterPoint('B');
  assert.deepEqual(points().map(p => p.id), ['A', 'C']);
  a.placeMeterPoint(.9, .8, [70, 70, 70, 70]);
  assert.equal(points().find(p => p.id === 'B')?.u, .9);
  a.measure('one', 'unavailable');
  assert.ok(points().every(p => p.current === null));
  a.removeMeterPoint();
  assert.equal(points().length, 0);
  a.placeMeterPoint(.3, .5, [20, 20, 20, 20]);
  a.setWbActive(true);
  assert.equal(a.getSnapshot().meter.active, false);
  a.setMeterActive(true);
  a.setExposure({ enabled: true });
  assert.equal(a.handleEscape(), true);
  assert.equal(a.getSnapshot().meter.active, false);
  assert.equal(a.getSnapshot().exposure.enabled, true);
  a.setMeterActive(true);
  a.syncClip('two');
  a.measure('one', () => [12, 12, 12, 12]);
  assert.deepEqual(points(), []);
  assert.equal(a.getSnapshot().meter.active, false);
});

test('audio clock compensation keeps live warnings, but a seek, loop, rate change or pause invalidates samples', () => {
  const line = { ms: 6000, at: 1100, rate: 1 };
  assert.equal(samePlaybackLine(line, { ...line, at: 1100.25 }), true);
  assert.equal(samePlaybackLine(line, { ...line, at: 1099.5 }), true);
  assert.equal(samePlaybackLine(line, { ...line, at: 1120 }), false);
  assert.equal(samePlaybackLine(line, { ...line, ms: 7200 }), false);
  assert.equal(samePlaybackLine(line, { ...line, at: 3100 }), false);
  assert.equal(samePlaybackLine(line, { ...line, rate: 2 }), false);
  assert.equal(samePlaybackLine(line, null), false);
  assert.equal(samePlaybackLine(null, null), false);
});

test('createColorAssist defaults off, auto-enables on threshold/mode edit, and handles Escape in order', () => {
  const assist = createColorAssist();
  assert.equal(assist.getSnapshot().exposure.enabled, false);
  assert.equal(assist.getSnapshot().exposure.high, 93);
  assert.equal(assist.getSnapshot().exposure.low, 6);
  assert.equal(assist.getSnapshot().exposure.mode, 'both');

  assist.setExposure({ high: 85 });
  assert.equal(assist.getSnapshot().exposure.enabled, true);
  assert.equal(assist.getSnapshot().exposure.high, 85);

  assist.setExposure({ high: 120, low: -5 });
  assert.equal(assist.getSnapshot().exposure.high, 100);
  assert.equal(assist.getSnapshot().exposure.low, 0);

  assist.setWbActive(true, 'shot-a');
  assert.equal(assist.getSnapshot().wb.active, true);
  // Escape exits WB picking first, leaving exposure check enabled.
  assert.equal(assist.handleEscape(), true);
  assert.equal(assist.getSnapshot().wb.active, false);
  assert.equal(assist.getSnapshot().exposure.enabled, true);
  // Second Escape exits exposure check.
  assert.equal(assist.handleEscape(), true);
  assert.equal(assist.getSnapshot().exposure.enabled, false);
  assert.equal(assist.handleEscape(), false);
});

test('syncClip clears stale exposure stats and exits WB when switching clips', () => {
  const assist = createColorAssist();
  assist.setExposure({ enabled: true });
  assist.setExposureStats({ clipId: 'a', overPct: 12.5, underPct: 1.2, hist128: [], width: 100, height: 56, time: 1, error: null });
  assist.setWbActive(true, 'a');
  assist.syncClip('b');
  assert.equal(assist.getSnapshot().exposureStats, null);
  assert.equal(assist.getSnapshot().wb.active, false);
  assert.equal(assist.getSnapshot().wb.clipId, 'b');
});

test('stagePointToSamplePixel handles full-frame, letterbox, pillarbox, and horizontal flip', () => {
  // Full-frame 16:9 clip
  const full = stagePointToSamplePixel(0.5, 0.5, { w: 1920, h: 1080 }, null, 384, 216);
  assert.deepEqual(full, { x: 192, y: 108, u: 0.5, v: 0.5 });

  // Pillarbox 4:3 picture centered in 16:9 stage: picture sits at x=240..1680 (0.125..0.875)
  const pillar = {
    box: { x: 0, y: 0, w: 1920, h: 1080 },
    picture: { x: 0.125, y: 0, w: 0.75, h: 1, across: [1, 0] as [number, number], down: [0, 1] as [number, number] },
  };
  assert.equal(stagePointToSamplePixel(0.05, 0.5, { w: 1920, h: 1080 }, pillar, 300, 225), null, 'black pillar bar rejected');
  const center = stagePointToSamplePixel(0.5, 0.5, { w: 1920, h: 1080 }, pillar, 300, 225);
  assert.deepEqual(center, { x: 150, y: 112, u: 0.5, v: 0.5 });

  // Horizontally flipped clip: clicking left edge (relX=0.1) samples right side of source (u=0.9 -> x=90)
  const flipped = {
    box: { x: 0, y: 0, w: 1000, h: 500 },
    picture: { x: 0, y: 0, w: 1, h: 1, across: [-1, 0] as [number, number], down: [0, 1] as [number, number] },
  };
  const rect = pictureStageRect({ w: 1000, h: 500 }, flipped);
  assert.equal(rect.flipX, true);
  const pt = stagePointToSamplePixel(0.1, 0.5, { w: 1000, h: 500 }, flipped, 100, 50);
  assert.equal(pt?.x, 90);
  assert.equal(pt?.y, 25);
});

test('late exposure results cannot relabel a different shot or reappear after Escape', () => {
  const assist = createColorAssist();
  assist.syncClip('a');
  assist.setExposure({ enabled: true });
  const result = { clipId: 'a', overPct: 90, underPct: 1, hist128: [], width: 48, height: 27, time: 0, error: null };
  assist.syncClip('b');
  assist.setExposureStats(result);
  assert.equal(assist.getSnapshot().exposureStats, null);
  assist.handleEscape();
  assist.setExposureStats({ ...result, clipId: 'b' });
  assert.equal(assist.getSnapshot().exposureStats, null);
});

test('rotated clip uses its actual picture axes and excludes pixels clipped by its box', () => {
  // A clockwise 90° turn maps the top-left quarter of the source to the top right of the stage.
  const stage = { w: 100, h: 100 };
  const rotated = { box: { x: 0, y: 0, w: 100, h: 100 },
    basis: [0, 100, -100, 0, 100, 0] as [number, number, number, number, number, number],
    picture: { x: 0, y: 0, w: 1, h: 1, across: [0, 1] as [number, number], down: [-1, 0] as [number, number] } };
  const hit = stagePointToSamplePixel(0.8, 0.25, stage, rotated, 100, 100);
  assert.deepEqual([hit?.x, hit?.y], [25, 20]);
  const inset = { box: { x: 25, y: 0, w: 50, h: 100 },
    picture: { ...rotated.picture, x: -0.5, w: 2, across: [1, 0] as [number, number], down: [0, 1] as [number, number] } };
  assert.equal(stagePointToSamplePixel(0.1, 0.5, stage, inset, 100, 100), null);
});

test('only the graded side contributes to split warnings and histogram', async () => {
  const { computeExposureOverlay } = await import('openfilm/color');
  const pixels = new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
  const view = computeExposureOverlay(pixels, 4, 1, { include: (x: number) => x >= 2 });
  assert.equal(view.overPct, 50);
  assert.equal(view.underPct, 0);
  assert.equal(view.hist128.reduce((a, b) => a + b, 0), 2);
  assert.equal(view.overlay[3], 0);
  const empty = computeExposureOverlay(pixels, 4, 1, { include: () => false });
  assert.deepEqual([empty.overPct, empty.underPct], [0, 0]);
});
