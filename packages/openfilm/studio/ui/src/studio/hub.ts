/**
 * What Studio's public module (studio/index, `openfilm/studio`) holds for the page outside the project's frame: the
 * app's commands and those who listen to them, what each workbench takes from others (its `add`, its commands, the
 * links it shows) with what was asked of it before it was there, the links opened, and the buttons workbenches put on
 * the top bar. The shell reads and
 * writes these too (shell/ProjectFrame, shell/top-bar), as the one page module they share.
 */
import type { StudioCommand } from '@/lib/host';
import { claimantOf, matchesPattern, parseLink } from '@/lib/links';
import { plainReference, type Reference } from '@/lib/references';
import type { OpeningTitle } from './opening-title';

/** Several told of a change, each until it stops listening. */
function listeners<T>() {
  const set = new Set<(value: T) => void>();
  return {
    add: (listener: (value: T) => void) => { set.add(listener); return () => { set.delete(listener); }; },
    tell: (value: T) => { for (const listener of [...set]) listener(value); },
  };
}

/* ── the app's commands (lib/host.ts StudioCommand) that are not the page's own ── */
const commands = listeners<StudioCommand>();
/** Listen to the app's commands that are not the page's own (a clip to select, a moment to show); returns the way to stop. */
export const onCommand = (listener: (command: StudioCommand) => void): (() => void) => commands.add(listener);
/** The shell's: a command of the app's, told to every listener. */
export const tellCommand = (command: StudioCommand): void => commands.tell(command);

/* ── what a workbench takes from others ── */

/**
 * What the shell asks of one workbench alone: what it kept of an example taken into the project (`take-example`: the
 * example by its id, which the workbench brings in itself, then shows). A thing of it to show is a link (`show`).
 */
export type WorkbenchCommand = StudioCommand | { type: 'take-example'; example: string };

interface AddOptions {
  fromCanvas?: boolean;
  show: boolean;
  /** Cut can add an editable opening line in the same undo step as a single video. */
  openingTitle?: OpeningTitle;
}

/** What a workbench lets others ask of it while it is in the page. Each is optional. */
export interface Workbench {
  /** Files of the project put into it, by their paths in the project's folder. `show`: it is shown after. */
  add?: (paths: readonly string[], options: AddOptions) => void;
  /** A command meant for it alone. */
  command?: (command: WorkbenchCommand) => void;
  /**
   * The files it shows, as patterns of paths in the project (lib/links matchesPattern: `film.html`, `boards/*.json`,
   * `**` + `/*.cube`): a link to one of them opens it (`open`). Remembered once said, so a link opens it while it is
   * not in the page.
   */
  opens?: readonly string[];
  /** Show what a link to one of its files names (`film.html#t=12.5`, `boards/main.json#<node>`); it is shown already. */
  show?: (link: string) => void;
  /**
   * What a link to one of its files names, as a reference for the app's chat (lib/references: its pill's words and
   * mark, its card, what the agent is told): for a link an agent writes in its reply, a pill kept in a conversation, a
   * link dragged into the chat. Null: it names nothing now. Without it, the chat draws a plain pill for the link.
   */
  describe?: (link: string) => Reference | null | Promise<Reference | null>;
  /**
   * Show one of its things, its pill pressed in the app's chat: true when it was shown so. A reference it does not show
   * so (false, or without `reveal`) is opened as its link; one without a link is given here alone.
   */
  reveal?: (reference: Reference) => boolean | void;
  /**
   * The app's chat points at one of its things, or at a thing of a file it shows (its pill under the pointer): light
   * it; null, light nothing.
   */
  hover?: (reference: Reference | null) => void;
  /**
   * Its things, and things of the files it shows, in the message being written in the app's chat (marked while they
   * are; empty: none), with each one's number there (its place among all the message's references, from 1: the
   * number the agent reads it by).
   */
  draft?: (references: readonly Reference[], numbers: readonly number[]) => void;
  /**
   * Where a reference of its own that asks for a `viewer` picture is on screen: the element the app takes the picture
   * of (`crop` is in the pixels of `stage`, that element's size), and how much around the crop to keep. Null: it is not
   * on screen now, and the reference goes without a picture. Overlays marked `data-capture-hide` step aside meanwhile.
   */
  frame?: (reference: Reference) => { element: Element; pad?: number } | null;
  /**
   * One of its references, finished as the message it is in is sent: what is worth fetching or measuring only then
   * (a long measurement, a file to bring), its facts written again with it. Without it, it is sent as it was given.
   */
  complete?: (reference: Reference) => Reference | Promise<Reference>;
  /**
   * The project's version history is opened, or is about to save a version or put the project's files back: stop
   * what plays, and write what is still waiting to be written. The history waits for the promise before it saves or
   * puts files back.
   */
  settle?: () => Promise<unknown> | void;
  /**
   * The project's files were put back as a version had them, here or in another window: forget what was kept of them
   * before (undo steps), and read them again.
   */
  restored?: () => void;
}

