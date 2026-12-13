/*
 * The export center's editing-project choices as kept in this browser (`openfilm.exportCenter.v1`): what a saved
 * choice comes back as, and the label each "For" choice and its job carries.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { capCutDraftHints, DEFAULT_NLE_MEDIA, NLE_APPS, nleLabel, readSavedNle } from './nle-settings.ts';

test('a saved editing destination comes back as it was chosen, OpenTimelineIO too', () => {
  const kept = readSavedNle({ app: 'otio', media: 'link' });
  assert.deepEqual([kept.app, kept.media], ['otio', 'link']);
  for (const app of ['auto', 'draft', 'premiere', 'resolve', 'finalcut', 'otio']) assert.equal(readSavedNle({ app }).app, app);
  assert.equal(readSavedNle({ app: 'filmora' }).app, 'auto', 'a choice this version has no more falls back to the default');
  assert.equal(readSavedNle({}).app, 'auto');
  /* media is only ever link or copy: anything else is the default */
  for (const media of ['link', 'copy']) assert.equal(readSavedNle({ media }).media, media);
  assert.equal(DEFAULT_NLE_MEDIA, 'link');
  for (const media of ['source', undefined, null, 1]) assert.equal(readSavedNle({ media }).media, 'link', String(media));
});

test('the previous automatic copy choice becomes a link, explicit media choices survive future loads', () => {
  const previous = { app: 'auto', fps: 'source', audio: 'clips', media: 'copy', alphaDraft: 'auto', alphaXml: 'prores4444' };
  const migrated = readSavedNle(previous);
  assert.deepEqual(migrated, { app: 'auto', media: 'link', mediaChosen: false });
  assert.deepEqual(readSavedNle({ ...previous, ...migrated }), migrated);
  for (const choice of [{ media: 'copy' }, { ...previous, mediaChosen: true }, { ...previous, app: 'draft' },
    { ...previous, fps: 24 }, { ...previous, audio: 'stems' }, { ...previous, alphaDraft: 'png' },
    { ...previous, alphaXml: 'png' }, { ...previous, draftCaptions: 'srt' }]) {
    const kept = readSavedNle(choice);
    assert.equal(kept.media, 'copy');
    assert.equal(kept.mediaChosen, true);
    assert.equal(readSavedNle({ ...previous, ...kept }).media, 'copy');
  }
  assert.deepEqual(readSavedNle({ ...previous, media: 'link', mediaChosen: true }), { app: 'auto', media: 'link', mediaChosen: true });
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

test('CapCut draft location hints are specific to the Mac desktop request', () => {
  for (const format of [undefined, 'jianying', 'xml', 'fcpxml', 'otio']) {
    assert.equal(capCutDraftHints(format, true, 'MacIntel'), null);
  }
  for (const platform of ['', 'Win32', 'Linux x86_64']) {
    assert.equal(capCutDraftHints('capcut', true, platform), null);
  }
  assert.equal(capCutDraftHints('capcut', false, 'MacIntel'), null);
  assert.deepEqual(capCutDraftHints('capcut', true, 'MacIntel'), {
    detected: 'plugin.cut.exportCenter.nleHintCapCut',
    undetected: 'plugin.cut.exportCenter.nleHintCapCutNone',
    copy: 'plugin.cut.exportCenter.nleMediaCopyCapCutHint',
    refused: 'plugin.cut.exportTray.capCutDraftsRefused',
  });
});

test('each Mac CapCut hint supplies its app or folder name in every supported language', () => {
  const hints = capCutDraftHints('capcut', true, 'MacIntel');
  assert.ok(hints);
  for (const language of ['en', 'es', 'ja', 'ko', 'zh-CN']) {
    const words = JSON.parse(readFileSync(new URL(`../../i18n/${language}.json`, import.meta.url), 'utf8'));
    const slots = (path: string) => {
      const [, , group, key] = path.split('.');
      const text: string = words[group][key];
      assert.ok(text.trim(), `${language} ${path}`);
      return text.match(/\{\w+\}/g) ?? [];
    };
    assert.deepEqual(slots(hints.detected), ['{app}', '{app}']);
    assert.deepEqual(slots(hints.undetected), ['{app}', '{app}']);
    assert.deepEqual(slots(hints.copy), []);
    assert.deepEqual(slots(hints.refused), ['{folder}']);
  }
});
