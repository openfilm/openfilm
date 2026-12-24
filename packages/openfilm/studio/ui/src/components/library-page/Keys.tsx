/**
 * The Library's keys. Heard before the window's own (the capture phase), and left alone while something else has the
 * keyboard: a field, a menu, a dialog, the large view.
 *
 * The arrows go by where things are on the page, not by a list: from a song up into the shelf above it, from a tile
 * down to the one under it, whatever the page is made of.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { towards } from '@/lib/library-keys';
import { clearPicked, isPicked, pickedNow, setPicked, together } from '@/lib/library-picked';
import { undoLast } from '@/lib/library-undo';
import { sideHistory } from '@/lib/side-history';
import { isTextField } from '../typing-target';
import { alikeCell } from './alike';
import { likeCell } from './moments';
import { largeCell, queryCell, useDesk } from './desk';
import { turnInfo } from './info-open';
import { jumpCell } from './jump';
import { hear } from './listen';
import { narrowCell } from './narrow';
import { askToDelete, trashFiles } from './own-files';
import { isHeard, opens, type Thing, type ThingOf } from './things';

const elements = () => [...document.querySelectorAll<HTMLElement>('[data-library-body] [data-thing]')];
/** The files picked are thrown away, when that is all that is picked; what was thrown away already is deleted, once that was asked. False: there is something else among them. */
function throwAway(): boolean {
  const { list } = pickedNow<Thing>();
  const gone = list.flatMap((one) => (one.kind === 'gone' ? [one.gone] : []));
  if (gone.length && gone.length === list.length) { askToDelete(gone); return true; }
  const files = list.filter((one): one is ThingOf<'file' | 'liked'> => one.kind === 'file' || one.kind === 'liked');
  if (!files.length || files.length !== list.length) return false;
  trashFiles(files.map((one) => one.file));
  return true;
}

export function Keys({ field }: { field: React.RefObject<HTMLInputElement | null> }) {
  const t = useT();
  const desk = useDesk();
  React.useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key;
      if (event.isComposing) return;
      if (largeCell.get() || document.querySelector('[role="dialog"][aria-modal="true"], .of-menu')) return;
      if (mod && !event.altKey && !event.shiftKey && key.toLowerCase() === 'f') { event.preventDefault(); event.stopPropagation(); field.current?.focus(); field.current?.select(); return; }
      /* the page's own, and those pressed with the column beside it in hand (a category was just pressed there), or nothing;
         the column floating over the page has its own Esc */
      const from = event.target as Element | null;
      if (from?.closest && from !== document.body && !from.closest('[data-side-page-host], [data-project-sidebar][data-docked]')) return;
      if (isTextField(from) || (key === 'Escape' && document.querySelector('[data-project-sidebar]:not([data-docked])'))) return;
      const take = () => { event.preventDefault(); event.stopPropagation(); };
      /* one's folders, with the keyboard in them, have the arrows and Enter for themselves (FolderColumn) */
      if (!mod && key !== 'Escape' && from?.closest?.('[data-library-column]')) return;
      if (mod && !event.altKey) {
        const letter = key.toLowerCase();
        /* what was saved to look at is not to be ticked for a film */
        const all = desk.chat ? desk.order.current.filter((one) => one.kind !== 'liked') : desk.order.current;
        if (letter === 'a' && all.length) { take(); setPicked({ list: together(all), anchor: all[0]!.key }); }
        else if (letter === 'z' && !event.shiftKey) { take(); void undoLast({ undone: t('libraryPage.undone'), failed: t('libraryPage.undoFailed') }); }
        else if (letter === 'i' && !desk.chat) { take(); turnInfo(); }
        else if (letter === 'j') {
          /* to a folder; with ⇧, what is picked into one */
          const files = pickedNow<Thing>().list.flatMap((one) => (one.kind === 'file' ? [one.file] : []));
          if (!event.shiftKey) { take(); jumpCell.set({}); } else if (files.length) { take(); jumpCell.set({ files }); }
        }
        /* ⌘⌫; the key alone does it too */
        else if (key === 'Backspace' && !event.shiftKey && throwAway()) take();
        return;
      }
      if (key === 'Escape') {
        /* a step back: what is picked, what is looked for, the page within a page; and then the Library is left: by the
           window's own Esc while the keyboard is in the page, else from here (what had it may be gone). The column lets go
           of the keyboard then: with it in hand, one more Esc would put the column itself away (lib/hover-open) */
        const back = document.querySelector<HTMLElement>('[data-library-back]');
        if (pickedNow().list.length) { take(); clearPicked(); } else if (likeCell.get()) { take(); likeCell.set(null); } else if (queryCell.get()) { take(); queryCell.set(''); } else if (narrowCell.get().length) { take(); narrowCell.set([]); } else if (alikeCell.get()) { take(); alikeCell.set(null); } else if (back) { take(); back.click(); } else if (!from?.closest?.('[data-side-page-host]')) { take(); (document.activeElement as HTMLElement | null)?.blur(); sideHistory.leave(); }
        return;
      }
      const focused = document.activeElement?.closest<HTMLElement>('[data-library-body] [data-thing]') ?? null;
      const anchor = pickedNow<Thing>().anchor;
      const now = focused ?? (anchor ? document.querySelector<HTMLElement>(`[data-library-body] [data-thing="${CSS.escape(anchor)}"]`) : null);
      const thing = now ? desk.find(now.dataset.thing!) : undefined;
      /* with ⌥ they carry a row of the left column up and down (LibraryNavigation) */
      if (key.startsWith('Arrow') && !event.altKey) {
        const all = elements();
        if (!all.length) return;
        take();
        const next = now ? all[towards(now.getBoundingClientRect(), all.map((el) => el.getBoundingClientRect()), key)] : all[0];
        if (!next) return;
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: 'nearest' });
        const to = desk.find(next.dataset.thing!);
        /* Studio: the arrows pick (⇧: up to it), and play a song as they come to it; Chat ticks only what is pressed */
        if (to && !desk.chat && (event.shiftKey || !isPicked(to.key))) desk.press(to, { to: event.shiftKey });
        return;
      }
      if (!thing || ((key === ' ' || key === 'Enter') && from?.closest?.('button:not([data-thing])'))) return;
      if (key === ' ') { take(); if (isHeard(thing)) hear(thing); else desk.enlarge(thing); } else if (key === 'Enter') { take(); if (opens(thing)) desk.open(thing); else if (desk.chat) desk.press(thing); else if (thing.kind !== 'gone') void desk.put(pickedNow<Thing>().list.length ? pickedNow<Thing>().list : [thing]); } else if ((key === 'Delete' || key === 'Backspace') && throwAway()) take();
    };
    document.addEventListener('keydown', down, true);
    return () => document.removeEventListener('keydown', down, true);
  }, [desk, field, t]);
  return null;
}
