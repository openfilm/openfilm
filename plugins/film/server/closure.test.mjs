import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { filmHtml } from '../lib/film-doc.mjs';
import { filmClosure, folderView, projectFiles, projectPath } from './closure.mjs';

/** A folder with these files (path → text). */
function folder(files) {
  const root = mkdtempSync(join(tmpdir(), 'of-closure-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const FILM = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1920, height=1080">
<link rel="stylesheet" href="look/film.css">
</head>
<body>
<section>
  <video src="assets/v.mp4#t=1,2" at="0"></video>
  <img src="img/p%20one.png" at="2">
  <iframe src="scenes/s1.html" at="4"></iframe>
  <iframe src="https://example.com/page.html" at="9"></iframe>
</section>
<section>
  <audio src="vo/a.mp3" at="0"></audio>
</section>
</body>
</html>
`;

const PAGE = `<!doctype html>
<html><head>
<script type="importmap">{ "imports": { "three": "../vendor/three.js", "three/addons/": "../vendor/jsm/" } }</script>
<script type="module" src="s1.js"></script>
<style>@font-face { font-family: X; src: url("../fonts/x.woff2") } .bg { background: url(data:image/png;base64,AAAA) }</style>
</head><body>
<img srcset="a.png 1x, b.png 2x" alt="a.png">
<div style="background-image: url('bg.png')"></div>
<a href="#top">top</a>
<!-- <img src="commented.png"> -->
<script type="module">
  import { ease } from './lib/ease.js';
  // fetch('nope.json') is a comment, but don't stop reading at its quote
  const plan = await fetch('data/plan.json').then((r) => r.json());
  const thumb = (n) => \`thumbs/\${n}.png\`;
  const any = (src) => \`\${src}\`;
  el.innerHTML = \`<video src="clips/\${name}.mp4"></video>\`;
</script>
</body></html>
`;

test('a film\'s closure: its clips, what its pages load, subtitles beside its media, Studio\'s state of it', async () => {
  const root = folder({
    'film.html': FILM,
    'look/film.css': '@import "base.css"; @font-face { src: url(../fonts/f.woff2) }',
    'look/base.css': 'body {}',
    'fonts/f.woff2': 'font',
    'fonts/x.woff2': 'font',
    'fonts/unused.woff2': 'font',
    'assets/v.mp4': 'video',
    'assets/v.vtt': 'WEBVTT',
    'assets/v.zh.vtt': 'WEBVTT',
    'assets/v.srt': '1',
    'assets/v-other.vtt': 'WEBVTT',
    'assets/w.mp4': 'another take',
    'img/p one.png': 'png',
    'vo/a.mp3': 'mp3',
    'vo/a.vtt': 'WEBVTT',
    'scenes/s1.html': PAGE,
    'scenes/s1.js': "import * as THREE from 'three';\nimport { Orbit } from 'three/addons/controls/Orbit.js';\nconst w = new URL('./worker.js', import.meta.url);\n",
    'scenes/worker.js': '',
    'scenes/lib/ease.js': "export * from './util.js';",
    'scenes/lib/util.js': '',
    'scenes/lib/unused.js': '',
    'scenes/data/plan.json': '{ "clips": ["clips/c1.png"] }',
    'scenes/clips/c1.png': 'png',
    'scenes/clips/hero.mp4': 'video',
    'scenes/thumbs/1.png': 'png',
    'scenes/thumbs/2.png': 'png',
    'scenes/thumbs/notes.txt': 'not a png',
    'scenes/a.png': 'png',
    'scenes/b.png': 'png',
    'scenes/bg.png': 'png',
    'scenes/notes.json': '{}',
    'scenes/make.py': 'print()',
    'scenes/old/x.html': 'an older page',
    'vendor/three.js': '',
    'vendor/jsm/controls/Orbit.js': '',
    'vendor/jsm/loaders/GLTF.js': '',
    'renders/f0001.exr': 'frame',
    'render.log': 'log',
    '.openfilm/settings.json': '{}',
    '.openfilm/markers.json': '[]',
    '.openfilm/id': 'x',
    '.openfilm/cache/frame.jpg': 'jpg',
  });
  const closure = await filmClosure(folderView(root));
  assert.deepEqual([...closure.keys()].sort(), [
    '.openfilm/markers.json', '.openfilm/settings.json',
    'assets/v.mp4', 'assets/v.srt', 'assets/v.vtt', 'assets/v.zh.vtt',
    'film.html', 'fonts/f.woff2', 'fonts/x.woff2', 'img/p one.png', 'look/base.css', 'look/film.css',
    'scenes/a.png', 'scenes/b.png', 'scenes/bg.png', 'scenes/clips/c1.png', 'scenes/clips/hero.mp4',
    'scenes/data/plan.json', 'scenes/lib/ease.js', 'scenes/lib/util.js', 'scenes/notes.json', 'scenes/s1.html', 'scenes/s1.js',
    'scenes/thumbs/1.png', 'scenes/thumbs/2.png', 'scenes/worker.js',
    'vendor/jsm/controls/Orbit.js', 'vendor/three.js',
    'vo/a.mp3', 'vo/a.vtt',
  ]);
  assert.equal(closure.get('assets/v.mp4'), 5, 'with its size');
  const all = await projectFiles(root);
  assert.ok(!all.has('.openfilm/id') && all.has('render.log'), 'the folder\'s files, without Studio\'s own');
});

test('a clip\'s file is the film\'s whatever its name holds: quotes, #, ?, %', async () => {
  /* Windows takes no " ? | in a file name */
  const names = process.platform === 'win32'
    ? ["assets/it's 1.png", 'assets/a#b.mp4', 'assets/100%.mp3', 'assets/{x}^`.png']
    : ["assets/it's \"1\".png", 'assets/a#b?.mp4', 'assets/100%.mp3', 'assets/{x}|^`.png'];
  const root = folder({
    'film.html': filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: names.map((src, i) => ({ id: `c${i}`, src, at: i, ...(/\.png$/.test(src) ? { time: [0, 1] } : {}) })) }] }),
    ...Object.fromEntries(names.map((n) => [n, 'x'])),
  });
  const closure = await filmClosure(folderView(root));
  for (const n of names) assert.ok(closure.has(n), n);
});