type Ask = { add: readonly string[]; options: AddOptions } | { command: WorkbenchCommand } | { link: string };
const provided = new Map<string, Workbench>();
/** What was asked of a workbench not there yet, in order: given to it once it is. */
const waiting = new Map<string, Ask[]>();

function give(workbench: Workbench, ask: Ask): void {
  if ('add' in ask) workbench.add?.(ask.add, ask.options);
  else if ('link' in ask) workbench.show?.(ask.link);
  else workbench.command?.(ask.command);
}

function ask(name: string, what: Ask): void {
  const workbench = provided.get(name);
  if (workbench) { give(workbench, what); return; }
  waiting.set(name, [...(waiting.get(name) ?? []), what]);
}

/**
 * Say what the workbench `name` takes from others while it is there (its plugin's workbench name: `edit`, `canvas`);
 * what was asked of it before is given to it now. Returns the way to take it back.
 */
export function provide(name: string, workbench: Workbench): () => void {
  provided.set(name, workbench);
  if (workbench.opens) claim(name, workbench.opens);
  const asked = waiting.get(name) ?? [];
  waiting.delete(name);
  for (const what of asked) give(workbench, what);
  /* the message being written may have pointed at its things before it was there */
  if (workbench.draft && drafted.length) draftReferences(drafted);
  takers.tell();
  return () => { if (provided.get(name) === workbench) { provided.delete(name); takers.tell(); } };
}

/* the workbenches in the page that take files (their `add`), told to the shell as they come and go */
const takersTold = listeners<void>();
let takersNow: ReadonlySet<string> = new Set();
const takers = {
  tell: () => {
    const next = new Set([...provided].flatMap(([name, workbench]) => (workbench.add ? [name] : [])));
    if (next.size === takersNow.size && [...next].every((name) => takersNow.has(name))) return;
    takersNow = next;
    takersTold.tell();
  },
};
/**
 * The shell's: the workbenches in the page that take files from others (`provide`'s `add`), the same set until one comes
 * or goes, and the way to be told when it does: the library's "+" puts files into the one shown, when it takes them
 * and the library is not its own (shell/library).
 */
export const fileTakers = {
  get: (): ReadonlySet<string> => takersNow,
  subscribe: (listener: () => void): (() => void) => takersTold.add(listener),
};

/** Put files of the project into the workbench `name` (its `add`); kept until it is there. */
export function addTo(name: string, paths: readonly string[], options: Partial<AddOptions> = {}): void {
  const { show, openingTitle, fromCanvas } = options;
  ask(name, { add: [...paths], options: { show: Boolean(show), ...(fromCanvas ? { fromCanvas } : {}), ...(openingTitle ? { openingTitle: { ...openingTitle } } : {}) } });
}

/** The shell's: a command meant for the workbench `name` alone; kept until it is there. */
export const commandTo = (name: string, command: WorkbenchCommand): void => ask(name, { command });

/** The shell's: another project is shown, and nothing asked of a workbench for the last one is given to it. */
export const forgetAsked = (): void => { waiting.clear(); toOpen.length = 0; };

/* ── links (lib/links): the files each workbench shows, and the links opened ── */

/** Where the files each workbench shows are kept in this browser, so a link opens one before it is in the page. */
const OPENS_KEY = 'openfilm.opens';
/**
 * What the workbenches' plugins say they show in their manifests (plugin.json `opens`), as Studio lists them: the shell
 * says it (declareOpens) once the plugins are read, so a link opens a workbench never in the page yet. What a workbench
 * says in the page (`provide`'s `opens`) is kept over it.
 */
let declared: ReadonlyArray<readonly [string, readonly string[]]> = [];
/** The shell's: the files each workbench's plugin says it shows, by workbench, OpenFilm's own first. */
export function declareOpens(pairs: ReadonlyArray<readonly [string, readonly string[]]>): void {
  const same = pairs.length === declared.length && pairs.every(([name, patterns], i) => declared[i]?.[0] === name && declared[i]?.[1].join('\n') === patterns.join('\n'));
  if (same) return;
  declared = pairs.map(([name, patterns]) => [name, [...patterns]] as const);
  opens = null;
}

