/**
 * A new conversation's first message, on its way from the page it was written on (the chat where no project is open,
 * Chat's home) to the page of the project made for it, whose chat sends it as it opens (main.mjs
 * desktop:conversations:open): what it says, the skills named in it, the things it points at (Studio's lib/references)
 * and the files and folders it brings, by their paths. What came across is checked here, so the chat that takes it can
 * rely on its shape (Studio's lib/host.ts FirstMessage).
 */
import { isAbsolute } from 'node:path';

const TEXT_MAX = 100_000;
const REFS_MAX = 200;
const SKILLS_MAX = 50;

/** @param {any} ref */
const isReference = (ref) => ['id', 'owner', 'kind', 'label', 'facts'].every((key) => typeof ref?.[key] === 'string' && ref[key]);
/** @param {unknown} list @param {number} most @param {(one: any) => boolean} right */
const among = (list, most, right) => (Array.isArray(list) ? list : []).filter(right).slice(0, most);

/**
 * @param {any} message as the page sent it
 * @returns {{ text: string; freeOnly?: true; skills?: { name: string; description: string; title?: string }[]; refs?: Record<string, unknown>[]; paths?: string[] } | null} null when it says nothing
 */
export function firstMessageOf(message) {
  const text = typeof message?.text === 'string' ? message.text.slice(0, TEXT_MAX) : '';
  if (!text.trim()) return null;
  const skills = among(message.skills, SKILLS_MAX, (skill) => typeof skill?.name === 'string' && skill.name)
    .map(({ name, description, title }) => ({ name, description: typeof description === 'string' ? description : '', ...(typeof title === 'string' && title ? { title } : {}) }));
  const refs = among(message.refs, REFS_MAX, isReference);
  const paths = among(message.paths, REFS_MAX, (path) => typeof path === 'string' && isAbsolute(path));
  return { text, ...(message.freeOnly === true ? { freeOnly: true } : {}), ...(skills.length ? { skills } : {}), ...(refs.length ? { refs } : {}), ...(paths.length ? { paths } : {}) };
}
