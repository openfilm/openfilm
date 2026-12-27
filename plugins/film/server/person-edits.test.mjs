import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio } from 'openfilm/server';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { changeProjectFilm, editProjectFilm, settleProjectFilm } from './film.mjs';
import * as personEdits from './person-edits.mjs';
import { createTimeline, deleteTimeline, makeMainTimeline } from './timelines.mjs';

/** The note for `agent` (an agent in a terminal by default), passed on: it is told. The line, or null. */
const tell = (root, agent = 'pid:1') => {
  const note = personEdits.noteFor(root, agent);
  if (note) personEdits.noteSaid(note.id);
  return note?.line ?? null;
};

let studio, scratch;
before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'of-person-edits-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  process.env.OPENFILM_TRASH_DIR = join(scratch, 'trash');
  mkdirSync(process.env.OPENFILM_TRASH_DIR);
  studio = await startStudio({ port: 0, openBrowser: () => {} });
});
after(async () => { await studio.close(); rmSync(scratch, { recursive: true, force: true }); });

const api = (path, { method = 'GET', body } = {}) => fetch(`${studio.origin}${path}`, {
  method,
  headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
/** A page showing the project (its watcher runs while one does), until closed. */
const watch = (id) => new WebSocket(`${studio.origin.replace(/^http/, 'ws')}/api/projects/${id}/events`, { headers: { 'x-studio-key': studio.key } });
const read = (root) => readFilmFile(readFileSync(join(root, 'film.html'), 'utf8')).value;
const clips = (root) => read(root)?.tracks.flatMap((t) => t.clips) ?? [];
const clip = (v, id) => v.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
const ids = (v) => v.tracks.map((t) => t.clips.map((c) => c.id));
const write = (root, v) => writeFileSync(join(root, 'film.html'), filmHtml(v));
const page = (id, extra = {}) => ({ id, src: `${id}.html`, box: { x: 0, y: 0, w: 640, h: 360 }, ...extra });
const F = (...tracks) => ({ stage: { w: 1920, h: 1080 }, tracks: tracks.map((c) => ({ clips: c })) });
/** A project folder with `start` as the agent wrote it, Studio having read it. */
async function project(start) {
  const root = mkdtempSync(join(scratch, 'p-'));
  write(root, start);
  await settleProjectFilm(root);
  return root;
}
/** Wait until `ok()` (the folder watcher settles a write in about a tenth of a second). */
async function until(ok, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (ok()) return;
  assert.fail('waited too long');
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('in Studio: the person edits while the agent writes film.html whole from an older copy; both edits stay, and the agent is told once', { timeout: 30_000 }, async () => {
  const { project: made } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Turn') } })).json();
  const agentFilm = F([page('title'), page('card', { at: 4, box: { x: 0, y: 0, w: 960, h: 540 } })]);
  const copy = filmHtml(agentFilm);
  writeFileSync(join(made.path, 'film.html'), copy);
  const shown = watch(made.id);
  await new Promise((r) => { shown.onopen = r; });
  await pause(300);

  /* the agent's `openfilm film look`, before it writes, as `pid:42` */
  const kept = async () => (await api(`/api/kept?folder=${encodeURIComponent(made.path)}&agent=pid:42`)).json();
  assert.equal((await kept()).line, null);
  const now = await (await api(`/api/projects/${made.id}`)).json();
  const edited = await api(`/api/plugins/film/projects/${made.id}/edit`, { method: 'POST', body: { base: now.rev, ops: [
    { op: 'props', edits: [{ clip: 'title', prop: 'box', value: { x: 300, y: 120, w: 640, h: 360 } }, { clip: 'title', prop: 'at', value: 2 }] },
  ] } });
  assert.equal(edited.status, 200);
  await pause(300);

  const theirs = structuredClone(agentFilm);
  theirs.tracks[0].clips[1].box.w = 1200;
  /* half a file first (it is writing): never written over */
  writeFileSync(join(made.path, 'film.html'), filmHtml(theirs).slice(0, 200));
  await pause(400);
  assert.equal(readFileSync(join(made.path, 'film.html'), 'utf8'), filmHtml(theirs).slice(0, 200));
  writeFileSync(join(made.path, 'film.html'), filmHtml(theirs));
  await until(() => clips(made.path).find((c) => c.id === 'title')?.at === 2);
  const [title, card] = clips(made.path);
  assert.deepEqual(title.box, { x: 300, y: 120, w: 640, h: 360 });
  assert.equal(card.box.w, 1200);

  const said = await kept();
  assert.match(said.line, /clip title at/);
  assert.match(said.line, /clip title box\.x/);
  /* not said passed on: given again; said: not again */
  assert.match((await kept()).line, /clip title at/);
  const again = await kept();
  assert.deepEqual(await (await api('/api/kept/said', { method: 'POST', body: { id: again.id } })).json(), { ok: true });
  assert.equal((await kept()).line, null);

  /* what the agent wrote and the merge are kept aside in the history, in no list of versions */
  const git = (...args) => execFileSync('git', ['--git-dir', join(made.path, '.openfilm', 'history'), ...args], { encoding: 'utf8' });
  const ref = git('for-each-ref', '--format=%(refname)', 'refs/openfilm/merges/').trim();
  assert.equal(git('show', `${ref}:agent.html`), filmHtml(theirs));
  assert.equal(git('show', `${ref}:merged.html`), readFileSync(join(made.path, 'film.html'), 'utf8'));
  const history = await api(`/api/projects/${made.id}/history`);
  assert.equal(history.status, 200);
  const { versions } = await history.json();
  assert.ok(Array.isArray(versions) && !JSON.stringify(versions).includes(git('rev-parse', ref).trim()));
  shown.close();
});

test('a chat turn undone: what the turn added goes, the person\'s edit made since stays, and the film is not written again', { timeout: 30_000 }, async () => {
  const { project: made } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Undone') } })).json();
  const found = filmHtml(F([page('title')]));
  writeFileSync(join(made.path, 'film.html'), found);
  const shown = watch(made.id);
  await new Promise((r) => { shown.onopen = r; });
  await pause(300);
  /* the turn adds a clip; as it settles, the app hands it over (history-turns.mjs), the film as it found it in its hold */
  writeFileSync(join(made.path, 'film.html'), filmHtml(F([page('title'), page('end', { at: 5 })])));
  await pause(400);
  const hold = join(made.path, '.openfilm', 'cache', 'turn-files', 'local-u1');
  mkdirSync(hold, { recursive: true });
  writeFileSync(join(hold, 'film.html'), found);
  const kept = await api(`/api/projects/${made.id}/history/turns/local%3Au1`, { method: 'POST', body: { agent: 'claude', files: [{ path: 'film.html', before: { kind: 'text' } }] } });
  assert.deepEqual(await kept.json(), { files: 1 });
  assert.deepEqual((await (await api(`/api/projects/${made.id}/history/turns`)).json()).turns.map((t) => [t.turn, t.undone]), [['local:u1', false]]);
  /* the person, after it: the title moved */
  const now = await (await api(`/api/projects/${made.id}`)).json();
  const edited = await api(`/api/plugins/film/projects/${made.id}/edit`, { method: 'POST', body: { base: now.rev, ops: [{ op: 'props', edits: [{ clip: 'title', prop: 'at', value: 2 }] }] } });
  assert.equal(edited.status, 200);
  await pause(300);

  const undone = await api(`/api/projects/${made.id}/history/turns/local%3Au1/undo`, { method: 'POST' });
  assert.deepEqual(await undone.json(), { ok: true, restored: 1, missed: [], kept: [], state: [] });
  await settleProjectFilm(made.path);
  await pause(500);
  assert.deepEqual(clips(made.path).map((c) => [c.id, c.at ?? 0]), [['title', 2]], 'the turn\'s clip gone, the person\'s edit kept');
  const written = readFileSync(join(made.path, 'film.html'), 'utf8');
  await pause(400);
  shown.close();
  assert.equal(readFileSync(join(made.path, 'film.html'), 'utf8'), written, 'Studio took it as its own: not merged and written again');
  assert.equal((await api(`/api/projects/${made.id}/history/turns/local%3Au1/undo`, { method: 'POST' })).status, 409, 'once');
});

test('A, B: a clip the agent renamed is not doubled; one the person changed and an older copy lacks stays, and the agent is told', async () => {
  const root = await project(F([page('c1', { at: 0 }), page('b', { at: 5 }), page('c', { at: 9 })]));
  write(root, F([{ ...page('title', { at: 0 }), src: 'c1.html' }, page('b', { at: 5 }), page('c', { at: 9 })]));
  await settleProjectFilm(root);
  assert.deepEqual(ids(read(root)), [['title', 'b', 'c']]);
  await editProjectFilm(root, null, [{ op: 'props', edits: [{ clip: 'b', prop: 'box', value: { x: 10, y: 0, w: 640, h: 360 } }, { clip: 'c', prop: 'at', value: 12 }] }]);
  /* a copy from before the person's edits, without b: c's old place says it is older, so b was the person's to keep */
  write(root, F([{ ...page('title', { at: 0 }), src: 'c1.html' }, page('c', { at: 9 })]));
  await settleProjectFilm(root);
  assert.deepEqual(ids(read(root)), [['title', 'b', 'c']]);
  assert.equal(clip(read(root), 'c').at, 12);
  assert.match(tell(root), /clip b/);
});
test('C, c.mjs: an edit that cannot fit (a fade longer than a clip the agent cut) is left out; an unrelated one is put back, and stays on later writes', async () => {
  const start = F([{ id: 'v', src: 'v.mp4', time: [0, 6] }, page('t', { at: 7 })]);
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'fields', clip: 'v', fields: { overrides: [{ fade: [2, 2] }], box: { x: 50, y: 0 } } }, { op: 'set', clip: 't', field: 'at', value: 9 }]);
  const agent = structuredClone(start);
  agent.tracks[0].clips[0].time = [0, 3];
  write(root, agent);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 9);
  assert.deepEqual(clip(read(root), 'v').box, { x: 50, y: 0 });
  agent.tracks[0].clips[1].class = 'x';
  write(root, agent);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 9);
  assert.equal(clip(read(root), 't').class, 'x');
});