function keptOpens(): Map<string, readonly string[]> {
  const map = new Map(declared);
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(OPENS_KEY) ?? 'null');
    if (raw && typeof raw === 'object') {
      for (const [name, patterns] of Object.entries(raw)) {
        if (Array.isArray(patterns) && patterns.every((p) => typeof p === 'string')) map.set(name, patterns as string[]);
      }
    }
  } catch { /* none kept, or no localStorage */ }
  return map;
}

let opens: ReadonlyMap<string, readonly string[]> | null = null;
/** The files each workbench shows, by its name, in the order they were first said (OpenFilm's own first). */
export const workbenchOpens = (): ReadonlyMap<string, readonly string[]> => (opens ??= keptOpens());

function claim(name: string, patterns: readonly string[]): void {
  const now = workbenchOpens();
  const was = now.get(name);
  if (was && was.length === patterns.length && was.every((p, i) => p === patterns[i])) return;
  opens = new Map(now).set(name, [...patterns]);
  try { localStorage.setItem(OPENS_KEY, JSON.stringify(Object.fromEntries(opens))); } catch { /* for this page only */ }
}

/** The shell's: show the link `link` in the workbench `name` (its `show`); kept until it is there. */
export const showIn = (name: string, link: string): void => ask(name, { link });

let opener: ((link: string) => void) | null = null;
/** Links opened while no project was shown: opened once one is. */
const toOpen: string[] = [];

/**
 * Send the person to what a link names: the workbench that shows its file is shown and shows it (a thing of it by its
 * id, a moment by `#t=`); a file no workbench shows is pointed out in the library.
 */
export function open(link: string): void {
  if (opener) opener(link); else toOpen.push(link);
}

/** The shell's: how links are opened while a project is shown; returns the way to stop. */
export function setOpener(next: (link: string) => void): () => void {
  opener = next;
  for (const link of toOpen.splice(0)) next(link);
  return () => { if (opener === next) opener = null; };
}

/* ── references (lib/references): what each workbench says of its things to the app's chat ── */

/** The workbench a reference is a thing of: its owner while that one is there, else the one that shows its link's file. */
function holderOf(reference: Pick<Reference, 'owner' | 'link'>): Workbench | null {
  const own = provided.get(reference.owner);
  if (own) return own;
  const read = reference.link ? parseLink(reference.link) : null;
  if (!read) return null;
  const name = claimantOf(read.path, workbenchOpens(), [...provided.keys()]);
  return name ? provided.get(name) ?? null : null;
}

/** The shell's: the name of the workbench a reference is a thing of (its own, else the one that shows its file); null: none here. */
export function holderNameOf(reference: Pick<Reference, 'owner' | 'link'>): string | null {
  const holder = holderOf(reference);
  if (!holder) return null;
  for (const [name, workbench] of provided) if (workbench === holder) return name;
  return null;
}

/**
 * The shell's: the reference each link names, as the workbench that shows its file describes it (its `describe`);
 * a link no workbench there describes is a plain one (lib/references plainReference); null for what is not a link to
 * the project.
 */
export async function describeLinks(links: readonly string[]): Promise<Array<Reference | null>> {
  return Promise.all(links.map(async (link) => {
    const read = parseLink(link);
    if (!read) return null;
    const name = claimantOf(read.path, workbenchOpens(), [...provided.keys()]);
    const described = name ? await Promise.resolve(provided.get(name)?.describe?.(link) ?? null).catch(() => null) : null;
    return described ?? plainReference(link);
  }));
}

/**
 * The workbenches a reference is a thing of, for the chat's pointing (hover, draft): its owner while that one is there,
 * and each that shows its link's file.
 */
function holdersOf(reference: Pick<Reference, 'owner' | 'link'>): Workbench[] {
  const out = new Set<Workbench>();
  const own = provided.get(reference.owner);
  if (own) out.add(own);
  const read = reference.link ? parseLink(reference.link) : null;
  if (read) {
    for (const [name, patterns] of workbenchOpens()) {
      const workbench = provided.get(name);
      if (workbench && patterns.some((pattern) => matchesPattern(pattern, read.path))) out.add(workbench);
    }
  }
  return [...out];
}

/** The shell's: a reference of a plugin's shown (its workbench's `reveal`, else its link opened). */
export function revealReference(reference: Reference): void {
  const holder = holderOf(reference);
  const link = reference.link && parseLink(reference.link) ? reference.link : null;
  if (link) {
    if (holder?.reveal?.(reference) === true) return;
    open(link);
    return;
  }
  holder?.reveal?.(reference);
}

