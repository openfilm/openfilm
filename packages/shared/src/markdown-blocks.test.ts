import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseInlineMarkdown, rescanMarkdown, safeMarkdownHref, scanMarkdownBlocks } from './markdown-blocks';

test('chat file names with spaces and parentheses stay together in links', () => {
  const href = '/Volumes/My Drive/剪辑/对白 (1).wav';
  assert.deepEqual(parseInlineMarkdown(`[listen](${href})`), [{ kind: 'link', text: 'listen', href }]);
});

test('a link written with backslashes does not leave the site', () => {
  const base = 'https://openfilm.dev/chat/turn';
  for (const href of ['\\\\evil.com', '/\\\\evil.com', '\\\\/evil.com', '\\\\\\\\evil.com']) {
    assert.equal(new URL(href, base).origin, 'https://evil.com', `${href} is read as an outside host by a browser`);
    assert.equal(safeMarkdownHref(href), null, href);
  }
  /* a reply's link whose target is not allowed stays plain text */
  for (const piece of parseInlineMarkdown('[a clip](\\\\evil.com)')) {
    assert.notEqual(piece.kind, 'link');
  }
});

test('ordinary links are unchanged, and other schemes are still not allowed', () => {
  assert.equal(safeMarkdownHref('https://example.com/clip'), 'https://example.com/clip');
  assert.equal(safeMarkdownHref('/clips/take.wav'), '/clips/take.wav');
  assert.equal(safeMarkdownHref('clips/take.wav'), 'clips/take.wav');
  assert.equal(safeMarkdownHref('javascript:alert(1)'), null);
  assert.equal(safeMarkdownHref('data:text/html,hi'), null);
});

test('code and links inside bold or italic text are still code and links', () => {
  assert.deepEqual(parseInlineMarkdown('**`film.html`**: exported to **[final.mp4](exports/final.mp4)**, see *step `2`*.'), [
    { kind: 'strong', inline: [{ kind: 'code', text: 'film.html' }] },
    { kind: 'text', text: ': exported to ' },
    { kind: 'strong', inline: [{ kind: 'link', text: 'final.mp4', href: 'exports/final.mp4' }] },
    { kind: 'text', text: ', see ' },
    { kind: 'em', inline: [{ kind: 'text', text: 'step ' }, { kind: 'code', text: '2' }] },
    { kind: 'text', text: '.' },
  ]);
  /* a link that is not allowed and half-written syntax stay text there too */
  assert.deepEqual(parseInlineMarkdown('**[a clip](data:text/html,hi) and `half**'), [
    { kind: 'strong', inline: [{ kind: 'text', text: '[a clip](data:text/html,hi) and `half' }] },
  ]);
});

test('a link is named by its words, without the marks around them', () => {
  assert.deepEqual(parseInlineMarkdown('[`film.html`](film.html#t=12) or [the **whole** film](film.html)'), [
    { kind: 'link', text: 'film.html', href: 'film.html#t=12' },
    { kind: 'text', text: ' or ' },
    { kind: 'link', text: 'the whole film', href: 'film.html' },
  ]);
});

test('a code fence of four backticks keeps the ``` lines inside it', () => {
  const reply = [
    '````markdown',
    '# Setup',
    '',
    '```sh',
    'pnpm install',
    '```',
    '',
    'Then open Studio.',
    '````',
    'Save it as README.md.',
  ].join('\n');
  const expected = [
    { kind: 'code', language: 'markdown', text: '# Setup\n\n```sh\npnpm install\n```\n\nThen open Studio.' },
    { kind: 'paragraph', text: 'Save it as README.md.' },
  ];
  assert.deepEqual(scanMarkdownBlocks(reply.split('\n')).map((b) => b.block), expected);

  let stream = rescanMarkdown(null, '');
  for (let i = 1; i <= reply.length; i += 1) stream = rescanMarkdown(stream, reply.slice(0, i));
  assert.deepEqual(stream.blocks.map((b) => b.block), expected);
});

