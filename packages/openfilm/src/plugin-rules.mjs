// @ts-check
/**
 * The one rule for names and the one for versions, for everything a plugin or a skill says (plugins/README.md,
 * openfilm.schema.json), as the Community takes them (cloud packages/core api/community.ts): read here, checked as a
 * plugin is installed and before it is shared (src/plugin-check.mjs), and used wherever OpenFilm reads one.
 *
 * - A name (a plugin's, a skill's, a workbench's, a block's, a command's or an action's): lowercase letters and digits,
 *   words joined by single hyphens, at most 64 characters (Agent Skills' rule; the Community shares at most 40).
 * - An owner (whose a plugin is: a Community account, `local` for one's own, a repository's owner lowercased,
 *   `gitlab-<group>`): lowercase letters, digits, `-` and `_`, neither first nor last a `-` or `_`, at most 64
 *   characters. The Community's own accounts are among these (at most 39 characters, a letter in each).
 * - A uid: `owner/name`.
 * - A version: Semantic Versioning 2.0 (`1.2.3`, `1.2.3-beta.1`, `1.2.3+build`); a version once shared is never used again.
 */
/** `text` without the runs at its ends of the characters `edge` takes, one pass each way (an end-anchored regex such as `-+$` scans every run again: quadratic on a long one) */
const trimEnds = (/** @type {string} */ text, /** @type {(c: string) => boolean} */ edge) => {
  let a = 0, b = text.length;
  while (a < b && edge(text[a])) a += 1;
  while (b > a && edge(text[b - 1])) b -= 1;
  return text.slice(a, b);
};

/** A name. */
export const NAME = /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The longest name the Community shares. */
export const SHARED_NAME_MAX = 40;
/** An owner. */
export const OWNER = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;
/** A uid, `owner/name`. */
export const UID = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?\/(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A version (Semantic Versioning 2.0). */
export const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

/** @param {unknown} v */
export const isName = (v) => typeof v === 'string' && NAME.test(v);
/** @param {unknown} v */
export const isOwner = (v) => typeof v === 'string' && OWNER.test(v);
/** @param {unknown} v */
export const isUid = (v) => typeof v === 'string' && UID.test(v);
/** @param {unknown} v */
export const isVersion = (v) => typeof v === 'string' && VERSION.test(v);

/**
 * Names of a list, those that are names, each once, in their order: a manifest's `requires`, `extends`.
 * @param {unknown} raw @param {number} [max] @returns {string[]}
 */
export const namesOf = (raw, max = 64) => (Array.isArray(raw) ? [...new Set(raw.filter(isName))].slice(0, max) : []);

/**
 * A name made of anything (a folder's, a title): lowercased, what is no letter or digit a hyphen, each run of them one,
 * none at either end, at most 64 characters; empty when nothing is left.
 * @param {string} text
 */
export const nameFrom = (text) => trimEnds(trimEnds(String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-'), (c) => c === '-').slice(0, 64), (c) => c === '-');

/**
 * Which of two versions comes first, by Semantic Versioning's precedence (build data aside): negative, 0 or positive.
 * One that is no version comes before any that is.
 * @param {string} a @param {string} b @returns {number}
 */
export function compareVersions(a, b) {
  const x = VERSION.exec(a), y = VERSION.exec(b);
  if (!x || !y) return (x ? 1 : 0) - (y ? 1 : 0);
  for (let i = 1; i <= 3; i++) {
    const d = Number(x[i]) - Number(y[i]);
    if (d) return Math.sign(d);
  }
  /* a pre-release comes before the release */
  if (!x[4] || !y[4]) return (x[4] ? -1 : 0) - (y[4] ? -1 : 0);
  const p = x[4].split('.'), q = y[4].split('.');
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    if (p[i] === undefined) return -1;
    if (q[i] === undefined) return 1;
    const m = /^\d+$/.test(p[i]), n = /^\d+$/.test(q[i]);
    if (m && n) { const d = Number(p[i]) - Number(q[i]); if (d) return Math.sign(d); continue; }
    if (m !== n) return m ? -1 : 1;
    if (p[i] !== q[i]) return p[i] < q[i] ? -1 : 1;
  }
  return 0;
}

/** Whether `version` is at least `least` (a plugin's `engines.openfilm`, met by this OpenFilm). @param {string} version @param {string} least */
export const atLeast = (version, least) => compareVersions(version, least) >= 0;
