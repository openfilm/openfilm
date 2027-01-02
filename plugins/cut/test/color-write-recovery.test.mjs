import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { applyOps } from '@openfilm/film';
import { chainOf, declarations, newCtf, withAdjust } from 'openfilm/color';
import { planColorFilterActionFromFilm } from 'openfilm/kernel/color-ledger-params';
import { lookWrite, lutAmountWrite, lutWrite, prepareColorWrite } from '../src/lib/clip-color.ts';
import { matchWrite, savedMatch } from '../src/lib/match-layer.ts';

const hook = registerHooks({
  resolve(spec, context, next) {
    if ((context.parentURL?.endsWith('/color-files.ts') || context.parentURL?.endsWith('/color-write-recovery.ts')) && (spec.endsWith('?raw') || spec === '@openfilm/film/page' || spec === 'openfilm/studio')) {
      return { url: `fixture:${spec}`, shortCircuit: true };
    }
    return next(spec, context);
  },
  load(url, context, next) {
    if (!url.startsWith('fixture:')) return next(url, context);
    const source = url.endsWith('?raw') ? `export default ${JSON.stringify(readFileSync(new URL(`../../../packages/openfilm/src/color/transforms/${url.split('/').pop().slice(0, -4)}`, import.meta.url), 'utf8'))}`
      : url.endsWith('studio') ? 'export class ApiError extends Error { constructor(status) { super(String(status)); this.status = status; } }' : `export const filmApi = globalThis.colorTestApi; export { declarations } from ${JSON.stringify(import.meta.resolve('@openfilm/film/film-doc'))}; export { declared, withDeclarations } from ${JSON.stringify(import.meta.resolve('@openfilm/film/clip-look'))};`;
    return { format: 'module', source, shortCircuit: true };
  },
});
const api = globalThis.colorTestApi = {};
const kept = new Map();
globalThis.sessionStorage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key) };
globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
globalThis.document.hidden = false;
const { readColorTexts, writeColorFiles, STANDARD } = await import('../src/lib/color-files.ts');
const { beginColorWrite, colorWriteIsActive, confirmColorBinding, endColorWrite, readColorWriteRecovery, resumeColorWrite } = await import('../src/lib/color-write-recovery.ts');
hook.deregister();
delete globalThis.colorTestApi;

const fit = { base: { slope: [1.1, .94, 1], offset: [.04, 0, 0], power: [1, 1, 1], saturation: 1 }, strength: 73 };
let serial = 0;
async function scenario() {
  const id = `reload-recovery-${++serial}`, oldPath = 'looks/match-a-b.ctf';
  const oldText = matchWrite([{ id: 'a-b' }], () => null, new Map([['a-b', fit]]), STANDARD).files.find(file => file.clipId === 'a-b').text;
  const style = `--of-lut: url(looks/in-rec709.ctf) url(${oldPath}) url(looks/out-rec709.ctf);`;
  let film = { tracks: [{ clips: [{ id: 'a:b', style }, { id: 'a-b', style }] }] };
  let revision = 0;
  const disk = new Map([[oldPath, { text: oldText, rev: 'old-1' }], ...Object.entries(STANDARD).map(([path, text]) => [path, { text, rev: 'standard' }])]);
  api.readPage = async (_, path) => disk.get(path) ?? null;
  api.writePage = async (_, path, text, expected) => {
    assert.equal(disk.get(path)?.rev ?? null, expected, `revision for ${path}`);
    if (text === null) disk.delete(path); else disk.set(path, { text, rev: `write-${++revision}` });
    return disk.get(path)?.rev ?? null;
  };
  const clips = film.tracks[0].clips;
  const read = paths => readColorTexts(id, paths);
  const text = await read(clips.flatMap(clip => chainOf(clip.style)));
  const asked = matchWrite([clips[0]], text, new Map([['a:b', { ...fit, strength: 36 }]]), STANDARD, clips);
  const write = await prepareColorWrite(asked, clips, read);
  const edits = write.styles.map(one => ({ clip: one.id, before: clips.find(clip => clip.id === one.id).style ?? null, value: one.style }));
  const pending = beginColorWrite(id, 'film-1', 'plugin.cut.history.stepColor', write, edits);
  assert.ok(pending);
  assert.equal(colorWriteIsActive(id), true);
  const newPath = write.files.find(file => file.clipId === 'a:b').path;
  const strengths = () => ['a:b', 'a-b'].map(id => {
    const clip = film.tracks[0].clips.find(one => one.id === id);
    const path = chainOf(clip.style).find(path => path.startsWith('looks/match-'));
    return savedMatch(disk.get(path)?.text)?.strength;
  });
  return { id, oldPath, oldText, newPath, disk, write, pending, strengths, peerStyle: style, film: () => film, setFilm: next => { film = next; } };
}

