/**
 * Blocks chosen as blocks, as Notion's are: Esc chooses the block being written in, and a box drawn from beside the
 * blocks chooses every block it crosses (`startMarquee`); the blocks chosen are tinted. Then ↑ ↓ choose the one before
 * or after, Shift with them grows or shrinks the choice, Enter writes at the end of the last, Backspace or Delete take
 * them away, ⌘D puts a copy of them under them (and of the block being written in, with nothing chosen), ⌘A chooses
 * them all, ⌘C ⌘X copy and cut them, Esc lets go; typing does not write over them. Dragged by any one's handle, they all
 * move: the choice is BlockNote's own MultipleNodeSelection, the one its drags make (and its drags are tinted too, the
 * blocks dimmed while they move).
 */
import { createExtension, type BlockNoteEditor } from '@blocknote/core';
import { SuggestionMenu } from '@blocknote/core/extensions';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Editor = BlockNoteEditor<any, any, any>;

/** The blocks chosen: the list they are in (its node, where its content starts) and the first and last of them in it. */
interface Chosen { from: number; to: number; list: PMNode; start: number; first: number; last: number }

const isChoice = (selection: Selection) => (selection.toJSON() as { type?: string }).type === 'multiple-node';

function chosenOf(state: EditorState): Chosen | null {
  const selection = state.selection;
  if (!isChoice(selection)) return null;
  const count = (selection as unknown as { nodes?: readonly PMNode[] }).nodes?.length ?? 0;
  if (!count) return null;
  const $from = state.doc.resolve(selection.from);
  return { from: selection.from, to: selection.to, list: $from.parent, start: $from.start(), first: $from.index(), last: $from.index() + count - 1 };
}

/* where the i-th block of a list begins */
function before(list: PMNode, start: number, index: number): number {
  let pos = start;
  for (let i = 0; i < index; i += 1) pos += list.child(i).nodeSize;
  return pos;
}

/* the block the choice grows from with Shift (by its id, which outlives positions), for each editor */
const pivots = new WeakMap<EditorView, string>();
const idOf = (node: PMNode): string => String(node.attrs.id ?? '');

/** Chooses blocks first..last of a list; `pivot` (one of them, by its place in the list): the one Shift grows the choice from. */
function choose(view: EditorView, list: PMNode, start: number, first: number, last: number, pivot = first): void {
  const selection = Selection.fromJSON(view.state.doc, { type: 'multiple-node', anchor: before(list, start, first), head: before(list, start, last + 1) });
  view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
  pivots.set(view, idOf(list.child(pivot)));
}

/* the block the cursor is in, chosen (the innermost: a list's item, not its list) */
function chooseHere(view: EditorView): boolean {
  const { $head } = view.state.selection;
  for (let depth = $head.depth; depth > 0; depth -= 1) {
    if ($head.node(depth).type.name !== 'blockContainer') continue;
    const $before = view.state.doc.resolve($head.before(depth));
    choose(view, $before.parent, $before.start(), $before.index(), $before.index());
    return true;
  }
  return false;
}

/* where a block of this id is: its list, where that begins, its place in it */
function placeOf(doc: PMNode, id: string): { list: PMNode; start: number; index: number } | null {
  let found: { list: PMNode; start: number; index: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === 'blockContainer' && idOf(node) === id) {
      const $pos = doc.resolve(pos);
      found = { list: $pos.parent, start: $pos.start(), index: $pos.index() };
      return false;
    }
    return true;
  });
  return found;
}

/* writing again, at the end (or the start) of a block */
function writeIn(editor: Editor, view: EditorView, id: string, where: 'start' | 'end'): void {
  try { editor.setTextCursorPosition(id, where); } catch {
    const place = placeOf(view.state.doc, id);
    if (place) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(before(place.list, place.start, place.index) + 1))));
  }
  view.focus();
}

/* a block as BlockNote takes one to put in: its own, without its id (so the copy gets its own) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const copyOf = (block: any): any => ({ type: block.type, props: block.props, content: block.content, children: (block.children ?? []).map(copyOf) });

/** A copy of these blocks under the last of them; `chooseThem`: the copy chosen after. */
function duplicate(editor: Editor, view: EditorView, ids: readonly string[], chooseThem: boolean): void {
  const blocks = ids.map((id) => editor.getBlock(id)).filter((b): b is NonNullable<typeof b> => Boolean(b));
  if (!blocks.length) return;
  const made = editor.insertBlocks(blocks.map(copyOf), blocks[blocks.length - 1]!.id, 'after');
  if (!chooseThem || !made.length) return;
  const place = placeOf(view.state.doc, made[0]!.id);
  if (place) choose(view, place.list, place.start, place.index, place.index + made.length - 1);
}

/** A copy of these blocks under the last of them, chosen (the handle menu's Duplicate). */
export function duplicateBlocks(editor: Editor, ids: readonly string[]): void {
  const view = editor.prosemirrorView;
  if (view) duplicate(editor, view, ids, true);
}

