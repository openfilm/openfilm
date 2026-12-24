/**
 * The library's text component (library/text/text) as the inspector edits it: its words are the `.t` layer's text
 * override, everything else its CSS variables in the clip's `:root` override, and a few of the words' own CSS (an
 * underline, columns) in the `.t` layer's `style`. A word-art look and each motion own a set of those variables:
 * putting one on takes the last one's off first, so they never mix.
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */

/**
 * CSS of the words themselves, which the page has no variable for, each with what it is when nothing is said. A clip's
 * dictionary has them by their CSS names beside the variables, and withVars puts each where it goes; a copy of the page
 * made before the inspector set them draws them as well.
 */
export const WORD_CSS: Readonly<Record<string, string>> = { 'text-decoration': 'none', 'text-transform': 'none', 'line-height': '1.15', 'writing-mode': 'horizontal-tb' };

/** The page's own values, as text.html sets them (what an unset variable reads as). */
export const TEXT_DEFAULTS: Readonly<Record<string, string>> = {
  ...WORD_CSS,
  '--font': "'Smiley Sans', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', 'Hiragino Sans GB', sans-serif",
  '--size': '62vh', '--weight': '800', '--color': '#ffffff', '--fill': 'none', '--stroke': '0', '--stroke-color': '#000000',
  '--shadow': 'none', '--glow': 'none', '--box': 'transparent', '--box-pad': '0', '--box-radius': '0', '--spacing': '0.02em',
  '--italic': 'normal', '--align': 'center', '--wrap': 'pre', '--arc': '0',
  '--in': 'none', '--in-time': '0.5s', '--loop': 'none', '--loop-time': '1.6s', '--out': 'none', '--out-time': '0.4s',
};

/** The words' layer in the page. */
export const WORDS_AT = '.t';
const ROOT = ':root';

/** What a word-art look sets (its size only when it has one: a look keeps the words' size). */
export const LOOK_VARS = ['--font', '--weight', '--color', '--fill', '--stroke', '--stroke-color', '--shadow', '--glow', '--box', '--box-pad', '--box-radius', '--spacing', '--italic'];
/** What of it paints the letters and what is behind them: a ready look (lib/ready-looks) sets these alone, over any font. */
export const PAINT_VARS = ['--color', '--fill', '--stroke', '--stroke-color', '--shadow', '--glow', '--box', '--box-pad', '--box-radius'];
/** What a look may say of the letters besides: one that says nothing of these leaves them as they are. */
export const LOOK_CSS = ['text-decoration', 'text-transform'];
/** How the words are laid out: a look kept with one of these brings it back, any other leaves them. */
export const LAYOUT_KEYS = ['line-height', 'writing-mode', '--arc'];
/** What each motion sets. */
export const MOTION_VARS = { in: ['--in', '--in-time'], loop: ['--loop', '--loop-time'], out: ['--out', '--out-time'] } as const;
export type MotionSlot = keyof typeof MOTION_VARS;

type Override = Record<string, unknown>;
const rootOf = (list: readonly unknown[] | undefined) => (list ?? []).find((o) => (o as Override)?.at === ROOT && (o as Override).n === undefined) as Override | undefined;

const camel = (key: string) => key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
/** What the words' own CSS says, in the few words the inspector has for it. */
const said: Readonly<Record<string, (css: string) => string>> = {
  'text-decoration': (css) => (/\bunderline\b/.test(css) ? 'underline' : 'none'),
  'writing-mode': (css) => (/^(vertical|tb)/.test(css) ? 'vertical-rl' : 'horizontal-tb'),
  'line-height': (css) => (/^[\d.]+%$/.test(css) ? String(Number.parseFloat(css) / 100) : css),
};

/** The clip's variables and its words' own CSS (WORD_CSS), its own over the page's defaults. */
export function textVars(overrides: readonly unknown[] | undefined): Record<string, string> {
  const own: Record<string, string> = {};
  for (const o of (overrides ?? []) as Override[]) {
    if (!isLine(o) || !o.style || typeof o.style !== 'object') continue;
    const style = o.style as Record<string, unknown>;
    for (const key of Object.keys(WORD_CSS)) {
      const css = style[camel(key)] ?? (key === 'text-decoration' ? style.textDecorationLine : undefined);
      if (css != null) own[key] = said[key]?.(String(css).trim()) ?? String(css).trim();
    }
  }
  return { ...TEXT_DEFAULTS, ...own, ...((rootOf(overrides)?.style as Record<string, string> | undefined) ?? {}) };
}

