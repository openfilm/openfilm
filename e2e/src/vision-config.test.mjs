import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AnalysisCache, analysisKey, bodyArea, hasBeauty, hasBody, hasVideoEffects, BEAUTY_KEYS, BODY_KEYS, SIGNED_KEYS, VISION_DEFAULTS, VISION_PROPERTIES, reuseAnalysis, videoEffects } from '../../packages/openfilm/src/vision-config.mjs';
import { filmHtml, readFilmFile } from '../../plugins/film/lib/film-doc.mjs';

test('video effects default off, clamp invalid controls and round-trip as ordinary clip CSS', () => {
  assert.equal(hasVideoEffects(videoEffects(() => undefined)), false);
  const values = { '--of-cutout': '1', '--of-cutout-edge': 'NaN', '--of-beauty-smooth': '3', '--of-beauty-light': '-1' };
  const settings = videoEffects((key) => values[key]);
  assert.deepEqual(settings, { ...VISION_DEFAULTS, cutout: true, edge: 0.25, smooth: 1, light: 0, warm: 0, bypass: false, keyColor: '#00ff00', outlineColor: '#ffffff', outlineStyle: 'solid', lipColor:'#a62138', blushColor:'#c45970', shadowColor:'#72505b',
    bodyLegsArea: null, bodySlimArea: null, bodyZoomArea: null });
  assert.equal(hasVideoEffects({ ...settings, bypass: true }), false);
  const film = { tracks: [{ clips: [{ id: 'v', src: 'v.mp4', time: [1, 3], style: '--of-cutout: 1; --of-beauty-smooth: 0.35; filter: contrast(1.1)' }] }] };
  assert.equal(readFilmFile(filmHtml(film)).doc.tracks[0].clips[0].style, film.tracks[0].clips[0].style);
});

test('playback reuse never carries a mask across a reverse seek, jump or paused frame', () => {
  assert.equal(reuseAnalysis(1, 1.02, true), true);
  assert.equal(reuseAnalysis(1, 0.9, true), false);
  assert.equal(reuseAnalysis(1, 1.3, true), false);
  assert.equal(reuseAnalysis(1, 1.1, false), false);
});

test('analysis cache is byte bounded, reuses source times and evicts the least recently used mask', () => {
  const cache = new AnalysisCache(12);
  cache.set('a', 'first', 6); cache.set('b', 'second', 6);
  assert.equal(cache.get('a'), 'first');
  cache.set('c', 'third', 6);
  assert.equal(cache.get('b'), null);
  assert.equal(cache.get('a'), 'first');
  cache.set('a', 'replacement', 4);
  assert.equal(cache.bytes, 10);
  cache.set('huge', 'unused', 13);
  assert.equal(cache.get('huge'), null);
  assert.equal(cache.bytes, 10);
  assert.equal(analysisKey('video.mp4', 1, false), analysisKey('video.mp4', 1.00000001, false));
  assert.notEqual(analysisKey('video.mp4', 1, false), analysisKey('video.mp4', 1, true));
});

test('every beauty control enables analysis, signed controls clamp and quality modes never reuse stale masks', () => {
  for (const key of BEAUTY_KEYS) assert.equal(hasBeauty({ [key]: .25 }), true, key);
  assert.equal(reuseAnalysis(1, 1.02, true, 1), false);
  assert.equal(reuseAnalysis(1, 1.02, true, 2), false);
  assert.equal(reuseAnalysis(1, 1.06, true, 0), false);
  const properties = { '--of-cutout-mode': '99', '--of-cutout-shrink': '-9', '--of-cutout-color': 'url(https://example.com)', '--of-beauty-chin': '-.5' };
  const settings = videoEffects((p) => properties[p]);
  assert.equal(settings.mode, 4); assert.equal(settings.shrink, -1); assert.equal(settings.chin, -.5); assert.equal(settings.keyColor, '#00ff00');
});

test('what goes both ways reads below zero, the rest does not; the body needs no face and an outline alone is no effect', () => {
  const lowest = videoEffects(() => '-5');
  for (const key of [...BEAUTY_KEYS, ...BODY_KEYS]) assert.equal(lowest[key], SIGNED_KEYS.includes(key) ? -1 : 0, key);
  for (const key of ['smile', 'smallFace', 'smileLines', 'slim', 'bodyLegs']) assert.ok(!SIGNED_KEYS.includes(key), key);
  for (const key of BODY_KEYS) {
    const settings = videoEffects((p) => ({ [VISION_PROPERTIES[key]]: '.4' })[p]);
    assert.equal(hasBody(settings), true, key);
    assert.equal(hasBeauty(settings), false, `${key} needs no face`);
    assert.equal(hasVideoEffects(settings), true, key);
  }
  assert.equal(VISION_PROPERTIES.bodyLegs, '--of-body-legs');
  assert.equal(VISION_PROPERTIES.smileLines, '--of-beauty-smile-lines');
  assert.equal(VISION_PROPERTIES.outlineOffset, '--of-cutout-outline-offset');
  assert.equal(hasVideoEffects(videoEffects((p) => ({ '--of-cutout-outline': '.5' })[p])), false);
});

test("a body control's area: read as written, its own where it is not or does not say enough, as wide as a person", () => {
  const read = (values) => videoEffects((p) => values[p]);
  assert.deepEqual(read({ '--of-body-legs-area': '.5 .9' }).bodyLegsArea, [.5, .9]);
  assert.deepEqual(read({ '--of-body-slim-area': '.5, .4, .3, 2' }).bodySlimArea, [.5, .4, .3, 1]);
  assert.equal(read({ '--of-body-slim-area': '.5 .4 .3' }).bodySlimArea, null);
  assert.equal(read({ '--of-body-zoom-area': 'auto .4 .3' }).bodyZoomArea, null);
  /* a person standing is about as wide in a wide picture as in a tall one */
  assert.ok(Math.abs(bodyArea('bodySlim', 16 / 9)[2] * 16 / 9 - .7) < .002);
  assert.equal(bodyArea('bodySlim', 9 / 16)[2], .9);
  assert.equal(read({ '--of-cutout-outline-style': 'dotted', '--of-cutout-outline-color': 'red' }).outlineStyle, 'solid');
  assert.equal(read({ '--of-cutout-outline-color': '#0AF' }).outlineColor, '#00AAFF');
});
