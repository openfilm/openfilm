import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CAPABILITY, HELD, PACKS, builtIn, communityId, plan, thingOf } from './library-export.mjs';

test('the library\'s things named for the Community: emoji and text styles apart, a name taken there a -2, the editor\'s own left out', () => {
  const { items, groups } = builtIn();
  const { ids, packs } = plan(items, new Set(['sticker/heart', 'effect/confetti']), [...groups.keys()]);
  /* the editor's own stay in the app */
  for (const id of ['transitions/dissolve', 'text/text', 'layers/rectangle', 'text/motions/in-none', 'motions/in-fade']) assert.equal(ids.has(id), false, id);
  assert.equal(communityId(/** @type {any} */ ({ id: 'stickers/emoji/alien', cat: 'sticker', kind: 'page' })), 'sticker/emoji-alien');
  assert.equal(communityId(/** @type {any} */ ({ id: 'text/looks/title', cat: 'text', kind: 'textstyle' })), 'text/style-title');
  assert.equal(ids.get('transitions/glitch'), 'transition/glitch');
  assert.equal(ids.get('effects/confetti'), 'effect/confetti-2');
  assert.equal(new Set(ids.values()).size, ids.size, 'every name once');
  /* a pack a kind, its groups its parts in the library's order; the emoji apart (MIT), the text's looks apart from its
     templates; nothing waits (the sounds and music are OpenFilm's own) */
  assert.deepEqual(packs.map((p) => p.slug), PACKS.map((p) => p.slug));
  const transitions = /** @type {(typeof packs)[number]} */ (packs.find((p) => p.slug === 'transitions'));
  assert.deepEqual(transitions.sections.slice(0, 2).map((sec) => sec.group), ['camera', 'slide'], 'as the library ordered its groups');
  assert.ok(transitions.items.some((it) => it.kind === 'motion') && transitions.items.some((it) => it.kind === 'page'), 'pages and keyframes alike');
  assert.deepEqual(transitions.items, transitions.sections.flatMap((sec) => sec.items), 'its things in its parts\' order');
  const emoji = /** @type {(typeof packs)[number]} */ (packs.find((p) => p.slug === 'emoji'));
  assert.equal(emoji.license, 'MIT');
  assert.ok(emoji.items.every((it) => it.id.startsWith('stickers/emoji/')));
  assert.ok(packs.find((p) => p.slug === 'stickers')?.items.every((it) => !it.id.startsWith('stickers/emoji/')));
  assert.ok(packs.find((p) => p.slug === 'word-art')?.items.every((it) => it.kind === 'textstyle'));
  assert.ok(packs.find((p) => p.slug === 'text-templates')?.items.every((it) => it.kind === 'page'));
  assert.equal(packs.reduce((n, p) => n + p.items.length, 0), ids.size, 'every thing in one pack');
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
  /* each group of the library: a part of its kind's pack */
  assert.equal(moved.packs['openfilm/transition/camera'], 'openfilm/transitions');
  assert.equal(moved.packs['openfilm/sticker/faces'], 'openfilm/emoji');
  assert.equal(moved.packs['openfilm/text/wordart'], 'openfilm/word-art');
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
