import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  actionOf, assignKey, BUILT_IN_SCHEMES, comboCaps, comboOf, conflictOf, copyOf, CUSTOM_SLOTS, customKeymap, DEFAULT_KEY_PREFS,
  editable, hintOf, isCombo, keymapOf, keyPrefsOf, keyTable, keyTableOf, OWN_KEYS, platformCombo, restoreDefaults, schemeKeymap,
  setKeyTable, withKey, withoutKeys, type DeclaredKeys, type KeyPrefs, type Keymap,
} from './keymap.ts';
import type { KeyPress } from './key-press.ts';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';
import { zhCN } from '../i18n/zh-CN.ts';

const press = (key: string, mods: Partial<KeyPress> = {}): KeyPress => ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

/* a plugin's keys as its manifest would declare them: a tab of its own, actions there and in the editor's tabs */
const BOARD: DeclaredKeys = {
  tabs: [{ id: 'board', order: 10, title: { en: 'Board', 'zh-CN': '画板' } }],
  actions: [
    { id: 'add-note', tab: 'board', keys: ['n'], premiere: ['shift+n'], fcp: { mac: ['alt+n'], other: ['mod+alt+n'] }, title: { en: 'Add a note' } },
    { id: 'group', tab: 'board', keys: ['mod+g', 'Mod+G'], title: { en: 'Group' } },
    { id: 'tidy', tab: 'basic', keys: ['mod+shift+t'], title: { en: 'Tidy up' } },
    { id: 'look-around', tab: 'nowhere', keys: ['shift+l'], title: { en: 'Look around' } },
    /* one of the editor's own: not taken again */
    { id: 'undo', tab: 'board', keys: ['u'], title: { en: 'Undo, the board\'s way' } },
  ],
  fixed: [
    { id: 'pan', keys: ['Space'], title: { en: 'Hold to pan' } },
    { id: 'step-hold', tab: 'board', held: [['add-note', 'group']], title: { en: 'A note, then grouped' } },
  ],
};
/* the basic edits as an editing plugin declares them (Cut's are these): what the tests below build on */
const EDIT: DeclaredKeys = {
  owner: 'edit',
  tabs: [{ id: 'player', order: 20, title: { en: 'Player' } }, { id: 'basic', order: 30, title: { en: 'Basic' } }, { id: 'other', order: 40, title: { en: 'Other' } }],
  actions: [
    { id: 'play-pause', tab: 'player', keys: ['Space'], premiere: ['Space'], fcp: ['Space'], title: { en: 'Play / pause' } },
    { id: 'undo', tab: 'basic', keys: ['mod+z'], premiere: ['mod+z'], fcp: ['mod+z'], title: { en: 'Undo' } },
    { id: 'redo', tab: 'basic', keys: ['mod+shift+z'], premiere: ['mod+shift+z'], fcp: ['mod+shift+z'], title: { en: 'Redo' } },
    { id: 'cut', tab: 'basic', keys: ['mod+x'], premiere: ['mod+x'], fcp: ['mod+x'], title: { en: 'Cut' } },
    { id: 'copy', tab: 'basic', keys: ['mod+c'], premiere: ['mod+c'], fcp: ['mod+c'], title: { en: 'Copy' } },
    { id: 'paste', tab: 'basic', keys: ['mod+v'], premiere: ['mod+v'], fcp: ['mod+v'], title: { en: 'Paste' } },
    { id: 'duplicate', tab: 'basic', keys: ['mod+d'], premiere: ['mod+shift+/'], fcp: ['mod+d'], title: { en: 'Duplicate' } },
    { id: 'remove', tab: 'basic', keys: ['Backspace', 'Delete'], premiere: ['Backspace', 'Delete'], fcp: ['shift+Backspace', 'shift+Delete'], title: { en: 'Delete' } },
    { id: 'select-all', tab: 'basic', keys: ['mod+a'], premiere: ['mod+a'], fcp: ['mod+a'], title: { en: 'Select all' } },
    { id: 'refer', tab: 'other', keys: ['mod+l'], title: { en: 'Add to chat' } },
  ],
};
const BASE = keyTableOf([EDIT]);
/* the table in use, for what reads it (a plugin on that edits) */
setKeyTable(BASE);
const WITH_BOARD = keyTableOf([EDIT, BOARD]);
const MAC_OWN = schemeKeymap('openfilm', true, BASE);
const WIN_OWN = schemeKeymap('openfilm', false, BASE);

