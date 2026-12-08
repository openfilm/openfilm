/**
 * A project's parts that the window switches between as tabs: a film's timelines, listed by the plugin that draws
 * them (setPartTabs). This module records which parts there are, which one is in front, and what an agent's turns are
 * doing to them. Studio's editor and the app's chat read the same record (partTabs), so the two always agree
 * (River, 2026-12-04: how the timeline the AI works on and the one the person switches to go together).
 *
 *   · Each conversation works on one part (`held`), whatever the person looks at: looking is not asking (River,
 *     2026-12-04: the person may browse other timelines while it changes one). It is the project's own (the first tab)
 *     until the person sets another (holdPart, a tab's "Edit this one"), and only that moves it: not a tab clicked, not
 *     a part referenced with @ (only referenced), not a part its turn writes or makes, not one the person makes, and not
 *     while its turn runs (River, 2026-12-08: "the only way to change the timeline the agent picked is Change this one"). A message is for it. The tabs
 *     always say where the chat's conversation is (setPartAim, told by the chat with that agent), not the composer
 *     (River, 2026-12-04: mark the timeline the agent is on in its tab, not in the chat, plain at a glance): `aim`
 *     'held'. Kept on this computer, by project.
 *   · Who writes a part is taken from facts, not from the agent's word: Studio's journal of who wrote what
 *     (studio/server turn-journal.mjs) tells each write of a turn's (`writes`), so with two conversations at once
 *     each part shows the one writing it (`writers`, the conversation's agent and title, told by the chat with
 *     setRunningTurns). Until a turn writes a part, it is shown on the parts its message was for (`parts`, else the
 *     one in front as it began). Once that turn ends, a part it wrote that is not in front shows `changed` (which
 *     turn, when) until it is shown.
 *   · The view follows the agent only while the person waits. A part a turn of the chat's conversation made (one
 *     Studio says it wrote) is shown when that turn ends, but only if the person has not switched away since it
 *     began; another conversation's turn, or a part the person made meanwhile, never moves the view. Otherwise the
 *     part keeps its mark.
 *   · The project opens on the part shown last (its first page in this window, opened on the project's own).
 *   · A tab asks the chat (askChat): take back a turn's changes, show its conversation, name the part in the message
 *     being written. The chat answers while it is there (answerPartTabs); `chat` says whether it is.
 *
 * The plugin gives its own words (`words`): the kernel knows no timelines. Studio's page connects the project's file
 * events and its toast (connectPartTabs), so the app's shell and chat can read this module without the rest of Studio.
 */
import * as React from 'react';
import { showProjectHere } from './navigate.ts';
import { studioHost } from './host.ts';

/** One part as its tab shows it: its project id, its name, and its main file named from the project's own folder. */
export interface PartTab {
  id: string;
  label: string;
  file: string;
}

/** The plugin's words for its parts. `{name}` and `{from}` stand for parts' names. */
export interface PartTabWords {
  /** what they are, as a group: "Timelines" */
  group: string;
  /** all of them at once: "All timelines" */
  all: string;
  /** a part a turn made, now shown: "This is the new {name}; {from} is unchanged" */
  madeNew: string;
  /** back to the part shown before: "Back to {from}" */
  back: string;
}

/** What a turn is doing to a part: being written now, or written and not seen since. */
export type PartTabState = 'writing' | 'unseen';

/** An agent's mark as the chat draws it: an SVG's paths, drawn in the text's color. */
export interface PartAgentMark {
  viewBox: string;
  paths: ReadonlyArray<{ d: string; opacity?: number }>;
  evenOdd?: boolean;
}

/** A turn of an agent's in the project, as the chat says it: its conversation, the agent, when it began. */
export interface PartTurn {
  turn: string;
  /** its conversation: id and title */
  conversation: string;
  title: string;
  /** the agent's name and mark (none: the app's own) */
  agent: string;
  mark?: PartAgentMark;
  /** when it began (ms since 1970) */
  at: number;
  /** the parts its message was for (ids); none: the one in front as it began */
  parts?: readonly string[];
}

/** Whose the aim is: the conversation shown in the chat and its agent (name and mark; no mark: the app's own). */
export interface PartAimBy {
  conversation: string;
  agent: string;
  mark?: PartAgentMark;
}

