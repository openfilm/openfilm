// @ts-check
/**
 * Plugins' actions as commands (src/actions.mjs): `openfilm <plugin> <action> …`, or `openfilm <plugin> …` (its
 * default action). Its words are its input (actionHelp says which); `--help` says what it does and takes.
 * Manual terminal calls that spend or send require confirmation. Progress goes to standard error, the answer to standard
 * output; its exit status is 0 done, 1 it failed, 2 a wrong command or no project.
 */
import { createInterface } from 'node:readline/promises';
import { actionHelp, actionNamed, actionTable, externalAction, InputError, inputFromWords, runAction, tellWritten } from './actions.mjs';
import { projectAround } from './project-folder.mjs';
import { whereNow } from './system-prompt.mjs';
import { keptNote } from '../studio/client.mjs';

/** The actions an agent here has: in the app, none of those only a terminal's (an action's `where`). One only the app's agents have says so itself. */
const here = (/** @type {import('./actions.mjs').Action[]} */ table) => (whereNow() === 'app' ? table.filter((a) => a.where !== 'terminal') : table);

/**
 * Run the action `words` name. Null: they name none (no plugin on has it).
 * @param {string[]} words @param {string} run how `openfilm` is typed here
 * @param {{ cwd?: string, home?: string, out?: (line: string) => void, say?: (line: string) => void }} [o]
 * @returns {Promise<number | null>}
 */
