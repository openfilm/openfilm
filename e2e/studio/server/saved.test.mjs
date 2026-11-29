import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bringIn, makeFolder, moveFile, readable, trashFile } from '../../../packages/openfilm/studio/server/files.mjs';
import { libraryRel, libraryRoot, listLibrary, saveFile, takeSaved } from '../../../packages/openfilm/studio/server/saved.mjs';
import { bringClip, fittedKeyframes, saveClip, saveGroup } from '../../../plugins/film/server/saved-clips.mjs';

let saved;
let before;
let beforeHome;
beforeEach(() => {
  before = process.env.OPENFILM_SAVED;
  beforeHome = process.env.OPENFILM_HOME;
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'of-saved-')));
  saved = join(base, 'Saved');
  process.env.OPENFILM_SAVED = saved;
  /* the places the person linked are kept in Studio's home */
  process.env.OPENFILM_HOME = join(base, 'home');
});
afterEach(() => {
  if (before === undefined) delete process.env.OPENFILM_SAVED; else process.env.OPENFILM_SAVED = before;
  if (beforeHome === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = beforeHome;
});

/** A project with a title page that loads its own CSS, a picture and a page in a frame, beside another clip's page. */
function project() {
  const root = mkdtempSync(join(tmpdir(), 'of-saved-project-'));
  mkdirSync(join(root, 'pages'), { recursive: true });
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'pages', 'title.html'), '<!doctype html><link rel="stylesheet" href="title.css"><img src="../assets/logo.png"><h1 id="t">Hi</h1><iframe src="inset.html"></iframe><script>window.film={duration:2,frame(){}}</script>');
  writeFileSync(join(root, 'pages', 'title.css'), ':root { --accent: #ff5746; --size: 96px }\nh1 { color: var(--accent) }');
  writeFileSync(join(root, 'pages', 'inset.html'), '<!doctype html><p>Inset</p>');
  writeFileSync(join(root, 'pages', 'other.html'), '<!doctype html><p>Another clip</p>');
  writeFileSync(join(root, 'assets', 'logo.png'), 'png');
  writeFileSync(join(root, 'assets', 'unused.png'), 'unused');
  writeFileSync(join(root, 'assets', 'v.mp4'), 'mp4');
  writeFileSync(join(root, 'film.html'), `<meta name="viewport" content="width=1920, height=1080">
<section>
  <iframe id="title" src="pages/title.html" at="5" size="1080x1920" style="left: 10px; top: 20px; width: 400px; height: 200px" overrides='[{"at":"#t","text":"Hello","style":{"--accent":"#00ff00"}}]' data-link="T" data-props='[{"name":"Title","type":"text","at":"#t"}]'></iframe>
</section>
<section>
  <video id="v" src="assets/v.mp4#t=0,4" at="3" data-link="L"></video>
  <video id="w" src="assets/v.mp4#t=4,6" at="9" data-link="M"></video>
</section>
<section>
  <audio id="a" src="assets/v.mp4#t=0,4" at="3" data-link="L"></audio>
</section>
`);
  return root;
}

test('a saved clip is a folder of the library named as the person reads it, with every file it loads and none it does not', async () => {
  const root = project();
  const path = await saveClip(root, 'title', { name: 'Lower third', durationMs: 2000, w: 400, h: 200 });
  assert.equal(path, 'saved/Lower third');
  const dir = join(saved, 'Lower third');
  for (const rel of ['pages/title.html', 'pages/title.css', 'pages/inset.html', 'assets/logo.png']) assert.ok(existsSync(join(dir, 'files', rel)), rel);
  for (const rel of ['pages/other.html', 'assets/unused.png', 'film.html']) assert.ok(!existsSync(join(dir, 'files', rel)), rel);
  const kept = JSON.parse(readFileSync(join(dir, 'saved.json'), 'utf8'));
  assert.equal(kept.kind, 'clip');
  assert.equal(kept.clip.at, undefined, 'no place in time: it gets one where it is put');
  assert.equal(kept.clip.id, undefined);
  assert.deepEqual(kept.clip.attrs, { 'data-props': '[{"name":"Title","type":"text","at":"#t"}]' }, 'its properties kept (a component); a link to clips of the film it came from not');
  assert.deepEqual(kept.clip.overrides, [{ at: '#t', text: 'Hello', style: { '--accent': '#00ff00' } }]);
  assert.deepEqual(kept.clip.box, { x: 10, y: 20, w: 400, h: 200 });
  assert.equal(await saveClip(root, 'title', { name: 'Lower third' }), 'saved/Lower third 2', 'a name taken gets a number');
  await assert.rejects(saveClip(root, 'nope'), /not in the film/);
});

