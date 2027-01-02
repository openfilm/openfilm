/**
 * The colour of a shared film goes with it: every file its clips' `--of-lut` names, in the copy that is rendered and
 * sent. A film whose colour files were kept in the project around its timeline was shared without them, and its video,
 * made from that copy, was as grey as its footage (2026-12-29).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chainOf } from 'openfilm/kernel/color/chain';
import { addLinkedPlaces, changeMediaReferences } from 'openfilm/kernel/media-links';
import { publicationPlan } from './publication.mjs';
import { filmParts, filmShareable } from './community-film.mjs';
import { inspectPages } from './remix-check.mjs';
import { readFilmFile } from '../lib/film-doc.mjs';

/** A project with a timeline of its own in it (`timelines/Cut`), `files` written from the project's folder. */
function timeline(t, files) {
  const outer = mkdtempSync(join(tmpdir(), 'of-publication-')), root = join(outer, 'timelines', 'Cut');
  t.after(() => rmSync(outer, { recursive: true, force: true, maxRetries: 3 }));
  for (const [name, text] of Object.entries({ '.openfilm/id': 'outer', 'assets/a.mp4': 'footage', ...files })) {
    mkdirSync(dirname(join(outer, name)), { recursive: true });
    writeFileSync(join(outer, name), text);
  }
  return root;
}
const clip = (id, at, style, before = '') => `  <video id="${id}" at="${at}" src="../../assets/a.mp4#t=0,3"${before} style="${style}"></video>\n`;
const film = (...clips) => `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n${clips.join('')}</section>\n</body>\n</html>\n`;
const GRADE = ['in-rec709.ctf', 'shot-a.ctf', 'shot-a~2.ctf', 'out-rec709.ctf', 'luts/Sunlit.cube'].map((name) => `../../looks/${name}`);
const place = '--of-place: rect x 50 y 50 w 20 h 40 radius 6 feather 7.8; ';
const looks = Object.fromEntries(GRADE.map((path) => [path.slice(6), path]));

/** What every clip of the packed film.html is graded by, and the files that go. */
async function packed(root) {
  const plan = await publicationPlan(root, []);
  const edit = (await filmParts(root, [], plan)).parts.edit.map((file) => file.name);
  const text = plan.rewritten.get('film.html') ?? readFileSync(join(root, 'film.html'), 'utf8');
  const clips = readFilmFile(text).value.tracks.flatMap((track) => track.clips);
  return { edit, text, clips, chains: clips.map((one) => chainOf(one.style).map(decodeURIComponent)) };
}

test('a timeline takes footage with literal braces in its file name when published (#1016)', async (t) => {
  const path = 'assets/take-{{motion_0....mp4';
  const original = film(`  <video id="take" src="../../${path}#t=1,3"></video>\n`);
  const root = timeline(t, { [path]: 'video', 'timelines/Cut/film.html': original });
  const { edit, clips } = await packed(root);
  assert.equal(clips[0].src, 'linked/' + path);
  assert.deepEqual(clips[0].time, [1, 3]);
  assert.ok(edit.includes(clips[0].src));
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), original);
});

test('every colour file of a graded clip goes with the film, however long its style is', async (t) => {
  const grade = `--of-lut: ${GRADE.map((path) => `url(${path})`).join(' ')}`;
  const root = timeline(t, { ...looks, 'timelines/Cut/film.html': film(clip('short', 0, grade), clip('long', 3, `${place.repeat(30)}${grade}`)) });
  const { edit, chains } = await packed(root);
  const there = GRADE.map((path) => path.replace('../../', 'linked/'));
  assert.deepEqual(chains, [there, there]);
  for (const path of [...there, 'linked/assets/a.mp4']) assert.ok(edit.includes(path), path);
});

test('a colour file with a space and parens in its name goes, quoted as Studio writes it', async (t) => {
  const root = timeline(t, { 'looks/luts/Film (1).cube': 'lut', 'timelines/Cut/film.html': film(clip('a', 0, '--of-lut: url(&quot;../../looks/luts/Film%20(1).cube&quot;)')) });
  const { edit, chains } = await packed(root);
  assert.deepEqual(chains, [['linked/looks/luts/Film (1).cube']]);
  assert.ok(edit.includes('linked/looks/luts/Film (1).cube'));
});

