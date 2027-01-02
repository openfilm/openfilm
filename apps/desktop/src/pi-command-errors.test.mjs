import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizeCommandErrors } from './pi-command-errors.mjs';

const text = (value) => ({ type: 'text', text: value });
const record = (line) => [
  'Cannot index into a null array.',
  `At line:${line} char:20`,
  '+ $samples[$index]',
  '+ ~~~~~~~~~~~~~~~~',
  '    + CategoryInfo          : InvalidOperation: (:) [], RuntimeException',
  '    + FullyQualifiedErrorId : NullArray',
  ' ',
  '',
].join('\r\n');

test('a PowerShell loop keeps both ends of the visible errors and the full output link', () => {
  const first = record(2);
  const last = first.replace('\r\n', '\r\n\r\n');
  const before = 'partial earlier output\r\n \r\n';
  const footer = '\n[Showing the last 50 KB. Full output: output.log]';
  const raw = before + first.repeat(150) + last + footer;
  const image = { type: 'image', data: 'unchanged' };
  const blocks = [image, { ...text(raw), id: 'stderr' }, text('done')];
  const { content } = summarizeCommandErrors(blocks);
  assert.equal(content[0], image);
  assert.equal(content[1].id, 'stderr');
  assert.equal(content[1].text, before + first + '[OpenFilm omitted 149 of 151 identical errors in this output.]\r\n' + last + footer);
  assert.equal(content[2], blocks[2]);
  assert.equal(blocks[1].text, raw);
  assert.equal(summarizeCommandErrors(content), undefined);
});

test('different source lines, intervening output and incomplete records stay separate', () => {
  const a = record(2), b = record(3);
  const tail = a.slice(0, 90);
  const raw = a.repeat(4) + b + 'retained\n' + a.repeat(6) + tail;
  const out = summarizeCommandErrors([text(raw)]).content[0].text;
  assert.match(out, /2 of 4 identical errors/);
  assert.match(out, /4 of 6 identical errors/);
  assert.ok(out.includes(a + b + 'retained\n' + a));
  assert.ok(out.endsWith(a + tail));
});

test('preserve repeated data, short repetitions and similar errors with different details', () => {
  const different = Array.from({ length: 25 }, (_, i) => record(i)).join('');
  assert.equal(summarizeCommandErrors([text('0 0 0 1\n'.repeat(800)), text('output.png\n'.repeat(150)),
    text(record(2).repeat(2)), text(different), text((record(2) + record(3)).repeat(10)), text('Error: x\n'.repeat(3)),
    text('frame 1\nError: invalid sample\n'.repeat(40)), text('Error: one\nError: two\n'.repeat(40))]), undefined);
});

test('a repeated traceback keeps the exception, exit status and other diagnostics', () => {
  const trace = 'Traceback (most recent call last):\n  File "main.py", line 32\nValueError: invalid sample\n';
  const tail = 'Error: another failure\nCommand exited with code 1';
  const out = summarizeCommandErrors([text(trace.repeat(40) + tail)]).content[0].text;
  assert.equal(out, trace + '[OpenFilm omitted 38 of 40 identical errors in this output.]\n' + trace + tail);
});
