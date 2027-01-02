import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { startStudio } from 'openfilm/server';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { filmParts } from './community-film.mjs';
import { loadMoments, outOfFolder } from './pageframes.mjs';
import { LOADS_FILE, localSource, remixProblem, verifyRemix } from './remix-check.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('a page is drawn to learn what it loads at its first moment, every 2 s through what the film plays of it, and its last; 40 at most', () => {
  assert.deepEqual(loadMoments([[0, 5]], 10), [0, 2, 4, 5]);
  /* two clips of it: each span's own moments, once each */
  assert.deepEqual(loadMoments([[0, 2], [1, 3]], 10), [0, 1, 2, 3]);
  /* past its end: its last frame */
  assert.deepEqual(loadMoments([[8, 20]], 10), [8, 9.999]);
  /* to its end; with none, a while on */
  assert.deepEqual(loadMoments([[0, null]], 3), [0, 2, 2.999]);
  assert.ok(loadMoments([[0, null]], null).length > 1);
  const long = loadMoments([[0, 600]], 600);
  assert.equal(long.length, 40);
  assert.deepEqual([long[0], long.at(-1)], [0, 600 - 0.001]);
});

test('what stops a film being shared, as one who makes it their own would meet it: a file it asks for that is not there, else a page that does not open', () => {
  const none = { files: [], missing: [], failed: [], network: [], partial: [] };
  assert.equal(remixProblem(none), null);
  assert.equal(remixProblem({ ...none, network: [{ host: 'localhost' }] }).code, 'remix-outside');
  assert.equal(remixProblem({ ...none, partial: ['scene.html'] }).code, 'remix-page');
  /* what it reaches out of its folder: shared, the folder alone goes */
  assert.deepEqual(remixProblem({ ...none, missing: [{ page: 'film.html', file: '../../assets/a.wav', outside: true }, { page: 'scene.html', file: 'art/gone.png' }] }), {
    code: 'remix-outside', item: '../../assets/a.wav', detail: 'film.html',
    message: 'The film asks for ../../assets/a.wav, which is out of the film\'s folder. Copy it into the folder and use the copy, or take it out of the film, then share it.',
  });
  assert.match(remixProblem({ ...none, missing: [{ page: 'scene.html', file: '../../art/a.png', outside: true }] }).message, /^scene\.html asks for \.\.\/\.\.\/art\/a\.png, which is out of/);
  assert.deepEqual(remixProblem({ ...none, missing: [{ page: 'scene.html', file: 'art/gone.png' }] }), {
    code: 'remix-missing', item: 'art/gone.png', detail: 'scene.html',
    message: 'scene.html asks for art/gone.png, which is not in the project. Put it back, or take it out of the film, then share it.',
  });
  assert.match(remixProblem({ ...none, missing: [{ page: 'film.html', file: 'a.mp4' }] }).message, /^The film asks for a\.mp4/);
  assert.deepEqual(remixProblem({ ...none, failed: [{ page: 'scene.html', error: 'it threw' }] }), {
    code: 'remix-page', item: 'scene.html', detail: 'it threw', message: 'scene.html could not be opened as the film plays it: it threw',
  });
});

test('a clip leads out of the film\'s folder when its path climbs above it or is another computer\'s; a file in it, or another site, does not', () => {
  for (const src of ['../../assets/a.wav', '../a.png', '..', '/../a.png', 'shots/../../a.png', 'a\\..\\b', 'C:\\a.png', 'file:///a.png']) assert.deepEqual(localSource(src), { file: src, outside: true }, src);
  for (const [src, file] of [['assets/a.wav', 'assets/a.wav'], ['./a.png', 'a.png'], ['shots/../a.png', 'a.png'], ['/assets/a.wav', 'assets/a.wav']]) assert.deepEqual(localSource(src), { file }, src);
  for (const src of ['', 'https://example.com/a.mp4', '//cdn.example/a.js', 'data:image/png;base64,AA']) assert.equal(localSource(src), null, src);
});

