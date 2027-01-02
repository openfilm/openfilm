import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { applyOps, filmHtml, readFilmFile } from '@openfilm/film';
import { adjustOf, chainOf, lutParts, newCtf, withAdjust } from 'openfilm/color';
import { clipMoved, copyColors, movedColors, pasteWithColors } from '../src/lib/clip-clipboard.ts';
import { adjustWrite, prepareColorWrite } from '../src/lib/clip-color.ts';
import { recorded } from '../src/lib/match-path.mjs';

// Exercise the actual editor journal and film serializer, replacing only its page transport and Vite raw imports.
const hook = registerHooks({
  resolve(spec, context, next) {
    if (context.parentURL?.endsWith('/color-files.ts') && (spec.endsWith('?raw') || spec === '@openfilm/film/page' || spec === 'openfilm/studio')) {
      return { url: `fixture:${spec}`, shortCircuit: true };
    }
    return next(spec, context);
  },
  load(url, context, next) {
    if (!url.startsWith('fixture:')) return next(url, context);
    const source = url.endsWith('?raw') ? 'export default ""' : url.endsWith('studio') ? 'export class ApiError extends Error {}' : 'export const filmApi = {}';
    return { format: 'module', source, shortCircuit: true };
  },
});
const { readColorTexts, writeColorFiles } = await import('../src/lib/color-files.ts');
const { filmApi } = await import('fixture:@openfilm/film/page');
hook.deregister();

const shot = 'looks/shot-other.1.ctf', match = 'looks/match-other.ctf';
const source = new Map([['looks/in-rec709.ctf', newCtf('in')], [shot, withAdjust(null, { exposure: 1 }, 'shot-other.1')],
  [match, newCtf('match')], ['looks/out-rec709.ctf', newCtf('out')]]);
const clip = { id: 'other', src: 'other.mp4', time: [0, 4],
  style: `--of-lut: ${[...source.keys()].map(p => `url(${p})`).join(' ')}; --of-shot-file: other looks%2Fshot-other.1.ctf; --of-match-file: other looks%2Fmatch-other.ctf` };
const noCues = async () => null;

test('moving a clip without a media source does not invent a path', () => {
  const title = { id: 'title', style: 'opacity: .5' };
  assert.deepEqual(clipMoved(title, '', 'timelines/B'), title);
});

test('occupied ids and earlier inserts reserve distinct ownership in one paste', () => {
  const used = new Set(['other']), files = [];
  const moved = [1, 2].map(() => clipMoved(clip, '', 'timelines/B', movedColors(clip, used, files)));
  const film = applyOps({ stage: { w: 640, h: 360 }, tracks: [{ clips: [clip] }] },
    moved.map(clip => ({ op: 'insert', clip, track: 0 })));
  const clips = readFilmFile(filmHtml(film)).value.tracks[0].clips;
  assert.equal(new Set(files.map(f => f.path)).size, 8);
  for (const [i, id] of ['other-2', 'other-3'].entries()) {
    const pasted = clips.find(c => c.id === id);
    assert.equal(recorded(pasted, 'shot'), files[i * 4 + 1].path);
    assert.equal(recorded(pasted, 'match'), files[i * 4 + 2].path);
  }
});

function destination(id, initial = [], texts = source, copied = clip) {
  const disk = new Map(initial);
  filmApi.readPage = async (_, p) => disk.has(p) ? { text: disk.get(p), rev: disk.get(p) } : null;
  filmApi.writePage = async (_, p, text, rev) => {
    if ((disk.get(p) ?? null) !== rev) throw new Error(`revision conflict: ${p}`);
    if (text === null) disk.delete(p); else disk.set(p, text);
    return text;
  };
  const files = [];
  const moved = clipMoved(copied, '', 'timelines/B', movedColors(copied, new Set(['existing']), files));
  const snapshot = copyColors([copied], async p => ({ text: texts.get(p) }));
  const write = writes => writeColorFiles(id, writes);
  return { disk, moved, files, snapshot, write };
}

