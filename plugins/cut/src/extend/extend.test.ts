import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cut, filesWrong, laneHeight, publishCut, showSection, wordsIn, type CutDraft, type CutFile, type CutState } from './index.ts';
import { audioClips, audioDraftOf } from './audio.ts';
import { filmShape, layoutTracks, type FilmDoc } from '@openfilm/film/page';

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
  const now: CutState = { projectId: 'p1', clips: [clip], audio: [], playing: false, film: null, timeMs: 0, fps: 30 };
  const rows = cut.lanes.add({ plugin: 'grade', id: 'rows', height: (c) => (c.id === 'a' ? 900 : 18), Head, Body });
  assert.equal(laneHeight(cut.lanes.list()[0]!, clip, now), 400);
  assert.equal(laneHeight(cut.lanes.list()[0]!, { ...clip, id: 'b' }, now), 18);
  rows();
});

test('Cut tells the plugins that read it what it has, only when that changes, and edits and seeks for them while open', async () => {
  const state: CutState = { projectId: 'p1', clips: [{ id: 'a', kind: 'video', src: 'assets/a.mp4', startMs: 0, endMs: 2000 }], audio: [], playing: false, film: null, timeMs: 0, fps: 30 };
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
  const state: CutState = { projectId: 'p1', clips: [{ id: 'a', kind: 'video', src: 'assets/a.mp4', startMs: 0, endMs: 2000 }], audio: [], playing: false, film: null, timeMs: 0, fps: 30 };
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

test('a section goes in a section Cut has, or is a tab, and is for clips in hand', () => {
  assert.equal(showSection({ plugin: 'example', id: 'mix', title: 'Mix', Section, when: () => true }, []), false);
  const mine = { plugin: 'example', id: 'mix', title: 'Mix', Section };
  cut.inspector.add({ ...mine, within: 'speech' })();
  assert.throws(() => cut.inspector.add({ ...mine, within: 'nowhere' as 'speech' }), /no section "nowhere"/);
});

test('the placed sounds are offered, including the audio of videos', () => {
  const film: FilmDoc = { stage: { w: 1280, h: 720 }, tracks: [
    { clips: [
      { id: 'face', src: 'talk.mp4', time: [1, 5], at: 2, speed: 2, reverse: true, volume: 0.5 },
      { id: 'silent', src: 'silent.mp4', time: [0, 4], at: 4 },
    ] },
    { locked: true, clips: [{ id: 'voice', src: 'talk.mp4', sound: true, stream: 2, time: [0, 4] }] },
    { muted: true, clips: [{ id: 'music', src: 'music/bed.wav', time: [2, 8] }] },
    { clips: [{ id: 'off', src: 'sfx/door.wav', time: [0, 1], disabled: true }] },
  ] };
  const tracks = layoutTracks(filmShape(film, [], new Map([
    ['talk.mp4', { audio: true, sounds: 2 }], ['silent.mp4', { audio: false }],
  ]), true));
  const clips = audioClips(tracks);
  assert.equal(clips.length, 4);
  assert.deepEqual(clips.find((c) => c.id === 'face'), {
    id: 'face', src: 'talk.mp4', kind: 'video', title: 'talk.mp4', startMs: 2000, endMs: 4000, inMs: 1000, speed: 2,
    volume: 0.5, reverse: true, stream: 1, role: 'footage', muted: false, locked: false,
  });
  assert.equal(clips.find((c) => c.id === 'voice')?.locked, true);
  assert.equal(clips.find((c) => c.id === 'voice')?.stream, 2);
  assert.equal(clips.find((c) => c.role === 'music')?.muted, true);
  assert.equal(clips.find((c) => c.role === 'sfx')?.muted, true);
});

test('auditioning several sounds is independent of committing the edit and shares Cut playback', async () => {
  const state: CutState = { projectId: 'p1', clips: [], audio: [], playing: false, film: null, timeMs: 0, fps: 30 };
  const previews: unknown[] = [], edits: unknown[] = [], playback: unknown[] = [];
  const host = {
    edit: async (changes: unknown) => { edits.push(changes); return null; },
    previewAudio: (changes: unknown) => { previews.push(changes); },
    seek: () => {}, play: (ms?: number) => { playback.push(ms); }, pause: () => { playback.push('stop'); },
  };
  const changes = [
    { clip: 'face', prop: 'volume', value: 1.2 }, { clip: 'face', prop: 'voiceClean', value: 0.4 },
    { clip: 'bed', prop: 'volumeKeys', value: [[2, 0.25, 'ease-in'], [4, 1]] },
  ];
  publishCut(state, host);
  cut.previewAudio(changes);
  cut.play(1234);
  publishCut({ ...state, playing: true }, host);
  assert.equal(cut.state()?.playing, true);
  cut.previewAudio(null);
  cut.pause();
  assert.deepEqual(edits, []);
  assert.deepEqual(audioDraftOf(changes), new Map([
    ['face', { volume: 1.2, voiceClean: 0.4 }], ['bed', { volumeKeys: changes[2]!.value }],
  ]));
  assert.equal(audioDraftOf([{ clip: 'face', prop: 'voiceClean', value: 2 }, { clip: 'a', prop: 'volume', value: NaN },
    { clip: 'x', prop: 'volumeKeys', value: [[0, -1]] }]), null);
  assert.equal(await cut.edit(changes), null);
  assert.deepEqual(edits, [changes]);
  publishCut(null, null);
  cut.previewAudio(changes);
  cut.play();
  assert.deepEqual(previews, [changes, null]);
  assert.deepEqual(playback, [1234, 'stop']);
});
