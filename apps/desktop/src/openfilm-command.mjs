/**
 * The `openfilm` command the chat's agents run: this app's copy of the package, so the Studio it finds is the one in
 * the window, at the version the window runs. A small script in the app's data folder, put first on the agents' PATH;
 * it runs the package's CLI with the app's own Node (node-runtime.mjs). Reads no Electron module.
 *
 * OPENFILM_NO_UPDATE_CHECK: the CLI's "a newer openfilm is out, run npx -y openfilm@latest" is not for this copy. The
 * app updates itself, and with it this command and the window's Studio: there is nothing for an agent to run.
 *
 * What the command alone needs from the app is set in it, not given to the agent: the app's ffmpeg first on its PATH
 * (`ffmpeg`) and the headless browser it draws pages in (`env`, PLAYWRIGHT_BROWSERS_PATH). The agent's own commands run
 * with the person's ffmpeg and their own browsers, as in their terminal.
 */
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { nodeRuntime, onDisk } from './node-runtime.mjs';

const require = createRequire(import.meta.url);

/** The package's CLI, as the app's own Node reads it (unpacked beside app.asar). */
export function openfilmCli() {
  const manifest = require.resolve('openfilm/package.json');
  const bin = JSON.parse(readFileSync(manifest, 'utf8')).bin.openfilm;
  return onDisk(join(dirname(manifest), bin));
}

const sq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
/** A Windows folder as Git Bash writes it in a PATH, where `:` parts the folders: `C:\a b` is `/c/a b`. */
const msys = (dir) => String(dir).replace(/\\/g, '/').replace(/^([a-z]):/i, (_, drive) => `/${drive.toLowerCase()}`);

/**
 * The script's text: the app's Node (`node`, node-runtime.mjs: the program, and what its environment needs to be Node)
 * running the CLI with whatever it was given, with the app's ffmpeg and `env`. On Windows it is what Git Bash finds as
 * `openfilm` (it does not find a `.cmd` by that name).
 * @param {{ command: string, env: Record<string, string> }} node @param {string} cli
 */
export function commandScript(node, cli, { ffmpeg = null, env = {}, platform = '' } = {}) {
  const set = [...Object.entries(env).map(([k, v]) => `${k}=${sq(v)}`), ...(ffmpeg ? [`PATH=${sq(platform === 'win32' ? msys(ffmpeg) : ffmpeg)}:"$PATH"`] : []),
    ...Object.entries(node.env).map(([k, v]) => `${k}=${sq(v)}`)];
  return `#!/bin/sh\n# OpenFilm's own copy of the openfilm command (written by the app; changes are lost)\n${set.map((s) => `${s} `).join('')}OPENFILM_NO_UPDATE_CHECK=1 exec ${sq(node.command)} ${sq(cli)} "$@"\n`;
}

/** The same for Windows: a `.cmd` (what a command line there finds as `openfilm`). @param {{ command: string, env: Record<string, string> }} node @param {string} cli */
export function commandScriptWindows(node, cli, { ffmpeg = null, env = {} } = {}) {
  // Inside `set "K=V"` quotes cmd already takes & | < > ^ literally; only % needs doubling.
  const esc = (v) => String(v).replace(/%/g, '%%');
  const set = [...Object.entries(env).map(([k, v]) => `set "${k}=${esc(v)}"\r\n`), ...(ffmpeg ? [`set "PATH=${esc(ffmpeg)};%PATH%"\r\n`] : []),
    ...Object.entries(node.env).map(([k, v]) => `set "${k}=${esc(v)}"\r\n`)];
  return `@echo off\r\nrem OpenFilm's own copy of the openfilm command (written by the app; changes are lost)\r\nsetlocal\r\n${set.join('')}set OPENFILM_NO_UPDATE_CHECK=1\r\n"${esc(node.command)}" "${esc(cli)}" %*\r\n`;
}

/**
 * The command in `bin` as an agent's shell types it: its whole path, quoted. Some agents' shells read the person's
 * shell profile again (Codex, Cursor, CodeBuddy, Claude Code), and a PATH set there can put another `openfilm` before
 * the app's: an older one installed globally, on the person's own Studio. Told to an agent whose PATH the app cannot
 * keep (agents.mjs PATH_KEPT), which the CLI then prints it as (OPENFILM_RUN, set by the agent's session). Null on
 * Windows, where the name on the PATH is kept.
 */
