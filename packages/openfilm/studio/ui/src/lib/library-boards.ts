/**
 * The person's mood boards (studio/server/boards.mjs): the list of them, and one opened, which is changed here first and
 * saved by itself some moments later. Every change is a step to go back from, for as long as the window is open.
 *
 * The same board may be open in another window: what is saved says which one it is a change of, and when that is an older
 * one, what was changed here is put on the newer (`mergedThings`), so nobody's change is lost.
 */
import * as React from 'react';
import { boundsOf, endsOf, isWithin, joined, PAD, placeNew, pointing, type Box, type Point, type Pointing } from './board-layout.ts';
import { kept } from './sidebar-state.ts';

export interface BoardPicture extends Box { id: string; kind: 'picture'; /** where the file is in the library */ path: string; /** the part of it shown, in parts of it */ crop?: Box; flip?: true; grey?: true }
export interface BoardText extends Box { id: string; kind: 'text'; text: string; /** how large its letters are */ size: number; /** on a card of its own */ note?: true }
export interface BoardColour extends Box { id: string; kind: 'colour'; colour: string }
/** A part of the board with a name, under what stands in it (board-layout `isWithin`), which goes where it goes. */
export interface BoardPart extends Box { id: string; kind: 'part'; name: string; size: number }
/** `tail`, `head`: the thing it comes from and the one it points at, which it follows; without one, that end stays where it is. */
export interface BoardArrow extends Pointing { id: string; kind: 'arrow'; size: number; tail?: string; head?: string }
/** What is on a board; later ones lie over earlier ones, parts under everything and arrows over it. */
export type BoardThing = BoardPicture | BoardText | BoardColour | BoardPart | BoardArrow;
export interface Board { id: string; rev: number; name: string; created: number; edited: number; cover?: string; things: readonly BoardThing[] }
/** What stands for one in the list. */
export interface BoardTold { id: string; name: string; created: number; edited: number; pictures: number; covers: readonly Pick<BoardPicture, 'path' | 'crop' | 'flip' | 'grey'>[]; words: string; paths: readonly string[] }

export const thingId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => (n % 36).toString(36)).join('');

/** Every arrow from what it comes from to what it points at, wherever they stand now; one that has lost what it held on to stays where it was. The same list when nothing is to be changed. */
export function settled(things: readonly BoardThing[]): readonly BoardThing[] {
  if (!things.some((one) => one.kind === 'arrow' && (one.tail || one.head))) return things;
  const at = new Map(things.map((one) => [one.id, one]));
  let moved = false;
  const next = things.map((one) => {
    if (one.kind !== 'arrow' || !(one.tail || one.head)) return one;
    const { tail, head, ...free } = one;
    const [from, to] = [tail ? at.get(tail) : undefined, head ? at.get(head) : undefined];
    const ends = endsOf(one);
    const now = from || to ? pointing(joined(from ?? { ...ends.from, w: 0, h: 0 }, to ?? { ...ends.to, w: 0, h: 0 })) : free;
    const same = Boolean(from) === Boolean(tail) && Boolean(to) === Boolean(head) && now.turn === one.turn && (['x', 'y', 'w', 'h'] as const).every((side) => Math.abs(now[side] - one[side]) < 0.01);
    if (same) return one;
    moved = true;
    return { ...free, x: now.x, y: now.y, w: now.w, h: now.h, turn: now.turn, ...(from ? { tail: from.id } : {}), ...(to ? { head: to.id } : {}) };
  });
  return moved ? next : things;
}
/** These, and what stands in the parts among them; of the arrows that hold on to something, those that have all of it with them. */
export function withInside(ids: ReadonlySet<string>, things: readonly BoardThing[]): ReadonlySet<string> {
  const parts = things.filter((one) => one.kind === 'part' && ids.has(one.id));
  if (!parts.length) return ids;
  const held = (one: BoardThing) => (one.kind === 'arrow' ? [one.tail, one.head].flatMap((id) => id ?? []) : []);
  const all = new Set([...ids, ...things.filter((one) => !held(one).length && parts.some((part) => part !== one && isWithin(part, one, one.kind === 'part'))).map((one) => one.id)]);
  for (const one of things) if (held(one).length && held(one).every((id) => all.has(id))) all.add(one.id);
  return all;
}