/** Where the chat's conversation is: a part it holds (the project's own while it holds none). */
export type PartAim = 'held';

export interface PartTabShown extends PartTab {
  state?: PartTabState;
  /** the turns writing it now, one for each conversation */
  writers?: readonly PartTurn[];
  /** the turn that changed it last, ended, not shown since */
  /* `latest`: no later turn of its conversation began here since, so it can still be undone (only the last turn is) */
  changed?: { turn: PartTurn; at: number; latest: boolean };
  /** the chat's conversation is at it (its agent: `aimBy`) */
  aim?: PartAim;
}

export interface PartTabsShown {
  /** the project the parts are of (the chat's project): its own id */
  owner: string;
  /** the part in front */
  shown: string;
  tabs: readonly PartTabShown[];
  words: PartTabWords;
  /** an agent's turn runs in the project */
  working: boolean;
  /** the chat takes what a tab asks of it (askChat) */
  chat: boolean;
  /** the agent the tabs' `aim` is of, while there is one */
  aimBy?: PartAimBy;
}

/** What a tab asks the chat: take back a turn's changes, show its conversation, or name a part in the message. */
export type PartTabsAsk = { kind: 'undo' | 'open'; turn: string; conversation: string } | { kind: 'mention'; part: string };

interface Given { owner: string; shown: string; tabs: readonly PartTab[]; words: PartTabWords; by: object }
interface Start { owner: string; shown: string; ids: ReadonlySet<string>; moved: boolean }

/** How long after a turn ends a part it made may still arrive in the list, to be shown (the list is read after). */
const FOLLOW_MS = 5000;
/** The most file paths kept for one project while turns run. */
const PATHS_MAX = 2000;
const lastKey = (owner: string) => `openfilm.partTabs.last:${owner}`;

/** One write of a turn's, as Studio's journal tells it: the file, in the project's folder, and who wrote it. */
export interface PartWrite { path: string; turns: readonly string[] }

/** What Studio's page gives this module: the turns' writes in a project, and its toast. */
export interface PartTabsIo {
  /** each write of a turn's in the project (Studio's `writes` event) */
  watch(owner: string, wrote: (writes: readonly PartWrite[]) => void): () => void;
  say(text: string, action: { label: string; run: () => void }): void;
  /** show a part (lib/navigate showProjectHere unless given: a test's) */
  show?(id: string): Promise<void>;
}
let io: PartTabsIo | null = null;

let given: Given | null = null;
let snapshot: PartTabsShown | null = null;
const told = new Set<() => void>();
/* the turns running in each project, and what each found as it began */
const running = new Map<string, ReadonlyMap<string, PartTurn>>();
const starts = new Map<string, Start>();
/* the files of each project each running turn wrote; those written by turns that ended, not seen since (by whom) */
const written = new Map<string, Map<string, Set<string>>>();
const unseen = new Map<string, Map<string, { turn: PartTurn; at: number }>>();
/* turns that ended a moment ago, for a write told late */
const ended = new Map<string, PartTurn>();
/* by project, each conversation's turn begun last here */
const lastTurn = new Map<string, Map<string, string>>();
const ENDED_MAX = 200;
const watching = new Map<string, () => void>();
/* where the chat's agent is: the project, whose */
interface Aim { owner: string; by: PartAimBy }
let aim: Aim | null = null;
/* each project's parts as last listed (a write's file told by its part), and the parts each of its conversations
   holds (with those it held before: a part it made and was taken back leaves it where it was), kept on this computer */
const known = new Map<string, readonly PartTab[]>();
interface Held { parts: readonly string[]; before?: readonly string[] }
const holds = new Map<string, Map<string, Held>>();
const HELD_MAX = 200;
const heldKey = (owner: string) => `openfilm.partTabs.held:${owner}`;
/* the chat, while it takes what the tabs ask */
let answer: ((ask: PartTabsAsk) => void) | null = null;
/* the projects whose parts this window has shown (the first one opens on the part shown last) */
const opened = new Set<string>();
/* a turn ended whose new part may not be listed yet: the files it wrote (told late too), so a part made meanwhile by
   someone else (the person's copy of a timeline) is never taken for its */