for (const collision of [false, true]) {
  test(`paste into ${collision ? 'a folder with unrelated files' : 'an empty folder'} survives reopen, edit and history`, async () => {
    const id = `paste-${collision}`;
    const initial = collision ? new Map(source).set(shot, withAdjust(null, { exposure: -1 }, 'shot-other.1')) : new Map();
    const { disk, moved, files, snapshot, write } = destination(id, initial);
    let journal, html;
    const why = await pasteWithColors(snapshot, files, write, noCues, async step => {
      journal = step;
      const film = applyOps({ stage: { w: 640, h: 360 }, tracks: [{ clips: [] }] }, [{ op: 'insert', clip: moved, track: 0 }]);
      html = filmHtml(film);
      return null;
    });
    assert.equal(why, null);
    const reopened = readFilmFile(html).value.tracks[0].clips[0];
    assert.equal(reopened.id, 'other');
    const paths = chainOf(reopened.style);
    assert.deepEqual(paths.map(p => disk.get(p)), [...source.values()]);
    assert.ok(paths.every(p => p.startsWith('looks/') && !source.has(p)));
    assert.equal(recorded(reopened, 'shot'), paths[1]);
    assert.equal(recorded(reopened, 'match'), paths[2]);
    const asked = adjustWrite([reopened], p => disk.get(p), () => ({ exposure: .6 }), {});
    const edit = await prepareColorWrite(asked, [reopened], paths => readColorTexts(id, paths));
    assert.deepEqual(edit.files.map(f => f.path), [paths[1]]);
    const adjusted = await write(edit.files);
    assert.equal(adjustOf(disk.get(paths[1])).exposure, .6);
    if (collision) assert.equal(adjustOf(disk.get(shot)).exposure, -1);
    assert.equal(await adjusted.undo(), null);
    assert.equal(adjustOf(disk.get(paths[1])).exposure, 1);
    assert.equal(await journal.undo(), null);
    assert.deepEqual(disk, initial);
    assert.equal(await journal.redo(), null);
    assert.deepEqual(paths.map(p => disk.get(p)), [...source.values()]);
    assert.equal(await adjusted.redo(), null);
    assert.equal(adjustOf(disk.get(paths[1])).exposure, .6);
    for (const [path, text] of initial) assert.equal(disk.get(path), text);
  });
}

test('a mixed LUT paste keeps its original, same-name files and undo/redo', async () => {
  const original = 'looks/luts/Over.cube', active = 'looks/luts/Over~70-85.cube';
  const texts = new Map([[original, 'original cube'], [active, 'mixed cube']]);
  const mixed = { ...clip, style: `--of-lut: url(${active})` };
  const initial = new Map([[original, 'destination original'], [active, 'destination mixed']]);
  const { disk, moved, files, snapshot, write } = destination('paste-mixed', initial, texts, mixed);
  let journal, html;
  const why = await pasteWithColors(snapshot, files, write, noCues, async step => {
    journal = step;
    html = filmHtml(applyOps({ stage: { w: 640, h: 360 }, tracks: [{ clips: [] }] }, [{ op: 'insert', clip: moved, track: 0 }]));
    return null;
  });
  assert.equal(why, null);
  assert.equal(files.length, 2);
  const reopened = readFilmFile(html).value.tracks[0].clips[0];
  const [path] = chainOf(reopened.style);
  const parts = lutParts(path);
  assert.equal(parts.strength, 70);
  assert.equal(parts.skin, 85);
  assert.equal(parts.file, files.find(f => f.url === original)?.path);
  assert.equal(disk.get(path), 'mixed cube');
  assert.equal(disk.get(parts.file), 'original cube');
  assert.equal(disk.get(original), 'destination original');
  assert.equal(disk.get(active), 'destination mixed');
  assert.equal(await journal.undo(), null);
  assert.deepEqual(disk, initial);
  assert.equal(await journal.redo(), null);
  assert.equal(disk.get(path), 'mixed cube');
  assert.equal(disk.get(parts.file), 'original cube');
  for (const [path, text] of initial) assert.equal(disk.get(path), text);
});

test('missing source, occupied private path or refused insert leaves the destination unchanged', async () => {
  const { disk, files, snapshot, write } = destination('paste-fail', source);
  const missing = copyColors([clip], async () => { throw new Error('missing source'); });
  assert.equal(await pasteWithColors(missing, files, assert.fail, noCues, assert.fail), 'missing source');
  assert.equal(await pasteWithColors(snapshot, files, write, noCues, async () => 'insert refused'), 'insert refused');
  assert.deepEqual(disk, source);
  disk.set(files[1].path, 'occupied');
  const before = new Map(disk);
  // Rollback cached a negative read. The server still has to refuse the new occupant.
  assert.equal(await pasteWithColors(snapshot, files, write, noCues, assert.fail), `revision conflict: ${files[1].path}`);
  assert.deepEqual(disk, before);
  const coldWrite = writes => writeColorFiles('paste-cold', writes);
  assert.match(await pasteWithColors(snapshot, files, coldWrite, noCues, assert.fail), /already exists/);
  assert.deepEqual(disk, before);
});