test('a canceled reload does not retain an already completed journal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = await scenario();
  assert.notEqual(typeof await writeColorFiles(s.id, s.write.files, s.write.base), 'string');
  const film = applyOps(structuredClone(s.film()), [{ op: 'props', edits: s.pending.edits.map(({ clip, value }) => ({ clip, prop: 'style', value })) }]);
  s.setFilm(film);
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  assert.equal(unload.defaultPrevented, true);
  endColorWrite(s.pending, s.id);
  t.mock.timers.tick(50);
  assert.equal(readColorWriteRecovery(s.id), null, 'canceling must not leave a completed record for a false later recovery');
});

test('a canceled reload does not retain a rolled-back failure journal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = await scenario();
  const step = await writeColorFiles(s.id, s.write.files, s.write.base);
  assert.notEqual(typeof step, 'string', String(step));
  assert.equal(await step.rollback('edit failed'), 'edit failed');
  assert.equal(s.disk.has(s.newPath), false, 'the failed file transaction was actually rolled back');
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  assert.equal(unload.defaultPrevented, true);
  endColorWrite(s.pending, s.id);
  t.mock.timers.tick(50);
  assert.equal(readColorWriteRecovery(s.id), null, 'a rolled-back save must never be replayed after a canceled reload');
});

test('a canceled reload hidden through ten seconds cannot poison later journal cleanup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = await scenario();
  document.hidden = false;
  window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  document.hidden = true;
  endColorWrite(s.pending, s.id);
  t.mock.timers.tick(10000);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  const second = beginColorWrite(s.id, 'film-2', 'later visible save', s.write, s.pending.edits);
  assert.ok(second);
  endColorWrite(second, s.id);
  assert.equal(readColorWriteRecovery(s.id), null, 'returning to the foreground must restore normal settled-save cleanup');
});
test('a save settling between beforeunload and pagehide keeps the unload journal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = await scenario();
  assert.notEqual(typeof await writeColorFiles(s.id, s.write.files, s.write.base), 'string');
  window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  endColorWrite(s.pending, s.id);
  assert.equal(readColorWriteRecovery(s.id).id, s.pending.id, 'the old page finally ran before pagehide');
  window.dispatchEvent(new Event('pagehide'));
  t.mock.timers.tick(100);
  assert.equal(readColorWriteRecovery(s.id).id, s.pending.id, 'pagehide must cancel the canceled-navigation cleanup');
});
test('a reload after the delayed file receipt resumes the interrupted 36% binding and reuses its file at 58%', async () => {
  const s = await scenario();
  let release, landed;
  const gate = new Promise(resolve => { release = resolve; });
  const written = new Promise(resolve => { landed = resolve; });
  api.writePage = async (_, path, text, expected) => {
    assert.equal(s.disk.get(path)?.rev ?? null, expected);
    s.disk.set(path, { text, rev: 'delayed-' + path });
    if (path === s.newPath) { landed(); await gate; }
    return s.disk.get(path).rev;
  };
  const saving = writeColorFiles(s.id, s.write.files, s.write.base);
  await written;
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(unload.defaultPrevented, true, 'saving must not reload silently');
  assert.deepEqual(s.strengths(), [73, 73], 'the old page has a new orphan file and the old binding');
  assert.equal(savedMatch(s.disk.get(s.newPath).text).strength, 36);
  endColorWrite(s.pending, s.id);
  assert.equal(readColorWriteRecovery(s.id).id, s.pending.id, 'the unloading page must leave the journal for the next page');
  assert.equal(colorWriteIsActive(s.id), false);

  let bindings = 0;
  const result = await resumeColorWrite(s.pending, { rev: 'film-1', tracks: s.film().tracks }, async (edits, step) => {
    bindings++;
    assert.equal(step, null, 'the delayed PUT already landed; do not write it again');
    s.setFilm(applyOps(structuredClone(s.film()), [{ op: 'props', edits }]));
    return null;
  });
  assert.deepEqual(result, { state: 'recovered' });
  assert.equal(bindings, 1);
  assert.deepEqual(s.strengths(), [36, 73]);
  assert.equal(s.film().tracks[0].clips[1].style, s.peerStyle);
  assert.equal(readColorWriteRecovery(s.id), null);
  release();
  await saving;

  const target = s.film().tracks[0].clips[0];
  const text = await readColorTexts(s.id, chainOf(target.style));
  const next = await prepareColorWrite(matchWrite([target], text, new Map([['a:b', { ...fit, strength: 58 }]]), STANDARD, s.film().tracks[0].clips), s.film().tracks[0].clips, paths => readColorTexts(s.id, paths));
  const changed = await writeColorFiles(s.id, next.files, next.base);
  assert.notEqual(typeof changed, 'string', String(changed));
  assert.deepEqual([...s.disk.keys()].filter(path => path.startsWith('looks/match-')).sort(), [s.oldPath, s.newPath].sort());
  assert.deepEqual(s.strengths(), [58, 73]);
  assert.equal(s.film().tracks[0].clips[1].style.includes(s.oldPath), true);
});

