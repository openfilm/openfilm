// @ts-check
/**
 * A SKILL.md as written: its front matter read (parseSkillFile), and what it tells an agent checked by the rules every
 * agent's reading holds it to (plugins/README.md, "What an agent is told of a skill"; skillFileProblems). Read by
 * src/skills.mjs, checked as a plugin or a skill is installed and before it is shared (src/plugin-check.mjs,
 * src/publish-cli.mjs).
 *
 * An agent chooses a skill by its description alone: every agent, OpenFilm's and any other, is given each skill's name
 * and description in a list at the start of a conversation, and reads the SKILL.md only when it has chosen it. So:
 * - At most 1,024 characters: the Agent Skills standard's rule, which Claude's and Codex's reading holds to.
 * - Best at most 500: every skill on is listed whole, in every request.
 * - What it is for first, in a sentence of its own (Codex, which shortens a long list, keeps the start); then when to
 *   read it, in the cases a person asks for it; no list of the words people might ask with.
 * - In English, as everything an agent is told of OpenFilm: the agent reads it best and understands a request in any
 *   language without the request's words in it. What people see in their languages is openfilm.json's (title, summary).
 * - Written so any YAML reader reads it: quoted when it holds `: ` (Pi's and Codex's refuse it plain), no tags (an
 *   agent is given it inside OpenFilm's own).
 */

/** The longest description: the Agent Skills standard's, which Claude's and Codex's reading holds to. */
export const DESCRIPTION_MAX = 1024;
/** The longest description kept well: every agent carries it in every request. */
export const DESCRIPTION_KEPT = 500;

/**
 * The front matter of a SKILL.md: its flat `key: value` lines, values plain, quoted, or a block (`|`, `>`) of the
 * lines indented under them. Enough for `name` and `description`; anything else is kept as text.
 * @param {string} text
 * @returns {{ fields: Record<string, string>, body: string }}
 */
export function parseSkillFile(text) {
  const m = /^﻿?---\r?\n((?:[\s\S]*?\r?\n)?)---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { fields: {}, body: text.trim() };
  /** @type {Record<string, string>} */
  const fields = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z][\w-]*):(.*)$/.exec(lines[i]);
    if (!kv) continue;
    const [, key, raw] = kv;
    let value = raw.trim();
    if (/^[|>][+-]?$/.test(value)) {
      const block = [];
      while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) || lines[i + 1] === '')) block.push(lines[++i]);
      const indent = Math.min(...block.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)?.[0].length ?? 0));
      const kept = block.map((l) => l.slice(Number.isFinite(indent) ? indent : 0));
      value = (value.startsWith('>') ? kept.join(' ').replace(/\s+/g, ' ') : kept.join('\n')).trim();
    } else if (/^"(?:[^"\\]|\\.)*"$/.test(value)) {
      try { value = JSON.parse(value); } catch { value = value.slice(1, -1); }
    } else if (/^'.*'$/.test(value)) {
      value = value.slice(1, -1).replace(/''/g, "'");
    } else {
      /* a plain value may go on over the lines indented under it */
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) value += ` ${lines[++i].trim()}`;
    }
    fields[key] = value;
  }
  return { fields, body: text.slice(m[0].length).trim() };
}

/** A letter of another script than English's (Latin). */
const OTHER_SCRIPT = /[^\P{L}\p{Script=Latin}]/u;

/** `text` shortened for a quote. @param {string} text */
const quoted = (text) => { const t = text.replace(/\s+/g, ' ').trim(); return t.length > 60 ? `${t.slice(0, 59)}…` : t; };

/**
 * A plain (unquoted) front matter value a YAML reader refuses: `: ` or ` #` in it, or a character YAML reads as its
 * own first. @param {string} value
 */
const plainRefused = (value) => /:\s|:$|\s#/.test(value) || /^[[\]{}&*!%@`,#|>'"]/.test(value) || /^[-?:](\s|$)/.test(value);

