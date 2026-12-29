/**
 * A caption track's keywords as the editor picks them (which words: lib/caption-keywords.mjs) and how they look: the
 * file's `::cue(.em)`, one look for all of them, its color and its size (in `em`, of the caption's own).
 *
 * Plain TypeScript, no React: the editor's tests import it as it is.
 */
import { keywordsOf, pickKeywords, unitsNamed, withKeywords } from '../../lib/caption-keywords.mjs';
import { cueRule, setCueRule, type Vtt } from './caption-edits.ts';
import { varsOf } from './caption-look.ts';
import { cuePlain } from '../../lib/captions.mjs';

export { keywordUnits, keywordsOf } from '../../lib/caption-keywords.mjs';

const RULE = '::cue(.em)';
const PAST = '::cue(:past)';
export const KEYWORD_COLOR = '#ffd400';
/** For words that are yellow themselves. */
const KEYWORD_COLOR_ON_YELLOW = '#ff5a36';

/** The color keywords have when none was picked: one the captions' own words do not have. */
function colorFor(vtt: Vtt): string {
  const rule = cueRule(vtt, '::cue');
  const own = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(varsOf(rule)['--color'] ?? rule.color ?? '');
  const [r = 255, g = 255, b = 255] = own ? own.slice(1).map((n) => Number.parseInt(n, 16)) : [];
  return r > 190 && g > 160 && b < 140 ? KEYWORD_COLOR_ON_YELLOW : KEYWORD_COLOR;
}

/** How keywords look: their color, and their size in % of the caption's. */
export function keywordLook(vtt: Vtt): { color: string; size: number } {
  const rule = cueRule(vtt, RULE);
  const em = /^([\d.]+)(em|%)$/.exec(rule['font-size'] ?? '');
  return { color: rule.color ?? colorFor(vtt), size: em ? Math.round(Number(em[1]) * (em[2] === 'em' ? 100 : 1)) : 100 };
}

/**
 * The rule for keywords where it has its say: after the one for words said, so a keyword keeps its color as the words
 * light one by one; before it where that one puts a box behind them, whose own ink is read on it.
 */
export function keywordsInPlace(vtt: Vtt): Vtt {
  const rule = cueRule(vtt, RULE), past = cueRule(vtt, PAST);
  if (!Object.keys(rule).length || !Object.keys(past).length) return vtt;
  return past.background ? setCueRule(setCueRule(vtt, PAST, null), PAST, past) : setCueRule(setCueRule(vtt, RULE, null), RULE, rule);
}

/** The look of keywords changed. */
export function withKeywordLook(vtt: Vtt, set: { color?: string; size?: number }): Vtt {
  const { color, size } = { ...keywordLook(vtt), ...set };
  return keywordsInPlace(setCueRule(vtt, RULE, { color, 'font-size': size === 100 ? null : `${size / 100}em` }));
}

/** How many keywords the track has: words side by side are one. */
export const keywordCount = (vtt: Vtt): number => vtt.cues.reduce((n, c) => n + (c.text.includes('<') ? keywordsOf(c.text).filter((on, i, all) => on && !all[i - 1]).length : 0), 0);

const inTheirLook = (vtt: Vtt): Vtt => (keywordCount(vtt) && !Object.keys(cueRule(vtt, RULE)).length ? withKeywordLook(vtt, {}) : vtt);

/** Words of cues (their places among keywordUnits, by cue id) made keywords, or no more so. */
export function withPicked(vtt: Vtt, picked: ReadonlyMap<string, ReadonlySet<number>>, on: boolean): Vtt {
  return inTheirLook({ ...vtt, cues: vtt.cues.map((c) => { const units = picked.get(c.id); return units?.size ? { ...c, text: pickKeywords(c.text, units, on) } : c; }) });
}

/** The words named for some lines (by the line's number, from 1) made keywords; a line that has some already keeps its own. */
export function withNamed(vtt: Vtt, named: ReadonlyMap<number, readonly string[]>): Vtt {
  const picked = new Map(vtt.cues.flatMap((c, i) => {
    const words = named.get(i + 1);
    return words?.length && !keywordsOf(c.text).some(Boolean) ? [[c.id, unitsNamed(cuePlain(c.text), words)] as const] : [];
  }));
  return withPicked(vtt, picked, true);
}

/** No word a keyword any more; their look kept for the next ones. */
export const withoutKeywords = (vtt: Vtt): Vtt => ({ ...vtt, cues: vtt.cues.map((c) => (keywordsOf(c.text).some(Boolean) ? { ...c, text: withKeywords(c.text, []) } : c)) });