test('a lost binding receipt keeps the file and journal until a reopened film confirms the binding', async () => {
  const s = await scenario();
  const step = await writeColorFiles(s.id, s.write.files, s.write.base);
  assert.notEqual(typeof step, 'string', String(step));
  const result = await resumeColorWrite(s.pending, { rev: 'film-1', tracks: s.film().tracks }, async () => 'receipt lost');
  assert.deepEqual(result, { state: 'failed', why: 'receipt lost' });
  assert.equal(savedMatch(s.disk.get(s.newPath).text).strength, 36, 'do not roll back a possibly bound file');
  assert.equal(readColorWriteRecovery(s.id).id, s.pending.id);
  const film = applyOps(structuredClone(s.film()), [{ op: 'props', edits: s.pending.edits.map(({ clip, value }) => ({ clip, prop: 'style', value })) }]);
  const done = await resumeColorWrite(s.pending, { rev: 'film-2', tracks: film.tracks }, async () => assert.fail('the binding is already present'));
  assert.deepEqual(done, { state: 'done' });
  assert.equal(readColorWriteRecovery(s.id), null);
  endColorWrite(s.pending);
});

test('recovery refuses a later timeline edit or a later file edit without writing over either', async () => {
  for (const change of ['timeline', 'file']) {
    const s = await scenario();
    const step = await writeColorFiles(s.id, s.write.files, s.write.base);
    assert.notEqual(typeof step, 'string', String(step));
    let film = structuredClone(s.film()), rev = 'film-1';
    if (change === 'timeline') {
      film.tracks[0].clips[0].style += ' opacity: .4;';
      rev = 'film-2';
    } else s.disk.set(s.newPath, { text: 'a later external edit', rev: 'external-1' });
    const before = structuredClone(film), bytes = s.disk.get(s.newPath);
    let bindings = 0;
    const result = await resumeColorWrite(s.pending, { rev, tracks: film.tracks }, async () => { bindings++; return null; });
    assert.equal(result.state, 'blocked');
    assert.equal(bindings, 0);
    assert.deepEqual(film, before);
    assert.equal(s.disk.get(s.newPath), bytes);
    endColorWrite(s.pending);
  }
});


