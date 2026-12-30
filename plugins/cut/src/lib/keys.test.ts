/*
 * Cut's keyboard shortcuts, as its manifest declares them (plugin.json `shortcuts`) and the editor reads them: the
 * timeline's and the player's actions, their keys in OpenFilm's scheme and in Premiere Pro's and Final Cut Pro X's,
 * with the editor's own actions beside them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  actionOf, conflictOf, customKeymap, hintOf, isCombo, keyTableOf, platformCombo, schemeKeymap, type DeclaredKeys, type KeyPress, type Keymap,
} from 'openfilm/studio';

const manifest = JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8')) as { extensions: { 'dev.openfilm': { shortcuts: DeclaredKeys; showcase?: { keys?: unknown[] } } } };
const declared = manifest.extensions['dev.openfilm'].shortcuts;
const table = keyTableOf([declared]);
const press = (key: string, mods: Partial<KeyPress> = {}): KeyPress => ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });
const OPENFILM_MAC = schemeKeymap('openfilm', true, table);
const OPENFILM_WIN = schemeKeymap('openfilm', false, table);
const mac = (key: string, mods: Partial<KeyPress> = {}) => actionOf(press(key, mods), OPENFILM_MAC, true);
const win = (key: string, mods: Partial<KeyPress> = {}) => actionOf(press(key, mods), OPENFILM_WIN, false);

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

test('Cut\'s table: each action once, none of the editor\'s taken again, each in a tab, named in five languages, keys that are combinations', () => {
  const ids = (declared.actions ?? []).map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length, 'no action twice');
  assert.deepEqual(ids.filter((id) => !table.actions.some((a) => a.id === id && a.title)), [], 'none is one of the editor\'s own');
  assert.deepEqual(table.tabs.map((t) => t.id), ['timeline', 'player', 'basic', 'other'], 'its Timeline first, then the editor\'s');
  for (const a of declared.actions ?? []) {
    assert.ok(table.tabs.some((t) => t.id === a.tab), `${a.id}: ${a.tab}`);
    for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) assert.ok(a.title?.[lang]?.trim(), `${a.id}: ${lang}`);
    for (const combo of [...a.keys, ...[a.premiere, a.fcp].flatMap((b) => (!b ? [] : Array.isArray(b) ? b : [...b.mac, ...b.other]))]) assert.ok(isCombo(combo), `${a.id}: ${combo}`);
  }
  for (const f of declared.fixed ?? []) for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) assert.ok(f.title?.[lang]?.trim(), `${f.id}: ${lang}`);
  /* the keys its page shows are its actions or the editor's */
  for (const k of manifest.extensions['dev.openfilm'].showcase?.keys ?? []) if (typeof k === 'string') assert.ok(table.actions.some((a) => a.id === k), k);
  assert.deepEqual(twice(OPENFILM_MAC, true), []);
  assert.deepEqual(twice(OPENFILM_WIN, false), []);
});

