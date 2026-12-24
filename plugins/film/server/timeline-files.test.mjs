import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { addLinkedPlaces, changeMediaReferences } from 'openfilm/kernel/media-links';
import { filmHtml } from '../lib/film-doc.mjs';
import { timelineFiles, timelineFilePath } from './closure.mjs';

function fixture(t) {
  const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'timeline-files-')));
  const root = join(temp, 'Source'), home = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(temp, 'Home');
  t.after(() => {
    if (home === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = home;
    rmSync(temp, { recursive: true, force: true });
  });
  const put = (path, text = path) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  };
  return { root, put };
}
const film = (src, extra = {}) => filmHtml({ tracks: [{ clips: [{ id: 'shot', src, time: [0, 1], ...extra }] }] });

test('one timeline follows nested films, local page imports, CSS, grade files and captions only (#793)', async t => {
  const { root, put } = fixture(t);
  const used = {
    'timelines/Cut/film.html': film('../Nested/film.html'),
    'timelines/Cut/.openfilm/markers.json': '[]',
    'timelines/Nested/film.html': film('../../parts/Intro/film.html'),
    'timelines/Nested/.openfilm/subtitles.json': '{}',
    'parts/Intro/film.html': filmHtml({ tracks: [
      { clips: [{ id: 'clip', src: "../../assets/it's #1.mp4", time: [0, 1], style: '--of-lut: url("../../grades/warm.cube")' }] },
      { clips: [{ id: 'title', src: '../../pages/title.html', time: [0, 1],
        overrides: [{ at: '.title', style: { content: 'url(../assets/logo.png)' } }] }] },
      { clips: [], captions: { kind: 'captions', src: '../../words.vtt' } },
    ] }),
    'parts/Intro/.openfilm/settings.json': '{}',
    "assets/it's #1.mp4": 'video', "assets/it's #1.zh.vtt": 'WEBVTT', "assets/it's #1.srt": '1',
    'words.vtt': 'WEBVTT', 'grades/warm.cube': 'grade', 'assets/logo.png': 'image',
    'pages/title.html': '<link href="css/title.css" rel="stylesheet"><video poster="poster.png"></video>' +
      '<script type="importmap">{"imports":{"tools/":"../lib/"}}</script><script type="module" src="js/main.mjs"></script>' +
      '<img srcset="data:image/png;base64,AAAA 1x, hero.png 2x"><script src="/__film/timeline.mjs"></script>',
    'pages/js/main.mjs': 'import {x} from "tools/x.js"; new URL("./worker.js", import.meta.url); fetch("data.json"); img.setAttribute("src","badge.png"); // fetch("ghost.png")',
    'pages/js/worker.js': '', 'lib/x.js': 'export const x = "unused.png";', 'pages/data.json': '{"images":["anim.webp"]}',
    'pages/anim.webp': 'frame', 'pages/badge.png': 'icon', 'pages/poster.png': 'picture', 'pages/hero.png': 'picture',
    'pages/css/title.css': '@import url("layout.css"); @font-face {src:url(../../fonts/a.woff2)}',
    'pages/css/layout.css': '@import "title.css"; /*url(missing.jpg)*/', 'fonts/a.woff2': 'font',
  };
  for (const [path, text] of Object.entries(used)) put(path, text);
  put('film.html', film('main.png'));
  for (const name of ['main.png', '.openfilm/settings.json', 'timelines/Cut/.openfilm/chat/log', 'pages/unused.js',
    'timelines/Other/film.html', 'pages/js/data.json', 'lib/unused.png', 'assets/other.vtt']) put(name);
  assert.deepEqual(await timelineFiles(root, 'timelines/Cut'), new Set(Object.keys(used)));
  assert.deepEqual(await timelineFiles(root, ''), new Set(['film.html', '.openfilm/settings.json', 'main.png']));
  put('timelines/Nested/film.html', film('../../film.html'));
  assert.deepEqual(await timelineFiles(root, 'timelines/Nested'), new Set(['timelines/Nested/film.html',
    'timelines/Nested/.openfilm/subtitles.json', 'film.html', '.openfilm/settings.json', 'main.png']));
});

test('rejects missing, unsupported, private and nonportable resources without leaking source paths', async t => {
  const { root, put } = fixture(t);
  put('film.html', film('card.html'));
  const cases = [
    ['Missing timeline file: missing.png', ['missing.png']],
    ['Unsupported absolute, remote or dynamic resource in card.html',
      ['https://example.com/secret.jpg', 'file:///private/s.jpg', '//remote/pic.jpg', '/abs.png', 'D:/abs.jpg']],
    ['Timeline resource leaves the project in card.html', ['%2E%2E/out.png']],
    ['Private timeline resource in card.html', ['parts/.openfilm/chat/log', '.git/config', '.env']],
  ];
  for (const [message, sources] of cases) {
    for (const src of sources) {
      put('card.html', '<img src="' + src + '">');
      await assert.rejects(timelineFiles(root, ''), { message });
    }
  }
  for (const code of ["fetch('shots/' + n + '.json')", 'img.src = selectPicture(t)', 'img.setAttribute("src", choose(t))', 'fetch(\x60images/${n}.png\x60)']) {
    put('card.html', '<script>' + code + '</script>');
    await assert.rejects(timelineFiles(root, ''), /dynamic/);
  }
  put('film.html', film('x.mp4', { style: '--of-cutout-track: t123' }));
  await assert.rejects(timelineFiles(root, ''), /Remove.*tracked cutout/);
  put('film.html', '<section><video></video></section>');
  await assert.rejects(timelineFiles(root, ''), /Invalid film/);
  await assert.rejects(timelineFiles(root, 'timelines/..'), /Invalid timeline/);
});

test('linked assets need local approval and state and code cannot follow arbitrary links', async t => {
  const { root, put } = fixture(t);
  put('film.html', film('assets/take.mp4'));
  const outside = put('../Private/take.mp4', 'external');
  changeMediaReferences(root, () => [{ name: 'assets/take.mp4', directory: false, to: outside, added: 1 }]);
  await assert.rejects(timelineFiles(root, ''), /Missing timeline file/);
  addLinkedPlaces([outside]);
  assert.deepEqual(await timelineFiles(root, ''), new Set(['film.html', 'assets/take.mp4']));
  assert.ok(existsSync(await timelineFilePath(root, 'assets/take.mp4')));
  if (process.platform === 'win32') return;
  symlinkSync(resolve(root, '../Private'), join(root, 'outside'), 'dir');
  await assert.rejects(timelineFilePath(root, 'outside/take.mp4'), /link/);
  mkdirSync(join(root, 'assets'));
  addLinkedPlaces([resolve(root, '../Private')]);
  symlinkSync(put('../Private/.git/config'), join(root, 'assets/preview.png'));
  await assert.rejects(timelineFilePath(root, 'assets/preview.png'), /link/);
  symlinkSync(outside, join(root, '.openfilm/settings.json'));
  await assert.rejects(timelineFiles(root, ''), /link/);
});