test('a blocked first journal does not prevent a second independent save and recovery', async () => {
  const s = await scenario();
  assert.notEqual(typeof await writeColorFiles(s.id, s.write.files, s.write.base), 'string');
  let film = structuredClone(s.film());
  film.tracks[0].clips[0].style += ' opacity: .4;';
  const blocked = await resumeColorWrite(s.pending, { rev: 'film-2', tracks: film.tracks }, async () => assert.fail('the later edit must stay blocked'));
  assert.equal(blocked.state, 'blocked');
  window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  window.dispatchEvent(new Event('pagehide'));
  endColorWrite(s.pending, s.id);
  assert.equal(readColorWriteRecovery(s.id).id, s.pending.id, 'the blocked record is retained');

  const target = film.tracks[0].clips[0];
  const text = await readColorTexts(s.id, chainOf(target.style));
  const secondWrite = await prepareColorWrite(matchWrite([target], text, new Map([['a:b', { ...fit, strength: 58 }]]), STANDARD, film.tracks[0].clips), film.tracks[0].clips, paths => readColorTexts(s.id, paths));
  secondWrite.styles.forEach(one => { one.style = one.style?.replace(' opacity: .4', '') ?? null; });
  const secondEdits = secondWrite.styles.map(one => ({ clip: one.id, before: target.style, value: one.style }));
  const second = beginColorWrite(s.id, 'film-2', 'second save', secondWrite, secondEdits);
  assert.ok(second, 'the second save must receive its own recovery record');
  assert.notEqual(second.id, s.pending.id);
  assert.equal(readColorWriteRecovery(s.id).id, second.id);
  const archiveKey = 'openfilm.color-write-recovery.' + s.id + '.archive.' + s.pending.id;
  assert.equal(JSON.parse(kept.get(archiveKey)).id, s.pending.id, 'the blocked first record is archived, not discarded');

  const secondPath = secondWrite.files.find(file => file.clipId === 'a:b').path;
  assert.notEqual(secondPath, s.newPath);
  let landed, release;
  const gate = new Promise(resolve => { release = resolve; });
  const written = new Promise(resolve => { landed = resolve; });
  api.writePage = async (_, path, value, expected) => {
    assert.equal(s.disk.get(path)?.rev ?? null, expected);
    s.disk.set(path, { text: value, rev: 'second-delayed-' + path });
    if (path === secondPath) { landed(); await gate; }
    return s.disk.get(path).rev;
  };
  const saving = writeColorFiles(s.id, secondWrite.files, secondWrite.base);
  await written;
  window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  window.dispatchEvent(new Event('pagehide'));
  endColorWrite(second, s.id);
  const recovered = await resumeColorWrite(second, { rev: 'film-2', tracks: film.tracks }, async edits => {
    film = applyOps(structuredClone(film), [{ op: 'props', edits }]);
    return null;
  });
  assert.deepEqual(recovered, { state: 'recovered' });
  release();
  await saving;
  const current = film.tracks[0].clips.find(clip => clip.id === 'a:b');
  assert.equal(savedMatch(s.disk.get(secondPath).text).strength, 58);
  assert.ok(current.style.includes('opacity: .4'), 'the later edit survives the second recovery');
  assert.equal(film.tracks[0].clips.find(clip => clip.id === 'a-b').style, s.peerStyle);
  assert.equal([...s.disk.keys()].filter(path => path.startsWith('looks/match-')).length, 3, 'only the blocked orphan and the second independent file remain');
  assert.equal(readColorWriteRecovery(s.id), null);
  assert.equal(JSON.parse(kept.get(archiveKey)).id, s.pending.id, 'the first blocked record remains available for inspection');
});

test('a completed but uncleared first journal is archived rather than replayed by a second save', async () => {
  const s = await scenario();
  assert.notEqual(typeof await writeColorFiles(s.id, s.write.files, s.write.base), 'string');
  let film = applyOps(structuredClone(s.film()), [{ op: 'props', edits: s.pending.edits.map(({ clip, value }) => ({ clip, prop: 'style', value })) }]);
  window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  window.dispatchEvent(new Event('pagehide'));
  endColorWrite(s.pending, s.id);
  assert.equal(readColorWriteRecovery(s.id).id, s.pending.id, 'the unload marker leaves the completed record for reconciliation');

  const target = film.tracks[0].clips[0];
  const text = await readColorTexts(s.id, chainOf(target.style));
  const secondWrite = await prepareColorWrite(matchWrite([target], text, new Map([['a:b', { ...fit, strength: 58 }]]), STANDARD, film.tracks[0].clips), film.tracks[0].clips, paths => readColorTexts(s.id, paths));
  secondWrite.styles.forEach(one => { one.style = one.style?.replace(' opacity: .4', '') ?? null; });
  const second = beginColorWrite(s.id, 'film-2', 'second save', secondWrite, secondWrite.styles.map(one => ({ clip: one.id, before: target.style, value: one.style })));
  assert.ok(second, 'a completed old record must not suppress the second journal');
  const archiveKey = 'openfilm.color-write-recovery.' + s.id + '.archive.' + s.pending.id;
  assert.equal(JSON.parse(kept.get(archiveKey)).id, s.pending.id);
  const recovered = await resumeColorWrite(second, { rev: 'film-2', tracks: film.tracks }, async edits => {
    film = applyOps(structuredClone(film), [{ op: 'props', edits }]);
    return null;
  });
  assert.deepEqual(recovered, { state: 'recovered' });
  const current = film.tracks[0].clips.find(clip => clip.id === 'a:b');
  const secondPath = secondWrite.files.find(file => file.clipId === 'a:b').path;
  assert.equal(savedMatch(s.disk.get(secondPath).text).strength, 58);
  assert.ok(!current.style.includes('match-x-613a62.ctf') || secondPath === 'looks/match-x-613a62.ctf');
  assert.equal(film.tracks[0].clips.find(clip => clip.id === 'a-b').style, s.peerStyle);
  assert.equal(readColorWriteRecovery(s.id), null);
  assert.equal(JSON.parse(kept.get(archiveKey)).id, s.pending.id);
});