test('a folder without film.html holds no film', async () => {
  const root = folder({ 'a.html': 'a' });
  assert.equal((await filmClosure(folderView(root))).size, 0);
});

test('a nested film resolves clip and caption names literally and overrides from the page they change', async () => {
  const root = folder({
    'film.html': filmHtml({ tracks: [{ clips: [{ id: 'scene', src: 'parts/Scene/film.html' }] }] }),
    'parts/Scene/film.html': filmHtml({ tracks: [
      { clips: [{ id: 'page', src: "../../pages/dad's clip.html", time: [0, 1],
        overrides: [{ at: 'img.logo', style: { content: 'url(../assets/logo.png)' } }] }] },
      { clips: [], captions: { kind: 'captions', src: "../../assets/cut's #1.vtt" } },
    ] }),
    "pages/dad's clip.html": '<img class="logo">',
    "assets/cut's #1.vtt": 'WEBVTT',
    'assets/logo.png': 'image',
    'parts/assets/logo.png': 'wrong folder',
  });
  const held = await filmClosure(folderView(root));
  for (const path of ["pages/dad's clip.html", "assets/cut's #1.vtt", 'assets/logo.png']) assert.ok(held.has(path), path);
  assert.ok(!held.has('parts/assets/logo.png'));
});

test('a name joined with + from strings and what is made at run time names every file it matches in its folder', async () => {
  /* as the scenes of a film shared to the Community (2026-12) load their art: its pictures were left out, and the
     film made one's own could not draw a frame */
  const root = folder({
    'film.html': filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'c', src: 'dawn.html', at: 0, time: [0, 1] }] }] }),
    'dawn.html': '<script type="module">import { setup } from "./atelier.js"; setup(5, "cape east");</script>',
    'atelier.js': [
      'export function setup(d, files) {',
      '  for (const f of ["paper", ...files.split(" ")]) { const img = new Image(); img.src=\'assets/art/\'+f+\'.png\'; }',
      '  const n = 3; fetch("frames/" + String(n).padStart(4, "0") + ".jpg");',
      '  const take = (k) => "takes/" + names[k] + ".mp4";',
      '  const width = \'calc(\' + w + \'px)\'; const tag = "#" + id; let i = 0; i += 1; const s = "a" + i++;',
      '}',
    ].join('\n'),
    'assets/art/paper.png': 'p', 'assets/art/cape.png': 'c', 'assets/art/east.png': 'e', 'assets/art/notes.txt': 'n',
    'frames/0003.jpg': 'f', 'frames/0004.jpg': 'f', 'frames/list.txt': 'l',
    'takes/one.mp4': 't', 'takes/one.mov': 't',
    'other/x.png': 'x',
  });
  const closure = await filmClosure(folderView(root));
  assert.deepEqual([...closure.keys()].filter((k) => /^(assets|frames|takes|other)\//.test(k)).sort(),
    ['assets/art/cape.png', 'assets/art/east.png', 'assets/art/paper.png', 'frames/0003.jpg', 'frames/0004.jpg', 'takes/one.mp4']);
});

