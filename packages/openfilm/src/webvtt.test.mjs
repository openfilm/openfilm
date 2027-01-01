import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cueCss, cueLayout, cueNodes, cuePlain, readVtt, voiceTranscriptText, vttSeconds, vttTime, writeVtt } from './webvtt.mjs';

test('caption diagnostics locate merged cues without changing playback or mistaking words for timings', () => {
  const text = [
    '\uFEFFWEBVTT', '', 'NOTE example --> text', '', 'REGION', 'id:main', '', 'STYLE', '::cue { color: yellow; }', '',
    'c1', '00:00.920 --> 00:02.060 region:main align:center', 'First <00:01.300>word', 'left --> right',
    'c2', '00:02.060 --> 00:05.440 region:main', 'Second', '00:05.440 --> 00:06.000', 'Third',
  ].join('\r\n');
  const issues = [];
  const read = readVtt(text, (...args) => issues.push(args));
  assert.deepEqual(read, readVtt(text));
  assert.equal(read.cues.length, 1);
  assert.deepEqual(issues, [[16, 'separator'], [18, 'separator']]);
});

test('caption diagnostics include skipped and empty time ranges with source lines', () => {
  const issues = [];
  readVtt('WEBVTT\n\nSTYLE\n::cue { color: yellow; }\n00:00.0 --> 00:01.0\nOne\n\n' +
    'id\n00:01.0 --> bad\nTwo\n\n00:04.0 --> 00:03.0\nThree', (...args) => issues.push(args));
  assert.deepEqual(issues, [[5, 'separator'], [9, 'timing'], [12, 'duration']]);
});

test('a missing blank line can hide an entire style block or a caption after a note', () => {
  const issues = [];
  const { cues } = readVtt('WEBVTT\n\nREGION\nid:main\nSTYLE\n::cue { color: yellow; }\n\n' +
    'NOTE generated\nc1\n00:00.0 --> 00:01.0\nOne\n\n00:01.0 --> 00:02.0\nTwo', (...args) => issues.push(args));
  assert.deepEqual(issues, [[5, 'metadata'], [10, 'separator']]);
  assert.deepEqual(cues.map(c => c.text), ['Two']);
});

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

test('a cue style matches the whole id, including non-ASCII characters', () => {
  for (const id of ['c1', '开场', 'title-第2段', 'café']) {
    const css = cueCss(`::cue(#${id}) { color: gold; }`, '#track');
    assert.ok(css.includes(`.cue-text:is([data-cue-id="${id}"])`), css);
  }
});

test('a hash in a voice name or escaped in a class is not a cue id', () => {
  for (const selector of ['v[voice="#中文"]', "v[voice='#中文']", '.\\#中文']) {
    assert.ok(cueCss(`::cue(${selector}) { color: gold; }`, '#track').includes(selector));
  }
});

test('a CSS escape belongs to the whole cue ID, even when it spells a time pseudo-class', () => {
  for (const id of ['\\31 章', '\\000031章', '\\82b1', '片\\:past', '分\\)\\,段', '边\\{界', 'a\\\\b', 'a\\"b']) {
    const css = cueCss('::cue(#' + id + '), ::cue(#next) { color: gold; }', '#track');
    assert.ok(css.includes('[data-cue-id="' + id + '"]'), css);
    assert.ok(css.includes('[data-cue-id="next"]'), css);
  }
});

test('only real time pseudo-classes change in a selector list', () => {
  const voice = 'v[voice="#旁白:past),{/*name*/"]';
  const css = cueCss('::cue(' + voice + ':future), ::cue(#片\\:past:past), ::cue(.\\#x\\:future) { opacity: .5; }', '#track');
  assert.ok(css.includes(voice + '.future'), css);
  assert.ok(css.includes('[data-cue-id="片\\:past"].past'), css);
  assert.ok(css.includes('.\\#x\\:future'), css);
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

test('a cue sits at its position, no wider than fits about it, as WebVTT lays it out', () => {
  const box = (settings) => { const { left, width } = cueLayout(settings); return [left, width]; };
  assert.deepEqual(box(''), [0, 100]);
  assert.deepEqual(box('position:20%'), [0, 40]);
  assert.deepEqual(box('line:10% position:80%'), [60, 40]);
  assert.deepEqual(box('position:80% size:70%'), [60, 40], 'a size too wide for its position');
  assert.deepEqual(box('position:20% size:30%'), [5, 30], 'a size that fits');
  assert.deepEqual(box('position:25% align:start'), [25, 75]);
  assert.deepEqual(box('position:75% align:end'), [0, 75]);
  assert.deepEqual(box('position:20%,line-left'), [20, 80]);
  assert.deepEqual(box('position:70%,line-right size:50%'), [20, 50]);
  /* no position of WebVTT's: as without one */
  for (const position of ['120%', '-5%', '20', '10%,start']) assert.deepEqual(box(`position:${position} size:80% align:start`), [0, 80], position);
});

test('a cue leaves its region for a line, a size or a direction of its own, not for the default ones', () => {
  const mode = (settings) => cueLayout(settings, new Set(['low'])).mode;
  for (const settings of ['', 'size:100%', 'line:auto', 'line:auto size:100% position:30% align:start']) {
    assert.equal(mode(`region:low ${settings}`), 'region', settings);
  }
  assert.equal(mode('region:low size:80%'), 'auto');
  assert.equal(mode('region:low line:10%'), 'placed');
  assert.notEqual(mode('region:low vertical:rl'), 'region');
  assert.equal(mode('region:other size:100%'), 'auto', 'a region the file does not have');
});

test('ignore an invalid position as a whole without collapsing the cue or erasing a valid position', () => {
  const layout = (settings) => cueLayout(readVtt(`WEBVTT\n\n00:00.000 --> 00:01.000 ${settings}\nHello\n`).cues[0].settings);
  for (const bad of ['%', '1e1%', '0x10%', '+5%', '.5%', '5.%', '20%,center,foo', '20%,', '20%,line-left,', '101%']) {
    assert.deepEqual(layout(`position:${bad}`), layout(''), bad);
    assert.deepEqual(layout(`position:20%,line-left position:${bad}`), layout('position:20%,line-left'), bad);
  }
  assert.deepEqual(layout('position:20% position:002.50%,line-right'), { mode: 'auto', left: 0, width: 2.5, align: 'center' });
  assert.deepEqual(layout('position:0%'), { mode: 'auto', left: 0, width: 0, align: 'center' });
});
