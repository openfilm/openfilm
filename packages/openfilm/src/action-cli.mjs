// @ts-check
/**
 * Plugins' actions as commands (src/actions.mjs): `openfilm <plugin> <action> …`, `openfilm <plugin> …` (its default
 * action), or a word of an action's own (`openfilm look …`, the film's). Its words are its input (actionHelp says
 * which); `--help` says what it does and takes; one that spends or sends runs once the person says yes (asked here at a
 * terminal, else `--confirm` after they did). What it says meanwhile goes to standard error, its answer to standard
 * output; its exit status is 0 done, 1 it failed, 2 a wrong command or no project.
 */
import { createInterface } from 'node:readline/promises';
import { actionHelp, actionNamed, actionTable, InputError, inputFromWords, runAction } from './actions.mjs';
import { projectAround } from './project-folder.mjs';

/**
 * Run the action `words` name. Null: they name none (no plugin on has it).
 * @param {string[]} words @param {string} run how `openfilm` is typed here
 * @param {{ cwd?: string, home?: string, out?: (line: string) => void, say?: (line: string) => void }} [o]
 * @returns {Promise<number | null>}
 */
export async function runActionCommand(words, run, { cwd = process.cwd(), home, out = (line) => console.log(line), say = (line) => console.error(line) } = {}) {
  const project = projectAround(cwd);
  const table = await actionTable({ home, project });
  const named = actionNamed(table, words);
  if (!named) {
    /* one of OpenFilm's own plugins' that is off (or a library's no plugin on needs): said, and how to have it */
    const { PLUGINS } = await import('./plugins.mjs');
    const off = actionNamed(PLUGINS.flatMap((p) => p.actions ?? []), words);
    if (!off) return null;
    const plugin = PLUGINS.find((p) => p.id === ('action' in off ? off.action.plugin : off.plugin));
    const word = words[0];
    say(plugin?.library
      ? `${run} ${word}: ${word} is the ${plugin.id} library's, and no plugin on uses it now: the person turns one on under Mine in Community (Cut, for one), the button beside the chat's "+".`
      : `${run} ${word}: the ${plugin?.id} plugin is off: the person turns it on under Mine in Community (the button beside the chat's "+").`);
    return 1;
  }
  if ('plugin' in named) {
    const help = words.includes('--help') || words.includes('-h');
    (help ? out : say)([`${run} ${named.plugin} <action> …`, '', ...named.actions.map((a) => `  ${a.name.padEnd(12)} ${a.title.en ?? a.name}`),
      '', `  \`${run} ${named.plugin} <action> --help\` says what one does and takes.`].join('\n'));
    return help ? 0 : 2;
  }
  const { action } = named;
  const rest = named.rest.filter((w) => w !== '--confirm');
  const help = rest.findIndex((w) => w === '--help' || w === '-h');
  /* after a word, an action that takes options of its own (an open input) answers `--help` itself, for what the word
     names (`openfilm get image --help`: the image's options); else it is the action's own help */
  const itsOwn = help > 0 && action.input.additionalProperties !== false && action.input.additionalProperties !== undefined
    && rest.slice(0, help).some((w) => !w.startsWith('-'));
  if (help >= 0 && !itsOwn) { out(actionHelp(action, run)); return 0; }
  if (itsOwn) rest[help] = '--help';
  let input;
  try { input = inputFromWords(action, rest, { cwd }); }
  catch (e) {
    if (!(e instanceof InputError)) throw e;
    say(`${run} ${action.command ?? `${action.plugin} ${action.name}`}: ${e.message}\n\n${actionHelp(action, run)}`);
    return 2;
  }
  let confirmed = named.rest.includes('--confirm');
  if ((action.effects === 'spend' || action.effects === 'send') && !confirmed && process.stdin.isTTY && process.stderr.isTTY) {
    const ask = createInterface({ input: process.stdin, output: process.stderr });
    confirmed = /^y(es)?$/i.test((await ask.question(`${action.title.en ?? action.id} ${action.effects === 'spend' ? 'costs money' : 'sends something out'}. Go ahead? [y/N] `)).trim());
    ask.close();
  }
  const answer = await runAction(action, input, { project, cwd, run, say, confirmed });
  /* a wrong command (no project, a word it does not take) is said on standard error; what it found, failed or not, on
     standard output, as the commands did */
  for (const line of answer.lines) (answer.usage ? say : out)(line);
  return answer.ok ? 0 : answer.usage ? 2 : 1;
}

/**
 * The lines the help gives the actions there are now that have a word of their own (`openfilm look`), each with what
 * it does, and how the others are run.
 * @param {string} run @param {{ cwd?: string, home?: string }} [o] @returns {Promise<string[]>}
 */
export async function actionUsage(run, { cwd = process.cwd(), home } = {}) {
  const table = await actionTable({ home, project: projectAround(cwd) });
  const own = table.filter((a) => a.command);
  /* as the kernel's own lines are laid out: the command and its words in 28 columns, then what it does */
  const words = (/** @type {import('./actions.mjs').Action} */ a) => a.args.map((f) => `[${f}]`).join(' ');
  return [
    ...own.map((a) => `  ${run} ${`${a.command} ${words(a)}`.padEnd(27)} ${(a.title.en ?? a.name).toLowerCase()} (the ${a.plugin}'s)`),
    `  ${run} ${'<plugin> <action> …'.padEnd(27)} what a plugin on does: \`${run} actions\` lists them all`,
  ];
}

/**
 * `openfilm actions`: every action there is now, by plugin, with its word and what it does.
 * @param {string} run @param {{ cwd?: string, home?: string }} [o] @returns {Promise<string[]>}
 */
export async function actionsList(run, { cwd = process.cwd(), home } = {}) {
  const table = await actionTable({ home, project: projectAround(cwd) });
  if (!table.length) return ['No plugin on does anything for others now: the person turns plugins on under Mine in Community.'];
  return table.map((a) => `  ${(a.command ? `${run} ${a.command}` : `${run} ${a.plugin} ${a.name}`).padEnd(28)} ${a.title.en ?? a.name}  [${a.effects}]`);
}
