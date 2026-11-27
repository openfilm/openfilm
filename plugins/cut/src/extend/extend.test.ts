import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cut, publishCut, wordsIn, type CutState } from './index.ts';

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
});

test('Cut tells the plugins that read it what it has, only when that changes, and edits and seeks for them while open', async () => {
  const state: CutState = { projectId: 'p1', clips: [{ id: 'a', kind: 'video', src: 'assets/a.mp4', startMs: 0, endMs: 2000 }], film: null, timeMs: 0 };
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

test('words for people in the language shown, else English, else the first said', () => {
  assert.equal(wordsIn('Color', 'zh-CN'), 'Color');
  assert.equal(wordsIn({ en: 'Color', 'zh-CN': '颜色' }, 'zh-CN'), '颜色');
  assert.equal(wordsIn({ en: 'Color', es: 'Color (es)' }, 'es-MX'), 'Color (es)');
  assert.equal(wordsIn({ en: 'Color' }, 'ja'), 'Color');
  assert.equal(wordsIn({ ko: '색' }, 'ja'), '색');
});