/** What was changed here since `base`, put on what there is now (`theirs`): of one changed in both places, ours. */
export function mergedThings(base: readonly BoardThing[], ours: readonly BoardThing[], theirs: readonly BoardThing[]): BoardThing[] {
  const was = new Map(base.map((one) => [one.id, JSON.stringify(one)]));
  const other = new Map(theirs.map((one) => [one.id, one]));
  const mine = new Set(ours.map((one) => one.id));
  return [
    ...ours.flatMap((one) => {
      const before = was.get(one.id);
      if (before === undefined || before !== JSON.stringify(one)) return [one];
      /* as it was: as they have it; taken away there, it is gone */
      const now = other.get(one.id);
      return now ? [now] : [];
    }),
    ...theirs.filter((one) => !mine.has(one.id) && !was.has(one.id)),
  ];
}

class BoardError extends Error {
  readonly status: number;
  readonly board: Board | null;
  constructor(status: number, board: Board | null) { super(`board ${status}`); this.status = status; this.board = board; }
}
async function ask<T>(path: string, method = 'GET', body?: unknown, leaving = false): Promise<T> {
  const said = body === undefined ? undefined : JSON.stringify(body);
  const response = await fetch(`/api/library/boards${path}`, { method, cache: 'no-store', ...(said === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: said }), ...(leaving && (said?.length ?? 0) < 20_000 ? { keepalive: true } : {}) });
  const answer = await response.json().catch(() => ({})) as T & { board?: Board };
  if (!response.ok) throw new BoardError(response.status, answer.board ?? null);
  return answer;
}
const theBoard = (path: string, method?: string, body?: unknown, leaving?: boolean) => ask<{ board: Board }>(path, method, body, leaving).then(({ board }) => board);

/* ── the list ── */

let list: readonly BoardTold[] | null = null;
const listeners = new Set<() => void>();
const tell = (next: readonly BoardTold[]) => { list = next; for (const fn of listeners) fn(); };
/* another window changed one: a moment is written, and each reads again what it shows */
const changed = kept<string>('openfilm.library.boards-at', (raw) => raw ?? '', (at) => at);
let reading: Promise<void> | null = null;
/** Read again; what is known stays when it cannot be. */
export const readBoards = (): Promise<void> => (reading ??= ask<{ boards: BoardTold[] }>('').then(({ boards }) => { if (JSON.stringify(boards) !== JSON.stringify(list)) tell(boards); }, () => { if (!list) tell([]); }).finally(() => { reading = null; }));
export const boardsNow = (): readonly BoardTold[] => list ?? [];
const told = () => { changed.set(String(Date.now())); void readBoards(); };

/** All that is shown of them, read again: another window changed them, or files moved. */
export const refreshBoards = (): void => { void readBoards(); for (const doc of docs.values()) if (doc.shown) void doc.refresh(); };

let watching = 0;
let stop = () => {};
function watch(): () => void {
  if (!watching) {
    window.addEventListener('focus', refreshBoards);
    const off = changed.subscribe(refreshBoards);
    const leave = () => { for (const doc of docs.values()) void doc.save(true); };
    window.addEventListener('pagehide', leave);
    stop = () => { window.removeEventListener('focus', refreshBoards); window.removeEventListener('pagehide', leave); off(); };
  }
  watching += 1;
  return () => { watching -= 1; if (!watching) stop(); };
}
/** All of them, the one changed last first; null: not read yet. */
export function useBoards(): readonly BoardTold[] | null {
  const now = React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => list, () => null);
  React.useEffect(() => { void readBoards(); return watch(); }, []);
  return now;
}

/* ── one opened ── */

/** `failed`: what was changed last could not be saved, and is tried again; `gone`: there is no such board. */
export interface Opened { board: Board | null; canUndo: boolean; canRedo: boolean; failed: boolean; gone: boolean }
const NOT_YET: Opened = { board: null, canUndo: false, canRedo: false, failed: false, gone: false };
/** So long after the last change it is saved (ms); one that failed is tried again so much later. */
const SOON = 500, AGAIN = 5000;
const STEPS = 200;