let follow: { start: Start; until: number; turn: string; files: Set<string> } | null = null;

function recompute(): void {
  if (!given) snapshot = null;
  else {
    const { owner, shown, tabs, words } = given;
    const turns = running.get(owner);
    const now = written.get(owner);
    const later = unseen.get(owner);
    const aimed = aim?.owner === owner ? aim : null;
    const aimAt = new Map<string, PartAim>();
    const ids = new Set(tabs.map((tab) => tab.id));
    if (aimed) {
      const held = heldParts(owner, aimed.by.conversation, ids);
      for (const id of held.length ? held : firstPart(owner, tabs)) aimAt.set(id, 'held');
    }
    /* each turn's parts: those it wrote, else those its message was for, else where its conversation is */
    const files = new Set(tabs.map((tab) => tab.file));
    const doing = [...turns?.values() ?? []].map((turn) => {
      const wrote = now?.get(turn.turn);
      if (wrote && [...wrote].some((path) => files.has(path))) return { turn, on: (tab: PartTab) => wrote.has(tab.file) };
      const held = turn.parts?.length ? [] : heldParts(owner, turn.conversation, ids);
      const meant = new Set(turn.parts?.length ? turn.parts : held.length ? held : firstPart(owner, tabs));
      return { turn, on: (tab: PartTab) => meant.has(tab.id) };
    });
    snapshot = {
      owner, shown, words, working: (turns?.size ?? 0) > 0, chat: answer !== null, ...(aimed ? { aimBy: aimed.by } : {}),
      tabs: tabs.map((tab) => {
        /* one for each conversation, in the order they began */
        const by = new Map<string, PartTurn>();
        for (const { turn, on } of doing) if (on(tab) && !by.has(turn.conversation)) by.set(turn.conversation, turn);
        const writers = [...by.values()].sort((a, b) => a.at - b.at);
        const mark = tab.id !== shown ? later?.get(tab.file) : undefined;
        const changed = mark ? { ...mark, latest: (lastTurn.get(owner)?.get(mark.turn.conversation) ?? mark.turn.turn) === mark.turn.turn } : undefined;
        const at = aimAt.get(tab.id);
        const state: PartTabState | null = writers.length ? 'writing' : changed ? 'unseen' : null;
        if (!state && !at) return tab;
        return {
          ...tab, ...(state ? { state } : {}), ...(writers.length ? { writers } : {}),
          ...(!writers.length && changed ? { changed } : {}), ...(at ? { aim: at } : {}),
        };
      }),
    };
  }
  for (const listener of [...told]) listener();
}

/** The parts of the project `owner` as last listed (null: none listed yet). */
export function listedParts(owner: string): readonly string[] | null {
  const tabs = known.get(owner);
  return tabs ? tabs.map((tab) => tab.id) : null;
}

/** The project whose part `id` is, as listed here (null: none listed has it, or it is a project's own). */
export function ownerOfPart(id: string): string | null {
  for (const [owner, tabs] of known) if (owner !== id && tabs.some((tab) => tab.id === id)) return owner;
  return null;
}

/* where a conversation that holds none is: the project's own (the first tab) */
const firstPart = (owner: string, tabs: readonly PartTab[]): string[] => {
  const first = tabs.find((tab) => tab.id === owner) ?? tabs[0];
  return first ? [first.id] : [];
};

export const partTabs = {
  get: (): PartTabsShown | null => snapshot,
  subscribe(listener: () => void): () => void {
    told.add(listener);
    return () => { told.delete(listener); };
  },
};

export function usePartTabs(): PartTabsShown | null {
  return React.useSyncExternalStore(partTabs.subscribe, partTabs.get, partTabs.get);
}

/** Show a part of the project in front (its tab clicked, a chat's line pointing at it). */
export function showPart(id: string): void {
  void show(id);
}
const show = (id: string): Promise<void> => (io?.show ?? showProjectHere)(id);

function readLast(owner: string): string | null {
  try { return localStorage.getItem(lastKey(owner)); } catch { return null; }
}
function keepLast(owner: string, shown: string): void {
  try { localStorage.setItem(lastKey(owner), shown); } catch { /* not kept: the project opens on its own */ }
}

