import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { tellWrites } from 'openfilm/kernel/server/atomic';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { copyTimeline } from './timeline-copy.mjs';
import { listTimelines, TIMELINES_MAX } from './timelines.mjs';
import { createExports } from './exports.mjs';

const stage = { w: 320, h: 180 };
const film = (clips = []) => filmHtml({ stage, tracks: [{ clips }] });
const put = (dir, path, data) => {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
};
const text = (...paths) => readFileSync(join(...paths), 'utf8');
function pair(t) {
  const home = mkdtempSync(join(tmpdir(), 'of-copy-time-'));
  const source = join(home, 'Source'), target = join(home, 'Target');
  t.after(() => rmSync(home, { recursive: true, force: true }));
  put(source, 'film.html', film());
  put(target, 'film.html', film());
  return { source, target, home };
}

test('a second project keeps independent media, nested pages and editable state after the source moves', async t => {
  const { source, target, home } = pair(t);
  const main = filmHtml({ stage, tracks: [
    { clips: [{ id: 'a', src: "assets/director's #1.mp4", time: [1.1, 2.8], style: '--of-lut: url("looks/gold.cube"); --of-beauty-slim: 0.3;' }] },
    { captions: { kind: 'captions', src: 'captions/en.vtt' }, clips: [] },
    { clips: [{ id: 'intro', src: 'timelines/Intro/film.html', time: [0, 1] }] },
  ] }).replace('</head>', '<link rel="stylesheet" href="styles/title.css">\n</head>');
  put(source, 'film.html', main);
  put(source, 'styles/title.css', '@font-face {font-family:F;src:url(../fonts/font.woff2)}');
  put(source, 'fonts/font.woff2', 'font');
  put(source, "assets/director's #1.mp4", 'source video');
  put(source, "assets/director's #1.zh.vtt", 'transcript');
  put(source, 'looks/gold.cube', 'grade');
  put(source, 'captions/en.vtt', 'WEBVTT\n');
  put(source, 'timelines/Intro/film.html', film([{ id: 'title', src: '../../pages/title.html', time: [0, 1] }]));
  put(source, 'pages/title.html', '<img src="../assets/background.png">');
  put(source, 'assets/background.png', 'title background');
  put(source, 'assets/other.png', 'unrelated');
  put(source, '.openfilm/id', 'never copy');
  put(source, '.openfilm/chat/secret.json', 'never copy');
  for (const state of ['markers', 'settings', 'subtitles']) put(source, '.openfilm/' + state + '.json', JSON.stringify({ state }));
  put(target, "assets/director's #1.mp4", 'target video');
  const first = await copyTimeline(target, source, '', 'A cut');
  const second = await copyTimeline(target, source, '', 'A cut');
  assert.notEqual(first, second);
  assert.equal(text(source, 'film.html'), main);
  renameSync(source, join(home, 'Moved'));
  assert.deepEqual((await listTimelines(target)).map(t => t.name), ['', 'A cut', 'A cut (2)']);
  assert.equal(text(target, 'film.html'), film());
  assert.equal(text(target, "assets/director's #1.mp4"), 'target video');
  const paths = new Set();
  for (const folder of [first, second]) {
    const dir = join(target, folder);
    const { value } = readFilmFile(text(dir, 'film.html'));
    const clip = value.tracks[0].clips[0];
    const path = resolve(dir, clip.src);
    paths.add(path);
    const media = dirname(dirname(path));
    assert.equal(dirname(media), join(target, 'assets'));
    assert.equal(text(path), 'source video');
    assert.deepEqual(clip.time, [1.1, 2.8]);
    assert.ok(clip.style.includes('--of-beauty-slim: 0.3'));
    assert.ok(clip.style.includes(clip.src.split('/assets/director')[0] + '/looks/gold.cube'));
    assert.equal(text(media, 'looks/gold.cube'), 'grade');
    assert.equal(text(media, "assets/director's #1.zh.vtt"), 'transcript');
    assert.equal(text(media, 'fonts/font.woff2'), 'font');
    assert.equal(text(dir, value.tracks[1].captions.src), 'WEBVTT\n');
    assert.equal(text(dir, value.tracks[2].clips[0].src), film([{ id: 'title', src: '../../pages/title.html', time: [0, 1] }]));
    assert.equal(text(media, 'assets/background.png'), 'title background');
    assert.equal(existsSync(join(media, 'assets/other.png')), false);
    assert.equal(existsSync(join(media, '.openfilm')), false);
    assert.deepEqual(readdirSync(join(dir, '.openfilm')).sort(), ['markers.json', 'settings.json', 'subtitles.json']);
    for (const state of ['markers', 'settings', 'subtitles'])
      assert.deepEqual(JSON.parse(text(dir, '.openfilm/' + state + '.json')), { state });
  }
  assert.equal(paths.size, 2);
});