let hovered: Workbench[] = [];
/** The shell's: the chat's pill under the pointer lit by the workbenches it is a thing of (null: none). */
export function hoverReference(reference: Reference | null): void {
  const holders = reference ? holdersOf(reference) : [];
  for (const was of hovered) if (!holders.includes(was)) was.hover?.(null);
  hovered = holders;
  for (const holder of holders) holder.hover?.(reference);
}

let drafted: readonly Reference[] = [];
/** The shell's: the references of the message being written, in order, each workbench told of those that are its things. */
export function draftReferences(references: readonly Reference[]): void {
  drafted = references;
  const byHolder = new Map<Workbench, { references: Reference[]; numbers: number[] }>();
  references.forEach((reference, i) => {
    for (const holder of holdersOf(reference)) {
      const mine = byHolder.get(holder) ?? { references: [], numbers: [] };
      mine.references.push(reference);
      mine.numbers.push(i + 1);
      byHolder.set(holder, mine);
    }
  });
  for (const workbench of provided.values()) {
    const mine = byHolder.get(workbench);
    workbench.draft?.(mine?.references ?? [], mine?.numbers ?? []);
  }
}

/** The shell's: a reference of a message about to be sent, finished by its workbench (its `complete`), else as it is. */
export async function completeReference(reference: Reference): Promise<Reference> {
  const complete = holderOf(reference)?.complete;
  if (!complete) return reference;
  try {
    const done = await complete(reference);
    return done && typeof done.facts === 'string' && done.id === reference.id ? done : reference;
  } catch { return reference; }
}

/** The shell's: where a reference's `viewer` picture is taken from, as its workbench says (null: not on screen). */
export function frameOf(reference: Reference): { element: Element; pad: number } | null {
  const frame = holderOf(reference)?.frame?.(reference);
  return frame ? { element: frame.element, pad: Math.max(0, frame.pad ?? 0) } : null;
}

/** The shell's: every workbench there settled (its `settle`) before the version history saves or puts files back. */
export const settleWorkbenches = async (): Promise<void> => {
  await Promise.all([...provided.values()].map((workbench) => workbench.settle?.()));
};

/** The shell's: every workbench there told that the project's files were put back as a version had them. */
export const tellRestored = (): void => { for (const workbench of [...provided.values()]) workbench.restored?.(); };
/**
 * The shell's: files in Studio's folder put back (an agent's turn undone, its plugins' state with it): each workbench
 * in the page that shows one of them (its `opens`) is told, as for a version put back.
 */
export const tellRestoredOf = (paths: readonly string[]): void => {
  const claims = workbenchOpens();
  for (const [name, workbench] of [...provided]) {
    const patterns = claims.get(name) ?? [];
    if (paths.some((path) => patterns.some((pattern) => matchesPattern(pattern, path)))) workbench.restored?.();
  }
};

/* ── the top bar's buttons of the workbenches ── */

/**
 * A button a workbench puts on the top bar, drawn by the shell as its own are: an icon (`icon`, a name as a plugin's
 * openfilm.json gives one, or `export`, `close`) or a few words (`text`), with `label` as its tooltip and accessible
 * name. `primary`: the one thing to do there, drawn filled.
 */
export interface TopBarTool {
  id: string;
  label: string;
  icon?: string;
  text?: string;
  primary?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

let tools: ReadonlyMap<string, readonly TopBarTool[]> = new Map();
/**
 * More of how an editor is used, drawn by the editor itself into its help (the dialog the editor menu's "?" and the
 * ? key open): `draw(into)` fills the element given and returns the way to take it out again.
 */
export type EditorHelp = (into: HTMLElement) => () => void;
let helps: ReadonlyMap<string, EditorHelp> = new Map();
const helpsChanged = listeners<void>();
/** The editors' own help, by the editor's name. */
export const editorHelps = {
  get: () => helps,
  subscribe: (listener: () => void) => helpsChanged.add(listener),
  set: (editor: string, draw: EditorHelp | null) => {
    const map = new Map(helps);
    if (draw) map.set(editor, draw); else if (!map.delete(editor)) return;
    helps = map;
    helpsChanged.tell();
  },
};

const toolsChanged = listeners<void>();
/** The buttons on the top bar, by who put them there, in the order they were first put. */
export const topBarTools = {
  get: () => tools,
  subscribe: (listener: () => void) => toolsChanged.add(listener),
  /** `owner`'s buttons put on the top bar in place of the ones it put before (none, or null: taken off). */
  set: (owner: string, next: readonly TopBarTool[] | null) => {
    const map = new Map(tools);
    if (next?.length) map.set(owner, [...next]); else if (!map.delete(owner)) return;
    tools = map;
    toolsChanged.tell();
  },
};
