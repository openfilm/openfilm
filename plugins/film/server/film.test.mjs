import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EditError, editProjectFilm, readProjectFilm, revOf } from './film.mjs';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';

const folder = (film) => {
  const root = mkdtempSync(join(tmpdir(), 'of-film-'));
  if (film !== undefined) writeFileSync(join(root, 'film.html'), typeof film === 'string' ? film : filmHtml(film));
  return root;
};
const film = (...tracks) => ({ stage: { w: 1920, h: 1080 }, tracks: tracks.map((clips) => ({ clips })) });
const onDisk = (root) => readFilmFile(readFileSync(join(root, 'film.html'), 'utf8')).value;

test('a folder without film.html reads as empty, and the first insert makes the film', async () => {
  const root = folder();
  const read = await readProjectFilm(root);
  assert.equal(read.value, null);
  const { doc } = await editProjectFilm(root, read.rev, [{ op: 'insert', clip: { src: 'scenes/title.html' } }]);
  assert.deepEqual(doc.tracks[0].clips[0], { src: 'scenes/title.html', id: 'title' });
  assert.deepEqual(onDisk(root).stage, { w: 1920, h: 1080 });
});

test('a clip is found by its id wherever the agent moved it', async () => {
  const root = folder(film([{ src: 'a.mp4', id: 'intro' }, { src: 'b.mp4', id: 'body', at: 5 }]));
  const base = (await readProjectFilm(root)).rev;
  /* the agent puts the clips on two tracks, in another order, after Studio read the file */
  writeFileSync(join(root, 'film.html'), filmHtml(film([{ src: 'b.mp4', id: 'body', at: 5 }], [{ src: 'a.mp4', id: 'intro' }])));
  const { doc, rebased } = await editProjectFilm(root, base, [{ op: 'set', clip: 'intro', field: 'volume', value: 0.5 }]);
  assert.equal(rebased, true);
  assert.equal(doc.tracks[1].clips[0].volume, 0.5);
  assert.equal(doc.tracks[0].clips[0].volume, undefined, 'the other clip is untouched');
});

test('an edit naming a clip the agent removed fails whole, and the file is left as it was', async () => {
  const root = folder(film([{ src: 'a.html', id: 'a' }, { src: 'b.html', id: 'b', at: 3 }]));
  const base = (await readProjectFilm(root)).rev;
  writeFileSync(join(root, 'film.html'), filmHtml(film([{ src: 'a.html', id: 'a' }])));
  const before = readFileSync(join(root, 'film.html'), 'utf8');
  await assert.rejects(
    editProjectFilm(root, base, [{ op: 'set', clip: 'a', field: 'at', value: 1 }, { op: 'remove', clip: 'b' }]),
    (e) => e instanceof EditError && e.kind === 'conflict' && /"b"/.test(e.message),
  );
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), before);
});

