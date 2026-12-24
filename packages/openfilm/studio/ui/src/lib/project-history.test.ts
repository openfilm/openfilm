import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  autoFailedText, changeParts, counted, daysLeft, fileNames, filterHistoryVersions, HISTORY_VERSION_TYPES, historyApi, historyErrorKey, historyErrorText,
  historyMoved, historyProgressOf, historyVersionType, isAutomatic, listed, normalizeHistory, sentences, versionLabel,
  type Summary, type Version,
} from './project-history.ts';
import { LANGUAGES } from '../i18n/index.ts';

const version = (v: Partial<Version>): Version => ({ commit: 'c', parents: [], at: 0, kind: 'named', name: '', restored: null, told: null, ...v });
const summary = (s: Partial<Summary>): Summary => ({ scenes: { added: 0, removed: 0, edited: 0 }, sounds: { added: 0, removed: 0, edited: 0 }, stage: false, other: false, ...s });

test('the server\'s answer is checked: what cannot be read is left out, not drawn empty', () => {
  assert.equal(normalizeHistory(null), null);
  assert.equal(normalizeHistory({ status: {} }), null, 'no versions list');
  const read = normalizeHistory({
    status: { head: 'abc', branch: 'main', changes: { count: 2, summary: { scenes: { added: 1 } }, files: [{ path: 'a.html', change: 'added' }, { path: 'b.html', change: 'odd' }, { nope: 1 }] } },
    versions: [{ commit: 'abc', parents: ['def', 7], kind: 'auto', at: 5 }, { kind: 'named' }, { commit: 'def', kind: 'dance', name: 'Old' }],
    more: true,
  });
  assert.deepEqual(read?.status.changes?.files, [{ path: 'a.html', change: 'added' }, { path: 'b.html', change: 'modified' }]);
  assert.deepEqual(read?.versions.map((v) => [v.commit, v.kind, v.name, v.parents]), [['abc', 'auto', '', ['def']], ['def', 'named', 'Old', []]]);
  assert.equal(read?.status.branch, 'main');
  assert.equal(read?.more, true);
  assert.equal(read?.deletedCount, 0, 'older servers have no deleted records');
  assert.equal(normalizeHistory({ status: {}, versions: [], deletedCount: 3 })?.deletedCount, 3);
  assert.equal(normalizeHistory({ status: { changes: null }, versions: [] })?.status.branch, null, 'a version checked out on its own');
  /* what a version changed, and why none is saved on its own: said by newer servers only */
  assert.deepEqual(read?.versions.map((v) => v.told), [null, null]);
  assert.equal(read?.autoFailed, null);
  const told = normalizeHistory({ status: {}, versions: [{ commit: 'a', told: { files: 3, scenes: { added: 1, edited: 'x' }, stage: true } }], autoFailed: '' });
  assert.deepEqual(told?.versions[0].told, { files: 3, summary: summary({ scenes: { added: 1, removed: 0, edited: 0 }, stage: true }) });
  assert.equal(told?.autoFailed, '', 'it fails, for a reason with no word of its own');
});

test('a version is called by its message, else by what it is', () => {
  const named = version({ commit: 'a', name: 'Rough cut', at: 100 });
  const auto = version({ commit: 'b', kind: 'auto', at: 200 });
  const all = [named, auto];
  assert.deepEqual(versionLabel(named, all), { key: '', name: 'Rough cut' });
  assert.deepEqual(versionLabel(auto, all), { key: 'versions.kindAuto' });
  assert.deepEqual(versionLabel(version({ kind: 'restore', restored: 'a' }), all), { key: 'versions.kindRestore', name: 'Rough cut' });
  assert.deepEqual(versionLabel(version({ kind: 'restore', restored: 'b' }), all), { key: 'versions.kindRestoreAt', at: 200 });
  assert.deepEqual(versionLabel(version({ kind: 'parked', name: 'idea' }), all), { key: 'versions.kindParked', name: 'idea' });
  assert.deepEqual(versionLabel(version({ kind: 'saved' }), all), { key: 'versions.kindSaved' });
  assert.equal(isAutomatic(auto), true);
  assert.equal(isAutomatic(named), false);
});

