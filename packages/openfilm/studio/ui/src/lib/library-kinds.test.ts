import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardOf, boardPlace, BOARDS, CAPTIONS, filmOf, folderOf, folderPlace, FREE, leaveLibraryPicker, LIBRARY_GROUPS, LIBRARY_KINDS, librarySpot, OWN_SKILLS, parseBeside, parseSpot, sameSpot, showLibrarySpot, spotNamed, STARRED, TIDY, TOOL_KINDS } from './library-kinds.ts';
import { en } from '../i18n/en.ts';
import { zhCN } from '../i18n/zh-CN.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';
import { es } from '../i18n/es.ts';

test('the twelve asset kinds and the four sidebar tools are separate', () => {
  assert.deepEqual(TOOL_KINDS, ['skill', 'connector', 'plugin', 'voice']);
  assert.equal(LIBRARY_KINDS.length, 12);
  assert.equal(new Set([...LIBRARY_KINDS, ...TOOL_KINDS]).size, 16);
  assert.deepEqual(LIBRARY_GROUPS.map((group) => [group.name, group.kinds.length]), [['mine', 4], ['ready', 8]]);
});

test('every class with what it is in a sentence, every kind, and every place inside one, has its word in the five languages', () => {
  const names = [...LIBRARY_KINDS, ...TOOL_KINDS, ...LIBRARY_GROUPS.flatMap((group) => [group.name, `${group.name}Say`]), 'ref', 'stock', 'caption'];
  for (const [name, table] of Object.entries({ en, zhCN, ja, ko, es })) {
    const words = (table as unknown as { libraryKinds: Record<string, string> }).libraryKinds;
    for (const word of names) assert.ok(words[word]?.trim(), `${name} has no word for ${word}`);
    /* told apart in the list by their names alone */
    const said = [...LIBRARY_KINDS, ...LIBRARY_GROUPS.map((group) => group.name)].map((kind) => words[kind]);
    assert.equal(new Set(said).size, said.length, `${name} says two of them the same`);
  }
});

test('a folder is a place inside one\'s own files, and so are the boards, with each of them', () => {
  assert.equal(folderPlace('Travel/Japan'), 'dir:Travel/Japan');
  assert.equal(folderPlace(''), '');
  assert.equal(folderOf('dir:Travel/Japan'), 'Travel/Japan');
  for (const at of [TIDY, FREE, BOARDS, boardPlace('b1'), '']) assert.equal(folderOf(at), null);
  assert.equal(boardOf(BOARDS), '');
  assert.equal(boardOf(boardPlace('b1')), 'b1');
  for (const at of [TIDY, FREE, '', 'dir:board']) assert.equal(boardOf(at), null);
});

test('a place named as it was before is found where it is now', () => {
  assert.deepEqual(spotNamed(null), { kind: 'files', at: '' });
  assert.deepEqual(spotNamed('music', 'openfilm/music-film'), { kind: 'music', at: 'openfilm/music-film' });
  assert.deepEqual(spotNamed('starred'), { kind: 'fav', at: '' });
  for (const old of ['unused', 'duplicates', 'missing']) assert.deepEqual(spotNamed(old), { kind: 'files', at: TIDY });
  /* what is installed was all on one page, once under the skills */
  assert.deepEqual(spotNamed('tools:skills'), { kind: 'skill', at: OWN_SKILLS });
  assert.deepEqual(spotNamed('skill', 'tools:editors'), { kind: 'plugin', at: '' });
  assert.deepEqual(spotNamed('skill', 'tools:connectors'), { kind: 'connector', at: '' });
  assert.deepEqual(spotNamed('tools:nothing'), spotNamed('tools'));
  /* kinds of their own once, now places in another */
  assert.deepEqual(spotNamed('ref'), { kind: 'files', at: '' });
  assert.deepEqual(spotNamed('ref', 'saved/OpenFilm Inspiration/rain.mp4'), { kind: 'files', at: '' });
  assert.deepEqual(spotNamed('stock'), { kind: 'files', at: FREE });
  assert.deepEqual(spotNamed('caption'), { kind: 'text', at: CAPTIONS });
  assert.deepEqual(spotNamed('cat:captions'), { kind: 'text', at: CAPTIONS });
  assert.deepEqual(spotNamed('cat:nothing'), { kind: 'files', at: '' });
  assert.deepEqual(spotNamed('saved/Travel/Japan'), { kind: 'files', at: 'dir:Travel/Japan' });
  assert.deepEqual(spotNamed('all', 'saved/Travel'), { kind: 'files', at: 'dir:Travel' });
  assert.deepEqual(spotNamed('all'), { kind: 'files', at: '' });
});

test('what storage holds is read back, anything else as one\'s own files', () => {
  for (const kind of ['skill', 'voice', 'plugin', 'connector']) {
    assert.deepEqual(parseSpot(JSON.stringify({ kind, at: 'mine' })), { kind: 'files', at: '' });
    assert.deepEqual(spotNamed(kind), { kind, at: '' }, 'explicit requests still open a picker');
  }
  assert.deepEqual(parseSpot('{"kind":"music","at":"mine"}'), { kind: 'music', at: 'mine' });
  assert.deepEqual(parseSpot('{"kind":"caption","at":""}'), { kind: 'text', at: CAPTIONS });
  assert.deepEqual(parseSpot('{"kind":"skill","at":"tools:connectors"}'), { kind: 'files', at: '' });
  for (const raw of [null, 'not json', '3', '{"kind":"tags"}']) assert.deepEqual(parseSpot(raw), { kind: 'files', at: '' });
  assert.ok(sameSpot(parseSpot('{"kind":"fav","at":""}'), { kind: 'fav', at: '' }));
  /* beside a film: what is in its project first, and what one liked is among one's files */
  assert.notEqual(filmOf(parseBeside(null).at), null);
  assert.ok(sameSpot(parseBeside('{"kind":"fav","at":""}'), { kind: 'files', at: STARRED }));
  assert.ok(sameSpot(parseBeside('{"kind":"filter","at":""}'), { kind: 'filter', at: '' }));
});

test('a tool request leaves the last material in place when its picker closes', () => {
  const music = spotNamed('music', 'mine');
  showLibrarySpot(music, 'page');
  showLibrarySpot(spotNamed('skill'), 'page');
  showLibrarySpot(spotNamed('tools:skills'), 'page');
  showLibrarySpot(spotNamed('voice'), 'film');
  leaveLibraryPicker('page');
  assert.deepEqual(librarySpot('page'), music);
  assert.equal(librarySpot('film').kind, 'voice');
  showLibrarySpot(spotNamed('sound'), 'film');
  leaveLibraryPicker('film');
  assert.equal(librarySpot('film').kind, 'sound');
});