/**
 * What a SKILL.md tells an agent, checked. `warnings`: what an agent would read wrong or not at all (a description
 * past DESCRIPTION_MAX, a front matter value a YAML reader refuses, a tag in the description); a skill is installed with
 * them, and puts them right before it is shared. `advice`: what makes it chosen less well, said and let be (a description
 * past DESCRIPTION_KEPT, words in another script than English), each with the line it is about. A description missing is said where it is required (src/publish-cli.mjs, src/plugin-check.mjs).
 * @param {string} text the SKILL.md
 * @returns {{ warnings: string[], advice: { rule: string, line?: number, quote: string }[] }}
 */
export function skillFileProblems(text) {
  /** @type {string[]} */
  const warnings = [];
  /** @type {{ rule: string, line?: number, quote: string }[]} */
  const advice = [];
  const head = /^﻿?---\r?\n((?:[\s\S]*?\r?\n)?)---[ \t]*(?:\r?\n|$)/.exec(text);
  const lines = text.split(/\r?\n/);
  const headLines = head ? head[1].split(/\r?\n/) : [];
  /* each plain value with the lines it goes on over, as a YAML reader takes it */
  for (let i = 0; i < headLines.length; i++) {
    const kv = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(headLines[i]);
    if (!kv || !['name', 'description'].includes(kv[1])) continue;
    const parts = [kv[2].trim()];
    if (!parts[0] || /^[|>][+-]?$/.test(parts[0]) || /^["']/.test(parts[0])) continue;
    while (i + 1 < headLines.length && /^\s+\S/.test(headLines[i + 1])) parts.push(headLines[++i].trim());
    if (parts.some(plainRefused)) warnings.push(`its ${kv[1]} has \`: \`, \` #\` or a first character a YAML reader takes as its own, and is not quoted: Pi and Codex do not read it. Put it in double quotes`);
  }
  const description = (parseSkillFile(text).fields.description ?? '').replace(/\s+/g, ' ').trim();
  const at = 1 + Math.max(0, headLines.findIndex((l) => l.startsWith('description:')));
  if (description.length > DESCRIPTION_MAX) warnings.push(`its description is ${description.length} characters: the Agent Skills standard, Claude's and Codex's take at most ${DESCRIPTION_MAX}`);
  if (/<\/?[A-Za-z][\w:-]*(?:\s[^<>]*)?\/?>/.test(description)) warnings.push('its description has a tag in it: an agent is given it inside tags of OpenFilm\'s, so say it in words');
  if (description) {
    if (description.length > DESCRIPTION_KEPT) advice.push({ rule: 'description-long', line: at + 1, quote: `its description is ${description.length} characters: every agent carries it in every request, so at most ${DESCRIPTION_KEPT}; what it is for, then when to read it, and no list of the words people might ask with` });
    const other = description.split(/[,;:()]\s*|\s+/).find((w) => OTHER_SCRIPT.test(w));
    if (other) advice.push({ rule: 'not-english', line: at + 1, quote: `its description has words in another script than English ("${quoted(other)}"): an agent reads English best and understands a request in any language; what people see in theirs goes in openfilm.json (title, summary)` });
  }
  /* the body: prose in another script, outside code */
  const start = head ? head[0].split(/\r?\n/).length - 1 : 0;
  let fenced = false;
  /** @type {number[]} */
  const others = [];
  for (let n = start; n < lines.length; n++) {
    if (/^\s*(```|~~~)/.test(lines[n])) { fenced = !fenced; continue; }
    if (!fenced && OTHER_SCRIPT.test(lines[n].replace(/`[^`]*`/g, ''))) others.push(n);
  }
  if (others.length) {
    const n = /** @type {number} */ (others[0]);
    advice.push({ rule: 'not-english', line: n + 1, quote: `${others.length === 1 ? 'a line is' : `${others.length} lines are`} in another script than English ("${quoted(lines[n])}"): write what an agent reads in English, a person's words only as examples in code` });
  }
  return { warnings, advice };
}
