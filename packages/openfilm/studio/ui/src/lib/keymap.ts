/**
 * The editor's keys, in one table: every action has an id, a tab in Settings › Keyboard shortcuts, its default keys,
 * and the keys Premiere Pro and Final Cut Pro X give it where those apps have it. The key handlers (`actionOf`),
 * Settings' list and the hints in menus and tooltips (`hintOf`) all read it.
 *
 * The editor's own (`OWN_KEYS`: the way of working) comes first; a plugin on adds its own as its manifest declares them
 * (`shortcuts`: its tabs, actions and keys that are always the same, with their words by language), set in its own
 * settings (components/settings/PluginSettings), which list them without loading its code; a plugin turned off takes
 * its keys with it. An action declared before is not declared again: the editor's own win, then the plugins
 * in their order.
 *
 * A scheme gives the actions their keys: OpenFilm's own (the defaults), Premiere Pro's and Final Cut Pro X's (from each
 * app's default keyboard shortcuts, mapped onto the actions the editor has), or one of three custom ones. A built-in
 * scheme is read-only; a custom one starts as a copy of a scheme and can change any key.
 *
 * A key combination is a string: its modifiers in a fixed order, then the key, joined by "+" (`mod+shift+b`). `mod` is
 * ⌘ on a Mac and Ctrl elsewhere; `ctrl` is the Control key itself, which off a Mac is the same key as `mod`. Letters
 * are read by the letter they type (so they follow the keyboard's layout), or by where they sit on a US keyboard on a
 * layout without Latin letters; digits and punctuation by where they sit.
 */
import { letterOf, type KeyPress } from './key-press.ts';

/** An action's id: the editor's own, or one a plugin declares (`split`, `play-range`). */
export type ActionId = string;
/** Words by language (`en`, `zh-CN`…), as a plugin's manifest gives them. */
export type Words = Readonly<Record<string, string>>;
/** An action's keys in a scheme: the same everywhere, or one list for a Mac and another for Windows and Linux. */
export type Binding = readonly string[] | { readonly mac: readonly string[]; readonly other: readonly string[] };

/**
 * An action: its id, the tab Settings lists it under, its keys in OpenFilm's scheme, and in Premiere Pro's and Final
 * Cut Pro X's where those apps have it (else OpenFilm's); its name by language (a plugin's; the editor's own are named
 * by its words, `settings.shortcuts.actions.<id>`). `formerly`: keys it had in OpenFilm's scheme before, each list as
 * it was (a custom scheme copied then still has them: `customKeymap`).
 */
export interface KeyAction {
  id: ActionId; tab: string; keys: readonly string[]; premiere?: Binding; fcp?: Binding; formerly?: readonly (readonly string[])[]; title?: Words; owner?: string;
}
/** A tab of Settings › Keyboard shortcuts: tabs are listed by `order`, the editor's own named by its words. */
export interface KeyTab { id: string; order: number; title?: Words; owner?: string }
/**
 * Keys that do one thing wherever they are and are not set by a scheme, listed after the actions of their tab (Other
 * when it says none): `keys` as combinations (a modifier held during a drag is the modifier alone, `alt+`), or `held`,
 * each pair of actions pressed one while the other is held (stop held, then back: a frame back), as their keys are now.
 */
export interface FixedKey { id: string; tab?: string; keys?: readonly string[]; held?: readonly (readonly [ActionId, ActionId])[]; title?: Words; owner?: string }
/** The keys' table: tabs, actions and fixed keys, each in its order. */
export interface KeyTable { tabs: readonly KeyTab[]; actions: readonly KeyAction[]; fixed: readonly FixedKey[] }
/**
 * A table as a plugin declares it, any part left out; `owner`, the plugin whose it is (its id: what it declares is
 * shown on its own page of Settings). The editor's own have none.
 */
export type DeclaredKeys = Partial<KeyTable> & { owner?: string };

