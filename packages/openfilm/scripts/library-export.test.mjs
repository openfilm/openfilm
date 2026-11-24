import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { STAYS, builtIn, communityId, packsPlanned, plan, thingOf, thingsOf } from './library-export.mjs';

const ROOT = new URL('../library', import.meta.url).pathname;
const moved = () => JSON.parse(readFileSync(new URL('../library/moved.json', import.meta.url), 'utf8'));

test('the library\'s things named for the Community: by moved.json once named, each in one of library/packs.json\'s packs, the editor\'s own too', () => {
  const { items } = builtIn();
  const planned = packsPlanned();
  const named = moved().items;
  /* what library/packs.json names that is not of this library comes from --with (none now: OpenFilm's own only) */
  const ours = new Set(Object.values(named));
  const theirs = new Set(planned.flatMap(thingsOf).filter((id) => !ours.has(id)));
  const { ids, from } = plan(items, new Set(), planned, named, theirs);
  /* nothing built in but the line of words and an animation's "none" */
  for (const id of ['text/text', 'text/motions/in-none', 'text/motions/loop-none']) assert.equal(ids.has(id), false, id);
  assert.equal(ids.get('transitions/dissolve'), 'transition/dissolve');
  assert.equal(ids.get('text/motions/in-rise'), 'text/in-rise');
  assert.equal(ids.get('motions/in-fade'), 'animation/in-fade');
  assert.equal(ids.get('layers/star'), 'sticker/shape-star');
  assert.equal(ids.get('covers/bold-left'), 'cover/bold-left');
  assert.equal(ids.get('effects/confetti'), 'effect/confetti-2', 'a name taken in the Community before stays as it was given');
  assert.equal(ids.get('audio/music/office-room-tone-4f7896.mp3'), 'sound/office-room-tone-4f7896', 'a room tone is a sound');
  assert.equal(new Set(ids.values()).size, ids.size, 'every name once');
  assert.equal(from.get('cover/bold-left')?.kind, 'cover');
  assert.equal(communityId(/** @type {any} */ ({ id: 'stickers/emoji/alien', cat: 'sticker', kind: 'page' })), 'sticker/emoji-alien');
  assert.equal(communityId(/** @type {any} */ ({ id: 'text/looks/title', cat: 'text', kind: 'textstyle' })), 'text/style-title');
  assert.equal(communityId(/** @type {any} */ ({ id: 'motions/move-push-left', cat: 'transition', kind: 'motion', place: 'cut' })), 'transition/move-push-left');
  assert.equal(STAYS(/** @type {any} */ ({ id: 'motions/in-fade', kind: 'motion' })), false);
  /* a thing new to the library gets a name of its own, apart from the Community's */
  const more = [...items, /** @type {any} */ ({ id: 'effects/new-glow', cat: 'effect', group: 'light', kind: 'page' })];
  assert.throws(() => plan(more, new Set(), planned, named, theirs), /effect\/new-glow \(effects\/new-glow\) is in no pack/);
  const placed = planned.map((p) => (p.slug === 'effects-mood' && p.sections ? { ...p, sections: [...p.sections, { id: 'new', name: p.name, items: ['effect/new-glow-2'] }] } : p));
  assert.equal(plan(more, new Set(['effect/new-glow']), placed, named, theirs).ids.get('effects/new-glow'), 'effect/new-glow-2');
  /* the packs: every thing once; the emoji MIT; parts where a pack is large */
  assert.throws(() => plan(items, new Set(), [...planned, { slug: 'x', name: {}, about: '', items: ['transition/dissolve'] }], named, theirs), /in two packs/);
  const elsewhere = [...planned, { slug: 'x', name: {}, about: '', items: ['effect/nowhere'] }];
  assert.throws(() => plan(items, new Set(), elsewhere, named, theirs), /names effect\/nowhere, which neither the library nor --with has/);
  assert.equal(plan(items, new Set(), elsewhere, named, new Set([...theirs, 'effect/nowhere'])).from.has('effect/nowhere'), false, 'one of --with\'s');
  assert.equal(planned.find((p) => p.slug === 'emoji')?.license, 'MIT');
  assert.deepEqual(planned.find((p) => p.slug === 'text-motions')?.sections?.map((sec) => sec.id), ['in', 'loop', 'out']);
  assert.equal(planned.find((p) => p.slug === 'covers')?.sections, undefined);
  for (const pack of planned) {
    for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) assert.ok(pack.name[lang] && pack.name[lang].length <= 60, `${pack.slug} ${lang}`);
    for (const sec of pack.sections ?? []) for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) assert.ok(sec.name[lang] && sec.name[lang].length <= 60, `${pack.slug}/${sec.id} ${lang}`);
    assert.ok(!pack.sections || pack.sections.length >= 2, pack.slug);
  }
});

