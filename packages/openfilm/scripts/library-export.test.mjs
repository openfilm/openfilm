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
  /* a pack a group; sounds, music and templates wait */
  assert.ok(packs.some((p) => p.slug === 'transition-camera' && p.items.every((it) => it.group === 'camera')));
  assert.equal(HELD(/** @type {any} */ ({ cat: 'music' })) !== null, true);
  assert.equal(HELD(/** @type {any} */ ({ cat: 'template' })) !== null, true);
  assert.equal(HELD(/** @type {any} */ ({ cat: 'effect' })), null);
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
