/** What an agent reads of the timeline: the person's markers, and the words of the film as it is cut (`film markers`, `film captions --timeline`). */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { captions, markers } from '../actions.mjs';
import { clipSpan, filmHtml, filmSecondOf } from '../lib/film-doc.mjs';
import { filmWords } from './captions.mjs';

const root = mkdtempSync(join(tmpdir(), 'of-marker-list-'));
after(() => rmSync(root, { recursive: true, force: true }));
const put = (rel, body) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), typeof body === 'string' ? body : JSON.stringify(body));
};
const film = (tracks) => filmHtml({ stage: { w: 640, h: 360 }, tracks });

/* a word a second: "zero" at 0 s … "nine" at 9 s */
put('assets/vo.vtt', `WEBVTT\n\n00:00:00.000 --> 00:00:10.000\n${['zero', 'one', 'um', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'].map((w, i) => (i ? `<00:00:0${i}.000>${w}` : w)).join(' ')}\n`);
put('assets/muted.vtt', 'WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nnever heard\n');
for (const name of ['vo.mp3', 'muted.mp3']) put(`assets/${name}`, 'not read: every clip says its part');
/* seconds 1–3 of it, then 5–9 at double speed: on the film 0–2 and 2–4 */
put('film.html', film([
  { hidden: true, clips: [{ id: 'draft', src: 'draft.html', time: [0, 4] }] },
  { clips: [{ id: 'title', src: 'title.html', time: [0, 2] }] },
  { clips: [{ id: 'a', src: 'assets/vo.mp3', time: [1, 3] }, { id: 'b', src: 'assets/vo.mp3', time: [5, 9], at: 2, speed: 2 }] },
  { muted: true, clips: [{ id: 'off', src: 'assets/muted.mp3', time: [0, 4] }] },
]));
put('.openfilm/markers.json', [
  { id: 'm1', t: 2.5, name: 'Cut here', color: 'red' },
  { id: 'm2', t: 7, clip: 'b', color: 'blue' },
  { id: 'm3', t: 4.5, clip: 'a', color: 'blue' },
]);
put('timelines/Short/film.html', film([{ clips: [{ id: 'c', src: '../../assets/vo.mp3', time: [3, 5] }] }]));
put('timelines/Short/.openfilm/markers.json', [{ id: 'm1', t: 1, color: 'green' }]);
put('timelines/Plain/film.html', film([{ clips: [] }]));
put('.openfilm/timelines.json', { names: { 'timelines/Short': 'Teaser' }, order: ['', 'timelines/Short', 'timelines/Plain'] });

test('captions --timeline: the words left in the film, at its times, an um among them; not those cut out, nor of a muted track', async () => {
  const { ok, data } = await captions({ timeline: true }, { cwd: root });
  assert.equal(ok, true);
  assert.deepEqual(data.rows.map((r) => [r.startMs, r.text]), [[0, 'one'], [1000, 'um'], [2000, 'five six seven eight']]);
  assert.ok(data.rows[2].endMs > 3500 && data.rows[2].endMs <= 4000, 'the last word ends inside its clip, at its speed');
  /* the recording itself reads as it did, whole and at its own times */
  assert.match((await captions({ src: 'assets/vo.mp3' }, { cwd: root })).data.rows.map((r) => r.text).join(' '), /^zero one um three four five/);
  assert.equal((await captions({ timeline: true, lines: 'x.txt' }, { cwd: root })).ok, false);
});

test('markers: each at its time on the film, with the clips there and the words on both sides', async () => {
  const { ok, lines, data } = await markers({}, { cwd: root });
  assert.equal(ok, true);
  assert.deepEqual(data.timelines.map((t) => [t.film, t.name, t.markers.length]), [['film.html', '', 3], ['timelines/Short/film.html', 'Teaser', 1]], 'a timeline with none is left out');
  const [named, onClip, gone] = data.timelines[0].markers;
  assert.deepEqual(named, {
    id: 'm1', name: 'Cut here', color: 'red', t: 2.5,
    clips: [{ clip: 'b', src: 'assets/vo.mp3', at: 6 }, { clip: 'off', src: 'assets/muted.mp3', at: 2.5 }],
    said: { before: 'one um five', after: 'six seven eight' },
  });
  /* on a clip it is a second of the file: 7 s of b is a second into it, at double speed */
  assert.deepEqual([onClip.id, onClip.t, onClip.clip, onClip.clipSecond], ['m2', 3, 'b', 7]);
  assert.deepEqual([gone.id, gone.t, gone.clips], ['m3', null, []], 'trimmed out of its clip');
  assert.match(lines.join('\n'), /2\.5 s \(0:02\.5\) {2}red {2}m1 {2}"Cut here"/);
});

test('markers in a timeline\'s folder are that timeline\'s alone, and none is said, not an error', async () => {
  const short = await markers({}, { cwd: join(root, 'timelines/Short') });
  assert.deepEqual(short.data.timelines.map((t) => t.film), ['timelines/Short/film.html']);
  assert.deepEqual(short.data.timelines[0].markers[0].said, { before: 'three', after: 'four' });
  const plain = await markers({}, { cwd: join(root, 'timelines/Plain') });
  assert.equal(plain.ok, true);
  assert.match(plain.lines[0], /no markers on this timeline/);
});