test('missing media, an unsafe folder, a full project or a failed copy never replaces a timeline', async t => {
  const { source, target } = pair(t);
  put(source, 'film.html', film([{ id: 'lost', src: 'assets/lost.png', time: [0, 1] }]));
  put(target, '.openfilm/timelines.json', '{"main":"Keep"}');
  await assert.rejects(copyTimeline(target, source, '', 'Lost'), /lost.png/);
  for (const from of ['timelines/..', 'timelines/../Other', '/tmp', 'assets']) await assert.rejects(copyTimeline(target, source, from, 'Bad'));
  await assert.rejects(copyTimeline(target, target, '', 'Same'), /different project/);
  assert.deepEqual(readdirSync(target).sort(), ['.openfilm', 'film.html']);
  for (let i = 1; i < TIMELINES_MAX; i++) put(target, 'timelines/' + i + '/film.html', film());
  await assert.rejects(copyTimeline(target, source, '', 'Full'), { status: 409 });
  assert.equal(text(target, '.openfilm/timelines.json'), '{"main":"Keep"}');
  assert.deepEqual(readdirSync(join(target, '.openfilm')), ['timelines.json']);
});

test('a full disk at the final index write rolls back only the new media and tab', async t => {
  const { source, target } = pair(t);
  put(source, 'film.html', film([{ id: 'shot', src: 'assets/frame.png', time: [0, 1] }]));
  put(source, 'assets/frame.png', 'new');
  put(target, 'assets/frame.png', 'existing');
  put(target, 'timelines/Keep/film.html', film());
  put(target, '.openfilm/timelines.json', '{"order":["timelines/Keep",""]}');
  tellWrites({
    wants: path => path.endsWith('timelines.json'),
    wrote: () => { throw Object.assign(new Error('Disk full'), { code: 'ENOSPC' }); },
  });
  try {
    await assert.rejects(copyTimeline(target, source, '', 'New'), /disk space/);
  } finally { tellWrites(null); }
  assert.deepEqual(readdirSync(join(target, '.openfilm')), ['timelines.json']);
  assert.deepEqual(readdirSync(join(target, 'timelines')), ['Keep']);
  assert.deepEqual(readdirSync(join(target, 'assets')), ['frame.png']);
  assert.equal(text(target, 'assets/frame.png'), 'existing');
  assert.equal(text(target, '.openfilm/timelines.json'), '{"order":["timelines/Keep",""]}');
  assert.equal(await copyTimeline(target, source, '', 'New'), 'timelines/New');
});

test('no imported file may follow a link out of the destination project', async t => {
  const { source, target, home } = pair(t);
  const elsewhere = join(home, 'Unrelated');
  mkdirSync(elsewhere);
  for (const part of ['assets', 'timelines', '.openfilm']) {
    symlinkSync(elsewhere, join(target, part), 'junction');
    await assert.rejects(copyTimeline(target, source, '', 'Unsafe'), /Cannot copy/);
    rmSync(join(target, part));
  }
  assert.deepEqual(readdirSync(elsewhere), []);
});

