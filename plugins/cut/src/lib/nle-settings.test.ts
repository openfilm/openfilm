/*
 * The export center's editing-project choices as kept in this browser (`openfilm.exportCenter.v1`): what an older
 * choice becomes when a destination is renamed, and the label each "For" choice and its job carries.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NLE_APPS, nleLabel, readSavedNle } from './nle-settings.ts';

test('a saved Kdenlive choice becomes the OpenTimelineIO one: the same .otio, named for its format', () => {
  assert.equal(readSavedNle({ app: 'kdenlive' }).app, 'otio');
  /* nothing else about what was chosen is lost on the way */
  const kept = readSavedNle({ app: 'kdenlive', media: 'link' });
  assert.deepEqual([kept.app, kept.media], ['otio', 'link']);
  for (const app of ['auto', 'draft', 'premiere', 'resolve', 'finalcut', 'otio']) assert.equal(readSavedNle({ app }).app, app);
  assert.equal(readSavedNle({ app: 'filmora' }).app, 'auto', 'a choice this version has no more falls back to the default');
  assert.equal(readSavedNle({}).app, 'auto');
  /* media is only ever link or copy: anything else is the default */
  for (const media of ['link', 'copy']) assert.equal(readSavedNle({ media }).media, media);
  for (const media of ['source', undefined, 1]) assert.equal(readSavedNle({ media }).media, 'copy', String(media));
});

test('each editing destination is labelled by what opens its file: an app, or the format itself', () => {
  assert.equal(nleLabel('otio'), 'OpenTimelineIO', 'no unit after a format named by itself');
  assert.equal(nleLabel('premiere'), 'Premiere Pro XML');
  assert.equal(nleLabel('resolve'), 'DaVinci Resolve XML');
  assert.equal(nleLabel('finalcut'), 'Final Cut Pro XML');
  /* the format the server is asked for, which names its export folder */
  assert.deepEqual(Object.entries(NLE_APPS).map(([id, app]) => [id, app.format]), [
    ['premiere', 'xml'], ['resolve', 'xml'], ['finalcut', 'fcpxml'], ['otio', 'otio'],
  ]);
});