test('a closing fence can be longer but cannot have other text after the backticks', () => {
  const lines = ['````md', '````js', 'inside', '````` more', '```', '  `````  \t', 'outside'];
  const blocks = [
    { kind: 'code', language: 'md', text: lines.slice(1, 5).join('\n') },
    { kind: 'paragraph', text: 'outside' },
  ];
  assert.deepEqual(scanMarkdownBlocks(lines).map(b => b.block), blocks);
  let stream = rescanMarkdown(null, '');
  for (const char of lines.join('\n')) stream = rescanMarkdown(stream, stream.text + char);
  assert.deepEqual(stream.blocks.map(b => b.block), blocks);
});

test('tables keep empty top-left headers and rows starting with empty, dash, or colon cells', () => {
  const matrix = [
    '|   | 1080p | 4K |',
    '| --- | :---: | ---: |',
    '| Bitrate | 8 Mbps | 35 Mbps |',
    '| - | 2s | Silence |',
    '|   | 3s | Continuation |',
    '| -- | 1s | Gap |',
    '| : | 0.5s | Note |',
    '| - | - | - |',
  ].join('\n');

  const expectedRows = [
    ['', '1080p', '4K'],
    ['Bitrate', '8 Mbps', '35 Mbps'],
    ['-', '2s', 'Silence'],
    ['', '3s', 'Continuation'],
    ['--', '1s', 'Gap'],
    [':', '0.5s', 'Note'],
    ['-', '-', '-'],
  ];

  const scanned = scanMarkdownBlocks(matrix.split('\n'));
  assert.equal(scanned.length, 1);
  assert.deepEqual(scanned[0]?.block, { kind: 'table', rows: expectedRows });

  let stream = rescanMarkdown(null, '');
  for (let i = 1; i <= matrix.length; i += 1) {
    stream = rescanMarkdown(stream, matrix.slice(0, i));
  }
  assert.equal(stream.blocks.length, 1);
  assert.deepEqual(stream.blocks[0]?.block, { kind: 'table', rows: expectedRows });
});

test('an escaped pipe stays inside its table cell', () => {
  const table = ['| Flag | Values |', '| --- | --- |', '| `--fit` | `cover \\| contain` |', '| a \\| b | c |'];
  assert.deepEqual(scanMarkdownBlocks(table).map(({ block }) => block), [
    { kind: 'table', rows: [['Flag', 'Values'], ['`--fit`', '`cover | contain`'], ['a | b', 'c']] },
  ]);
});

test('only an odd run of backslashes escapes a table pipe, including at the end of a streamed row', () => {
  const pair = '\\\\';
  const table = [
    '| Left \\| label | Right |',
    '| --- | --- |',
    '| a\\\\| b |',
    '| a\\\\\\| b | c |',
    '| a\\\\\\\\| b |',
    '| d | e\\\\|',
    '| f | g\\|',
  ];
  const expected = { kind: 'table', rows: [
    ['Left | label', 'Right'],
    ['a' + pair, 'b'],
    ['a' + pair + '| b', 'c'],
    ['a' + pair + pair, 'b'],
    ['d', 'e' + pair],
    ['f', 'g|'],
  ] };
  assert.deepEqual(scanMarkdownBlocks(table)[0]?.block, expected);
  let stream = rescanMarkdown(null, '');
  for (const char of table.join('\n')) stream = rescanMarkdown(stream, stream.text + char);
  assert.deepEqual(stream.blocks[0]?.block, expected);
});

test('pipe lines without a full separator row are not parsed as tables', () => {
  const notTable = ['| Key | Value |', '| - | Something |'].join('\n');
  const blocks = scanMarkdownBlocks(notTable.split('\n'));
  assert.equal(blocks.some((b) => b.block.kind === 'table'), false);
  assert.equal(
    blocks.map((b) => (b.block.kind === 'paragraph' ? b.block.text : '')).join('\n'),
    notTable,
  );

  const unclosed = ['| A | B |', '| - | not a separator'].join('\n');
  const unclosedBlocks = scanMarkdownBlocks(unclosed.split('\n'));
  assert.equal(unclosedBlocks.some((b) => b.block.kind === 'table'), false);
});