test('what changed is told in the film\'s terms, else by the files', () => {
  assert.deepEqual(changeParts(summary({ scenes: { added: 2, removed: 1, edited: 3 }, sounds: { added: 1, removed: 0, edited: 0 }, stage: true }), 9), [
    { key: 'versions.clipsEdited', n: 3 }, { key: 'versions.clipsAdded', n: 2 }, { key: 'versions.clipsRemoved', n: 1 }, { key: 'versions.soundsAdded', n: 1 }, { key: 'versions.stageChanged', n: 1 },
  ]);
  assert.deepEqual(changeParts(summary({ other: true }), 4), [{ key: 'versions.filesChanged', n: 4 }]);
  assert.deepEqual(changeParts(null, 0), [], 'an earlier edition\'s version, which did not say');
  assert.equal(counted('1 clip added|{n} clips added', 1), '1 clip added');
  assert.equal(counted('1 clip added|{n} clips added', 12), '12 clips added');
  assert.equal(counted('加了 {n} 个片段', 1), '加了 1 个片段', 'a language with one form');
});

test('things and sentences are put after one another as each language does', () => {
  assert.equal(listed('en', ['a', 'b']), 'a, b');
  assert.equal(listed('zh-CN', ['a', 'b']), 'a，b');
  assert.equal(sentences('ja', ['一。', null, '二。']), '一。二。');
  assert.equal(sentences('es', ['Uno.', false, 'Dos.']), 'Uno. Dos.');
  assert.equal(fileNames('en', ['assets/a.mp4', 'b.mp4'], 'and {n} more'), 'a.mp4, b.mp4');
  assert.equal(fileNames('zh-CN', ['a', 'x/b', 'c', 'd', 'e'], '还有 {n} 个'), 'a、b、c、还有 2 个');
});

test('the days a deleted version is still there', () => {
  const now = Date.UTC(2026, 11, 24);
  assert.equal(daysLeft(now + 30 * 86_400_000 - 1, now), 29);
  assert.equal(daysLeft(now + 3_600_000, now), 0, 'its last day');
  assert.equal(daysLeft(now - 1, now), 0);
  assert.equal(daysLeft(undefined, now), null, 'none is let go by itself');
});

test('history search combines names, times and type filters without forcing a hidden automatic version into the list', () => {
  const versions = [
    version({ commit: 'auto', kind: 'auto', name: '', at: 21 }),
    version({ commit: 'named', kind: 'named', name: 'V２ 客户确认版', at: 20 }),
    version({ commit: 'restore', kind: 'restore', at: 19 }),
    version({ commit: 'saved', kind: 'saved', at: 18 }),
  ];
  const options = { types: new Set(HISTORY_VERSION_TYPES), namedOnly: false, search: '', textOf: (v: Version) => `${v.name} ${v.at}:30 ${historyVersionType(v)}` };
  assert.deepEqual(filterHistoryVersions(versions, options), versions);
  assert.deepEqual(filterHistoryVersions(versions, { ...options, search: ' v2  20:30 ' }).map((v) => v.commit), ['named'], 'case, full-width characters and multiple terms are normalized');
  assert.deepEqual(filterHistoryVersions(versions, { ...options, types: new Set(['manual', 'restore']) }).map((v) => v.commit), ['named', 'restore', 'saved']);
  assert.deepEqual(filterHistoryVersions(versions, { ...options, namedOnly: true }).map((v) => v.commit), ['named']);
  assert.deepEqual(filterHistoryVersions(versions, { ...options, types: new Set() }), []);
  assert.deepEqual(filterHistoryVersions(versions, { ...options, search: 'missing' }), []);
  assert.equal(historyVersionType(version({ kind: 'before-restore' })), 'restore', 'what was there before going back is not among the auto-saves');
  assert.equal(isAutomatic(version({ kind: 'before-restore' })), false, 'and is drawn as large as the person\'s own');
  assert.equal(isAutomatic(version({ kind: 'auto', name: 'The good one' })), false, 'one the person named is theirs');
  assert.equal(historyVersionType(version({ kind: 'parked' })), 'other');
});

test('a progress event is read only when it is one; a checkout says the folder moved', () => {
  assert.deepEqual(historyProgressOf({ type: 'history-progress', op: 'save', phase: 'store', done: 2, total: 5 }), { op: 'save', phase: 'store', done: 2, total: 5 });
  assert.equal(historyProgressOf({ type: 'history' }), null);
  assert.equal(historyProgressOf({ type: 'history-progress', phase: 'dance' }), null);
  assert.equal(historyMoved({ type: 'history', moved: true }), true);
  assert.equal(historyMoved({ type: 'history' }), false);
});