test('OpenFilm\'s keys are the keys Studio had', () => {
  assert.equal(mac(' '), 'play-pause');
  assert.equal(mac(' ', { shiftKey: true }), 'play-range');
  assert.equal(mac('j'), 'shuttle-back');
  assert.equal(mac('k'), 'shuttle-stop');
  assert.equal(mac('L'), 'shuttle-forward');
  assert.equal(mac('i'), 'mark-in');
  assert.equal(mac('o'), 'mark-out');
  assert.equal(mac('x'), 'clear-range');
  assert.equal(mac('I', { shiftKey: true }), 'go-in');
  assert.equal(mac('O', { shiftKey: true }), 'go-out');
  assert.equal(mac('L', { shiftKey: true }), 'loop');
  assert.equal(mac('b', { metaKey: true }), 'split');
  assert.equal(mac('b', { metaKey: true, shiftKey: true }), 'split-all');
  assert.equal(mac('k', { metaKey: true }), null, '⌘K is the window\'s search');
  assert.equal(mac('x', { metaKey: true }), 'cut');
  assert.equal(mac('d', { metaKey: true }), 'duplicate');
  assert.equal(mac('l', { metaKey: true }), 'refer');
  assert.equal(mac('ArrowUp'), 'prev-cut');
  assert.equal(mac('ArrowDown'), 'next-cut');
  assert.equal(mac('ArrowLeft'), 'frame-back');
  assert.equal(mac('ArrowRight', { shiftKey: true }), 'jump-forward');
  assert.equal(mac('ArrowLeft', { altKey: true }), 'nudge-back');
  assert.equal(mac('ArrowRight', { altKey: true }), 'nudge-forward');
  assert.equal(mac('ArrowDown', { altKey: true }), 'overwrite-track-down');
  assert.equal(mac('ArrowUp', { altKey: true }), 'overwrite-track-up');
  assert.equal(mac('Z', { shiftKey: true }), 'zoom-fit');
  assert.equal(mac('n'), 'toggle-snap');
  assert.equal(mac('N', { shiftKey: true }), 'toggle-magnet');
  assert.equal(mac('p'), 'toggle-magnet');
  assert.equal(mac('`'), 'preview-fullscreen');
  assert.equal(mac('~', { shiftKey: true }), 'toggle-linkage');
  assert.equal(actionOf({ ...press('`'), code: 'Backquote' }, OPENFILM_MAC, true), 'preview-fullscreen');
  assert.equal(actionOf(press('Dead', { code: 'Backquote' }), OPENFILM_MAC, true), 'preview-fullscreen', 'the physical key works on dead-key layouts');
  assert.equal(mac('f', { shiftKey: true }), 'freeze-frame');
  assert.equal(win('f', { shiftKey: true }), 'freeze-frame');
  assert.equal(mac('s'), 'toggle-skimming');
  assert.equal(win('s'), 'toggle-skimming');
  assert.equal(mac('S', { shiftKey: true, ctrlKey: true }), 'detach-audio');
  assert.equal(win('S', { shiftKey: true, ctrlKey: true }), 'detach-audio');
  assert.equal(mac('q'), 'ripple-start');
  assert.equal(mac('w'), 'ripple-end');
  assert.equal(mac(','), 'insert-source');
  assert.equal(mac('.'), 'overwrite-source');
  assert.equal(mac('Home'), 'start');
  assert.equal(mac('End'), 'end');
  assert.equal(mac('a'), 'select-mode');
  assert.equal(mac('v'), 'select-mode');
  assert.equal(mac('b'), 'split-mode');
  assert.equal(mac('Backspace'), 'remove');
  assert.equal(mac('Backspace', { shiftKey: true }), 'ripple-delete');
  assert.equal(mac('X', { shiftKey: true }), 'range-clip');
  assert.equal(actionOf({ ...press('≈', { altKey: true }), code: 'KeyX' }, OPENFILM_MAC, true), 'clear-range', '⌥X types ≈ on a Mac');
  assert.equal(mac('r', { metaKey: true }), 'speed');
  assert.equal(mac('r'), 'speed-handles', 'R: speed by dragging edges, as Premiere Pro\'s Rate Stretch tool');
  assert.equal(win('r'), 'speed-handles');
  assert.equal(mac('C', { metaKey: true, shiftKey: true }), 'copy-attrs');
  assert.equal(mac('V', { metaKey: true, shiftKey: true }), 'paste-attrs');
  /* ⌘⌥C / ⌘⌥V too, as hands used to other editors reach for them (⌥C types ç on a Mac) */
  assert.equal(actionOf({ ...press('ç', { metaKey: true, altKey: true }), code: 'KeyC' }, OPENFILM_MAC, true), 'copy-attrs');
  assert.equal(actionOf({ ...press('√', { metaKey: true, altKey: true }), code: 'KeyV' }, OPENFILM_MAC, true), 'paste-attrs');
  assert.equal(win('c', { ctrlKey: true, altKey: true }), 'copy-attrs');
  assert.equal(actionOf({ ...press('['), code: 'BracketLeft' }, OPENFILM_MAC, true), 'select-left');
  assert.equal(actionOf({ ...press(']'), code: 'BracketRight' }, OPENFILM_MAC, true), 'select-right');
  /* zoom: ⌘= and ⌘+ (⇧= on a US keyboard, or the keypad's), ⌘-, ⌘0 */
  assert.equal(mac('=', { metaKey: true }), 'zoom-in');
  assert.equal(actionOf({ ...press('+', { metaKey: true, shiftKey: true }), code: 'Equal' }, OPENFILM_MAC, true), 'zoom-in');
  assert.equal(actionOf({ ...press('+', { ctrlKey: true }), code: 'NumpadAdd' }, OPENFILM_WIN, false), 'zoom-in');
  assert.equal(mac('-', { metaKey: true }), 'zoom-out');
  assert.equal(mac('0', { metaKey: true }), 'zoom-reset');
  /* a French keyboard's A is where Q is on a US one: the letter it types counts; Korean ㅓ is on J */
  assert.equal(actionOf({ ...press('a'), code: 'KeyQ' }, OPENFILM_MAC, true), 'select-mode');
  assert.equal(actionOf({ ...press('ㅓ'), code: 'KeyJ' }, OPENFILM_MAC, true), 'shuttle-back');
});