test('D: a file moved in Studio after an agent\'s stale write: the move waits for the merge, and the person\'s edit stays', async () => {
  const start = F([page('title', { at: 0 }), { id: 'pic', src: 'a.png', at: 5 }]);
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'props', edits: [{ clip: 'title', prop: 'box', value: { x: 300, y: 0, w: 640, h: 360 } }] }]);
  write(root, start);
  /* repoint (files.mjs), as a file move does */
  await changeProjectFilm(root, (value) => { value.tracks[0].clips[1].src = 'pics/a.png'; return { value }; });
  assert.equal(clip(read(root), 'title').box.x, 300);
  assert.equal(clip(read(root), 'pic').src, 'pics/a.png');
});

test('E: a value the agent writes from the latest copy stands; from an older one it loses to the person\'s, and the agent is told', async () => {
  const root = await project(F([page('title', { at: 1 }), page('u', { at: 5 })]));
  await editProjectFilm(root, null, [{ op: 'set', clip: 'title', field: 'at', value: 4 }, { op: 'set', clip: 'u', field: 'at', value: 6 }]);
  /* older: it has u's old place too */
  write(root, F([page('title', { at: 7 }), page('u', { at: 5 })]));
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 'title').at, 4);
  assert.match(tell(root), /stand over what you wrote.*take them as the current state rather than undoing them/);
  /* from the latest */
  write(root, F([page('title', { at: 7 }), page('u', { at: 6 })]));
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 'title').at, 7);
});
test('the person\'s edits since the agent last looked are told once, as the current state, with no write of the agent\'s; an agent new to the project reads it as it is', async () => {
  const root = await project(F([page('title', { at: 1 })], [{ id: 'music', src: 'music.mp3', at: 0 }]));
  assert.equal(tell(root), null);
  await editProjectFilm(root, null, [{ op: 'props', edits: [{ clip: 'title', prop: 'at', value: 4 }, { clip: 'music', prop: 'volumeKeys', value: [[0, 1], [6.3, 5]] }] }]);
  const line = tell(root);
  assert.match(line, /The person changed these in Studio since you last looked: (?=.*clip title at)(?=.*clip music fades, volume over time and audio)/);
  assert.match(line, /take them as the current state rather than undoing them/);
  assert.doesNotMatch(line, /stand over what you wrote/);
  assert.equal(tell(root), null);
  /* one that never asked: it reads the project as it is now */
  assert.equal(tell(root, 'pid:7'), null);
});
test('the note says what each of the person\'s edits is now: a clip removed and where it was, a clip\'s start as it is now (bench, 2026-12-07: told only "clip shot2; clip shot3 at", Codex ended its turn on a look from before and left 6 s of black before its end card)', async () => {
  const shot = (id, at) => ({ id, src: `${id}.mp4`, time: [0, 6], at });
  const root = await project(F([page('intro', { time: [0, 3] }), page('end', { time: [0, 2], at: 21 })], [shot('shot1', 3), shot('shot2', 9), shot('shot3', 15)]));
  assert.equal(tell(root), null);
  /* the person deletes the middle shot; the main track closes up */
  await editProjectFilm(root, null, [{ op: 'remove', clip: 'shot2' }, { op: 'set', clip: 'shot3', field: 'at', value: 9 }]);
  const line = tell(root);
  assert.match(line, /since you last looked: (?=.*clip shot2 removed \(it was shot2\.mp4, 9s–15s, track 2\))(?=.*clip shot3 at: now 9)/);
  /* one added: its file and where it plays */
  await editProjectFilm(root, null, [{ op: 'insert', track: 1, clip: shot('shot4', 15) }]);
  assert.match(tell(root), /clip shot4 added \(shot4\.mp4, 15s–21s, track 2\)/);
});
test('told of the person\'s edits since it last looked, the agent\'s change to them from the latest copy is taken as meant, not put right (bench person, 2026-12-06)', async () => {
  const music = (extra = {}) => ({ id: 'music', src: 'music.mp3', at: 0, ...extra });
  const root = await project(F([page('title', { at: 1 })], [music()]));
  assert.equal(tell(root), null);
  /* the person draws the music's volume over time and fades it in: its own entry, new */
  await editProjectFilm(root, null, [{ op: 'props', edits: [{ clip: 'music', prop: 'volumeKeys', value: [[0, 1], [6.5, 0.5]] }, { clip: 'music', prop: 'fade', value: [1, 0] }] }]);
  assert.match(tell(root), /since you last looked: clip music fades, volume over time and audio/);
  /* the agent reads the film again and adds the fade out it was asked for: as near to the version before the person's
     edit as to theirs, which without the note would go to the person */
  write(root, F([page('title', { at: 1 })], [music({ overrides: [{ fade: [1, 2], volume: [[0, 1], [6.5, 0.5]] }] })]));
  await settleProjectFilm(root);
  assert.deepEqual(clip(read(root), 'music').overrides, [{ fade: [1, 2], volume: [[0, 1], [6.5, 0.5]] }]);
  assert.equal(tell(root), null);
});
test('told that the person deleted a shot, the agent puts its dissolve back and fits the music to the new length: all of it is taken, not put right (bench, 2026-12-07)', async () => {
  const video = (id, src, time, at, link, fade) => ({ id, src, time, at, ...(link ? { attrs: { 'data-link': link } } : {}), ...(fade ? { overrides: [{ fade }] } : {}) });
  const card = (id, at, time, link, fade) => ({ ...video(id, `${id.split('-')[0]}.html`, time, at, link, fade), box: { x: 0, y: 0, w: 1920, h: 1080 } });
  const bgm = (end, fade) => ({ id: 'bgm', src: 'bgm.m4a', time: [0, end], at: 0, volume: 0.6, overrides: [{ fade }] });
  /* the agent's cut: three shots with a dissolve into the second and the third, an end card dissolving in, music */
  const root = await project(F(
    [card('title', 0, [0, 3], null, [0.5, 0.5]), video('shot2-in', 'broll.mp4', [0, 0.5], 8.5, 'shot2', [0.5, 0]), video('shot3-in', 'trip.mp4', [6, 6.5], 14, 'shot3', [0.5, 0]), card('end-in', 19.5, [0, 0.5], 'end', [0.5, 0])],
    [video('shot1', 'trip.mp4', [0, 6], 3), video('shot2-2', 'broll.mp4', [0.5, 6], 9, 'shot2'), video('shot3-2', 'trip.mp4', [6.5, 12], 14.5, 'shot3'), card('end-2', 20, [0.5, 2], 'end')],
    [bgm(22, [1, 2.5])],
  ));
  assert.equal(tell(root, 'app:c1'), null);
  /* the person deletes the second shot as the timeline does: its dissolve with it, the third whole again where it was,
     the rest closed up */
  await editProjectFilm(root, null, [
    { op: 'remove', clip: 'shot2-in' }, { op: 'remove', clip: 'shot2-2' }, { op: 'remove', clip: 'shot3-in' },
    { op: 'set', clip: 'shot3-2', field: 'time', value: [6, 12] }, { op: 'set', clip: 'shot3-2', field: 'at', value: 9 },
    { op: 'props', edits: [{ clip: 'shot3-2', prop: 'link', value: null }] },
    { op: 'set', clip: 'end-in', field: 'at', value: 14.5 }, { op: 'set', clip: 'end-2', field: 'at', value: 15 },
  ]);
  assert.match(tell(root, 'app:c1'), /since you last looked: (?=.*clip shot2-2 removed)(?=.*clip shot3-2 at: now 9)/);
  /* it reads the film again and edits it: a dissolve at the cut that is left, the end card at the new end, the music
     as long as the film now. Nearer the version before the delete than the person's (the dissolve is as it was
     there), and changing the music, which the note did not name: its own change, from the latest */
  write(root, F(
    [card('title', 0, [0, 3], null, [0.5, 0.5]), video('shot3-in', 'trip.mp4', [6, 6.5], 8.5, 'shot3', [0.5, 0]), card('end-in', 14, [0, 0.5], 'end', [0.5, 0])],
    [video('shot1', 'trip.mp4', [0, 6], 3), video('shot3-2', 'trip.mp4', [6.5, 12], 9, 'shot3'), card('end-2', 14.5, [0.5, 2], 'end')],
    [bgm(16, [1, 2])],
  ));
  await settleProjectFilm(root);
  const now = read(root);
  assert.deepEqual(ids(now), [['title', 'shot3-in', 'end-in'], ['shot1', 'shot3-2', 'end-2'], ['bgm']]);
  assert.deepEqual([clip(now, 'shot3-in').at, clip(now, 'shot3-2').time, clip(now, 'shot3-2').attrs?.['data-link'], clip(now, 'end-in').at, clip(now, 'end-2').at, clip(now, 'bgm').time],
    [8.5, [6.5, 12], 'shot3', 14, 14.5, [0, 16]]);
  assert.equal(tell(root, 'app:c1'), null);
});
test('told of the person\'s edits, a write that also has an older value where the note named nothing is still read as an older copy: the person\'s value stands', async () => {
  const root = await project(F([page('t', { at: 1 }), page('u', { at: 5, class: 'a' })]));
  assert.equal(tell(root, 'app:c1'), null);
  /* the agent's own change, then the person's */
  write(root, F([page('t', { at: 1 }), page('u', { at: 5, class: 'b' })]));
  await settleProjectFilm(root);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 4 }]);
  assert.match(tell(root, 'app:c1'), /clip t at: now 4/);
  /* t changed, which the note named; u's class as it was before the agent's own change, which it did not */
  write(root, F([page('t', { at: 9 }), page('u', { at: 5, class: 'a' })]));
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 4);
});
test('a note of the person\'s edits given out but never passed on is given again, with what they changed since', async () => {
  const root = await project(F([page('title', { at: 1 }), page('u', { at: 5 })]));
  assert.equal(tell(root), null);
  await editProjectFilm(root, null, [{ op: 'props', edits: [{ clip: 'title', prop: 'at', value: 4 }] }]);
  assert.match(personEdits.noteFor(root, 'pid:1')?.line ?? '', /clip title at/);
  await editProjectFilm(root, null, [{ op: 'props', edits: [{ clip: 'u', prop: 'at', value: 6 }] }]);
  assert.match(tell(root), /since you last looked: (?=.*clip title at)(?=.*clip u at)/);
  assert.equal(tell(root), null);
});
test('E1, readd.mjs: told or not, the agent\'s return to the values from before the person\'s edit is an older copy\'s; a clip the person removed, put back changed, is its own (a user, 2026-12-12: "我做的内容如果没和openfilm说，就是会被覆盖")', async () => {
  const root = await project(F([page('t', { at: 1 }), page('b', { at: 5 })]));
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 4 }, { op: 'remove', clip: 'b' }]);
  const back = F([page('t', { at: 1 }), page('b', { at: 5 })]);
  write(root, back);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 4);
  assert.deepEqual(ids(read(root)), [['t']]);
  assert.match(tell(root), /(?=.*clip b)(?=.*clip t at)/);
  write(root, F([page('t', { at: 1 }), page('b', { at: 5, class: 'again' })]));
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 4);
  assert.deepEqual(ids(read(root)), [['t', 'b']]);
  assert.equal(clip(read(root), 'b').class, 'again');
  assert.match(tell(root), /stand over what you wrote: clip t at\./);
});
test('E2: an older copy is put right however often it comes, a write with the person\'s value changing nothing', async () => {
  const start = F([page('title', { at: 1 })]);
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 'title', field: 'at', value: 4 }]);
  for (let i = 0; i < 3; i++) {
    write(root, F([page('title', { at: i % 2 ? 4 : 1, class: `n${i}` })]));
    await settleProjectFilm(root);
    assert.equal(clip(read(root), 'title').at, 4);
  }
});
test('F, attack 3: the person\'s own revert outside Studio is put right too, also after a save, until a version is put back', async () => {
  const start = F([page('title', { at: 1 })]);
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 'title', field: 'at', value: 4 }]);
  write(root, start);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 'title').at, 4);
  /* a version put back (or the changes discarded) starts afresh */
  personEdits.filmReplaced(root);
  write(root, start);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 'title').at, 1);
});
test('attacks 1, 2: an agent in a terminal that never ran `openfilm` before its stale write, or not for 11 minutes, loses nothing of the person\'s', async () => {
  const start = F([page('t', { at: 1 }), page('u', { at: 5 })]);
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 4 }]);
  write(root, start);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 4);
  const real = Date.now;
  Date.now = () => real() + 11 * 60_000;
  try {
    write(root, F([page('t', { at: 1 }), page('u', { at: 5, class: 'later' })]));
    await settleProjectFilm(root);
  } finally { Date.now = real; }
  assert.equal(clip(read(root), 't').at, 4);
});

