// @ts-check
/**
 * The browser an export's pages are drawn in on a Mac with Apple silicon: the app's own, unseen
 * (openfilm/kernel/macos-pages). It is the engine they are previewed with, and hands each picture to the encoder on the
 * graphics chip. One draws the whole film, every tab of it a window there: beside the headless shell in one film, words of
 * some weights would change between two parts.
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { studioHomeDir } from 'openfilm/kernel/locations';
import { launchPages, pagesProgram } from 'openfilm/kernel/macos-pages';

/** One that fails on a computer every time would cost each export up to half a minute before the headless shell takes
 * over: after so many times one upon the other it is left alone for a day. */
const TIMES = 2, REST_MS = 24 * 3600_000;
const book = () => join(studioHomeDir(), 'cache', 'app-browser.json');
/** This very program: another version of it starts anew. @param {string} program */
const of = (program) => `${program} ${statSync(program).mtimeMs}`;

/** How often it failed of late, one time upon the other. @param {string} program */
export function failures(program) {
  try {
    const kept = JSON.parse(readFileSync(book(), 'utf8'));
    return kept.program === of(program) && Date.now() - kept.at < REST_MS ? Number(kept.times) : 0;
  } catch { return 0; }
}

/** @param {string} program @param {boolean} failed */
function note(program, failed) {
  const times = failures(program);
  if (!failed && !times) return;
  try {
    mkdirSync(dirname(book()), { recursive: true });
    if (failed) writeFileSync(book(), JSON.stringify({ program: of(program), times: times + 1, at: Date.now() }));
    else rmSync(book(), { force: true });
  } catch { /* the next export finds out for itself */ }
}

/**
 * One render's. Null where the headless shell draws it: without the app, on another system, and for what only that one
 * gives (alpha, several samples a frame, an editing project's pages in browsers it shares).
 * @param {{ [name: string]: any, signal?: AbortSignal }} opts render's
 */
export function appBrowser(opts) {
  const program = opts.browsers || opts.alpha || opts.blur || Number(opts.samples ?? 1) > 1 || opts.draftLayer || opts.draftVideo
    || opts.metal === false || opts.format?.copy || process.env.PLAYWRIGHT_LEGACY_SCREENSHOT ? null : pagesProgram();
  if (!program || failures(program) >= TIMES) return null;
  /** @type {Awaited<ReturnType<typeof launchPages>> | null} */
  let running = null;
  return {
    /** For a page, or a film with pages (`text`, the film's): one of footage and captions alone is drawn as ever, and one
     * that does not start leaves it to the headless shell. @param {string} [text] */
    async launch(text) {
      if (text !== undefined && !/<iframe\b/i.test(text)) return null;
      try { running = await launchPages(program, opts.signal); } catch (error) {
        if (opts.signal?.aborted) throw new Error('cancelled');
        if (!(/** @type {any} */ (error)?.failure)) note(program, true);
        console.error(`openfilm film render: ${error instanceof Error ? error.message : error}: drawn in the headless browser`);
        return null;
      }
      return running.share();
    },
    /** Another browser to the render's code: more windows of the same one. */
    share: () => running?.share() ?? null,
    /** Whether it draws this film. */
    get draws() { return !!running; },
    /** How many windows of this film it has room for, asked while the first is the only one. */
    room: async () => (running ? await running.room().catch(() => Infinity) : Infinity),
    /** Whether one of its windows should go. */
    get crowded() { return running?.crowded() ?? false; },
    /** Why it is of no more use, once it is. */
    get failed() { return running?.failed ?? null; },
    async close() {
      if (!running) return;
      const { failed } = running;
      if (!failed) note(program, false);
      else if (!failed.failure && !opts.signal?.aborted) note(program, true);
      await running.close();
      running = null;
    },
  };
}