/** Every combination a keymap uses, and whether any is used twice (on that platform). */
function twice(keymap: Keymap, isMac: boolean): string[] {
  const seen = new Map<string, string>();
  const doubled: string[] = [];
  for (const [id, combos] of Object.entries(keymap)) for (const combo of combos) {
    const at = platformCombo(combo, isMac);
    if (seen.has(at)) doubled.push(`${at}: ${seen.get(at)} and ${id}`);
    seen.set(at, id);
  }
  return doubled;
}

test('the editor\'s own: the way of working alone, no tabs (every other key is a plugin\'s), named in the five languages', () => {
  assert.deepEqual(OWN_KEYS.actions.map((a) => [a.id, a.keys]), [['work-mode', ['mod+e']]]);
  assert.deepEqual(OWN_KEYS.tabs, []);
  for (const [lang, words] of Object.entries({ en, es, ja, ko, zhCN })) {
    const shortcuts = (words as { settings?: { shortcuts?: { actions?: Record<string, string> } } }).settings?.shortcuts;
    assert.ok(shortcuts?.actions?.['work-mode']?.trim(), lang);
  }
  assert.deepEqual(keyTableOf([]).actions.map((a) => a.id), ['work-mode']);
  for (const scheme of BUILT_IN_SCHEMES) for (const isMac of [true, false]) assert.deepEqual(twice(schemeKeymap(scheme, isMac, BASE), isMac), [], `${scheme} ${isMac}`);
  assert.equal(BASE.actions.find((a) => a.id === 'undo')?.owner, 'edit', 'a plugin\'s actions are its own');
  assert.equal(actionOf(press(' '), MAC_OWN, true), 'play-pause');
  assert.equal(actionOf(press('z', { metaKey: true }), MAC_OWN, true), 'undo');
  assert.equal(actionOf(press('z', { metaKey: true, shiftKey: true }), MAC_OWN, true), 'redo');
  assert.equal(actionOf(press('a', { metaKey: true }), MAC_OWN, true), 'select-all');
  assert.equal(actionOf(press('Delete'), MAC_OWN, true), 'remove');
  assert.equal(actionOf(press('l', { metaKey: true }), MAC_OWN, true), 'refer');
  assert.equal(actionOf(press('e', { metaKey: true }), MAC_OWN, true), 'work-mode');
});

test('a plugin\'s table joins the editor\'s: the editor\'s first, an id once, tabs by their order, a tab nobody has is Other', () => {
  assert.deepEqual(WITH_BOARD.tabs.map((t) => t.id), ['board', 'player', 'basic', 'other']);
  assert.deepEqual(WITH_BOARD.actions.map((a) => a.id), [...BASE.actions.map((a) => a.id), 'add-note', 'group', 'tidy', 'look-around']);
  assert.equal(WITH_BOARD.actions.find((a) => a.id === 'undo')?.owner, 'edit', 'the first plugin\'s undo, not the board\'s');
  assert.equal(WITH_BOARD.actions.find((a) => a.id === 'look-around')?.tab, 'other');
  assert.deepEqual(WITH_BOARD.actions.find((a) => a.id === 'group')?.keys, ['mod+g'], 'a key that is no combination is left out');
  assert.deepEqual(WITH_BOARD.fixed.map((f) => [f.id, f.tab]), [['pan', 'other'], ['step-hold', 'board']]);
  /* a second plugin naming the first's action takes nothing */
  const again = keyTableOf([BOARD, { actions: [{ id: 'add-note', tab: 'basic', keys: ['x'], title: { en: 'Mine' } }] }]);
  assert.equal(again.actions.find((a) => a.id === 'add-note')?.tab, 'board');
  assert.deepEqual(keyTableOf([null, undefined, {}]), keyTableOf([]));
});

test('the table in use: as set (the editor\'s own and the plugins\' on); a keymap is made for it', () => {
  const was = keyTable();
  try {
    assert.deepEqual(keyTable().actions.map((a) => a.id), BASE.actions.map((a) => a.id));
    assert.equal(schemeKeymap('openfilm', true)['add-note'], undefined);
    setKeyTable(WITH_BOARD);
    assert.deepEqual(schemeKeymap('openfilm', true)['add-note'], ['n']);
    assert.equal(actionOf(press('n'), keymapOf(DEFAULT_KEY_PREFS, true), true), 'add-note');
  } finally { setKeyTable(was); }
});

