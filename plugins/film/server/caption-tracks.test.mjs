import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { filmHtml } from '../lib/film-doc.mjs';
import { clipsNote, cueCss, cuePlain, madeOfSpeech, readVtt, speechClips, speechNote } from '../lib/captions.mjs';
import { captionTrackRoutes, importedVtt, subtitleStyleVtt, subtitlesVtt } from './caption-tracks.mjs';
import { FILM_SUBTITLE_DEFAULT, FILM_SUBTITLE_LOOKS } from './film-subtitle.mjs';
import { addLinkedPlaces, changeMediaReferences } from 'openfilm/kernel/media-links';
import { HttpError, json } from 'openfilm/kernel/server/http';
import { noteFor, noteSaid } from './person-edits.mjs';
import { settleProjectFilm } from './film.mjs';

function project(tracks, files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'of-caption-tracks-'));
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks }));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

async function serve(root, options) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    captionTrackRoutes(req, res, root, url.pathname.slice(1), url, options).then((done) => { if (!done) json(res, 404, {}); }, (e) => {
      json(res, e instanceof HttpError ? e.status : 500, { error: e.message, ...(e instanceof HttpError ? e.extra : {}) });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

test('a subtitle style says itself as WebVTT: a region where the lines sit, CSS for how they look, karaoke as :past', () => {
  const style = { ...FILM_SUBTITLE_DEFAULT, ...FILM_SUBTITLE_LOOKS['yellow-box'], pos: { x: 0.5, y: 0.9 }, maxWidthPct: 80, karaoke: { mode: 'color', color: '#ffd400' } };
  const { region, css, align } = subtitleStyleVtt(style);
  assert.match(region, /^id:main\nwidth:80%\nlines:3\nregionanchor:50%,100%\nviewportanchor:50%,90%$/);
  assert.match(css, /^::cue \{ font: \d+ [\d.]+cqmin\/[\d.]+ .+; color: #[0-9a-f]{6}; background: rgba\(/m);
  assert.match(css, /::cue\(:past\) \{ color: #ffd400; \}/);
  assert.equal(align, style.align);
  /* the page reads it as any caption track's CSS */
  assert.match(cueCss(css, '[x]'), /\[x\] \.cue-text \{ font:/);
});

test('subtitles become cues c1, c2… on the film\'s time, words timed, a speaker as a voice', () => {
  const text = subtitlesVtt([
    { startMs: 500, durMs: 1500, text: 'Cut a film in three seconds' },
    { startMs: 2000, durMs: 2000, text: 'One two', speaker: 'Ana', words: [{ text: 'One', startMs: 2000, durMs: 400 }, { text: 'two', startMs: 2400, durMs: 600 }] },
  ], FILM_SUBTITLE_DEFAULT);
  const vtt = readVtt(text);
  assert.equal(madeOfSpeech(vtt), true, 'noted as made of what is said');
  assert.equal(madeOfSpeech(readVtt('WEBVTT\n\nc1\n00:00:01.000 --> 00:00:02.000\nHi\n')), false);
  assert.equal(vtt.regions.length, 1);
  assert.equal(vtt.styles.length, 1);
  assert.deepEqual(vtt.cues.map((c) => [c.id, c.start, c.end, c.settings]), [['c1', 0.5, 2, 'region:main align:center'], ['c2', 2, 4, 'region:main align:center']]);
  assert.equal(vtt.cues[0].text, 'Cut a film in three seconds');
  assert.equal(vtt.cues[1].text, '<v Ana><00:00:02.000>One <00:00:02.400>two</v>');
  /* the line's own spaces and marks stay between its timed words */
  const marked = readVtt(subtitlesVtt([{ startMs: 0, durMs: 1000, text: 'Comfortable, right?', words: [{ text: 'Comfortable,', startMs: 0, durMs: 500 }, { text: 'right?', startMs: 500, durMs: 500 }] }], FILM_SUBTITLE_DEFAULT));
  assert.equal(marked.cues[0].text, '<00:00:00.000>Comfortable, <00:00:00.500>right?');
});

test('captions of what is said read as its subtitles do: a filler they leave out is not timed back in', async () => {
  /* "uh," is heard, and the line's subtitle does not print it (captions.mjs captionText) */
  const root = project([{ clips: [{ id: 'vo', src: 'assets/vo.mp3' }] }], {
    'assets/vo.mp3': 'x',
    'assets/vo.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nSo, <00:00:00.400>uh, <00:00:00.800>we <00:00:01.200>start <00:00:01.600>at <00:00:02.000>eight.\n',
  });
  const { base, close } = await serve(root);
  try {
    const { text } = await (await fetch(`${base}/caption-tracks/speech`)).json();
    assert.equal(readVtt(text).cues[0].text, '<00:00:00.000>So, <00:00:00.800>we <00:00:01.200>start <00:00:01.600>at <00:00:02.000>eight.');
  } finally { close(); }
  /* a word the line writes another way is passed over the same way: the line stays as it reads */
  const other = readVtt(subtitlesVtt([{ startMs: 0, durMs: 1000, text: 'the cat sat', words: [{ text: 'th-', startMs: 0, durMs: 200 }, { text: 'the', startMs: 200, durMs: 200 }, { text: 'cat', startMs: 400, durMs: 300 }, { text: 'sat', startMs: 700, durMs: 300 }] }], FILM_SUBTITLE_DEFAULT));
  assert.equal(other.cues[0].text, '<00:00:00.200>the <00:00:00.400>cat <00:00:00.700>sat');
});

test('the routes: a caption track\'s file read and written whole, inside the project only; the subtitles made into one', async () => {
  const root = project([{ clips: [{ id: 'vo', src: 'assets/vo.mp3' }] }], {
    'assets/vo.mp3': 'x',
    'assets/vo.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello there\n',
  });
  const { base, close } = await serve(root);
  const call = (method, path, body) => fetch(`${base}/${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  try {
    const made = await (await call('POST', 'caption-tracks/from-subtitles', { name: 'Subtitles' })).json();
    assert.equal(made.src, 'captions/Subtitles.vtt');
    assert.equal(readVtt(made.text).cues[0].text, 'Hello there');
    assert.equal((await (await call('POST', 'caption-tracks/from-subtitles', { name: 'Subtitles' })).json()).src, 'captions/Subtitles-2.vtt', 'a name taken gets a number');
    /* what is said, as a caption file's text, written nowhere */
    const said = await (await call('GET', 'caption-tracks/speech')).json();
    assert.equal(readVtt(said.text).cues[0].text, 'Hello there');
    assert.equal(existsSync(join(root, 'captions', 'Subtitles-3.vtt')), false);
    assert.equal((await call('PUT', 'caption-tracks/file', { src: 'captions/Subtitles.vtt', text: 'WEBVTT\n\nc1\n00:00:01.000 --> 00:00:02.000\nHi\n' })).status, 200);
    assert.equal(readFileSync(join(root, 'captions', 'Subtitles.vtt'), 'utf8'), 'WEBVTT\n\nc1\n00:00:01.000 --> 00:00:02.000\nHi\n');
    assert.equal((await (await call('GET', 'caption-tracks/file?src=captions%2FSubtitles.vtt')).json()).text.includes('Hi'), true);
    assert.equal((await call('GET', 'caption-tracks/file?src=captions%2Fnone.vtt')).status, 404);
    for (const src of ['../out.vtt', '.openfilm/x.vtt', 'captions/a.txt']) assert.equal((await call('PUT', 'caption-tracks/file', { src, text: 'WEBVTT' })).status, 400, src);
  } finally { close(); }
});

test('the timeline reads approved linked WebVTT files without granting write access (#934)', async t => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'of-caption-linked-')));
  const home = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(dir, 'Home');
  t.after(() => {
    if (home === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = home;
    rmSync(dir, { recursive: true, force: true });
  });
  const root = join(dir, 'Project'), external = join(dir, '字幕.vtt');
  const src = 'assets/字幕.vtt', text = 'WEBVTT\n\n00:00:00.000 --> 00:00:03.700\n一碗面条\n';
  mkdirSync(root);
  writeFileSync(external, text);
  changeMediaReferences(root, () => [{ name: src, to: external, directory: false, added: 1 }]);
  const { base, close } = await serve(root);
  t.after(close);
  const endpoint = base + '/caption-tracks/file';
  const read = (path = src) => fetch(endpoint + '?src=' + encodeURIComponent(path));
  assert.equal((await read()).status, 404, 'a project cannot grant itself access');
  addLinkedPlaces([external]);
  assert.equal((await (await read()).json()).text, text);
  for (const path of ['../字幕.vtt', '.openfilm/字幕.vtt', 'assets/字幕.html']) assert.equal((await read(path)).status, 400);
  assert.equal((await fetch(endpoint, { method: 'PUT', body: JSON.stringify({ src, text: 'WEBVTT' }) })).status, 400);
  assert.equal(readFileSync(external, 'utf8'), text);
  assert.equal(existsSync(join(root, src)), false);
  rmSync(external);
  assert.equal((await read()).status, 404, 'the linked file went offline');
});

test('only one of two caption edits based on the same file wins, and a stale edit cannot undo it', async () => {
  const src = 'captions.vtt', expected = 'WEBVTT\n\nc1\n00:00:00.000 --> 00:00:02.000\nOriginal\n';
  const root = project([], { [src]: expected });
  const { base, close } = await serve(root);
  const put = (text) => fetch(`${base}/caption-tracks/file`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ src, text, expected }),
  });
  try {
    const edits = ['Studio', 'Other window'].map(word => expected.replace('Original', word));
    const answers = await Promise.all(edits.map(put));
    const statuses = answers.map(res => res.status);
    assert.deepEqual([...statuses].sort(), [200, 409]);
    assert.equal((await put(expected)).status, 409);
    assert.equal(readFileSync(join(root, src), 'utf8'), edits[statuses.indexOf(200)]);
  } finally { close(); }
});

test('a new caption track\'s file: none, a WebVTT file as it is, an SRT file\'s cues as WebVTT; text with no cue is refused', async () => {
  const root = project([]);
  const { base, close } = await serve(root);
  const call = (body) => fetch(`${base}/caption-tracks/new`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const blank = await (await call({ name: 'Captions' })).json();
    assert.deepEqual(blank, { src: 'captions/Captions.vtt', text: 'WEBVTT\n' });
    const vtt = 'WEBVTT\n\nintro\n00:00:01.000 --> 00:00:02.000\nHi\n';
    assert.equal((await (await call({ name: 'Captions', text: vtt })).json()).text, vtt);
    const srt = await (await call({ name: 'film', text: '\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n{\\an8}Hello <i>there</i>\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nTwo\r\n' })).json();
    assert.equal(srt.src, 'captions/film.vtt');
    assert.deepEqual(readVtt(srt.text).cues.map((c) => [c.id, c.start, c.end, c.text]), [['c1', 1, 2.5, 'Hello <i>there</i>'], ['c2', 3, 4, 'Two']]);
    assert.equal(readFileSync(join(root, 'captions', 'film.vtt'), 'utf8'), srt.text);
    assert.equal((await call({ text: 'not captions' })).status, 400);
  } finally { close(); }
});

test('an SRT file keeps every caption and all its words, loosely written as it may be', () => {
  /** @param {...string} lines */
  const read = (...lines) => readVtt(importedVtt(lines.join('\n')) ?? '').cues.map((c) => [c.start, c.end, cuePlain(c.text)]);
  const one = '00:00:01,000 --> 00:00:02,000', two = '00:00:03,000 --> 00:00:04,000';
  assert.deepEqual(read('1', one, 'Hello', '', 'there', '', '2', two, '', 'Two'), [[1, 2, 'Hello\nthere'], [3, 4, 'Two']], 'a blank line among the words, or before them');
  assert.deepEqual(read('1', one, 'Hello', '2', two, 'Two', '1984'), [[1, 2, 'Hello'], [3, 4, 'Two\n1984']], 'no blank line before the next caption');
  assert.deepEqual(read('1', '', one, '', 'Hello', '', '', '2', '', two, '', 'Two', ''), [[1, 2, 'Hello'], [3, 4, 'Two']], 'a blank line after every line');
  assert.deepEqual(read(one, '1984', '', two, '12:30 --> 13:00'), [[1, 2, '1984'], [3, 4, '12:30 --> 13:00']], 'no numbers, and words that look like one or like times');
  assert.deepEqual(read('1', '00:00:07, 587 --> 00:00:10, 842', 'Hello', '', '2', '0:0:11,5 --> 0:0:12', 'Two'), [[7.587, 10.842, 'Hello'], [11.5, 12, 'Two']], 'times with a space or one digit');
  assert.deepEqual(read('1', one, '<i>An <h2></i>, then <<Hello>> and 1 < 2', '', '2', two, '<font color="#ffff00">Two</font>'), [[1, 2, 'An <h2>, then <<Hello>> and 1 < 2'], [3, 4, 'Two']], 'a < that begins no tag');
  assert.deepEqual(read('1', one, 'Hello', '', 'WEBVTT', 'X-TIMESTAMP-MAP=MPEGTS:181083,LOCAL:00:00:00.000', '', '2', '00:00:03,000', 'Lost', '', '3', two, 'Two'), [[1, 2, 'Hello'], [3, 4, 'Two']], 'what is not its words stays out');
  assert.deepEqual(read('intro', '00:01.000 --> 00:02.000', '<v Anna>Hello', '', '00:03.000 --> 00:04.000', 'Two'), [[1, 2, 'Hello'], [3, 4, 'Two']], 'WebVTT without its first line');
  assert.deepEqual(read(one, 'Hello', '', 'there', two, 'Hi'), [[1, 2, 'Hello\nthere'], [3, 4, 'Hi']], 'words after a blank line, right over the next times');
  assert.deepEqual(read('1', one, 'Hello', '', 'there', two, 'Hi'), [[1, 2, 'Hello\nthere'], [3, 4, 'Hi']], 'the same in a file with numbers, one of them missing');
  assert.deepEqual(read(one, 'Hello', '', '1984', two, 'Hi'), [[1, 2, 'Hello\n1984'], [3, 4, 'Hi']], 'a number that is not the next one in a file without them');
  assert.deepEqual(read(one, 'Hello', '', '2', two, 'Hi'), [[1, 2, 'Hello'], [3, 4, 'Hi']], 'only the first number missing');
  const three = '00:00:05,000 --> 00:00:06,000', four = '00:00:07,000 --> 00:00:08,000';
  assert.deepEqual(read(one, 'Hi', '', '149', two, 'There', '', '150', three, 'End'), [[1, 2, 'Hi'], [3, 4, 'There'], [5, 6, 'End']], 'the same in a part of a longer file');
  assert.deepEqual(read(one, 'Hi', '', '149', two, 'There', '', '1984', three, 'Two', '', '151', four, 'End'), [[1, 2, 'Hi'], [3, 4, 'There\n1984'], [5, 6, 'Two'], [7, 8, 'End']], 'a number among them that is no caption\'s');
  assert.deepEqual(read(one, 'Hi', '', '149', '00:00:03,000', 'Lost', '', '150', three, 'End'), [[1, 2, 'Hi'], [5, 6, 'End']], 'times among them that cannot be read');
  assert.deepEqual(read(one, 'Hi', '', '1', two, 'There', '', '1', three, 'End'), [[1, 2, 'Hi'], [3, 4, 'There'], [5, 6, 'End']], 'the same number over every caption');
  assert.deepEqual(read('1', one, 'Hello', '', '1984'), [[1, 2, 'Hello\n1984']], 'a number at the end of the file');
  assert.deepEqual(read('intro', '00:01.000 --> 00:02.000', 'Hello', '', 'outro', '00:03.000 --> 00:04.000', 'Two'), [[1, 2, 'Hello'], [3, 4, 'Two']], 'captions with names');
});

test('the captions of what is said: put on top once something is said, written again after a cut while no one changed them, moved with it once changed by hand', async () => {
  const transcript = 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello there\n';
  const root = project([{ clips: [{ id: 'vo', src: 'assets/vo.mp3' }] }], {
    'assets/vo.mp3': 'x',
    'assets/vo.vtt': transcript,
    '.openfilm/subtitles.json': JSON.stringify({ ...FILM_SUBTITLE_DEFAULT, ...FILM_SUBTITLE_LOOKS.yellow, pos: { x: 0.5, y: 0.8 } }),
  });
  const { base, close } = await serve(root);
  const sync = () => fetch(`${base}/caption-tracks/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Captions' }) }).then((r) => r.json());
  const file = () => readVtt(readFileSync(join(root, 'captions', 'Captions.vtt'), 'utf8'));
  const cut = (at) => writeFileSync(join(root, 'film.html'), readFileSync(join(root, 'film.html'), 'utf8').replace(/<audio id="vo"[^>]*>/, `<audio id="vo" src="assets/vo.mp3" at="${at}">`));
  try {
    /* an agent at work before Studio wrote, Studio having read the film (an agent that asked then is told what the
       person changed since: Studio's own track is none of theirs) */
    await settleProjectFilm(root);
    assert.equal(noteFor(root, 'pid:1'), null);
    assert.deepEqual(await sync(), { made: 'captions/Captions.vtt' });
    assert.match(readFileSync(join(root, 'film.html'), 'utf8'), /<section>\s*<track kind="captions" src="captions\/Captions\.vtt" label="Captions"/, 'on top of the film');
    /* Studio's own write: each agent is told once, in its next command or message */
    const told = (agent) => { const n = noteFor(root, agent); if (n) noteSaid(n.id); return n?.line ?? null; };
    assert.equal(told('pid:1'), "Done by OpenFilm itself, not by the person nor by you: OpenFilm's automatic captions added a caption track of what is said to film.html: captions/Captions.vtt. If you mention it to the person, say OpenFilm did it automatically.");
    assert.equal(told('pid:1'), null, 'once');
    assert.match(told('app:chat'), /automatic captions added a caption track/, 'another agent too');
    assert.equal(file().cues[0].text, 'Hello there');
    assert.match(file().styles[0], /color: #ffe14d/, 'in the look the subtitles had');
    assert.deepEqual(await sync(), {}, 'nothing changed: nothing written');
    /* the voice moved: its captions with it */
    cut(3);
    assert.deepEqual(await sync(), { updated: 'captions/Captions.vtt' });
    assert.equal(told('pid:1'), "Done by OpenFilm itself, not by the person nor by you: OpenFilm's automatic captions wrote captions/Captions.vtt again to match what is said in the film now. If you mention it to the person, say OpenFilm did it automatically.");
    assert.deepEqual(file().cues.map((c) => [c.start, c.end]), [[3, 5]]);
    /* a caption changed by hand: its words are the person's, its times still the speech's (another cut takes it along) */
    writeFileSync(join(root, 'captions', 'Captions.vtt'), readFileSync(join(root, 'captions', 'Captions.vtt'), 'utf8').replace('Hello there', 'Hello, there'));
    cut(4);
    assert.deepEqual(await sync(), { updated: 'captions/Captions.vtt' });
    assert.deepEqual(file().cues.map((c) => [c.start, c.end, c.text]), [[4, 6, 'Hello, there']]);
    assert.doesNotMatch(readFileSync(join(root, 'captions', 'Captions.vtt'), 'utf8'), /Hello there/, 'Studio\'s words noted where a search for them does not find them');
    assert.equal(told('pid:1'), "Done by OpenFilm itself, not by the person nor by you: OpenFilm's automatic captions moved the captions in captions/Captions.vtt with what is said in the film now, keeping the words changed by hand. If you mention it to the person, say OpenFilm did it automatically.");
    assert.deepEqual(await sync(), {}, 'nothing moved since: nothing written');
    /* the track taken out: not put back */
    writeFileSync(join(root, 'film.html'), readFileSync(join(root, 'film.html'), 'utf8').replace(/<section>\s*<track[^>]*>\s*<\/section>\s*/, ''));
    assert.deepEqual(await sync(), {});
  } finally { close(); }
  /* nothing said: nothing made */
  const none = project([{ clips: [{ id: 'vo', src: 'assets/vo.mp3' }] }], { 'assets/vo.mp3': 'x' });
  const other = await serve(none);
  try {
    const got = await fetch(`${other.base}/caption-tracks/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then((r) => r.json());
    assert.deepEqual(got, {});
    assert.equal(existsSync(join(none, 'captions')), false);
  } finally { other.close(); }
});

test('keywords picked in the captions of what is said stay on their words when the film is cut, whoever wrote the words', async () => {
  const root = project([{ clips: [{ id: 'vo', src: 'assets/vo.mp3' }] }], {
    'assets/vo.mp3': 'x', 'assets/vo.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nA big deal\n\n00:00:02.000 --> 00:00:04.000\nNothing much\n',
  });
  const { base, close } = await serve(root);
  const sync = () => fetch(`${base}/caption-tracks/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Captions' }) }).then((r) => r.json());
  const path = join(root, 'captions', 'Captions.vtt');
  const cues = () => readVtt(readFileSync(path, 'utf8')).cues.map((c) => [c.start, c.text]);
  const edit = (from, to) => writeFileSync(path, readFileSync(path, 'utf8').replace(from, to));
  const cut = (at) => writeFileSync(join(root, 'film.html'), readFileSync(join(root, 'film.html'), 'utf8').replace(/<audio id="vo"[^>]*>/, `<audio id="vo" src="assets/vo.mp3" at="${at}">`));
  try {
    await settleProjectFilm(root);
    await sync();
    edit('A big deal', 'A <c.em>big deal</c>');
    assert.deepEqual(await sync(), {}, 'nothing said moved: nothing written');
    cut(3);
    assert.deepEqual(await sync(), { updated: 'captions/Captions.vtt' });
    assert.deepEqual(cues(), [[3, 'A <c.em>big deal</c>'], [5, 'Nothing much']]);
    /* a word corrected by the person: the captions followed, not written again */
    edit('Nothing much', 'Nothing at all');
    cut(4);
    assert.deepEqual(await sync(), { updated: 'captions/Captions.vtt' });
    assert.deepEqual(cues(), [[4, 'A <c.em>big deal</c>'], [6, 'Nothing at all']]);
  } finally { close(); }
});

test('a voice-over cut into clips after a caption was corrected: each caption goes with its voice, the correction kept', async () => {
  /* three lines recorded, each word's time transcribed (Studio's library); the film's voice cut into a clip a line */
  const said = (...words) => `WEBVTT\n\n00:00:00.000 --> 00:00:02.500\n${words.map((w, i) => `<00:00:0${(i * 0.3).toFixed(3)}>${w}`).join('')}\n`;
  const clips = [{ id: 'a', src: 'vo/1.mp3', time: [0, 3] }, { id: 'b', src: 'vo/2.mp3', at: 3, time: [0, 3] }, { id: 'c', src: 'vo/3.mp3', at: 6, time: [0, 3] }];
  const root = project([{ clips }], {
    'vo/1.mp3': 'x', 'vo/1.vtt': said(...'今天天气很好'), 'vo/2.mp3': 'x', 'vo/2.vtt': said(...'我们去公园'), 'vo/3.mp3': 'x', 'vo/3.vtt': said(...'看看花开'),
  });
  const { base, close } = await serve(root);
  const sync = () => fetch(`${base}/caption-tracks/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: '字幕' }) }).then((r) => r.json());
  const file = () => readVtt(readFileSync(join(root, 'captions', '字幕.vtt'), 'utf8'));
  const shown = () => file().cues.map((c) => [c.start, c.end, cuePlain(c.text)]);
  const edit = (next) => writeFileSync(join(root, 'film.html'), readFileSync(join(root, 'film.html'), 'utf8').replace(/<section>(?![\s\S]*<track)[\s\S]*?<\/section>/, filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: next }] }).match(/<section>[\s\S]*?<\/section>/)[0]));
  try {
    assert.deepEqual(await sync(), { made: 'captions/字幕.vtt' });
    /* a word heard wrong put right, and a mark put in */
    writeFileSync(join(root, 'captions', '字幕.vtt'), readFileSync(join(root, 'captions', '字幕.vtt'), 'utf8').replace('>我<', '>咱<').replace('>园\n', '>园！\n'));
    /* the second line's first word cut off its clip, the third clip closed up to it */
    edit([clips[0], { ...clips[1], time: [0.3, 3] }, { ...clips[2], at: 5.7 }]);
    assert.deepEqual(await sync(), { updated: 'captions/字幕.vtt' });
    assert.deepEqual(shown(), [[0, 2.5, '今天天气很好'], [3, 5.2, '们去公园！'], [5.7, 8.2, '看看花开']]);
    assert.equal(file().cues[1].text, '<00:00:03.000>们<00:00:03.300>去<00:00:03.600>公<00:00:03.900>园！', 'its words timed as said now');
    /* the second clip taken out, the third closed up */
    edit([clips[0], { ...clips[2], at: 3 }]);
    assert.deepEqual(await sync(), { updated: 'captions/字幕.vtt' });
    assert.deepEqual(shown(), [[0, 2.5, '今天天气很好'], [3, 5.5, '看看花开']]);
  } finally { close(); }
});

test('a film with a caption track of its own gets no second one of what is said, even one another tool wrote', async () => {
  /* an outside transcriber rewrote captions/字幕.vtt without Studio's note: the film's track is still its captions */
  const root = project([{ captions: { src: 'captions/字幕.vtt', kind: 'captions', label: '字幕' }, clips: [] }, { clips: [{ id: 'vo', src: 'assets/vo.mp3' }] }], {
    'assets/vo.mp3': 'x',
    'assets/vo.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello there\n',
    'captions/字幕.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n你好\n',
  });
  const { base, close } = await serve(root);
  try {
    const before = readFileSync(join(root, 'film.html'), 'utf8');
    const got = await fetch(`${base}/caption-tracks/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Captions' }) }).then((r) => r.json());
    assert.deepEqual(got, {});
    assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), before, 'film.html as it was: one caption track');
    assert.equal(existsSync(join(root, 'captions', 'Captions.vtt')), false);
    assert.equal(readFileSync(join(root, 'captions', '字幕.vtt'), 'utf8'), 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n你好\n', 'its words left alone');
  } finally { close(); }
});

test('a line of words read aloud gets no captions of the same words; something else said, all of it does', async () => {
  const words = (/** @type {string} */ text) => [{ clips: [{ id: 'title', src: 'saved/openfilm/text-text/text.html', time: [0, 4], overrides: [{ at: '.t', text }] }] }, { clips: [{ id: 'vo', src: 'assets/vo.mp3' }] }];
  const files = { 'assets/vo.mp3': 'x', 'assets/vo.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello there,\n\n00:00:01.000 --> 00:00:02.000\nworld!\n', 'saved/openfilm/text-text/text.html': '<span class="t"></span>' };
  const sync = async (/** @type {string} */ root) => {
    const { base, close } = await serve(root);
    try { return await fetch(`${base}/caption-tracks/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Captions' }) }).then((r) => r.json()); } finally { close(); }
  };
  const read = project(words('Hello there\nWorld'), files);
  assert.match(readFileSync(join(read, 'film.html'), 'utf8'), /Hello there/);
  assert.deepEqual(await sync(read), {});
  assert.equal(existsSync(join(read, 'captions')), false);
  assert.deepEqual(await sync(project(words('Hello'), files)), { made: 'captions/Captions.vtt' });
});

test('opening a track from a stored subtitle look keeps the legacy display, both languages and overlapping lines, and keeps a hand edit', async () => {
  const { subtitleLayout, SUBTITLE_LAYOUT_NOTE, writeVtt } = await import('../lib/captions.mjs');
  const { filmSubtitleAt, filmSubtitleFrameHtml } = await import('./film-subtitle.mjs');
  const transcript = 'WEBVTT\n\n00:00:00.250 --> 00:00:01.000\nONE 中文\n\n00:00:00.750 --> 00:00:01.500\nTWO 🎬\n';
  const root = project([{ clips: [{ id: 'vo', src: 'assets/vo.wav' }] }], {
    'assets/vo.wav': 'fixture', 'assets/vo.vtt': transcript,
    '.openfilm/subtitles.json': JSON.stringify({ pos: { x: .5, y: .75 }, font: { sizePct: 6 }, language: 'en', bilingual: true, fadeMs: 125 }),
  });
  const { base, close } = await serve(root);
  const sync = () => fetch(`${base}/caption-tracks/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then((r) => r.json());
  const styleFile = join(root, '.openfilm/subtitles.json');
  const before = readFileSync(styleFile, 'utf8');
  try {
    const { made } = await sync();
    const file = join(root, made), read = () => readVtt(readFileSync(file, 'utf8'));
    const vtt = read(), layout = await subtitleLayout(vtt);
    assert.equal(layout.style.fadeMs, 125);
    assert.equal(layout.style.language, 'en');
    assert.equal(layout.cues.length, 2);
    assert.equal(filmSubtitleAt(layout.cues, 749).text, 'ONE 中文');
    assert.equal(filmSubtitleAt(layout.cues, 750).text, 'TWO 🎬');
    assert.equal(filmSubtitleAt(layout.cues, 1500), null);
    assert.match(filmSubtitleFrameHtml(layout.cues, layout.style, { w: 640, h: 360 }, 875), /font-size:22px/);
    // A previously auto-migrated file upgrades only when its ordinary content is identical.
    writeFileSync(file, writeVtt({ ...vtt, notes: vtt.notes.filter((n) => !n.startsWith(SUBTITLE_LAYOUT_NOTE)) }));
    assert.deepEqual(await sync(), { updated: made });
    assert.ok(await subtitleLayout(read()));
    const custom = readFileSync(file, 'utf8').replace('color: #ffffff', 'color: #007700').replace('region:main align:center', 'line:12% align:left');
    writeFileSync(file, custom);
    assert.equal(await subtitleLayout(read()), null);
    assert.deepEqual(await sync(), {});
    assert.equal(readFileSync(file, 'utf8'), custom);
    assert.equal(readFileSync(styleFile, 'utf8'), before);
    assert.equal(await subtitleLayout(readVtt(transcript)), null, 'ordinary WebVTT keeps its simultaneous cues');
  } finally { close(); }
});

test('legacy rendering metadata preserves bilingual projected words, exact karaoke durations and a speaker without duplicating translations', async () => {
  const { subtitleLayout, subtitleLayoutNote, writeVtt } = await import('../lib/captions.mjs');
  const { filmSubtitleShown, filmSubtitleFrameHtml } = await import('./film-subtitle.mjs');
  const style = { ...FILM_SUBTITLE_DEFAULT, language: 'en', bilingual: true, karaoke: { mode: 'box', color: '#ddac01' }, fadeMs: 125 };
  const first = { text: '中文', speaker: '李', startMs: 250, durMs: 500, alt: { en: 'Test' } };
  const second = { text: '无译文', speaker: '李', startMs: 750, durMs: 1000, words: [{ text: '无', startMs: 798, durMs: 110 }] };
  const projected = filmSubtitleShown([first, second], style);
  const vtt = readVtt(subtitlesVtt(projected, style));
  vtt.notes.push(await subtitleLayoutNote(vtt, style, projected));
  const actual = await subtitleLayout(readVtt(writeVtt(vtt)));
  assert.deepEqual(actual.cues.map((c) => c.text), ['中文\nTest', '无译文']);
  assert.equal(actual.cues[0].speaker, '李');
  assert.deepEqual(actual.cues[1].words, second.words);
  for (const t of [250, 300, 500, 750, 799, 908, 1200]) {
    const size = { w: 360, h: 640 };
    assert.equal(filmSubtitleFrameHtml(actual.cues, actual.style, size, t), filmSubtitleFrameHtml([first, second], style, size, t));
  }
});
test('the editing manual says Studio adds the caption track of what is said by itself, unasked', () => {
  const manual = readFileSync(new URL('../skills/film/SKILL.md', import.meta.url), 'utf8');
  assert.match(manual, /Studio, while the project is open in a window of it, adds a caption track of them to film\.html by itself, unless the film has a caption track already/);
  assert.doesNotMatch(manual, /When the person asks for captions/);
});

test('a caption track translated: a new file, the same cues at the same times and places, the words the other language\'s', async () => {
  const root = project([], { 'captions/Captions.vtt': 'WEBVTT\n\nSTYLE\n::cue { color: #fff; }\n\nc1\n00:00:01.000 --> 00:00:02.000 line:80%\n<v Ana>Hello</v>\n\nc2\n00:00:02.000 --> 00:00:03.000\nBye & see you\n' });
  const asked = [];
  const { base, close } = await serve(root, { translate: async () => async (job) => { asked.push(job); return job.lines.map((l) => `[${l}]`); } });
  const call = (body) => fetch(`${base}/caption-tracks/translate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const made = await (await call({ src: 'captions/Captions.vtt', language: 'zh' })).json();
    assert.equal(made.src, 'captions/Captions.zh.vtt');
    assert.deepEqual(asked[0].lines, ['Hello', 'Bye & see you']);
    const vtt = readVtt(made.text);
    assert.deepEqual(vtt.cues.map((c) => [c.id, c.start, c.end, c.settings, c.text]), [['c1', 1, 2, 'line:80%', '[Hello]'], ['c2', 2, 3, '', '[Bye &amp; see you]']]);
    assert.equal(vtt.styles[0], '::cue { color: #fff; }');
    assert.equal((await call({ src: 'captions/Captions.vtt', language: 'xx' })).status, 400);
    /* captions given whole (what is said, kept nowhere): translated alone, no longer Studio's words of the speech */
    const said = `WEBVTT\n\n${speechNote([{ id: 'c1', start: 0, end: 1, settings: '', text: 'Hi' }])}\n\n${clipsNote(['assets/a.mp3'])}\n\nc1\n00:00:00.000 --> 00:00:01.000\nHi\n`;
    /* a line timed word by word: its translation's words timed across it */
    const words = await (await call({ text: 'WEBVTT\n\nc1\n00:00:00.000 --> 00:00:02.000\n<00:00:00.000>Hi <00:00:01.000>you\n', language: 'en', name: 'Timed.en' })).json();
    assert.match(readVtt(words.text).cues[0].text, /^<00:00:00\.000>\[Hi <00:00:\d{2}\.\d{3}>you\]$/);
    const alone = await (await call({ text: said, language: 'en', name: 'Captions.en' })).json();
    assert.equal(alone.src, 'captions/Captions.en.vtt');
    const out = readVtt(alone.text);
    assert.equal(out.cues[0].text, '[Hi]');
    assert.equal(madeOfSpeech(out), false);
    assert.equal(speechClips(out), null);
  } finally { close(); }
  const no = await serve(root);
  try {
    const res = await fetch(`${no.base}/caption-tracks/translate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ src: 'captions/Captions.vtt', language: 'zh' }) });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).code, 'no-translator');
  } finally { no.close(); }
});

test('captions of some media only: what they say alone, the file saying which, followed by them alone', async () => {
  const root = project([{ clips: [{ id: 'a', src: 'assets/a.mp3' }, { id: 'b', src: 'assets/b.mp3', at: 3 }] }], {
    'assets/a.mp3': 'x', 'assets/a.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nFrom a\n',
    'assets/b.mp3': 'x', 'assets/b.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nFrom b\n',
  });
  const { base, close } = await serve(root);
  try {
    const made = await (await fetch(`${base}/caption-tracks/from-subtitles`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'B', clips: ['assets/b.mp3'] }) })).json();
    const vtt = readVtt(made.text);
    assert.deepEqual(vtt.cues.map((c) => [c.start, c.text]), [[3, 'From b']]);
    assert.deepEqual(speechClips(vtt), ['assets/b.mp3']);
    const said = await (await fetch(`${base}/caption-tracks/speech?clips=${encodeURIComponent('assets/a.mp3')}`)).json();
    assert.deepEqual(readVtt(said.text).cues.map((c) => c.text), ['From a']);
  } finally { close(); }
});

test('captions of one voice asked by the file it plays, as the library asks: its words where the film plays them, followed after a cut; its clip\'s id names nothing', async () => {
  /* the voice a clip with a name of its own, trimmed and placed; a song heard with it, its words known too */
  const voice = { id: 'interview', src: 'assets/vo.mp3', at: 2, time: [1, 3] };
  const song = { id: 'song', src: 'assets/song.mp3' };
  const root = project([{ clips: [voice] }, { clips: [song] }], {
    'assets/vo.mp3': 'x', 'assets/vo.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nTrimmed off\n\n00:00:01.000 --> 00:00:03.000\nKept in\n',
    'assets/song.mp3': 'x', 'assets/song.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nLa la\n',
  });
  const { base, close } = await serve(root);
  const post = (path, body) => fetch(`${base}/caption-tracks/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const film = (clip) => writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [
    { clips: [], captions: { src: 'captions/Captions.vtt', kind: 'captions', label: 'Captions' } }, { clips: [clip] }, { clips: [song] },
  ] }));
  const shown = (text) => readVtt(text).cues.map((c) => [c.start, c.end, c.text]);
  try {
    assert.deepEqual(shown((await (await fetch(`${base}/caption-tracks/speech`)).json()).text), [[0, 2, 'La la'], [2, 4, 'Kept in']], 'all that is said');
    /* by the clip's id: nothing said (what is said is known by its file) */
    assert.deepEqual(shown((await post('from-subtitles', { name: 'By id', clips: [voice.id] })).text), []);
    const made = await post('from-subtitles', { name: 'Captions', clips: [voice.src] });
    assert.equal(made.src, 'captions/Captions.vtt');
    assert.deepEqual(shown(made.text), [[2, 4, 'Kept in']]);
    /* put in the film, the voice then moved: its captions go with it, the song's words never in them */
    film(voice);
    assert.deepEqual(await post('sync', { label: 'Captions' }), {});
    film({ ...voice, at: 5 });
    assert.deepEqual(await post('sync', { label: 'Captions' }), { updated: 'captions/Captions.vtt' });
    assert.deepEqual(shown(readFileSync(join(root, 'captions', 'Captions.vtt'), 'utf8')), [[5, 7, 'Kept in']]);
  } finally { close(); }
});
