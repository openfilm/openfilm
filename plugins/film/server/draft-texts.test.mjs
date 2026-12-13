import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftText, freeName, isTextClipSrc, keyframesOf, textShadowOf } from './draft-texts.mjs';
import { jianyingShadow } from './jianying-captions.mjs';

const stage = { w: 1080, h: 1920 };
/** A sample: the words' middle at (x, y), `scale` and `turn` (degrees), `o` shown. */
const at = (x, y, { scale = 1, turn = 0, o = 1 } = {}) => {
  const r = (turn * Math.PI) / 180;
  return { x, y, a: scale * Math.cos(r), b: scale * Math.sin(r), c: -scale * Math.sin(r), d: scale * Math.cos(r), o };
};
const seconds = (n, fps = 30) => Array.from({ length: n }, (_, i) => i / fps);

test('a line of words of the library is the text component in the project', () => {
  assert.equal(isTextClipSrc('saved/openfilm/text-text/text.html#t=0,10'), true);
  assert.equal(isTextClipSrc('saved/openfilm/stickers-box/sticker.html'), false);
  assert.equal(isTextClipSrc('text.html'), false);
  assert.equal(isTextClipSrc(undefined), false);
});

test('keyframes: the fewest that, joined by straight lines, are every frame', () => {
  assert.deepEqual(keyframesOf([0, 1, 2, 3, 4], 0.01), [0, 4], 'a straight run: its ends');
  assert.deepEqual(keyframesOf([0, 1, 2, 2, 2], 0.01), [0, 2, 4], 'a corner kept');
  assert.deepEqual(keyframesOf([0, 0.004, 0, 0.004, 0], 0.005), [0, 4], 'within the tolerance');
  assert.deepEqual(keyframesOf([5], 0.01), [0]);
});

test('a still line of words: its place, no keyframes, its size the material\'s', () => {
  const samples = Array.from({ length: 30 }, () => at(540, 480, { scale: 0.5 }));
  const motion = draftText(samples, stage, 100, { seconds: seconds(30), length: 1, fade: null });
  assert.ok(motion);
  assert.deepEqual(motion.keys, []);
  assert.deepEqual(motion.place, { x: 0, y: 0.5, scale: 1, rotation: 0, alpha: 1 });
  assert.equal(motion.size, 50, 'drawn at half its page\'s size: 50 px on the picture');
  assert.deepEqual([motion.from, motion.to], [0, 30]);
});

test('a moving line: keyframes of its place, size and turn, as few as reproduce each frame', () => {
  /* across the picture in a straight line, growing, then still; turning a little */
  const samples = Array.from({ length: 60 }, (_, i) => at(100 + Math.min(i, 30) * 10, 960, { scale: 1 + Math.min(i, 30) / 100, turn: i < 30 ? -i / 10 : -3 }));
  const motion = draftText(samples, stage, 80, { seconds: seconds(60), length: 2, fade: null });
  assert.ok(motion);
  const keys = Object.fromEntries(motion.keys.map((k) => [k.property, k.points]));
  assert.deepEqual(Object.keys(keys).sort(), ['KFTypePositionX', 'KFTypeRotation', 'KFTypeScaleX']);
  assert.deepEqual(keys.KFTypePositionX.map(([frame]) => frame), [0, 30, 59]);
  assert.equal(keys.KFTypePositionX[1][1], Number(((400 / 1080) * 2 - 1).toFixed(6)));
  assert.deepEqual(keys.KFTypeRotation.map(([frame, v]) => [frame, v]), [[0, 0], [30, -3], [59, -3]]);
  /* the size most frames have (1.3) is the material's: 80 px × 1.3 */
  assert.equal(motion.size, 104);
  assert.deepEqual(keys.KFTypeScaleX[0], [0, Number((1 / 1.3).toFixed(6))]);
});

test('opacity and fades: an alpha keyframe ramp, the frames it is clear in at its ends left off', () => {
  /* clear for 10 frames, then in over 10, shown; the clip fades out over its last third of a second */
  const samples = Array.from({ length: 60 }, (_, i) => at(540, 960, { o: i < 10 ? 0 : Math.min(1, (i - 10) / 10) }));
  const motion = draftText(samples, stage, 80, { seconds: seconds(60), length: 2, fade: [0, 1 / 3] });
  assert.ok(motion);
  assert.equal(motion.from, 11, 'its first frame is the first that shows');
  assert.equal(motion.to, 60);
  const alpha = motion.keys.find((k) => k.property === 'KFTypeAlpha');
  assert.ok(alpha);
  assert.deepEqual(alpha.points[0], [0, 0.1], 'frames from its own first');
  assert.ok(alpha.points.some(([frame, v]) => frame === 9 && v === 1), 'fully in at its 20th frame of the film');
  assert.ok(motion.keys.every((k) => k.property === 'KFTypeAlpha'), 'nothing else moves');
});

test('a skewed line is not the editor\'s text; one never shown has no motion', () => {
  const skew = [{ x: 0, y: 0, a: 1, b: 0, c: 0.4, d: 1, o: 1 }];
  assert.equal(draftText(skew, stage, 50, { seconds: [0], length: 1, fade: null }), null);
  assert.equal(draftText([at(0, 0, { o: 0 })], stage, 50, { seconds: [0], length: 1, fade: null }), null);
  /* a mirror is no turn either */
  assert.equal(draftText([{ x: 0, y: 0, a: -1, b: 0, c: 0, d: 1, o: 1 }], stage, 50, { seconds: [0], length: 1, fade: null }), null);
});

test('a CSS text-shadow as the editor\'s: falling below is -90°, its distance and softness of the words\' size', () => {
  assert.deepEqual(textShadowOf('rgba(107, 51, 0, 0.18) 0px 6px 0px'), { color: 'rgba(107, 51, 0, 0.18)', x: 0, y: 6, blur: 0 });
  assert.equal(textShadowOf('none'), null);
  const shadow = jianyingShadow(textShadowOf('rgba(107, 51, 0, 0.18) 0px 6px 0px'), 120);
  assert.deepEqual(shadow, { alpha: 0.18, content: { solid: { color: [0.4196, 0.2, 0] } }, distance: 5, diffuse: 0, angle: -90 });
  assert.equal(jianyingShadow(textShadowOf('rgba(0, 0, 0, 0) 2px 2px 4px'), 100), null, 'a clear shadow is none');
  assert.equal(jianyingShadow(textShadowOf('rgb(0, 0, 0) 3px -3px 0px'), 100)?.angle, 45, 'up and to the right');
});

test('a font file\'s name in the draft is its own unless taken', () => {
  assert.equal(freeName('Douyin.ttf', new Set()), 'Douyin.ttf');
  assert.equal(freeName('Straße.ttf', new Set(['STRASSE.TTF', 'Straße (2).ttf'])), 'Straße (3).ttf');
  assert.equal(freeName('λόγος.otf', new Set(['λόγοσ.OTF'])), 'λόγος (2).otf');
  assert.equal(freeName('Douyin.ttf', new Set(['douyin.TTF'])), 'Douyin (2).ttf');
  assert.equal(freeName('a', new Set(['a', 'a (2)'])), 'a (3)');
  assert.equal(freeName('Cafe\u0301.ttf', new Set(['Caf\u00e9.ttf', 'CAF\u00c9 (2).TTF'])), 'Cafe\u0301 (3).ttf');
  assert.equal(freeName('Cafe.ttf', new Set(['Caf\u00e9.ttf'])), 'Cafe.ttf');
});