test('attack 4, N1: told of some edits, the agent writing them back as they were is an older copy, and the person\'s edits made after the note stay', async () => {
  const start = F([page('t', { at: 1 }), page('u', { at: 5 }), page('v', { at: 8 })]);
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 4 }, { op: 'set', clip: 'u', field: 'at', value: 7 }]);
  write(root, F([page('t', { at: 9 }), page('u', { at: 5 }), page('v', { at: 8 })]));
  await settleProjectFilm(root);
  assert.deepEqual([clip(read(root), 't').at, clip(read(root), 'u').at], [4, 7]);
  assert.match(tell(root, 'app:c1'), /(?=.*clip t at)(?=.*clip u at)/);
  await editProjectFilm(root, null, [{ op: 'set', clip: 'v', field: 'at', value: 2 }]);
  write(root, start);
  await settleProjectFilm(root);
  assert.deepEqual([clip(read(root), 't').at, clip(read(root), 'u').at, clip(read(root), 'v').at], [4, 7, 2]);
  /* told why: it put them back as they were before the person's edits */
  assert.match(tell(root, 'app:c1'), /stand over what you wrote: (?=.*clip t at)(?=.*clip u at).*taken for an older copy/);
  /* another agent is told of what still stands over that write */
  assert.match(tell(root, 'pid:9'), /(?=.*clip t at)(?=.*clip u at)/);
});
test('attack 5: two agents in two terminals: one having the edit does not let the other\'s older copy through', async () => {
  const start = F([page('t', { at: 1 }), page('u', { at: 5 })]);
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 4 }]);
  write(root, F([page('t', { at: 4 }), page('u', { at: 5, class: 'a' })]));
  await settleProjectFilm(root);
  write(root, start);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 4);
});

test('attack 6: an agent that read the person\'s value and then changes it: its change, made from the latest, stands', async () => {
  const start = F([page('t', { at: 1 }), page('u', { at: 5 })]);
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 4 }]);
  write(root, F([page('t', { at: 4, class: 'read' }), page('u', { at: 5 })]));
  await settleProjectFilm(root);
  write(root, F([page('t', { at: 6, class: 'read' }), page('u', { at: 5 })]));
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 6);
});
test('attack 7: a new edit after a note is kept anew over the told agent\'s write; the others it was told of, written back as they were, stay the person\'s', async () => {
  const start = F([page('t', { at: 1 }), page('u', { at: 5 })]);
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 4 }, { op: 'set', clip: 'u', field: 'at', value: 7 }]);
  write(root, start);
  await settleProjectFilm(root);
  assert.ok(tell(root));
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 8 }]);
  write(root, start);
  await settleProjectFilm(root);
  assert.deepEqual([clip(read(root), 't').at, clip(read(root), 'u').at], [8, 7]);
  /* told so, a value of its own is its */
  assert.match(tell(root), /stand over what you wrote: (?=.*clip t at)(?=.*clip u at)/);
  write(root, F([page('t', { at: 1 }), page('u', { at: 3 })]));
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 'u').at, 3);
});
test('N3, N4: the told agent\'s own value sticks, whatever names the commands go by (an old conversation, a new pid each time); what it puts back as it was before stays the person\'s', async () => {
  const start = F([page('t', { at: 1 }), page('u', { at: 5 })]);
  const root = await project(start);
  tell(root, 'app:yesterday');
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 4 }, { op: 'set', clip: 'u', field: 'at', value: 7 }]);
  const nine = F([page('t', { at: 9 }), page('u', { at: 5 })]);
  write(root, nine);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 4);
  assert.ok(tell(root, 'pid:2'));
  write(root, nine);
  await settleProjectFilm(root);
  /* 9 is its own, a value the film never had; 5 is u as it was before the person's edit */
  assert.deepEqual([clip(read(root), 't').at, clip(read(root), 'u').at], [9, 7]);
  assert.match(tell(root, 'pid:3'), /stand over what you wrote: clip u at\./);
  write(root, F([page('t', { at: 9, class: 'x' }), page('u', { at: 5 })]));
  await settleProjectFilm(root);
  assert.deepEqual([clip(read(root), 't').at, clip(read(root), 'u').at], [9, 7]);
});
test('N5: a version the person saves does not end the keeping: an older copy after it is still put right', { timeout: 30_000 }, async () => {
  const { project: made } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Saved') } })).json();
  const start = F([page('t', { at: 1 }), page('u', { at: 5 })]);
  write(made.path, start);
  const now = await (await api(`/api/projects/${made.id}`)).json();
  await api(`/api/plugins/film/projects/${made.id}/edit`, { method: 'POST', body: { base: now.rev, ops: [{ op: 'set', clip: 't', field: 'at', value: 4 }] } });
  assert.equal((await api(`/api/projects/${made.id}/history/save`, { method: 'POST', body: { message: 'mine' } })).status, 200);
  write(made.path, start);
  await settleProjectFilm(made.path);
  assert.equal(clip(read(made.path), 't').at, 4);
});

