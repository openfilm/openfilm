// @ts-check
/**
 * A project's CREDITS.md: whose the things in it are, a line each, written as they come in, as an example film keeps
 * its own. A thing of the Community's whose licence asks to be credited (saved.mjs); a picture or a clip found in a
 * public collection, where each has a licence of its own (get.mjs). What else the file says stays as it is.
 */
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const CREDITS_FILE = 'CREDITS.md';

/** The files being written, so two runs that end together write one after the other. @type {Map<string, Promise<boolean>>} */
const writing = new Map();

/**
 * Write the credits of what came in: one line a thing (`of`: its name, or its path in the project), in place of the one
 * it had. True when the file now says them.
 * @param {string} root the project @param {{ of: string, says: string }[]} credits
 */
export function addCredits(root, credits) {
  const file = join(root, CREDITS_FILE);
  const next = (writing.get(file) ?? Promise.resolve(true)).catch(() => {}).then(() => write(file, credits));
  writing.set(file, next);
  const done = () => { if (writing.get(file) === next) writing.delete(file); };
  next.then(done, done);
  return next;
}

/** @param {string} file @param {{ of: string, says: string }[]} credits */
async function write(file, credits) {
  /* a link a project brought is not written through to wherever it leads */
  if (!credits.length || (await lstat(file).catch(() => null))?.isSymbolicLink()) return false;
  const was = await readFile(file, 'utf8').catch((e) => { if (e?.code === 'ENOENT') return ''; throw e; });
  const lines = was ? was.replace(/\n*$/, '').split('\n') : ['# Credits', ''];
  for (const { of, says } of credits) {
    const start = `- ${of}: `;
    const line = `${start}${says.replace(/\s+/g, ' ').trim()}`;
    const at = lines.findIndex((l) => l.startsWith(start));
    if (at < 0) lines.push(line); else lines[at] = line;
  }
  const now = `${lines.join('\n')}\n`;
  if (now !== was) await writeFile(file, now);
  return true;
}