test('an edit made on a film the agent changed since lands only on what is as the person saw it', async (t) => {
  const start = film([{ src: 'trip.mp4', id: 'shot1' }, { src: 'broll.mp4', id: 'shot2', at: 6 }, { src: 'trip.mp4', id: 'shot3', at: 12 }], [{ src: 'bgm.m4a', id: 'music' }]);
  const agent = (root, value) => writeFileSync(join(root, 'film.html'), filmHtml(value));
  const refused = (e) => e instanceof EditError && e.kind === 'conflict';

  await t.test('the id of the clip deleted given to another clip: refused, the file as the agent left it', async () => {
    const root = folder(start);
    const base = (await readProjectFilm(root)).rev;
    /* a dissolve made its way: the agent's own clips, shot2 now the head of the first shot */
    agent(root, film([{ src: 'trip.mp4', id: 'shot1', time: [0, 5.5] }, { src: 'trip.mp4', id: 'shot2', at: 5.5, time: [5.5, 6] }, { src: 'broll.mp4', id: 'broll', at: 6 }, { src: 'trip.mp4', id: 'shot3', at: 12 }], [{ src: 'bgm.m4a', id: 'music' }]));
    const before = readFileSync(join(root, 'film.html'), 'utf8');
    await assert.rejects(editProjectFilm(root, base, [{ op: 'remove', clip: 'shot2' }]), (e) => refused(e) && /"shot2"/.test(e.message));
    assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), before);
  });

  await t.test('a clip the agent changed meanwhile: refused; one it left alone: edited, the agent\'s other changes kept', async () => {
    const root = folder(start);
    const base = (await readProjectFilm(root)).rev;
    agent(root, film([{ src: 'trip.mp4', id: 'shot1', overrides: [{ fade: [0.5, 0] }] }, { src: 'broll.mp4', id: 'shot2', at: 6 }, { src: 'trip.mp4', id: 'shot3', at: 12 }], [{ src: 'bgm.m4a', id: 'music', volume: 0.6 }]));
    await assert.rejects(editProjectFilm(root, base, [{ op: 'set', clip: 'music', field: 'volume', value: 0.3 }]), refused);
    await assert.rejects(editProjectFilm(root, base, [{ op: 'remove', clip: 'shot3' }, { op: 'set', clip: 'shot1', field: 'at', value: 1 }]), refused, 'one clip changed refuses the whole edit');
    const { rebased, view, rev } = await editProjectFilm(root, base, [{ op: 'remove', clip: 'shot2' }]);
    assert.equal(rebased, true);
    assert.deepEqual(onDisk(root).tracks.map((tr) => tr.clips.map((c) => c.id)), [['shot1', 'shot3'], ['music']]);
    assert.deepEqual(onDisk(root).tracks[0].clips[0].overrides, [{ fade: [0.5, 0] }], 'the agent\'s fade stays');
    assert.equal(onDisk(root).tracks[1].clips[0].volume, 0.6);
    /* the film the person sees now is the one they saw with shot2 gone: their next edit is made on it, and a clip
       their own edit changed is no change of the agent's */
    assert.notEqual(view, rev);
    await editProjectFilm(root, view, [{ op: 'set', clip: 'shot3', field: 'at', value: 6 }]);
    assert.equal(onDisk(root).tracks[0].clips[1].at, 6);
    await editProjectFilm(root, view, [{ op: 'remove', clip: 'shot3' }]).then(
      () => assert.fail('shot3 was moved since the film the edit names'),
      (e) => assert.ok(refused(e)),
    );
  });

  await t.test('the same clips, written again with their fields in another order: no change', async () => {
    const root = folder(film([{ src: 'a.mp4', id: 'a', volume: 0.5, at: 2 }]));
    const base = (await readProjectFilm(root)).rev;
    const text = readFileSync(join(root, 'film.html'), 'utf8');
    assert.match(text, /at="2" volume="0.5"/);
    writeFileSync(join(root, 'film.html'), text.replace('at="2" volume="0.5"', 'volume="0.5" at="2"'));
    const { rebased } = await editProjectFilm(root, base, [{ op: 'set', clip: 'a', field: 'volume', value: 0.2 }]);
    assert.equal(rebased, true);
    assert.equal(onDisk(root).tracks[0].clips[0].volume, 0.2);
  });

  await t.test('a track named by its place holding other clips now: refused', async () => {
    const root = folder(start);
    const base = (await readProjectFilm(root)).rev;
    agent(root, film([{ src: 'title.html', id: 'title' }], ...start.tracks.map((tr) => tr.clips)));
    await assert.rejects(editProjectFilm(root, base, [{ op: 'track', track: 1, field: 'muted', value: true }]), refused);
    await assert.rejects(editProjectFilm(root, base, [{ op: 'insert', track: 1, clip: { src: 'tone.m4a', id: 'tone', at: 3 } }]), refused);
    /* by the clip on it, wherever its track is now */
    await editProjectFilm(root, base, [{ op: 'props', edits: [{ clip: 'music', prop: 'muted', value: true }] }]);
    assert.equal(onDisk(root).tracks[2].muted, true);
  });

  await t.test('clips the edit makes are its own to name; a film shown that is not known any more: refused', async () => {
    const root = folder(start);
    const base = (await readProjectFilm(root)).rev;
    agent(root, film(...start.tracks.map((tr) => tr.clips), [{ src: 'title.html', id: 'title' }]));
    await editProjectFilm(root, base, [{ op: 'insert', track: 0, clip: { src: 'end.html', id: 'end', at: 18 } }, { op: 'set', clip: 'end', field: 'at', value: 19 }]);
    assert.equal(onDisk(root).tracks[0].clips.find((c) => c.id === 'end').at, 19);
    await assert.rejects(editProjectFilm(root, 'a-revision-never-read', [{ op: 'remove', clip: 'shot1' }]), (e) => refused(e) && /not known/.test(e.message));
    assert.ok(onDisk(root).tracks[0].clips.some((c) => c.id === 'shot1'));
  });
});

test('a film.html that does not read is never written over', async () => {
  const root = folder('<section><video src="a.mp4"></section>');
  await assert.rejects(editProjectFilm(root, null, [{ op: 'insert', clip: { src: 'a.html' } }]), (e) => e.kind === 'invalid');
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), '<section><video src="a.mp4"></section>');
});

test('an edit against the last complete revision cannot overwrite a temporarily empty file', async () => {
  const root = folder(film([{ src: 'a.html', id: 'a' }]));
  const base = (await readProjectFilm(root)).rev;
  writeFileSync(join(root, 'film.html'), '');
  await assert.rejects(editProjectFilm(root, base, [{ op: 'insert', clip: { src: 'b.html' } }]), (e) => e.kind === 'invalid');
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), '');
});

