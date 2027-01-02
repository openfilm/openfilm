/**
 * The plan board's keys: the map the shortcut sheet shows (Shortcuts.tsx reads SHORTCUTS) and the window key handler
 * (`installShortcuts(planStore)`, installed by each Workbench element). The keys act only while the plan workbench is
 * the workbench on the page, never while the keys are being typed into a field, and never inside a dialog (the
 * dialog owns its keys). Letters the canvas already binds keep their canvas meaning (V select, H hand, Ctrl + / − / 0
 * zoom, Backspace/Delete remove) or are avoided; the map below is the record of what is taken.
 */
import { isTypingTarget } from 'openfilm/studio/ui';
import type { PlanStore } from './store-api';

/** `⌘` on a Mac, `Ctrl` elsewhere: how the sheet and the zoom menu spell the modifier. */
export const MOD = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform) ? '⌘' : 'Ctrl';

/** Which column of the shortcut sheet a row sits in (the canvas keys panel's four: make, zoom, move, other). */
export type ShortcutColumn = 'make' | 'zoom' | 'move' | 'other';

export interface ShortcutDef {
  /** A stable id for tests and lists. */
  id: string;
  /** The i18n key under the plugin's words (`shortcuts.<id>`), the row's left side. */
  label: string;
  /** The key caps as the sheet shows them (`N`, `${MOD} +`, `[ ]`…). */
  keys: string;
  /** The sheet column the row belongs to. */
  when: ShortcutColumn;
}

/** The sheet's columns, left to right. */
export const COLUMNS: readonly ShortcutColumn[] = ['make', 'zoom', 'move', 'other'];

/** The board's keys: what each is for and where the sheet lists it. The handler below is the truth; this is its map. */
export const SHORTCUTS: readonly ShortcutDef[] = [
  { id: 'newTask', label: 'shortcuts.newTask', keys: 'N', when: 'make' },
  { id: 'openDetail', label: 'shortcuts.openDetail', keys: '↵', when: 'make' },
  { id: 'markDoing', label: 'shortcuts.markDoing', keys: 'I', when: 'make' },
  { id: 'markDone', label: 'shortcuts.markDone', keys: 'D', when: 'make' },
  { id: 'remove', label: 'shortcuts.remove', keys: '⌫', when: 'make' },
  { id: 'zoomIn', label: 'shortcuts.zoomIn', keys: `${MOD} +`, when: 'zoom' },
  { id: 'zoomOut', label: 'shortcuts.zoomOut', keys: `${MOD} −`, when: 'zoom' },
  { id: 'fit', label: 'shortcuts.fit', keys: `${MOD} 0`, when: 'zoom' },
  { id: 'select', label: 'shortcuts.select', keys: 'V', when: 'move' },
  { id: 'hand', label: 'shortcuts.hand', keys: 'H', when: 'move' },
  { id: 'collapse', label: 'shortcuts.collapse', keys: '[ ]', when: 'other' },
  { id: 'outline', label: 'shortcuts.outline', keys: 'O', when: 'other' },
  { id: 'minimap', label: 'shortcuts.minimap', keys: 'M', when: 'other' },
  { id: 'critical', label: 'shortcuts.critical', keys: 'K', when: 'other' },
  { id: 'runPanel', label: 'shortcuts.runPanel', keys: 'R', when: 'other' },
  { id: 'closeAll', label: 'shortcuts.closeAll', keys: 'Esc', when: 'other' },
  { id: 'keys', label: 'shortcuts.keys', keys: '?', when: 'other' },
];

/* Removing a task with a key asks first: the handler says "the selection wants deleting", Shortcuts.tsx (which can
   render the ConfirmDialog) listens and shows it. A tiny channel, because a window handler cannot render. */
type RemoveListener = (id: string | null) => void;
const removeListeners = new Set<RemoveListener>();

/** Hear the key handler's remove asks (the selection's id, or null when it stopped wanting one). Returns the unlisten. */
export function onRemoveRequest(listener: RemoveListener): () => void {
  removeListeners.add(listener);
  return () => {
    removeListeners.delete(listener);
  };
}
const askRemove = (id: string | null) => {
  removeListeners.forEach((listener) => listener(id));
};

/** One zoom step, the way React Flow's zoomIn/zoomOut step (a factor of 1.2); the store clamps to the board's range. */
const zoomStep = (store: PlanStore, direction: 1 | -1) => {
  store.zoomTo(store.view.zoom * 1.2 ** direction);
};

/**
 * The board's keys on the window, scoped to the plan workbench. Workbench.tsx calls this per element with the store
 * and keeps what it returns to take the listener back off. `at` may name the workbench's root element; the default
 * looks for the one marked `data-plan-workbench` (a one-word attribute on Workbench's root div).
 */
