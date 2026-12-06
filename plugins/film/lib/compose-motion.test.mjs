import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { buildMotionFilter, evalEasing, evalMotion, samplePieceMotion } from './compose-motion.mjs';

test('evalEasing matches linear and cubic-bezier endpoints and symmetry', () => {
  assert.equal(evalEasing('linear', 0), 0);
  assert.equal(evalEasing('linear', 0.5), 0.5);
  assert.equal(evalEasing('linear', 1), 1);
  assert.ok(Math.abs(evalEasing('ease-in-out', 0.5) - 0.5) < 1e-4);
  /* cubic-bezier(0.22, 1, 0.36, 1) is ease-out-quint-like: rises quickly past 0.5 */
  assert.ok(evalEasing('cubic-bezier(0.22, 1, 0.36, 1)', 0.5) > 0.8);
});

test('evalMotion evaluates fade, zoom and shake tracks with fill modes and delays', () => {
  const fadeOut = {
    duration: 450,
    delay: 9550,
    fill: 'both',
    keyframes: [
      { offset: 0, easing: 'ease-in-out', opacity: 1 },
      { offset: 1, easing: 'linear', opacity: 0 },
    ],
  };
  const zoom = {
    duration: 10000,
    delay: 0,
    fill: 'both',
    keyframes: [
      { offset: 0, easing: 'linear', scale: [1, 1] },
      { offset: 0.2, easing: 'linear', scale: [1, 1] },
      { offset: 0.4, easing: 'linear', scale: [1.2, 1.2] },
      { offset: 1, easing: 'linear', scale: [1.2, 1.2] },
    ],
  };
  const shake = {
    duration: 10000,
    delay: 0,
    fill: 'both',
    keyframes: [
      { offset: 0, easing: 'linear', translate: [{ kind: 'px', v: 0 }, { kind: 'px', v: 0 }] },
      { offset: 0.5, easing: 'linear', translate: [{ kind: 'px', v: -10 }, { kind: 'px', v: 6 }] },
      { offset: 1, easing: 'linear', translate: [{ kind: 'px', v: 0 }, { kind: 'px', v: 0 }] },
    ],
  };
  const box = { w: 1920, h: 1080 };
  /* Before zoom starts, before fadeOut starts */
  const early = evalMotion([fadeOut, zoom], 1, box, 2);
  assert.equal(early.opacity, 1);
  assert.equal(early.sx, 1);
  /* Mid-zoom + peak shake at 5s with scale=2 (4K) */
  const mid = evalMotion([fadeOut, zoom, shake], 5, box, 2);
  assert.equal(mid.opacity, 1);
  assert.ok(Math.abs(mid.sx - 1.2) < 1e-4);
  assert.ok(Math.abs(mid.tx - (-20)) < 1e-4);
  assert.ok(Math.abs(mid.ty - 12) < 1e-4);
  /* Mid-fadeOut at 9.775s */
  const fading = evalMotion([fadeOut], 9.775, box, 1);
  assert.ok(Math.abs(fading.opacity - 0.5) < 1e-3);
});

test('samplePieceMotion returns null on static stretches of animated clips and builds filters on moving stretches', () => {
  const fadeOut = [{
    duration: 450,
    delay: 19550,
    fill: 'both',
    keyframes: [
      { offset: 0, easing: 'ease-in-out', opacity: 1 },
      { offset: 1, easing: 'linear', opacity: 0 },
    ],
  }];
  const box = { w: 1920, h: 1080 };
  /* First 10 seconds of a 20s clip with fadeOut at the end -> completely static! */
  assert.equal(samplePieceMotion(fadeOut, 0, 600, 60, box, 1), null);
  /* Last 2 seconds -> active fade */
  const active = samplePieceMotion(fadeOut, 18, 120, 60, box, 1);
  assert.ok(active && active.hasFade && !active.hasSpatial);
  const built = buildMotionFilter(active, { w: 1920, h: 1080, fps: 60, ground: '0x000000', alphaFade: false, tag: '0' });
  assert.ok(built.filters.includes('sendcmd=f='));
  assert.ok(built.filters.includes('colorchannelmixer@f0'));
  assert.ok(built.tempFile && existsSync(built.tempFile));
  rmSync(built.tempFile, { force: true });
});