test('an edit that would break the film is refused with the reason', async () => {
  const root = folder(film([{ src: 'clip.mp4', id: 'clip' }]));
  await assert.rejects(editProjectFilm(root, null, [{ op: 'set', clip: 'clip', field: 'speed', value: 101 }]), (e) => e.kind === 'invalid' && /speed/.test(e.message));
  await assert.rejects(editProjectFilm(root, null, [{ op: 'set', clip: 'clip', field: 'kind', value: 'x' }]), (e) => e.kind === 'invalid');
});

test('editing a clip to 16× saves its speed without changing the source trim', async () => {
  const root = folder(film([{ src: 'clip.mp4', id: 'clip', time: [8, 72] }]));
  const base = (await readProjectFilm(root)).rev;
  await editProjectFilm(root, base, [{ op: 'set', clip: 'clip', field: 'speed', value: 16 }]);
  assert.equal(onDisk(root).tracks[0].clips[0].speed, 16);
  assert.deepEqual(onDisk(root).tracks[0].clips[0].time, [8, 72]);
});

test('move: to another time, an existing track, or a new track; empty tracks go', async () => {
  const root = folder(film([{ src: 'a.html', id: 'a' }], [{ src: 'b.mp4', id: 'b', at: 2 }]));
  let { doc } = await editProjectFilm(root, null, [{ op: 'move', clip: 'a', at: 4.30000000001, track: 1 }]);
  assert.equal(doc.tracks.length, 1, 'the emptied track is gone');
  assert.deepEqual(doc.tracks[0].clips.map((c) => [c.id, c.at]), [['b', 2], ['a', 4.3]]);
  ({ doc } = await editProjectFilm(root, null, [{ op: 'move', clip: 'b', at: 0, newTrack: 0 }]));
  assert.deepEqual(doc.tracks.map((t) => t.clips.map((c) => c.id)), [['b'], ['a']]);
  assert.equal(onDisk(root).tracks[0].clips[0].at, undefined, 'at 0 is not written');
});

test('insert names the clip after its file, never reusing an id', async () => {
  const root = folder(film([{ src: 'assets/hit.wav', id: 'hit' }]));
  const { doc } = await editProjectFilm(root, null, [{ op: 'insert', clip: { src: 'sfx/hit.wav', at: 3, id: 'hit' }, track: 0 }]);
  assert.deepEqual(doc.tracks[0].clips.map((c) => c.id), ['hit', 'hit-2']);
});

test('split keeps the first half and adds the rest right after it, with a new id', async () => {
  const root = folder(film([{ src: 'a.mp4', id: 'shot', at: 1, time: [0, 6], volume: 0.5 }]));
  const { doc } = await editProjectFilm(root, null, [{ op: 'split', clip: 'shot', at: 3, time: [0, 2], restTime: [2, 6] }]);
  assert.deepEqual(doc.tracks[0].clips, [
    { src: 'a.mp4', id: 'shot', at: 1, time: [0, 2], volume: 0.5 },
    { src: 'a.mp4', id: 'a', at: 3, time: [2, 6], volume: 0.5 },
  ]);
});

test('track flags and order', async () => {
  const root = folder(film([{ src: 'a.html', id: 'a' }], [{ src: 'b.wav', id: 'b' }]));
  let { doc } = await editProjectFilm(root, null, [{ op: 'track', track: 1, field: 'muted', value: true }, { op: 'reorder', from: 1, to: 0 }]);
  assert.deepEqual(doc.tracks.map((t) => [t.clips[0].id, Boolean(t.muted)]), [['b', true], ['a', false]]);
  ({ doc } = await editProjectFilm(root, null, [{ op: 'track', track: 0, field: 'muted', value: false }]));
  assert.equal(onDisk(root).tracks[0].muted, undefined);
});

test('the revision follows the text, and Studio writes over the file, the rest of it as it was', async () => {
  const root = folder(filmHtml(film([{ src: 'a.html', id: 'a' }, { src: 'b.html', id: 'b', at: 4 }])).replace('<head>', '<head>\n<!-- mine -->'));
  const { text, rev } = await editProjectFilm(root, null, [{ op: 'set', clip: 'a', field: 'at', value: 2 }]);
  assert.equal(rev, revOf(readFileSync(join(root, 'film.html'), 'utf8')));
  assert.ok(text.includes('<!-- mine -->') && text.includes('<iframe id="a" src="a.html" at="2"></iframe>') && text.includes('<iframe id="b" src="b.html" at="4"></iframe>'));
});
