import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cut, filesWrong, laneHeight, publishCut, wordsIn, type CutDraft, type CutFile, type CutState } from './index.ts';

const Section = () => null;
const Head = () => null;
const Body = () => null;

test('what a plugin adds to Cut is checked, replaced by the same plugin and id, and taken away by what add returns', () => {
  const told: number[] = [];
  const stop = cut.inspector.subscribe(() => told.push(cut.inspector.list().length));
  const off = cut.inspector.add({ plugin: 'grade', id: 'color', title: { en: 'Color', 'zh-CN': '颜色' }, Section });
  assert.deepEqual(cut.inspector.list().map((s) => `${s.plugin}:${s.id}`), ['grade:color']);
  /* the same plugin and id again: the newer one, in place of the older */
  const newer = cut.inspector.add({ plugin: 'grade', id: 'color', title: 'Color', Section });
  assert.equal(cut.inspector.list().length, 1);
  assert.equal(cut.inspector.list()[0]!.title, 'Color');
  /* one someone made is named by its uid */
  const other = cut.inspector.add({ plugin: 'alice/looks', id: 'film-grain', title: 'Grain', Section });
  assert.deepEqual(cut.inspector.list().map((s) => s.plugin), ['grade', 'alice/looks']);
  /* the older one's way to take it away no longer takes the newer */
  off();
  assert.equal(cut.inspector.list().length, 2);
  newer();
  other();
  assert.deepEqual(cut.inspector.list(), []);
  assert.deepEqual(told, [1, 1, 2, 1, 0]);
  stop();
  for (const wrong of [
    { plugin: 'Grade', id: 'color', title: 'x', Section },
    { plugin: 'grade', id: 'a/b', title: 'x', Section },
    { plugin: 'grade', id: 'color', title: '', Section },
    { plugin: 'grade', id: 'color', title: 'x', Section: 'div' },
  ]) assert.throws(() => cut.inspector.add(wrong as never), /Cut: what was added is not taken/);
  assert.throws(() => cut.lanes.add({ plugin: 'grade', id: 'keys', height: 2, Head, Body }), /height is not 8–400 px/);
  const lane = cut.lanes.add({ plugin: 'grade', id: 'keys', height: 24, Head, Body });
  assert.equal(cut.lanes.list().length, 1);
  lane();
  /* a height worked out for the clip in hand (as many rows as it has), kept within 8–400 px */
  const clip = { id: 'a', kind: 'video' as const, src: 'assets/a.mp4', startMs: 0, endMs: 2000 };
  const now: CutState = { projectId: 'p1', clips: [clip], film: null, timeMs: 0, fps: 30 };
  const rows = cut.lanes.add({ plugin: 'grade', id: 'rows', height: (c) => (c.id === 'a' ? 900 : 18), Head, Body });
  assert.equal(laneHeight(cut.lanes.list()[0]!, clip, now), 400);
  assert.equal(laneHeight(cut.lanes.list()[0]!, { ...clip, id: 'b' }, now), 18);
  rows();
});

test('Cut tells the plugins that read it what it has, only when that changes, and edits and seeks for them while open', async () => {
  const state: CutState = { projectId: 'p1', clips: [{ id: 'a', kind: 'video', src: 'assets/a.mp4', startMs: 0, endMs: 2000 }], film: null, timeMs: 0, fps: 30 };
  let heard = 0;
  const stop = cut.subscribe(() => { heard += 1; });
  assert.equal(await cut.edit([{ clip: 'a', prop: 'style', value: 'filter: none' }]), 'Cut is not open.');
  const asked: unknown[] = [];
  const seeks: number[] = [];
  publishCut(state, { edit: async (changes) => { asked.push(changes); return null; }, seek: (ms) => { seeks.push(ms); } });
  assert.equal(cut.state(), state);
  /* the same again, made anew: nothing to tell */
  publishCut({ ...state, clips: state.clips.map((c) => ({ ...c })) }, { edit: async () => null, seek: () => {} });
  assert.equal(heard, 1);
  assert.equal(cut.state(), state);
  publishCut({ ...state, timeMs: 40 }, { edit: async (changes) => { asked.push(changes); return null; }, seek: (ms) => { seeks.push(ms); } });
  assert.equal(heard, 2);
  assert.equal(await cut.edit([{ clip: 'a', prop: 'volume', value: 0.5 }]), null);
  cut.seek(1200);
  assert.deepEqual([asked, seeks], [[[{ clip: 'a', prop: 'volume', value: 0.5 }]], [1200]]);
  publishCut(null, null);
  assert.equal(cut.state(), null);
  assert.equal(heard, 3);
  stop();
});