test('the library lists files of any kind and folders as a project\'s media, a bundle as one entry with what it is', async () => {
  const root = project();
  mkdirSync(saved, { recursive: true });
  await makeFolder(saved, 'Logos');
  writeFileSync(join(saved, 'Logos', 'acme.svg'), '<svg/>');
  writeFileSync(join(saved, 'notes.pdf'), 'pdf');
  writeFileSync(join(saved, '.DS_Store'), 'x');
  await saveClip(root, 'title', { name: 'Lower third', durationMs: 2000, w: 400, h: 200, into: 'saved/Logos' });
  const { files, folders, pages } = await listLibrary({ recursive: true });
  assert.deepEqual(folders, ['saved/Logos']);
  assert.deepEqual(pages, []);
  assert.deepEqual(files.map((f) => [f.path, f.kind]), [['saved/Logos/acme.svg', 'image'], ['saved/Logos/Lower third', 'page'], ['saved/notes.pdf', 'other']]);
  /* its page where the library has it, laid out and changed as its clip had it: the viewer plays it as the film did */
  assert.deepEqual(files[1].saved, {
    kind: 'clip', props: 1, durationMs: 2000, w: 400, h: 200, page: 'Logos/Lower third/files/pages/title.html',
    size: { w: 1080, h: 1920 }, overrides: [{ at: '#t', text: 'Hello', style: { '--accent': '#00ff00' } }],
  });
  /* a clip of a video or a sound: its file, which the pane plays and pictures (its waveform) as the file itself */
  await saveClip(root, 'v', { name: 'Shot' });
  const shot = (await listLibrary({ recursive: true })).files.find((f) => f.path === 'saved/Shot');
  assert.equal(shot?.kind, 'video');
  assert.equal(/** @type {any} */ (shot?.saved)?.file, 'saved/Shot/files/assets/v.mp4');
});

test('a bundle moves and is renamed as a folder; taken into a project, its files go under saved/ there once, its page still finding them', async () => {
  const root = project();
  await saveClip(root, 'title', { name: 'Lower third' });
  await makeFolder(saved, 'Titles');
  await moveFile(saved, 'Lower third', 'Titles/Blue lower third');
  const other = mkdtempSync(join(tmpdir(), 'of-saved-other-'));
  const taken = await takeSaved(other, 'saved/Titles/Blue lower third');
  assert.ok('clip' in taken);
  assert.equal(taken.clip.src, 'saved/Titles/Blue-lower-third/pages/title.html');
  assert.deepEqual(taken.clip.overrides, [{ at: '#t', text: 'Hello', style: { '--accent': '#00ff00' } }]);
  for (const rel of ['pages/title.html', 'pages/title.css', 'assets/logo.png']) assert.ok(existsSync(join(other, 'saved/Titles/Blue-lower-third', rel)), rel);
  /* taken again: what is there is used, a file changed there is not written over */
  writeFileSync(join(other, 'saved/Titles/Blue-lower-third/assets/logo.png'), 'mine');
  await takeSaved(other, 'saved/Titles/Blue lower third');
  assert.equal(readFileSync(join(other, 'saved/Titles/Blue-lower-third/assets/logo.png'), 'utf8'), 'mine');
  await assert.rejects(takeSaved(other, 'saved/Titles'), /a folder/);
  await assert.rejects(takeSaved(other, 'saved/gone.png'), /not in Saved/);
});