test('M adds a marker, ⇧M and ⌥M go to the next and the one before (⌥M types µ on a Mac)', () => {
  assert.equal(mac('m'), 'add-marker');
  assert.equal(mac('M', { shiftKey: true }), 'next-marker');
  assert.equal(actionOf({ ...press('µ', { altKey: true }), code: 'KeyM' }, OPENFILM_MAC, true), 'prev-marker');
  assert.equal(win('m', { altKey: true }), 'prev-marker');
  assert.equal(mac('m', { altKey: true, shiftKey: true }), 'prev-marker', '⌥⇧M too');
});

test('Command+M and Ctrl+M open export in each built-in scheme', () => {
  for (const scheme of ['openfilm', 'premiere', 'fcp'] as const) {
    assert.equal(actionOf(press('m', { metaKey: true }), schemeKeymap(scheme, true, table), true), 'export');
    assert.equal(actionOf(press('m', { ctrlKey: true }), schemeKeymap(scheme, false, table), false), 'export');
  }
});

test('hints follow the platform', () => {
  assert.equal(hintOf(OPENFILM_MAC, 'split', true), '⌘B');
  assert.equal(hintOf(OPENFILM_WIN, 'split', false), 'Ctrl+B');
  assert.equal(hintOf(OPENFILM_MAC, 'zoom-in', true), '+');
  assert.equal(hintOf({ ...OPENFILM_MAC, split: [] }, 'split', true), undefined, 'no key, no hint');
});

test('the built-in schemes: each app\'s keys where Cut has the action, OpenFilm\'s for the rest, no key twice', () => {
  for (const id of ['openfilm', 'premiere', 'fcp'] as const) for (const isMac of [true, false]) {
    const keymap = schemeKeymap(id, isMac, table);
    assert.deepEqual(twice(keymap, isMac), [], `${id} on ${isMac ? 'a Mac' : 'Windows'}`);
  }
  const premiere = schemeKeymap('premiere', true, table);
  assert.equal(actionOf(press('s'), premiere, true), 'toggle-snap');
  assert.equal(actionOf(press('S', { shiftKey: true }), premiere, true), 'toggle-skimming', 'skimming leaves Premiere snapping on S');
  assert.deepEqual(premiere.split, ['mod+k'], 'Add Edit');
  assert.deepEqual(premiere['split-all'], ['mod+shift+k']);
  assert.deepEqual(premiere['split-mode'], ['c'], 'the Razor tool');
  assert.deepEqual(premiere['toggle-magnet'], ['p', 'shift+n'], 'what the app has no key for keeps OpenFilm\'s');
  assert.deepEqual(premiere.refer, ['mod+l']);
  assert.deepEqual(premiere['speed-handles'], ['r'], 'the Rate Stretch tool');
  assert.deepEqual(schemeKeymap('fcp', true, table)['speed-handles'], ['r'], 'Final Cut\'s R (the Range tool) is no action of Cut\'s');
  assert.deepEqual(premiere['nudge-back'], ['mod+ArrowLeft'], 'macOS');
  assert.deepEqual(schemeKeymap('premiere', false, table)['nudge-back'], ['alt+ArrowLeft'], 'Windows');
  assert.deepEqual(schemeKeymap('premiere', false, table)['clear-range'], ['mod+shift+x']);
  assert.equal(actionOf(press('k', { metaKey: true }), premiere, true), 'split');
  assert.equal(actionOf(press('\\'), premiere, true), 'zoom-fit');
  assert.equal(actionOf(press('='), premiere, true), 'zoom-in', 'Zoom In');
  assert.equal(actionOf({ ...press('+', { shiftKey: true }), code: 'Equal' }, premiere, true), 'zoom-in', '+ is the = key with ⇧');
  assert.equal(actionOf({ ...press('+'), code: 'NumpadAdd' }, premiere, true), 'zoom-in', 'the keypad\'s +');
  assert.equal(actionOf(press('-'), premiere, true), 'zoom-out');

  const fcp = schemeKeymap('fcp', true, table);
  assert.equal(actionOf({ ...press('+', { shiftKey: true }), code: 'Equal' }, fcp, true), 'zoom-in', 'plain + zooms there too');
  assert.equal(actionOf(press('-'), fcp, true), 'zoom-out');
  assert.equal(actionOf(press('=', { metaKey: true }), fcp, true), 'zoom-in');
  assert.deepEqual(fcp.loop, ['mod+l']);
  assert.deepEqual(fcp.refer, [], '⌘L loops there');
  assert.deepEqual(fcp['ripple-delete'], ['Backspace', 'Delete'], 'Delete closes the gap');
  assert.deepEqual(fcp.remove, ['shift+Backspace', 'shift+Delete'], 'Replace with Gap');
  assert.deepEqual(fcp['insert-source'], ['w']);
  assert.deepEqual(fcp['ripple-end'], ['alt+]']);
  assert.equal(actionOf({ ...press('‘', { altKey: true }), code: 'BracketRight' }, fcp, true), 'ripple-end', '⌥] types ‘ on a Mac');
  assert.equal(actionOf(press("'", { ctrlKey: true }), fcp, true), 'next-marker');
  assert.equal(actionOf(press("'", { ctrlKey: true }), schemeKeymap('fcp', false, table), false), 'next-marker', 'Control is Ctrl on Windows');
});