test('an address of the pages\' server out of the film\'s folder, as a path from it; one in it, another site\'s, or Studio\'s own is none', () => {
  const folder = new URL('http://127.0.0.1:9/p/tok/timelines/Intro%20Two/');
  assert.equal(outOfFolder('http://127.0.0.1:9/p/tok/assets/a%20b.png', folder), '../../assets/a b.png');
  assert.equal(outOfFolder('http://127.0.0.1:9/p/tok/timelines/Other/scene.html?x=1', folder), '../Other/scene.html');
  assert.equal(outOfFolder('http://127.0.0.1:9/p/tok/timelines/Intro%20Two/art/a.png', folder), null);
  assert.equal(outOfFolder('http://127.0.0.1:9/p/tok/__film/overrides.mjs', folder), null);
  assert.equal(outOfFolder('http://127.0.0.1:9/p/tok/timelines/x/__film/host.js', folder), null);
  assert.equal(outOfFolder('https://cdn.example/three.js', folder), null);
  assert.equal(outOfFolder('not an address', folder), null);
});

/* ── a film's pages opened as one who makes it their own would open them ─────────── */

let studio, scratch;
const saved = new Map(['HOME', 'SHARED_HOME', 'LIBRARY', 'TRASH_DIR', 'API_URL', 'COMMUNITY_URL', 'COMMUNITY_LIBRARY_URL', 'API_KEY']
  .map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'of-remix-check-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_SHARED_HOME = join(scratch, 'shared');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  process.env.OPENFILM_TRASH_DIR = join(scratch, 'trash');
  process.env.OPENFILM_API_URL = process.env.OPENFILM_COMMUNITY_URL = 'http://127.0.0.1:1';
  delete process.env.OPENFILM_COMMUNITY_LIBRARY_URL;
  delete process.env.OPENFILM_API_KEY;
  // Publish requires a desktop account even for its local file checks.
  mkdirSync(process.env.OPENFILM_HOME, { mode: 0o700 });
  writeFileSync(join(process.env.OPENFILM_HOME, 'providers.json'), JSON.stringify({
    keys: { openfilm: 'ofk_test_key' }, accounts: { openfilm: 'maker@example.test' },
  }), { mode: 0o600 });
  mkdirSync(process.env.OPENFILM_TRASH_DIR);
  studio = await startStudio({ port: 0, openBrowser: () => {} });
});
after(async () => {
  try {
    await studio?.close();
  } finally {
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (scratch) rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
});

const api = (path, { method = 'GET', body } = {}) => fetch(`${studio.origin}${path}`, {
  method,
  headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
/** A project of `files`, its film one page clip of scene.html played for 4 s. */
async function projectOf(name, files) {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, name) } })).json();
  const all = { 'film.html': filmHtml({ tracks: [{ clips: [{ id: 'p', src: 'scene.html', at: 0, time: [0, 4] }] }] }), ...files };
  for (const [path, body] of Object.entries(all)) {
    mkdirSync(dirname(join(project.path, path)), { recursive: true });
    writeFileSync(join(project.path, path), body);
  }
  return project;
}
/** What Publish reads of it, read again (as Publish does) until it has looked whether it opens. */
async function checked(project) {
  for (const end = Date.now() + 120_000; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
    const res = await api(`/api/plugins/film/projects/${encodeURIComponent(project.id)}/community`);
    assert.equal(res.status, 200);
    const read = await res.json();
    if (read.check?.state === 'done') return read;
  }
  assert.fail('never checked');
}
/* a picture whose name the page builds as it plays, in a way no reading of its files sees; and a site of its own */
const scene = (names) => `<!doctype html><body style="margin:0;background:#123"><img id="i" style="width:100%"><script>
  const names = ${JSON.stringify(names)};
  // Chromium records the attempted external dependency but blocks port 1 before connecting.
  fetch('https://lib.invalid:1/x.json').catch(() => {});
  window.film = { duration: 4, frame(t) { document.getElementById('i').src = ['art', names[t < 2 ? 0 : 1] + '.png'].join('/'); } };
</script></body>`;