/** Its words as the clip set them (null: the page's own). */
export function textWords(overrides: readonly unknown[] | undefined): string | null {
  const list = (overrides ?? []) as Override[];
  const own = list.find((o) => o?.at === WORDS_AT && typeof o.text === 'string')
    ?? list.find((o) => typeof o?.at === 'string' && LINE_AT.test(o.at) && typeof o.text === 'string');
  return own ? String(own.text) : null;
}

/* the line of words named another way (by its path, `body > div.stage > div.box > span.t`, as typing in place on the
   picture names a layer): the same words */
const LINE_AT = /(^|[\s>+~])(span)?\.t$/;
const isLine = (o: Override | undefined) => o?.at === WORDS_AT || (typeof o?.at === 'string' && LINE_AT.test(o.at));

/** The first words clips say, by what was set on them (a title's lines have names of their own); '': none was. */
export function firstWords(clips: readonly ({ overrides?: readonly unknown[] | undefined } | null | undefined)[]): string {
  for (const clip of clips) {
    const said = textWords(clip?.overrides) ?? ((clip?.overrides ?? []) as Override[]).find((o) => typeof o?.text === 'string' && o.text.trim())?.text;
    if (typeof said === 'string' && said.trim()) return said;
  }
  return '';
}

/**
 * The overrides with `set` put in and `drop` taken out: the page's variables in the `:root` entry, the words' own CSS
 * (WORD_CSS) in the entry that holds the words, none there for what is as the page has it. An entry left empty goes.
 */
export function withVars(overrides: readonly unknown[] | undefined, set: Record<string, string>, drop: readonly string[] = []): Override[] {
  const list = (overrides ?? []).map((o) => ({ ...(o as Override) }));
  const at = list.findIndex((o) => o.at === ROOT && o.n === undefined);
  const style: Record<string, string> = { ...((at >= 0 ? list[at]!.style as Record<string, string> | undefined : undefined) ?? {}) };
  for (const key of drop) delete style[key];
  for (const [key, value] of Object.entries(set)) if (key.startsWith('--')) style[key] = value;
  if (style['--arc'] != null && !Number.parseFloat(style['--arc'])) delete style['--arc'];
  if (at >= 0) {
    if (Object.keys(style).length) list[at] = { ...list[at], style };
    else list.splice(at, 1);
  } else if (Object.keys(style).length) list.push({ at: ROOT, style });

  const gone = [...drop, ...Object.keys(set)].filter((key) => key in WORD_CSS);
  if (!gone.length) return list;
  for (const o of list) {
    if (!isLine(o) || !o.style || typeof o.style !== 'object') continue;
    const theirs = { ...(o.style as Record<string, string>) };
    for (const key of gone) { delete theirs[camel(key)]; if (key === 'text-decoration') delete theirs.textDecorationLine; }
    if (Object.keys(theirs).length) o.style = theirs; else delete o.style;
  }
  const own = Object.fromEntries(Object.entries(set).filter(([key, value]) => key in WORD_CSS && value !== WORD_CSS[key]).map(([key, value]) => [camel(key), value]));
  if (Object.keys(own).length) {
    const line = (wordsEntry(list) as Override | undefined) ?? list.find(isLine);
    if (line) line.style = { ...((line.style as Record<string, string> | undefined) ?? {}), ...own };
    else list.push({ at: WORDS_AT, style: own });
  }
  return list.filter((o) => !isLine(o) || Object.keys(o).some((key) => key !== 'at' && key !== 'n'));
}

/** A word-art look put on: the last look's variables off, this one's on (its size only if it has one). */
export const withLook = (overrides: readonly unknown[] | undefined, look: Record<string, string>): Override[] => withVars(overrides, look, LOOK_VARS);