/* the chosen blocks taken away, the cursor where they were (one empty line left when they were all there was) */
function remove(editor: Editor, view: EditorView, chosen: Chosen): void {
  const ids = Array.from({ length: chosen.last - chosen.first + 1 }, (_, i) => idOf(chosen.list.child(chosen.first + i)));
  const everything = chosen.list === view.state.doc.firstChild && chosen.first === 0 && chosen.last === chosen.list.childCount - 1;
  if (everything) {
    const [line] = editor.replaceBlocks(ids, [{ type: 'paragraph' }]).insertedBlocks;
    if (line) writeIn(editor, view, line.id, 'start');
    return;
  }
  const previous = chosen.first > 0 ? idOf(chosen.list.child(chosen.first - 1)) : null;
  const next = chosen.last + 1 < chosen.list.childCount ? idOf(chosen.list.child(chosen.last + 1)) : null;
  editor.removeBlocks(ids);
  const to = previous ?? next;
  if (to) writeIn(editor, view, to, previous ? 'end' : 'start');
}

function onKey(editor: Editor, view: EditorView, e: KeyboardEvent): boolean {
  if (e.isComposing || e.defaultPrevented) return false;
  const mod = e.metaKey || e.ctrlKey;
  const chosen = chosenOf(view.state);
  if (!chosen) {
    /* Esc: the block being written in, chosen (a menu open over the words takes Esc itself) */
    if (e.key === 'Escape' && !mod && !e.shiftKey && !e.altKey) {
      if (editor.getExtension(SuggestionMenu)?.shown()) return false;
      return chooseHere(view);
    }
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'd') {
      duplicate(editor, view, [editor.getTextCursorPosition().block.id], false);
      return true;
    }
    return false;
  }
  const { list, start, first, last } = chosen;
  const plain = !mod && !e.altKey;
  if (e.key === 'Escape') { writeIn(editor, view, idOf(list.child(last)), 'end'); view.dom.blur(); return true; }
  if (plain && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    const up = e.key === 'ArrowUp';
    if (e.shiftKey) {
      const held = pivots.get(view);
      const pivot = held && idOf(list.child(first)) === held ? first : held && idOf(list.child(last)) === held ? last : first;
      const moving = pivot === first ? last : first;
      const to = Math.max(0, Math.min(list.childCount - 1, moving + (up ? -1 : 1)));
      choose(view, list, start, Math.min(pivot, to), Math.max(pivot, to), pivot);
      return true;
    }
    const at = up ? Math.max(0, first - 1) : Math.min(list.childCount - 1, last + 1);
    choose(view, list, start, at, at);
    return true;
  }
  if (plain && !e.shiftKey && e.key === 'Enter') { writeIn(editor, view, idOf(list.child(last)), 'end'); return true; }
  if (plain && (e.key === 'Backspace' || e.key === 'Delete')) { remove(editor, view, chosen); return true; }
  if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'd') {
    duplicate(editor, view, Array.from({ length: last - first + 1 }, (_, i) => idOf(list.child(first + i))), true);
    return true;
  }
  if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
    const all = view.state.doc.firstChild;
    if (all) choose(view, all, 1, 0, all.childCount - 1);
    return true;
  }
  /* typing, Tab: nothing is written over chosen blocks */
  if (plain && (e.key.length === 1 || e.key === 'Tab')) return true;
  return false;
}

/** The choice of blocks: its tint, its keys, and the dragged blocks dimmed while they move. */
export const blockChoice = createExtension(({ editor }: { editor: Editor }) => ({
  key: 'openfilmBlockChoice',
  prosemirrorPlugins: [new Plugin({
    key: new PluginKey('openfilmBlockChoice'),
    props: {
      decorations(state) {
        const chosen = chosenOf(state);
        if (!chosen) return null;
        const marks: Decoration[] = [];
        let pos = chosen.from;
        for (let i = chosen.first; i <= chosen.last; i += 1) {
          const node = chosen.list.child(i);
          marks.push(Decoration.node(pos, pos + node.nodeSize, { class: 'of-block-chosen' }));
          pos += node.nodeSize;
        }
        return DecorationSet.create(state.doc, marks);
      },
      attributes: (state): Record<string, string> => (chosenOf(state) ? { class: 'of-blocks-chosen' } : {}),
    },
  })],
  mount: ({ dom, signal }: { dom: HTMLElement; signal: AbortSignal }) => {
    const view = () => editor.prosemirrorView;
    /* before BlockNote's own keys: Esc, arrows, Enter and Backspace mean something else while blocks are chosen */
    dom.addEventListener('keydown', (e) => {
      const v = view();
      if (v && editor.isEditable && onKey(editor, v, e)) { e.preventDefault(); e.stopPropagation(); }
    }, { capture: true, signal });
    /* Option held to press "+" (a block over this one): BlockNote hides its side menu at any key pressed in the
       editor, Option alone too, and the "+" would be gone before it is pressed; Option alone is kept from it */
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Alt' && e.target instanceof Node && dom.contains(e.target)) e.stopImmediatePropagation();
    }, { capture: true, signal });
    /* a drag from a block's handle (beside the words, not in them): the blocks moving dimmed until they land */
    document.addEventListener('dragstart', (e) => {
      if (e.target instanceof Element && e.target.closest('.bn-side-menu')) view()?.dom.classList.add('of-dragging');
    }, { capture: true, signal });
    const done = () => view()?.dom.classList.remove('of-dragging');
    document.addEventListener('dragend', done, { capture: true, signal });
    document.addEventListener('drop', done, { capture: true, signal });
  },
}));

