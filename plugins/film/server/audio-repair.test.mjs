import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { audioRepairOf, clipAudio, clipMix, filmHtml, isAudioRepair, readFilmFile } from '../lib/film-doc.mjs';
import { filmClosure, folderView, timelineFiles } from './closure.mjs';
import { compoundOf, dissolvedOf } from './compound.mjs';
import { applyOps } from './ops.mjs';
import { clipFiles, fitTaken } from './saved-clips.mjs';
import { movedFilmText } from './timelines.mjs';

const source = "assets/music/it's #1 & 2.wav";
const repair = { src: 'assets/repairs/a.wav', source, stream: 1, settings: { denoise: 40, wind: 30, room: 10, declip: 0 } };
const sound = () => ({ id: 'a', src: source, time: [1, 5], speed: 2, volume: .7, overrides: [{ fade: [.2, .1], voiceClean: .25 }] });
const film = (clip = sound()) => ({ tracks: [{ clips: [clip] }] });
const edit = (prop, value, clip = 'a') => ({ op: 'props', edits: [{ clip, prop, value }] });
function read(html) {
  const parsed = readFilmFile(html);
  assert.deepEqual(parsed.problems, []);
  return parsed.value;
}
const repaired = () => applyOps(film(), [edit('audioRepair', repair)]);

test('a repair survives splits, trim extension and mix edits and can be cleared on either half', () => {
  const doc = applyOps(repaired(), [
    edit('volumeKeys', [[1, 1], [4, .5, 'ease-in'], [5, 1]]),
    { op: 'split', clip: 'a', left: { end: 3 }, right: { start: 3, at: 1 }, rightId: 'b' },
    edit('start', 0), edit('at', 1.5, 'b'), edit('voiceClean', null, 'b'),
  ]);
  const saved = read(filmHtml(doc));
  const [left, right] = saved.tracks[0].clips;
  assert.deepEqual(left.time, [0, 3]);
  assert.deepEqual(right.time, [3, 5]);
  for (const clip of [left, right]) {
    assert.equal(clip.src, source);
    assert.equal(clip.speed, 2);
    assert.equal(clip.volume, .7);
    assert.equal(clipMix(clip).role, 'music');
    assert.deepEqual(audioRepairOf(clip), repair);
    assert.ok(clip.overrides[0].volume.length);
  }
  assert.equal(clipMix(left).chain[0].amount, .25);
  assert.equal(clipMix(right).chain, undefined);
  const { audioRepair, ...rest } = left.overrides[0];
  applyOps(saved, [edit('audioRepair', null)]);
  assert.deepEqual(left.overrides, [rest]);
  assert.deepEqual(audioRepairOf(right), repair);
  const undo = applyOps(saved, [edit('audioRepair', audioRepair)]);
  assert.deepEqual(undo, read(filmHtml(doc)));
});

test('repairs are bound to the original file and stream, including a detached reversed video sound', () => {
  const source = 'assets/movie.mp4';
  const value = { src: repair.src, source, stream: 2 };
  const detached = { id: 'a', src: source, sound: true, stream: 2, reverse: true };
  const doc = read(filmHtml(applyOps(film(detached), [edit('audioRepair', value)])));
  const clip = doc.tracks[0].clips[0];
  assert.deepEqual(audioRepairOf(clip), value);
  assert.equal(clip.reverse, true);
  assert.equal(audioRepairOf({ ...clip, stream: 1 }), null);
  assert.throws(() => applyOps(doc, [edit('audioRepair', { ...value, stream: 1 })]), /source changed/);
  assert.throws(() => applyOps(doc, [edit('audioRepair', repair)]), /source changed/);
  applyOps(doc, [edit('src', 'assets/new.mp4')]);
  assert.equal(clip.overrides, undefined);
  assert.equal(clip.src, 'assets/new.mp4');
  for (const invalid of [{ src: '/absolute.wav' }, { src: 'https://example.com/a.wav' }, { src: 'a.mp4' },
    { src: 'assets/../../a.wav' }, { settings: { denoise: 101 } }, { stream: 0 }]) {
    assert.equal(isAudioRepair({ ...repair, ...invalid }), false);
    assert.throws(() => applyOps(film(), [edit('audioRepair', { ...repair, ...invalid })]), /audioRepair/);
  }
});