test('a picture a page names as it plays goes with the film\'s edit, and what it loads from other sites is said by name', async () => {
  const project = await projectOf('Built', { 'scene.html': scene(['a', 'b']), 'art/a.png': PNG, 'art/b.png': PNG, 'art/unused.png': PNG, 'draft.html': '<p>unrelated</p>', 'experiments.js': '// unused' });
  /* read statically, the pictures are the rest of its media */
  assert.ok(!(await filmParts(project.path)).parts.edit.some((f) => f.name.startsWith('art/')));
  const read = await checked(project);
  assert.equal(read.problem, undefined);
  assert.deepEqual(read.check, { state: 'done', network: [{ host: 'lib.invalid' }] });
  /* once seen, each picture it showed is its edit's; one it never shows is not */
  const edit = (await filmParts(project.path)).parts.edit.map((f) => f.name);
  assert.ok(edit.includes('art/a.png') && edit.includes('art/b.png'), edit.join(', '));
  assert.ok(!edit.includes('art/unused.png'));
  assert.ok(!edit.includes('draft.html') && !edit.includes('experiments.js'));
  assert.ok(!edit.includes(LOADS_FILE));
});

test('a picture a page asks for that is not in the project stops the film being shared, naming it and the page', async () => {
  const project = await projectOf('Gone', { 'scene.html': scene(['a', 'gone']), 'art/a.png': PNG });
  const read = await checked(project);
  assert.deepEqual([read.problem, read.file, read.detail], ['remix-missing', 'art/gone.png', 'scene.html']);
  /* put back: seen again, it may go */
  writeFileSync(join(project.path, 'art/gone.png'), PNG);
  await api(`/api/plugins/film/projects/${encodeURIComponent(project.id)}/community`);
  const again = await checked(project);
  assert.equal(again.problem, undefined);
});

test('a film that plays a file out of its folder is not shared, naming it as written', async () => {
  const project = await projectOf('Climbs', { 'scene.html': scene(['a', 'a']), 'art/a.png': PNG });
  const at = join(project.path, 'film.html');
  writeFileSync(at, filmHtml({ tracks: [{ clips: [{ id: 'p', src: 'scene.html', at: 0, time: [0, 4] }] }, { clips: [{ id: 'm', src: '../../assets/a.wav', at: 0, time: [0, 1] }] }] }));
  const read = await checked(project);
  assert.deepEqual([read.problem, read.file, read.detail], ['remix-outside', '../../assets/a.wav', 'film.html']);
});

test('a timeline opened as a project, whose page draws a picture of the project around it, is not shared: that picture would not go', async () => {
  const outer = await projectOf('Around', { 'scene.html': scene(['a', 'a']), 'art/a.png': PNG });
  const part = join(outer.path, 'timelines', 'Copy');
  mkdirSync(part, { recursive: true });
  writeFileSync(join(part, 'film.html'), filmHtml({ tracks: [{ clips: [{ id: 'p', src: 'scene.html', at: 0, time: [0, 4] }] }] }));
  /* its page names the picture from the timeline's folder, as Studio serves it inside the project around it: there,
     so it draws here */
  writeFileSync(join(part, 'scene.html'), `<!doctype html><body style="margin:0"><img id="i" style="width:100%"><script>
  window.film = { duration: 4, frame() { document.getElementById('i').src = ['..', '..', 'art', 'a.png'].join('/'); } };
</script></body>`);
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: part } })).json();
  assert.equal(project.path, part);
  const read = await checked(project);
  assert.deepEqual([read.problem, read.file, read.detail], ['remix-outside', '../../art/a.png', 'scene.html']);
});

test('an edit with optional local title fonts opens in Publish and the independent project check (#1016)', async () => {
  const project = await projectOf('Local titles', {
    'scene.html': `<!doctype html><link rel="stylesheet" href="title.css"><body>Title<script>
      const ready = Promise.all([document.fonts.load('600 60px Heading', 'Title'),
        document.fonts.load('24px "Brush Script Label"', 'Label')]).then(() => document.fonts.ready);
      window.film = {duration:4, ready, frame() {}};
    </script>`,
    'title.css': `@import "faces.css"; body {font:600 60px Heading, serif}
      @font-face {font-family:"Brush Script Label"; src:local("Nonexistent Brush 1016")}`,
    'faces.css': `@font-face {font-family:Heading; font-weight:600;
      src:local("Nonexistent Heading 1016"),local("Nonexistent Alternate 1016")}`,
  });
  const { folder } = await (await api(`/api/projects/${encodeURIComponent(project.id)}`)).json();
  assert.equal(await verifyRemix(project.path, folder, AbortSignal.timeout(60_000)), null);
  assert.equal((await checked(project)).problem, undefined);
});