/**
 * What a box may not be started on: a block's own content (its words, a card), and anything pressed or typed in. Beside
 * the blocks, and in the editor's own margin around them, it may.
 */
const NO_MARQUEE = '.bn-block-content, button, a, input, textarea, select, label, [contenteditable="false"], [role="menu"], [role="dialog"], [role="listbox"], [data-no-marquee], .bn-side-menu, .bn-toolbar, .bn-menu-dropdown, .bn-suggestion-menu';

/** Whether a box may be started where the pointer went down. */
export const marqueeStarts = (target: EventTarget | null): target is Element => target instanceof Element && !target.closest(NO_MARQUEE)
  && !(target.closest('[contenteditable="true"]') && !target.closest('.ProseMirror'));

/**
 * A box drawn from where the pointer went down (beside the blocks): every block of the page's list it crosses is
 * chosen as it is drawn; the page scrolls when it is drawn to its top or bottom edge. A press that draws nothing puts
 * the cursor where it was, in the editor's margin (as a press there would), and elsewhere lets go of chosen blocks.
 */
export function startMarquee(editor: Editor, down: PointerEvent, scroller: HTMLElement | null): void {
  const view = editor.prosemirrorView;
  if (!view || down.button !== 0) return;
  const x0 = down.clientX;
  const y0 = down.clientY;
  const top0 = scroller?.scrollTop ?? 0;
  const before0 = view.state.selection;
  let at = { x: x0, y: y0 };
  let box: HTMLDivElement | null = null;
  let frame = 0;
  let crossed = '';

  const draw = () => {
    if (!box) return;
    const moved = (scroller?.scrollTop ?? 0) - top0;
    const left = Math.min(x0, at.x);
    const right = Math.max(x0, at.x);
    const top = Math.min(y0 - moved, at.y);
    const bottom = Math.max(y0 - moved, at.y);
    Object.assign(box.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    const list = view.state.doc.firstChild;
    if (!list) return;
    let first = -1;
    let last = -1;
    list.forEach((_node, offset, index) => {
      const dom = view.nodeDOM(1 + offset);
      const r = dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
      if (r && r.bottom > top && r.top < bottom && r.right > left && r.left < right) { if (first < 0) first = index; last = index; }
    });
    const now = `${first}:${last}`;
    if (now === crossed) return;
    crossed = now;
    if (first < 0) { view.dispatch(view.state.tr.setSelection(before0)); return; }
    choose(view, list, 1, first, last, at.y < y0 - moved ? last : first);
  };
  /* drawn to the scroller's edge: it scrolls, the faster the further past */
  const tick = () => {
    frame = 0;
    if (!scroller || !box) return;
    const r = scroller.getBoundingClientRect();
    const edge = 56;
    const dy = at.y < r.top + edge ? -Math.ceil((r.top + edge - at.y) / 3) : at.y > r.bottom - edge ? Math.ceil((at.y - (r.bottom - edge)) / 3) : 0;
    if (!dy) return;
    scroller.scrollTop += dy;
    draw();
    frame = requestAnimationFrame(tick);
  };
  const move = (e: PointerEvent) => {
    at = { x: e.clientX, y: e.clientY };
    if (!box) {
      if (Math.hypot(at.x - x0, at.y - y0) < 4) return;
      box = document.createElement('div');
      box.className = 'of-marquee';
      document.body.appendChild(box);
      document.documentElement.classList.add('of-marquee-on');
      window.getSelection()?.removeAllRanges();
    }
    draw();
    if (!frame) frame = requestAnimationFrame(tick);
  };
  const up = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
    cancelAnimationFrame(frame);
    document.documentElement.classList.remove('of-marquee-on');
    if (box) {
      box.remove();
      if (chosenOf(view.state)) view.focus();
      return;
    }
    /* a press in the editor's margin: the cursor at the nearest words, as a press there puts it */
    if (down.target instanceof Node && view.dom.contains(down.target)) {
      const hit = view.posAtCoords({ left: x0, top: y0 });
      if (hit) { view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(hit.pos)))); view.focus(); }
      return;
    }
    /* a press beside the blocks: chosen blocks let go of */
    const chosen = chosenOf(view.state);
    if (chosen) {
      view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(chosen.to), -1)));
      view.dom.blur();
    }
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
}
