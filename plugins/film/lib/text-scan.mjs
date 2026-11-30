// @ts-check
/**
 * Text taken apart in one pass where a regular expression would go back over the same characters from each place it
 * tries (a film, its captions or a motion preset from someone else can be made to be slow that way). Each gives what
 * the expression it stands for gives, character for character.
 */

/** The characters `.` in a regular expression does not cross. */
const BREAKS = ['\n', '\r', '\u2028', '\u2029'];

/** Where the last line of `text` starts: after its last line break (0: it has none). @param {string} text */
export const lastLine = (text) => Math.max(...BREAKS.map((b) => text.lastIndexOf(b))) + 1;

/**
 * `text` without the characters `edge` says at either end: `trimEnds(s, (c) => c === '-')` is
 * `s.replace(/^-+|-+$/g, '')`.
 * @param {string} text @param {(c: string) => boolean} edge
 */
export function trimEnds(text, edge) {
  let a = 0, b = text.length;
  while (a < b && edge(text[a])) a += 1;
  while (b > a && edge(text[b - 1])) b -= 1;
  return text.slice(a, b);
}

/**
 * `text` up to its first character of `marks` on its last line: `beforeMark(s, '#?')` is `s.replace(/[#?].*$/, '')`
 * (a mark with a line break after it stays, as `.` does not cross one).
 * @param {string} text @param {string} marks
 */
export function beforeMark(text, marks) {
  const line = lastLine(text);
  let at = -1;
  for (const mark of marks) {
    const i = text.indexOf(mark, line);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  return at < 0 ? text : text.slice(0, at);
}

/**
 * The `prelude { block }` pieces of a style or keyframes body, as `text.matchAll(/([^{}]+)\{([^{}]*)\}/g)` finds them
 * (`openInBlock`: a block may hold `{`, as `/([^{}]+)\{([^}]*)\}/g`): each `[prelude, block]`, as written.
 * @param {string} text @param {boolean} [openInBlock] @returns {[string, string][]}
 */
export function braceBlocks(text, openInBlock = false) {
  /** @type {[string, string][]} */
  const out = [];
  const brace = /[{}]/g;
  const next = (/** @type {number} */ from) => { brace.lastIndex = from; return brace.exec(text)?.index ?? -1; };
  let i = 0;
  while (i < text.length) {
    const open = next(i);
    if (open < 0) break;
    if (text[open] === '{' && open > i) {
      const close = openInBlock ? text.indexOf('}', open + 1) : next(open + 1);
      /* no brace after it: no block closes from here on */
      if (close < 0) break;
      if (text[close] === '}') {
        out.push([text.slice(i, open), text.slice(open + 1, close)]);
        i = close + 1;
        continue;
      }
    }
    i = open + 1;
  }
  return out;
}

/**
 * What follows spaces at `from` to the end of `text`, on one line: the `(.+)` of `/\s+(.+)$/` tried at `from` (as
 * a regular expression gives it: when only spaces follow, the last of them), or undefined where it does not match.
 * `line`: where the last line starts (lastLine), worked out once for all the places one text is tried at.
 * @param {string} text @param {number} from @param {number} [line]
 */
export function spacedRest(text, from, line = lastLine(text)) {
  let r = from;
  while (r < text.length && /\s/.test(text[r])) r += 1;
  if (r === from) return undefined;
  if (r < text.length) return r >= line ? text.slice(r) : undefined;
  /* spaces to the end: the last of them is the rest, the others the spaces before it */
  const last = text[text.length - 1];
  return r - from >= 2 && !BREAKS.includes(last) ? last : undefined;
}