export function openfilmCommand(bin, platform = process.platform) {
  return platform === 'win32' ? null : sq(`${bin}/openfilm`);
}

/**
 * Write the command into `<dir>/bin` and answer that folder, for PATH. `ffmpeg`: the app's ffmpeg folder, first on the
 * command's PATH; `env`: what else it runs with. It names itself by its whole path (OPENFILM_RUN, openfilmCommand) in
 * all it prints, the system prompt too. On Windows it is written twice, as npm writes a package's: `openfilm.cmd` for
 * cmd and PowerShell, `openfilm` for Git Bash, which Claude Code runs its commands in.
 */
export function installOpenfilmCommand(dir, { node = nodeRuntime(), platform = process.platform, ffmpeg = null, env = {} } = {}) {
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  if (platform === 'win32') {
    writeFileSync(join(bin, 'openfilm.cmd'), commandScriptWindows(node, openfilmCli(), { ffmpeg, env }));
    writeFileSync(join(bin, 'openfilm'), commandScript(node, openfilmCli(), { ffmpeg, env, platform }));
    return bin;
  }
  const file = join(bin, 'openfilm');
  writeFileSync(file, commandScript(node, openfilmCli(), { ffmpeg, env }));
  chmodSync(file, 0o755);
  return bin;
}

/**
 * The same command for agents outside the app (Settings → MCP and command line says it to the person): in Studio's home,
 * a place that stays the same from one version to the next, with all it needs from the app in it, so an agent of any
 * kind runs it with nothing installed. It names itself by its whole path, as no PATH has it, and says so when the app
 * it was written by is not there any more. Answers what the person is told to run (on Windows its `.cmd`).
 * @param {string} home @param {{ node?: { command: string, env: Record<string, string> }, platform?: string, ffmpeg?: string | null, env?: Record<string, string> }} [o]
 */
export function installOutsideCommand(home, { node = nodeRuntime(), platform = process.platform, ffmpeg = null, env = {} } = {}) {
  const bin = join(home, 'bin');
  const windows = platform === 'win32';
  mkdirSync(bin, { recursive: true });
  const cli = openfilmCli();
  const script = join(bin, 'openfilm');
  /* as it is typed: its path alone where a shell takes it so */
  const typed = (path, quoted) => (/^[\w@%+=:,./-]+$/.test(path) ? path : quoted);
  const slashed = script.replace(/\\/g, '/');
  const text = commandScript(node, cli, { ffmpeg, platform, env: { ...env, OPENFILM_RUN: windows ? typed(slashed, sq(slashed)) : typed(script, sq(script)) } });
  const gone = `[ -x ${sq(windows ? msys(node.command) : node.command)} ] || { echo 'OpenFilm is not where it was: open the app once, then run this again.' >&2; exit 1; }\n`;
  const lines = text.split('\n');
  writeFileSync(script, [...lines.slice(0, 2), gone.trimEnd(), ...lines.slice(2)].join('\n'));
  if (!windows) { chmodSync(script, 0o755); return script; }
  const cmd = `${script}.cmd`;
  writeFileSync(cmd, commandScriptWindows(node, cli, { ffmpeg, env: { ...env, OPENFILM_RUN: typed(`${slashed}.cmd`, `"${slashed}.cmd"`) } }));
  return cmd;
}

/**
 * Claude Code's CLAUDE_ENV_FILE for an agent session: a script it runs before each of its commands, after the person's
 * shell profile, putting the app's `openfilm` (in `bin`) first on the PATH, so the agent types it by its name. The
 * person's own file (`theirs`, their shell's CLAUDE_ENV_FILE) runs first. Written beside `bin`; null on Windows.
 * @param {string} bin @param {string} [theirs] @param {string} [platform]
 */
export function claudeEnvFile(bin, theirs, platform = process.platform) {
  if (platform === 'win32') return null;
  const file = join(dirname(bin), theirs ? `claude-env-${createHash('sha256').update(theirs).digest('hex').slice(0, 8)}.sh` : 'claude-env.sh');
  writeFileSync(file, `# OpenFilm's: the app's openfilm first (written by the app; changes are lost)\n${theirs ? `[ -f ${sq(theirs)} ] && . ${sq(theirs)}\n` : ''}export PATH=${sq(bin)}:"$PATH"\n`);
  return file;
}
