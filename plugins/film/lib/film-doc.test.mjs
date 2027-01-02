import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipTag, clipEnd, clipFade, clipIdFor, clipKind, clipLevels, clipSpan, clipVolumeKeys, eased, fadeGain, filmHtml, flipOf, flipWays, kindOf, levelAt, lutsOf, parseFilm, pictureRect, readFilm, readFilmFile, soundOnly, soundRole, sourceAt, srcHref, stageFill } from './film-doc.mjs';

const film = (clip) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [clip] }] });
const problems = (value) => readFilm(value).problems.join('\n');
/** A film.html of these tracks (each a list of clip elements), with this head. */
const page = (tracks, head = '<meta name="viewport" content="width=1080, height=1920">') =>
  `<!doctype html>\n<html>\n<head>\n${head}\n</head>\n<body>\n${tracks.map((t) => `<section>\n${t.map((c) => `  ${c}\n`).join('')}</section>\n`).join('')}</body>\n</html>\n`;
const said = (text) => readFilmFile(text).problems.join('\n');

test('a film.html reads as its value: the viewport its stage, each section a track, each element a clip', () => {
  const { doc, problems: found } = readFilmFile(page([
    ['<iframe id="hook" src="01-hook.html#t=0,3.5"></iframe>'],
    [
      '<video id="talk" src="assets/source.mp4#t=412.3,428.8" at="75.019" speed="1.08" volume="1.5" class="card wide" style="left: 56px; top: 420px; width: 968px; rotate: -2deg; border-radius: 24px"></video>',
      '<img src="logo.png#t=0,4" at="2" alt="the logo">',
      '<audio src="assets/audio/music/bed.mp3#t=12" muted></audio>',
    ],
  ]));
  assert.deepEqual(found, []);
  assert.deepEqual(doc.stage, { w: 1080, h: 1920 });
  assert.deepEqual(doc.tracks[0].clips, [{ src: '01-hook.html', id: 'hook', time: [0, 3.5] }]);
  assert.deepEqual(doc.tracks[1].clips, [
    { src: 'assets/source.mp4', id: 'talk', at: 75.019, time: [412.3, 428.8], box: { x: 56, y: 420, w: 968, r: -2 }, volume: 1.5, speed: 1.08, class: 'card wide', style: 'border-radius: 24px' },
    { src: 'logo.png', id: 'logo', at: 2, time: [0, 4], attrs: { alt: 'the logo' } },
    { src: 'assets/audio/music/bed.mp3', id: 'bed', time: [12], volume: 0 },
  ]);
});

test('a redundant img end tag is harmless only directly after the still, and disappears on the next edit (#887)', () => {
  const still = '<img id="card" src="card.png#t=0,2" alt="title">';
  const audio = '<audio id="talk" src="talk.mp4" reverse></audio>';
  const text = page([[still + '\n  </IMG>', '<!-- keep this -->', audio]]);
  const { value, doc, problems } = readFilmFile(text);
  assert.deepEqual(problems, []);
  assert.deepEqual(doc, readFilmFile(page([[still, audio]])).doc);
  assert.equal(doc.tracks[0].clips[1].reverse, true, 'a detached video sound can play backwards');
  value.tracks[0].clips[1].at = 3;
  const out = filmHtml(value, text);
  assert.ok(out.includes(still));
  assert.ok(out.includes('<!-- keep this -->'));
  assert.doesNotMatch(out, /<\/img>/i);
  assert.equal(readFilmFile(out).doc.tracks[0].clips[1].at, 3);
  for (const clips of [['</img>'], [still, audio, '</img>'], [still, '</img></img>'], [still, '</img data-extra>'], [still, 'text</img>']]) {
    assert.match(said(page([clips])), /stray <\/img>/);
  }
});

test('written back, an unchanged film is the same text; a change rewrites only its own element', () => {
  const text = page([
    ['<!-- the opening -->', '<iframe id="hook" src="01-hook.html#t=0,3.5"></iframe>'],
    ['<video id="talk"   src="a.mp4"  class="card"\n         style="left: 0px; top: 0px; width: 100px"></video>', '<audio id="bed" src="bed.mp3"></audio>'],
  ], '<meta name="viewport" content="width=1080, height=1920">\n<style>\n  .card { object-fit: cover; }\n</style>');
  const { value } = readFilmFile(text);
  assert.equal(filmHtml(value, text), text);
  value.tracks[1].clips[1].at = 4;
  const out = filmHtml(value, text);
  assert.ok(out.includes('<video id="talk"   src="a.mp4"  class="card"\n         style="left: 0px; top: 0px; width: 100px"></video>'), 'the clip that did not change keeps its text');
  assert.ok(out.includes('<audio id="bed" src="bed.mp3" at="4"></audio>'));
  assert.ok(out.includes('<!-- the opening -->\n  <iframe id="hook"'), 'a comment stays with the clip after it');
  assert.ok(out.includes('.card { object-fit: cover; }'), 'the head is the file\'s own');
});

test('a clip moved to another track takes its text along; a new track and a new stage are written', () => {
  const text = page([['<img id="a" src="a.png#t=0,2">'], ['<img id="b" src="b.png#t=0,2" at="2">']]);
  const { value } = readFilmFile(text);
  value.tracks[0].clips.push(value.tracks[1].clips.pop());
  value.tracks.push({ clips: [], hidden: true });
  value.stage = { w: 1920, h: 1080 };
  const out = filmHtml(value, text);
  assert.match(out, /<section>\n {2}<img id="a" src="a.png#t=0,2">\n {2}<img id="b" src="b.png#t=0,2" at="2">\n<\/section>\n<section>\n<\/section>\n<section hidden>\n<\/section>/);
  assert.match(out, /<meta name="viewport" content="width=1920, height=1080">/);
  assert.deepEqual(readFilmFile(out).doc.tracks.map((t) => t.clips.length), [2, 0, 0]);
});

test('a clip written without an id gets its name written, so it stays put', () => {
  const text = page([['<audio src="vo/line.m4a"></audio>', '<audio src="vo/line.m4a" at="3"></audio>']]);
  const { value, doc } = readFilmFile(text);
  assert.deepEqual(doc.tracks[0].clips.map((c) => c.id), ['line', 'line-2']);
  assert.match(filmHtml(value, text), /<audio id="line" src="vo\/line.m4a"><\/audio>\n {2}<audio id="line-2" src="vo\/line.m4a" at="3"><\/audio>/);
});

test('a file\'s name may hold any character: src escapes only %, # and ?, and reads back the same path', () => {
  const names = ['assets/a#b.png', 'assets/what?.png', 'assets/100%.png', 'assets/a%20b.png', 'assets/封面，标题！.png', "assets/it's (1) [v2] & co.png"];
  const value = { stage: { w: 1920, h: 1080 }, tracks: [{ clips: names.map((src, i) => ({ id: `c${i}`, src, at: i, time: [0, 1] })) }] };
  const text = filmHtml(value);
  assert.match(text, /src="assets\/a%23b\.png#t=0,1"/);
  assert.match(text, /src="assets\/what%3F\.png#t=0,1"/);
  assert.match(text, /src="assets\/100%25\.png#t=0,1"/);
  assert.match(text, /src="assets\/a%2520b\.png#t=0,1"/);
  assert.match(text, /src="assets\/封面，标题！\.png#t=0,1"/, 'written as it is');
  const { doc, problems: said } = readFilmFile(text);
  assert.deepEqual(said, []);
  assert.deepEqual(doc.tracks[0].clips.map((c) => c.src), names);
  assert.deepEqual(doc.tracks[0].clips.map((c) => c.time), names.map(() => [0, 1]));
});

