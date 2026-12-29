// @ts-check
/**
 * How an agent outside the app runs this OpenFilm, for Settings to say (Settings → MCP and command line): the command it
 * types, and the same one as the MCP server a host starts. The desktop app brings its own, which needs nothing
 * installed (OPENFILM_COMMAND: apps/desktop/src/openfilm-command.mjs installOutsideCommand); a checkout is run by its
 * file; else it is npm's, the newest.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SOURCE = existsSync(new URL('../studio/ui/src', import.meta.url));

/** A word as it is typed: in quotes when it holds more than a path's plain letters. A Windows path is written with `/`, which PowerShell and Git Bash both take. @param {string} word @param {boolean} windows */
const typedWord = (word, windows) => {
  const path = windows ? word.replaceAll('\\', '/') : word;
  return /^[\w@%+=:,./~-]+$/.test(path) ? path : windows ? `"${path}"` : `'${path.replaceAll("'", "'\\''")}'`;
};

/**
 * @param {{ env?: Record<string, string | undefined>, platform?: string, source?: boolean }} [o]
 * @returns {{ typed: string, mcp: { command: string, args: string[] }, app: boolean }} `app`: the desktop app's own, with all it needs
 */
export function outsideCommand({ env = process.env, platform = process.platform, source = SOURCE } = {}) {
  const windows = platform === 'win32';
  const own = env.OPENFILM_COMMAND;
  const words = own ? [own] : source ? [process.execPath, fileURLToPath(new URL('../bin/openfilm.mjs', import.meta.url))] : ['npx', '-y', 'openfilm@latest'];
  /* a host on Windows starts a program, and a `.cmd` is not one: cmd runs it */
  const [command, ...args] = [...(windows ? ['cmd', '/c'] : []), ...words, 'mcp'];
  return { typed: words.map((w) => typedWord(w, windows)).join(' '), mcp: { command, args }, app: Boolean(own) };
}
