import { enUS } from '../i18n/locales/en-US.ts';
import { baseName } from './step-file.ts';

// Only these two keys are saved in the transcript. Arguments, page content and error text stay out.
const { action: actions, reason: reasons } = enUS.browserStep;
export type BrowserAction = keyof typeof actions;
export type BrowserFailure = { action: BrowserAction; reason: keyof typeof reasons };

const actionOf = (word: string): BrowserAction => Object.hasOwn(actions, word) ? word as BrowserAction : 'other';

const isOpenFilm = (path: string) => /^openfilm(?:\.cmd)?$/i.test(baseName(path));

/** Agents may send argv, a quoted path to the app's CLI or a shell command. */
export function browserAction(command: string, argv: string[] | null): BrowserAction | undefined {
  if (argv?.[1] === 'browser' && isOpenFilm(argv[0]!)) return actionOf(argv[2] ?? 'tabs');
  const shell = /^(?:\S+[\\/])?(?:(?:ba|z)?sh\s+-l?c|(?:powershell|pwsh)(?:\.exe)?(?:\s+-\w+)*?\s+-(?:command|c))\s+(.+)$/is.exec(command);
  if (shell) command = shell[1]!.trim().replace(/^(['"])(.*)\1$/s, '$2');
  const match = /^(?:&\s+)?(?:"([^"]+)"|'([^']+)'|(\S+))\s+browser(?:\s+(\S+)|$)/.exec(command);
  if (!match || !isOpenFilm(match[1] ?? match[2] ?? match[3]!)) return;
  return actionOf(match[4] ?? 'tabs');
}

/** Also validate keys from saved projects before constructing a translation path. */
export function validBrowserFailure(value?: BrowserFailure): value is BrowserFailure {
  return typeof value?.action === 'string' && Object.hasOwn(actions, value.action)
    && typeof value.reason === 'string' && Object.hasOwn(reasons, value.reason);
}

/**
 * The browser plugin tags its own failures. In an "open && text" command the failed action
 * can be different from the first one. The CLI can also reject a call before the plugin runs.
 */
export function browserFailure(action: BrowserAction, output: string): BrowserFailure | undefined {
  // A preceding successful read can return arbitrary text that looks just like an error.
  const end = output.lastIndexOf('</web-page-');
  if (output.lastIndexOf('<web-page-') > end) return;
  if (end >= 0) output = output.slice(end);
  const tag = /^\[browser\.([a-z]+)\.([a-zA-Z]+)\]/gm;
  const last = Array.from(output.matchAll(tag)).at(-1);
  if (last) {
    const failure = { action: last[1], reason: last[2] } as BrowserFailure;
    if (validBrowserFailure(failure)) return failure;
  }
  const off = /\bbrowser(?: (\w+))?: the browser plugin is off\b/.exec(output);
  if (off) return { action: off[1] ? actionOf(off[1]) : action, reason: 'off' };
  const usage = /\bbrowser[. ](\w+): (?:it has no --|it takes no more words|--|Ambiguous |[\w.[\]]+: must |\w+ is not JSON)/.exec(output);
  if (usage) return { action: actionOf(usage[1]!), reason: 'invalid' };
  // Shell errors and agents running a copy of the command without tags.
  if (/command not found: openfilm|openfilm: (?:command )?not found|['"]openfilm['"] is not recognized/i.test(output)) return { action, reason: 'unavailable' };
  if (/There is no browser here/.test(output)) return { action, reason: 'noSession' };
  if (/The browser's door for this project is closed/.test(output)) return { action, reason: 'closed' };
  if (/The browser (?:could not be reached|did not answer)/.test(output)) return { action, reason: 'unreachable' };
  if (/Browser request timed out|The page did not answer|Command timed out after/.test(output)) return { action, reason: 'timeout' };
  if (/Command aborted|Browser request cancelled|Browser action stopped/.test(output)) return { action, reason: 'stopped' };
  if (/No tab is open in this project/.test(output)) return { action, reason: 'noTab' };
  if (/The person took this tab over/.test(output)) return { action, reason: 'held' };
  if (/There is no element .+ on the page now/.test(output)) return { action, reason: 'missing' };
  if (/The target \(.+\) is covered\./.test(output)) return { action, reason: 'covered' };
}