test('going back straight after the agent wrote from an older copy: the version of what was there has the person\'s edit; one refused lets go of nothing', { timeout: 30_000 }, async () => {
  const start = F([page('t', { at: 1 }), page('u', { at: 5 })]);
  const agents = F([page('t', { at: 1 }), page('u', { at: 5 }), page('v', { at: 9 })]);
  const prepared = async (name) => {
    const { project: made } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, name) } })).json();
    write(made.path, start);
    const now = await (await api(`/api/projects/${made.id}`)).json();
    const { commit } = await (await api(`/api/projects/${made.id}/history/save`, { method: 'POST', body: { message: 'One' } })).json();
    const edited = await api(`/api/plugins/film/projects/${made.id}/edit`, { method: 'POST', body: { base: now.rev, ops: [{ op: 'set', clip: 't', field: 'at', value: 4 }] } });
    assert.equal(edited.status, 200);
    return { made, commit, history: (path, body) => api(`/api/projects/${made.id}/history/${path}`, { method: 'POST', body }) };
  };
  for (const [way, run] of [
    ['checkout', (p) => p.history('checkout', { commit: p.commit })],
    ['discard', (p) => p.history('discard')],
    ['files', (p) => p.history('files', { commit: p.commit, paths: ['film.html'] })],
  ]) {
    const p = await prepared(`Back ${way}`);
    write(p.made.path, agents);
    const done = await (await run(p)).json();
    assert.ok(done.before, way);
    assert.equal(clip(read(p.made.path), 't').at, 1, `${way}: the film is as the version has it`);
    /* the edit let go: the restored film is not written over with it */
    await settleProjectFilm(p.made.path);
    assert.equal(clip(read(p.made.path), 't').at, 1, way);
    assert.equal((await p.history('checkout', { commit: done.before })).status, 200);
    assert.deepEqual(clips(p.made.path).map((c) => [c.id, c.at]), [['t', 4], ['u', 5], ['v', 9]], `${way}: what was there has both`);
  }
  const p = await prepared('Refused');
  assert.equal((await p.history('checkout', { commit: '0'.repeat(40) })).status, 404);
  write(p.made.path, agents);
  await settleProjectFilm(p.made.path);
  assert.deepEqual(clips(p.made.path).map((c) => [c.id, c.at]), [['t', 4], ['u', 5], ['v', 9]]);
});

test('N6: a note never passed on does not count: an older copy is put right, an hour on', async () => {
  const start = F([page('t', { at: 1 }), page('u', { at: 5 })]);
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 4 }]);
  write(root, F([page('t', { at: 1 }), page('u', { at: 5, class: 'x' })]));
  await settleProjectFilm(root);
  assert.ok(personEdits.noteFor(root, 'app:c1'));
  const real = Date.now;
  Date.now = () => real() + 60 * 60_000;
  try {
    write(root, start);
    await settleProjectFilm(root);
  } finally { Date.now = real; }
  assert.equal(clip(read(root), 't').at, 4);
});
test('timeout.mjs: a note is answered at once on a long film, and one the command gave up on is not counted told', { timeout: 60_000 }, async () => {
  const text = filmHtml({ stage: { w: 1920, h: 1080 }, tracks: Array.from({ length: 20 }, (_, t) => ({ clips: Array.from({ length: 100 }, (_, i) => page(`t${t}c${i}`, { at: i * 2 })) })) });
  const { project: made } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Long') } })).json();
  writeFileSync(join(made.path, 'film.html'), text);
  const kept = (o) => api(`/api/kept?folder=${encodeURIComponent(made.path)}&agent=pid:9`, o).then((r) => r.json());
  await kept();
  await settleProjectFilm(made.path);
  await editProjectFilm(made.path, null, [{ op: 'set', clip: 't0c0', field: 'at', value: 1 }]);
  writeFileSync(join(made.path, 'film.html'), text);
  await settleProjectFilm(made.path);
  writeFileSync(join(made.path, 'film.html'), text);
  const t0 = performance.now();
  const note = await kept();
  assert.ok(performance.now() - t0 < 500, `${Math.round(performance.now() - t0)} ms`);
  assert.match(note.line, /clip t0c0 at/);
  /* never said passed on: the agent's stale copy is still put right */
  await settleProjectFilm(made.path);
  assert.equal(clips(made.path).find((c) => c.id === 't0c0').at, 1);
});

test('two writers: one having the edit does not let the other\'s older copy through; between writes, the later stands', async () => {
  const start = F([page('t', { at: 1 }), page('u', { at: 5 })]);
  const root = await project(start);
  const stale = structuredClone(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 4 }]);
  const fresh = structuredClone(read(root));
  fresh.tracks[0].clips[1].class = 'a';
  write(root, fresh);
  await settleProjectFilm(root);
  stale.tracks[0].clips[1].class = 'b';
  write(root, stale);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 4);
  /* both writers set u's class from where they started: only the person's edits outrank a write, so the later */
  assert.equal(clip(read(root), 'u').class, 'b');
});

test('undo: 1 → 4 → 6, then undo to 4: an older copy with 1 gets 4', async () => {
  const root = await project(F([page('t', { at: 1 })]));
  const set = (v) => [{ op: 'set', clip: 't', field: 'at', value: v }];
  await editProjectFilm(root, null, set(4));
  await editProjectFilm(root, null, set(6));
  await editProjectFilm(root, null, set(4), { undo: true });
  write(root, F([page('t', { at: 1 })]));
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 4);
});

test('nohtml.mjs: a film.html without </html> reads and edits without waiting', async () => {
  const root = mkdtempSync(join(scratch, 'p-'));
  writeFileSync(join(root, 'film.html'), filmHtml(F([page('a')])).replace(/<\/body>\s*<\/html>\s*$/i, ''));
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    await editProjectFilm(root, null, [{ op: 'set', clip: 'a', field: 'at', value: i + 1 }]);
    assert.ok(performance.now() - t0 < 500, `${Math.round(performance.now() - t0)} ms`);
  }
  const t0 = performance.now();
  await settleProjectFilm(root);
  assert.ok(performance.now() - t0 < 500);
});

test('a page in Latin-1 the person pasted into: Studio\'s own write is no news, and an older copy gets the person\'s bytes back', async () => {
  const root = await project(F([page('a')]));
  const latin = (t) => Buffer.from(t, 'latin1');
  writeFileSync(join(root, 'p.html'), latin('<meta charset="iso-8859-1">\n<p>café</p>\n'));
  const had = readFileSync(join(root, 'p.html'));
  writeFileSync(join(root, 'p.html'), latin('<meta charset="iso-8859-1">\n<p>café</p>\n<p>new</p>\n'));
  personEdits.filesWritten(root, { 'p.html': had }, { 'p.html': readFileSync(join(root, 'p.html')) });
  await personEdits.settleFiles(root, ['p.html']);
  assert.deepEqual(readFileSync(join(root, 'p.html')), latin('<meta charset="iso-8859-1">\n<p>café</p>\n<p>new</p>\n'));
  assert.equal(tell(root), null);
  writeFileSync(join(root, 'p.html'), latin('<meta charset="iso-8859-1">\n<p>café</p>\n<p>agent é</p>\n'));
  await personEdits.settleFiles(root, ['p.html']);
  assert.deepEqual(readFileSync(join(root, 'p.html')), latin('<meta charset="iso-8859-1">\n<p>café</p>\n<p>new</p>\n<p>agent é</p>\n'));
});

test('G, g.mjs: a film.html cut short that still reads is waited on until its bytes settle, and the whole write that follows is the one merged', { timeout: 10_000 }, async () => {
  const start = F(Array.from({ length: 20 }, (_, i) => page(`p${i}`, { at: i })), Array.from({ length: 20 }, (_, i) => page(`q${i}`, { at: i })));
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 'p0', field: 'at', value: 0.5 }]);
  const text = filmHtml(start);
  const cut = text.indexOf('</section>') + '</section>'.length;
  assert.ok(readFilmFile(text.slice(0, cut)).doc, 'a cut that reads as a film');
  writeFileSync(join(root, 'film.html'), text.slice(0, cut));
  /* as the folder watcher settles it: it waits for the same bytes twice */
  const settling = settleProjectFilm(root, { stable: true });
  await pause(100);
  writeFileSync(join(root, 'film.html'), text);
  await settling;
  await settleProjectFilm(root, { stable: true });
  assert.equal(clips(root).length, 40);
  assert.equal(clip(read(root), 'p0').at, 0.5);
});

test('H: the person\'s undo is their latest edit: the agent\'s width written again over it loses, told or not (it is a width the film had); a new one stands once told', async () => {
  const start = F([page('title', { at: 0 })]);
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'props', edits: [{ clip: 'title', prop: 'box', value: { x: 300, y: 0, w: 640, h: 360 } }] }]);
  const agent = structuredClone(start);
  agent.tracks[0].clips[0].box.w = 1200;
  write(root, agent);
  await settleProjectFilm(root);
  assert.deepEqual(clip(read(root), 'title').box, { x: 300, y: 0, w: 1200, h: 360 });
  /* the editor's undo: the box as it was, whole */
  await editProjectFilm(root, null, [{ op: 'fields', clip: 'title', fields: { box: { x: 0, y: 0, w: 640, h: 360 } } }], { undo: true });
  const again = structuredClone(read(root));
  again.tracks[0].clips[0].box.w = 1200;
  write(root, again);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 'title').box.w, 640);
  assert.ok(tell(root));
  write(root, again);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 'title').box.w, 640);
  assert.match(tell(root), /stand over what you wrote: clip title box\.w\./);
  again.tracks[0].clips[0].box.w = 1100;
  write(root, again);
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 'title').box.w, 1100);
});

test('I: a page the person made is put back over a write without it; once the agent has written it, its edits stand', async () => {
  const root = await project(F([page('a')]));
  personEdits.filesWritten(root, { 'layer.html': null }, { 'layer.html': '<h1>Hi</h1>\n' });
  assert.deepEqual(personEdits.mergeFileWrite(root, 'layer.html', null), Buffer.from('<h1>Hi</h1>\n'));
  assert.equal(personEdits.mergeFileWrite(root, 'layer.html', Buffer.from('<h1>Hi</h1>\n<style>h1{color:red}</style>\n')), undefined);
});

