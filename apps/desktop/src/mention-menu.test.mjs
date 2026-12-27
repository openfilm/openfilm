import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MENTION_MENU_LIMIT, buildMentionMenu, matchMentionTrigger } from '../chat/src/components/prompt-editor/mention-menu.ts';

test('a folder name wins over a match in the path of a file inside it', () => {
  const item = (label, path) => ({ id: path, label, kind: 'file', keywords: [path], select: () => null });
  const providers = [
    { id: 'asset', items: [item('shot.mp4', 'assets/拍摄 #1/shot.mp4')] },
    { id: 'folders', items: [item('拍摄 #1', 'assets/拍摄 #1'), item('day', 'assets/拍摄 #1/day')] },
  ];
  const names = q => buildMentionMenu(providers, q).map(e => e.item.label);
  assert.deepEqual(names('拍摄'), ['拍摄 #1', 'day', 'shot.mp4']);
  assert.deepEqual(names('shot'), ['shot.mp4']);
  assert.deepEqual(names(''), ['shot.mp4', '拍摄 #1', 'day']);
});

test('`@` points at things and `/` names a skill: each opens only its own groups', () => {
  assert.deepEqual(matchMentionTrigger('@'), { char: '@', leadOffset: 0, query: '', replaceableString: '@' });
  /* `/` only for a menu that answers to it */
  assert.equal(matchMentionTrigger('/'), null);
  assert.deepEqual(matchMentionTrigger('/ car', ['@', '/']), { char: '/', leadOffset: 0, query: 'car', replaceableString: '/ car' });
  assert.deepEqual(matchMentionTrigger('用/ 卡', ['@', '/']), { char: '/', leadOffset: 1, query: '卡', replaceableString: '/ 卡' });
  for (const text of ['这就/', 'a/', '1/', '，/', '/ ']) assert.equal(matchMentionTrigger(text, ['/'])?.query, '', text);
  for (const text of ['/car', 'Now /car', 'Now / car']) assert.equal(matchMentionTrigger(text, ['/'])?.query, 'car');
  assert.equal(matchMentionTrigger('用 /卡', ['/'])?.query, '卡');
  for (const text of ['用/卡', 'assets/logo', 'https://x', '1/2', '/\n', '/\t', '/  cap', '/ cap ', '/ ' + 'a'.repeat(33)]) {
    assert.equal(matchMentionTrigger(text, ['@', '/']), null, text);
  }
  assert.equal(matchMentionTrigger('@clip / ca', ['@', '/'])?.char, '/');
  assert.equal(matchMentionTrigger('/a @b', ['@', '/'])?.char, '@');
  assert.equal(matchMentionTrigger('a@b', ['@', '/']), null);
  const items = (kind, n) => Array.from({ length: n }, (_, i) => ({ id: `${kind}:${i}`, kind, label: `${kind} ${i}`, select: () => null }));
  const providers = [
    { id: 'asset', groupLabel: 'Files', items: items('file', 2) },
    { id: 'skills', groupLabel: 'Skills', trigger: '/', items: items('skill', 3) },
  ];
  assert.deepEqual([...new Set(buildMentionMenu(providers, '').map((e) => e.providerId))], ['asset']);
  assert.deepEqual([...new Set(buildMentionMenu(providers, '', '/').map((e) => e.providerId))], ['skills']);
});

test('each group is cut on its own: many files keep the skills after them, each group with its title', () => {
  const items = (kind, n) => Array.from({ length: n }, (_, i) => ({ id: `${kind}:${i}`, kind, label: `${kind} ${i}`, select: () => null }));
  const menu = buildMentionMenu([
    { id: 'moment', groupLabel: 'Moments', items: items('time', 2) },
    { id: 'asset', groupLabel: 'Files', items: items('file', 50) },
    { id: 'skills', groupLabel: 'Skills', items: items('skill', 146), limit: Infinity },
  ], '');
  assert.equal(menu.filter((e) => e.providerId === 'moment').length, 2);
  assert.equal(menu.filter((e) => e.providerId === 'asset').length, MENTION_MENU_LIMIT);
  assert.equal(menu.filter((e) => e.providerId === 'skills').length, 146, 'a group with no cap shows every row');
  assert.deepEqual(menu.filter((e) => e.firstOfGroup).map((e) => e.groupLabel), ['Moments', 'Files', 'Skills']);
});

test('the skills menu ends in Manage skills while something matches, a row that names nothing and drops what was typed', () => {
  let managed = 0;
  const skills = {
    id: 'skills', groupLabel: 'Skills', trigger: '/', detailed: true, search: 'Type to find a tool',
    footer: { id: 'skills:manage', label: 'Manage skills', run: () => { managed += 1; } },
    items: [{ id: 'skill:cut', kind: 'skill', label: 'Cut to the beat', select: () => null }, { id: 'skill:dub', kind: 'skill', label: 'Dub', select: () => null }],
  };
  const menu = buildMentionMenu([skills], 'cu', '/');
  assert.deepEqual(menu.map((e) => e.item.label), ['Cut to the beat', 'Manage skills']);
  assert.equal(menu[0].detailed, true);
  const footer = menu.at(-1);
  assert.equal(footer.footer, true);
  assert.equal(footer.item.action, true);
  assert.equal(footer.item.select(), null, 'it puts no pill in the message');
  assert.equal(managed, 1);
  /* nothing matches: no menu at all, so the arrow keys stay the caret's */
  assert.deepEqual(buildMentionMenu([skills], 'zzz', '/'), []);
});

test('broad @ search keeps compact suggestions but finds every library item and prioritises a direct match', () => {
  const item = (label, keywords = []) => ({ id: label, label, keywords, kind: 'thing', select: () => ({ label }) });
  const providers = [
    { id: 'asset', items: [item('intro.mp4', ['assets/june/intro.mp4'])] },
    { id: 'saved', emptyLimit: 1, items: [item('title.png'), item('June.png')] },
    { id: 'voices', items: [item('June')] },
    { id: 'library', emptyLimit: 0, items: [item('Sunrise')] },
  ];
  const search = query => buildMentionMenu(providers, query);
  assert.deepEqual(search('').map(e => e.item.label), ['intro.mp4', 'title.png', 'June']);
  assert.deepEqual(search('june').map(e => e.providerId), ['voices', 'saved', 'asset']);
  assert.equal(search('sunrise')[0].item.select().label, 'Sunrise');
});
