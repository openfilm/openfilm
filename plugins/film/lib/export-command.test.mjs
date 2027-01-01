import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionHelp, inputFromWords, inputProblems } from 'openfilm/testing/actions';
import manifest from '../plugin.json' with { type: 'json' };
import { exportFilm, finished } from './export-command.mjs';

const draft = (/** @type {string} */ format, more = {}) => finished({ kind: 'nle', ask: { format }, outputs: ['/drafts/Cut/draft_info.json', '/drafts/Cut/media/a.mp4'], ...more }).lines.slice(2).join('\n');

test('a draft says whether its app shows it already, or what is left to do', () => {
  assert.match(draft('jianying', { inDrafts: true }), /^ {2}among Jianying's own drafts/);
  assert.match(draft('capcut', { inDrafts: false }), /^! CapCut was not found on this computer/);
  assert.match(draft('jianying', { draftsRefused: '/drafts' }), /^! Jianying's own drafts folder could not be written \(\/drafts\)/);
  assert.equal(draft('xmeml'), '', 'another editor opens it from anywhere');
});

const action = { ...manifest.extensions['dev.openfilm'].actions.export, plugin: 'film', name: 'export' };

test('film export accepts the dashed mode flag and explains strict delivery', () => {
  assert.match(actionHelp(action), /--encoder-mode auto/);
  for (const mode of ['auto', 'software', 'apple-only']) {
    const input = inputFromWords(action, ['video', '--encoder-mode', mode, '--bitrate', '8000000']);
    assert.deepEqual(input, { kind: 'video', encoderMode: mode, bitrate: 8000000 });
    assert.deepEqual(inputProblems(action, input), []);
  }
  assert.ok(inputProblems(action, { kind: 'video', encoderMode: 'other' }).length);
});

test('incompatible modes are rejected before starting Studio', async () => {
  for (const extra of [{ codec: 'vp9' }, { maxrate: 9000000 }, { hdr: 'hlg' }, { kind: 'gif' }]) {
    const result = await exportFilm({ kind: 'video', encoderMode: 'apple-only', ...extra }, { project: '.', say() {} });
    assert.equal(result.usage, true);
    assert.match(result.lines[0], /apple-only|encoder-mode/);
  }
});

test('export receipts distinguish actual encoding and composition, with legacy jobs intact', () => {
  const files = ['video.mp4'];
  const report = { encoder: 'libx264', composition: 'Metal', encoderReason: 'Software encoding requested.' };
  const result = finished({ kind: 'video', outputs: files, ...report });
  assert.deepEqual(result.data, { files, ...report });
  assert.deepEqual(result.lines.slice(1), ['  Encoder: libx264', '  Composition: Metal', '  Encoder reason: Software encoding requested.']);
  assert.deepEqual(finished({ kind: 'video', outputs: files }).data, { files });
});
