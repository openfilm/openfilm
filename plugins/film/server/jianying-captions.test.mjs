import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installedFontFile, installedFonts } from 'openfilm/kernel/server/fonts';
import { regionBox } from '../lib/captions.mjs';
import { captionBlockHeight, captionPosition, casedAs, jianyingCaptionFonts, jianyingCaptionStyle } from './jianying-captions.mjs';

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
  assert.equal(glyph.size, 5.76);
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
    assert.equal(glyph.size, 11.52);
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