test('keys that are not the editor\'s stay the browser\'s, and Ctrl is the modifier off a Mac', () => {
  assert.equal(actionOf(press('z', { ctrlKey: true }), MAC_OWN, true), null, 'Ctrl+Z on a Mac is not ⌘Z');
  assert.equal(actionOf(press('z', { ctrlKey: true }), WIN_OWN, false), 'undo');
  assert.equal(actionOf(press('z', { metaKey: true }), WIN_OWN, false), null, 'the Windows key is no shortcut');
  assert.equal(actionOf(press('a', { ctrlKey: true }), MAC_OWN, true), null, 'Ctrl+A on a Mac moves the caret');
  assert.equal(actionOf(press('a', { metaKey: true, shiftKey: true }), MAC_OWN, true), null);
  assert.equal(actionOf(press('Shift', { shiftKey: true }), MAC_OWN, true), null, 'a modifier alone');
});

test('a key press as a combination, for recording a new key', () => {
  assert.equal(comboOf(press('B', { metaKey: true, shiftKey: true }), true), 'mod+shift+b');
  assert.equal(comboOf(press('b', { ctrlKey: true, shiftKey: true }), false), 'mod+shift+b', 'Ctrl is the modifier off a Mac');
  assert.equal(comboOf(press('s', { ctrlKey: true, shiftKey: true }), true), 'ctrl+shift+s', 'Control itself on a Mac');
  assert.equal(comboOf(press('k', { altKey: true, metaKey: true }), true), 'mod+alt+k');
  assert.equal(comboOf(press(' '), true), 'Space');
  assert.equal(comboOf(press('F5'), true), 'F5');
  assert.equal(comboOf({ ...press('!', { shiftKey: true }), code: 'Digit1' }, true), 'shift+1');
  assert.equal(comboOf(press('Meta', { metaKey: true }), true), null);
  assert.equal(comboOf(press('k', { metaKey: true }), false), null, 'the Windows key');
  for (const combo of ['mod+shift+b', 'ctrl+shift+s', 'mod+alt+k', 'Space', 'F5', 'shift+1']) assert.ok(isCombo(combo), combo);
  for (const combo of ['shift+mod+b', 'Mod+B', 'mod+', 'nope', '']) assert.ok(!isCombo(combo), combo);
});

test('hints and key caps follow the platform', () => {
  assert.equal(hintOf(MAC_OWN, 'redo', true), '⌘⇧Z');
  assert.equal(hintOf(WIN_OWN, 'redo', false), 'Ctrl+Shift+Z');
  assert.equal(hintOf(MAC_OWN, 'add-note', true), undefined, 'an action not in the table: no hint');
  assert.deepEqual(comboCaps('ctrl+shift+s', true), ['⌃', '⇧', 'S']);
  assert.deepEqual(comboCaps('ctrl+shift+s', false), ['Ctrl', 'Shift', 'S']);
  assert.deepEqual(comboCaps('Backspace', true), ['⌫']);
  assert.deepEqual(comboCaps('Backspace', false), ['Backspace']);
  assert.deepEqual(comboCaps('alt+', true), ['⌥'], 'a modifier held alone');
  assert.equal(hintOf({ ...MAC_OWN, undo: [] }, 'undo', true), undefined, 'no key, no hint');
});

test('the built-in schemes: each app\'s keys where an action has them (one list, or a Mac\'s and the rest\'s), OpenFilm\'s for the rest', () => {
  const premiere = schemeKeymap('premiere', true, WITH_BOARD);
  assert.deepEqual(premiere['add-note'], ['shift+n']);
  assert.deepEqual(premiere.group, ['mod+g'], 'what the app has no key for keeps OpenFilm\'s');
  assert.deepEqual(premiere.duplicate, ['mod+shift+/']);
  assert.deepEqual(schemeKeymap('fcp', true, WITH_BOARD)['add-note'], ['alt+n'], 'macOS');
  assert.deepEqual(schemeKeymap('fcp', false, WITH_BOARD)['add-note'], ['mod+alt+n'], 'Windows');
  assert.deepEqual(schemeKeymap('fcp', true, WITH_BOARD).remove, ['shift+Backspace', 'shift+Delete'], 'Replace with Gap');
  /* a key the app gives one action is taken from another's OpenFilm keys: no key does two things */
  const clash = keyTableOf([EDIT, { actions: [{ id: 'clash', tab: 'basic', keys: ['q'], premiere: ['mod+d'], title: { en: 'Clash' } }] }]);
  assert.deepEqual(schemeKeymap('premiere', true, clash).clash, ['mod+d']);
  assert.deepEqual(schemeKeymap('premiere', true, clash).duplicate, ['mod+shift+/']);
  const fromOpenFilm = keyTableOf([EDIT, { actions: [{ id: 'clash', tab: 'basic', keys: ['q'], fcp: ['mod+l'], title: { en: 'Clash' } }] }]);
  assert.deepEqual(schemeKeymap('fcp', true, fromOpenFilm).refer, [], 'Final Cut Pro\'s ⌘L is the other action\'s there');
});