test('a page the person made is put back over a write without it; told of it, the agent\'s deleting it stands', async () => {
  const root = await project(F([page('a')]));
  personEdits.filesWritten(root, { 'layer.html': null }, { 'layer.html': '<h1>Hi</h1>\n' });
  assert.deepEqual(personEdits.mergeFileWrite(root, 'layer.html', null), Buffer.from('<h1>Hi</h1>\n'));
  assert.ok(tell(root));
  assert.equal(personEdits.mergeFileWrite(root, 'layer.html', null), undefined);
});
test('race2.mjs: an agent write landing while a merge is made is merged in turn, never written over', { timeout: 20_000 }, async () => {
  const big = F(...Array.from({ length: 20 }, (_, t) => Array.from({ length: 50 }, (_, i) => page(`t${t}c${i}`, { at: i * 2 }))));
  const root = await project(big);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't0c0', field: 'at', value: 1 }]);
  const v2 = structuredClone(big);
  v2.tracks[1].clips.push(page('agentnew', { at: 900 }));
  writeFileSync(join(root, 'v2.txt'), filmHtml(v2));
  write(root, big);
  let wrote = false;
  const other = spawn(process.execPath, ['-e', `require('fs').copyFileSync(${JSON.stringify(join(root, 'v2.txt'))}, ${JSON.stringify(join(root, 'film.html'))})`]);
  other.once('exit', () => { wrote = true; });
  await settleProjectFilm(root);
  await until(() => wrote);
  await settleProjectFilm(root);
  const all = clips(root);
  assert.ok(all.some((c) => c.id === 'agentnew'), 'the second write survived');
  assert.equal(all.find((c) => c.id === 't0c0').at, 1);
});

test('more.mjs: a clip added beside clips the agent removed comes back; a hidden track stays hidden over an older copy', async () => {
  const root = await project(F([page('a', { at: 0 }), page('b', { at: 5 })], [page('m', { at: 0 })]));
  await editProjectFilm(root, null, [{ op: 'insert', clip: { src: 'n.html', at: 2, box: { x: 0, y: 0 } }, after: 'a' }]);
  write(root, F([page('m', { at: 0 })], [page('z', { at: 1 })]));
  await settleProjectFilm(root);
  assert.ok(ids(read(root)).flat().includes('n'));

  const start = F([page('a')], [page('m')]);
  const other = await project(start);
  await editProjectFilm(other, null, [{ op: 'track', track: 1, field: 'hidden', value: true }]);
  write(other, start);
  await settleProjectFilm(other);
  assert.equal(read(other).tracks[1].hidden, true);
});

test('L: a long film merges in reasonable time', { timeout: 60_000 }, async () => {
  const big = F(...Array.from({ length: 20 }, (_, t) => Array.from({ length: 100 }, (_, i) => page(`t${t}c${i}`, { at: i * 2, overrides: [{ at: '#a', t: [1, 2] }] }))));
  const root = await project(big);
  await editProjectFilm(root, null, [{ op: 'props', edits: Array.from({ length: 100 }, (_, i) => ({ clip: `t0c${i}`, prop: 'box', value: { x: 9, y: 0, w: 640, h: 360 } })) }]);
  write(root, big);
  const t0 = performance.now();
  await settleProjectFilm(root);
  const ms = performance.now() - t0;
  assert.equal(clip(read(root), 't0c99').box.x, 9);
  assert.ok(ms < 15_000, `${Math.round(ms)} ms`);
});

test('told of the person\'s edits, an agent whose script writes film.html whole from its own list again loses none of them: a value put back, a clip they added left out; it is told why, and its own change stands (a user, 2026-12-12: "我做的内容如果没和openfilm说，就是会被覆盖")', async () => {
  const listed = (title = 1) => F([page('title', { at: title })], [{ id: 'vo', src: 'vo.mp3', at: 0, time: [0, 8] }]);
  const root = await project(listed());
  assert.equal(tell(root, 'app:c1'), null);
  /* the person moves the title, and drags music in, saying nothing in the chat */
  await editProjectFilm(root, null, [{ op: 'set', clip: 'title', field: 'at', value: 3 }, { op: 'insert', track: 1, clip: { id: 'music', src: 'music.mp3', at: 10, time: [0, 5] } }]);
  /* the result of the agent's next step tells it */
  assert.match(tell(root, 'app:c1'), /since you last looked: (?=.*clip title at: now 3)(?=.*clip music added)/);
  /* its script writes the film from its list again, as it was; and again */
  for (let i = 0; i < 2; i++) {
    write(root, listed());
    await settleProjectFilm(root);
    assert.equal(clip(read(root), 'title').at, 3);
    assert.equal(clip(read(root), 'music')?.src, 'music.mp3');
    assert.match(tell(root, 'app:c1'), /stand over what you wrote: (?=.*clip title at)(?=.*clip music).*taken for an older copy/);
  }
  /* it moves the title itself, to where the film never had it: its; the music stays */
  write(root, listed(2));
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 'title').at, 2);
  assert.equal(clip(read(root), 'music')?.src, 'music.mp3');
});
test('what Studio writes by itself (a caption track of what is said) is no edit of the person\'s: the agent is told OpenFilm did it, and an older copy without it keeps it (a user, 2026-12-12: "到底是谁做的呢？")', async () => {
  const root = await project(F([{ id: 'vo', src: 'vo.mp3', at: 0, time: [0, 4] }]));
  assert.equal(tell(root, 'app:c1'), null);
  await editProjectFilm(root, null, [{ op: 'captions', at: 0, captions: { src: 'captions/Captions.vtt', kind: 'captions', label: 'Captions' } }], { by: 'studio' });
  personEdits.studioWrote(root, 'track\0captions/Captions.vtt', 'OpenFilm\'s automatic captions added a caption track of what is said to film.html: captions/Captions.vtt.');
  const line = tell(root, 'app:c1');
  assert.doesNotMatch(line, /The person changed/);
  assert.match(line, /^Done by OpenFilm itself, not by the person nor by you: OpenFilm's automatic captions added a caption track/);
  /* the agent's older copy, without it, moving its voice: both */
  write(root, F([{ id: 'vo', src: 'vo.mp3', at: 2, time: [0, 4] }]));
  await settleProjectFilm(root);
  assert.equal(read(root).tracks.find((t) => t.captions)?.captions.src, 'captions/Captions.vtt');
  assert.equal(clip(read(root), 'vo').at, 2);
  assert.equal(tell(root, 'app:c1'), null);
});
test('a clip Studio points at its file found moved (media reconnected unasked) is Studio\'s doing, told as OpenFilm\'s; a move the person makes in Studio is theirs', async () => {
  const { repoint } = await import('../server.mjs');
  const root = await project(F([{ id: 'pic', src: 'a.png', at: 0 }]));
  assert.equal(tell(root, 'app:c1'), null);
  assert.equal(await repoint(root, 'a.png', 'pics/a.png', { by: 'studio' }), 1);
  const line = tell(root, 'app:c1');
  assert.doesNotMatch(line, /The person changed/);
  assert.match(line, /^Done by OpenFilm itself.*OpenFilm found a\.png moved to pics\/a\.png/);
  assert.equal(await repoint(root, 'pics/a.png', 'b.png'), 1);
  assert.match(tell(root, 'app:c1'), /The person changed these in Studio since you last looked: clip pic src: now "b\.png"/);
});
test('a keyframe the person drags in Studio is their edit: an older copy keeps it and the agent is told what it is now; told, a script writing the old one back is an older copy too; a keyframe of the agent\'s own stands (a user, 2026-12-12: "我做的内容如果没和openfilm说，就是会被覆盖")', async () => {
  const opacity = (end) => ({ opacity: [{ t: 0, v: 0 }, { t: 1, v: end }] });
  const body = (end) => `0% { opacity: 0 } 100% { opacity: ${end} }`;
  const motion = (end) => editProjectFilm(root, null, [{ op: 'props', edits: [{ clip: 'title', prop: 'motion', value: opacity(end) }] }]);
  const root = await project(F([page('title', { time: [0, 4] })]));
  assert.equal(tell(root, 'app:c1'), null);
  await motion(1);
  assert.match(tell(root, 'app:c1'), /since you last looked: .*@keyframes title--opacity: now \{ 0% \{ opacity: 0 \} 100% \{ opacity: 1 \} \}/);
  const copy = read(root);
  /* the person drags the last keyframe down, saying nothing; the agent, from its copy, moves the title */
  await motion(0.5);
  const moved = structuredClone(copy);
  clip(moved, 'title').box.x = 100;
  write(root, moved);
  await settleProjectFilm(root);
  assert.equal(read(root).keyframes['title--opacity'], body(0.5));
  assert.equal(clip(read(root), 'title').box.x, 100);
  assert.match(tell(root, 'app:c1'), /@keyframes title--opacity/);
  /* told: its script writes the film from its copy again, the old keyframe in it */
  write(root, moved);
  await settleProjectFilm(root);
  assert.equal(read(root).keyframes['title--opacity'], body(0.5));
  assert.match(tell(root, 'app:c1'), /stand over what you wrote: @keyframes title--opacity.*taken for an older copy/);
  /* its own value, which the film never had, and a keyframes of its own beside: both stand */
  const own = read(root);
  own.keyframes['title--opacity'] = body(0.8);
  own.keyframes.rise = 'from { translate: 0 20px } to { translate: 0 0 }';
  write(root, own);
  await settleProjectFilm(root);
  assert.deepEqual(read(root).keyframes, { 'title--opacity': body(0.8), rise: 'from { translate: 0 20px } to { translate: 0 0 }' });
  assert.equal(tell(root, 'app:c1'), null);
});
test('the note names only what the person changed: a default Studio leaves out (at 0) is not a change of theirs', async () => {
  const root = mkdtempSync(join(scratch, 'p-'));
  const agent = (cls) => filmHtml(F([page('t1', { at: 0, overrides: [{ at: '#title', t: [0, 0] }], ...(cls ? { class: cls } : {}) }), page('u', { at: 5 })]));
  writeFileSync(join(root, 'film.html'), agent());
  assert.match(readFileSync(join(root, 'film.html'), 'utf8'), /at="0"|<iframe[^>]*id="t1"/);
  await settleProjectFilm(root);
  await editProjectFilm(root, null, [{ op: 'fields', clip: 't1', fields: { overrides: [{ at: '#title', t: [40, 12] }] } }]);
  for (const cls of ['a', 'b', 'c']) {
    writeFileSync(join(root, 'film.html'), agent(cls));
    await settleProjectFilm(root);
  }
  assert.deepEqual(clip(read(root), 't1').overrides, [{ at: '#title', t: [40, 12] }]);
  const line = tell(root);
  assert.match(line, /clip t1 overrides at #title t/);
  assert.doesNotMatch(line, /clip t1 at\b/);
});

/* ── a merge that fails ── */

/** A worker module that misbehaves as `how` says: throws, dies, hangs. */
function badWorker(how) {
  const file = join(scratch, `worker-${how}.mjs`);
  writeFileSync(file, `import { parentPort } from 'node:worker_threads';
parentPort.on('message', (m) => {
  ${how === 'throw' ? "parentPort.postMessage({ id: m.id, error: 'boom' });" : how === 'exit' ? 'process.exit(3);' : 'for (;;);'}
});
`);
  return new URL(`file://${file}`);
}
const long = (w) => ({ stage: { w, h: 1080 }, tracks: Array.from({ length: 11 }, (_, t) => ({ clips: Array.from({ length: 100 }, (_, i) => page(`t${t}c${i}`, { at: i * 2 })) })) });

for (const how of ['throw', 'exit', 'timeout']) {
  test(`a merge in the worker that ${how === 'timeout' ? 'takes too long' : how === 'exit' ? 'dies' : 'throws'}: the person's edit stays, nothing hangs, the agent is told`, { timeout: 30_000 }, async () => {
    personEdits.configure({ worker: badWorker(how), mergeMs: 1500 });
    try {
      const root = await project(long(1920));
      await editProjectFilm(root, null, [{ op: 'set', clip: 't0c0', field: 'at', value: 7 }]);
      /* an agent's stale write, with a change of its own */
      write(root, long(1234));
      await settleProjectFilm(root);
      const v = read(root);
      assert.equal(clip(v, 't0c0').at, 7);
      if (how === 'timeout') {
        /* not done again here: the person's film stands, the agent's is kept aside */
        assert.equal(v.stage.w, 1920);
        assert.match(tell(root), /film\.html as a whole/);
      } else {
        /* done again here: merged */
        assert.equal(v.stage.w, 1234);
      }
      /* the project goes on: the next edit and the next look */
      await editProjectFilm(root, null, [{ op: 'set', clip: 't1c1', field: 'at', value: 3 }]);
      assert.equal(clip(read(root), 't0c0').at, 7);
      assert.equal(clip(read(root), 't1c1').at, 3);
    } finally {
      personEdits.configure({ worker: new URL('./person-merge-worker.mjs', import.meta.url), mergeMs: 60_000 });
    }
  });
}

test('a merge that throws here: the person\'s film stands over the write, the write is merged no later as it is, the agent is told', async () => {
  const root = await project(F([page('t', { at: 1 }), page('u', { at: 5 })]));
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 7 }]);
  personEdits.configure({ merge: () => { throw new Error('boom'); } });
  try {
    write(root, F([page('t', { at: 1 }), page('u', { at: 5, class: 'agent' })]));
    await settleProjectFilm(root);
    assert.equal(clip(read(root), 't').at, 7);
    assert.equal(clip(read(root), 'u').class, undefined);
    await settleProjectFilm(root);
    assert.equal(clip(read(root), 't').at, 7);
    assert.match(tell(root), /film\.html as a whole \(your write could not be merged; it is kept aside/);
  } finally {
    personEdits.configure({ merge: (await import('./person-merge.mjs')).mergeWrite });
  }
});