test('a file of any kind is saved as itself, and taken as an import into assets/; a page with what it loads', async () => {
  const root = project();
  writeFileSync(join(root, 'assets', 'brief.pdf'), 'pdf');
  assert.equal(await saveFile(root, 'assets/logo.png'), 'saved/logo.png');
  assert.equal(await saveFile(root, 'assets/logo.png'), 'saved/logo.png', 'the same bytes there already are that file');
  assert.equal(await saveFile(root, 'assets/brief.pdf', { into: 'saved' }), 'saved/brief.pdf');
  assert.equal(await saveFile(root, 'pages/title.html'), 'saved/title');
  assert.ok(existsSync(join(saved, 'title', 'files', 'assets', 'logo.png')));
  const other = mkdtempSync(join(tmpdir(), 'of-saved-other-'));
  assert.deepEqual(await takeSaved(other, 'saved/logo.png'), { path: 'assets/logo.png' });
  assert.deepEqual(await takeSaved(other, 'saved/title'), { path: 'saved/title/pages/title.html' });
  await assert.rejects(saveFile(root, '../outside.png'), /a file of the project/);
  await assert.rejects(saveFile(root, 'assets/gone.png'), /not in the project/);
});

test('clips saved together keep their tracks and times from the first, and the links among them only', async () => {
  const root = project();
  const path = await saveGroup(root, ['title', 'v', 'a', 'w'], { name: 'Opener' });
  assert.equal(path, 'saved/Opener');
  const other = mkdtempSync(join(tmpdir(), 'of-saved-other-'));
  const taken = await takeSaved(other, path);
  assert.ok('clips' in taken);
  assert.deepEqual(taken.clips.map(({ track, at, clip }) => [track, at, clip.src, clip.attrs?.['data-link'] ?? null]), [
    [0, 2, 'saved/Opener/pages/title.html', null],
    [1, 0, 'saved/Opener/assets/v.mp4', 'L'],
    [1, 6, 'saved/Opener/assets/v.mp4', null],
    [2, 0, 'saved/Opener/assets/v.mp4', 'L'],
  ]);
  const listed = (await listLibrary({ recursive: true })).files.find((f) => f.path === path);
  assert.deepEqual([listed?.kind, listed?.saved?.kind, listed?.saved?.count], ['page', 'group', 4]);
  await assert.rejects(saveGroup(root, ['title', 'gone']), /not all in the film/);
});

test('a file or folder linked into the library is listed and read where it is kept; one taken comes in without a copy of its bytes where it can', async () => {
  const away = realpathSync(mkdtempSync(join(tmpdir(), 'of-saved-away-')));
  mkdirSync(join(away, 'Footage', 'day 1'), { recursive: true });
  writeFileSync(join(away, 'Footage', 'day 1', 'a.mp4'), 'mp4');
  writeFileSync(join(away, 'cover.png'), 'png');
  const lib = await libraryRoot();
  mkdirSync(join(lib, 'Shoots'));
  assert.deepEqual(await bringIn(lib, 'Shoots', [join(away, 'Footage'), join(away, 'cover.png')], 'link', { anywhere: true }), ['Shoots/Footage', 'Shoots/cover.png']);
  const outer = await listLibrary({ recursive: true });
  const opened = await listLibrary({ at: 'saved/Shoots/Footage/day 1' });
  const files = [...outer.files, ...opened.files];
  const folders = [...outer.folders, 'saved/Shoots/Footage/day 1'];
  const links = outer.links;
  assert.deepEqual(folders, ['saved/Shoots', 'saved/Shoots/Footage', 'saved/Shoots/Footage/day 1']);
  assert.deepEqual(files.map((f) => [f.path, f.size]), [['saved/Shoots/cover.png', 3], ['saved/Shoots/Footage/day 1/a.mp4', 3]]);
  assert.deepEqual(Object.keys(links).sort(), ['saved/Shoots/Footage', 'saved/Shoots/cover.png']);
  assert.equal(readFileSync(readable(lib, 'Shoots/Footage/day 1/a.mp4'), 'utf8'), 'mp4');
  /* a link the person did not make leads nowhere it may be read */
  symlinkSync(tmpdir(), join(lib, 'Shoots', 'stray'));
  assert.equal((await listLibrary({ recursive: true })).links['saved/Shoots/stray'].missing, true);
  assert.throws(() => readable(lib, 'Shoots/stray'));
  const other = mkdtempSync(join(tmpdir(), 'of-saved-other-'));
  const taken = await takeSaved(other, 'saved/Shoots/Footage/day 1/a.mp4');
  assert.equal(taken.path, 'assets/a.mp4');
  assert.equal(readFileSync(join(other, 'assets', 'a.mp4'), 'utf8'), 'mp4');
  /* a link taken away is the link, the file where it is kept stays */
  await trashFile(lib, 'Shoots/cover.png');
  assert.ok(existsSync(join(away, 'cover.png')) && !existsSync(join(lib, 'Shoots', 'cover.png')));
});

