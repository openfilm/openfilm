// @ts-check
/**
 * A style attribute's declarations, in order: `[property, value]`, the property in lower case; a `;` inside quotes or
 * brackets is part of its value. The color library reads a clip's grade from its style with it (color/chain.mjs). The
 * film library parses styles the same way in its own film-doc.mjs, which the film's pages load in the browser.
 * @param {string} style @returns {[string, string][]}
 */
export function declarations(style) {
  /** @type {[string, string][]} */
  const out = [];
  let depth = 0, quote = '', from = 0;
  const take = (/** @type {number} */ to) => {
    const part = style.slice(from, to);
    const colon = part.indexOf(':');
    if (colon > 0) out.push([part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim()]);
    else if (part.trim()) out.push([part.trim().toLowerCase(), '']);
  };
  for (let i = 0; i < style.length; i++) {
    const ch = style[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) { take(i); from = i + 1; }
  }
  take(style.length);
  return out;
}