/**
 * The editor's own: the way of working (⌘E, back to the workbench shown before), which no plugin's settings list. Every
 * other key is a plugin's, declared in its manifest and set in its own settings.
 */
export const OWN_KEYS: KeyTable = {
  tabs: [],
  actions: [{ id: 'work-mode', tab: 'other', keys: ['mod+e'] }],
  fixed: [],
};

/** The tab an action or a fixed key goes in when the tab it names is none: Other. */
const LAST_TAB = 'other';
/** An action's or a fixed key's id. */
const ID = /^[a-z][a-z0-9-]{0,39}$/;

/**
 * The table of the editor's own and what each plugin on declares, in their order: an action, tab or fixed key whose
 * id came before is left out, and so are keys that are no combination (`isCombo`); an action naming a tab nobody has
 * goes in Other.
 */
export function keyTableOf(declared: readonly (DeclaredKeys | null | undefined)[]): KeyTable {
  const tabs = new Map<string, KeyTab>();
  const actions = new Map<string, KeyAction>();
  const fixed = new Map<string, FixedKey>();
  const combos = (list: unknown): string[] => (Array.isArray(list) ? list.filter(isCombo).slice(0, 8) : []);
  const binding = (b: unknown): Binding | undefined => {
    if (Array.isArray(b)) return combos(b);
    if (b && typeof b === 'object' && 'mac' in b && 'other' in b) return { mac: combos((b as { mac: unknown }).mac), other: combos((b as { other: unknown }).other) };
    return undefined;
  };
  for (const table of [OWN_KEYS as DeclaredKeys, ...declared]) {
    const owner = table?.owner ? { owner: table.owner } : {};
    for (const tab of table?.tabs ?? []) if (ID.test(tab.id) && !tabs.has(tab.id)) tabs.set(tab.id, { id: tab.id, order: Number.isFinite(tab.order) ? tab.order : 100, ...(tab.title ? { title: tab.title } : {}), ...owner });
    for (const a of table?.actions ?? []) {
      if (!ID.test(a.id) || actions.has(a.id)) continue;
      const premiere = binding(a.premiere), fcp = binding(a.fcp);
      const formerly = Array.isArray(a.formerly) ? a.formerly.map(combos).filter((keys) => keys.length).slice(0, 4) : [];
      actions.set(a.id, {
        id: a.id, tab: a.tab, keys: combos(a.keys), ...(premiere ? { premiere } : {}), ...(fcp ? { fcp } : {}), ...(formerly.length ? { formerly } : {}),
        ...(a.title ? { title: a.title } : {}), ...owner,
      });
    }
    for (const f of table?.fixed ?? []) {
      if (!ID.test(f.id) || fixed.has(f.id)) continue;
      const held = (f.held ?? []).filter((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((id) => typeof id === 'string'));
      fixed.set(f.id, { id: f.id, ...(f.tab ? { tab: f.tab } : {}), ...(f.keys ? { keys: f.keys.filter((k) => typeof k === 'string' && k.length <= 40) } : {}), ...(held.length ? { held } : {}), ...(f.title ? { title: f.title } : {}), ...owner });
    }
  }
  const inTab = <T extends { tab?: string }>(x: T): T => (x.tab && tabs.has(x.tab) ? x : { ...x, tab: LAST_TAB });
  return {
    tabs: [...tabs.values()].sort((a, b) => a.order - b.order),
    actions: [...actions.values()].map(inTab),
    fixed: [...fixed.values()].map(inTab),
  };
}

/* ── schemes ── */

export type BuiltInScheme = 'openfilm' | 'premiere' | 'fcp';
export type CustomSlot = 'custom1' | 'custom2' | 'custom3';
export type SchemeId = BuiltInScheme | CustomSlot;
export const BUILT_IN_SCHEMES: readonly BuiltInScheme[] = ['openfilm', 'premiere', 'fcp'];
export const CUSTOM_SLOTS: readonly CustomSlot[] = ['custom1', 'custom2', 'custom3'];
export const isBuiltIn = (id: SchemeId): id is BuiltInScheme => (BUILT_IN_SCHEMES as readonly string[]).includes(id);

/** Every action's keys (an action not in the table: none). */
export type Keymap = Readonly<Record<ActionId, readonly string[]>>;

/* ── key combinations ── */

const MODIFIERS = ['ctrl', 'mod', 'alt', 'shift'] as const;
type Modifier = (typeof MODIFIERS)[number];

/** A combination's modifiers and key (`shift+` is ⇧ alone, held during a drag); null when it is not one. */
export function parseCombo(combo: string): { mods: Set<Modifier>; key: string } | null {
  /* the modifiers read off the front one at a time (a pattern of repeated `mod+` before `.*` backtracks on a long run) */
  const mods = new Set<Modifier>();
  let rest = combo;
  for (let mod = MODIFIERS.find((x) => rest.startsWith(`${x}+`)); mod; mod = MODIFIERS.find((x) => rest.startsWith(`${x}+`))) {
    mods.add(mod);
    rest = rest.slice(mod.length + 1);
  }
  /* as before, a key is on one line */
  if (/[\n\r\u2028\u2029]/.test(rest)) return null;
  return { mods, key: rest };
}

const comboOfParts = (mods: Set<Modifier>, key: string): string => [...MODIFIERS.filter((x) => mods.has(x)), key].join('+');

/** A combination as this platform presses it: off a Mac, Control is the modifier, so `ctrl` is `mod`. */
export function platformCombo(combo: string, mac: boolean): string {
  const parsed = parseCombo(combo);
  if (!parsed) return combo;
  if (!mac && parsed.mods.delete('ctrl')) parsed.mods.add('mod');
  return comboOfParts(parsed.mods, parsed.key);
}

const NAMED = /^(?:Arrow(?:Left|Right|Up|Down)|Home|End|PageUp|PageDown|Backspace|Delete|Enter|Escape|Tab|Space|Insert|F(?:[1-9]|1[0-9]))$/;

/** A combination a key can be set to: modifiers in order, then a single character or a named key. */
export function isCombo(combo: unknown): combo is string {
  if (typeof combo !== 'string' || combo.length > 40) return false;
  const parsed = parseCombo(combo);
  if (!parsed || comboOfParts(parsed.mods, parsed.key) !== combo) return false;
  return (parsed.key.length === 1 && parsed.key !== ' ' && parsed.key === parsed.key.toLowerCase()) || NAMED.test(parsed.key);
}

/* punctuation read by where it sits (US keyboard), and what its key types with ⇧ */
const CODE_KEYS: Record<string, string> = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/',
  Digit0: '0', Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Digit5: '5', Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9',
};
const PUNCTUATION = new Set(Object.values(CODE_KEYS).filter((k) => !/\d/.test(k)));
const SHIFTED: Record<string, string> = {
  '~': '`', _: '-', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/',
  '!': '1', '@': '2', '#': '3', $: '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
};
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'OS', 'Fn', 'Hyper', 'Super', 'AltGraph']);

