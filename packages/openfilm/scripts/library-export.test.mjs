import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CAPABILITY, HELD, builtIn, communityId, plan, thingOf } from './library-export.mjs';

test('the library\'s things named for the Community: emoji and text styles apart, a name taken there a -2, the editor\'s own left out', () => {
  const { items } = builtIn();
  const { ids, packs } = plan(items, new Set(['sticker/heart', 'effect/confetti']));
  /* the editor's own stay in the app */
  for (const id of ['transitions/dissolve', 'text/text', 'layers/rectangle', 'text/motions/in-none', 'motions/in-fade']) assert.equal(ids.has(id), false, id);
  assert.equal(communityId(/** @type {any} */ ({ id: 'stickers/emoji/alien', cat: 'sticker', kind: 'page' })), 'sticker/emoji-alien');
  assert.equal(communityId(/** @type {any} */ ({ id: 'text/looks/title', cat: 'text', kind: 'textstyle' })), 'text/style-title');
  assert.equal(ids.get('transitions/glitch'), 'transition/glitch');
  assert.equal(ids.get('effects/confetti'), 'effect/confetti-2');
  assert.equal(new Set(ids.values()).size, ids.size, 'every name once');
  /* a pack a group; nothing waits (the sounds and music are OpenFilm's own) */
  assert.ok(packs.some((p) => p.slug === 'transition-camera' && p.items.every((it) => it.group === 'camera')));
  assert.ok(packs.some((p) => p.slug === 'music-calm') && packs.some((p) => p.slug === 'template-vlog'));
  for (const cat of ['music', 'sound', 'template', 'effect']) assert.equal(HELD(/** @type {any} */ ({ cat })), null);
  assert.equal(ids.get('audio/music/hopeful-ambient-pads-348bc0.mp3'), 'music/hopeful-ambient-pads-348bc0');
  assert.equal(CAPABILITY(/** @type {any} */ ({ id: 'motions/move-push-left', kind: 'motion', place: 'cut', cat: 'transition' })), false, 'a transition by keyframes is the Community\'s');
});

test('library/moved.json names every thing the export moves, and nothing of the editor\'s own', () => {
  const moved = JSON.parse(readFileSync(new URL('../library/moved.json', import.meta.url), 'utf8'));
  const { items } = builtIn();
  const content = items.filter((it) => !CAPABILITY(it));
  assert.equal(Object.keys(moved.items).length, content.length);
  for (const it of content) assert.ok(moved.items[it.id], it.id);
  assert.equal(moved.items['text/text'], undefined);
  assert.equal(moved.packs['openfilm/transition/camera'], 'openfilm/transition-camera');
});

test('a thing as the Community has it: its licence and source said, an emoji\'s MIT notice with it', () => {
  const glitch = /** @type {any} */ (builtIn().items.find((it) => it.id === 'transitions/glitch'));
  const { item, files } = thingOf(glitch, 'transition/glitch', { root: new URL('../library', import.meta.url).pathname, cache: '/nowhere' });
  assert.equal(item.license, 'CC0-1.0');
  assert.deepEqual(item.source, { kind: 'ai', tool: 'AI coding agent (model not recorded)' });
  assert.equal(item.src, glitch.src);
  assert.ok(files.some((f) => f.path === 'saved.json') && files.some((f) => f.path === `files/${glitch.src}`));
});

test('a sound is OpenFilm\'s own, its file and waveform named as the Community names them; a template names its music', () => {
  const { items } = builtIn();
  const whoosh = /** @type {any} */ (items.find((it) => it.id === 'sounds/whoosh.m4a'));
  const root = new URL('../library', import.meta.url).pathname;
  const sound = thingOf(whoosh, 'sound/whoosh', { root, cache: '/nowhere' });
  assert.deepEqual(sound.item.source, { kind: 'own' });
  assert.equal(sound.item.license, 'CC0-1.0');
  assert.deepEqual(sound.files.map((f) => f.path), ['community-sound-whoosh.m4a', 'waves/community-sound-whoosh.png']);
  const vlog = /** @type {any} */ (items.find((it) => it.id === 'templates/travel-vlog'));
  const template = thingOf(vlog, 'template/travel-vlog', { root, cache: '/nowhere', music: (old) => `music/${old.split('/').pop().replace(/\.mp3$/, '')}` });
  assert.deepEqual(template.item.uses, ['music/plucky-light-underscore-f5be3b']);
  assert.equal(template.item.src, undefined);
  assert.equal(template.item.slots, 4);
  assert.ok(template.files.some((f) => f.path === 'saved.json'));
});