/* a part made by a turn shown, said in the toast with the way back */
function tryFollow(): void {
  if (!follow || !given) return;
  if (Date.now() > follow.until) { follow = null; return; }
  const { start } = follow;
  if (given.owner !== start.owner) return;
  if (start.moved || given.shown !== start.shown) { follow = null; return; }
  const made = given.tabs.filter((tab) => !start.ids.has(tab.id) && follow!.files.has(tab.file));
  if (!made.length) return;
  follow = null;
  const to = made[made.length - 1]!;
  const from = given.tabs.find((tab) => tab.id === start.shown);
  void show(to.id).then(() => {
    if (!from) return;
    const { words } = given ?? { words: null };
    if (!words) return;
    const text = words.madeNew.replaceAll('{name}', to.label).replaceAll('{from}', from.label);
    io?.say(text, { label: words.back.replaceAll('{from}', from.label), run: () => showPart(from.id) });
  });
}

function watch(owner: string): void {
  if (watching.has(owner) || !io) return;
  watching.set(owner, io.watch(owner, (writes) => {
    const turns = running.get(owner);
    const byTurn = written.get(owner) ?? new Map<string, Set<string>>();
    let any = false;
    for (const { path, turns: who } of writes) {
      for (const turn of who) {
        if (turns?.has(turn)) {
          const paths = byTurn.get(turn) ?? new Set<string>();
          if (paths.size < PATHS_MAX) paths.add(path);
          byTurn.set(turn, paths);
          any = true;
        } else {
          /* told after the chat said it ended: changed, unless in front */
          const it = ended.get(turn);
          if (it && markChanged(owner, path, it)) any = true;
          if (follow?.turn === turn) { follow.files.add(path); any = true; }
        }
      }
    }
    if (byTurn.size) written.set(owner, byTurn);
    if (any) { tryFollow(); recompute(); }
  }));
}

/** A part's file a turn that ended wrote: marked until shown, unless it is the one in front. */
function markChanged(owner: string, path: string, turn: PartTurn): boolean {
  const seen = given?.owner === owner ? given.tabs.find((tab) => tab.id === given!.shown)?.file : undefined;
  if (path === seen) return false;
  const marks = unseen.get(owner) ?? new Map<string, { turn: PartTurn; at: number }>();
  if (marks.size >= PATHS_MAX && !marks.has(path)) return false;
  marks.set(path, { turn, at: Date.now() });
  unseen.set(owner, marks);
  return true;
}

function heldOf(owner: string): Map<string, Held> {
  let mine = holds.get(owner);
  if (mine) return mine;
  mine = new Map();
  try {
    const kept = JSON.parse(localStorage.getItem(heldKey(owner)) ?? '{}') as Record<string, Held>;
    for (const [conversation, held] of Object.entries(kept)) {
      if (Array.isArray(held?.parts)) mine.set(conversation, { parts: held.parts.filter((id) => typeof id === 'string'), ...(Array.isArray(held.before) ? { before: held.before } : {}) });
    }
  } catch { /* none kept: each conversation holds what it is for from its next message */ }
  holds.set(owner, mine);
  return mine;
}
function keepHeld(owner: string): void {
  try { localStorage.setItem(heldKey(owner), JSON.stringify(Object.fromEntries(heldOf(owner)))); } catch { /* kept for this window only */ }
}
const sameParts = (a: readonly string[] | undefined, b: readonly string[]) => Boolean(a) && a!.length === b.length && a!.every((id) => b.includes(id));
/** A conversation holds these parts from now on (those it held before kept, unless the same). */
function hold(owner: string, conversation: string, given: readonly string[]): boolean {
  if (!given.length) return false;
  /* one: a conversation's mark is on one timeline at a time (River, 2026-12-08: "for one conversation the icon appears on only one timeline"),
     the last of those given (written last) */
  const parts = given.slice(-1);
  const mine = heldOf(owner);
  const was = mine.get(conversation);
  if (sameParts(was?.parts, parts)) return false;
  mine.delete(conversation);
  mine.set(conversation, { parts: [...parts], ...(was ? { before: was.parts } : {}) });
  if (mine.size > HELD_MAX) mine.delete(mine.keys().next().value!);
  keepHeld(owner);
  return true;
}
/**
 * The conversation `conversation` works on `id` from now on, as the person set it (a tab's menu): only this moves it
 * besides what its turns write and its messages name; showing a part never does.
 */