/** What of `vars` is a look: a library's or a kept one may carry a size and a motion of its own, which stay the words'. */
export const lookOnly = (vars: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries([...LOOK_VARS, ...LOOK_CSS, ...LAYOUT_KEYS].flatMap((k) => (vars[k] != null ? [[k, vars[k]!]] : [])));
/** The look of words as it is kept to be put on others: all of it, how they are laid out only where it is not as usual. */
export const keptLook = (vars: Readonly<Record<string, string>>): Record<string, string> =>
  lookOnly(Object.fromEntries(Object.entries(vars).filter(([k, v]) => !LAYOUT_KEYS.includes(k) || v !== TEXT_DEFAULTS[k])));
/** Whether words that have `vars` have this look (what it says nothing of may be anything). */
export const hasLook = (vars: Readonly<Record<string, string>>, look: Readonly<Record<string, string>>): boolean =>
  LOOK_VARS.every((k) => (look[k] ?? TEXT_DEFAULTS[k]) === vars[k]) && [...LOOK_CSS, ...LAYOUT_KEYS].every((k) => look[k] == null || look[k] === vars[k]);

/** A motion put on in its slot (in, loop, out): the slot's last motion off, this one on. */
export const withMotion = (overrides: readonly unknown[] | undefined, slot: MotionSlot, motion: Record<string, string>): Override[] =>
  withVars(overrides, motion, MOTION_VARS[slot]);

/**
 * The overrides with the words set (empty: back to the page's own). Characters styled apart (`runs`) stay with the
 * characters they style: words typed in a stretch take its look, as do those typed over it (moveRuns).
 */
export function withWords(overrides: readonly unknown[] | undefined, words: string): Override[] {
  const before = textWords(overrides);
  const runs = textRuns(overrides);
  /* one entry holds the words: any other naming the line gives its words up (the later one would win over these) */
  const list = (overrides ?? []).map((o) => ({ ...(o as Override) }))
    .map((o) => {
      if (o.at === WORDS_AT || typeof o.at !== 'string' || !LINE_AT.test(o.at) || !('text' in o)) return o;
      const { text: _gone, runs: _theirs, ...rest } = o;
      return rest;
    })
    .filter((o) => !(typeof o.at === 'string' && (o.at === WORDS_AT || LINE_AT.test(o.at)) && Object.keys(o).length <= ('text' in o ? 2 : 1) + ('runs' in o ? 1 : 0)));
  const own = list.find((o) => o.at === WORDS_AT);
  if (!words) { if (own) { delete own.text; delete own.runs; } return list; }
  const moved = runs.length && before != null ? moveRuns(before, words, runs) : [];
  const entry = own ?? { at: WORDS_AT };
  entry.text = words;
  if (moved.length) entry.runs = moved; else delete entry.runs;
  if (!own) list.push(entry);
  return list;
}

/** A stretch of the words in a look of its own: characters `from` up to `to` (a line break one of them), its CSS. */
export type TextRun = { from: number; to: number; style: Record<string, string> };

/**
 * What a person can set on some characters alone, as the CSS of their stretch, each with the clip's variable it stands
 * in for: the font, its size (in em of the line's: a stretch grows with its box), its weight, its color, italic, an
 * underline.
 */
export const RUN_STYLE = { fontFamily: '--font', fontSize: '--size', fontWeight: '--weight', color: '--color', fontStyle: '--italic', textDecoration: 'text-decoration' } as const;
export type RunKey = keyof typeof RUN_STYLE;

/** The entry that holds the words (as textWords reads them). */
const wordsEntry = (overrides: readonly unknown[] | undefined) => {
  const list = (overrides ?? []) as Override[];
  return list.find((o) => o?.at === WORDS_AT && typeof o.text === 'string')
    ?? list.find((o) => typeof o?.at === 'string' && LINE_AT.test(o.at) && typeof o.text === 'string');
};

/** Its characters styled apart, in order (none: []). */
export function textRuns(overrides: readonly unknown[] | undefined): TextRun[] {
  const own = wordsEntry(overrides);
  if (!own || !Array.isArray(own.runs)) return [];
  const length = [...String(own.text)].length;
  return tidyRuns((own.runs as unknown[]).flatMap((r) => {
    const run = r as { from?: unknown; to?: unknown; style?: unknown };
    if (!Number.isInteger(run?.from) || !Number.isInteger(run?.to) || !run.style || typeof run.style !== 'object') return [];
    return [{ from: run.from as number, to: run.to as number, style: Object.fromEntries(Object.entries(run.style as object).map(([k, v]) => [k, String(v)])) }];
  }), length);
}

/** Each character's own look (null: the line's), from its runs. */
function charLooks(runs: readonly TextRun[], length: number): (Record<string, string> | null)[] {
  const out: (Record<string, string> | null)[] = Array.from({ length }, () => null);
  for (const r of runs) {
    for (let i = Math.max(0, r.from); i < Math.min(length, r.to); i++) out[i] = { ...(out[i] ?? {}), ...r.style };
  }
  return out;
}

const lookKey = (look: Record<string, string> | null) => (look ? JSON.stringify(Object.keys(look).sort().map((k) => [k, look[k]])) : '');

/** Characters' looks as runs: each stretch of alike ones one run. */
function runsOf(looks: readonly (Record<string, string> | null)[]): TextRun[] {
  const out: TextRun[] = [];
  looks.forEach((look, i) => {
    if (!look || !Object.keys(look).length) return;
    const last = out[out.length - 1];
    if (last && last.to === i && lookKey(last.style) === lookKey(look)) last.to = i + 1;
    else out.push({ from: i, to: i + 1, style: { ...look } });
  });
  return out;
}

/** Runs as the film keeps them: within the words' `length`, in order and apart (a later one over an earlier), alike neighbours one. */
export function tidyRuns(runs: readonly TextRun[], length: number): TextRun[] {
  return runsOf(charLooks(runs, length));
}

/** Characters `from` up to `to` given `set` (a value null: theirs taken away, the line's again). */
export function styleRuns(runs: readonly TextRun[], length: number, from: number, to: number, set: Record<string, string | null>): TextRun[] {
  const looks = charLooks(runs, length);
  for (let i = Math.max(0, from); i < Math.min(length, to); i++) {
    const look = { ...(looks[i] ?? {}) };
    for (const [k, v] of Object.entries(set)) { if (v == null) delete look[k]; else look[k] = v; }
    looks[i] = Object.keys(look).length ? look : null;
  }
  return runsOf(looks);
}

/**
 * What characters `from` up to `to` have for `key`: their own, else the line's (`line`); null when they differ. No
 * characters (a caret): all of the words'.
 */
export function runValue(runs: readonly TextRun[], length: number, from: number, to: number, key: string, line: string): string | null {
  const [a, b] = from < to ? [from, to] : [0, length];
  const looks = charLooks(runs, length);
  let value: string | undefined;
  for (let i = a; i < b; i++) {
    const v = looks[i]?.[key] ?? line;
    if (value === undefined) value = v;
    else if (v !== value) return null;
  }
  return value ?? line;
}

/**
 * Runs kept with their characters when the words change from `before` to `after`: what stayed keeps its look, words
 * typed over a stretch take the look of its first character, words typed in between take the look of the character
 * before them (the first one's, at the start), as a text editor does.
 */
export function moveRuns(before: string, after: string, runs: readonly TextRun[]): TextRun[] {
  const a = [...before], b = [...after];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const old = charLooks(runs, a.length);
  const gone = a.length - head - tail, typed = b.length - head - tail;
  /* what the typed characters look like: the first replaced one's, else the one before them (or after, at the start) */
  const theirs = gone > 0 ? old[head] : head > 0 ? old[head - 1] : old[head] ?? null;
  return runsOf([...old.slice(0, head), ...Array.from({ length: typed }, () => theirs), ...old.slice(a.length - tail)]);
}

/** The overrides with the words' runs set (none: taken away); nothing changes where the clip has no words of its own. */
export function withRuns(overrides: readonly unknown[] | undefined, runs: readonly TextRun[]): Override[] {
  const list = (overrides ?? []).map((o) => ({ ...(o as Override) }));
  const own = wordsEntry(list) as Override | undefined;
  if (!own) return list;
  const tidy = tidyRuns(runs, [...String(own.text)].length);
  if (tidy.length) own.runs = tidy; else delete own.runs;
  return list;
}

/** The overrides with `keys` taken off every run: a change of the whole line, which all of its characters then have. */
export function withoutRunKeys(overrides: readonly unknown[] | undefined, keys: readonly string[]): Override[] {
  const runs = textRuns(overrides);
  if (!runs.length) return (overrides ?? []).map((o) => ({ ...(o as Override) }));
  return withRuns(overrides, runs.map((r) => ({ ...r, style: Object.fromEntries(Object.entries(r.style).filter(([k]) => !keys.includes(k))) })));
}

/**
 * A change of the whole line (`set`, as withVars): all of its characters then have it, those styled apart too. Only the
 * colors of a fill changed (its angle, one of them) leaves characters of a color of their own as they are.
 */
export function withLine(overrides: readonly unknown[] | undefined, set: Record<string, string>, drop: readonly string[] = []): Override[] {
  const fill = (value: string | undefined) => value != null && value !== 'none';
  const refilled = fill(set['--fill']) && fill(textVars(overrides)['--fill']);
  const says = (key: string) => (key === '--color' ? !refilled && ('--color' in set || '--fill' in set) : key in set);
  return withoutRunKeys(withVars(overrides, set, drop), Object.entries(RUN_STYLE).filter(([, key]) => says(key)).map(([key]) => key));
}

/**
 * The words underlined, or not: characters `from` up to `to`, or all of them. A line's underline cannot be taken off
 * some of its characters, so it is then theirs who keep it; once all have one, it is the line's again.
 */
export function withUnderline(overrides: readonly unknown[] | undefined, on: boolean, from = 0, to = 0): Override[] {
  const length = [...(textWords(overrides) ?? '')].length;
  if (!(from < to) || !length) return withLine(overrides, { 'text-decoration': on ? 'underline' : 'none' });
  const all = textVars(overrides)['text-decoration'] === 'underline';
  const theirs = all ? styleRuns(textRuns(overrides), length, 0, length, { textDecoration: 'underline' }) : textRuns(overrides);
  const runs = styleRuns(theirs, length, from, to, { textDecoration: on ? 'underline' : null });
  if (runValue(runs, length, 0, length, 'textDecoration', 'none') === 'underline') return withUnderline(overrides, true);
  return withRuns(withVars(overrides, { 'text-decoration': 'none' }), runs);
}

/** What the whole line sets for a change of its letters (`key` as characters have it, RUN_STYLE; its size is the caller's: it goes by its box). */
export const lineSet = (key: RunKey, value: string): Record<string, string> => (key === 'color' ? { '--color': value, '--fill': 'none' } : { [RUN_STYLE[key]]: value });

/** A change of the letters: of characters `range` alone (as the line has it: nothing of their own then), or of the whole line. */
export function withLetters(overrides: readonly unknown[] | undefined, key: RunKey, value: string, range: { from: number; to: number } | null): Override[] {
  if (key === 'textDecoration') return withUnderline(overrides, value === 'underline', range?.from, range?.to);
  if (!range) return withLine(overrides, lineSet(key, value));
  const line = textVars(overrides);
  /* a line with a fill has no color of its own: any color given is its characters' */
  const own = key === 'fontSize' ? '1em' : key === 'color' && line['--fill'] !== 'none' ? null : line[RUN_STYLE[key]];
  return withRuns(overrides, styleRuns(textRuns(overrides), [...(textWords(overrides) ?? '')].length, range.from, range.to, { [key]: value === own ? null : value }));
}

/**
 * A whole look put on words (a library's, a kept one): in place of the one they had, on every character, those styled
 * apart too; their size and motions stay (lookOnly).
 */
export function inLook(overrides: readonly unknown[] | undefined, vars: Readonly<Record<string, string>>): Override[] {
  const look = lookOnly(vars);
  const says = (Object.entries(RUN_STYLE) as [RunKey, string][]).flatMap(([key, name]) => (look[name] != null ? [key] : []));
  return withoutRunKeys(withLook(overrides, look), ['fontFamily', 'fontWeight', 'color', ...says]);
}

/** Which of `items` a set of variables is now (each item its own `vars`), or null: what the inspector lights. */
export function currentOf<T extends { vars?: Record<string, string> }>(vars: Record<string, string>, items: readonly T[], keys: readonly string[]): T | null {
  return items.find((item) => item.vars && keys.every((k) => (item.vars![k] ?? TEXT_DEFAULTS[k]) === vars[k])) ?? null;
}