test('a change writes the files beside film.html it names in the same step, and a clip is shown as a draft would grade it', async () => {
  const state: CutState = { projectId: 'p1', clips: [{ id: 'a', kind: 'video', src: 'assets/a.mp4', startMs: 0, endMs: 2000 }], film: null, timeMs: 0, fps: 30 };
  const asked: [unknown, readonly CutFile[] | undefined][] = [];
  const shown: [string, CutDraft | null][] = [];
  /* Cut not open: nothing is shown, nothing written */
  cut.preview('a', { style: '--of-lut: url(looks/shot-a.ctf)' });
  assert.equal(await cut.edit([], [{ path: 'looks/shot-a.ctf', text: '<ProcessList/>' }]), 'Cut is not open.');
  publishCut(state, {
    edit: async (changes, files) => { asked.push([changes, files]); return null; },
    seek: () => {},
    preview: (clip, draft) => { shown.push([clip, draft]); },
  });
  const style = '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)';
  const files = [{ path: 'looks/shot-a.ctf', text: '<ProcessList id="shot-a"/>' }];
  assert.equal(await cut.edit([{ clip: 'a', prop: 'style', value: style }], files), null);
  /* no files: none passed on */
  assert.equal(await cut.edit([{ clip: 'a', prop: 'volume', value: 1 }], []), null);
  assert.deepEqual(asked, [[[{ clip: 'a', prop: 'style', value: style }], files], [[{ clip: 'a', prop: 'volume', value: 1 }], undefined]]);
  /* a path out of the film's folder, hidden, an address, or twice: refused before Cut is asked */
  for (const wrong of [
    [{ path: '../secret.ctf', text: '' }], [{ path: '/etc/x.ctf', text: '' }], [{ path: '.openfilm/x', text: '' }], [{ path: 'looks/.x.ctf', text: '' }],
    [{ path: 'https://x.dev/a.ctf', text: '' }], [{ path: 'looks\\a.ctf', text: '' }], [{ path: 'looks//a.ctf', text: '' }], [{ path: 'looks/a.ctf' }],
    [{ path: 'a.ctf', text: '' }, { path: 'a.ctf', text: '' }],
  ]) assert.match(await cut.edit([], wrong as never) ?? '', /^Cut: /, JSON.stringify(wrong));
  assert.equal(asked.length, 2);
  assert.equal(filesWrong(undefined), null);
  assert.equal(filesWrong(files), null);
  cut.preview('a', { style, files });
  cut.preview('a', null);
  cut.preview('a', { style: 3 } as never);
  cut.preview('a', { style, files: [{ path: '../x', text: '' }] });
  assert.deepEqual(shown, [['a', { style, files }], ['a', null]]);
  publishCut(null, null);
  cut.preview('a', null);
  assert.equal(shown.length, 2);
});

test('words for people in the language shown, else English, else the first said', () => {
  assert.equal(wordsIn('Color', 'zh-CN'), 'Color');
  assert.equal(wordsIn({ en: 'Color', 'zh-CN': '颜色' }, 'zh-CN'), '颜色');
  assert.equal(wordsIn({ en: 'Color', es: 'Color (es)' }, 'es-MX'), 'Color (es)');
  assert.equal(wordsIn({ en: 'Color' }, 'ja'), 'Color');
  assert.equal(wordsIn({ ko: '색' }, 'ja'), '색');
});
