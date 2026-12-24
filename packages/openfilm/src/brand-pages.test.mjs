/* How a brand looks in a film (brand-pages.mjs): its colors each to their place, every way of every part drawn, and each
   a page that shows what it does at t from t alone. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BRAND_LASTS, BRAND_PARTS, BRAND_WAYS, brandInks, brandPage, brandPart, captionLook, contrast, gatherInks, wayOf } from './brand-pages.mjs';

const inks = (/** @type {string[]} */ ...all) => all.map((hex) => ({ hex }));
const CAFE = { name: '山野 <咖啡>', line: '永康路 12 号', inks: inks('#1f3b2d', '#f3e9d8', '#c8643b'), title: { family: "Songti SC'; }", weight: 700 }, mark: { file: 'mark-1.svg', clear: true, edge: '#1f3b2d', ratio: 1 } };

test('each color to its place: words are read on what they are on, and a logo is seen', () => {
  assert.deepEqual(brandInks(CAFE), { main: '#1f3b2d', onMain: '#f3e9d8', seat: '#f3e9d8', onSeat: '#1f3b2d', spark: '#c8643b' }, 'a dark logo is not on the dark color');
  assert.equal(brandInks({ ...CAFE, mark: { ...CAFE.mark, edge: '#ffffff' } }).seat, '#1f3b2d', 'a light one is');
  assert.equal(brandInks({ inks: CAFE.inks, mark: { file: 'a.jpg', clear: false, ground: '#eeeeee' } }).seat, '#eeeeee', 'one with a ground of its own goes on that');
  assert.equal(brandInks({ inks: [] }).onMain, '#ffffff');
  for (const main of ['#ffe14d', '#ff5a1f', '#4b3bff', '#7a7a7a', '#ffffff', '#000000']) {
    const { onMain } = brandInks({ inks: inks(main) });
    assert.ok(contrast(onMain, main) >= 4.2, `${onMain} on ${main}`);
  }
});

test('its colors put together: what the logo and the site agree on, not what a site was built with', () => {
  assert.deepEqual(gatherInks({ mark: ['#1f3b2d', '#f3e9d8', '#c8643b'], said: ['#0d6efd'], often: ['#1e3a2c'] }), ['#1f3b2d', '#f3e9d8', '#c8643b', '#0d6efd'], 'a dark green is a color too');
  assert.deepEqual(gatherInks({ said: ['#007aff'], often: ['#ffffff', '#ff6900', '#000000', '#757575', '#ff6700'] }).slice(0, 2), ['#ff6900', '#007aff'], 'used more than named');
  assert.equal(gatherInks({ mark: ['#000000'], said: ['#10bcec'], often: ['#ffffff'] })[0], '#000000', 'a black logo is of a brand in black');
  assert.equal(gatherInks({ mark: ['#111111'], said: ['#ff5a1f'], often: ['#ff5a1f'] })[0], '#ff5a1f', 'unless its site both names a color and uses it');
  const all = gatherInks({ mark: ['#ff5a1f'], ground: '#f6f4ef', words: '#111111' });
  assert.deepEqual(all, ['#ff5a1f', '#f6f4ef', '#111111'], 'something light and something dark besides');
  assert.deepEqual(gatherInks({}), ['#ffffff', '#141416']);
});

test('every way of every part is drawn, with the brand\'s words as words', () => {
  for (const part of BRAND_PARTS) {
    const seen = new Set();
    for (const way of BRAND_WAYS[part]) {
      const { html, css } = brandPart(part, { ...CAFE, ways: { [part]: way } }, { mark: '/a"b.svg', person: 'A & B', words: '1 < 2' });
      seen.add(html + css);
      assert.match(html, new RegExp(`^<div class="b ${part} ${way}" style="`));
      assert.doesNotMatch(html, /<咖啡>|a"b|1 < 2|A & B/, `${part} ${way}`);
      assert.doesNotMatch(css + html, /Songti SC'; }|undefined|NaN/, `${part} ${way}`);
      assert.equal((css.match(/{/g) ?? []).length, (css.match(/}/g) ?? []).length, `${part} ${way}: every rule ends`);
    }
    assert.equal(seen.size, BRAND_WAYS[part].length, `${part}: each way is another`);
    assert.equal(wayOf({ ways: { [part]: 'nothing' } }, part), BRAND_WAYS[part][0]);
  }
  /* with a name alone there is a brand too */
  for (const part of BRAND_PARTS) assert.match(brandPart(part, { name: 'Northpeak', inks: [] }, { words: 'Hello', person: 'Mia' }).html, /Northpeak|Hello|Mia/);
});

test('a page of a film: as long as it plays, its fonts beside it, its words from its address', () => {
  const page = brandPage('opening', CAFE, { mark: 'logo.svg', fonts: { title: 'title 1.woff2' } });
  assert.match(page, /^<!doctype html>\n<html>/);
  assert.match(page, /src="logo\.svg"/);
  assert.match(page, /@font-face \{ font-family: 'Songti SC'; src: url\("title%201\.woff2"\) format\('woff2'\)/);
  assert.match(page, new RegExp(`window\\.film = \\{ duration: ${BRAND_LASTS.opening}, frame\\(\\) \\{\\}`));
  assert.match(brandPage('corner', CAFE, { mark: 'logo.svg' }), /window\.film = \{ frame\(\) \{\}/, 'as long as its clip');
  assert.match(brandPage('strap', CAFE, { person: 'Mia', role: 'Founder' }), /URLSearchParams/);
  assert.match(captionLook({ ...CAFE, ways: { captions: 'edge' } }), /-webkit-text-stroke: 0\.1em #1f3b2d/);
});
