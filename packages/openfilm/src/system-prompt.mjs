// @ts-check
/**
 * OpenFilm's system prompt (SYSTEM_PROMPT.md): what every agent is told before anything else, whichever agent it is
 * and however it is reached. It says where the agent is, how to be with the person, and that skills say how each kind
 * of work is done. It holds nothing of any one kind of work: what a film is, how one is seen or rendered, where media
 * comes from are each a skill's, with the commands that skill uses, read when a task needs it. So the prompt stays a
 * few lines however much OpenFilm can do.
 *
 * One text, three ways to an agent: `openfilm` alone prints it with OpenFilm's own skills listed after it (the CLI:
 * an agent in a terminal, and one an app started that was told to run it); the desktop app's own agent has it as its
 * system prompt. After its first lines comes the part for where the agent is: `<!-- in a terminal -->` (how Studio
 * is opened; how it talks with the person is that agent's own), or `<!-- in the app -->` (Studio is beside it, and
 * how to be with the person there, who came to make a video and not to read code); what follows
 * `<!-- everywhere -->` is for both.
 */
import { readFileSync } from 'node:fs';

/** @typedef {'terminal' | 'app'} Where where an agent works: in a terminal of its own, or in the desktop app's chat, Studio beside it */

const MARK = /^<!-- (in a terminal|in the app|everywhere) -->\n/m;

/**
 * The system prompt for an agent there.
 * @param {Where} [where] @param {string} [text] SYSTEM_PROMPT.md (read when not given)
 */
export function systemPrompt(where = 'terminal', text = readFileSync(new URL('../SYSTEM_PROMPT.md', import.meta.url), 'utf8')) {
  return `${forWhere(text, where)}\n`;
}

/**
 * A text as an agent there reads it: what comes before its first mark, and the parts marked for there or everywhere.
 * The system prompt is marked so, and a skill may be (its SKILL.md: a part for a terminal, one for the app, such as
 * the film's rendering, which in the app is the person's, from Studio's Export). A text with no mark is whole.
 * @param {string} text @param {Where} where
 */
export function forWhere(text, where) {
  const parts = text.split(MARK);
  if (parts.length === 1) return text.trim();
  const wanted = where === 'app' ? 'in the app' : 'in a terminal';
  /** @type {string[]} */
  const kept = [parts[0]];
  for (let i = 1; i < parts.length; i += 2) if (parts[i] === wanted || parts[i] === 'everywhere') kept.push(parts[i + 1]);
  return kept.map((part) => part.trim()).filter(Boolean).join('\n\n');
}

/** Where the agent running this process works: the desktop app says so of those it starts (OPENFILM_AGENT `app:…`). */
export const whereNow = (env = process.env) => /** @type {Where} */ (env.OPENFILM_AGENT?.startsWith('app:') ? 'app' : 'terminal');
