import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promptReferenceToken } from '../../../packages/shared/src/prompt-reference.ts';
import { readDrafts, storeDraft } from '../chat/src/lib/composer-drafts.ts';
import { quoteDraftKey } from '../chat/src/lib/chat-quotes.ts';

const restored = data => readDrafts({ last: 'new', drafts: [{ id: 'new', data: JSON.parse(JSON.stringify(data)) }] });

test('a draft restores studio targets, skills, workspace files and attachment paths without live browser objects', () => {
  const target = { id: 'clip-1', label: 'Opening', facts: '0:00 to 0:05' };
  const references = [
    { id: 'file:script.md', kind: 'file', label: 'script.md' },
    { id: 'skill:edit', kind: 'skill', label: 'Edit' },
    { id: 'clip-1', kind: 'thing', label: target.label, target },
    { id: 'attachment:x', kind: 'file', label: 'cut.png', image: { src: 'blob:tmp' } },
  ];
  const text = '  剪辑\n' + references.map(ref => promptReferenceToken(ref.id)).join(' ') + '  ';
  const file = { id: 'attachment:x', name: 'cut.png', kind: 'image', mediaType: 'image/png', size: 5,
    path: '.openfilm/attachments/cut.png', state: 'ready', previewUrl: 'blob:tmp', file: { bytes: 'private' } };
  const data = storeDraft({ text, quotes: [], references }, [file, { ...file, id: 'attachment:removed' }]);
  assert.equal(data.attachments.length, 1);
  assert.doesNotMatch(JSON.stringify(data), /blob:|private|removed/);
  const { rows, attachments } = restored(data);
  const draft = rows.get('new');
  assert.equal(draft.text, text);
  assert.deepEqual(draft.studio.get('clip-1'), target);
  assert.deepEqual(draft.files, references.slice(0, 1));
  assert.deepEqual(draft.skills, references.slice(1, 2));
  assert.equal(attachments[0].state, 'pending', 'path must be checked before sending');
  assert.equal(attachments[0].path, file.path);
  for (const path of [undefined, '../unrelated', '/path/to/other.png']) {
    data.attachments[0].path = path;
    const invalid = restored(data);
    assert.equal(invalid.attachments[0].state, 'failed');
    assert.equal(invalid.rows.get('new').text, text);
  }
});

test('quote-only drafts retain comments and source anchors without trusting stale keys or malformed rows', () => {
  const anchors = [{ messageId: 'm', blockIndex: 0, startOffset: 2, endOffset: 6, quotedText: 'shot', turnLabel: 'Opening' }];
  const quote = { id: 'q', key: 'old key', anchors, comment: 'use this' };
  const book = restored({ text: '', quotes: [null, quote, { ...quote, anchors: [{}] }] });
  assert.deepEqual(book.rows.get('new').quotes, [{ ...quote, key: quoteDraftKey(anchors) }]);
  assert.equal(restored({ text: ' ', quotes: [null] }).last, null);
});