test('a same-file strength-only second save still enters the journal through the real style comparison', async () => {
  const s = await scenario();
  assert.notEqual(typeof await writeColorFiles(s.id, s.write.files, s.write.base), 'string');
  let film = applyOps(structuredClone(s.film()), [{ op: 'props', edits: s.pending.edits.map(({ clip, value }) => ({ clip, prop: 'style', value })) }]);
  window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  window.dispatchEvent(new Event('pagehide'));
  endColorWrite(s.pending, s.id);
  assert.equal(readColorWriteRecovery(s.id).id, s.pending.id);

  const target = film.tracks[0].clips.find(clip => clip.id === 'a:b');
  const text = await readColorTexts(s.id, chainOf(target.style));
  const secondWrite = await prepareColorWrite(matchWrite([target], text, new Map([['a:b', { ...fit, strength: 58 }]]), STANDARD, film.tracks[0].clips), film.tracks[0].clips, paths => readColorTexts(s.id, paths));
  const changed = secondWrite.styles.filter(one => (target.id === one.id ? target.style : film.tracks[0].clips.find(clip => clip.id === one.id)?.style) !== one.style)
    .map(one => ({ clip: one.id, before: film.tracks[0].clips.find(clip => clip.id === one.id)?.style ?? null, value: one.style }));
  assert.equal(changed.length, 1, 'declaration reordering makes the real string comparison register the strength-only save');
  const secondPath = secondWrite.files.find(file => file.clipId === 'a:b').path;
  assert.equal(secondPath, s.newPath);
  const second = beginColorWrite(s.id, 'film-2', 'strength only', secondWrite, changed);
  assert.ok(second, 'the strength-only save still needs its own recovery record');
  assert.notEqual(second.id, s.pending.id);
  assert.equal(readColorWriteRecovery(s.id).id, second.id);
  const archiveKey = 'openfilm.color-write-recovery.' + s.id + '.archive.' + s.pending.id;
  assert.equal(JSON.parse(kept.get(archiveKey)).id, s.pending.id);

  window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  window.dispatchEvent(new Event('pagehide'));
  endColorWrite(second, s.id);
  const recovered = await resumeColorWrite(second, { rev: 'film-2', tracks: film.tracks }, async edits => {
    film = applyOps(structuredClone(film), [{ op: 'props', edits }]);
    return null;
  });
  assert.deepEqual(recovered, { state: 'recovered' });
  assert.equal(savedMatch(s.disk.get(secondPath).text).strength, 58);
  assert.equal(film.tracks[0].clips.find(clip => clip.id === 'a-b').style, s.peerStyle);
  assert.equal([...s.disk.keys()].filter(path => path.startsWith('looks/match-')).length, 2);
  assert.equal(readColorWriteRecovery(s.id), null);
});

