import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generationDesign, generationFile, generationModel } from './asset-generation.ts';
import type { MadeWith } from './models.ts';
import type { ProvidersState } from './providers.ts';

test('a thing being made is named by its kind, where its kind of media goes', () => {
  assert.deepEqual(generationFile('image', 'job', 'Image', 4), { path: 'assets/image/job.png', kind: 'image', name: 'Image', durationMs: 4000 });
  assert.equal(generationFile('sound', 'click', 'Click', 1).path, 'assets/audio/sfx/click.wav');
});

test('generated designs use native transition settings and escape page content', () => {
  assert.deepEqual(generationDesign('transition', '{"style":"push-left","seconds":4}', 4),
    { kind: 'transition', style: 'push-left', seconds: 2 });
  const result = generationDesign('template', JSON.stringify({ title: '<img src=x onerror=alert(1)>', accent: 'red; display:none' }), 4);
  assert.equal(result.kind, 'page');
  if (result.kind !== 'page') return;
  assert.match(result.html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(result.html, /<img |display:none/);
});

test('the pane makes with the first model that can run only when none was chosen for the kind: one that cannot now is not replaced', () => {
  const state = (now: MadeWith) => ({ providers: [], defaults: { asr: now }, catalog: { asr: [{ key: 'elevenlabs/scribe_v2', name: 'Scribe v2', maker: 'elevenlabs', recommended: true, ways: [{ via: 'openfilm', model: 'elevenlabs/scribe_v2', pays: 'credits', ready: true }] }] } }) as unknown as ProvidersState;
  assert.equal(generationModel(state(null), 'captions', null)?.via, 'openfilm');
  const gone = state({ key: 'openai', via: null, model: '', chosen: true });
  assert.equal(generationModel(gone, 'captions', null), null);
  assert.equal(generationModel(gone, 'captions', { via: 'openfilm', model: 'elevenlabs/scribe_v2' })?.via, 'openfilm', 'picked in the pane');
});
