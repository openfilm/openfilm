import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installedFontFile, installedFonts } from 'openfilm/kernel/server/fonts';
import { keywordSpans } from '../lib/caption-keywords.mjs';
import { regionBox } from '../lib/captions.mjs';
import { captionBlockHeight, captionPosition, captionsAsDrawn, casedAs, jianyingCaptionFonts, jianyingCaptionStyle, subtitleStyles } from './jianying-captions.mjs';

const square = { width: 1080, height: 1080 };
const style = (css) => jianyingCaptionStyle({ css }, square, undefined, 'Caption');

test('a Korean region cue keeps its font metrics, edge, spacing and shadow on the editable glyph', () => {
  const look = {
    settings: 'region:main align:center',
    region: regionBox('id:main\nwidth:100%\nlines:3\nregionanchor:50%,100%\nviewportanchor:50%,94%'),
    css: { font: '500 4cqmin/1.45 system-ui, "PingFang SC", Arial, sans-serif', background: 'none', color: '#fff',
      '-webkit-text-stroke': '0.055em rgba(0,0,0,0.84)', 'text-shadow': '0em 0.05em 0.22em rgba(0,0,0,0.72)', 'letter-spacing': '0.04em' },
  };
  assert.equal(captionBlockHeight(look, square, '안녕'), 62.64);
  assert.deepEqual(captionPosition(look, square, '안녕'), { x: 0, y: -0.822 });
  assert.deepEqual(captionPosition(look, square, '안녕\nHello'), { x: 0, y: -0.764 });
  const { glyph, material } = jianyingCaptionStyle(look, square, undefined, '안녕');
  assert.equal(glyph.size, 6.92);
  assert.equal(glyph.strokes[0].width, 0.055);
  assert.equal(glyph.strokes[0].content.solid.alpha, 0.84);
  assert.deepEqual(glyph.shadows, [{ alpha: 0.72, distance: 5, angle: -90, diffuse: 0.0367, content: { solid: { color: [0, 0, 0] } } }]);
  assert.equal(material.check_flag, 7 | 8 | 32);
  assert.equal(material.letter_spacing, 0.04);
});

test('the same CSS stack can use a verified Hangul font and the requested face for a second Latin cue', async () => {
  const faces = await installedFonts();
  const latin = faces.find((f) => f.locale === 'latin');
  const korean = faces.find((f) => f.sample === '한');
  const stack = [latin?.family, korean?.family, 'sans-serif'].filter(Boolean).join(', ');
  const look = { css: { 'font-family': stack } };
  const fonts = await jianyingCaptionFonts(['Hello', '안녕'].map((text) => ({ draftLook: look, text })));
  const en = jianyingCaptionStyle(look, square, fonts, 'Hello');
  const ko = jianyingCaptionStyle(look, square, fonts, '안녕');
  if (latin) assert.equal(en.material.font_path, (await installedFontFile([latin.family]))?.path);
  assert.equal(ko.material.font_path, korean && (await installedFontFile([korean.family]))?.path);
  assert.equal(ko.glyph.font?.path, ko.material.font_path);
  assert.equal(style({ 'font-family': 'Missing family' }).glyph.font, undefined);
});

test('subtitle lengths in pixels, em and container units become the same relative edge and spacing', () => {
  const stage = { width: 1000, height: 500 };
  for (const size of ['40px', '4cqw', '8cqh', '8cqmin', '2.5em', '250%']) {
    const { material, glyph } = jianyingCaptionStyle({ css: {
      'font-size': size, '-webkit-text-stroke': '2px rgba(0, 0, 0, .4)', 'letter-spacing': '-1px',
      'text-shadow': 'rgba(255, 0, 0, .5) 0 4px 6px, 0 5px 12px #000',
    } }, stage, undefined, 'Line');
    assert.equal(glyph.size, 6.92);
    assert.equal(glyph.strokes[0].width, 0.05);
    assert.equal(glyph.strokes[0].content.solid.alpha, 0.4);
    assert.equal(material.letter_spacing, -0.025);
    assert.deepEqual(glyph.shadows, [{ alpha: 0.5, distance: 10, angle: -90, diffuse: 0.025, content: { solid: { color: [1, 0, 0] } } }]);
  }
});