/** The key of a press, as combinations name it. */
function keyName(e: Pick<KeyPress, 'key' | 'code' | 'shiftKey' | 'altKey'>): string {
  if (e.key === ' ' || e.code === 'Space') return 'Space';
  const letter = letterOf(e);
  if (/^[a-z]$/.test(letter)) return letter;
  if (e.key === '+' || e.key === '＋' || e.code === 'NumpadAdd') return '+';
  if (e.key === '−' || e.key === '－' || e.code === 'NumpadSubtract') return '-';
  /* punctuation the layout types where it is, unshifted: read as typed */
  if (e.key.length === 1 && !e.shiftKey && !e.altKey && PUNCTUATION.has(e.key)) return e.key;
  const byCode = CODE_KEYS[e.code ?? ''];
  if (byCode) return byCode;
  if (e.key.length === 1) return SHIFTED[e.key] ?? e.key.toLowerCase();
  return e.key === 'Esc' ? 'Escape' : e.key;
}

/**
 * The combination a key press is, or null (a modifier alone, or the other platform's modifier: the Windows key is no
 * shortcut off a Mac). `+` is the same with or without ⇧ (⌘+ is ⌘⇧= on a US keyboard).
 */
export function comboOf(e: KeyPress, mac: boolean): string | null {
  if (MODIFIER_KEYS.has(e.key) || (e.key === 'Dead' && e.code !== 'Backquote') || e.key === 'Unidentified' || !e.key) return null;
  if (!mac && e.metaKey) return null;
  const key = keyName(e);
  const mods = new Set<Modifier>();
  if (mac && e.ctrlKey) mods.add('ctrl');
  if (mac ? e.metaKey : e.ctrlKey) mods.add('mod');
  if (e.altKey) mods.add('alt');
  if (e.shiftKey && key !== '+') mods.add('shift');
  return comboOfParts(mods, key);
}