test('an attribute after a style is still found, and other files a style names go too', async (t) => {
  const root = timeline(t, { 'assets/mask.png': 'mask', 'assets/b.png': 'b', 'timelines/Cut/page.html': '<div style="background: url(../../assets/mask.png)" class="x"><img style="width: 10px" src="../../assets/b.png"></div>',
    'timelines/Cut/film.html': film('  <iframe id="p" at="0" src="page.html#t=0,3"></iframe>\n') });
  const plan = await publicationPlan(root, []);
  const edit = (await filmParts(root, [], plan)).parts.edit.map((file) => file.name);
  assert.equal(plan.rewritten.get('page.html'), '<div style="background: url(linked/assets/mask.png)" class="x"><img style="width: 10px" src="linked/assets/b.png"></div>');
  assert.ok(edit.includes('linked/assets/mask.png') && edit.includes('linked/assets/b.png'));
});

test('a film whose colour file is gone is not shared grey: Publish names the file', async (t) => {
  const { 'looks/shot-a~2.ctf': _gone, ...rest } = looks;
  const root = timeline(t, { ...rest, 'timelines/Cut/film.html': film(clip('a', 0, `--of-lut: ${GRADE.map((path) => `url(${path})`).join(' ')}`)) });
  const lost = await filmShareable(root, 3, null, true);
  assert.equal(lost.problem, 'remix-missing');
  assert.match(lost.file, /shot-a~2\.ctf$/);
  writeFileSync(join(root, '../../looks/shot-a~2.ctf'), 'back');
  assert.equal((await filmShareable(root, 3, null, true)).problem, undefined);
});

for (const kind of ['symlink', 'metadata']) {
  test(`a shared timeline takes only the sound it uses from the enclosing project's approved ${kind} folder`, async (t) => {
    const scratch = mkdtempSync(join(tmpdir(), 'of-sounds-'));
    const home = process.env.OPENFILM_HOME;
    t.after(() => {
      if (home === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = home;
      rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
    });
    process.env.OPENFILM_HOME = join(scratch, 'home');
    const sounds = join(scratch, 'sounds'), name = 'assets/音效库', file = '【拟声】/相机/Camera Click 01.wav';
    mkdirSync(dirname(join(sounds, file)), { recursive: true });
    writeFileSync(join(sounds, file), 'click');
    writeFileSync(join(sounds, dirname(file), 'unused.wav'), 'unused');
    const from = '../../' + name + '/' + file;
    const original = film(`  <audio id="click" src="${from}#t=0,1"></audio>\n`);
    const root = timeline(t, { 'timelines/Cut/film.html': original }), outer = join(root, '../..');
    if (kind === 'symlink') symlinkSync(sounds, join(outer, name), process.platform === 'win32' ? 'junction' : 'dir');
    else changeMediaReferences(outer, () => [{ name, to: realpathSync.native(sounds), directory: true, added: Date.now() }]);

    const check = { state: 'done', ...await inspectPages(root, '') };
    const denied = await filmShareable(root, 1, check, true);
    assert.deepEqual([denied.problem, denied.file], ['remix-outside', from]);
    addLinkedPlaces([sounds]);
    assert.equal((await filmShareable(root, 1, check, true)).problem, undefined);
    const plan = await publicationPlan(root);
    const { parts } = await filmParts(root, [], plan);
    const to = 'linked/' + name + '/' + file;
    assert.deepEqual(parts.edit.map(f => f.name).sort(), ['film.html', to]);
    assert.deepEqual(parts.media, []);
    const copy = join(scratch, 'copy');
    await plan.copy(copy, parts.edit, new AbortController().signal);
    assert.equal(readFileSync(join(copy, to), 'utf8'), 'click');
    const packedFilm = readFilmFile(readFileSync(join(copy, 'film.html'), 'utf8')).value;
    assert.equal(packedFilm.tracks[0].clips[0].src, to);
    assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), original);

    // A plan cannot keep an external source readable after its local permission goes away.
    rmSync(join(process.env.OPENFILM_HOME, 'links.json'));
    await assert.rejects(plan.copy(join(scratch, 'denied'), parts.edit, new AbortController().signal),
      { status: 422, extra: { code: 'remix-outside', item: to } });
  });
}