test('two agents about: one that read the latest and was told changes what the note named; a stale copy of the other\'s does not', async () => {
  const root = await project(F([page('t', { at: 1 }), page('u', { at: 5 })]));
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 4 }]);
  tell(root, 'pid:77'); tell(root, 'app:conv');
  const set = async (at) => { const v = read(root); clip(v, 't').at = at; write(root, v); await settleProjectFilm(root); tell(root, 'pid:77'); tell(root, 'app:conv'); return clip(read(root), 't').at; };
  /* the first write is a tie (it changes what the person changed): the person's stands, both are told; then the
     change, sent again from the latest, stands; a change of its own value after is no edit of the person's */
  assert.equal(await set(7), 4);
  assert.equal(await set(7), 7);
  assert.equal(await set(8), 8);
  /* the person again; the other agent writes its copy from before, unchanged but for one clip of its own */
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 9 }]);
  tell(root, 'pid:77'); tell(root, 'app:conv');
  write(root, F([page('t', { at: 8 }), page('u', { at: 5, class: 'b' })]));
  await settleProjectFilm(root);
  assert.equal(clip(read(root), 't').at, 9);
  assert.equal(clip(read(root), 'u').class, 'b');
});

const mod = (v, f) => { const x = structuredClone(v); f(x); return x; };

test('two agents asked after the person\'s edit; one is told: the other\'s stale write, never told, does not move what the person changed (i3)', async () => {
  const start = F([page('title'), page('card', { at: 5 })]);
  const root = await project(start);
  tell(root, 'pid:77'); tell(root, 'app:conv');
  await editProjectFilm(root, null, [{ op: 'props', edits: [{ clip: 'title', prop: 'box', value: { x: 300, y: 0, w: 640, h: 360 } }] }]);
  tell(root, 'pid:77'); tell(root, 'app:conv');
  const a = mod(start, (f) => { clip(f, 'title').box.x = 640; });
  write(root, a); await settleProjectFilm(root);
  assert.equal(clip(read(root), 'title').box.x, 300);
  tell(root, 'pid:77');
  write(root, mod(start, (f) => { clip(f, 'title').box.x = 100; })); await settleProjectFilm(root);
  assert.equal(clip(read(root), 'title').box.x, 300);
  /* the told agent sends its write again, unchanged: meant */
  write(root, a); await settleProjectFilm(root);
  assert.equal(clip(read(root), 'title').box.x, 640);
});

test('a clip a write would leave unreadable: an earlier agent\'s fade gives way to a later one\'s trim, unnamed; the person\'s fade stands, named (unfit)', async () => {
  const start = F([{ id: 'v', src: 'v.mp4', time: [0, 6] }, { id: 't', src: 't.html', at: 7 }]);
  const trim = (copy) => mod(copy, (f) => { clip(f, 'v').time = [0, 3]; });
  /* the person edits something else; agent B reads; agent A adds a 2+2 s fade; B, from its copy, trims v to 3 s */
  const root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 8 }]);
  const copy = read(root);
  write(root, mod(copy, (f) => { clip(f, 'v').overrides = [{ fade: [2, 2] }]; }));
  await settleProjectFilm(root);
  write(root, trim(copy));
  await settleProjectFilm(root);
  assert.deepEqual(clip(read(root), 'v'), { id: 'v', src: 'v.mp4', time: [0, 3] });
  assert.equal(clip(read(root), 't').at, 8);
  assert.equal(tell(root, 'pid:B'), null);
  /* the same, the fade the person's: it stands, the trim gives way, and B is told */
  const mine = await project(start);
  const before = read(mine);
  await editProjectFilm(mine, null, [{ op: 'set', clip: 'v', field: 'overrides', value: [{ fade: [2, 2] }] }]);
  write(mine, trim(before));
  await settleProjectFilm(mine);
  assert.deepEqual(clip(read(mine), 'v').time, [0, 6]);
  assert.deepEqual(clip(read(mine), 'v').overrides, [{ fade: [2, 2] }]);
  assert.match(tell(mine, 'pid:B'), /clip v time/);
});

test('a clip a write would leave unreadable: a box size the person removed stays removed, the earlier agent\'s fade gives way, and the note names only what stood (P2)', async () => {
  const v0 = { id: 'v', src: 'v.mp4', time: [0, 6], box: { x: 0, y: 0, w: 640, h: 360 } };
  const root = await project(F([v0, { id: 't', src: 't.html', at: 7 }]));
  const copy = read(root);
  write(root, mod(copy, (f) => { clip(f, 'v').overrides = [{ fade: [2, 2] }]; }));
  await settleProjectFilm(root);
  await editProjectFilm(root, null, [{ op: 'fields', clip: 'v', fields: { box: { x: 0, y: 0 } } }]);
  write(root, mod(copy, (f) => { clip(f, 'v').time = [0, 3]; }));
  await settleProjectFilm(root);
  assert.deepEqual(clip(read(root), 'v'), { id: 'v', src: 'v.mp4', time: [0, 3], box: { x: 0, y: 0 } });
  const line = tell(root, 'pid:B');
  assert.match(line, /clip v box\.w; clip v box\.h\./);
  assert.doesNotMatch(line, /time|fade/);
});