/* the table in use: the editor's own until the plugins on are known (lib/keymap-store sets it) */
let table: KeyTable = keyTableOf([]);

/** The table in use. */
export const keyTable = (): KeyTable => table;
/** Use this table (the editor's own and the plugins' on, `keyTableOf`). */
export function setKeyTable(next: KeyTable): void {
  table = next;
}

/* ── keymaps ── */

const bindingFor = (b: Binding, mac: boolean): readonly string[] => ('mac' in b ? (mac ? b.mac : b.other) : b);

/**
 * Every action's keys under `base`, then `own` (an action's keys; missing: base's). An action without its own keys
 * keeps base's, less any key the actions given their own already use: no key does two things.
 */
function layered(ids: readonly ActionId[], base: (id: ActionId) => readonly string[], own: Readonly<Record<ActionId, readonly string[] | undefined>>, mac: boolean): Keymap {
  const map: Record<ActionId, readonly string[]> = {};
  const taken = new Set<string>();
  for (const id of ids) {
    const keys = own[id];
    if (!keys) continue;
    map[id] = keys;
    for (const combo of keys) taken.add(platformCombo(combo, mac));
  }
  for (const id of ids) {
    if (map[id]) continue;
    const keys = base(id).filter((combo) => !taken.has(platformCombo(combo, mac)));
    map[id] = keys;
    for (const combo of keys) taken.add(platformCombo(combo, mac));
  }
  /* in the table's order, so a key two actions have (none should) is the first's */
  return Object.fromEntries(ids.map((id) => [id, map[id]!]));
}

/**
 * A built-in scheme's keys on this platform, for the actions of `of` (the table in use unless another is given).
 * Actions the scheme's app has take its keys; the rest keep OpenFilm's, unless the app uses that key for another of
 * the editor's actions.
 */
export function schemeKeymap(id: BuiltInScheme, mac: boolean, of: KeyTable = table): Keymap {
  const own: Record<ActionId, readonly string[] | undefined> = {};
  const defaults: Record<ActionId, readonly string[]> = {};
  for (const a of of.actions) {
    defaults[a.id] = a.keys;
    const b = id === 'openfilm' ? undefined : a[id];
    if (b) own[a.id] = bindingFor(b, mac);
  }
  return layered(of.actions.map((a) => a.id), (action) => defaults[action] ?? [], own, mac);
}

/**
 * A custom scheme: the scheme it was copied from (whose keys fill in actions it has no word on), and its keys. It
 * keeps the keys of actions not in the table now too (a plugin turned off), for when they are again.
 */
export interface CustomScheme { base: BuiltInScheme; keys: Readonly<Record<ActionId, readonly string[]>> }

/**
 * A custom scheme's keys. An action added after it was made takes its base's keys, unless one of them is used. So does
 * one whose keys are still those it had by default before (`formerly`: copied then, never set, as a key set by hand is
 * one alone), and a key that frees goes back to the action whose default it is now, if the scheme gives that one none
 * (a copy made before the key moved has it empty, or not at all).
 */
