// @ts-check
/**
 * Where a skill says again what another says: stretches of RUN words alike, case, markdown's marks and the frontmatter
 * aside. An agent given both reads it twice, and the two drift apart; a skill that builds on another requires it (its
 * openfilm.json `requires`) and says only what it adds. OpenFilm's own skills are held to it (src/skills.test.mjs),
 * and `openfilm publish` says where one of the person's repeats one of them (publish-cli.mjs publishCheck).
 */
import { readFileSync } from 'node:fs';
import { coreSkills } from './skills.mjs';

/** How many words alike make a stretch said again: a phrase is not one, a sentence is. */
export const RUN = 8;

/** A SKILL.md's words as an agent reads them: the frontmatter left out, markdown's marks and case aside. */
export const skillWords = (/** @type {string} */ text) => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
  .toLowerCase().replace(/[`*_#>|]/g, ' ').split(/\s+/).filter(Boolean);

/**
 * The stretches of `run` words that `b` says again of `a`, each once, in `b`'s order.
 * @param {string[]} a @param {string[]} b @returns {string[]}
 */
export function sharedRuns(a, b, run = RUN) {
  const said = new Set();
  for (let i = 0; i + run <= a.length; i++) said.add(a.slice(i, i + run).join(' '));
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i + run <= b.length; i++) {
    const stretch = b.slice(i, i + run).join(' ');
    if (said.has(stretch) && !out.includes(stretch)) out.push(stretch);
  }
  return out;
}

/**
 * What a SKILL.md (its text) says again of OpenFilm's own skills: by skill, the stretches. A few words alike are no
 * repeat: two stretches at least (one sentence and more).
 * @param {string} text @returns {{ skill: string, runs: string[] }[]}
 */
export function repeatsOfOwn(text) {
  const words = skillWords(text);
  return coreSkills().flatMap((s) => {
    let own;
    try { own = skillWords(readFileSync(s.file, 'utf8')); } catch { return []; }
    const runs = sharedRuns(own, words);
    return runs.length >= 2 ? [{ skill: s.name, runs }] : [];
  });
}
