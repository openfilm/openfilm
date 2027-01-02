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
import { placeInFront, useLibraryPlace, type Place } from '@/lib/library-place';
import { canUndoSaid, undoLast } from '@/lib/library-undo';
import { sideHistory } from '@/lib/side-history';
import { projectTakesKey } from '@/lib/side-page';
import { isTextField } from '../typing-target';
import { alikeCell } from './alike';
import { likeCell } from './moments';
import { largeCell, queryCell, useDesk } from './desk';
import { jumpCell } from './jump';
import { hear } from './listen';
import { narrowCell } from './narrow';
import { trashFiles } from './own-files';
import { isHeard, opens, type Thing, type ThingOf } from './things';

/** What the keys are of: the Library's page, or the Library beside a film. Where the keyboard may be for them to be heard. */
const ROOTS: Record<Place, { root: string; hands: string }> = {
  page: { root: '[data-library-page]', hands: '[data-side-page-host], [data-project-sidebar][data-docked]' },
  film: { root: '[data-film-library]', hands: '[data-film-library]' },
};
/** The files picked are thrown away, when that is all that is picked. False: there is something else among them. */
function throwAway(): boolean {
  const { list } = pickedNow<Thing>();
  const files = list.filter((one): one is ThingOf<'file'> => one.kind === 'file');
  if (!files.length || files.length !== list.length) return false;
  trashFiles(files.map((one) => one.file));
  return true;
}

/** What the keys do beside a film: there they are the film's first. */
export interface FilmKeys {
  /** Play or pause the film outside the file browser. */
  space: () => void;
  /** Enter: what the ＋ of what is picked does */
  enter: () => void;
  /** Esc, with nothing left to go back from: the Library is put away */
  leave: () => void;
}

/* the line over the project's own files beside a film: its search is their own, and only a button where there is little room */
const FILES_BAR = '[data-film-library][data-shown] [data-film-import] [data-browser-toolbar]';