test('a refusal is said in our own words', () => {
  const key = (code: string | null, status = 409, body?: Record<string, unknown>) => historyErrorKey({ status, code, body });
  assert.equal(key('nothing'), 'versions.errorNothing');
  assert.equal(key('lost'), 'versions.errorLost');
  assert.equal(key('not-in-version'), 'versions.errorNotInVersion');
  assert.equal(key('current'), 'versions.errorDeleteCurrent');
  assert.equal(key('deleted'), 'versions.errorDeleted');
  assert.equal(key('none', 404), 'versions.errorGone');
  assert.equal(key('busy'), 'versions.errorBusy');
  assert.equal(key('read-only', 403), 'versions.errorReadOnly');
  assert.equal(key('damaged', 500), 'versions.errorDamaged');
  assert.equal(key('newer'), 'versions.errorNewer');
  assert.equal(key('format', 500), 'versions.errorFormat');
  assert.equal(key('room', 507, { needs: 5e9, free: 1e9 }), 'versions.errorRoom');
  assert.equal(key('room', 507, { needs: 0, free: 1e3 }), 'versions.errorRoomShort', 'full half way: what it needed is not known');
  assert.equal(key('changed', 409, { path: 'assets/a.mp4' }), 'versions.errorChanged');
  assert.equal(key('changed'), 'versions.errorGeneric');
  assert.equal(key('a new one'), 'versions.errorGeneric');
  assert.equal(key(null, 501), 'versions.errorUnavailable');
  assert.equal(key(null, 500), 'versions.errorGeneric');
  const words = (k: string) => ({ 'versions.errorRoom': 'needs {needs}, {free} free', 'versions.errorChanged': '{file} is being written' })[k] ?? k;
  assert.equal(historyErrorText(words, { status: 507, code: 'room', body: { needs: 2, free: 1 } }, (n) => `${n} GB`), 'needs 2 GB, 1 GB free');
  assert.equal(historyErrorText(words, { status: 409, code: 'changed', body: { path: 'a$&.mp4' } }, String), 'a$&.mp4 is being written', 'a name with a $ in it is itself');
});

test('versions not being saved on their own: said with why, and whether it is tried again', () => {
  const words = (k: string) => (k === 'versions.autoSaveFailing' ? 'Not saved. {why}' : `<${k.slice(9)}>`);
  assert.equal(autoFailedText(words, 'en', ''), 'Not saved. <autoSaveRetry>');
  assert.equal(autoFailedText(words, 'en', 'room'), 'Not saved. <errorRoomShort> <autoSaveRetry>');
  assert.equal(autoFailedText(words, 'en', 'read-only'), 'Not saved. <errorReadOnly>', 'someone has to do something first');
});

test('the history that cannot be shown says why, when there is a reason of its own', async (t) => {
  const answer = (status: number, body: unknown) => { t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(body), { status })); };
  answer(409, { code: 'newer' });
  assert.deepEqual(await historyApi.load('p'), { state: null, error: 'versions.errorNewer' });
  answer(500, { error: 'x' });
  assert.deepEqual(await historyApi.load('p'), { state: null, error: 'versions.loadFailed' });
  answer(200, { odd: true });
  assert.deepEqual(await historyApi.load('p'), { state: null, error: 'versions.loadFailed' });
  answer(200, { status: {}, versions: [] });
  assert.equal((await historyApi.load('p')).error, null);
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  assert.deepEqual(await historyApi.load('p'), { state: null, error: 'versions.loadFailed' });
});

test('every language says every word of the window, with the same blanks to fill', () => {
  const blanks = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();
  const table = (code: string) => (LANGUAGES.find((l) => l.code === code)!.words as { versions: Record<string, string> }).versions;
  const en = table('en');
  for (const { code } of LANGUAGES) {
    const words = table(code);
    assert.deepEqual(Object.keys(words).sort(), Object.keys(en).sort(), code);
    for (const key of Object.keys(en)) assert.deepEqual(blanks(words[key]), blanks(en[key]), `${code} ${key}`);
  }
});
