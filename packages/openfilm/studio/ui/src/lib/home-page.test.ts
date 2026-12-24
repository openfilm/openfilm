import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LOOK, FIRST, groundOf, lightness, parseHome, partsOf, placed, thingsFor } from './home-page.ts';
import { SCENES } from './scene-cards.ts';

test('a home nothing is kept of is as it comes, and so is what of it cannot be read', () => {
  assert.deepEqual(parseHome(null), { things: null, look: LOOK });
  assert.deepEqual(parseHome('{ broken'), { things: null, look: LOOK });
  assert.deepEqual(parseHome('[]'), { things: null, look: LOOK });
  const read = parseHome(JSON.stringify({ things: ['scene:add-captions', 'nonsense', 4, 'scene:add-captions', 'skill:a/b'], look: { wall: 'moon', colour: 'red', blur: 900, icon: 3, names: 'yes', top: 'clock', layout: 'cards', shelf: false } }));
  assert.deepEqual(read.things, ['scene:add-captions', 'skill:a/b']);
  assert.deepEqual(read.look, { ...LOOK, blur: 40, icon: 52, top: 'clock', layout: 'cards', shelf: false });
});

test('its words are in weights that look as they are named in Chinese too', () => {
  /* a Mac draws Chinese at any weight between 500 and 600 heavier than at 600: small words would stand over their heading */
  for (const name of ['Home', 'ChatHome', 'Dialog']) {
    const css = readFileSync(new URL(`../components/chat-home/${name}.module.css`, import.meta.url), 'utf8'), weights = [...css.matchAll(/font-weight: (\d+)/g)].map(([, weight]) => Number(weight));
    assert.ok(weights.length > 0 && weights.every((weight) => weight % 100 === 0), `${name}: ${weights.filter((weight) => weight % 100)}`);
  }
});

test('an empty home stays empty: everything can be taken off it', () => {
  assert.deepEqual(parseHome(JSON.stringify({ things: [] })).things, []);
});

test('making one like a video is first in every language, and OpenFilm\'s own skills on it are there', () => {
  for (const language of ['zh-CN', 'en', 'ja', 'ko', 'es'] as const) {
    const things = thingsFor(language);
    assert.equal(things[0], FIRST);
    assert.equal(new Set(things).size, things.length);
    for (const thing of things) {
      const { kind, id } = partsOf(thing);
      if (kind === 'scene') assert.ok(SCENES.some((scene) => scene.id === id && scene.words[language]), `${id} in ${language}`);
    }
  }
});

test('one put in a place stands there, from among them or from elsewhere, and the others make room', () => {
  const things = ['scene:a', 'scene:b', 'scene:c', 'scene:d'] as const;
  assert.deepEqual(placed(things, 'scene:a', 2), ['scene:b', 'scene:c', 'scene:a', 'scene:d']);
  assert.deepEqual(placed(things, 'scene:d', 1), ['scene:a', 'scene:d', 'scene:b', 'scene:c']);
  assert.deepEqual(placed(things, 'scene:x', 1), ['scene:a', 'scene:x', 'scene:b', 'scene:c', 'scene:d']);
  assert.deepEqual(placed(things, 'scene:a', 9), ['scene:b', 'scene:c', 'scene:d', 'scene:a']);
  assert.equal(placed(things, 'scene:a', 0), things, 'where it stood already: nothing is changed');
});

test('what is written on a wall is read on it', () => {
  assert.equal(groundOf({ wall: 'none', colour: '#000000' }, true), null);
  assert.equal(groundOf({ wall: 'colour', colour: '#e9e7e2' }, true)?.ink, 'dark');
  assert.equal(groundOf({ wall: 'colour', colour: '#1d2f45' }, false)?.ink, 'light');
  /* a picture is written on in white, with more shade the lighter it is */
  const shade = (tone: number) => Number(/\/ ([\d.]+)\)/.exec(groundOf({ wall: 'own', colour: '#000000' }, false, tone)!.veil)![1]);
  assert.equal(groundOf({ wall: 'hills', colour: '#000000' }, false)?.ink, 'light');
  assert.ok(shade(0.1) < shade(0.5) && shade(0.5) < shade(0.9));
  assert.ok(lightness('#ffffff') > 0.99 && lightness('#000000') === 0);
  /* soft light is pale by day and deep by night; the place to write is white paper on a picture, and by night on a pale colour */
  assert.deepEqual([groundOf({ wall: 'mist', colour: '#000000' }, false), groundOf({ wall: 'mist', colour: '#000000' }, true)].map((ground) => [ground?.ink, ground?.paper]), [['dark', undefined], ['light', undefined]]);
  assert.equal(groundOf({ wall: 'hills', colour: '#000000' }, true)?.paper, true);
  assert.deepEqual([['#e9e7e2', true], ['#e9e7e2', false], ['#1d2f45', true]].map(([colour, dark]) => groundOf({ wall: 'colour', colour: colour as string }, dark as boolean)?.paper), [true, undefined, undefined]);
});