export function Keys({ field, film }: { field: React.RefObject<HTMLInputElement | null>; film?: FilmKeys | undefined }) {
  const t = useT();
  const desk = useDesk();
  const place = useLibraryPlace();
  const keys = React.useRef(film);
  keys.current = film;
  React.useEffect(() => {
    const { root, hands } = ROOTS[place];
    /* what had the keyboard last in here. It may go from the page, with what was looked for: the keys are still the
       Library's then, and not the film's */
    let held: Element | null = null;
    /* a button come to with Tab is pressed by Space; one just pressed is not pressed again, the film plays */
    let tabbed = false;
    const got = (event: Event) => { const at = event.target as Element | null; held = at?.closest?.(hands) ? at : null; };
    const point = (event: Event) => { tabbed = false; if (!(event.target as Element | null)?.closest?.(hands)) held = null; };
    const elements = () => [...document.querySelectorAll<HTMLElement>(`${root} [data-library-body] [data-thing]`)];
    /* a pane with keys of its own (the project's files) hears them first: what it leaves comes on to here (`late`) */
    const own = (event: KeyboardEvent) => event.key !== ' ' && Boolean((event.target as Element | null)?.closest?.('[data-own-keys]'));
    const down = (event: KeyboardEvent, late = false) => {
      if (event.key === 'Tab') tabbed = true;
      if (placeInFront() !== place) return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key;
      // A popover handles Escape at window capture. It must not also take us out of the library.
      if (event.defaultPrevented || event.isComposing) return;
      if (largeCell.get() || document.querySelector('[role="dialog"][aria-modal="true"], .of-menu')) return;
      if (mod && !event.altKey && !event.shiftKey && key.toLowerCase() === 'f') { event.preventDefault(); event.stopPropagation(); const at = document.querySelector<HTMLInputElement>(`[data-library-page] [data-site-address], ${FILES_BAR} input:not([type="file"])`) ?? field.current; if (at) { at.focus(); at.select(); } else document.querySelector<HTMLElement>(`${FILES_BAR} [data-search-open]`)?.click(); return; }
      if (!late && own(event)) return;
      /* the page's own, and those pressed with the column beside it in hand (a category was just pressed there), or nothing;
         the column floating over the page has its own Esc */
      const from = event.target as Element | null;
      /* a mood board that is open has all but these for itself: what is picked on it is not thrown away with a key */
      if (document.querySelector(`${root} [data-board]`) && key !== 'Escape' && !(mod && !event.altKey && ['i', 'j'].includes(key.toLowerCase()))) return;
      /* beside a film nothing in hand is the film's: its arrows go from frame to frame */
      if (from?.closest && (from === document.body ? place === 'film' && (!held || held.isConnected) : !from.closest(hands))) return;
      if (from?.matches?.('input[type="range"]') && key.startsWith('Arrow')) return;
      if (isTextField(from) || (key === 'Escape' && document.querySelector('[data-project-sidebar]:not([data-docked])'))) return;
      const take = () => { event.preventDefault(); event.stopPropagation(); };
      /* one's folders, with the keyboard in them, have the arrows and Enter for themselves (FolderColumn) */
      if (!mod && key !== 'Escape' && from?.closest?.('[data-library-column]')) return;
      if (mod && !event.altKey) {
        const letter = key.toLowerCase();
        const all = place === 'film' ? desk.order.current.filter((one) => one.kind === 'file') : desk.order.current;
        if (letter === 'a' && all.length) { take(); setPicked({ list: together(all), anchor: all[0]!.key }); }
        /* beside a film: what has just been said here, else the film's own last step (its editor's key) */
        else if (letter === 'z' && !event.shiftKey && (place === 'page' || canUndoSaid())) { take(); void undoLast({ undone: t('libraryPage.undone'), failed: t('libraryPage.undoFailed') }); }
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
        const back = document.querySelector<HTMLElement>(`${root} [data-library-back]`);
        if (pickedNow().list.length) { take(); clearPicked(); } else if (likeCell.get()) { take(); likeCell.set(null); } else if (queryCell.get()) { take(); queryCell.set(''); } else if (narrowCell.get().length) { take(); narrowCell.set([]); } else if (alikeCell.get()) { take(); alikeCell.set(null); } else if (back) { take(); back.click(); } else if (keys.current) { take(); keys.current.leave(); } else if (!from?.closest?.('[data-side-page-host]')) { take(); (document.activeElement as HTMLElement | null)?.blur(); sideHistory.leave(); }
        return;
      }
      const focused = document.activeElement?.closest<HTMLElement>(`${root} [data-library-body] [data-thing]`) ?? null;
      const anchor = pickedNow<Thing>().anchor;
      const now = focused ?? (anchor ? document.querySelector<HTMLElement>(`${root} [data-library-body] [data-thing="${CSS.escape(anchor)}"]`) : null);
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
        /* the arrows pick (⇧: up to it), and play a song as they come to it */
        if (to && (event.shiftKey || !isPicked(to.key))) desk.press(to, { to: event.shiftKey });
        return;
      }
      if ((key === 'Enter' || (key === ' ' && (tabbed || !keys.current))) && from?.closest?.('button:not([data-thing]), [data-pack-guide] summary')) return;
      if (key === ' ') {
        const player = keys.current && projectTakesKey(event) ? keys.current : null;
        take();
        if (event.repeat) return;
        if (player) player.space();
        else if (thing && thing.kind !== 'file' && isHeard(thing)) hear(thing);
        else if (thing) desk.enlarge(thing);
        return;
      }
      if (keys.current && key === 'Enter') {
        take();
        if (pickedNow().list.length) keys.current.enter(); else if (thing) desk.press(thing);
        return;
      }
      if (!thing) return;
      if (key === 'Enter') { take(); if (opens(thing)) desk.open(thing); else void desk.put(pickedNow<Thing>().list.length ? pickedNow<Thing>().list : [thing]); } else if ((key === 'Delete' || key === 'Backspace') && throwAway()) take();
    };
    const first = (event: KeyboardEvent) => down(event);
    const after = (event: KeyboardEvent) => { if (own(event) && !event.defaultPrevented) down(event, true); };
    const on = [['keydown', first, true], ['keydown', after, false], ['focusin', got, true], ['pointerdown', point, true]] as const;
    for (const [name, hear, capture] of on) document.addEventListener(name, hear as (event: Event) => void, capture);
    return () => { for (const [name, hear, capture] of on) document.removeEventListener(name, hear as (event: Event) => void, capture); };
  }, [desk, field, place, t]);
  return null;
}
