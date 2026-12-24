import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cueNodes, cuePlain, readVtt, voiceTranscriptText, vttSeconds, vttTime, writeVtt } from './webvtt.mjs';

test('decimal cue boundaries align with the frame at that time', () => {
  const { cues } = readVtt('WEBVTT\n\n00:00:03.280 --> 00:00:04.560\nOne cue.\n');
  const active = frame => cues.filter(cue => cue.start <= frame / 25 && frame / 25 < cue.end);
  assert.deepEqual([cues[0].start, cues[0].end], [82 / 25, 114 / 25]);
  assert.deepEqual([81, 82, 113, 114].map(frame => active(frame).length), [0, 1, 1, 0]);
});

test('a WebVTT file read and written again is the same file, laid out one way', () => {
  const text = 'WEBVTT\n\nNOTE a note\n\nREGION\nid:low\n\nSTYLE\n::cue { color: red }\n\nc1\n00:01.000 --> 00:02.500 line:80%\nHello <b>there</b>\n';
  const vtt = readVtt(text);
  assert.deepEqual(vtt.cues.map((c) => [c.id, c.start, c.end, c.settings, c.text]), [['c1', 1, 2.5, 'line:80%', 'Hello <b>there</b>']]);
  assert.deepEqual([vtt.notes, vtt.regions, vtt.styles], [['NOTE a note'], ['id:low'], ['::cue { color: red }']]);
  assert.deepEqual(readVtt(writeVtt(vtt)), vtt);
  assert.equal(cuePlain('Hello <b>there</b> &amp; <00:01.500>you'), 'Hello there & you');
  assert.deepEqual(cueNodes('a<00:01.500>b').filter((n) => n.type === 'text').map((n) => n.t ?? null), [null, 1.5]);
  assert.deepEqual([vttSeconds('1:01:02.500'), vttTime(62.5)], [3662.5, '00:01:02.500']);
});

test('editing a cue keeps the WebVTT header and its timestamp map', () => {
  const header = 'WEBVTT - Captions\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000\nLanguage: en';
  const file = header + '\n\n00:00:01.000 --> 00:00:02.000\nHello\n';
  const vtt = readVtt(file.replaceAll('\n', '\r\n'));
  vtt.cues[0].text = 'Hi';
  assert.equal(writeVtt(vtt), file.replace('Hello', 'Hi'));
});

test('a cue written straight after the header, or in a file without one, is read', () => {
  const cues = '00:01.000 --> 00:02.000\nFirst\n\n00:03.000 --> 00:04.000\nSecond\n';
  for (const [file, header] of [[`WEBVTT\n${cues}`, 'WEBVTT'], [`WEBVTT\nLanguage: en\n${cues}`, 'WEBVTT\nLanguage: en'], [cues, 'WEBVTT']]) {
    const vtt = readVtt(file);
    assert.deepEqual([vtt.header, vtt.cues.map((c) => c.text)], [header, ['First', 'Second']], file);
    assert.deepEqual(readVtt(writeVtt(vtt)), vtt);
  }
});

test('a voice-over\'s transcript is said without the voice generator\'s controls', () => {
  const body = 'WEBVTT\n\n00:00.000 --> 00:01.000\nHi &lt;break time="0.5s" /&gt; there\n';
  assert.equal(cuePlain(readVtt(voiceTranscriptText('assets/audio/vo/a.wav.vtt', body)).cues[0].text).replace(/\s+/g, ' '), 'Hi there');
  assert.equal(voiceTranscriptText('assets/other.vtt', body), body, 'another file\'s is left as it is');
});

test('cue text leaves out-of-range numeric entities and Object.prototype names literal', () => {
  assert.equal(
    cuePlain('&#x110000; &#99999999; &constructor; &#x41; &#128512;'),
    '&#x110000; &#99999999; &constructor; A \u{1f600}',
  );
  const nodes = cueNodes('<v &constructor;>&#x110000;</v>');
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].type, 'tag');
  assert.equal(nodes[0].annotation, '&constructor;');
  assert.deepEqual(nodes[0].children, [{ type: 'text', text: '&#x110000;', t: null }]);
});