test('a key that another action has is a conflict, and replacing takes it from that action', () => {
  const keymap = schemeKeymap('openfilm', true, WITH_BOARD);
  assert.equal(conflictOf(keymap, 'group', 'n', true), 'add-note');
  assert.equal(conflictOf(keymap, 'add-note', 'n', true), null, 'its own key');
  assert.equal(conflictOf(keymap, 'group', 'mod+shift+y', true), null);
  /* off a Mac, Control and the modifier are one key */
  assert.equal(conflictOf(schemeKeymap('openfilm', false, WITH_BOARD), 'group', 'ctrl+z', false), 'undo');
  assert.equal(conflictOf(keymap, 'group', 'ctrl+z', true), null, 'on a Mac ⌘ is not ⌃');
  const next = assignKey(keymap, 'group', 'n', true);
  assert.deepEqual(next.group, ['n']);
  assert.deepEqual(next['add-note'], []);
  assert.deepEqual(keymap['add-note'], ['n'], 'the keymap given is left as it was');
});

test('changing a built-in scheme copies it into a free custom slot first; a full set of slots says so', () => {
  const start: KeyPrefs = { scheme: 'premiere', custom: {} };
  const first = editable(start, true);
  assert.ok(first);
  assert.equal(first.copiedTo, 'custom1');
  assert.equal(first.prefs.scheme, 'custom1');
  assert.equal(first.prefs.custom.custom1?.base, 'premiere');
  assert.deepEqual(customKeymap(first.prefs.custom.custom1!, true), schemeKeymap('premiere', true), 'the copy has the scheme\'s keys');
  const changed = withKey(first.prefs, 'custom1', 'duplicate', 'mod+j', true);
  assert.deepEqual(keymapOf(changed, true).duplicate, ['mod+j']);
  assert.deepEqual(schemeKeymap('premiere', true).duplicate, ['mod+shift+/'], 'the built-in scheme stays as it is');

  /* the next copy goes into the next slot; a custom scheme is changed itself */
  const again = editable({ ...changed, scheme: 'fcp' }, true);
  assert.equal(again?.copiedTo, 'custom2');
  assert.equal(editable(changed, true)?.copiedTo, null);
  const full: KeyPrefs = { scheme: 'openfilm', custom: Object.fromEntries(CUSTOM_SLOTS.map((slot) => [slot, copyOf(start, 'openfilm', true)])) };
  assert.equal(editable(full, true), null);

  /* keys taken away, then the scheme it came from restored */
  const bare = withoutKeys(changed, 'custom1', 'undo', true);
  assert.deepEqual(keymapOf(bare, true).undo, []);
  assert.equal(actionOf(press('z', { metaKey: true }), keymapOf(bare, true), true), null);
  const restored = restoreDefaults(bare, 'custom1', true);
  assert.deepEqual(keymapOf(restored, true), schemeKeymap('premiere', true));
});

test('an action added after a custom scheme was made takes its base\'s keys, unless they are used', () => {
  const keys = Object.fromEntries(BASE.actions.filter((a) => a.id !== 'refer').map((a) => [a.id, [...MAC_OWN[a.id]!]]));
  keys.undo = ['n'];
  const keymap = customKeymap({ base: 'openfilm', keys }, true, WITH_BOARD);
  assert.deepEqual(keymap.refer, ['mod+l']);
  assert.deepEqual(keymap['add-note'], [], 'N is undo\'s now');
  assert.deepEqual(keymap.group, ['mod+g']);
});