test('a place in the library is named from saved/', () => {
  assert.equal(libraryRel('saved'), '');
  assert.equal(libraryRel('saved/a/b.png'), 'a/b.png');
  assert.throws(() => libraryRel('assets/a.png'), /a place in Saved/);
  assert.throws(() => libraryRel(7), /a place in Saved/);
});

test('a clip brought from another project: its page and what it loads copied in under its project\'s name, once', async () => {
  const from = project();
  const root = mkdtempSync(join(tmpdir(), 'of-saved-into-'));
  const clip = { src: 'pages/title.html', overrides: [{ at: '#t', t: [24, 24] }] };
  const { clip: brought } = await bringClip(root, from, clip, 'Launch: v2');
  assert.deepEqual(brought, { ...clip, src: 'pasted/Launch-v2/pages/title.html' });
  for (const f of ['pages/title.html', 'pages/title.css', 'pages/inset.html', 'assets/logo.png']) assert.ok(existsSync(join(root, 'pasted/Launch-v2', f)), f);
  for (const f of ['pages/other.html', 'assets/unused.png', 'film.html']) assert.ok(!existsSync(join(root, 'pasted/Launch-v2', f)), `${f} is not the clip's`);
  /* changed here since: brought again, it is used as it is */
  writeFileSync(join(root, 'pasted/Launch-v2/pages/title.css'), 'h1 { color: red }');
  await bringClip(root, from, clip, 'Launch: v2');
  assert.equal(readFileSync(join(root, 'pasted/Launch-v2/pages/title.css'), 'utf8'), 'h1 { color: red }');
  await assert.rejects(bringClip(root, from, { src: 'pages/gone.html' }, 'Launch'), /not in its project/);
});

test('the clips of two pages brought from one project: the files of each, under one place for that project', async () => {
  const from = project();
  writeFileSync(join(from, 'pages', 'other.html'), '<!doctype html><img src="../assets/v.mp4"><p>Another clip</p>');
  const root = mkdtempSync(join(tmpdir(), 'of-saved-two-'));
  const one = await bringClip(root, from, { src: 'pages/title.html' }, 'Launch');
  const two = await bringClip(root, from, { src: 'pages/other.html' }, 'Launch');
  assert.deepEqual([one.clip.src, two.clip.src], ['pasted/Launch/pages/title.html', 'pasted/Launch/pages/other.html']);
  for (const f of ['assets/logo.png', 'assets/v.mp4', 'pages/other.html']) assert.ok(existsSync(join(root, 'pasted/Launch', f)), f);
});

test('a filter of OpenFilm\'s library is taken as its layer page under the filter\'s own name', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-saved-filter-'));
  const taken = /** @type {{ clip: { src: string } }} */ (await takeSaved(root, 'openfilm/filters/bw'));
  assert.equal(taken.clip.src, 'saved/openfilm/filters-bw/layer.html');
  assert.ok(existsSync(join(root, 'saved/openfilm/filters-bw/layer.html')));
  /* the layer itself, and a folder of the filters' pictures, are what they are */
  await assert.rejects(takeSaved(root, 'openfilm/filters/nothing-here/deeper'));
});