test('library/moved.json names every thing the export moves, and each group of before the packs its things went into', () => {
  const { items } = builtIn();
  const content = items.filter((it) => !STAYS(it));
  const m = moved();
  assert.equal(Object.keys(m.items).length, content.length);
  for (const it of content) assert.ok(m.items[it.id], it.id);
  assert.equal(m.items['text/text'], undefined);
  assert.deepEqual(m.packs['openfilm/transition/camera'], ['openfilm/transitions-basic']);
  assert.deepEqual(m.packs['openfilm/sticker/faces'], ['openfilm/emoji']);
  assert.deepEqual(m.packs['openfilm/text/in'], ['openfilm/text-motions']);
  assert.deepEqual(m.packs['openfilm/effect/clip-in'], ['openfilm/clip-motions']);
  /* a group of before whose things are in more than one pack now: each of them */
  assert.ok(Object.values(m.packs).some((to) => /** @type {string[]} */ (to).length > 1));
  for (const to of Object.values(m.packs)) for (const id of /** @type {string[]} */ (to)) assert.ok(packsPlanned().some((p) => `openfilm/${p.slug}` === id), id);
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

test('the editor\'s own as the Community has them: a fade, a text and a clip animation, a shape, a cover\'s look; a room tone a sound', () => {
  const { items } = builtIn();
  const it = (/** @type {string} */ id) => /** @type {any} */ (items.find((x) => x.id === id));
  const where = { root: ROOT, cache: '/nowhere' };
  const dissolve = thingOf(it('transitions/dissolve'), 'transition/dissolve', where);
  assert.equal(dissolve.item.fade, 'dissolve');
  assert.equal(dissolve.item.place, 'cut');
  assert.deepEqual(dissolve.files.map((f) => f.path), ['poster.jpg', 'preview.mp4']);
  const rise = thingOf(it('text/motions/in-rise'), 'text/in-rise', where);
  assert.equal(rise.item.slot, 'in');
  assert.deepEqual(rise.item.vars, { '--in': 'rise', '--in-time': '0.6s' });
  assert.deepEqual(rise.files.map((f) => f.path), ['poster.jpg', 'preview.mp4']);
  const pulse = thingOf(it('motions/loop-pulse'), 'animation/loop-pulse', where);
  assert.deepEqual(Object.keys(/** @type {object} */ (pulse.item.motion)), ['loop']);
  assert.equal(pulse.item.place, undefined);
  const star = thingOf(it('layers/star'), 'sticker/shape-star', where);
  assert.equal(star.item.src, 'star.html');
  assert.ok(star.files.some((f) => f.path === 'saved.json') && star.files.some((f) => f.path === 'files/star.html'));
  const cover = thingOf(it('covers/bold-left'), 'cover/bold-left', where);
  assert.deepEqual([cover.item.src, cover.item.layout, cover.item.suits], ['look.html', 'frame', ['knowledge', 'review', 'game']]);
  assert.ok(Array.isArray(cover.item.props) && cover.item.props.length > 3);
  assert.deepEqual(cover.files.map((f) => f.path), ['files/look.html', 'poster.jpg']);
  assert.equal(cover.item.group, undefined);
  for (const k of ['poster', 'categories']) assert.equal(cover.item[k], undefined, k);
});