class Doc {
  now: Opened = NOT_YET;
  shown = 0;
  readonly heard = new Set<() => void>();
  private past: (readonly BoardThing[])[] = [];
  private ahead: (readonly BoardThing[])[] = [];
  /** what the server has, as far as is known here */
  private had: readonly BoardThing[] = [];
  private meta: { name?: string; cover?: string | null } = {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> | null = null;
  private loading: Promise<Board> | null = null;
  readonly id: string;
  constructor(id: string) { this.id = id; }

  private put(more: Partial<Opened>): void {
    this.now = { ...this.now, ...more, canUndo: this.past.length > 0, canRedo: this.ahead.length > 0 };
    for (const fn of this.heard) fn();
  }
  private get dirty(): boolean { return Boolean(this.now.board) && (this.now.board!.things !== this.had || this.meta.name !== undefined || this.meta.cover !== undefined); }
  take(board: Board): Board { this.had = board.things; this.past = []; this.ahead = []; this.put({ board, failed: false, gone: false }); return board; }
  load(): Promise<Board> {
    if (this.now.board) return Promise.resolve(this.now.board);
    return (this.loading ??= theBoard(`/${this.id}`).then((board) => this.take(board), (error: unknown) => { if (error instanceof BoardError && error.status === 404) this.put({ gone: true }); throw error; }).finally(() => { this.loading = null; }));
  }
  /** As it is by now, when nothing waits to be saved here: another window may have changed it, a file may have moved. */
  async refresh(): Promise<void> {
    if (this.dirty || this.saving || !this.now.board) return;
    const board = await theBoard(`/${this.id}`).catch(() => null);
    if (!board || this.dirty || this.saving) return;
    if (board.rev !== this.now.board.rev) this.take(board); else if (JSON.stringify(board.things) !== JSON.stringify(this.had)) { this.had = board.things; this.put({ board }); }
  }
  /** `step` false: no step of its own to go back from (words measured anew). */
  edit(change: (things: readonly BoardThing[]) => readonly BoardThing[], step = true): void {
    const { board } = this.now;
    if (!board) return;
    const things = settled(change(board.things));
    if (things === board.things) return;
    if (step) { this.past = [...this.past.slice(1 - STEPS), board.things]; this.ahead = []; }
    this.put({ board: { ...board, things } });
    this.later();
  }
  go(back: boolean): void {
    const { board } = this.now;
    const [from, to] = back ? [this.past, this.ahead] : [this.ahead, this.past];
    const things = from.pop();
    if (!board || !things) return;
    to.push(board.things);
    this.put({ board: { ...board, things } });
    this.later();
  }
  about(meta: { name?: string; cover?: string | null }): Promise<void> {
    const { board } = this.now;
    if (!board) return Promise.resolve();
    this.meta = { ...this.meta, ...meta };
    const { cover, ...rest } = board;
    const next = meta.cover === undefined ? cover : meta.cover ?? undefined;
    this.put({ board: { ...rest, ...(meta.name === undefined ? {} : { name: meta.name }), ...(next === undefined ? {} : { cover: next }) } });
    return this.save();
  }
  private later(after = SOON): void { clearTimeout(this.timer); this.timer = setTimeout(() => void this.save(), after); }
  /** What waits is saved now. */
  save(leaving = false): Promise<void> {
    clearTimeout(this.timer);
    if (this.saving) return this.saving.then(() => (this.dirty ? this.save(leaving) : undefined));
    if (!this.dirty) return Promise.resolve();
    const { things, rev } = this.now.board!;
    const { meta } = this;
    this.meta = {};
    const work = theBoard(`/${this.id}`, 'PUT', { rev, ...meta, ...(things === this.had ? {} : { things }) }, leaving).then((board) => {
      const now = this.now.board!;
      const at = new Map(board.things.flatMap((one) => (one.kind === 'picture' ? [[one.id, one.path]] : [])));
      /* a file that moved meanwhile is where it is now */
      const moved = now.things.some((one) => one.kind === 'picture' && at.has(one.id) && at.get(one.id) !== one.path);
      const fresh = moved ? now.things.map((one) => (one.kind === 'picture' && at.has(one.id) ? { ...one, path: at.get(one.id)! } : one)) : now.things;
      if (now.things === things) this.had = fresh; else this.had = things;
      this.put({ board: { ...now, rev: board.rev, edited: board.edited, things: fresh }, failed: false });
      told();
    }, (error: unknown) => {
      this.meta = { ...meta, ...this.meta };
      if (error instanceof BoardError && error.status === 409 && error.board) {
        const newer = error.board;
        const now = this.now.board!;
        const next = now.things === this.had ? newer.things : mergedThings(this.had, now.things, newer.things);
        this.had = newer.things;
        this.put({ board: { ...newer, ...(this.meta.name === undefined ? {} : { name: this.meta.name }), things: next } });
        this.later(0);
        return;
      }
      if (error instanceof BoardError && error.status === 404) { this.put({ gone: true }); return; }
      this.put({ failed: true });
      this.later(AGAIN);
    }).finally(() => { this.saving = null; if (this.dirty && !this.now.failed && !this.now.gone) this.later(); });
    this.saving = work;
    return work;
  }
}
const docs = new Map<string, Doc>();
const docOf = (id: string): Doc => { let doc = docs.get(id); if (!doc) docs.set(id, doc = new Doc(id)); return doc; };

/** One, as it is changed here. */
export function useBoard(id: string): Opened {
  const doc = docOf(id);
  const now = React.useSyncExternalStore((fn) => { doc.heard.add(fn); return () => { doc.heard.delete(fn); }; }, () => doc.now, () => NOT_YET);
  React.useEffect(() => {
    doc.shown += 1;
    if (doc.now.board) void doc.refresh(); else void doc.load().catch(() => {});
    const off = watch();
    return () => { doc.shown -= 1; off(); void doc.save(); };
  }, [doc]);
  return now;
}

/** A file to be put on a board, with its shape (width over height). */
export interface ToPlace { path: string; shape: number }

export const boardActions = {
  async ensureInitial(name: string): Promise<void> {
    const { board } = await ask<{ board: Board | null }>('', 'POST', { name, ifEmpty: true });
    if (board) told();
    else await readBoards();
  },
  async make(name: string, files: readonly ToPlace[] = []): Promise<Board> {
    const boxes = placeNew(files.map(({ shape }) => shape), []);
    const board = await theBoard('', 'POST', { name, ...(files.length ? { things: files.map(({ path }, i) => ({ ...boxes[i]!, id: thingId(), kind: 'picture', path })) } : {}) });
    docOf(board.id).take(board);
    told();
    return board;
  },
  edit: (id: string, change: (things: readonly BoardThing[]) => readonly BoardThing[], step = true): void => docOf(id).edit(change, step),
  undo: (id: string): void => docOf(id).go(true),
  redo: (id: string): void => docOf(id).go(false),
  /** A save from a pack shares the browser's atomic append. Manual placement may repeat a picture. */
  async addOnce(id: string, files: readonly ToPlace[]): Promise<readonly string[]> {
    const doc = docs.get(id);
    await doc?.save();
    const { ids } = await ask<{ ids: string[] }>(`/${id}/pictures`, 'POST', {
      paths: files.map(one => one.path), shapes: files.map(one => one.shape),
    });
    await doc?.refresh();
    told();
    return ids;
  },
  /** Pictures put on one, whether it is open or not: about `over`, else under all there is. Answers what they are called there. */
  async add(id: string, files: readonly ToPlace[], over?: Point): Promise<readonly string[]> {
    const doc = docOf(id);
    await doc.load();
    const ids = files.map(thingId);
    doc.edit((things) => {
      const boxes = placeNew(files.map(({ shape }) => shape), things, { heights: things.flatMap((one) => (one.kind === 'picture' ? [one.h] : [])), ...(over ? { over } : {}) });
      /* let go of in a part, they are in it: it grows with them */
      const into = over && things.find((one) => one.kind === 'part' && isWithin(one, { ...over, w: 0, h: 0 }));
      const all = into && boundsOf([{ ...into, x: into.x + PAD, y: into.y + PAD, w: into.w - 2 * PAD, h: into.h - 2 * PAD }, ...boxes])!;
      return [
        ...(into && all ? things.map((one) => (one === into ? { ...into, x: all.x - PAD, y: all.y - PAD, w: all.w + 2 * PAD, h: all.h + 2 * PAD } : one)) : things),
        ...files.map(({ path }, i): BoardPicture => ({ ...boxes[i]!, id: ids[i]!, kind: 'picture', path })),
      ];
    });
    if (!doc.shown) await doc.save();
    return ids;
  },
  /** Taken off again, as if they had not been put there. */
  async off(id: string, ids: readonly string[]): Promise<void> {
    const doc = docOf(id);
    await doc.load();
    doc.edit((things) => things.filter((one) => !ids.includes(one.id)));
    await doc.save();
  },
  async about(id: string, meta: { name?: string; cover?: string | null }): Promise<void> { const doc = docOf(id); await doc.load(); await doc.about(meta); },
  async copy(id: string, name: string): Promise<Board> { await docs.get(id)?.save(); const board = await theBoard(`/${id}/copy`, 'POST', { name }); told(); return board; },
  async drop(id: string): Promise<void> { await docs.get(id)?.save(); await ask(`/${id}`, 'DELETE'); docs.delete(id); if (list) tell(list.filter((one) => one.id !== id)); told(); },
  async back(id: string): Promise<void> { await theBoard(`/${id}/back`, 'POST'); docs.delete(id); await readBoards(); changed.set(String(Date.now())); },
};