test('a clip a write would leave unreadable: the writer is told of a whole field of its that gave way (N1), and a field only writes set is no one\'s but theirs (N2)', async () => {
  /* N1: the person trims v; agent B, from its copy before, adds a 2+2 s fade that no longer fits */
  const one = await project(F([{ id: 'v', src: 'v.mp4', time: [0, 6] }, { id: 't', src: 't.html', at: 7 }]));
  const copy = read(one);
  await editProjectFilm(one, null, [{ op: 'set', clip: 'v', field: 'time', value: [0, 3] }]);
  write(one, mod(copy, (f) => { clip(f, 'v').overrides = [{ fade: [2, 2] }]; clip(f, 't').class = 'x'; }));
  await settleProjectFilm(one);
  assert.deepEqual(clip(read(one), 'v'), { id: 'v', src: 'v.mp4', time: [0, 3] });
  assert.match(tell(one, 'pid:B'), /clip v time; clip v overrides\./);
  /* N2: the person adds v; agent A adds a fade; agent B, from its copy before A's, sets speed 2 */
  const two = await project(F([{ id: 't', src: 't.html', at: 7 }]));
  await editProjectFilm(two, null, [{ op: 'insert', clip: { id: 'v', src: 'v.mp4', time: [0, 6], at: 10 } }]);
  const before = read(two);
  write(two, mod(before, (f) => { clip(f, 'v').overrides = [{ fade: [2, 2] }]; }));
  await settleProjectFilm(two);
  write(two, mod(before, (f) => { clip(f, 'v').speed = 2; }));
  await settleProjectFilm(two);
  assert.deepEqual(clip(read(two), 'v'), { id: 'v', src: 'v.mp4', time: [0, 6], at: 10, speed: 2 });
  assert.equal(tell(two, 'pid:B'), null);
});

/* the reporter's freeze / unfreeze: one clip swapped between a page and its rendered video, the rest as it is */
const pageTag = (id, at) => `<iframe id="${id}" src="${id}.html#t=0,4" at="${at}"></iframe>`;
const videoTag = (id, at) => `<video id="${id}" src="${id}.webm#t=0,4" at="${at}" data-frozen-from="${id}.html"></video>`;
const filmOf = (...clips) => `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n${clips.map((c) => `  ${c}`).join('\n')}\n</section>\n</body>\n</html>\n`;
const clipKinds = (root) => readFilmFile(readFileSync(join(root, 'film.html'), 'utf8')).value.tracks[0].clips.map((c) => `${c.id}:${c.src.split('.').pop()}`).join(' ');

async function swapFolder(text) {
  const root = mkdtempSync(join(tmpdir(), 'of-swap-'));
  writeFileSync(join(root, 'film.html'), text);
  await settleProjectFilm(root);
  return root;
}
/** an outside write, settled as the folder watcher settles it */
async function outsideWrite(root, text) {
  writeFileSync(join(root, 'film.html'), text);
  await settleProjectFilm(root, { stable: true });
  return clipKinds(root);
}

test('an outside swap of one clip, there and back, stays as written: no edit of the person\'s is in it (#344)', async () => {
  const root = await swapFolder(filmOf(videoTag('a', 0), pageTag('b', 4)));
  assert.equal(await outsideWrite(root, filmOf(pageTag('a', 0), pageTag('b', 4))), 'a:html b:html');
  assert.equal(await outsideWrite(root, filmOf(videoTag('a', 0), pageTag('b', 4))), 'a:webm b:html');
  assert.equal(await outsideWrite(root, filmOf(pageTag('a', 0), pageTag('b', 4))), 'a:html b:html');
  personEdits.forget(root);
  rmSync(root, { recursive: true, force: true });
});

test('outside swaps of two clips: swapping one back puts back nothing of the other (#344)', async () => {
  const root = await swapFolder(filmOf(pageTag('a', 0), pageTag('b', 4)));
  assert.equal(await outsideWrite(root, filmOf(videoTag('a', 0), pageTag('b', 4))), 'a:webm b:html');
  assert.equal(await outsideWrite(root, filmOf(videoTag('a', 0), videoTag('b', 4))), 'a:webm b:webm');
  assert.equal(await outsideWrite(root, filmOf(pageTag('a', 0), videoTag('b', 4))), 'a:html b:webm');
  assert.equal(await outsideWrite(root, filmOf(videoTag('a', 0), videoTag('b', 4))), 'a:webm b:webm');
  personEdits.forget(root);
  rmSync(root, { recursive: true, force: true });
});

test('an outside swap back with an edit of the person\'s elsewhere: the swap is taken, the edit stays (#344)', async () => {
  const root = await swapFolder(filmOf(videoTag('a', 0), pageTag('b', 4)));
  assert.equal(await outsideWrite(root, filmOf(pageTag('a', 0), pageTag('b', 4))), 'a:html b:html');
  await editProjectFilm(root, null, [{ op: 'set', clip: 'b', field: 'at', value: 6 }]);
  assert.equal(await outsideWrite(root, filmOf(videoTag('a', 0), pageTag('b', 6))), 'a:webm b:html');
  personEdits.forget(root);
  rmSync(root, { recursive: true, force: true });
});

test('a write over a file that still holds what it was made from is in place when it says so, and leaves no bytes beside it; one over a file changed meanwhile is not made', async () => {
  const dir = mkdtempSync(join(scratch, 'replace-'));
  const path = join(dir, 'film.html');
  writeFileSync(path, 'old');
  assert.equal(await personEdits.replaceIfStill(path, 'old', 'new'), true);
  assert.equal(readFileSync(path, 'utf8'), 'new');
  assert.equal(await personEdits.replaceIfStill(path, 'old', 'newer'), false, 'written meanwhile: not written over');
  assert.equal(readFileSync(path, 'utf8'), 'new');
  assert.deepEqual(readdirSync(dir), ['film.html'], 'no bytes on their way left beside it, written or not');
});

/* caption tracks (SPEC §1 Captions): a <track> alone in its section, no clips; each is merged by its file */
const cap = (src, extra = {}) => ({ clips: [], ...extra, captions: { src, kind: 'captions', label: 'Captions' } });
const T = (...tracks) => ({ stage: { w: 1920, h: 1080 }, tracks });
const captionsOf = (root) => read(root).tracks.map((t) => (t.captions ? `${t.captions.src}${t.hidden ? ' hidden' : ''}` : t.clips.map((c) => c.id).join(',')));

test('caption tracks outlive a merge: in both, added by the person, added by the agent, each in its place', async () => {
  /* in both: the agent's older copy over the person's edit of a clip */
  const start = T({ clips: [page('t', { at: 1 })] }, cap('captions/a.vtt'), { clips: [page('u', { at: 5 })] });
  let root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 3 }]);
  let agent = structuredClone(start);
  agent.tracks[2].clips[0].at = 7;
  write(root, agent);
  await settleProjectFilm(root);
  assert.deepEqual(captionsOf(root), ['t', 'captions/a.vtt', 'u']);
  assert.equal(clip(read(root), 't').at, 3);
  assert.equal(clip(read(root), 'u').at, 7);

  /* added by the person (Studio's captions op), the agent writing from before it */
  root = await project(T({ clips: [page('t', { at: 1 }), page('u', { at: 5 })] }));
  await editProjectFilm(root, null, [{ op: 'captions', at: 0, captions: { src: 'captions/b.vtt', kind: 'captions', label: 'Captions' } }]);
  agent = T({ clips: [page('t', { at: 1 }), page('u', { at: 7 })] });
  write(root, agent);
  await settleProjectFilm(root);
  assert.deepEqual(captionsOf(root), ['captions/b.vtt', 't,u']);
  assert.equal(clip(read(root), 'u').at, 7);

  /* added by the agent while the person edited a clip */
  const plain = T({ clips: [page('t', { at: 1 })] }, { clips: [page('u', { at: 5 })] });
  root = await project(plain);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 3 }]);
  agent = structuredClone(plain);
  agent.tracks.splice(1, 0, cap('captions/c.vtt'), cap('captions/d.vtt'));
  write(root, agent);
  await settleProjectFilm(root);
  assert.deepEqual(captionsOf(root), ['t', 'captions/c.vtt', 'captions/d.vtt', 'u']);
  assert.equal(clip(read(root), 't').at, 3);
});

test('caption tracks in a merge: the person\'s removal and hiding stand over an older copy; the agent\'s removal and label from the latest are taken', async () => {
  const start = T(cap('captions/a.vtt'), cap('captions/b.vtt'), { clips: [page('t', { at: 1 }), page('u', { at: 5 })] });
  let root = await project(start);
  await editProjectFilm(root, null, [{ op: 'uncaptions', src: 'captions/a.vtt' }, { op: 'set', clip: 't', field: 'at', value: 3 }]);
  await changeProjectFilm(root, (value) => { value.tracks[0].hidden = true; return { value }; });
  /* an older copy: both tracks as they were */
  const older = structuredClone(start);
  older.tracks[2].clips[1].at = 7;
  write(root, older);
  await settleProjectFilm(root);
  assert.deepEqual(captionsOf(root), ['captions/b.vtt hidden', 't,u']);
  assert.match(tell(root), /caption track captions\/(a|b)\.vtt/);

  /* from the latest: the agent removes one and names another */
  root = await project(start);
  await editProjectFilm(root, null, [{ op: 'set', clip: 't', field: 'at', value: 3 }]);
  const latest = structuredClone(start);
  latest.tracks.shift();
  latest.tracks[0].captions.label = 'English';
  latest.tracks[1].clips[1].at = 7;
  write(root, latest);
  await settleProjectFilm(root);
  assert.deepEqual(captionsOf(root), ['captions/b.vtt', 't,u']);
  assert.equal(read(root).tracks[0].captions.label, 'English');
  assert.equal(clip(read(root), 't').at, 3);
});