test('recovering a preset restores its finish and ownership after the files landed', async () => {
  const id = 'recovery-preset';
  const clips = [{ id: 'a', style: 'opacity: .6; --of-vignette: 0.3' }];
  const disk = new Map(Object.entries(STANDARD).map(([path, text]) => [path, { text, rev: 'standard' }]));
  api.readPage = async (_, path) => disk.get(path) ?? null;
  const read = paths => readColorTexts(id, paths);
  const look = { layer: withAdjust(null, { exposure: 1 }), after: [], finish: { '--of-vignette': '0.8' } };
  const asked = lookWrite(clips, look, await read(Object.keys(STANDARD)), STANDARD);
  const write = await prepareColorWrite(asked, clips, read);
  const value = write.styles[0].style;
  const pending = beginColorWrite(id, 'film-1', 'preset', write, [{ clip: 'a', before: clips[0].style, value }]);
  assert.ok(pending);
  for (const file of write.files) disk.set(file.path, { text: file.text, rev: 'landed' });
  window.dispatchEvent(new Event('pagehide'));
  endColorWrite(pending, id);
  let restored;
  const result = await resumeColorWrite(readColorWriteRecovery(id), { rev: 'film-1', tracks: [{ clips }] }, async edits => {
    restored = edits[0].value;
    return null;
  });
  assert.equal(result.state, 'recovered');
  assert.deepEqual(Object.fromEntries(declarations(restored)), Object.fromEntries(declarations(value)),
    'the recovered clip must keep opacity and receive the new vignette, LUT and shot owner');
});

function interruptedStyle(before, value) {
  const id = `style-only-${++serial}`;
  const pending = beginColorWrite(id, 'film-1', 'grade', { files: [], styles: [{ id: 'a', style: value }] }, [{ clip: 'a', before, value }]);
  window.dispatchEvent(new Event('pagehide'));
  endColorWrite(pending, id);
  return { pending: readColorWriteRecovery(id), current: { rev: 'film-1', tracks: [{ clips: [{ id: 'a', style: before }] }] } };
}

test('a vignette alone must be bound before the journal can be cleared', async () => {
  const { pending, current } = interruptedStyle('opacity: .6; --of-vignette: 0.3', 'opacity: .6; --of-vignette: 0.8');
  let restored;
  const result = await resumeColorWrite(pending, current, async (edits, step) => {
    assert.equal(step, null);
    restored = applyOps(structuredClone(current), [{ op: 'props', edits }]);
    return null;
  });
  assert.equal(result.state, 'recovered');
  assert.deepEqual(Object.fromEntries(declarations(restored.tracks[0].clips[0].style)), { opacity: '.6', '--of-vignette': '0.8' });
  assert.equal(readColorWriteRecovery(pending.projectId), null);
});

test('recovery removes old grade declarations and updates local and higher layers without replacing other effects', async () => {
  const other = 'opacity: .6; --of-flip: x; filter: brightness(1.1)';
  const old = `${other}; --of-grain-2: .5; --of-place-2: person; --of-shot-file: a looks%2Fshot-a.ctf; --of-match-file: a looks%2Fmatch-a.ctf; --of-lut: url(looks/shot-a.ctf)`;
  const grade = '--of-clarity-2: .3; --of-place-3: person; --of-local: 15 24 50 50 18 32 28 10 0 0 1';
  for (const [before, value, expected] of [[old, grade, `${other}; ${grade}`], [old, null, other], ['--of-vignette: .2', null, null]]) {
    const { pending, current } = interruptedStyle(before, value);
    let restored;
    const result = await resumeColorWrite(pending, current, async edits => { restored = edits[0].value; return null; });
    assert.equal(result.state, 'recovered');
    if (expected === null) assert.equal(restored, null);
    else assert.deepEqual(Object.fromEntries(declarations(restored)), Object.fromEntries(declarations(expected)));
  }
});

test('recovery takes off a legacy SVG grade without dropping the rest of the filter', async () => {
  const before = 'filter: url("data:image/svg+xml,%3Csvg%2F%3E#openfilm-look") brightness(1.1); opacity: .7';
  const { pending, current } = interruptedStyle(before, 'filter: brightness(1.1); opacity: .7');
  let restored;
  const result = await resumeColorWrite(pending, current, async edits => { restored = edits[0].value; return null; });
  assert.equal(result.state, 'recovered');
  assert.equal(restored, 'filter: brightness(1.1); opacity: .7');
});