export function holdPart(owner: string, conversation: string, id: string): void {
  /* not while its turn runs: what it is changing stays where it is until it ends (River, 2026-12-08) */
  if ([...(running.get(owner)?.values() ?? [])].some((turn) => turn.conversation === conversation)) return;
  if (hold(owner, conversation, [id])) recompute();
}

/* another window of the app set where a conversation is (holdPart there): read again */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    const owner = event.key?.startsWith(heldKey('')) ? event.key.slice(heldKey('').length) : null;
    if (!owner || !holds.has(owner)) return;
    holds.delete(owner);
    recompute();
  });
}

/** The part a conversation holds if still there, else the one it held before if that is (one at most: kept ones of an
    earlier OpenFilm may name several, the last counts). */
function heldParts(owner: string, conversation: string, ids: ReadonlySet<string>): string[] {
  const held = heldOf(owner).get(conversation);
  const now = held?.parts.filter((id) => ids.has(id)) ?? [];
  return (now.length ? now : held?.before?.filter((id) => ids.has(id)) ?? []).slice(-1);
}

/**
 * Two parts' films swapped folders (a part made the project's own): what each conversation holds and the marks go with
 * the films.
 */
export function partsSwapped(owner: string, a: string, b: string): void {
  const swap = (id: string) => (id === a ? b : id === b ? a : id);
  const mine = heldOf(owner);
  for (const [conversation, held] of mine) mine.set(conversation, { parts: held.parts.map(swap), ...(held.before ? { before: held.before.map(swap) } : {}) });
  keepHeld(owner);
  const tabs = known.get(owner) ?? [];
  const fa = tabs.find((tab) => tab.id === a)?.file;
  const fb = tabs.find((tab) => tab.id === b)?.file;
  const marks = unseen.get(owner);
  if (marks && fa && fb) {
    const ma = marks.get(fa);
    const mb = marks.get(fb);
    marks.delete(fa); marks.delete(fb);
    if (ma) marks.set(fb, ma);
    if (mb) marks.set(fa, mb);
  }
  recompute();
}

/** Studio's page gives what this module watches and says with (studio/index); the projects working now watched. */
export function connectPartTabs(next: PartTabsIo): void {
  io = next;
  for (const owner of running.keys()) watch(owner);
}

/**
 * The parts of the project in front, from the page in front (`by`: whose they are, so a page going away clears only
 * what it said); null: that page lists none now.
 */
export function setPartTabs(next: { owner: string; shown: string; tabs: readonly PartTab[]; words: PartTabWords } | null, by: object): void {
  if (!next) {
    if (given?.by === by) { given = null; recompute(); }
    return;
  }
  const switched = given !== null && given.owner === next.owner && given.shown !== next.shown;
  given = { ...next, by };
  known.set(next.owner, next.tabs);
  if (switched) {
    for (const start of starts.values()) if (start.owner === next.owner) start.moved = true;
    if (follow?.start.owner === next.owner) follow.start.moved = true;
  }
  const own = next.tabs.find((tab) => tab.id === next.shown);
  if (own) unseen.get(next.owner)?.delete(own.file);
  /* the project opened on its own, its first page here: on the part shown last, if it is still one of them. Beside the
     app's chat each conversation has its own (lib/workbench-start useConversationPage) */
  const first = !opened.has(next.owner);
  opened.add(next.owner);
  const last = first && next.shown === next.owner && !studioHost?.conversations ? readLast(next.owner) : null;
  if (last && last !== next.shown && next.tabs.some((tab) => tab.id === last)) queueMicrotask(() => showPart(last));
  else if (own) keepLast(next.owner, next.shown);
  tryFollow();
  recompute();
}

/**
 * The agent's turns running in a project now (the app's chat says so as they start and end): the parts Studio says
 * each writes are marked with it.
 */