/** A project whose clips move by @keyframes in film.html's style. */
function moving(extra = '') {
  const root = mkdtempSync(join(tmpdir(), 'of-saved-moving-'));
  writeFileSync(join(root, 'a.jpg'), 'jpg');
  writeFileSync(join(root, 'film.html'), `<meta name="viewport" content="width=1920, height=1080">
<style>
@keyframes pop { from { scale: 2; } to { scale: 1; } }
@keyframes unused { from { opacity: 0; } to { opacity: 1; } }
${extra}
</style>
<section>
  <img id="one" src="a.jpg#t=0,2" style="animation: pop .5s ease-out both">
  <img id="two" src="a.jpg#t=0,2" at="2">
</section>
`);
  return root;
}

test('saved clips keep the @keyframes they play, and only those', async () => {
  const root = moving();
  const group = await saveGroup(root, ['one', 'two'], { name: 'Moving' });
  const about = JSON.parse(readFileSync(join(saved, 'Moving', 'saved.json'), 'utf8'));
  assert.deepEqual(Object.keys(about.keyframes), ['pop']);
  await saveClip(root, 'one', { name: 'One' });
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(saved, 'One', 'saved.json'), 'utf8')).keyframes), ['pop']);
  await saveClip(root, 'two', { name: 'Two' });
  assert.equal(JSON.parse(readFileSync(join(saved, 'Two', 'saved.json'), 'utf8')).keyframes, undefined);

  const taken = await takeSaved(moving(), group);
  assert.deepEqual(Object.keys(taken.keyframes), ['pop']);
  assert.match(taken.clips[0].clip.style, /animation: pop /);
});

test('a saved clip\'s @keyframes never change what the film\'s own clips play', async () => {
  const group = await saveGroup(moving(), ['one'], { name: 'Moving' });
  /* a film with another `pop`: the bundle's takes a name of its own, its clip with it */
  const root = moving();
  writeFileSync(join(root, 'film.html'), readFileSync(join(root, 'film.html'), 'utf8').replace('scale: 2;', 'scale: 3;'));
  const taken = await takeSaved(root, group);
  assert.deepEqual(Object.keys(taken.keyframes), ['pop-2']);
  assert.match(taken.clips[0].clip.style, /animation: pop-2 /);
  assert.match(taken.keyframes['pop-2'], /scale: 2/);
  /* the same `pop` already there: nothing new */
  const same = await takeSaved(moving(), group);
  assert.deepEqual(Object.keys(same.keyframes), ['pop']);
});

test('a renamed @keyframes changes only the name an animation plays, not a property or a url that reads the same', () => {
  const { keyframes, named } = fittedKeyframes({ rotate: 'to { rotate: 1turn; }' }, { rotate: 'to { rotate: -1turn; }' });
  assert.deepEqual(Object.keys(keyframes), ['rotate-2']);
  const clip = named({ src: 'a.jpg', style: 'rotate: 10deg; background: url(rotate.png); animation: rotate 1s both' });
  assert.match(clip.style, /rotate: 10deg/);
  assert.match(clip.style, /url\(rotate\.png\)/);
  assert.match(clip.style, /animation: rotate-2 1s both/);
});

test('a clip\'s own motion keyframes keep their shape when renamed, so they are still read as a clip\'s own', () => {
  const { keyframes, named } = fittedKeyframes({ 'x--scale': 'from { scale: 2; } to { scale: 1; }' }, { 'x--scale': 'from { scale: 3; } to { scale: 1; }' });
  assert.deepEqual(Object.keys(keyframes), ['x-2--scale']);
  assert.match(named({ src: 'a.jpg', style: 'animation: x--scale 1s both' }).style, /animation: x-2--scale 1s both/);
});
