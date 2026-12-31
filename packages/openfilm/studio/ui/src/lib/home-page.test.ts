import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FIRST, FROSTED, HOME, LOOK, PARTS, TITLE, addressOf, frostOf, glassOf, groundOf, lightness, parseHome, partsOf, sameLook, surfaceOf, COMMON_SCENES } from './home-page.ts';
import { turned } from './home-photo.ts';
import { SCENES } from './scene-cards.ts';

test('a home nothing is kept of is as it comes, and so is what of it cannot be read', () => {
  for (const raw of [null, '{ broken', '[]']) assert.deepEqual(parseHome(raw), HOME);
  const read = parseHome(JSON.stringify({ as: 4, things: ['scene:add-captions', 'nonsense', 4, 'scene:add-captions', 'skill:a/b'], look: { wall: 'moon', colour: 'red', tint: 'blue', frost: 900, title: 3, under: 'yes', top: 'clock', glass: 'wood', scene: 'rain', columns: 40, hides: ['ideas', 'write', 'ideas'], words: ' one   two ' } }));
  assert.deepEqual(read.things, ['scene:add-captions', 'skill:a/b']);
  assert.deepEqual(read.look, { ...LOOK, frost: 100, title: TITLE.min, top: 'clock', columns: 6, hides: ['ideas'], words: ' one two ' });
});

test('the home stays as it is for who had made the earlier one their own: only what they put away of it stays away', () => {
  const old = parseHome(JSON.stringify({ as: 3, things: ['scene:add-captions'], look: { wall: 'fuji', frost: 0, top: 'clock', wide: 130, round: 8 }, hides: ['models', 'scene'] }));
  assert.deepEqual(old.look, { ...LOOK, hides: ['models'], scene: 'none' });
  assert.deepEqual(old.things, ['scene:add-captions']);
  assert.deepEqual(parseHome(JSON.stringify({ look: { wall: 'road' } })).look, LOOK);
});

test('a picture is frosted until one says how much, and nothing else is', () => {
  assert.deepEqual((['mcdonald', 'own', 'default', 'none', 'mist', 'colour'] as const).map((wall) => frostOf({ wall, frost: LOOK.frost })), [FROSTED, FROSTED, 0, 0, 0, 0]);
  assert.deepEqual([frostOf({ wall: 'mcdonald', frost: 0 }), frostOf({ wall: 'mist', frost: 20 })], [0, 20]);
  /* and what stands on the page is paper until there is something to be seen through it */
  assert.deepEqual((['default', 'none', 'fuji', 'mix'] as const).map((wall) => glassOf({ wall, glass: LOOK.glass })), ['solid', 'solid', 'glass', 'glass']);
  assert.deepEqual([glassOf({ wall: 'default', glass: 'glass' }), glassOf({ wall: 'fuji', glass: 'solid' })], ['glass', 'solid']);
});

test('a look comes back as it was set, and is told from the one the home comes in', () => {
  const mine = { ...LOOK, wall: 'fuji' as const, words: 'Good day', photo: 'p1', turn: 'day' as const, tint: '#ff9ebb', glass: 'clear' as const, hides: ['ideas' as const] };
  assert.deepEqual(parseHome(JSON.stringify({ as: 4, look: mine })).look, mine);
  assert.ok(sameLook(mine, { ...mine }) && !sameLook(mine, LOOK) && !sameLook({ ...LOOK, words: 'Good day' }, LOOK));
  /* what is only said another way is no other look: how frosted a picture is by itself */
  assert.ok(sameLook({ ...mine, frost: LOOK.frost }, { ...mine, frost: FROSTED }));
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
  for (const name of ['Home', 'ChatHome', 'Tray', 'ToolsPanel', 'Looks', 'OpenSource']) {
    const css = readFileSync(new URL(`../components/chat-home/${name}.module.css`, import.meta.url), 'utf8'), weights = [...css.matchAll(/font-weight: (\d+)/g)].map(([, weight]) => Number(weight));
    assert.ok(weights.length > 0 && weights.every((weight) => weight % 100 === 0), `${name}: ${weights.filter((weight) => weight % 100)}`);
  }
});

