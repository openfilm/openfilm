import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FIRST, FROSTED, HOME, ICON, LOOK, MOST, STYLES, addressOf, frostOf, groundOf, lightness, parseHome, partsOf, placed, sameLook, styled, surfaceOf, thingsFor } from './home-page.ts';
import { SCENES } from './scene-cards.ts';

test('a home nothing is kept of is as it comes, and so is what of it cannot be read', () => {
  for (const raw of [null, '{ broken', '[]']) assert.deepEqual(parseHome(raw), HOME);
  const read = parseHome(JSON.stringify({ as: 2, things: ['scene:add-captions', 'nonsense', 4, 'scene:add-captions', 'skill:a/b'], look: { wall: 'moon', colour: 'red', frost: 900, icon: 3, names: 'yes', top: 'clock', layout: 'cards', shelf: false, most: 9, glass: 'ice', words: 'one\n two' } }));
  assert.deepEqual(read.things, ['scene:add-captions', 'skill:a/b']);
  assert.deepEqual(read.look, { ...LOOK, frost: 100, icon: ICON.min, top: 'clock', layout: 'cards', shelf: false, most: MOST.cards.max, words: 'one two' });
});

test('a home kept before comes over: what one changed on it as it was, what it only came with as it comes now', () => {
  const now = (look: object) => parseHome(JSON.stringify({ things: ['scene:add-captions'], look, kept: [{ id: 'a', look }] }));
  /* its picture is the one that took its place, the icons are as large as they come, and the glass is there */
  const old = now({ wall: 'road', frost: 0, icon: 72, under: false, font: 'serif', wide: 105 });
  assert.deepEqual(old.look, { ...LOOK, wall: 'cook', font: 'serif', wide: 105 });
  assert.deepEqual(old.kept, [{ id: 'a', look: old.look }], 'and so do the looks one kept');
  assert.deepEqual(old.things, ['scene:add-captions']);
  /* how large and how frosted one made them oneself stays */
  const own = now({ wall: 'sea', frost: 55, icon: 84 }).look;
  assert.deepEqual([own.wall, own.frost, own.icon], ['cape', 55, 84]);
  /* a picture that is no more is the one in its place, whenever it was kept */
  assert.deepEqual(['dawn', 'lake', 'glow', 'shore', 'wood', 'haze'].map((wall) => parseHome(JSON.stringify({ as: 2, look: { wall, frost: 0 } })).look), ['mcdonald', 'fuji', 'matterhorn', 'cape', 'yunhe', 'cook'].map((wall) => ({ ...LOOK, wall, frost: 0 })));
  /* kept as it is now, all of it is one's own */
  assert.deepEqual(parseHome(JSON.stringify({ as: 2, look: { wall: 'mcdonald', frost: 0, icon: 72, under: false } })).look, { ...LOOK, wall: 'mcdonald', frost: 0, icon: 72, under: false });
});

test('a picture is frosted until one says how much, and nothing else is', () => {
  assert.deepEqual((['mcdonald', 'own', 'season', 'none', 'mist', 'colour'] as const).map((wall) => frostOf({ wall, frost: LOOK.frost })), [FROSTED, FROSTED, 0, 0, 0, 0]);
  assert.deepEqual([frostOf({ wall: 'mcdonald', frost: 0 }), frostOf({ wall: 'mist', frost: 20 })], [0, 20]);
});

test('a whole look changes everything but what is one\'s own, and those one kept come back as they were', () => {
  const mine = { ...LOOK, words: 'Good day', photo: 'p1', daily: true };
  for (const { id, look } of STYLES) {
    const on = styled(look, mine);
    assert.deepEqual([on.words, on.photo, on.daily], ['Good day', 'p1', true], id);
    assert.deepEqual(parseHome(JSON.stringify({ as: 2, look: on })).look, on, `${id} is kept as it is`);
    /* no two of them are one, whoever's words are in them */
    assert.deepEqual(STYLES.filter((other) => sameLook(styled(other.look, LOOK), on)).map((other) => other.id), [id]);
  }
  assert.ok(sameLook(mine, LOOK) && !sameLook(mine, LOOK, true));
  const kept = [{ id: 'a', look: mine }, { id: '', look: LOOK }, { id: 'b' }, null, { id: 'c', look: { wall: 'cape' } }];
  assert.deepEqual(parseHome(JSON.stringify({ as: 2, kept })).kept, [{ id: 'a', look: mine }, { id: 'c', look: { ...LOOK, wall: 'cape' } }]);
});