export async function runActionCommand(words, run, { cwd = process.cwd(), home, out = (line) => console.log(line), say = (line) => console.error(line) } = {}) {
  const project = projectAround(cwd);
  const all = await actionTable({ home, project });
  const table = here(all);
  const named = actionNamed(table, words);
  /* one only a terminal has, asked for in the app (else the plugin's default would take its name as a word) */
  const terminals = table === all ? null : actionNamed(all, words);
  if (terminals && 'action' in terminals && terminals.action.where === 'terminal') {
    say(`${run} ${terminals.action.plugin} ${terminals.action.name}: not in the app. The person does it in Studio themselves: tell them so, and make nothing in its place.`);
    return 1;
  }
  if (!named) {
    /* one of OpenFilm's own plugins' that is off (or a library's no plugin on needs): said, and how to have it */
    const { PLUGINS } = await import('./plugins.mjs');
    const off = actionNamed(PLUGINS.flatMap((p) => p.actions ?? []), words);
    if (!off) return null;
    const plugin = PLUGINS.find((p) => p.id === ('action' in off ? off.action.plugin : off.plugin));
    /* as it was asked for: `film look`, or `film` */
    const said = words.slice(0, 'action' in off && words[1] === off.action.name ? 2 : 1).join(' ');
    say(plugin?.library
      ? `${run} ${said}: it is the ${plugin.id} library's, and no plugin on uses it now: the person turns one on under Mine in Community (Cut, for one), the button beside the chat's "+".`
      : `${run} ${said}: the ${plugin?.id} plugin is off. Ask the person to enable it under Mine in Community (beside the chat's "+"). Do not retry or seek another interface until enabled.`);
    return 1;
  }
  /* `openfilm <plugin> --help`: the plugin's actions, its default's too (whose own help is `<plugin> <name> --help`) */
  const helpFirst = words[1] === '--help' || words[1] === '-h';
  if ('plugin' in named || helpFirst) {
    const plugin = 'plugin' in named ? named.plugin : named.action.plugin;
    const actions = 'plugin' in named ? named.actions : table.filter((a) => a.plugin === plugin);
    const help = helpFirst || words.includes('--help') || words.includes('-h');
    const fallback = actions.find((a) => a.default);
    (help ? out : say)([`${run} ${plugin} <action> …`, '', ...actions.map((a) => `  ${a.name.padEnd(12)} ${a.title.en ?? a.name}${a === fallback ? `  (\`${run} ${plugin}\` alone)` : ''}`),
      '', `  \`${run} ${plugin} <action> --help\` says what one does and takes.`].join('\n'));
    return help ? 0 : 2;
  }
  const { action } = named;
  const rest = named.rest.filter((w) => w !== '--confirm');
  const help = rest.findIndex((w) => w === '--help' || w === '-h');
  /* after a word, an action that takes options of its own (an open input) answers `--help` itself, for what the word
     names (`openfilm media get image --help`: the image's options); else it is the action's own help */
  const itsOwn = help > 0 && action.input.additionalProperties !== false && action.input.additionalProperties !== undefined
    && rest.slice(0, help).some((w) => !w.startsWith('-'));
  if (help >= 0 && !itsOwn) { out(actionHelp(action, run)); return 0; }
  if (itsOwn) rest[help] = '--help';
  let input;
  try { input = inputFromWords(action, rest, { cwd }); }
  catch (e) {
    if (!(e instanceof InputError)) throw e;
    say(`${run} ${action.plugin} ${action.name}: ${e.message}\n\n${actionHelp(action, run)}`);
    return 2;
  }
  let confirmed = named.rest.includes('--confirm');
  if (externalAction(action) && whereNow() === 'terminal' && !confirmed && process.stdin.isTTY && process.stderr.isTTY) {
    const ask = createInterface({ input: process.stdin, output: process.stderr });
    confirmed = /^y(es)?$/i.test((await ask.question(`${action.title.en ?? action.id} ${action.effects === 'spend' ? 'costs money' : 'sends something out'}. Go ahead? [y/N] `)).trim());
    ask.close();
  }
  const answer = await runAction(action, input, { project, cwd, run, say, confirmed });
  /* what it wrote is its agent's conversation's, told to Studio's turn journal */
  await tellWritten(answer, project);
  /* a wrong command (no project, a word it does not take) is said on standard error; what it found, failed or not, on
     standard output, as the commands did */
  for (const line of answer.lines) (answer.usage ? say : out)(line);
  /* The host adds edit notices to tool results itself. Standalone Cut commands deliver them here. */
  if (action.plugin === 'cut' && action.name.startsWith('color-')) {
    try {
      const note = await keptNote(project || cwd);
      if (note && note.line) { out(note.line); await note.said(); }
    } catch { /* best-effort note: never turn a finished color action into a failure */ }
  }
  return answer.ok ? 0 : answer.usage ? 2 : 1;
}

/**
 * The lines the help gives the plugins on that do something: each as `openfilm <plugin> <action>`, with its actions'
 * names, and how one is asked what it does.
 * @param {string} run @param {{ cwd?: string, home?: string }} [o] @returns {Promise<string[]>}
 */
export async function actionUsage(run, { cwd = process.cwd(), home } = {}) {
  const table = here(await actionTable({ home, project: projectAround(cwd) }));
  const plugins = [...new Set(table.map((a) => a.plugin))];
  /* as the kernel's own lines are laid out: the command and its words in 36 columns, then what it does */
  return [
    ...plugins.map((p) => `  ${`${run} ${p} <action> …`.padEnd(36)} ${table.filter((a) => a.plugin === p).map((a) => a.name).join(', ')}`),
    ...(plugins.length ? [`  ${`${run} <plugin> <action> --help`.padEnd(36)} what an action does and takes; \`${run} actions\` lists them all`] : []),
  ];
}

/**
 * `openfilm actions`: every action there is now, by plugin, with its word and what it does.
 * @param {string} run @param {{ cwd?: string, home?: string }} [o] @returns {Promise<string[]>}
 */
export async function actionsList(run, { cwd = process.cwd(), home } = {}) {
  const table = here(await actionTable({ home, project: projectAround(cwd) }));
  if (!table.length) return ['No plugin on does anything for others now: the person turns plugins on under Mine in Community.'];
  return table.map((a) => `  ${`${run} ${a.plugin} ${a.name}`.padEnd(28)} ${a.title.en ?? a.name}  [${a.effects}]`);
}
