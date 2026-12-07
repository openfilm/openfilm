// @ts-check
/**
 * The app's own agent never writes a whole file over changes it has not seen (pi-agent.mjs): Pi's `write` puts its
 * text in place of the file's, and a text made from a copy read before someone else's change (the person's, in Studio;
 * another conversation's agent, working on the same project at once) would take that change away unseen. So, as Claude
 * Code's Write does, a file there already is written whole only once this agent has read it, and only while it is as
 * this agent last read or wrote it; else the write is refused, and the agent told to read it again and change it with
 * `edit` (Pi's edit changes the file as it is then, so it keeps what others changed). A new file is written freely.
 *
 * Codex changes files by patches of the file as it is, and Claude Code refuses a write over a file changed since it
 * read it: the person's agents do this of their own.
 */
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';

/** A path as a tool names it, in the folder it runs in: `@` before it dropped, `~` the home folder. */
export function toolPath(/** @type {string} */ path, /** @type {string} */ cwd) {
  let p = String(path ?? '').trim().replace(/^@/, '');
  if (p === '~' || p.startsWith('~/')) p = homedir() + p.slice(1);
  return isAbsolute(p) ? resolve(p) : resolve(cwd, p);
}

const hashOf = (/** @type {Buffer} */ bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Pi's `write` as the model is told it (pi-agent.mjs gives it in place of Pi's own words): the rule `refuse` keeps,
 * said before the model meets it, as Claude Code's Write says its own (in its words for models other than Claude).
 * Pi's words said nothing of it, and a model that had read the file with `cat`, which this record cannot see, lost a
 * step to the refusal: two of three DeepSeek turns that made a film whole did (bench, 2026-12-07).
 */
export const WRITE_DESCRIPTION = 'Write content to a file, overwriting it if it exists; parent folders are made as needed. '
  + 'When to use: creating a new file, or fully replacing one you have already read with read. Overwriting an existing file '
  + 'you have not read with read (cat or other shell output does not count), or one changed since you read it, will fail. '
  + 'For partial changes, use edit instead.';

/**
 * A refused write gives the file whole up to this, as Pi's read gives one at most (its 50 KB): the refusal is then a
 * read, and the agent's next step makes its change. DeepSeek, refused after looking with `cat` or not at all, spent
 * two more steps on each (a read, the write again): 5 times in 7 turns (bench, 2026-12-07).
 */
const SHOWN_MAX = 50 * 1024;

/**
 * One agent session's record of the files it saw: what each was as it last read or wrote it.
 * @param {{ read?: (path: string) => Promise<Buffer | null> }} [o] how a file is read (tests)
 */
export function staleWrites({ read = (path) => readFile(path).catch(() => null) } = {}) {
  /** @type {Map<string, string>} by the file's real path: its bytes' hash as last seen */
  const seen = new Map();
  const keyOf = async (/** @type {string} */ abs) => realpath(abs).catch(() => abs);
  return {
    /** The agent read or wrote `path` (a tool's result): the file as it is now is what it has. */
    async saw(/** @type {string} */ path, /** @type {string} */ cwd) {
      const abs = toolPath(path, cwd);
      const bytes = await read(abs);
      const key = await keyOf(abs);
      if (bytes) seen.set(key, hashOf(bytes)); else seen.delete(key);
    },
    /**
     * Whether a whole write of `path` may go: null when it may, else why not (said to the agent).
     * @returns {Promise<string | null>}
     */
    async refuse(/** @type {string} */ path, /** @type {string} */ cwd) {
      const abs = toolPath(path, cwd);
      const bytes = await read(abs);
      if (!bytes) return null;
      const key = await keyOf(abs);
      const had = seen.get(key);
      const now = hashOf(bytes);
      if (had === now) return null;
      const why = had
        ? `${path} changed since you last read it: someone else (the person, in Studio, or another conversation's agent) wrote it meanwhile.`
        : `${path} is there already and you have not read it in this conversation.`;
      if (bytes.length > SHOWN_MAX || bytes.includes(0)) return `${why} Read it ${had ? 'again' : 'first'}, then change it with edit${had ? ', so their change stays' : ' (or write it whole if you mean to replace all of it)'}.`;
      /* as it is now, as a read gives it: the agent has it then, so its next step makes the change, with no read between */
      seen.set(key, now);
      return `${why} Here it is as it is now; make your change to this, with edit${had ? ', so their change stays' : ' (or write it whole if you mean to replace all of it)'}:\n\n${bytes.toString('utf8')}`;
    },
  };
}
