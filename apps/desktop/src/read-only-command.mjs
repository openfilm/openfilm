// @ts-check
/**
 * Whether an agent's command is one known to change no file: Codex's own list of commands it runs without asking
 * (codex-rs core, command_safety/is_safe_command.rs `is_known_safe_command`), as it judges them: a command alone, or
 * `bash -lc` / `zsh -lc` with a script of plain words and quoted strings joined only by `&&`, `||`, `;` and `|`, each
 * command of it one of those. Besides Codex's: output sent to /dev/null or from one stream to the other (`2>&1`) is no
 * file written, and `ffprobe` (no `-report`), `fc-list`, `afinfo`, `test`, `sort` (no `-o`, `-T`), `openfilm skill` and
 * `openfilm film look` (no `--apply`) only read.
 *
 * Studio's journal of who wrote what (turn-journal.mjs) takes a write to be the turn's whose tool call was running as it
 * was made, and a command may have written any file: a conversation's `ls` or `cat` running while another's command
 * wrote made the file "maybe another conversation's", and an undo of either left it and said so (together bench,
 * 2026-12-07: a look of DeepSeek's running as Codex wrote its titles and film.html, the undo of DeepSeek's turn left its
 * music in).
 */

/** Codex's: a command that changes nothing, whatever its arguments. */
const SAFE = new Set(['cat', 'cd', 'cut', 'echo', 'expr', 'false', 'grep', 'head', 'id', 'ls', 'nl', 'paste', 'pwd', 'rev', 'seq', 'stat', 'tail', 'tr', 'true', 'uname', 'uniq', 'wc', 'which', 'whoami']);
const FIND_UNSAFE = new Set(['-exec', '-execdir', '-ok', '-okdir', '-delete', '-fls', '-fprint', '-fprint0', '-fprintf']);
const RG_UNSAFE = ['--pre', '--hostname-bin'];
const RG_UNSAFE_FLAGS = new Set(['--search-zip', '-z']);
const GIT_SAFE = new Set(['branch', 'status', 'log', 'diff', 'show']);

/** One command's words (Codex's is_safe_to_call_with_exec, with ours). @param {string[]} argv */
function safeArgv(argv) {
  const name = argv[0]?.split(/[\\/]/).pop() ?? '';
  const args = argv.slice(1);
  if (SAFE.has(name)) return true;
  switch (name) {
    case 'base64': return !args.some((a) => a === '-o' || a === '--output' || a.startsWith('--output=') || (a.startsWith('-o') && a !== '-o'));
    case 'find': return !args.some((a) => FIND_UNSAFE.has(a));
    case 'rg': return !args.some((a) => RG_UNSAFE_FLAGS.has(a) || RG_UNSAFE.some((o) => a === o || a.startsWith(`${o}=`)));
    case 'git': return GIT_SAFE.has(args[0] ?? '') && !args.some((a) => a.startsWith('--output'));
    case 'sed': return argv.length <= 4 && args[0] === '-n' && /^(?:\d+|\d+,\d+)p$/.test(args[1] ?? '');
    case 'ffprobe': return !args.includes('-report');
    /* what agents read fonts and sound with while they choose (macOS's afinfo), and a file's test */
    case 'fc-list': case 'afinfo': case 'test': case '[': return true;
    case 'sort': return !args.some((a) => /^(?:-[a-zA-Z]*[oT]|--(?:output|temporary-directory|compress-program))/.test(a));
    /* `look` writes only in the project's .openfilm/cache, which the journal leaves out, but for `--apply` (in film.html) */
    case 'openfilm': return args[0] === 'skill' || args[0] === '--help'
      || (args[0] === 'film' && args[1] === 'look' && !args.some((a) => /^--(?:apply|json)(?:=|$)/.test(a)));
    default: return false;
  }
}

/** A stream sent where no file is written: to /dev/null, or to the other stream. */
const HARMLESS_REDIRECT = /^(?:\d?>&\d|&?\d?>\s*\/dev\/null)(?=$|[\s;&|])/;

/**
 * A script of plain words split into its commands' words, or null when it has anything else: an expansion (`$`,
 * backticks), a redirection to a file, a subshell or group, a background `&`, a heredoc, a comment.
 * @param {string} script @returns {string[][] | null}
 */
function plainCommands(script) {
  /** @type {string[][]} */
  const commands = [[]];
  let word = null;
  const end = () => { if (word !== null) { commands[commands.length - 1].push(word); word = null; } };
  const next = () => { end(); if (commands[commands.length - 1].length) commands.push([]); };
  for (let i = 0; i < script.length; i++) {
    const c = script[i];
    const rest = script.slice(i);
    const redirect = HARMLESS_REDIRECT.exec(rest);
    if (redirect && word === null) { i += redirect[0].length - 1; continue; }
    if (c === ' ' || c === '\t') { end(); continue; }
    if (c === '\n' || c === ';') { next(); continue; }
    if (rest.startsWith('&&') || rest.startsWith('||')) { next(); i++; continue; }
    if (c === '|') { next(); continue; }
    if (c === "'") {
      const close = script.indexOf("'", i + 1);
      if (close < 0) return null;
      word = (word ?? '') + script.slice(i + 1, close);
      i = close;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let text = '';
      for (; j < script.length && script[j] !== '"'; j++) {
        if (script[j] === '$' || script[j] === '`') return null;
        if (script[j] === '\\' && j + 1 < script.length) { text += script[j + 1]; j++; continue; }
        text += script[j];
      }
      if (j >= script.length) return null;
      word = (word ?? '') + text;
      i = j;
      continue;
    }
    if ('$`<>&(){}#\\!'.includes(c)) return null;
    word = (word ?? '') + c;
  }
  end();
  return commands.filter((words) => words.length);
}

/**
 * Whether `command` (a command line, or its words as Codex sends them: `["/bin/zsh", "-lc", "ls"]`) is known to change
 * no file. Anything not known to is taken to change some.
 * @param {unknown} command
 */
export function readOnlyCommand(command) {
  const words = Array.isArray(command) ? command.map(String) : null;
  let script = typeof command === 'string' ? command : null;
  if (words) {
    if (words.length === 3 && /^(?:.*[\\/])?(?:ba|z)?sh$/.test(words[0]) && /^-l?c$/.test(words[1])) script = words[2];
    else return words.length > 0 && safeArgv(words);
  }
  if (script === null) return false;
  const shell = /^(?:\/\S+\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(script.trim());
  const commands = plainCommands(shell ? shell[2] : script);
  return Boolean(commands?.length) && /** @type {string[][]} */ (commands).every(safeArgv);
}