export function customKeymap(custom: CustomScheme, mac: boolean, of: KeyTable = table): Keymap {
  const base = schemeKeymap(custom.base, mac, of);
  const own: Record<ActionId, readonly string[] | undefined> = { ...custom.keys };
  const at = (keys: readonly string[]) => new Set(keys.map((combo) => platformCombo(combo, mac)));
  const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((combo) => b.has(combo));
  const freed = new Set<string>();
  for (const action of of.actions) {
    const keys = own[action.id];
    if (!keys?.length || !action.formerly?.length) continue;
    const kept = at(keys);
    if (!action.formerly.some((was) => same(at(was), kept))) continue;
    own[action.id] = undefined;
    const now = at(base[action.id] ?? []);
    for (const combo of kept) if (!now.has(combo)) freed.add(combo);
  }
  if (freed.size) {
    for (const action of of.actions) {
      if (!own[action.id]?.length && (base[action.id] ?? []).some((combo) => freed.has(platformCombo(combo, mac)))) own[action.id] = undefined;
    }
  }
  return layered(of.actions.map((a) => a.id), (id) => base[id] ?? [], own, mac);
}

/* ── finding, showing and changing keys ── */

const indexes = new WeakMap<Keymap, Map<string, ActionId>>();
const indexOf = (keymap: Keymap, mac: boolean): Map<string, ActionId> => {
  let index = indexes.get(keymap);
  if (!index) {
    index = new Map();
    for (const [id, combos] of Object.entries(keymap)) for (const combo of combos) {
      const at = platformCombo(combo, mac);
      if (!index.has(at)) index.set(at, id);
    }
    indexes.set(keymap, index);
  }
  return index;
};

/** The action a key press is in `keymap`, or null. */
export function actionOf(e: KeyPress, keymap: Keymap, mac: boolean): ActionId | null {
  const combo = comboOf(e, mac);
  return combo ? indexOf(keymap, mac).get(combo) ?? null : null;
}

/** Whether a press is one of an action's keys. */
export const pressIs = (e: KeyPress, id: ActionId, keymap: Keymap, mac: boolean): boolean => actionOf(e, keymap, mac) === id;

/** The other action `combo` already does in `keymap` (not `id` itself), or null. */
export function conflictOf(keymap: Keymap, id: ActionId, combo: string, mac: boolean): ActionId | null {
  const at = platformCombo(combo, mac);
  for (const [other, combos] of Object.entries(keymap)) {
    if (other !== id && combos.some((c) => platformCombo(c, mac) === at)) return other;
  }
  return null;
}

/** `id` set to `combo` alone; any other action that had it loses it. */
export function assignKey(keymap: Keymap, id: ActionId, combo: string, mac: boolean): Keymap {
  const at = platformCombo(combo, mac);
  const next: Record<ActionId, readonly string[]> = { ...keymap };
  for (const [other, combos] of Object.entries(keymap)) {
    if (other !== id && combos.some((c) => platformCombo(c, mac) === at)) next[other] = combos.filter((c) => platformCombo(c, mac) !== at);
  }
  next[id] = [combo];
  return next;
}

const KEY_LABELS: Record<string, [mac: string, other: string]> = {
  ArrowLeft: ['←', '←'], ArrowRight: ['→', '→'], ArrowUp: ['↑', '↑'], ArrowDown: ['↓', '↓'],
  Backspace: ['⌫', 'Backspace'], Delete: ['⌦', 'Delete'], Escape: ['Esc', 'Esc'], Enter: ['Enter', 'Enter'],
  Space: ['Space', 'Space'], PageUp: ['Page Up', 'Page Up'], PageDown: ['Page Down', 'Page Down'], Tab: ['Tab', 'Tab'],
  '-': ['−', '−'], '`': ['~', '~'],
};
const MOD_LABELS: Record<Modifier, [mac: string, other: string]> = { ctrl: ['⌃', 'Ctrl'], mod: ['⌘', 'Ctrl'], alt: ['⌥', 'Alt'], shift: ['⇧', 'Shift'] };