test('a key that another action has is a conflict', () => {
  assert.equal(conflictOf(OPENFILM_MAC, 'split', 'mod+shift+b', true), 'split-all');
  assert.equal(conflictOf(OPENFILM_MAC, 'split', 'mod+b', true), null, 'its own key');
  /* off a Mac, Control and the modifier are one key */
  assert.equal(conflictOf(OPENFILM_WIN, 'split', 'ctrl+shift+s', false), 'detach-audio');
  assert.equal(conflictOf(OPENFILM_MAC, 'split', 'mod+shift+s', true), null, 'on a Mac ⌘ is not ⌃');
});

test('a custom scheme copied from an earlier default follows the keys now: ~ is the preview\'s full screen, ⌘K the window\'s search', () => {
  for (const isMac of [true, false]) {
    const builtIn = { openfilm: schemeKeymap('openfilm', isMac, table), premiere: schemeKeymap('premiere', isMac, table) };
    const copy = (base: 'openfilm' | 'premiere', drop: string[]) => Object.fromEntries(Object.entries(builtIn[base]).filter(([id]) => !drop.includes(id)).map(([id, keys]) => [id, [...keys]]));
    /* OpenFilm's, copied before the preview had ~ (linkage had ~ and ⇧~, split all ⌘⇧B and ⌘K) */
    const old = customKeymap({ base: 'openfilm', keys: { ...copy('openfilm', ['preview-fullscreen']), 'toggle-linkage': ['`', 'shift+`'], 'split-all': ['mod+shift+b', 'mod+k'] } }, isMac, table);
    assert.deepEqual(old, builtIn.openfilm, isMac ? 'a Mac' : 'Windows');
    assert.equal(actionOf(press('k', isMac ? { metaKey: true } : { ctrlKey: true }), old, isMac), null);
    /* Premiere Pro's, kept again since with the preview keyless: ~ comes back, ⌘K stays Add Edit */
    const premiere = customKeymap({ base: 'premiere', keys: { ...copy('premiere', []), 'toggle-linkage': ['`', 'shift+`'], 'preview-fullscreen': [] } }, isMac, table);
    assert.deepEqual(premiere, builtIn.premiere);
    assert.equal(actionOf({ ...press('`'), code: 'Backquote' }, premiere, isMac), 'preview-fullscreen');
    assert.equal(actionOf(press('k', isMac ? { metaKey: true } : { ctrlKey: true }), premiere, isMac), 'split');
    /* ~ set to linkage by hand: as set */
    const set = customKeymap({ base: 'openfilm', keys: { ...copy('openfilm', []), 'toggle-linkage': ['`'], 'preview-fullscreen': [] } }, isMac, table);
    assert.deepEqual([set['toggle-linkage'], set['preview-fullscreen']], [['`'], []]);
  }
});