test('a sub-timeline still renders its local and shared media after removing the source project', {
  timeout: 120000, skip: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0 && 'no ffmpeg',
}, async t => {
  const { source, target, home } = pair(t);
  process.env.OPENFILM_HOME = join(home, 'home');
  process.env.OPENFILM_EXPORTS = join(home, 'exports');
  const folder = "timelines/Short #1's";
  put(source, 'film.html', film([{ id: 'missing', src: 'other.mp4' }]));
  put(source, 'timelines/Outro/film.html', film([{ id: 'nested', src: '../../assets/red.mp4', time: [0, .5] }]));
  put(source, folder + '/film.html', film([
    { id: 'red', src: '../../assets/red.mp4', time: [0, .5] },
    { id: 'blue', src: 'blue.mp4', at: .5, time: [0, .5] },
    { id: 'outro', src: '../Outro/film.html', at: 1, time: [0, .5] },
  ]));
  mkdirSync(join(source, 'assets'));
  for (const [color, file] of [['red', 'assets/red.mp4'], ['blue', folder + '/blue.mp4']]) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=${color}:size=320x180:duration=1:rate=24`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(source, file)]);
  }
  const made = await copyTimeline(target, source, folder, 'Transferred');
  rmSync(source, { recursive: true });
  const queue = createExports();
  t.after(() => queue.stopAll());
  const job = queue.start({ id: 'copy', name: 'Transferred', path: join(target, made) }, { kind: 'video', fps: 24, audio: false, hardware: false });
  let result;
  do {
    await new Promise(done => setTimeout(done, 50));
    result = queue.list('copy').find(item => item.id === job.id);
  } while (['waiting', 'running'].includes(result.status));
  assert.equal(result.status, 'done', result.error);
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', result.out, '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.equal(rgb.length, 36 * 3);
  assert.ok(rgb[0] > 180 && rgb[2] < 30, 'shared footage');
  assert.ok(rgb[18 * 3] < 30 && rgb[18 * 3 + 2] > 180, 'local footage');
  assert.ok(rgb.at(-3) > 180 && rgb.at(-1) < 30, 'the nested timeline');
});

test('copy only moves resource references, preserving titles, track metadata and comments verbatim', async t => {
  const { source, target } = pair(t);
  const title = '<title>Demo url(logo.png) and @import "note"</title>';
  const comment = '<!-- src="ignored.png" url(another.png) -->';
  const attrs = `title="CSS url(logo.png)" data-note="url(my-art) src='not-a-file'" aria-label="@import 'words'"`;
  const css = `<style>@import 'base.css'; /* url(ignored.png) */ .a { background: url( "cover.png" ) }</style>`;
  const doc = film([{ id: 'shot', src: 'assets/sample.mp4', time: [0, 1] }])
    .replace('</head>', title + css + '</head>')
    .replace('<section', comment + '<section ' + attrs);
  put(source, 'film.html', doc);
  put(source, 'assets/sample.mp4', 'sample');
  put(source, 'base.css', '.a {}');
  put(source, 'cover.png', 'cover');
  const folder = await copyTimeline(target, source, '', 'Copy');
  const moved = text(target, folder, 'film.html');
  const track = readFilmFile(moved).value.tracks[0];
  assert.deepEqual(track.attrs, readFilmFile(doc).value.tracks[0].attrs);
  const prefix = track.clips[0].src.split('assets/sample.mp4')[0];
  assert.match(prefix, /^\.\.\/\.\.\/assets\/timeline-[a-f0-9]+\/$/);
  assert.equal(moved, doc.replace('assets/sample.mp4', prefix + 'assets/sample.mp4')
    .replace('base.css', prefix + 'base.css').replace('cover.png', prefix + 'cover.png'));
  assert.equal(text(target, folder, prefix, 'cover.png'), 'cover');
});

test('page override URLs stay relative to the copied page while inline clip styles follow the film', async t => {
  const { source, target } = pair(t);
  const overrides = [{ at: '.title', style: { content: 'url(../art/page.png)' } }];
  const doc = film([
    { id: 'card', src: 'pages/card.html', time: [0, 1], overrides },
    { id: 'video', src: 'video.mp4', at: 1, time: [0, 1], style: '--of-lut: url("grade.cube");' },
  ]);
  put(source, 'film.html', doc);
  put(source, 'pages/card.html', '<div class="title"></div>');
  put(source, 'art/page.png', 'logo');
  put(source, 'video.mp4', 'sample');
  put(source, 'grade.cube', 'grade');
  const folder = await copyTimeline(target, source, '', 'Copy');
  const [card, video] = readFilmFile(text(target, folder, 'film.html')).value.tracks[0].clips;
  assert.deepEqual(card.overrides, overrides);
  assert.equal(text(target, folder, dirname(card.src), '../art/page.png'), 'logo');
  assert.ok(video.style.includes(dirname(video.src) + '/grade.cube'));
});