/** A combination as key caps on this platform: its modifiers, then its key (none for a modifier held alone). */
export function comboCaps(combo: string, mac: boolean): string[] {
  const parsed = parseCombo(platformCombo(combo, mac));
  if (!parsed) return [combo];
  const pick = (labels: [string, string]) => labels[mac ? 0 : 1];
  const mods = MODIFIERS.filter((m) => parsed.mods.has(m)).map((m) => pick(MOD_LABELS[m]));
  if (!parsed.key) return mods;
  const known = KEY_LABELS[parsed.key];
  return [...mods, known ? pick(known) : parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key];
}

/** A combination as one hint: ⌘⇧B on a Mac, Ctrl+Shift+B elsewhere (as lib/shortcut-hint writes them). */
export const comboText = (combo: string, mac: boolean): string => comboCaps(combo, mac).join(mac ? '' : '+');

/** An action's first key as a hint, or undefined when it has none (or is not in the table). */
export function hintOf(keymap: Keymap, id: ActionId, mac: boolean): string | undefined {
  const combo = keymap[id]?.[0];
  return combo ? comboText(combo, mac) : undefined;
}

/* ── what is kept ── */

/** The keyboard scheme as Studio's prefs keep it (`keys`): the one in use, and the custom ones. */
export interface KeyPrefs {
  scheme: SchemeId;
  custom: Partial<Record<CustomSlot, CustomScheme>>;
}
export const DEFAULT_KEY_PREFS: KeyPrefs = { scheme: 'openfilm', custom: {} };

/**
 * What is kept, each part checked: an unknown scheme is OpenFilm's; keys that are none are left out. An action's keys
 * are kept whether or not it is in the table now (its plugin may be off).
 */
export function keyPrefsOf(raw: unknown): KeyPrefs {
  const p = raw && typeof raw === 'object' ? raw as { scheme?: unknown; custom?: unknown } : {};
  const custom: KeyPrefs['custom'] = {};
  const given = p.custom && typeof p.custom === 'object' ? p.custom as Record<string, unknown> : {};
  for (const slot of CUSTOM_SLOTS) {
    const one = given[slot] as { base?: unknown; keys?: unknown } | undefined;
    if (!one || typeof one !== 'object') continue;
    const base = (BUILT_IN_SCHEMES as readonly unknown[]).includes(one.base) ? one.base as BuiltInScheme : 'openfilm';
    const keys: Record<ActionId, readonly string[]> = {};
    if (one.keys && typeof one.keys === 'object') {
      for (const [id, list] of Object.entries(one.keys as Record<string, unknown>).slice(0, 400)) {
        if (ID.test(id) && Array.isArray(list)) keys[id] = list.filter(isCombo).slice(0, 8);
      }
    }
    custom[slot] = { base, keys };
  }
  const scheme = ([...BUILT_IN_SCHEMES, ...CUSTOM_SLOTS] as readonly unknown[]).includes(p.scheme) ? p.scheme as SchemeId : 'openfilm';
  return { scheme: isBuiltIn(scheme) || custom[scheme] ? scheme : 'openfilm', custom };
}

/** The keys of a scheme (an empty custom slot: OpenFilm's). */
export function keymapFor(prefs: KeyPrefs, id: SchemeId, mac: boolean, of: KeyTable = table): Keymap {
  if (isBuiltIn(id)) return schemeKeymap(id, mac, of);
  const custom = prefs.custom[id];
  return custom ? customKeymap(custom, mac, of) : schemeKeymap('openfilm', mac, of);
}

/** The keys in use. */
export const keymapOf = (prefs: KeyPrefs, mac: boolean, of: KeyTable = table): Keymap => keymapFor(prefs, prefs.scheme, mac, of);

