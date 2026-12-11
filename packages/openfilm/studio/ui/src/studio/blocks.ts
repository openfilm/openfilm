/**
 * Where workbenches draw their blocks (lib/blocks, a plugin's openfilm.json `blocks`): each block has a place of its own
 * for the page's life (`mountOf`), which Studio's shell puts in the slot it lays out for that block in the arrangement
 * shown (shell/arrangement, `putInSlot`), and keeps out of sight when the block is not in it. What a plugin draws in it
 * stays drawn (and its state kept, a frame in it loaded) wherever the shell moves it. The shell lays out a slot only for a block its workbench draws (`drawing`),
 * and says which blocks are shown now (`shownBlocks`).
 *
 * Several projects' pages kept in the window at once (lib/page-front: a project's timelines) each have their own
 * places: a block's key, and so its place, is of a `scope`, the project whose page draws it ('' for a workbench that
 * names none, as before: one place for the page). Within a project's page, each conversation's element (those of the
 * last few kept behind the one in front, shell/workbenches AmongPanes) has places of its own too (`blockScope`): the
 * shell puts the front one's in the slots and the others' wait out of sight, still drawn, where they were.
 */

/** Several told of a change. */
function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => { if (Object.is(next, value)) return; value = next; for (const listener of [...listeners]) listener(); },
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

/** A block's key among all workbenches': `owner:id`, of a project's page (`scope`, its id) when it names one. */
export const blockKey = (owner: string, id: string, scope = ''): string => (scope ? `${scope}\u0000${owner}:${id}` : `${owner}:${id}`);
/** What starts the keys of `scope`'s blocks. */
export const scopeOf = (scope: string): string => (scope ? `${scope}\u0000` : '');
/**
 * The scope of the blocks a conversation's element draws in the page of `projectId` (lib/page-front
 * ConversationScope): within the project's (its keys start as the project's do), one for each conversation, so two
 * conversations' elements kept in the page never draw into one place (River, 2026-12-08: Cut shown twice, one above
 * the other). No conversation, or no project named: the project's, as before.
 */
export const blockScope = (projectId: string, conversation?: string | null): string => (projectId && conversation ? `${projectId}\u0000${conversation}` : projectId);

const mounts = new Map<string, HTMLElement>();
/** The place the block `id` of the workbench `owner` is drawn in: the same element for the page's life, taking no room of its own. */
export function mountOf(owner: string, id: string, scope = ''): HTMLElement {
  const key = blockKey(owner, id, scope);
  let mount = mounts.get(key);
  if (!mount) {
    mount = document.createElement('div');
    mount.style.display = 'contents';
    mounts.set(key, mount);
  }
  return mount;
}

/**
 * `node` put last in `parent`, moved (Element.moveBefore) where the browser can move it without taking it out of the
 * page: an element taken out and put back loses what it was doing, a frame in it (the edit's film) is loaded again, a
 * video stops. Put in the old way where the browser cannot.
 */
function moveInto(parent: Element, node: Element): void {
  const move = (parent as Element & { moveBefore?: (node: Node, child: Node | null) => void }).moveBefore;
  if (move && node.isConnected && parent.isConnected) {
    try { move.call(parent, node, null); return; } catch { /* put in below */ }
  }
  parent.append(node);
}

/* where a block's place waits, out of sight and still in the page, between the slot it leaves and the next one it is put
   in (the arrangement shown changed), or until it is put in one again: as large as the slot it left, so what is drawn in
   it does not take another size meanwhile (the edit's film drawn again for a viewer the size of nothing) */
const waiting = new Map<string, HTMLElement>();
function waitingRoom(key: string, left: Element): HTMLElement {
  let room = waiting.get(key);
  if (!room) {
    room = document.createElement('div');
    room.dataset.blockWaiting = key;
    room.setAttribute('aria-hidden', 'true');
    room.inert = true;
    waiting.set(key, room);
  }
  const box = left.getBoundingClientRect();
  Object.assign(room.style, {
    position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
    display: 'flex', flexDirection: 'column', overflow: 'hidden', visibility: 'hidden', pointerEvents: 'none', zIndex: '-1',
  });
  if (!room.isConnected) document.body.append(room);
  return room;
}

/**
 * The shell's: put the place of the block `key` (`mountOf`) in `slot`, moved there from wherever it is; returns what to
 * do when that slot goes: the place waits in the page (`waitingRoom`) until it is put in a slot again, unless it is in
 * another one already.
 */
export function putInSlot(owner: string, id: string, slot: Element, scope = ''): () => void {
  const mount = mountOf(owner, id, scope);
  if (mount.parentNode !== slot) moveInto(slot, mount);
  return () => {
    if (mount.parentNode === slot && slot.isConnected) moveInto(waitingRoom(blockKey(owner, id, scope), slot), mount);
  };
}

/** The blocks being drawn by their workbenches, by key (counted: two parts of one workbench may draw one block in turn). */
const drawn = new Map<string, number>();
export const drawingStore = store<ReadonlySet<string>>(new Set());
/** Say the block is drawn into its place; returns the way to say it is no longer. */
export function drawing(owner: string, id: string, scope = ''): () => void {
  const key = blockKey(owner, id, scope);
  drawn.set(key, (drawn.get(key) ?? 0) + 1);
  if (drawn.get(key) === 1) drawingStore.set(new Set(drawn.keys()));
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (drawn.get(key) ?? 1) - 1;
    if (left > 0) { drawn.set(key, left); return; }
    drawn.delete(key);
    drawingStore.set(new Set(drawn.keys()));
  };
}

/** The blocks shown now (in the arrangement on the page, not hidden under another workbench), by key: the shell's to say. */
export const shownBlocks = store<ReadonlySet<string>>(new Set());

/** The blocks whose place is in a slot now, by key: what is drawn in it then is laid out where it is shown. */
export const attachedBlocks = store<ReadonlySet<string>>(new Set());
/** The shell's: the block's place was put in a slot (`put`), or its slot was taken out. */
export function attached(key: string, put: boolean): void {
  const now = attachedBlocks.get();
  if (now.has(key) === put) return;
  const next = new Set(now);
  if (put) next.add(key); else next.delete(key);
  attachedBlocks.set(next);
}
