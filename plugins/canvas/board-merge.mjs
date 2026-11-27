// @ts-check
/**
 * How a canvas board merges three ways (the canvas's merge driver, studio/server/plugin-hooks.mjs): by its nodes and
 * edges, each by its id, so an agent's turn undone takes its notes off a board the person moved things on since.
 */

/**
 * A board (canvas.mjs: `{ nodes, edges, … }`) merged three ways by what it holds: each node and edge by its id, as a
 * whole, and each other field. One only `now` changed (from `base`) is now's; one only `found` differs in is found's;
 * one both changed is now's (a clash). Its nodes in now's order, those only `found` has after them. Written as `now`
 * is (canvas.mjs writes one space of indent). Null when one is not a board.
 * @param {string} base @param {string} now @param {string} found @returns {{ text: string, clash: boolean } | null}
 */
export function mergeBoard(base, now, found) {
  /** @type {Record<string, unknown>[]} */
  let read;
  try { read = [base, now, found].map((text) => JSON.parse(text)); } catch { return null; }
  const isRecord = (/** @type {unknown} */ v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  if (!read.every(isRecord)) return null;
  const [b, o, t] = read;
  const same = (/** @type {unknown} */ x, /** @type {unknown} */ y) => JSON.stringify(x) === JSON.stringify(y);
  let clash = false;
  const pick = (/** @type {unknown} */ was, /** @type {unknown} */ ours, /** @type {unknown} */ theirs) => {
    if (same(ours, was)) return theirs;
    if (same(theirs, was) || same(ours, theirs)) return ours;
    clash = true;
    return ours;
  };
  const byId = (/** @type {unknown} */ list) => new Map((Array.isArray(list) ? list : []).filter((n) => isRecord(n) && typeof n.id === 'string').map((n) => [n.id, n]));
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const key of new Set([...Object.keys(o), ...Object.keys(t), ...Object.keys(b)])) {
    if ((key === 'nodes' || key === 'edges') && [b, o, t].every((x) => x[key] === undefined || Array.isArray(x[key]))) {
      const [B, O, T] = [b[key], o[key], t[key]].map(byId);
      const list = [];
      for (const id of new Set([...O.keys(), ...T.keys(), ...B.keys()])) {
        const v = pick(B.get(id), O.get(id), T.get(id));
        if (v !== undefined) list.push(v);
      }
      out[key] = list;
      continue;
    }
    const v = pick(b[key], o[key], t[key]);
    if (v !== undefined) out[key] = v;
  }
  const indent = /^\{\n( +|\t)/.exec(now)?.[1];
  return { text: `${JSON.stringify(out, null, indent)}${now.endsWith('\n') ? '\n' : ''}`, clash };
}