/** A custom scheme's keys as kept: those of the keymap's actions now, and what it kept of the others. */
const kept = (was: CustomScheme | undefined, keymap: Keymap): Record<ActionId, readonly string[]> => ({ ...was?.keys, ...Object.fromEntries(Object.entries(keymap).map(([id, keys]) => [id, [...keys]])) });

/** A copy of scheme `from`, as a custom scheme: all its keys, and the built-in scheme it comes from. */
export function copyOf(prefs: KeyPrefs, from: SchemeId, mac: boolean): CustomScheme {
  const keymap = keymapFor(prefs, from, mac);
  const base = isBuiltIn(from) ? from : prefs.custom[from]?.base ?? 'openfilm';
  return { base, keys: kept(isBuiltIn(from) ? undefined : prefs.custom[from], keymap) };
}

/** The first custom slot nothing is kept in, or null. */
export const freeSlot = (prefs: KeyPrefs): CustomSlot | null => CUSTOM_SLOTS.find((slot) => !prefs.custom[slot]) ?? null;

/**
 * Ready to change a key: a custom scheme is changed itself; a built-in one is first copied into a free custom slot,
 * which becomes the scheme (`copiedTo` says which). Null: every custom slot is taken, so there is none to copy into.
 */
export function editable(prefs: KeyPrefs, mac: boolean): { prefs: KeyPrefs; slot: CustomSlot; copiedTo: CustomSlot | null } | null {
  if (!isBuiltIn(prefs.scheme)) {
    const slot = prefs.scheme;
    if (prefs.custom[slot]) return { prefs, slot, copiedTo: null };
    return { prefs: { ...prefs, custom: { ...prefs.custom, [slot]: copyOf(prefs, 'openfilm', mac) } }, slot, copiedTo: null };
  }
  const slot = freeSlot(prefs);
  if (!slot) return null;
  return { prefs: { ...prefs, scheme: slot, custom: { ...prefs.custom, [slot]: copyOf(prefs, prefs.scheme, mac) } }, slot, copiedTo: slot };
}

/**
 * A custom scheme set back to the keys of the scheme it was copied from: all of them, or only those of the actions
 * `only` names (a plugin's, on its own page).
 */
export function restoreDefaults(prefs: KeyPrefs, slot: CustomSlot, mac: boolean, only?: readonly ActionId[]): KeyPrefs {
  const base = prefs.custom[slot]?.base ?? 'openfilm';
  if (!only) return { ...prefs, custom: { ...prefs.custom, [slot]: copyOf(prefs, base, mac) } };
  const was = prefs.custom[slot] ?? copyOf(prefs, 'openfilm', mac);
  const from = schemeKeymap(base, mac);
  const keys: Record<ActionId, readonly string[]> = { ...was.keys };
  for (const id of only) keys[id] = [...(from[id] ?? [])];
  return { ...prefs, custom: { ...prefs.custom, [slot]: { base: was.base, keys } } };
}

/** A custom scheme with one action's keys changed (`combo` alone; whatever had it loses it). */
export function withKey(prefs: KeyPrefs, slot: CustomSlot, id: ActionId, combo: string, mac: boolean): KeyPrefs {
  const custom = prefs.custom[slot] ?? copyOf(prefs, 'openfilm', mac);
  const keys = assignKey(customKeymap(custom, mac), id, combo, mac);
  return { ...prefs, custom: { ...prefs.custom, [slot]: { base: custom.base, keys: kept(custom, keys) } } };
}

/** A custom scheme with one action's keys taken away. */
export function withoutKeys(prefs: KeyPrefs, slot: CustomSlot, id: ActionId, mac: boolean): KeyPrefs {
  const custom = prefs.custom[slot] ?? copyOf(prefs, 'openfilm', mac);
  const keys = { ...customKeymap(custom, mac), [id]: [] };
  return { ...prefs, custom: { ...prefs.custom, [slot]: { base: custom.base, keys: kept(custom, keys) } } };
}