export function installShortcuts(store: PlanStore, at?: () => HTMLElement | null): () => void {
  const onKey = (event: KeyboardEvent) => {
    /* a key some earlier handler (the shell's, a dialog's) already took is not ours to act on */
    if (event.defaultPrevented) return;
    /* only while the plan workbench is on the page */
    const host = at ? at() : document.querySelector<HTMLElement>('[data-plan-workbench]');
    if (!host) return;
    /* the shell keeps hidden copies of this element mounted (one per kept project page), all sharing the one
       store: only the document's first copy acts, so one key is never applied twice and a hidden page never
       changes the board */
    if (host !== document.querySelector<HTMLElement>('[data-plan-workbench]')) return;
    /* ...and the acting copy must be the one facing the person, not a kept, hidden page */
    if (host.closest('[inert]')) return;
    const target = event.target as HTMLElement | null;
    if (isTypingTarget(target)) return;
    /* the keys act on the board: not on another workbench's elements, and not inside a dialog (it owns Esc and Enter) */
    if (target && target !== document.body && !host.contains(target)) return;
    if (target?.closest?.('[role="dialog"]')) return;

    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const plain = !mod && !event.altKey;
    const hit = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const { view, selection, panels } = store;

    /* zoom, the canvas's own gestures: Ctrl + / Ctrl − / Ctrl 0 */
    if (mod && (key === '=' || key === '+')) { hit(); zoomStep(store, 1); return; }
    if (mod && key === '-') { hit(); zoomStep(store, -1); return; }
    if (mod && key === '0') { hit(); store.fitView(); return; }

    /* Esc closes what is open over the board; with nothing open the event goes on to whoever wants it */
    if (key === 'escape' && !mod) {
      const anyPanel = Object.values(panels).some((v) => v !== null && v !== false);
      if (anyPanel) { hit(); store.closeAll(); }
      return;
    }

    /* Enter opens the selected task */
    if (plain && key === 'enter' && selection) { hit(); store.open('detail', { id: selection }); return; }

    /* the sheet */
    if (event.key === '?' && !mod) {
      hit();
      if (panels.shortcuts) store.close('shortcuts'); else store.open('shortcuts');
      return;
    }

    /* the board's looks: V select, H hand (the canvas's same gestures), O outline, M minimap, K critical path */
    if (plain && key === 'v') { hit(); store.setView({ hand: false }); return; }
    if (plain && key === 'h') { hit(); store.setView({ hand: true }); return; }
    if (plain && key === 'o') { hit(); store.setView({ outline: !view.outline }); return; }
    if (plain && key === 'm') { hit(); store.setView({ minimap: !view.minimap }); return; }
    if (plain && key === 'k') { hit(); store.setView({ critical: !view.critical }); return; }

    /* R toggles the run panel while a run is on (it is always at hand while it runs); the presence
       panel shares the right edge with it, so opening one steps the other aside */
    if (plain && key === 'r' && store.run.phase !== 'idle') {
      hit();
      if (panels.run) store.close('run');
      else { store.open('run', true); store.close('presence'); }
      return;
    }

    /* [ folds the board, ] unfolds it */
    if (plain && key === '[') { hit(); store.setView({ collapsed: true }); return; }
    if (plain && key === ']') { hit(); store.setView({ collapsed: false }); return; }

    /* N starts a new task */
    if (plain && key === 'n') { hit(); store.open('form', { id: null }); return; }

    /* I marks the selected in progress, D marks it done (a status-only step: rebased, never stale) */
    if (plain && key === 'i' && selection) {
      hit();
      void store.apply([{ op: 'set', id: selection, field: 'status', to: 'doing' }]);
      return;
    }
    if (plain && key === 'd' && selection) {
      hit();
      void store.apply([{ op: 'set', id: selection, field: 'status', to: 'done' }]);
      return;
    }

    /* Backspace/Delete removes the selected task, after a confirm (Shortcuts.tsx renders it) */
    if (plain && (key === 'backspace' || key === 'delete') && selection) { hit(); askRemove(selection); return; }

    /* the menu key opens the selected card's context menu, at the middle of the board */
    if (event.key === 'ContextMenu' && selection) {
      const box = host.getBoundingClientRect();
      hit();
      store.open('context', { id: selection, x: box.left + box.width / 2 - 120, y: box.top + box.height / 2 - 80 });
    }
  };
  window.addEventListener('keydown', onKey, true);
  return () => {
    window.removeEventListener('keydown', onKey, true);
  };
}
