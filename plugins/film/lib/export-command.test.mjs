import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finished } from './export-command.mjs';

const draft = (/** @type {string} */ format, more = {}) => finished({ kind: 'nle', ask: { format }, outputs: ['/drafts/Cut/draft_info.json', '/drafts/Cut/media/a.mp4'], ...more }).lines.slice(2).join('\n');

test('a draft says whether its app shows it already, or what is left to do', () => {
  assert.match(draft('jianying', { inDrafts: true }), /^ {2}among Jianying's own drafts/);
  assert.match(draft('capcut', { inDrafts: false }), /^! CapCut was not found on this computer/);
  assert.match(draft('jianying', { draftsRefused: '/drafts' }), /^! Jianying's own drafts folder could not be written \(\/drafts\)/);
  assert.equal(draft('xmeml'), '', 'another editor opens it from anywhere');
});