test('a custom scheme still holding keys an action had by default before follows the defaults now; a key that frees goes back', () => {
  /* the board's grid was G and ⇧G; it is ⇧G now, and G shows the rulers */
  const MOVED = keyTableOf([EDIT, {
    tabs: [{ id: 'board', order: 10, title: { en: 'Board' } }],
    actions: [
      { id: 'grid', tab: 'board', keys: ['shift+g'], formerly: [['g', 'shift+g'], ['not a key', '']], title: { en: 'Grid' } },
      { id: 'rulers', tab: 'board', keys: ['g'], title: { en: 'Rulers' } },
    ],
  }]);
  assert.deepEqual(MOVED.actions.find((a) => a.id === 'grid')?.formerly, [['g', 'shift+g']], 'only lists of keys are kept');
  const own = Object.fromEntries(BASE.actions.map((a) => [a.id, [...MAC_OWN[a.id]!]]));
  /* copied before the rulers were: no word on them */
  const before = customKeymap({ base: 'openfilm', keys: { ...own, grid: ['shift+g', 'g'] } }, true, MOVED);
  assert.deepEqual(before.grid, ['shift+g']);
  assert.deepEqual(before.rulers, ['g']);
  /* kept since with the rulers keyless, as the copy left them */
  const kept = customKeymap({ base: 'openfilm', keys: { ...own, grid: ['g', 'shift+g'], rulers: [] } }, true, MOVED);
  assert.deepEqual(kept.grid, ['shift+g']);
  assert.deepEqual(kept.rulers, ['g']);
  /* set by hand (one key alone), or the rulers given another: as set */
  const set = customKeymap({ base: 'openfilm', keys: { ...own, grid: ['g'], rulers: [] } }, true, MOVED);
  assert.deepEqual([set.grid, set.rulers], [['g'], []]);
  const other = customKeymap({ base: 'openfilm', keys: { ...own, grid: ['g', 'shift+g'], rulers: ['r'] } }, true, MOVED);
  assert.deepEqual([other.grid, other.rulers], [['shift+g'], ['r']]);
  /* off a Mac, Control is the modifier: the same keys */
  const ctrl = keyTableOf([EDIT, { actions: [{ id: 'grid', tab: 'basic', keys: ['mod+shift+g'], formerly: [['mod+shift+g', 'mod+g']], title: { en: 'Grid' } }] }]);
  assert.deepEqual(customKeymap({ base: 'openfilm', keys: { grid: ['ctrl+g', 'mod+shift+g'] } }, false, ctrl).grid, ['mod+shift+g']);
});

test('a plugin turned off takes its keys with it; a custom scheme keeps what it gave them for when it is on again', () => {
  const was = keyTable();
  try {
    setKeyTable(WITH_BOARD);
    const mine = withKey(editable(DEFAULT_KEY_PREFS, true)!.prefs, 'custom1', 'add-note', 'mod+shift+n', true);
    assert.deepEqual(keymapOf(mine, true)['add-note'], ['mod+shift+n']);
    /* off: no key does it, and changing another key keeps it */
    setKeyTable(BASE);
    assert.equal(keymapOf(mine, true)['add-note'], undefined);
    assert.equal(actionOf(press('N', { metaKey: true, shiftKey: true }), keymapOf(mine, true), true), null);
    const changed = withKey(mine, 'custom1', 'refer', 'mod+shift+l', true);
    assert.deepEqual(changed.custom.custom1?.keys['add-note'], ['mod+shift+n']);
    /* what is kept keeps it too */
    assert.deepEqual(keyPrefsOf(JSON.parse(JSON.stringify(changed))).custom.custom1?.keys['add-note'], ['mod+shift+n']);
    /* on again: its key as set */
    setKeyTable(WITH_BOARD);
    assert.deepEqual(keymapOf(changed, true)['add-note'], ['mod+shift+n']);
    assert.deepEqual(keymapOf(changed, true).refer, ['mod+shift+l']);
  } finally { setKeyTable(was); }
});

test('what is kept: the scheme and the custom ones, checked when read', () => {
  const prefs = withKey(editable({ scheme: 'fcp', custom: {} }, true)!.prefs, 'custom1', 'refer', 'mod+shift+l', true);
  const back = keyPrefsOf(JSON.parse(JSON.stringify(prefs)));
  assert.deepEqual(back, prefs, 'a round trip through JSON');
  assert.deepEqual(keymapOf(back, true).refer, ['mod+shift+l']);

  assert.deepEqual(keyPrefsOf(null), DEFAULT_KEY_PREFS);
  assert.deepEqual(keyPrefsOf({ scheme: 'nope' }), DEFAULT_KEY_PREFS);
  assert.equal(keyPrefsOf({ scheme: 'custom2', custom: {} }).scheme, 'openfilm', 'an empty slot is no scheme');
  const odd = keyPrefsOf({
    scheme: 'custom1',
    custom: { custom1: { base: 'someday', keys: { undo: ['mod+e', 'Mod+E', 7], 'beam-me-up': ['x'], 'Not An Id': ['y'] } }, custom9: { base: 'openfilm', keys: {} } },
  });
  assert.equal(odd.scheme, 'custom1');
  assert.equal(odd.custom.custom1?.base, 'openfilm', 'an unknown base is OpenFilm');
  assert.deepEqual(odd.custom.custom1?.keys, { undo: ['mod+e'], 'beam-me-up': ['x'] }, 'keys that are none and ids that are none are left out; an action not in the table now is kept');
  assert.deepEqual(Object.keys(odd.custom), ['custom1']);
  assert.deepEqual(keymapOf(odd, true).undo, ['mod+e']);
  assert.deepEqual(keymapOf(odd, true).redo, ['mod+shift+z'], 'the rest from its base');
});