test('a src written by hand: its escapes are read, a bare % is a %, an address is kept, a # in a name is told', () => {
  const srcs = (els) => readFilmFile(page([els])).doc.tracks[0].clips.map((c) => c.src);
  assert.deepEqual(srcs(['<img src="assets/my%20file.png#t=0,2">', '<img src="assets/100%.png#t=0,2" at="2">', '<img src="assets/%E5%9B%BE.png#t=0,2" at="4">']),
    ['assets/my file.png', 'assets/100%.png', 'assets/图.png']);
  assert.deepEqual(srcs(['<video src="https://x.test/a%20b.mp4"></video>']), ['https://x.test/a%20b.mp4']);
  assert.match(said(page([['<img src="assets/a#b.png#t=0,2">']])), /A # in the file's name is written %23/);
  assert.equal(srcHref('https://x.test/a.mp4?v=1#x'), 'https://x.test/a.mp4?v=1#x');
});

test('a numeric character reference outside Unicode is U+FFFD, as a browser reads it, not a crash', () => {
  const { doc, problems: found } = readFilmFile(page([
    ['<video src="a.mp4" class="x&#x110000;y&#0;z&#xD800;w"></video>'],
  ]));
  assert.deepEqual(found, []);
  assert.equal(doc.tracks[0].clips[0].class, 'x\uFFFDy\uFFFDz\uFFFDw');
});

test('a new film is a whole page; a box at 0, 0 is written as one', () => {
  const out = filmHtml({ stage: { w: 1080, h: 1920 }, tracks: [{ clips: [{ src: 'a.mp4', id: 'a', box: { x: 0, y: 0 }, time: [0, 2] }] }] });
  assert.equal(out, '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1080, height=1920">\n</head>\n<body>\n'
    + '<section>\n  <video id="a" src="a.mp4#t=0,2" style="left: 0px; top: 0px"></video>\n</section>\n</body>\n</html>\n');
  assert.deepEqual(readFilmFile(out).doc.tracks[0].clips[0].box, { x: 0, y: 0 });
});

test('the head, body and html tags may be left out, as in any page', () => {
  const { doc, problems: found } = readFilmFile('<meta name="viewport" content="width=640, height=360">\n<section><img src="a.png#t=0,1"></section>\n');
  assert.deepEqual(found, []);
  assert.deepEqual(doc.stage, { w: 640, h: 360 });
  assert.equal(doc.tracks[0].clips[0].src, 'a.png');
  assert.deepEqual(readFilmFile('<section></section>').doc.stage, { w: 1920, h: 1080 }, 'without a viewport, 1920 × 1080');
});

test('every problem is said at once, at its line, with what to write instead', () => {
  const text = page([[
    '<video src="a.mp4" autoplay data-start="2" time="1 4" style="transform: scale(2); left: 10%"></video>',
    '<div>hi</div>',
    '<img src="b.mp4">',
  ]]);
  const found = said(text);
  assert.match(found, /film\.html:8: <video src="a\.mp4">: autoplay is not an attribute of a clip → nothing: the film plays its clips itself/);
  assert.match(found, /data-start is not an attribute of a clip → at="…"/);
  assert.match(found, /time is not an attribute of a clip → the part of the file goes on src as a media fragment: src="a\.mp4#t=2,6"/);
  assert.match(found, /transform would move the clip — a picture is placed by left, top, width, height and rotate/);
  assert.match(found, /left is stage px, like left: 120px — "10%" is not/);
  assert.match(found, /film\.html:9: <div> in a track — a track holds clips/);
  assert.match(found, /film\.html:10: <img src="b\.mp4">: "b\.mp4" is a video, a clip of <video> — <img> is for a still/);
  assert.equal(found.split('\n').length, 7, 'the <div> is said once, not its text and end tag too');
});

test('what says nothing to the film is kept: a track\'s id, class or label, a sound\'s class', () => {
  const text = '<section id="voices" class="vo" aria-label="Voice-over"><audio id="v1" src="vo/1.wav" class="voice" lang="zh"></audio></section>';
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  assert.deepEqual(doc.tracks[0].attrs, { id: 'voices', class: 'vo', 'aria-label': 'Voice-over' });
  assert.deepEqual(doc.tracks[0].clips[0].attrs, { class: 'voice', lang: 'zh' });
  /* a flag changed: the section is written anew, and keeps them */
  value.tracks[0].muted = true;
  assert.match(filmHtml(value, text), /<section id="voices" class="vo" aria-label="Voice-over" muted>/);
  assert.match(said('<section role="list"></section>'), /role is not an attribute of a track/);
});

test('an <audio> of a video file is that video\'s sound alone, its picture a clip of its own', () => {
  const text = page([['<video id="v" src="talk.mp4#t=4,9" at="2" muted></video>'], ['<audio id="v-sound" src="talk.mp4#t=4,9" at="2" speed="1.5"></audio>']]);
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  const sound = doc.tracks[1].clips[0];
  assert.deepEqual(sound, { src: 'talk.mp4', id: 'v-sound', sound: true, at: 2, time: [4, 9], speed: 1.5 });
  assert.equal(kindOf(sound), 'sound');
  assert.equal(kindOf(doc.tracks[0].clips[0]), 'video');
  assert.equal(filmHtml(value, text), text);
  /* written new, it is an <audio> again */
  assert.match(filmHtml({ stage: { w: 10, h: 10 }, tracks: [{ clips: [sound] }] }), /<audio id="v-sound" src="talk.mp4#t=4,9" at="2" speed="1.5"><\/audio>/);
  assert.match(problems(film({ src: 'a.wav', sound: true })), /sound is true, on a clip of a video file's sound alone/);
});

test('a film runs no script, and holds nothing but tracks of clips', () => {
  assert.match(said(page([[]], '<script>go()</script>')), /film\.html:4: a film runs no script/);
  assert.match(said('<section><video src="a.mp4"><source src="a.webm"></video></section>'), /<video src="a\.mp4"> holds nothing: its file is its own src/);
  assert.match(said('<p>Title</p>'), /<p> — a film's body is its tracks/);
  assert.match(said('<section><video src="a.mp4"></section>'), /<video src="a\.mp4"> has no <\/video>/);
  assert.match(said('<section><video src="a.mp4#start=2"></video></section>'), /src's fragment says which seconds of the file it plays, like src="a\.mp4#t=2,6"/);
  assert.match(said(page([[]], '<style>.card { transition: opacity 1s }</style>')), /film\.html:4: a transition's progress is history/);
  assert.match(said('<section><img src="a.png#t=0,1" style="transition: opacity 1s"></section>'), /a transition's progress is history/);
  assert.equal(said(page([[]], '<style>.card { border-radius: 8px }</style>')), '');
  assert.match(said('<section><iframe src="a.html" volume="0.5"></iframe><img src="b.png#t=0,1" speed="2"></section>'), /a page has no sound: a sound is a clip of its own[\s\S]*a still has no speed/);
});

test('a clip moves by CSS animation on its own time: keyframes in the film\'s style move it on top of its box, never place it', () => {
  const css = '<style>@keyframes push { from { translate: 100vw 0; opacity: 0 } to { translate: 0 0; opacity: 1 } } @keyframes zoom { to { scale: 1.1; rotate: 4deg } }</style>';
  const text = page([['<video src="a.mp4#t=0,4" style="left: 0px; top: 0px; width: 1080px; animation: push .6s ease-out both, zoom var(--clip-length) linear both"></video>']], css);
  assert.equal(said(text), '');
  const { doc } = readFilmFile(text);
  assert.equal(doc.tracks[0].clips[0].style, 'animation: push .6s ease-out both, zoom var(--clip-length) linear both');
  assert.match(said(page([[]], '<style>@keyframes slide { to { left: 200px } }</style>')), /@keyframes slide: left would place the clip — keyframes move a picture with translate/);
  assert.match(said(page([[]], '<style>@keyframes spin { to { transform: rotate(90deg) } }</style>')), /@keyframes spin: transform would place the clip/);
  /* still, a clip is placed only by its box */
  assert.match(said('<section><img src="a.png#t=0,1" style="translate: 10px 0"></section>'), /translate would move the clip/);
});

test('the film\'s keyframes are read, and written back only where they changed', () => {
  const text = page([['<img id="a" src="a.png#t=0,2" style="animation: a--scale 2s linear both">']], '<meta name="viewport" content="width=1080, height=1920">\n<style>\n  .card { border-radius: 8px }\n  @keyframes a--scale { 0% { scale: 1 } 100% { scale: 1.2 } }\n  @keyframes old { to { opacity: 0 } }\n</style>');
  const { value } = readFilmFile(text);
  assert.deepEqual(value.keyframes, { 'a--scale': '0% { scale: 1 } 100% { scale: 1.2 }', old: 'to { opacity: 0 }' });
  /* not said: as the file has them */
  assert.equal(filmHtml({ stage: value.stage, tracks: value.tracks }, text), text);
  const next = filmHtml({ ...value, keyframes: { 'a--scale': '0% { scale: 1 } 100% { scale: 1.5 }', 'a--rotate': '0% { rotate: 0deg } 100% { rotate: 8deg }' } }, text);
  assert.match(next, /\.card \{ border-radius: 8px \}\n  @keyframes a--scale \{ 0% \{ scale: 1 \} 100% \{ scale: 1\.5 \} \}\n  @keyframes a--rotate \{ 0% \{ rotate: 0deg \} 100% \{ rotate: 8deg \} \}\n<\/style>/);
  assert.doesNotMatch(next, /@keyframes old/);
  assert.deepEqual(readFilmFile(next).problems, []);
  /* a film without a <style> gets one */
  const bare = page([['<img id="a" src="a.png#t=0,2">']]);
  assert.match(filmHtml({ ...readFilmFile(bare).value, keyframes: { k: 'to { scale: 2 }' } }, bare), /<style>\n  @keyframes k \{ to \{ scale: 2 \} \}\n<\/style>\n/);
});

test('what the value says wrong is said at the clip\'s line', () => {
  const found = said(page([['<img src="a.png#t=0,2">'], ['<video id="x" src="a.mp4#t=5,2"></video>', '<video id="x" src="b.mp4" speed="101"></video>']]));
  assert.match(found, /film\.html:11: its part of the file \(#t=5,2\) has to end after it starts/);
  assert.match(found, /film\.html:12: speed has to be a number from 0.1 to 100/);
});

test('media fragments: seconds, a start alone, clock times', () => {
  const clip = (src) => readFilmFile(`<section><video src="${src}"></video></section>`).doc.tracks[0].clips[0];
  assert.deepEqual(clip('a.mp4#t=2,6').time, [2, 6]);
  assert.deepEqual(clip('a.mp4#t=2').time, [2]);
  assert.deepEqual(clip('a.mp4#t=,6').time, [0, 6]);
  assert.deepEqual(clip('a.mp4#t=npt:1:02.5,1:10').time, [62.5, 70]);
  assert.equal(clip('a.mp4#t=0').time, undefined);
});

test('fast and slow video and sound clips keep their speed, source trim and duration through a save', () => {
  for (const src of ['a.mp4', 'a.wav']) for (const speed of [0.1, 0.25, 4.25, 8, 16, 50]) {
    const value = film({ src, id: 'fast', at: 2, time: [8, 72], speed });
    assert.equal(problems(value), '');
    const saved = readFilmFile(filmHtml(value));
    assert.deepEqual(saved.problems, []);
    const clip = saved.doc.tracks[0].clips[0];
    assert.equal(clip.speed, speed);
    assert.deepEqual(clip.time, [8, 72]);
    const span = clipSpan(clip, 80);
    assert.equal(span.length, 64 / speed);
    assert.equal(sourceAt(span, 1, clip, 80), 8 + speed);
  }
  for (const speed of [0, 0.09, 100.01, Infinity, NaN]) {
    assert.match(problems(film({ src: 'a.mp4', speed })), /speed has to be a number/);
  }
});

test('a video can reverse its source interval without changing the trim or speed', () => {
  const file = filmHtml(film({ src: 'a.mp4', id: 'back', time: [2, 8], speed: 2, reverse: true }));
  assert.match(file, /speed="2" reverse>/);
  const { doc, problems: errors } = readFilmFile(file);
  assert.deepEqual(errors, []);
  const clip = doc.tracks[0].clips[0];
  assert.equal(clip.reverse, true);
  const span = clipSpan(clip, 10);
  assert.equal(span.length, 3);
  assert.ok(sourceAt(span, 0, clip) < 8 && sourceAt(span, 0, clip) > 7.99);
  assert.ok(sourceAt(span, 1, clip) < 6 && sourceAt(span, 1, clip) > 5.99);
  assert.equal(sourceAt(span, 3, clip), 2);
  assert.match(said(page([['<audio src="a.wav" reverse></audio>']])), /reverse applies to videos only/);
});

/* ── the value ── */

test('a valid edit comes back with its fields in their written order', () => {
  const doc = parseFilm(film({ overrides: [{ text: 'Hi', at: '#t' }], at: 1, src: 'scenes/a.html', box: { r: 5, w: 480, y: 2, x: 1 } }));
  const clip = doc.tracks[0].clips[0];
  assert.deepEqual(Object.keys(clip), ['src', 'id', 'at', 'box', 'overrides']);
  assert.deepEqual(Object.keys(clip.box), ['x', 'y', 'w', 'r']);
  assert.deepEqual(Object.keys(clip.overrides[0]), ['at', 'text']);
  assert.equal(clip.id, 'a');
});

test('a page has no sound, but a speed: its clip takes no volume; a speed as a video or a sound clip does', () => {
  assert.match(problems(film({ src: 'scenes/a.html', volume: 0.5 })), /"scenes\/a.html": unrecognised field: volume/);
  assert.equal(problems(film({ src: 'scenes/a.html', speed: 2 })), '');
  assert.match(problems(film({ src: 'scenes/a.html', speed: 200 })), /speed has to be a number from 0.1 to 100/);
  assert.equal(problems(film({ src: 'a.mp4', volume: 0.5 })), '');
  assert.equal(problems(film({ src: 'c.mp3', volume: 0.5, speed: 2 })), '');
  assert.match(problems(film({ src: 'c.mp3', class: 'x' })), /unrecognised field: class/, 'a sound has no look');
});

test('a clip starts at 0 or later on the film', () => {
  assert.match(problems(film({ src: 'a.mp4', at: -3 })), /at has to be seconds from the film's start/);
  assert.equal(problems(film({ src: 'a.mp4', at: 0 })), '');
});

test('ids: missing ones are named after their source, duplicates refused', () => {
  const value = { stage: { w: 1, h: 1 }, tracks: [{ clips: [{ src: 'assets/audio/vo/line.m4a' }, { src: 'assets/audio/vo/line.m4a' }] }] };
  assert.deepEqual(parseFilm(value).tracks[0].clips.map((c) => c.id), ['line', 'line-2']);
  assert.match(problems({ stage: { w: 1, h: 1 }, tracks: [{ clips: [{ id: 'x', src: 'a.mp4' }, { id: 'x', src: 'b.mp4' }] }] }), /both have the id "x"/);
});

test('the value has only stage and tracks', () => {
  assert.match(readFilm({ tracks: [], subtitles: { language: 'en' } }).problems[0], /is a stage, its tracks and the keyframes its clips move by; there is nothing else: subtitles/);
  assert.throws(() => parseFilm({ stage: { w: 0, h: 1 }, tracks: [] }), /^Error: film\.html wants a picture size of positive whole numbers: <meta name="viewport"/);
  assert.deepEqual(parseFilm({ tracks: [] }).stage, { w: 1920, h: 1080 });
});

test('a place (its box) is checked', () => {
  assert.match(problems(film({ src: 'a.mp4', box: { w: 100 } })), /its place needs left and top/);
  assert.match(problems(film({ src: 'a.mp4', box: { x: 0, y: 0, w: 0 } })), /width has to be px above 0/);
  assert.match(problems(film({ src: 'c.mp3', box: { x: 0, y: 0 } })), /unrecognised field: box/);
  assert.equal(problems(film({ src: 'a.mp4', box: { x: -20, y: 30.5, h: 200, r: -15 } })), '');
});

test('caption paths round trip URL metacharacters exactly once, like clip paths', () => {
  for (const src of ['captions/cut #1.vtt', '100%? yes.vtt', 'literal%23.vtt', 'https://example.org/a.vtt?v=1']) {
    const text = filmHtml({ tracks: [{ clips: [], captions: { kind: 'captions', src } }] });
    const { doc, problems } = readFilmFile(text);
    assert.deepEqual(problems, []);
    assert.equal(doc.tracks[0].captions.src, src);
  }
});

test('clipSpan identifies a trim past the measured file end beyond the supported 50 ms allowance', () => {
  for (const src of ['a.mp4', 'b.wav']) {
    const clip = { id: 'cut$&', src };
    for (const time of [[0, 1.051], [1.5]]) {
      assert.throws(() => clipSpan({ ...clip, time }, 1), { filmTrimPastEndClip: clip.id });
    }
    assert.equal(clipSpan({ ...clip, time: [0, 1.001] }, 1).to, 1.001);
    assert.equal(clipSpan({ ...clip, time: [0, 2] }, undefined).to, 2);
    assert.throws(() => clipSpan({ ...clip, time: [0.75, 0.5] }, 1), (error) => !('filmTrimPastEndClip' in error));
    assert.throws(() => clipSpan({ ...clip, time: [2] }, undefined), (error) => !('filmTrimPastEndClip' in error));
  }
  assert.equal(clipSpan({ id: 'page', src: 'card.html', time: [0, 2] }, 1).to, 2);
});

test('clipSpan: trims, speed, stills and pages', () => {
  assert.deepEqual(clipSpan({ src: 'a.mp4', time: [2, 8], speed: 2 }, 10), { from: 2, to: 8, speed: 2, length: 3 });
  assert.deepEqual(clipSpan({ src: 'a.mp4' }, 10), { from: 0, to: 10, speed: 1, length: 10 });
  assert.deepEqual(clipSpan({ src: 'a.png', time: [1, 5] }, undefined), { from: 1, to: 5, speed: 1, length: 4 });
  assert.throws(() => clipSpan({ src: 'a.png', time: [4] }, undefined, 'w'), /a still has no length of its own/);
  assert.throws(() => clipSpan({ src: 'a.mp4', time: [2, 12] }, 10, 'w'), /#t=2,12 ends past the file's length of 10 s/);
  /* a trim to the end, written to the millisecond (65 frames at 30 fps): the file's end, not past it */
  assert.deepEqual(clipSpan({ src: 'a.mp4', time: [0, 2.167] }, 65 / 30), { from: 0, to: 2.167, speed: 1, length: 2.167, lastSeek: 65 / 30 - 0.0021 });
  assert.equal(clipSpan({ src: 'a.mp4', time: [2.167, 2.167] }, 65 / 30).length, 0);
  assert.equal(clipSpan({ src: 'a.mp4', time: [0, 2.168] }, 65 / 30).lastSeek, 65 / 30 - 0.0021);
  /* a length the timeline reads as 8.063 (whole milliseconds, rounded down), its end written 8.064: 0.8 ms past, the file's end */
  assert.equal(clipSpan({ src: 'a.mp4', time: [0, 8.064] }, 8.0632).to, 8.064);
  assert.equal(clipSpan({ src: 'a.mp4', time: [0, 8.064] }, 8.063991).to, 8.064);
  /* a page without a duration has no end: its #t= is its length, and without one it is said */
  assert.deepEqual(clipSpan({ src: 'p.html', time: [1, 5] }, undefined), { from: 1, to: 5, speed: 1, length: 4 });
  assert.throws(() => clipSpan({ src: 'p.html', time: [1] }, undefined, 'clip "p" (p.html)'), /clip "p" \(p\.html\): this page has no duration, so it has no end of its own/);
  assert.deepEqual(clipSpan({ src: 'p.html' }, 6), { from: 0, to: 6, speed: 1, length: 6 });
  /* a page may run past its end (it holds its last frame) */
  assert.equal(sourceAt({ from: 0, to: 9, speed: 1, length: 9 }, 8, { src: 'p.html' }, 6), 6 - 1e-3);
  /* at a speed, its seconds asked for that much faster: 2 s of the film are 4 of the page, from its in point */
  assert.deepEqual(clipSpan({ src: 'p.html', time: [1, 9], speed: 2 }, 6), { from: 1, to: 9, speed: 2, length: 4 });
  assert.equal(sourceAt({ from: 1, to: 9, speed: 2, length: 4 }, 1.5, { src: 'p.html' }, 6), 4);
  assert.equal(sourceAt({ from: 1, to: 9, speed: 2, length: 4 }, 3.5, { src: 'p.html' }, 6), 6 - 1e-3, 'past its end it holds');
  /* or goes round, when its clip says so: from its start again at its end, as often as the clip is long */
  const round = (/** @type {number} */ at, span = { from: 0, to: 20, speed: 1, length: 20 }) => sourceAt(span, at, { src: 'p.html', attrs: { 'data-openfilm-loop': '' } }, 6);
  assert.deepEqual([0, 5.5, 6, 7.5, 12, 19].map((at) => round(at)), [0, 5.5, 0, 1.5, 0, 1]);
  assert.equal(round(6 - 1e-9), 0, 'a sum a hair short of the end is the end');
  assert.equal(round(5.9995), 6 - 1e-3, 'its last millisecond is its last frame');
  assert.equal(round(3, { from: 1, to: 21, speed: 2, length: 10 }), 1, 'at a speed, from its in point');
  assert.equal(sourceAt({ from: 0, to: 9, speed: 1, length: 9 }, 8, { src: 'p.html', attrs: { 'data-openfilm-loop': '' } }, undefined), 8, 'a page without an end has none to go round at');
  assert.deepEqual(clipSpan({ src: 'parts/a/film.html', speed: 0.5 }, 3), { from: 0, to: 3, speed: 0.5, length: 6 }, 'a film in the film');
  /* a still has none */
  assert.deepEqual(clipSpan({ src: 'a.png', time: [0, 4], speed: 2 }, undefined), { from: 0, to: 4, speed: 1, length: 4 });
  assert.equal(sourceAt({ from: 2, to: 8, speed: 2, length: 3 }, 1.5, { src: 'a.mp4' }), 5);
  assert.deepEqual(['s/a.html', 'a.mp4', 'b.png', 'c.mp3', 'x.txt'].map(clipKind), ['page', 'video', 'still', 'sound', null]);
  /* Voice Memos' QuickTime Audio (iOS 26) and Core Audio's CAF are sounds too */
  assert.deepEqual(['memo.qta', 'take.caf', 'say.aifc'].map(clipKind), ['sound', 'sound', 'sound']);
});

test('a small difference between the edit and playable duration holds the last frame without moving the cut', () => {
  const native = 73.955011;
  const video = { id: 'episode-1', src: 'episode.mp4', time: [0, 73.967] };
  const span = clipSpan(video, native);
  assert.equal(span.length, 73.967);
  assert.equal(span.lastSeek, native - 0.0021);
  assert.equal(sourceAt(span, 50, video), 50);
  assert.ok(sourceAt(span, 73.966, video) < native);
  assert.ok(sourceAt(span, 0, { ...video, reverse: true }) < native);
  const slow = clipSpan({ ...video, time: [73.94, 73.967], speed: 0.1 }, native);
  assert.ok(Math.abs(slow.length - 0.27) < 1e-9);
  assert.ok(sourceAt(slow, 0.26, video) >= slow.from && sourceAt(slow, 0.26, video) < native);
  assert.deepEqual(video.time, [0, 73.967]);
  for (const src of ['a.mp4', 'a.wav']) {
    assert.equal(clipSpan({ src, time: [0, 1.05] }, 1).length, 1.05);
    assert.throws(() => clipSpan({ src, time: [0, 1.051] }, 1), /ends past/);
    assert.throws(() => clipSpan({ src, time: [1, 1.01] }, 1), /starts past/);
    assert.throws(() => clipSpan({ src, time: [1.001, 1.01] }, 1), /starts past/);
    assert.throws(() => clipSpan({ src, time: [1.1] }, 1), /starts past/);
  }
});

test('pictureRect: a video or still is its box; a page is fitted whole inside its box, centered', () => {
  const stage = { w: 1920, h: 1080 };
  const portrait = { w: 1080, h: 1920 };
  /* no box: a video or still is the stage (its CSS fits the picture in it); a page is its own size, the stage's when
     it says none */
  assert.deepEqual(pictureRect('video', portrait, stage), { x: 0, y: 0, w: 1920, h: 1080, r: 0 });
  assert.deepEqual(pictureRect('page', { w: 480, h: 320 }, stage), { x: 720, y: 380, w: 480, h: 320, r: 0 });
  assert.deepEqual(pictureRect('page', null, stage), { x: 0, y: 0, w: 1920, h: 1080, r: 0 });
  /* x and y only: its own size there */
  assert.deepEqual(pictureRect('page', { w: 480, h: 320 }, stage, { x: 200, y: 300 }), { x: 200, y: 300, w: 480, h: 320, r: 0 });
  assert.deepEqual(pictureRect('video', portrait, stage, { x: 10, y: 20 }), { x: 10, y: 20, w: 1080, h: 1920, r: 0 });
  /* one of w and h: the other follows the picture's proportions */
  assert.deepEqual(pictureRect('page', { w: 480, h: 320 }, stage, { x: 200, y: 300, w: 960 }), { x: 200, y: 300, w: 960, h: 640, r: 0 });
  assert.deepEqual(pictureRect('video', portrait, stage, { x: 0, y: 0, h: 960 }), { x: 0, y: 0, w: 540, h: 960, r: 0 });
  /* a box of another shape: a video is that box; a page is fitted whole inside it */
  assert.deepEqual(pictureRect('video', portrait, stage, { x: 100, y: 100, w: 1000, h: 960 }), { x: 100, y: 100, w: 1000, h: 960, r: 0 });
  assert.deepEqual(pictureRect('page', { w: 480, h: 320 }, stage, { x: 0, y: 0, w: 480, h: 480 }), { x: 0, y: 80, w: 480, h: 320, r: 0 });
  assert.deepEqual(pictureRect('still', { w: 100, h: 100 }, stage, { x: 10, y: 10, w: 200, h: 100, r: 30 }), { x: 10, y: 10, w: 200, h: 100, r: 30 });
});

/* ── fades: the clip's own entry in overrides ── */

test('fades: any clip takes them, as the overrides entry without at, read to the millisecond and written back alike', () => {
  const text = page([[
    `<video id="v" src="a.mp4#t=0,4" overrides='[{"fade":[0.5,0.25]}]'></video>`,
    `<audio id="s" src="b.mp3#t=1,3" overrides='[{"fade":[0.12345,0]}]'></audio>`,
    `<img id="i" src="c.png#t=0,2" overrides='[{"fade":[0,1]}]'>`,
    `<iframe id="p" src="t.html#t=0,3" overrides='[{"at":"#t","text":"Hi"},{"fade":[0.3,0.3]}]'></iframe>`,
  ]]);
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  const [v, s, i, p] = doc.tracks[0].clips;
  assert.deepEqual(v.overrides, [{ fade: [0.5, 0.25] }]);
  assert.deepEqual(s.overrides, [{ fade: [0.123, 0] }]);
  assert.deepEqual(clipFade(i), [0, 1]);
  assert.deepEqual(clipFade(p), [0.3, 0.3]);
  assert.equal(clipFade({ src: 'a.mp4' }), null);
  /* unchanged, the same text; changed, minimal JSON */
  assert.equal(filmHtml(value, text), text);
  value.tracks[0].clips[0].overrides = [{ fade: [1, 0] }];
  assert.ok(filmHtml(value, text).includes(`<video id="v" src="a.mp4#t=0,4" overrides='[{"fade":[1,0]}]'></video>`));
});

test('fades are checked: seconds 0 or more, one entry of the clip\'s own, in + out within its length; element entries stay a page\'s', () => {
  const v = (overrides, more = {}) => problems(film({ src: 'a.mp4', time: [0, 2], overrides, ...more }));
  assert.equal(v([{ fade: [1, 1] }]), '');
  assert.equal(v([{ fade: [0, 0] }]), '');
  assert.match(v([{ fade: [-1, 0] }]), /fade has to be \[in, out\]: seconds, 0 or more/);
  assert.match(v([{ fade: [1] }]), /fade has to be \[in, out\]/);
  assert.match(v([{ fade: [1, 0], style: { opacity: 0.5 } }]), /holds fade, volume, audio, voiceClean and audioRepair only: unrecognised field: style/);
  assert.equal(v([{ voiceClean: 0.35, fade: [0, 1], volume: [[0, 0.8]] }]), '');
  for (const voiceClean of [-1, 1.2, '0.4', null]) assert.match(v([{ voiceClean }]), /voiceClean must be a number/);
  assert.match(problems(film({ src: 'p.html', time: [0, 3], overrides: [{ at: '#t', voiceClean: 0.5 }] })), /unrecognised field: voiceClean/);
  assert.match(v([{ fade: [1.5, 1] }]), /fade \[1\.5, 1\] is longer than the clip \(2 s\)/);
  /* the length is on the film: at speed 2 a clip of 2 source seconds lasts 1 */
  assert.match(v([{ fade: [0.6, 0.6] }], { speed: 2 }), /longer than the clip \(1 s\)/);
  assert.match(v([{ fade: [0.1, 0] }, { fade: [0, 0.1] }]), /one entry of the clip's own/);
  assert.match(v([{ at: '#t', text: 'x' }]), /at names an element inside a web page; this clip is not one/);
  assert.match(problems(film({ src: 'p.html', time: [0, 3], overrides: [{ at: '#t', fade: [1, 0] }] })), /unrecognised field: fade/);
  /* a length the file does not say (a video to its end) is not checked here: the host fits the fades in */
  assert.equal(problems(film({ src: 'a.mp4', overrides: [{ fade: [30, 30] }] })), '');
  assert.match(said(page([[`<video src="a.mp4#t=0,1" overrides='[{"fade":[1,1]}]'></video>`]])), /^film\.html:8: fade \[1, 1\] is longer than the clip/);
});

test('a page clip keeps a change for every layer the person changed, however many its page has', () => {
  const many = Array.from({ length: 500 }, (_, i) => ({ at: `#d${i}`, t: [5, 5] }));
  assert.equal(problems(film({ src: 'birthday.html', overrides: many })), '');
  assert.match(problems(film({ src: 'birthday.html', overrides: { at: '#d0' } })), /overrides has to be a list\./);
});

test('fadeGain: a straight ramp in and out, fitted to the clip when longer than it', () => {
  assert.equal(fadeGain(0, 4, [1, 2]), 0);
  assert.equal(fadeGain(0.5, 4, [1, 2]), 0.5);
  assert.equal(fadeGain(1.5, 4, [1, 2]), 1);
  assert.equal(fadeGain(3, 4, [1, 2]), 0.5);
  assert.equal(fadeGain(4, 4, [1, 2]), 0);
  assert.equal(fadeGain(2, 4, null), 1);
  /* 3 + 3 in 2 s: each shortened to 1 s */
  assert.equal(fadeGain(0.5, 2, [3, 3]), 0.5);
  assert.equal(fadeGain(1, 2, [3, 3]), 1);
});

test('volume over time: a video\'s or a sound\'s own entry holds its points, to the millisecond and the ten-thousandth, written back alike', () => {
  const text = page([[
    `<audio id="bed" src="bed.mp3#t=2,12" overrides='[{"fade":[0.5,1],"volume":[[3,1],[4.0004,0.25],[8,0.123456],[9,1]]}]'></audio>`,
    `<video id="v" src="a.mp4#t=0,4" overrides='[{"volume":[[1,0]]}]'></video>`,
  ]]);
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  const [bed, v] = doc.tracks[0].clips;
  assert.deepEqual(bed.overrides, [{ fade: [0.5, 1], volume: [[3, 1], [4, 0.25], [8, 0.1235], [9, 1]] }]);
  assert.deepEqual(clipVolumeKeys(bed), [[3, 1], [4, 0.25], [8, 0.1235], [9, 1]]);
  assert.deepEqual(clipFade(bed), [0.5, 1], 'its fades are read as before');
  assert.deepEqual(clipVolumeKeys(v), [[1, 0]], 'a video without fades: its points alone');
  assert.equal(clipFade(v), null);
  assert.equal(clipVolumeKeys({ src: 'a.mp4' }), null);
  /* unchanged, the same text */
  assert.equal(filmHtml(value, text), text);
});

test('volume points are checked: [second, level] pairs in order of time, levels 0 or more; a still or a page has none', () => {
  const s = (volume) => problems(film({ src: 'b.mp3', time: [0, 10], overrides: [{ volume }] }));
  assert.equal(s([[0, 1], [2, 0.5]]), '');
  assert.equal(s([[20, 2]]), '', 'a point past the part it plays is kept: the line through its edges is its');
  assert.match(s([[2, 1], [1, 0.5]]), /volume's points go in order of time, each later than the one before \(2 s, then 1 s\)/);
  assert.match(s([[1, 1], [1, 0.5]]), /each later than the one before/);
  assert.match(s([[1, -0.5]]), /volume is its level over its time/);
  assert.match(s([[1]]), /volume is its level over its time/);
  assert.match(s([]), /from 1 to 1000 points/);
  assert.match(s(Array.from({ length: 1001 }, (_, i) => [i, 1])), /from 1 to 1000 points/);
  assert.match(problems(film({ src: 'c.png', time: [0, 2], overrides: [{ volume: [[0, 1]] }] })), /holds fade only: unrecognised field: volume/);
  assert.match(problems(film({ src: 'p.html', time: [0, 2], overrides: [{ volume: [[0, 1]] }] })), /holds fade only/);
  assert.match(problems(film({ src: 'a.mp4', time: [0, 2], overrides: [{}] })), /holds its fades, \{ "fade": \[in, out\] \}, its volume over its time/);
});

test('clipLevels: a clip\'s points at seconds into it on the film, from its file\'s seconds, at its speed, backwards when reversed', () => {
  const overrides = [{ volume: [[3, 1], [4, 0.25], [9, 1]] }];
  assert.deepEqual(clipLevels({ overrides }, { from: 2, to: 12, speed: 1 }), [[1, 1], [2, 0.25], [7, 1]]);
  /* twice as fast: a second of the file is half a second on the film */
  assert.deepEqual(clipLevels({ overrides }, { from: 2, to: 12, speed: 2 }), [[0.5, 1], [1, 0.25], [3.5, 1]]);
  /* reversed: its file's end first */
  assert.deepEqual(clipLevels({ overrides, reverse: true }, { from: 2, to: 12, speed: 1 }), [[3, 1], [8, 0.25], [9, 1]]);
  assert.equal(clipLevels({}, { from: 0, to: 1, speed: 1 }), null);
});

test('levelAt: the first point\'s level before it, the last one\'s after it, its cube root straight between two', () => {
  const line = [[1, 1], [2, 0.125], [4, 0.125]];
  assert.equal(levelAt(line, 0), 1);
  assert.equal(levelAt(line, 1), 1);
  /* half way from 1 to 1/8: the cube roots 1 and 1/2 meet at 3/4, a level of 27/64 */
  assert.equal(levelAt(line, 1.5), 27 / 64);
  assert.equal(levelAt(line, 3), 0.125);
  assert.equal(levelAt(line, 9), 0.125);
  /* down to silence: smooth, an eighth of the way at half way */
  assert.equal(levelAt([[0, 1], [1, 0]], 0.5), 0.125);
  assert.equal(levelAt([], 3), 1);
  assert.equal(levelAt(null, 3), 1);
});

test('volume points may name the curve of their stretch to the next: kept as a third, written back alike, linear\'s name dropped', () => {
  const text = page([[
    `<audio id="bed" src="bed.mp3#t=0,12" overrides='[{"volume":[[1,1,"ease-in"],[2.0004,0.25,"ease-in-out"],[4,0.5,"linear"],[6,1,"ease-out"]]}]'></audio>`,
  ]]);
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  const [bed] = doc.tracks[0].clips;
  assert.deepEqual(clipVolumeKeys(bed), [[1, 1, 'ease-in'], [2, 0.25, 'ease-in-out'], [4, 0.5], [6, 1, 'ease-out']]);
  assert.equal(filmHtml(value, text), text, 'unchanged, the same text');
  /* a curve set: written as the third of its point */
  value.tracks[0].clips[0].overrides = [{ volume: [[1, 1], [2, 0.25, 'ease-out'], [6, 1]] }];
  const written = filmHtml(value, text);
  assert.match(written, /"volume":\[\[1,1\],\[2,0\.25,"ease-out"\],\[6,1\]\]/);
  assert.deepEqual(clipVolumeKeys(readFilmFile(written).doc.tracks[0].clips[0]), [[1, 1], [2, 0.25, 'ease-out'], [6, 1]]);
});

test('a volume point\'s curve is checked: one of ease-in, ease-out, ease-in-out (or linear), as its third', () => {
  const s = (volume) => problems(film({ src: 'b.mp3', time: [0, 10], overrides: [{ volume }] }));
  assert.equal(s([[0, 1, 'ease-in'], [2, 0.5, 'ease-out'], [3, 1, 'ease-in-out'], [4, 1, 'linear']]), '');
  assert.match(s([[0, 1, 'hold'], [2, 0.5]]), /a point may name the curve to the next as a third: "ease-in", "ease-out", "ease-in-out" \(none: linear\)/);
  assert.match(s([[0, 1, 'cubic-bezier(0.1, 0.7, 1, 0.1)'], [2, 0.5]]), /the curve to the next/);
  assert.match(s([[0, 1, 2], [2, 0.5]]), /volume is its level over its time/);
  assert.match(s([[0, 1, 'ease-in', 'x'], [2, 0.5]]), /volume is its level over its time/);
  assert.equal(clipVolumeKeys({ overrides: [{ volume: [[0, 1, 'hold']] }] }), null, 'a curve it does not know: no points read');
});

test('levelAt: a stretch with a curve goes its cube root from one level to the next as that easing goes', () => {
  const half = (ease) => levelAt([[0, 1, ease], [1, 0.125]], 0.5);
  /* linear: 27/64, as before */
  assert.equal(half(undefined), 27 / 64);
  assert.equal(half('linear'), 27 / 64);
  /* ease-in starts slow (louder half way), ease-out ends slow (quieter), ease-in-out is half way at half way */
  const cube = (k) => (1 - 0.5 * k) ** 3;
  assert.ok(Math.abs(half('ease-in') - cube(eased('ease-in', 0.5))) < 1e-12);
  assert.ok(half('ease-in') > 27 / 64 && half('ease-out') < 27 / 64, `${half('ease-in')} ${half('ease-out')}`);
  assert.ok(Math.abs(half('ease-in-out') - 27 / 64) < 1e-9);
  /* the ends are the points' own; a curve on a last point says nothing */
  for (const ease of ['ease-in', 'ease-out', 'ease-in-out']) {
    assert.equal(levelAt([[0, 1, ease], [1, 0.125]], 0), 1);
    assert.equal(levelAt([[0, 1, ease], [1, 0.125]], 1), 0.125);
    assert.equal(levelAt([[0, 1], [1, 0.125, ease]], 3), 0.125);
  }
  /* the curve belongs to the stretch after its point only */
  assert.equal(levelAt([[0, 1], [1, 0.125, 'ease-in'], [2, 1]], 0.5), 27 / 64);
});

test('clipLevels: each point\'s curve goes with it; reversed, each stretch is heard backwards, its curve the one of the stretch it plays, turned', () => {
  const overrides = [{ volume: [[3, 1, 'ease-in'], [4, 0.25, 'ease-in-out'], [6, 0.5, 'ease-out'], [9, 1]] }];
  assert.deepEqual(clipLevels({ overrides }, { from: 2, to: 12, speed: 2 }), [[0.5, 1, 'ease-in'], [1, 0.25, 'ease-in-out'], [2, 0.5, 'ease-out'], [3.5, 1]]);
  const back = clipLevels({ overrides, reverse: true }, { from: 2, to: 12, speed: 1 });
  assert.deepEqual(back, [[3, 1, 'ease-in'], [6, 0.5, 'ease-in-out'], [8, 0.25, 'ease-out'], [9, 1]]);
  /* heard backwards: the level at a moment of the film is the file's at the second it plays */
  const file = clipVolumeKeys({ overrides });
  for (const t of [3.4, 4.5, 7, 8.3, 8.9]) assert.ok(Math.abs(levelAt(back, t) - levelAt(file, 12 - t)) < 1e-6, `at ${t}`);
});

test('a page\'s size is the px it is laid out at: read from size="WxH", written back as it was, a page\'s alone', () => {
  const text = page([['<iframe id="title" src="title.html#t=0,3" size="1920x1080" style="left: 0px; top: 416px; width: 1080px; height: 608px"></iframe>']]);
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  assert.deepEqual(doc.tracks[0].clips[0].size, { w: 1920, h: 1080 });
  assert.equal(filmHtml(value, text), text);
  value.tracks[0].clips[0].size = { w: 1280, h: 720 };
  assert.match(filmHtml(value, text), /<iframe id="title" src="title.html#t=0,3" size="1280x720" style=/);
  assert.match(said(page([['<iframe src="t.html#t=0,3" size="wide"></iframe>']])), /size="1920x1080"/);
  assert.match(said(page([['<video src="a.mp4" size="1920x1080"></video>']])), /a file has its own size/);
  assert.match(problems(film({ src: 't.html', id: 't', time: [0, 3], size: { w: 0, h: 1080 } })), /size is the px/);
  assert.match(problems(film({ src: 't.html', id: 't', time: [0, 3], size: { w: 17000, h: 1080 } })), /up to 16384/);
  assert.equal(problems(film({ src: 't.html', id: 't', time: [0, 3], size: { w: 10800, h: 1080 } })), '', 'a wall of screens (#723)');
});

test('soundRole: the nearest folder named for a role decides, then the name, else a voice', () => {
  assert.equal(soundRole('assets/audio/sfx/pop.wav'), 'sfx');
  assert.equal(soundRole('assets/sfx/pop.wav'), 'sfx');
  assert.equal(soundRole('assets/music/bed.mp3'), 'music');
  assert.equal(soundRole('assets/vo/vo1.wav'), 'voice');
  assert.equal(soundRole('assets/sfx/vo/line.wav'), 'voice');
  assert.equal(soundRole('assets/audio/whoosh.wav'), 'sfx');
  assert.equal(soundRole('assets/audio/bed.mp3'), 'music');
  assert.equal(soundRole('assets/audio/pop.wav'), 'voice');
  /* one of the Library's says what it is, whatever the rest of its name says */
  assert.equal(soundRole('assets/community-music-morning-v1-1a2b.mp3'), 'music');
  assert.equal(soundRole('assets/community-sound-music-box-v1-1a2b.mp3'), 'sfx');
  assert.equal(soundRole('assets/effective/line.wav'), 'voice');
});

test('a clip named after its file has no dashes at its ends, however many there are', () => {
  assert.equal(clipIdFor('assets/--intro--.mp4', []), 'intro');
  assert.equal(clipIdFor('assets/片头.mp4', ['片头']), '片头-2');
  assert.equal(clipIdFor(`a${'-'.repeat(200_000)}b`, []), `a${'-'.repeat(200_000)}b`);
  assert.equal(clipIdFor('----.mp4', []), 'clip');
});

test('an override\'s style takes CSS properties in camelCase and custom properties as CSS names them', () => {
  const page = (style) => film({ src: 't.html', overrides: [{ at: ':root', style }] });
  assert.equal(problems(page({ color: '#fff', '--accent': '#ff5746', '--bar_width2': '640px', '--n': 3 })), '');
  for (const bad of [{ 'font-size': '12px' }, { '-x': '1' }, { '--': '1' }, { '--a b': '1' }, { [`--${'x'.repeat(61)}`]: '1' }]) {
    assert.match(problems(page(bad)), /style has to be at most 24 properties, camelCase or custom/, JSON.stringify(bad));
  }
});

test('an attribute holding JSON (Studio\'s data-props) is written in single quotes, as overrides are, and read back as it was', () => {
  const list = JSON.stringify([{ name: 'It\'s "new" & <bold>', type: 'text', at: 'h1' }]);
  const html = filmHtml(film({ src: 'a.html', id: 'a', attrs: { 'data-props': list, 'data-link': 'a' } }));
  assert.match(html, /data-props='\[\{"name":"It&#39;s \\"new\\" &amp; <bold>","type":"text","at":"h1"\}\]' data-link="a"/);
  const back = readFilmFile(html);
  assert.deepEqual(back.problems, []);
  assert.equal(back.value.tracks[0].clips[0].attrs['data-props'], list);
});

test('a video clip\'s LUTs are its style\'s --of-lut url()s, in order, as written; another clip has none', () => {
  const html = filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'v', src: 'a.mov', at: 0, time: [0, 1], style: '--of-lut: url(looks/log.cube) url("looks/warm look.cube"); opacity: 0.5' },
    { id: 'p', src: 'b.png', at: 1, time: [0, 1], style: '--of-lut: url(looks/log.cube)' },
    { id: 'w', src: 'c.mp4', at: 2, time: [0, 1] },
  ] }] });
  const { doc, problems } = readFilmFile(html);
  assert.deepEqual(problems, []);
  assert.deepEqual(doc?.tracks[0].clips.map(lutsOf), [['looks/log.cube', 'looks/warm look.cube'], [], []]);
  assert.deepEqual(lutsOf({ src: 'a.mov', style: "--of-lut: url( 'a.cube' )   url(b.cube); --of-lut: url(c.cube)" }), ['c.cube'], 'the last one written');
  assert.deepEqual(lutsOf({ src: 'a.mov', style: '--of-lut: none' }), []);
});

test('each problem names the line it is on, however far into a long film', () => {
  const clips = Array.from({ length: 600 }, (_, i) => `<video src="a.mp4#t=${i},${i + 1}" at="${i}"></video>`);
  const text = page([clips, ['<p>a stray line</p>', '<video src="b.mp4#t=0,1" at="600"><source src="b.mp4"></video>']]);
  const lines = text.split('\n');
  const line = (needle) => lines.findIndex((l) => l.includes(needle)) + 1;
  const start = performance.now();
  const found = readFilmFile(text).problems;
  assert.ok(performance.now() - start < 2000, 'read in a moment, not counted from the start for each clip');
  assert.match(found.find((p) => p.includes('<p> in a track')) ?? '', new RegExp(`^film\\.html:${line('<p>a stray')}: `));
  assert.match(found.find((p) => p.includes('holds nothing')) ?? '', new RegExp(`^film\\.html:${line('<source')}: `));
});

test('soundOnly: a video file probing found a sound and no picture in (a song kept as an .mp4); not a sound file, nor a video not probed', () => {
  assert.equal(soundOnly('assets/song.mp4', { duration: 30, audio: true }), true, "Studio's probe: no width");
  assert.equal(soundOnly('assets/song.mp4', { duration: 30, w: 0, h: 0, audio: true }), true, "the host's: a size of 0");
  assert.equal(soundOnly('assets/shot.mp4', { width: 1920, height: 1080, audio: true }), false);
  assert.equal(soundOnly('assets/shot.mp4', { w: 1920, h: 1080, audio: true }), false);
  assert.equal(soundOnly('assets/silent.mp4', { duration: 3, audio: false }), false, 'nothing to hear: not a sound either');
  assert.equal(soundOnly('assets/song.mp4', null), false, 'not probed');
  assert.equal(soundOnly('assets/song.mp4', { duration: 30 }), false, 'whether it has a sound not said');
  assert.equal(soundOnly('assets/bed.mp3', { duration: 30, audio: true }), false, 'a sound file is a sound already');
  assert.equal(soundOnly('assets/a.png', { audio: true }), false);
});

test('a sound names which of its file\'s sounds it plays by #track=, as Media Fragments name a track; the first is not written', () => {
  const { doc, problems: found } = readFilmFile(page([
    ['<video id="rec" src="assets/rec.mp4#t=2,8" data-link="rec"></video>'],
    ['<audio id="mic" src="assets/rec.mp4#t=2,8&amp;track=2" data-link="rec"></audio>'],
    /* in either order, & written plainly too */
    ['<audio id="pc" src="assets/rec.mp4#track=3&t=2,8" data-link="rec"></audio>'],
    ['<audio id="whole" src="assets/rec.mp4#track=2" at="9"></audio>', '<audio id="first" src="assets/rec.mp4#track=1" at="20"></audio>'],
  ]));
  assert.deepEqual(found, []);
  const clips = doc.tracks.flatMap((t) => t.clips);
  assert.deepEqual(clips.map((c) => [c.id, c.stream ?? 1, c.time ?? null]), [['rec', 1, [2, 8]], ['mic', 2, [2, 8]], ['pc', 3, [2, 8]], ['whole', 2, null], ['first', 1, null]]);
  assert.equal(kindOf(clips[1]), 'sound');
  /* written back: the part first, then which sound, joined by & (escaped in the attribute); the first sound as no fragment */
  const written = filmHtml(doc);
  assert.match(written, /<audio id="mic" src="assets\/rec\.mp4#t=2,8&amp;track=2"/);
  assert.match(written, /<audio id="whole" src="assets\/rec\.mp4#track=2" at="9">/);
  assert.match(written, /<audio id="first" src="assets\/rec\.mp4" at="20">/);
  assert.deepEqual(readFilmFile(written).doc, doc, 'it reads back the same');
});

test('#track= is a sound\'s: a video\'s own sound is its file\'s first, and a track is a number from 1', () => {
  assert.match(said(page([['<video src="assets/rec.mp4#track=2"></video>']])), /a video's own sound is its file's first: another of its sounds is a clip of its own, <audio src="assets\/rec\.mp4#track=2">/);
  assert.match(said(page([['<img src="a.png#t=0,2&track=2">']])), /a still's own sound is its file's first/);
  assert.match(said(page([['<audio src="assets/rec.mp4#track=0"></audio>']])), /by its number from 1 to 64/);
  assert.match(said(page([['<audio src="assets/rec.mp4#track=mic"></audio>']])), /"track=mic" is not that/);
  assert.match(said(page([['<audio src="assets/rec.mp4#track=2&track=3"></audio>']])), /is not that/);
  assert.match(said(page([['<audio src="assets/rec.mp4#t=1,2&xywh=0,0,1,1"></audio>']])), /is not that/);
  assert.match(problems(film({ src: 'a.mp4', sound: true, stream: 1.5 })), /stream is which of its file's sounds it plays, a whole number from 1 to 64/);
  assert.match(problems(film({ src: 'a.mp4', stream: 2 })), /unrecognised field: stream/);
  assert.deepEqual(readFilm(film({ src: 'a.mp4', id: 'a', sound: true, stream: 1 })).doc.tracks[0].clips[0], { src: 'a.mp4', id: 'a', sound: true }, 'the first sound is no stream');
});


test('a timed grade round trips even in films with an implicit head, leaving their shot styles intact', () => {
  const layer = { id: 'warm', startMs: 10, endMs: 4000, steps: [{ id: 's', key: 'temperature', value: 60, origin: 'user' }] };
  for (const body of ['', '<body>']) {
    const text = `<meta name="viewport" content="width=320,height=180">${body}<section><video id="g" style="--of-lut: url(looks/shot-g.ctf)" src="take.mp4#t=0,4"></video></section>${body ? '</body>' : ''}`;
    const original = readFilmFile(text).value;
    const next = { ...original, colorLayers: [layer] };
    const updated = filmHtml(next, text);
    assert.deepEqual(readFilmFile(updated).problems, []);
    assert.deepEqual(readFilmFile(updated).value, next);
    assert.deepEqual(readFilmFile(filmHtml(original, updated)).value, original);
    assert.ok(readFilm({ ...original, colorLayers: [layer, layer] }).problems.length);
    assert.ok(readFilm({ ...original, colorLayers: [{ ...layer, steps: [...layer.steps, ...layer.steps] }] }).problems.length);
    assert.ok(readFilm({ ...original, colorLayers: [{ ...layer, steps: [{ ...layer.steps[0], key: 'unsupported' }] }] }).problems.length);
  }
});

test('a millisecond-authored trim leaves the exact following display sample clear', () => {
  const clip = { src: 'camera.mp4', at: 0.1, time: [1.4, 1.5] };
  assert.equal(clipEnd(clip, clip.time[1] - clip.time[0]), 0.2);
  const subframe = { ...clip, at: 0.100004 };
  assert.equal(clipEnd(subframe, 0.1), subframe.at + 0.1);
  assert.equal(clipEnd(clip, 0.0575), clip.at + 0.0575);
  assert.equal(clipEnd({ ...clip, speed: 2 }, 0.05), clip.at + 0.05);
});

test('explicit physical media fragments survive read, save and another edit; retain neighbouring and non-media millisecond times', () => {
  const parse = (tag, ext, start) => readFilmFile(`<meta name="viewport" content="width=320,height=180"><body><section><${tag} id="g" at="0.123456" src="take.${ext}#t=${start},3"></${tag}></section></body>`).value;
  for (const [tag, ext] of [['video', 'mp4'], ['audio', 'wav']]) {
    for (const [token, expected] of [
      ['1.933333333', 116 / 60], ['1.9333333333333333', 116 / 60], ['1.933', 1.933],
      ['1.933000000', 1.933], ['1.933333332', 1.933], ['1.933333334', 1.933],
      ['1.93328', 1.933], ['1.501499', 1.501], ['0.041708333', 1001 / 24000],
    ]) {
      const film = parse(tag, ext, token);
      const clip = film.tracks[0].clips[0];
      assert.equal(clip.time[0], expected, token);
      assert.equal(clip.at, 0.123);
      clip.id = 'renamed';
      assert.equal(readFilmFile(filmHtml(film)).value.tracks[0].clips[0].time[0], expected);
    }
  }
  assert.match(clipTag({id:'v',src:'take.mp4',time:[1.0025,3]}), /#t=1\.002,3/);
  assert.equal(parse('iframe', 'html', '1.933333333').tracks[0].clips[0].time[0], 1.933);
});

test('Mac marked decimal edits have one active picture at each cut', { skip: process.platform !== 'darwin' }, () => {
  for (const fps of [24, 30, 60, 30000 / 1001]) {
    for (const seconds of [t => t.toFixed(9), t => t.toFixed(10), t => String(Math.floor(t * 1e10) / 1e10)]) {
      const clips = [0, 2, 1, 2].map((id, i) => '<video id="c' + i + '" data-openfilm-frame-cut="' + fps +
        '" at="' + seconds(i / fps) + '" src="source.mov#t=' + seconds(id / fps) + ',' + seconds((id + 1) / fps) + '"></video>');
      const html = page([clips]);
      const { doc, value, problems } = readFilmFile(html);
      assert.deepEqual(problems, []);
      const rows = doc.tracks[0].clips;
      for (let i = 0; i < rows.length; i++) {
        const t = i / fps;
        const active = rows.filter(c => t >= c.at && t < clipEnd(c, clipSpan(c, 5).length));
        assert.deepEqual(active.map(c => c.id), ['c' + i]);
        assert.equal(active[0].time[0], [0, 2, 1, 2][i] / fps);
      }
      assert.equal(filmHtml(value, html), html);
    }
  }
});

test('Mac marked decimal zero keeps the source origin and still rejects malformed fragments', { skip: process.platform !== 'darwin' }, () => {
  const parse = (s, marker = 'data-openfilm-frame-cut="30"') =>
    readFilmFile(page([['<video id="v" src="source.mov#t=' + s + ',1" ' + marker + '></video>']]));
  assert.ok(parse('0E-10', 'data-openfilm-frame-cut="30" data-openfilm-frame-cut="0"').problems.length);
  assert.ok(parse('0E-10', 'data-openfilm-frame-cut="0" data-openfilm-frame-cut="30"').doc);
  for (const s of ['0E-10', '0e-8', '0.00E-4']) assert.equal(parse(s).doc.tracks[0].clips[0].time[0], 0);
  for (const s of ['-0E-10', '1E-999', '0E-', '0E-2s', 'NaN', '0E-10/2']) assert.ok(parse(s).problems.length);
  for (const m of ['', 'data-openfilm-frame-cut="0"', 'data-openfilm-frame-cut="999"']) assert.ok(parse('0E-10', m).problems.length);
});

test('Mac marked decimal edits preserve intentional offsets, tiny spans and other clocks', { skip: process.platform !== 'darwin' }, () => {
  const read = (at, time, fps = 30) => parseFilm(film({ id: 'c', src: 'v.mp4', at, time,
    attrs: { 'data-openfilm-frame-cut': String(fps) } })).tracks[0].clips[0];
  for (const v of [0.066, 0.067, 0.0666666665, 0.0666666671, 0.06666666668, 1e-10]) {
    const row = read(v, [v, 2]);
    assert.equal(row.at, v);
    assert.equal(row.time[0], v);
  }
  const tiny = [0.0666666666, 0.0666666667];
  assert.deepEqual(read(0, tiny).time, tiny);
  assert.equal(read(0.0666666667, [0, 1], 24).at, 0.0666666667);
  assert.equal(parseFilm(film({ id: 'v', src: 'v.mp4', at: 0.0666666667, time: [0, 1] })).tracks[0].clips[0].at, 0.067);
});

test('Mac marked decimal audio and picture share the same grid without rewriting the edit', { skip: process.platform !== 'darwin' }, () => {
  const time = Object.freeze([0.0333333333, 0.0666666667]);
  for (const src of ['v.mp4', 'a.wav']) {
    const original = Object.freeze({ id: 'c', src, time, at: 0.0666666667, attrs: { 'data-openfilm-frame-cut': '30' } });
    const row = parseFilm(film(original)).tracks[0].clips[0];
    assert.deepEqual(row.time, [1 / 30, 2 / 30]);
    assert.equal(row.at, 2 / 30);
    assert.equal(original.at, 0.0666666667);
    assert.equal(original.time, time);
  }
});

test('which ways a picture is turned over, and what the stage behind it is filled with', () => {
  assert.deepEqual(flipWays('x'), { x: true, y: false });
  assert.deepEqual(flipWays(' y  x '), { x: true, y: true });
  for (const none of ['none', '', undefined, 'z']) assert.equal(flipWays(none), null, String(none));
  assert.deepEqual(flipOf('opacity: 0.5; --of-flip: y'), { x: false, y: true });
  assert.equal(flipOf('opacity: 0.5'), null);
  assert.deepEqual(stageFill('blur'), { blur: 50 });
  assert.deepEqual(stageFill('blur 80'), { blur: 80 });
  assert.deepEqual(stageFill('blur 900'), { blur: 100 });
  assert.deepEqual(stageFill('#ff8800'), { color: '#ff8800' });
  for (const none of ['none', '', undefined]) assert.equal(stageFill(none), null, String(none));
});