test('the saved film must confirm the whole binding before the recovery journal is cleared', async () => {
  const value = 'opacity: .6; --of-vignette: 0.8; --of-grain-2: 0.4';
  const { pending, current } = interruptedStyle('opacity: .6', value);
  const recover = () => resumeColorWrite(pending, current, edits => confirmColorBinding(pending.projectId, edits));
  for (const style of ['opacity: .6; --of-vignette: 0.8', '--of-vignette: 0.8; --of-grain-2: 0.4', undefined, value]) {
    const film = { tracks: [{ clips: style ? [{ id: 'a', style }] : [] }] };
    api.film = async () => ({ rev: 'film-2', doc: film, value: film });
    const result = await recover();
    if (style === value) {
      assert.equal(result.state, 'recovered');
      assert.equal(readColorWriteRecovery(pending.projectId), null);
    } else {
      assert.equal(result.state, 'failed');
      assert.equal(readColorWriteRecovery(pending.projectId).id, pending.id);
    }
  }
});

test('a missing target is not a completed removal, even if the expected style is empty', async () => {
  const { pending } = interruptedStyle('--of-vignette: .2', null);
  const result = await resumeColorWrite(pending, { rev: 'film-2', tracks: [] }, async () => assert.fail('missing target'));
  assert.equal(result.state, 'blocked');
  assert.equal(readColorWriteRecovery(pending.projectId).id, pending.id);
});

test('removing an agent filter keeps a manually reimported LUT after recovery', async () => {
  const lut = { path: 'looks/luts/a-0123456789abcdef.cube', text: 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8) };
  const warm = { filterId: 'warm', label: 'Warm', origin: 'agent', layerPath: 'looks/fx-warm.ctf',
    scopeClipIds: ['a'], linkedAfterUrls: [lut.path], amount: 1, baseParams: {} };
  const clip = { id: 'a', src: 'a.mp4', style: `--of-lut: url(looks/in-rec709.ctf) url(${warm.layerPath}) url(looks/out-rec709.ctf) url(${lut.path})` };
  const tuned = lutAmountWrite([clip], path => path === lut.path ? lut.text : null, () => ({ strength: 50, skin: 0 }));
  const before = tuned.styles[0].style;
  assert.equal(chainOf(before).at(-1), 'looks/luts/a-0123456789abcdef~50-0.cube');
  const value = lutWrite([{ ...clip, style: before }], lut).styles[0].style;
  const afterRemoval = style => {
    const film = { tracks: [{ clips: [{ ...clip, style }] }] };
    const plan = planColorFilterActionFromFilm(film, { entries: { warm } }, { action: { kind: 'remove', filterId: 'warm', clipId: 'a' } });
    assert.ok(plan.ok, plan.error);
    const chain = chainOf(plan.styles[0].style);
    assert.ok(!chain.includes(warm.layerPath));
    return chain.filter(path => path.endsWith('.cube'));
  };
  assert.deepEqual(afterRemoval(before), [], 'the retuned LUT still belongs to the filter');
  assert.deepEqual(afterRemoval(value), [lut.path], 'a completed reimport is independent');
  const { pending, current } = interruptedStyle(before, value);
  let restored;
  const result = await resumeColorWrite(pending, current, async edits => {
    restored = applyOps(structuredClone(current), [{ op: 'props', edits }]).tracks[0].clips[0].style;
    return null;
  });
  assert.equal(result.state, 'recovered');
  assert.deepEqual(afterRemoval(restored), [lut.path]);
  assert.deepEqual(Object.fromEntries(declarations(restored)), Object.fromEntries(declarations(value)));
});

test('a missing LUT ownership marker in the saved film keeps the recovery journal', async () => {
  const before = '--of-lut: url(looks/fx-warm.ctf) url(looks/luts/a-0123456789abcdef~50-0.cube)';
  const imported = before.replace('~50-0.cube', '.cube');
  const { pending, current } = interruptedStyle(before, `${imported}; --of-lut-detached: warm`);
  const film = { tracks: [{ clips: [{ id: 'a', style: imported }] }] };
  api.film = async () => ({ rev: 'film-2', doc: film, value: film });
  const result = await resumeColorWrite(pending, current, edits => confirmColorBinding(pending.projectId, edits));
  assert.equal(result.state, 'failed');
  assert.equal(readColorWriteRecovery(pending.projectId).id, pending.id);
});
