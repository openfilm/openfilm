import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { planCopies } from '../src/lib/timeline-clipboard.ts';
import { linkedIds, planDetachAudio, planRemove } from '../src/lib/timeline-edit.ts';
import { inverse } from '../src/lib/undo.ts';
import { compoundOf, dissolvedOf } from './compound.mjs';
import { applyOps } from './ops.mjs';

const clips = film => film.tracks.flatMap(t => t.clips);
const reopen = film => readFilmFile(filmHtml(film)).value;
const apply = (film, ops) => reopen(applyOps(structuredClone(film), ops));
const model = film => film.tracks.map((track, index) => ({
  index, role: track.clips[0]?.sound ? 'audio' : 'video',
  clips: track.clips.map(c => ({
    id: c.id, link: c.attrs?.['data-link'], startMs: (c.at ?? 0) * 1000, inMs: (c.time?.[0] ?? 0) * 1000,
    endMs: ((c.at ?? 0) + (c.time?.[1] ?? 4) - (c.time?.[0] ?? 0)) * 1000, speed: 1, sourceMs: 4000,
  })),
}));

function group(film, ids, folder) {
  const made = compoundOf(film, ids, Object.fromEntries(ids.map(id => [id, 4])), folder);
  return { held: apply(film, made.ops), inner: reopen(made.film), folder };
}

function pair(pictureOnly) {
  // film.mp4 and every pasted parts/.../film.html use the same clip ID stem.
  const one = reopen({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'assets/film.mp4', time: [0, 4] }] }] });
  const detached = apply(one, planDetachAudio(model(one), clips(one)));
  return group(detached, clips(detached).filter(c => !pictureOnly || !c.sound).map(c => c.id), 'parts/group');
}

const duplicate = (film, id, deltaMs) => apply(film, planCopies(model(film), { ids: [id], deltaMs }).ops);
function dissolve(film, group, at) {
  const outer = clips(film).find(c => c.src === group.folder + '/film.html' && (c.at ?? 0) === at);
  const ops = dissolvedOf(film, outer.id, group.inner, group.folder);
  const after = apply(film, ops);
  const back = apply(after, inverse(film, after, ops));
  assert.equal(filmHtml(back), filmHtml(film));
  assert.equal(filmHtml(apply(back, ops)), filmHtml(after));
  return after;
}

function removePicture(film, at) {
  const picture = clips(film).find(c => !c.sound && (c.at ?? 0) === at);
  const m = model(film);
  return apply(film, planRemove(m, linkedIds(m, [picture.id]), { ripple: false }).ops);
}
const starts = film => clips(film).map(c => c.at ?? 0).sort((a, b) => a - b);

test('pasted compounds occupying both original IDs keep separate picture and sound groups after trimming', () => {
  const part = pair(false);
  let film = duplicate(duplicate(part.held, 'group', 6000), 'group', 12000);
  clips(film)[1].time = [1, 3];
  for (const at of [0, 6, 12]) film = dissolve(reopen(film), part, at);
  assert.deepEqual(starts(removePicture(film, 0)), [6, 6, 12, 12]);
  assert.deepEqual(starts(removePicture(film, 6)), [0, 0, 12, 12]);
});

for (const order of [[0, 6], [6, 0]]) {
  test(`only the original picture rejoins its sound when breaking apart at ${order.join(' then ')}`, () => {
    const part = pair(true);
    let film = duplicate(part.held, 'group', 6000);
    clips(film)[0].id = 'renamed';
    for (const at of order) film = dissolve(reopen(film), part, at);
    assert.deepEqual(starts(removePicture(film, 6)), [0, 0]);
    assert.deepEqual(starts(removePicture(film, 0)), [6]);
  });
}

test('a nested copy rejoins only the sound inside its own parent', () => {
  const part = pair(true);
  const parent = group(part.held, clips(part.held).map(c => c.id), 'parts/parent');
  let film = duplicate(parent.held, 'parent', 6000);
  for (const at of [0, 6]) film = dissolve(film, parent, at);
  for (const at of [6, 0]) film = dissolve(film, part, at);
  assert.deepEqual(starts(removePicture(film, 6)), [0, 0]);
  assert.deepEqual(starts(removePicture(film, 0)), [6, 6]);
});

test('an older compound can rejoin its original sound even after two generations of pastes', () => {
  const part = pair(true);
  let film = duplicate(part.held, 'group', 6000);
  // Saved before compounds recorded their outside partners. The first pasted copy gets the ID "film".
  for (const c of clips(film)) if (c.src.endsWith('/film.html')) delete c.attrs;
  film = duplicate(reopen(film), 'film', 6000);
  for (const at of [12, 6, 0]) film = dissolve(film, part, at);
  assert.deepEqual(starts(removePicture(film, 12)), [0, 0, 6]);
  assert.deepEqual(starts(removePicture(film, 6)), [0, 0, 12]);
  assert.deepEqual(starts(removePicture(film, 0)), [6, 12]);
});

test('copying a nested picture leaves the original audio outside both compound films', () => {
  const part = pair(true);
  const parent = group(part.held, ['group'], 'parts/parent');
  let film = duplicate(parent.held, 'parent', 6000);
  for (const at of [6, 0]) film = dissolve(film, parent, at);
  for (const at of [6, 0]) film = dissolve(film, part, at);
  assert.deepEqual(starts(removePicture(film, 6)), [0, 0]);
  assert.deepEqual(starts(removePicture(film, 0)), [6]);
});