test('the films inside a project (a cover) are in the note of the project: once told of them, the agent\'s write of the cover is taken as meant', async () => {
  const root = await project(F([page('main')]));
  const cover = join(root, 'covers', 'wide');
  mkdirSync(cover, { recursive: true });
  write(cover, F([page('title')]));
  await settleProjectFilm(cover);
  /* the person moves the cover's title in Studio */
  const now = await settleProjectFilm(cover);
  await editProjectFilm(cover, now.rev, [{ op: 'props', edits: [{ clip: 'title', prop: 'box', value: { x: 100, y: 100, w: 640, h: 360 } }] }]);
  /* the agent, asking about the project only, writes the cover moving the title too: the person's move stands */
  assert.equal(tell(root, 'pid:7'), null);
  const theirs = read(cover);
  clip(theirs, 'title').box = { x: 900, y: 500, w: 640, h: 360 };
  write(cover, theirs);
  await settleProjectFilm(cover);
  assert.deepEqual(clip(read(cover), 'title').box, { x: 100, y: 100, w: 640, h: 360 });
  /* its next `openfilm` in the project tells it, naming the cover; its write again is its own */
  assert.match(tell(root, 'pid:7'), /^In covers\/wide\/film\.html: .*clip title box/);
  write(cover, theirs);
  await settleProjectFilm(cover);
  assert.deepEqual(clip(read(cover), 'title').box, { x: 900, y: 500, w: 640, h: 360 }, 'the agent\'s move stands');
  assert.equal(tell(root, 'pid:7'), null);
});

for (const [how, leave] of /** @type {const} */ ([
  ['renamed', (id) => api(`/api/projects/${id}`, { method: 'PATCH', body: { name: 'Birthday' } })],
  ['deleted', (id) => api(`/api/projects/${id}`, { method: 'DELETE' })],
])) {
  test(`in Studio: a project ${how}, then a new one in the folder it had: none of its clips come into the new one's film`, { timeout: 30_000 }, async () => {
    const make = async (path = '/api/projects', body = { name: `Reused ${how}` }) => (await (await api(path, { method: 'POST', body })).json()).project;
    const one = await make();
    write(one.path, F([page('title')]));
    await settleProjectFilm(one.path);
    await editProjectFilm(one.path, null, [{ op: 'insert', clip: page('party', { at: 4 }), track: 0 }]);
    assert.equal((await leave(one.id)).status, 200);
    const two = await make();
    assert.equal(two.path, one.path, 'the same folder');
    write(two.path, F([page('logo')]));
    await settleProjectFilm(two.path);
    assert.deepEqual(ids(read(two.path)), [['logo']]);
  });
}

test('in Studio: a copy of a project deleted, then copied again: the second has none of the first one\'s clips', { timeout: 30_000 }, async () => {
  const { project: of } = await (await api('/api/projects', { method: 'POST', body: { name: 'Copied' } })).json();
  write(of.path, F([page('title')]));
  const copy = async () => (await (await api(`/api/projects/${of.id}/duplicate`, { method: 'POST', body: {} })).json()).project;
  const one = await copy();
  await settleProjectFilm(one.path);
  await editProjectFilm(one.path, null, [{ op: 'insert', clip: page('party', { at: 4 }), track: 0 }]);
  await api(`/api/projects/${one.id}`, { method: 'DELETE' });
  const two = await copy();
  assert.equal(two.path, one.path, 'the same folder');
  await settleProjectFilm(two.path);
  assert.deepEqual(ids(read(two.path)), [['title']]);
});

test('in Studio: a project renamed keeps what the person did over an agent\'s write from before it, and the agent is told', { timeout: 30_000 }, async () => {
  const { project: made } = await (await api('/api/projects', { method: 'POST', body: { name: 'Before' } })).json();
  const agentFilm = F([page('title'), page('card', { at: 4 })]);
  write(made.path, agentFilm);
  await settleProjectFilm(made.path);
  tell(made.path);
  await editProjectFilm(made.path, null, [{ op: 'set', clip: 'card', field: 'at', value: 7 }]);
  const { project: now } = await (await api(`/api/projects/${made.id}`, { method: 'PATCH', body: { name: 'After' } })).json();
  assert.notEqual(now.path, made.path);
  assert.match(tell(now.path) ?? '', /card/);
  agentFilm.tracks[0].clips[0].box.w = 800;
  write(now.path, agentFilm);
  await settleProjectFilm(now.path);
  assert.equal(clip(read(now.path), 'title').box.w, 800, 'the agent\'s');
  assert.equal(clip(read(now.path), 'card').at, 7, 'the person\'s');
});

test('in Studio: a project renamed with a timeline open in it: what the person did in the timeline stays too', { timeout: 30_000 }, async () => {
  const { project: made } = await (await api('/api/projects', { method: 'POST', body: { name: 'Two films' } })).json();
  write(made.path, F([page('one')]));
  const folder = await createTimeline(made.path, { name: 'Two' });
  const { project: open } = await (await api('/api/projects', { method: 'POST', body: { path: join(made.path, folder) } })).json();
  const agentFilm = F([page('title'), page('card', { at: 4 })]);
  write(open.path, agentFilm);
  await settleProjectFilm(open.path);
  await editProjectFilm(open.path, null, [{ op: 'set', clip: 'card', field: 'at', value: 7 }]);
  const { project: now } = await (await api(`/api/projects/${made.id}`, { method: 'PATCH', body: { name: 'Two films after' } })).json();
  const timeline = join(now.path, folder);
  agentFilm.tracks[0].clips[0].box.w = 800;
  write(timeline, agentFilm);
  await settleProjectFilm(timeline);
  assert.equal(clip(read(timeline), 'title').box.w, 800, 'the agent\'s');
  assert.equal(clip(read(timeline), 'card').at, 7, 'the person\'s');
});

test('a timeline made the main one: each film keeps its own clips, those put in by hand too, and so does one in a folder used before', async () => {
  const root = await project(F([page('one')]));
  await editProjectFilm(root, null, [{ op: 'insert', clip: page('one-by-hand', { at: 5 }), track: 0 }]);
  const folder = await createTimeline(root, { name: 'Two' });
  const other = join(root, folder);
  write(other, F([page('two')]));
  await settleProjectFilm(other);
  await editProjectFilm(other, null, [{ op: 'insert', clip: page('two-by-hand', { at: 5 }), track: 0 }]);
  /* a third holds the second as a clip, put in by hand: it follows it to where it is now */
  const third = join(root, await createTimeline(root, { name: 'Three' }));
  write(third, F([page('three')]));
  await settleProjectFilm(third);
  await editProjectFilm(third, null, [{ op: 'insert', clip: { id: 'held', src: '../Two/film.html', time: [0, 5], at: 5 }, track: 0 }]);
  await makeMainTimeline(root, folder);
  for (const at of [root, other, third]) await settleProjectFilm(at);
  assert.deepEqual(ids(read(root)), [['two', 'two-by-hand']]);
  assert.deepEqual(ids(read(other)), [['one', 'one-by-hand']]);
  assert.equal(clip(read(third), 'held').src, '../../film.html');
  /* a compound clip in it, changed by hand */
  const part = join(other, 'parts/group');
  mkdirSync(part, { recursive: true });
  write(part, F([page('first')]));
  await settleProjectFilm(part);
  await editProjectFilm(part, null, [{ op: 'insert', clip: page('first-by-hand', { at: 5 }), track: 0 }]);
  await deleteTimeline(root, folder);
  assert.equal(await createTimeline(root, { name: 'Two' }), folder, 'the same folder');
  write(other, F([page('new')]));
  await settleProjectFilm(other);
  assert.deepEqual(ids(read(other)), [['new']]);
  mkdirSync(part, { recursive: true });
  write(part, F([page('second')]));
  await settleProjectFilm(part);
  assert.deepEqual(ids(read(part)), [['second']]);
});

test('changing the main timeline leaves the separate pages and their pending edits in each folder', async () => {
  const root = await project(F([page('one')]));
  const folder = await createTimeline(root, { name: 'Two' });
  const other = join(root, folder);
  write(other, F([page('two')]));
  const third = join(root, await createTimeline(root, { name: 'Three' }));
  write(third, F([{ id: 'held', src: '../Two/film.html', time: [0, 5] }]));
  const places = [root, other, third];
  for (const [i, at] of places.entries()) {
    const ours = '<h1>person ' + i + '</h1>\n<section>before</section>\n';
    writeFileSync(join(at, 'title.html'), ours);
    personEdits.filesWritten(at, { 'title.html': '<h1>old</h1>\n<section>before</section>\n' }, { 'title.html': ours });
  }
  await makeMainTimeline(root, folder);
  for (const [i, at] of places.entries()) {
    writeFileSync(join(at, 'title.html'), '<h1>old</h1>\n<section>agent</section>\n');
    await personEdits.settleFiles(at, ['title.html']);
    assert.equal(readFileSync(join(at, 'title.html'), 'utf8'), '<h1>person ' + i + '</h1>\n<section>agent</section>\n');
    assert.match(tell(at) ?? '', /title\.html/);
  }
});

test('a late acknowledgement belongs to the film which issued the note, even after a rename or reuse', async () => {
  const agent = 'pid:late';
  const root = await project(F([page('main')]));
  const folder = await createTimeline(root, { name: 'Next' });
  const pending = () => {
    personEdits.studioWrote(root, 'title', 'Old notification.');
    return personEdits.noteFor(root, agent).id;
  };
  const stale = pending();
  await makeMainTimeline(root, folder);
  personEdits.studioWrote(root, 'title', 'New notification.');
  personEdits.noteSaid(stale);
  assert.match(tell(root, agent) ?? '', /New notification/);

  const previous = pending();
  personEdits.forgetWithin(root);
  personEdits.studioWrote(root, 'title', 'New project.');
  personEdits.noteSaid(previous);
  assert.match(tell(root, agent) ?? '', /New project/);

  const current = pending();
  const to = join(scratch, 'renamed');
  personEdits.folderMoved(root, to);
  personEdits.studioWrote(root, 'title', 'Reused folder.');
  assert.ok(personEdits.noteSaid(current));
  assert.equal(tell(to, agent), null);
  assert.match(tell(root, agent) ?? '', /Reused folder/);
});