export function setRunningTurns(owner: string, turns: readonly PartTurn[]): void {
  const was = running.get(owner) ?? new Map<string, PartTurn>();
  const now = new Map(turns.map((turn) => [turn.turn, turn]));
  const same = (a: PartTurn, b: PartTurn | undefined) => Boolean(b) && a.title === b!.title && a.agent === b!.agent
    && a.conversation === b!.conversation && (a.parts ?? []).join('\n') === (b!.parts ?? []).join('\n');
  if (was.size === now.size && [...now.values()].every((turn) => same(turn, was.get(turn.turn)))) return;
  for (const turn of now.keys()) {
    if (was.has(turn)) continue;
    /* a turn ended a moment ago whose part was not listed yet: a part listed from now on is this turn's, shown when
       this one ends, not at once for that one */
    if (follow?.start.owner === owner) follow = null;
    const mine = given?.owner === owner ? given : null;
    starts.set(turn, { owner, shown: mine?.shown ?? '', ids: new Set(mine?.tabs.map((tab) => tab.id) ?? []), moved: false });
    /* its conversation holds what its message was for */
    const it = now.get(turn)!;
    const begun = lastTurn.get(owner) ?? new Map<string, string>();
    begun.delete(it.conversation);
    begun.set(it.conversation, turn);
    if (begun.size > HELD_MAX) begun.delete(begun.keys().next().value!);
    lastTurn.set(owner, begun);
    hold(owner, it.conversation, it.parts?.length ? it.parts : mine && !heldParts(owner, it.conversation, new Set(mine.tabs.map((tab) => tab.id))).length ? firstPart(owner, mine.tabs) : []);
  }
  for (const [turn, it] of was) {
    if (now.has(turn)) continue;
    const start = starts.get(turn);
    starts.delete(turn);
    /* only the chat's conversation's: another's never moves what is shown (River, 2026-12-08: "other conversations must not affect the current one") */
    /* only the chat's conversation's, and only a part it wrote: another's, or a part the person made while it ran,
       never moves what is shown (River, 2026-12-08: "other conversations must not affect the current one", "what each conversation shows is independent") */
    if (start && start.shown && aim?.owner === owner && aim.by.conversation === it.conversation) {
      follow = { start, until: Date.now() + FOLLOW_MS, turn, files: new Set(written.get(owner)?.get(turn) ?? []) };
      tryFollow();
    }
    /* what it wrote, but the part in front: marked until it is shown */
    const byTurn = written.get(owner);
    for (const path of byTurn?.get(turn) ?? []) markChanged(owner, path, it);
    byTurn?.delete(turn);
    ended.set(turn, it);
    if (ended.size > ENDED_MAX) ended.delete(ended.keys().next().value!);
  }
  if (now.size) running.set(owner, now);
  else { running.delete(owner); written.delete(owner); }
  /* watched from its first turn on: Studio tells a turn's last writes as it keeps it, after the chat said it ended */
  watch(owner);
  recompute();
}

/**
 * The conversation shown in a project's chat and its agent (null: no chat shows one). `last`: the parts its last turn that changed
 * one changed, from the chat's history, held by a conversation with none on record (its turns ran before this record
 * was kept, or in another window; River saw an old conversation's timeline dashed, 2026-12-04).
 */
export function setPartAim(next: { owner: string; by: PartAimBy; last?: readonly string[] } | null): void {
  const was = aim;
  aim = next ? { owner: next.owner, by: next.by } : null;
  const settled = Boolean(next?.last?.length) && !heldOf(next!.owner).has(next!.by.conversation) && hold(next!.owner, next!.by.conversation, next!.last!);
  if (!settled && (was === aim || (was && aim && sameAim(was, aim)))) return;
  recompute();
}
function sameAim(a: Aim, b: Aim): boolean {
  const mark = (x: Aim) => (x.by.mark ? `${x.by.mark.viewBox}${x.by.mark.paths.map((p) => p.d).join('')}` : '');
  return a.owner === b.owner && a.by.conversation === b.by.conversation && a.by.agent === b.by.agent
    && mark(a) === mark(b);
}

/** The chat takes what the tabs ask of it from now on, until the release returned. */
export function answerPartTabs(listener: (ask: PartTabsAsk) => void): () => void {
  answer = listener;
  recompute();
  return () => { if (answer === listener) { answer = null; recompute(); } };
}

/** A tab asks the chat: take back a turn's changes, show its conversation, name a part in the message. */
export function askChat(ask: PartTabsAsk): void {
  answer?.(ask);
}