test('multiline settings anchor the entire block at its start, centre or end and keep it in frame', () => {
  const stage = { width: 1000, height: 1000 };
  const look = { css: { 'font-size': '40px', 'line-height': '125%' } };
  const at = (line) => captionPosition({ ...look, settings: 'position:40% size:70% line:' + line }, stage, 'A\r\nB');
  assert.equal(captionBlockHeight(look, stage, 'A\r\nB'), 100);
  assert.deepEqual(at('25%'), { x: -0.2, y: 0.4 });
  assert.deepEqual(at('25%,center'), { x: -0.2, y: 0.5 });
  assert.deepEqual(at('25%,end'), { x: -0.2, y: 0.6 });
  assert.deepEqual(at('100%'), { x: -0.2, y: -0.9 });
  assert.deepEqual(at('auto'), { x: -0.2, y: -0.82 });
  const region = regionBox('id:side\nwidth:40%\nregionanchor:50%,100%\nviewportanchor:75%,80%');
  assert.deepEqual(captionPosition({ ...look, region, settings: 'region:side' }, stage, 'A\nB'), { x: 0.5, y: -0.5 });
  assert.deepEqual(captionPosition({ ...look, region, settings: 'region:side size:100% position:30%,line-left align:start' }, stage, 'A\nB'), { x: 0.62, y: -0.5 });
  assert.deepEqual(captionPosition({ ...look, region, settings: 'region:side line:auto position:70%,line-right align:end' }, stage, 'A\nB'), { x: 0.38, y: -0.5 });
  assert.deepEqual(captionPosition({ ...look, region, settings: 'region:side line:25%' }, stage, 'A\nB'), { x: 0, y: 0.4 });
  assert.deepEqual(captionPosition(undefined, stage, 'Legacy'), { x: 0, y: -0.8 });
});

test('a gradient leaves readable solid ink and a lost box leaves a contrasting outline only on subtitles', () => {
  const css = { '--color': 'transparent', '--fill': 'linear-gradient(90deg, #0000, #ffcc00 30%, #fff)' };
  const { glyph } = style(css);
  assert.deepEqual(glyph.fill.content.solid, { alpha: 1, color: [1, 0.8, 0] });
  assert.deepEqual(glyph.strokes[0].content.solid.color, [0, 0, 0]);
  assert.deepEqual(style({ color: '#111', '--box': '#fff' }).glyph.strokes[0].content.solid.color, [1, 1, 1]);
  assert.deepEqual(style({ color: 'white', background: 'none' }).glyph.strokes, []);
  assert.equal(style({ color: 'transparent', '-webkit-text-stroke': '1px white' }).glyph.fill.content.solid.alpha, 0);
  const ordinary = jianyingCaptionStyle({ css: { ...css, 'text-shadow': '1px 2px 3px #000' } }, square);
  assert.equal(ordinary.glyph.fill.content.solid.alpha, 0);
  assert.deepEqual(ordinary.glyph.strokes, []);
  assert.equal(ordinary.glyph.shadows, undefined);
  assert.equal(ordinary.material.check_flag, 7);
});

test('an underline is the editor\'s own, and words in capitals are written so', () => {
  const style = (css) => jianyingCaptionStyle({ css }, { width: 1920, height: 1080 }, undefined, 'Words').glyph.underline;
  assert.equal(style({ 'text-decoration': 'underline' }), true);
  assert.equal(style({ 'text-decoration': 'none' }), false);
  assert.equal(casedAs('one two-three 四', 'uppercase'), 'ONE TWO-THREE 四');
  assert.equal(casedAs('ONE Two', 'lowercase'), 'one two');
  assert.equal(casedAs("it's one two-three (four) élan", 'capitalize'), "It's One Two-Three (Four) Élan");
  assert.equal(casedAs('as typed', 'none'), 'as typed');
  assert.equal(casedAs('straße', 'uppercase'), 'straße', 'a letter that would become two');
});

test('a caption as the film draws it: its lines, its middle, its size, and room for its widest line', () => {
  const wide = { width: 1920, height: 1080 };
  const drawn = { lines: ['A line as wide as', 'the picture'], x: 0.3, y: 0.8, w: 0.88, size: 0.05, pitch: 0.07 };
  const look = { css: { 'font-size': 'calc(2cqh + 3cqh)' }, settings: 'line:10%', drawn };
  assert.deepEqual(captionPosition(look, wide, 'one'), { x: -0.4, y: -0.6 });
  assert.equal(captionBlockHeight(look, wide, 'one'), 0.07 * 1080 * 2);
  const material = (/** @type {number} */ w) => jianyingCaptionStyle({ ...look, drawn: { ...drawn, w } }, wide, undefined, 'one').material;
  assert.equal(jianyingCaptionStyle(look, wide, undefined, 'one').glyph.size, 4.8656, 'a size only the browser works out');
  assert.equal(material(0.88).line_spacing, 0.4);
  assert.deepEqual([material(0.2), material(0.88), material(0.97)].map((m) => m.line_max_width), [0.82, 0.9504, -1]);
  assert.equal(jianyingCaptionStyle({ css: {} }, wide, undefined, 'one').material.line_max_width, undefined, 'not drawn: the draft\'s own');
});