test('a compound, a moved timeline and its dependencies keep both source and optional repaired media', async t => {
  const doc = repaired();
  const folder = 'timelines/Cut';
  const moved = movedFilmText(filmHtml(doc), '', folder);
  const child = read(moved).tracks[0].clips[0];
  assert.deepEqual(audioRepairOf(child), { ...repair, src: '../../' + repair.src, source: '../../' + source });
  assert.deepEqual(read(movedFilmText(moved, folder, '')), read(filmHtml(doc)));
  const group = compoundOf(doc, ['a'], { a: 2 }, 'parts/group');
  assert.deepEqual(audioRepairOf(group.film.tracks[0].clips[0]), audioRepairOf(child));
  const outer = applyOps(structuredClone(doc), group.ops);
  const unpacked = applyOps(outer, dissolvedOf(outer, 'group', group.film, 'parts/group'));
  assert.deepEqual(audioRepairOf(unpacked.tracks[0].clips[0]), repair);
  const root = mkdtempSync(join(tmpdir(), 'of-repair-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (name, text) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  write(source, 'source');
  write(repair.src, 'clean');
  write('film.html', filmHtml(doc));
  write(folder + '/film.html', moved);
  assert.deepEqual((await clipFiles(root, doc.tracks[0].clips[0])).sort(), [source, repair.src].sort());
  const taken = await fitTaken(root, { clip: { ...doc.tracks[0].clips[0], src: 'saved/song/' + source } });
  assert.deepEqual(audioRepairOf(taken.clip), { ...repair, src: 'saved/song/' + repair.src, source: 'saved/song/' + source });
  const used = async () => [...(await filmClosure(folderView(root))).keys()].sort();
  assert.deepEqual(await used(), [source, repair.src, 'film.html'].sort());
  assert.deepEqual([...(await timelineFiles(root, folder))].sort(), [source, repair.src, folder + '/film.html'].sort());
  rmSync(join(root, repair.src));
  assert.deepEqual(await used(), [source, 'film.html'].sort());
  assert.deepEqual([...(await timelineFiles(root, folder))].sort(), [source, folder + '/film.html'].sort());
});

test('dissolving a trimmed reversed clip preserves the matching part of the repaired sound', () => {
  const src = 'assets/v.mp4';
  const audioRepair = { source: src, src: repair.src, stream: 1 };
  const doc = film({ ...sound(), src, reverse: true, overrides: [{ audioRepair }] });
  const group = compoundOf(doc, ['a'], { a: 2 }, 'parts/group');
  const outer = applyOps(doc, group.ops);
  outer.tracks[0].clips[0].time = [.25, 1.25];
  const clip = applyOps(outer, dissolvedOf(outer, 'group', group.film, 'parts/group')).tracks[0].clips[0];
  assert.deepEqual(clip.time, [2.5, 4.5]);
  assert.deepEqual(audioRepairOf(clip), audioRepair);
});

test('inspector audio edits and Sound repairs survive each other and the saved file', () => {
  const audio = { denoise: .35, preservesPitch: false };
  const doc = applyOps(repaired(), [edit('audio', audio), edit('voiceClean', .5), edit('volumeKeys', [[1, .8], [5, 1]])]);
  const saved = read(filmHtml(doc));
  const clip = saved.tracks[0].clips[0];
  assert.deepEqual(clipAudio(clip), audio);
  assert.deepEqual(clipMix(clip), { role: 'music', chain: [{ name: 'voice-clean', amount: .5 }] });
  assert.deepEqual(audioRepairOf(clip), repair);
  applyOps(saved, [edit('audio', null)]);
  assert.equal(clipAudio(clip), null);
  assert.deepEqual(audioRepairOf(clip), repair);
  assert.equal(clipMix(clip).chain[0].amount, .5);
});