test('a missing font file remains a real publish error even with a local alternative', async () => {
  const project = await projectOf('Missing font file', {
    'scene.html': `<!doctype html><style>@font-face {font-family:Heading; src:local("Nonexistent Heading 1016"),url("gone.woff2")}</style>
      <script>window.film = {duration:4, ready:document.fonts.load("24px Heading"), frame() {}};</script>`,
  });
  const { folder } = await (await api(`/api/projects/${encodeURIComponent(project.id)}`)).json();
  assert.equal(await verifyRemix(project.path, folder, AbortSignal.timeout(60_000)), 'gone.woff2');
});

test('a received edit is drawn again even if its cached loads looked complete', async () => {
  const project = await projectOf('Downloaded', { 'scene.html': scene(['first', 'last']), 'art/first.png': PNG });
  const { folder } = await (await api(`/api/projects/${encodeURIComponent(project.id)}`)).json();
  const path = join(project.path, LOADS_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ version: 4, stamp: 'e3b0c44298fc1c149afbf4c8', deps: [], loads: {} }));
  const signal = new AbortController().signal;
  assert.equal(await verifyRemix(project.path, folder, signal), 'art/last.png');
  writeFileSync(join(project.path, 'art/last.png'), PNG);
  assert.equal(await verifyRemix(project.path, folder, signal), null);
});

test('Publish can repair even the only clip, without opening an outside path or changing clip timing (#816)', async () => {
  const from = '../../宋体-山水有弧度.html';
  const project = await projectOf('Collect', { 'film.html': filmHtml({ tracks: [{ clips: [
    { id: 'one', src: from, at: 0, time: [0, 1] }, { id: 'two', src: from, at: 1, time: [2, 3] },
  ] }] }) });
  const film = () => readFilmFile(readFileSync(join(project.path, 'film.html'), 'utf8')).value;
  const before = film();
  const read = await checked(project);
  assert.deepEqual([read.problem, read.file, read.detail], ['remix-outside', from, 'film.html']);
  assert.deepEqual(JSON.parse(readFileSync(join(project.path, LOADS_FILE), 'utf8')).deps, ['film.html']);
  const change = (to) => api('/api/plugins/film/projects/' + project.id + '/community/repair', { method: 'POST', body: { from, to } });
  for (const to of ['../bad.html', 'film.html', 'absent.html', '.openfilm/secret.html', 'assets/image.png']) {
    assert.equal((await change(to)).status, 400, to);
  }
  if (process.platform !== 'win32') {
    const outside = join(scratch, 'outside.html');
    writeFileSync(outside, 'not in project');
    symlinkSync(outside, join(project.path, 'link.html'));
    assert.equal((await change('link.html')).status, 400);
  }
  assert.deepEqual(film(), before);
  const to = 'assets/collected/宋体-山水有弧度.html';
  mkdirSync(dirname(join(project.path, to)), { recursive: true });
  writeFileSync(join(project.path, to), '<body style="background:#345"><script>window.film={duration:4,frame(){}}</script>');
  assert.deepEqual(await (await change(to)).json(), { moved: 2 });
  for (const c of before.tracks[0].clips) c.src = to;
  assert.deepEqual(film(), before);
  assert.equal((await change(to)).status, 409);
  assert.equal((await checked(project)).problem, undefined);
});

test('a missing source can be relinked, but an original restored during selection is kept (#816)', async () => {
  const project = await projectOf('Relocate', { 'alt.png': PNG, 'film.html': filmHtml({ tracks: [
    { clips: [{ id: 'a', src: 'lost.png', at: 0, time: [0, 2] }] },
  ] }) });
  const read = await checked(project);
  assert.deepEqual([read.problem, read.file], ['remix-missing', 'lost.png']);
  const change = () => api('/api/plugins/film/projects/' + project.id + '/community/repair', { method: 'POST', body: { from: read.file, to: 'alt.png' } });
  writeFileSync(join(project.path, 'lost.png'), PNG);
  assert.equal((await change()).status, 409);
  unlinkSync(join(project.path, 'lost.png'));
  assert.equal((await change()).status, 200);
  assert.equal((await checked(project)).problem, undefined);
  unlinkSync(join(project.path, 'alt.png'));
  assert.equal((await checked(project)).file, 'alt.png', 'a successful preflight cannot hide a later deletion');
});