test('words are as large in the editor as in the film: of the picture\'s width, and by the font\'s own box', () => {
  const look = (/** @type {number} */ px, /** @type {number} */ height) => ({ css: { 'font-family': 'Face' },
    drawn: { lines: ['x'], x: 0.5, y: 0.5, w: 0.5, size: px / height, pitch: (px * 1.25) / height } });
  /* as 剪映 11.9 drew size 8 (measured on its screen, 2026-12-28): Arial\'s letters 94.7 px on a picture 1920 wide */
  const arial = new Map([['Face', { name: 'Arial', path: '/Arial.ttf', box: 0.9385, lift: 0.0876, cjk: false }]]);
  const of = (/** @type {number} */ px, /** @type {number} */ width, /** @type {number} */ height, /** @type {string} */ text, fonts = arial) =>
    jianyingCaptionStyle(look(px, height), { width, height }, fonts, text);
  assert.ok(Math.abs(of(94.7, 1920, 1080, 'HHHH').glyph.size - 8) < 0.05, `${of(94.7, 1920, 1080, 'HHHH').glyph.size}`);
  /* Chinese in any font 88.7 px there, 50 px on one 1080 wide, tall or square */
  for (const [px, width, height] of [[88.7, 1920, 1080], [50, 1080, 1920], [50, 1080, 1080]]) {
    const { glyph, material, drop } = of(px, width, height, '今天，我');
    assert.ok(Math.abs(glyph.size - 8) < 0.05, `${width} × ${height}: ${glyph.size}`);
    assert.equal(material.line_spacing, 0.25, 'lines their size apart, and a quarter');
    assert.equal(drop, 0, 'not in the font: the editor\'s own');
  }
  /* the letters\' box is less than their size: lines as far apart as the film\'s; and down to where the film has them */
  const { material, drop } = of(80, 1920, 1080, 'Hi');
  assert.equal(material.line_spacing, 0.3319);
  assert.equal(drop, 0.013, '7 px of 540');
  assert.equal(of(80, 1920, 1080, '今天', new Map([['Face', { name: 'Tall', path: '/T.ttf', box: 1.2, lift: 0.1, cjk: true }]])).drop, 0.0148, 'a font with them');
});

test('what is drawn goes on its own cue only: by its track and its place in the file, and with the same words', () => {
  const drawn = (/** @type {string[]} */ ...lines) => ({ lines, x: 0.5, y: 0.9, w: 0.5, size: 0.05, pitch: 0.06 });
  const cue = (/** @type {string} */ text, /** @type {number} */ index, /** @type {number} */ nth) => ({ text, captionTrack: { index }, draftLook: { css: {}, nth } });
  const cues = [cue('One long line', 1, 0), cue('changed since', 1, 1), cue('not drawn', 1, 2), cue('另一种语言', 3, 0), cue('no such track', 7, 0),
    { text: 'no style', captionTrack: { index: 1 } }];
  const out = captionsAsDrawn(cues, [1, 3], [[drawn('One long', 'line'), drawn('as it was'), null], [drawn('另一种', '语言')]]);
  assert.deepEqual(out.map((c) => c.draftLook?.drawn?.lines), [['One long', 'line'], undefined, undefined, ['另一种', '语言'], undefined, undefined]);
  assert.equal(out[1], cues[1]);
});

test('keywords of a subtitle are ranges of its characters in their own color and size, the lines broken as in the film', () => {
  const glyph = /** @type {any} */ ({ size: 10, bold: false, italic: false, strokes: [] });
  const look = (/** @type {string} */ words, /** @type {Record<string, string>} */ css) => ({ css: {}, keywords: { css, spans: keywordSpans(words) } });
  const styles = subtitleStyles(look('五官看着都更<c.em>立体舒展</c>', { color: '#ffd400', 'font-size': '1.2em' }), '五官看着\n都更立体舒展', glyph);
  assert.deepEqual(styles.map((s) => [s.range, s.size]), [[[0, 7], 10], [[7, 11], 12]]);
  assert.deepEqual(/** @type {any} */ (styles[1]).fill.content.solid.color, [1, 212 / 255, 0]);
  assert.deepEqual(subtitleStyles(look('A <c.em>big deal</c> 😀<c.em>ok</c>', { color: '#f00' }), 'A big deal 😀ok', glyph).map((s) => s.range), [[0, 2], [2, 10], [10, 12], [12, 14]]);
  assert.deepEqual(subtitleStyles(undefined, 'ab', glyph).map((s) => s.range), [[0, 2]]);
});