test('of what is not known everywhere enough is kept to draw it and to use it', () => {
  const ref = { id: 'library:music/sunny', owner: 'library', kind: 'music', label: 'Sunny', facts: 'music "Sunny"' };
  const read = parseHome(JSON.stringify({
    things: ['asset:music/sunny.m4a', 'folder:/Users/me/Trip to the sea', 'words:1', 'moon:1'],
    keeps: { 'asset:music/sunny.m4a': { name: 'Sunny', sort: 'music', ref }, 'folder:/Users/me/Trip to the sea': { name: 'Trip', to: '/Users/me/Trip to the sea', ref: { id: 4 } }, 'words:1': { name: ' ' }, 'moon:1': { name: 'Moon' } },
  }));
  assert.deepEqual(read.things, ['asset:music/sunny.m4a', 'folder:/Users/me/Trip to the sea', 'words:1']);
  assert.deepEqual(read.keeps, { 'asset:music/sunny.m4a': { name: 'Sunny', sort: 'music', ref }, 'folder:/Users/me/Trip to the sea': { name: 'Trip', to: '/Users/me/Trip to the sea' } });
});

test('an address is opened as it was meant', () => {
  assert.equal(addressOf('douyin.com'), 'https://douyin.com/');
  assert.equal(addressOf(' https://www.youtube.com/watch?v=1 '), 'https://www.youtube.com/watch?v=1');
  assert.equal(addressOf('localhost:3000/a'), 'https://localhost:3000/a');
  for (const none of ['', 'hello', 'two words.com', 'javascript:alert(1)', 'file:///etc/hosts']) assert.equal(addressOf(none), '', none);
});

test('its words are in weights that look as they are named in Chinese too', () => {
  /* a Mac draws Chinese at any weight between 500 and 600 heavier than at 600: small words would stand over their heading */
  for (const name of ['Home', 'ChatHome', 'Dialog', 'Tray', 'ToolsPanel', 'Looks']) {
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
  assert.equal(groundOf({ wall: 'mcdonald', colour: '#000000' }, false)?.ink, 'light');
  assert.ok(shade(0.1) < shade(0.5) && shade(0.5) < shade(0.7));
  /* one that is all but white is written on in black instead */
  assert.deepEqual(groundOf({ wall: 'own', colour: '#000000' }, false, 0.9), { ink: 'dark', paper: true, veil: 'transparent' });
  assert.ok(lightness('#ffffff') > 0.99 && lightness('#000000') === 0);
  /* soft light is pale by day and deep by night; the place to write is white paper on a picture, and by night on a pale colour */
  assert.deepEqual([groundOf({ wall: 'mist', colour: '#000000' }, false), groundOf({ wall: 'mist', colour: '#000000' }, true)].map((ground) => [ground?.ink, ground?.paper]), [['dark', undefined], ['light', undefined]]);
  assert.equal(groundOf({ wall: 'mcdonald', colour: '#000000' }, true)?.paper, true);
  assert.deepEqual([['#e9e7e2', true], ['#e9e7e2', false], ['#1d2f45', true]].map(([colour, dark]) => groundOf({ wall: 'colour', colour: colour as string }, dark as boolean)?.paper), [true, undefined, undefined]);
});

test('frosted, lighter or darker, what is written on it is still read', () => {
  const on = (look: object, dark = false) => groundOf({ ...LOOK, ...look }, dark);
  /* a picture keeps its colours under the glass and is written on in white, however frosted it is; made light enough it is
     written on in black */
  for (const dark of [false, true]) assert.deepEqual([0, 40, 100].map((frost) => on({ wall: 'fuji', frost }, dark)?.ink), ['light', 'light', 'light']);
  assert.doesNotMatch(on({ wall: 'fuji', frost: 100 })!.veil, /255 255 255/, 'no white film over it');
  assert.equal(on({ wall: 'fuji', light: 50 })?.ink, 'dark');
  assert.equal(on({ wall: 'mist', light: -50 })?.ink, 'light');
  assert.equal(on({ wall: 'fuji', light: 50, ink: 'light' })?.ink, 'light', 'as one said it should be');
  /* two colours are as light as both are */
  assert.deepEqual([['#16202e', '#3a3357'], ['#e9e7e2', '#f3d9c9']].map(([colour, second]) => on({ wall: 'mix', colour, second })?.ink), ['light', 'dark']);
  /* paper stays white on a picture; glass goes with the night, and what is clear with what is written beside it */
  const surface = (look: object, dark: boolean) => surfaceOf({ ...LOOK, ...look }, on(look, dark), dark);
  assert.equal(surface({ wall: 'none' }, false), undefined);
  assert.deepEqual([surface({ wall: 'mcdonald' }, false), surface({ wall: 'mcdonald' }, true), surface({ wall: 'mcdonald', glass: 'solid' }, true), surface({ wall: 'mcdonald', glass: 'clear' }, false)], ['light', undefined, 'light', 'dark']);
});