test('an empty home stays empty: everything can be taken off it', () => {
  assert.deepEqual(parseHome(JSON.stringify({ things: [] })).things, []);
  const hides = (hides: unknown) => parseHome(JSON.stringify({ as: 4, look: { hides } })).look.hides;
  assert.deepEqual([parseHome(null).look.hides, hides(['models', 'write', 'models', 3, 'wishes', 'activities']), hides('all'), hides(PARTS)], [[], ['activities', 'wishes', 'models'], [], [...PARTS]]);
});

test('making one like a video is first in every language, and OpenFilm\'s own skills on it are there', () => {
  for (const language of ['zh-CN', 'en', 'ja', 'ko', 'es'] as const) {
    const things = COMMON_SCENES;
    assert.equal(things[0], FIRST);
    assert.equal(new Set(things).size, things.length);
    for (const thing of things) {
      const { kind, id } = partsOf(thing);
      if (kind === 'scene') assert.ok(SCENES.some((scene) => scene.id === id && scene.words[language]), `${id} in ${language}`);
    }
  }
});

test('one of its kind takes the place of another by itself: each day, or each time the app is opened', () => {
  const on = (turn: 'off' | 'day' | 'open', day: number, opened = 0) => turned(turn, 6, new Date(2026, 11, day, 12), opened);
  assert.deepEqual([on('off', 25), turned('day', 0, new Date())], [null, null]);
  assert.deepEqual([26, 27, 31].map((day) => (on('day', day)! - on('day', 25)! + 6) % 6), [1, 2, 0]);
  assert.equal(on('day', 25), turned('day', 6, new Date(2026, 11, 25, 0, 1)), 'the same all day');
  assert.deepEqual([on('open', 25, 8), on('open', 26, 8), on('open', 26, 9)], [2, 2, 3]);
});

test('what is written on a wall is read on it', () => {
  for (const wall of ['default', 'none'] as const) assert.equal(groundOf({ wall, colour: '#000000' }, true), null);
  assert.equal(groundOf({ wall: 'colour', colour: '#e9e7e2' }, true)?.ink, 'dark');
  assert.equal(groundOf({ wall: 'colour', colour: '#1d2f45' }, false)?.ink, 'light');
  /* a picture is written on in white, with more shade the lighter it is */
  const shade = (tone: number) => Number(/\/ ([\d.]+)\)/.exec(groundOf({ wall: 'own', colour: '#000000' }, false, tone)!.veil)![1]);
  assert.equal(groundOf({ wall: 'mcdonald', colour: '#000000' }, false)?.ink, 'light');
  assert.ok(shade(0.1) < shade(0.5) && shade(0.5) < shade(0.7));
  /* one that is all but white is written on in black instead */
  assert.deepEqual(groundOf({ wall: 'own', colour: '#000000' }, false, 0.9), { ink: 'dark', veil: 'transparent' });
  assert.ok(lightness('#ffffff') > 0.99 && lightness('#000000') === 0);
  /* soft light is pale by day and deep by night */
  assert.deepEqual([false, true].map((dark) => groundOf({ wall: 'mist', colour: '#000000' }, dark)?.ink), ['dark', 'light']);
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
  /* a surface is by day or by night as the app is; none is dark on a pale wall, and what is clear goes with what is written beside it */
  const surface = (look: object, dark: boolean) => surfaceOf({ ...LOOK, ...look }, on(look, dark), dark);
  assert.equal(surface({ wall: 'none' }, false), undefined);
  assert.deepEqual([surface({ wall: 'mcdonald' }, false), surface({ wall: 'mcdonald' }, true), surface({ wall: 'colour', colour: '#e9e7e2' }, true), surface({ wall: 'mcdonald', glass: 'clear' }, false)], [undefined, undefined, 'light', 'dark']);
});