test('a file name made whole at run time takes the small code, data and fonts of the folder it names, not its pictures or what is not named', async () => {
  const root = folder({
    'film.html': filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'c', src: 'page.html', at: 0, time: [0, 1] }] }] }),
    'page.html': '<script type="module" src="src/type.js"></script>',
    'src/type.js': [
      'const NAMES = {};',
      'export const font = (file) => fetch(`assets/fonts/${file}`);',
      'export const stroke = (k) => fetch(`assets/fonts/stroke/${NAMES[k]}`);',
      'export const any = (x) => fetch(`${x}`);',
      'export const here = (f) => fetch(`./${f}`);',
      'export const up = (f) => fetch(`../${f}`);',
    ].join('\n'),
    'assets/fonts/A.ttf': 'font',
    'assets/fonts/B.woff2': 'font',
    'assets/fonts/OFL.txt': 'licence',
    'assets/fonts/cover.png': 'a picture',
    'assets/fonts/stroke/Hershey.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'out/take1.mp4': 'a take',
    'out/frames.json': '{}',
  });
  const closure = await filmClosure(folderView(root));
  assert.deepEqual([...closure.keys()].filter((k) => /^(assets|out)\//.test(k)).sort(), ['assets/fonts/A.ttf', 'assets/fonts/B.woff2', 'assets/fonts/stroke/Hershey.svg']);
});

test('a reference made a project path, or nothing', () => {
  assert.equal(projectPath('../a%20b.png?x=1#t=2', 'scenes/one'), 'scenes/a b.png');
  assert.equal(projectPath('/lib/x.js', 'scenes'), 'lib/x.js');
  assert.equal(projectPath('../../out.png', 'scenes'), null, 'outside the folder');
  for (const ref of ['https://x.test/a.png', '//x.test/a.png', 'data:image/png;base64,AA', '#id', '', 'mailto:a@b']) assert.equal(projectPath(ref, ''), null, ref);
});

test('a picture an override draws in a page is the film\'s, named from the page\'s folder', async () => {
  const root = folder({
    'film.html': `<meta name="viewport" content="width=1920, height=1080">
<section>
  <iframe src="pages/lower.html" overrides='[{"at":"img.logo","style":{"content":"url(\\"../assets/new-logo.png\\")"}},{"at":".card","style":{"backgroundImage":"url(bg.jpg)"}}]'></iframe>
</section>
`,
    'pages/lower.html': '<img class="logo" src="logo.png"><div class="card"></div>',
    'pages/logo.png': 'old',
    'pages/bg.jpg': 'bg',
    'assets/new-logo.png': 'new',
    'assets/unused.png': 'unused',
  });
  const held = await filmClosure(folderView(root));
  for (const path of ['pages/lower.html', 'pages/logo.png', 'assets/new-logo.png', 'pages/bg.jpg']) assert.ok(held.has(path), path);
  assert.ok(!held.has('assets/unused.png'));
});