test('place a marker without running a page whose duration is determined at runtime', async () => {
  const cwd = join(root, 'pages');
  put('pages/title.html', '<script>window.film={width:640,height:360,duration:6,frame(){}}</script>');
  put('pages/film.html', film([{ clips: [
    { id: 'title', src: 'title.html', at: 2 },
    { id: 'excerpt', src: 'title.html', at: 10, time: [2], speed: 2 },
  ] }]));
  put('pages/.openfilm/markers.json', [
    { id: 'title-mark', t: 1, clip: 'title' },
    { id: 'excerpt-mark', t: 4, clip: 'excerpt' },
    { id: 'trimmed', t: 1, clip: 'excerpt' },
  ]);
  const { data, lines } = await markers({}, { cwd });
  const [title, excerpt, trimmed] = data.timelines[0].markers;
  assert.equal(title.t, 3);
  assert.equal(excerpt.t, 11);
  assert.equal(title.durationUnknown, true);
  assert.equal(trimmed.t, null);
  assert.equal(trimmed.durationUnknown, undefined);
  assert.match(lines.find((l) => l.includes('title-mark')), /duration unknown/);
  assert.match(lines.find((l) => l.includes('trimmed')), /not on the film/);
});

test('overlapping speech keeps each clip in its own row for its full duration', async () => {
  const cwd = join(root, 'voices');
  put('voices/film.html', film(['a', 'b'].map((id) => ({ clips: [{ id, src: id + '.mp3', time: [0, 3] }] }))));
  put('voices/a.mp3', '');
  put('voices/b.mp3', '');
  put('voices/a.vtt', 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nsupermarket\n');
  put('voices/b.vtt', 'WEBVTT\n\n00:00:00.200 --> 00:00:00.400\nbye\n');
  const { data } = await captions({ timeline: true }, { cwd });
  assert.deepEqual(data.rows, [
    { startMs: 0, endMs: 2000, text: 'supermarket' },
    { startMs: 200, endMs: 400, text: 'bye' },
  ]);
});

test('a word wholly before a trim, even within rounding tolerance, is absent from both actions', async () => {
  const cwd = join(root, 'trim');
  put('trim/film.html', film([{ clips: [{ id: 'vo', src: 'vo.mp3', time: [1, 2] }] }]));
  put('trim/vo.mp3', '');
  put('trim/vo.vtt', 'WEBVTT\n\n00:00:00.970 --> 00:00:00.995\n我\n\n00:00:01.100 --> 00:00:01.500\n好\n');
  put('trim/.openfilm/markers.json', [{ id: 'start', t: 0 }]);
  const { data } = await captions({ timeline: true }, { cwd });
  assert.deepEqual(data.rows.map((r) => r.text), ['好']);
  const placed = await markers({}, { cwd });
  assert.equal(placed.data.timelines[0].markers[0].said.after, '好');
});

test('captions --timeline and markers keep words sharing a timestamp in order, once across a cut', async () => {
  const cwd = join(root, 'shared');
  put('shared/film.html', film([{ clips: [
    { id: 'a', src: 'vo.mp3', time: [0, 1] },
    { id: 'b', src: 'vo.mp3', time: [1, 1.75], at: 2, speed: 2 },
  ] }]));
  put('shared/vo.mp3', '');
  put('shared/vo.vtt', 'WEBVTT\n\n00:00:00.500 --> 00:00:01.800\n'
    + '我<00:00:00.500>们<00:00:00.500>在<00:00:00.700>这<00:00:00.850>里'
    + '<00:00:01.000>明<00:00:01.000>天<00:00:01.350>再<00:00:01.500>见\n');
  put('shared/.openfilm/markers.json', [{ id: 'cut', t: 2 }]);
  const { data } = await captions({ timeline: true }, { cwd });
  assert.deepEqual(data.rows, [
    { startMs: 500, endMs: 1000, text: '我们在这里' },
    { startMs: 2000, endMs: 2375, text: '明天再见' },
  ]);
  const placed = await markers({}, { cwd });
  assert.deepEqual(placed.data.timelines[0].markers[0].said, { before: '我们在这里', after: '明天再见' });
});

test('timeline text keeps a number before a shared mark and the last word before timed punctuation', async () => {
  const cwd = join(root, 'punctuation');
  put('punctuation/film.html', film([{ clips: [{ id: 'sample', src: 'voice.wav', time: [0, 5] }] }]));
  put('punctuation/voice.wav', '');
  put('punctuation/voice.vtt', 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n' +
    '15<00:00:01.000>个<00:00:01.300>，<00:00:02.000>到<00:00:02.200>了<00:00:02.200>。\n');
  const words = async (timeline) => (await captions({ timeline }, { cwd })).data.rows.map(r => r.text).join('');
  assert.equal(await words(false), '15个，到了。');
  assert.equal(await words(true), await words(false));
});

test('a speed curve can round several words to one millisecond without moving their neighbors or reviving trimmed words', async () => {
  const cwd = join(root, 'curve');
  const clip = { id: 'v', src: 'vo.mp4', at: 4, time: [1, 4], speed: 2, speedCurve: [[1, 1], [2.2, 1], [2.8, 4], [4, 4]] };
  put('curve/vo.mp4', '');
  put('curve/vo.vtt', 'WEBVTT\n\n00:00:00.970 --> 00:00:00.995\n前<00:00:00.970>面\n\n'
    + '00:00:03.000 --> 00:00:03.800\n<00:00:03.000>一<00:00:03.001>二<00:00:03.002>三<00:00:03.003>四<00:00:03.500>五\n');
  const { words } = await filmWords(cwd, { tracks: [{ clips: [clip] }] });
  const span = clipSpan(clip, 4);
  const at = (s) => Math.round((4 + filmSecondOf(span, s)) * 1000);
  assert.equal(words.map((w) => w.text).join(''), '一二三四五');
  assert.deepEqual(words.map((w) => w.startMs), [3, 3.001, 3.002, 3.003, 3.5].map(at));
  assert.ok(words.every((w) => w.endMs > w.startMs));
  assert.equal(words.at(-1).endMs, at(3.8));
});
