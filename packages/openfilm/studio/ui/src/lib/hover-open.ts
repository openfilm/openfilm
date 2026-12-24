/** Pointer and keyboard interaction for the project sidebar and the menus it opens in portals. */
import React from 'react';
import { onFocusLeft } from './focus-left.ts';

export const PROJECT_SIDEBAR_WIDTH = 224;

const OPEN_MS = 120;
/* the sidebar docked or put away, for every project's page of the window (each tab is a page of its own) */
const DOCKED_KEY = 'openfilm.project-sidebar.docked';
const readDocked = () => { try { return localStorage.getItem(DOCKED_KEY) === '1'; } catch { return false; } };
const keepDocked = (docked: boolean) => { try { localStorage.setItem(DOCKED_KEY, docked ? '1' : '0'); } catch { /* private window */ } };
const CLOSE_MS = 220;

/*
 * Docked or put away: one answer for the page. A project's timelines are pages kept in the window together
 * (lib/navigate keepPages), each with its own sidebar's state: put away in the one in front, it is put away in every
 * one of them, so the one shown next never brings it back (nor one behind draws it over the page). Another tab's
 * page is told through storage.
 */
let dockedNow: boolean | null = null;
const dockedTold = new Set<() => void>();
const dockedGet = () => (dockedNow ??= readDocked());
function setDocked(next: boolean, keep = true) {
  if (keep) keepDocked(next);
  if (next === dockedGet()) return;
  dockedNow = next;
  for (const listener of [...dockedTold]) listener();
}
/** Docked for someone who never docked it nor put it away: Chat's places are all in it (lib/app-mode, as Chat is first shown). */
export function dockFirst() {
  try { if (localStorage.getItem(DOCKED_KEY) !== null) return; } catch { return; }
  keepDocked(true);
  /* a page that has read it already hears of it once it is drawn */
  if (dockedNow !== null) queueMicrotask(() => setDocked(true, false));
}
const dockedSubscribe = (listener: () => void) => { dockedTold.add(listener); return () => { dockedTold.delete(listener); }; };
if (typeof window !== 'undefined') window.addEventListener('storage', (event) => { if (event.key === DOCKED_KEY) setDocked(event.newValue === '1', false); });

export function useHoverOpen() {
  const corner = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const drawer = React.useRef<HTMLElement>(null);
  const docked = React.useSyncExternalStore(dockedSubscribe, dockedGet);
  /* over the page for a moment (a pointer at the corner), not docked: this page's own */
  const [previewing, setPreviewing] = React.useState(false);
  const mode: 'preview' | 'docked' | null = docked ? 'docked' : previewing ? 'preview' : null;
  /* docked, no preview is left to come back once it is put away */
  React.useEffect(() => { if (docked) setPreviewing(false); }, [docked]);
  const open = mode !== null;
  const timer = React.useRef<number | null>(null);
  const hoverSuppressed = React.useRef(false);
  const clear = React.useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  React.useEffect(() => clear, [clear]);
  const dismiss = React.useCallback(() => {
    clear();
    hoverSuppressed.current = Boolean(corner.current?.matches(':hover'));
    setPreviewing(false);
  }, [clear]);
  const dismissPreview = React.useCallback(() => {
    clear();
    setPreviewing(false);
  }, [clear]);
  const showPreview = () => {
    clear();
    if (!dockedGet()) setPreviewing(true);
  };
  const toggle = () => {
    if (docked) { setDocked(false); dismiss(); }
    else {
      clear();
      setPreviewing(false);
      setDocked(true);
    }
  };
  const hover = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse' || event.buttons || open || hoverSuppressed.current || timer.current !== null) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (corner.current?.matches(':hover') && !dockedGet()) setPreviewing(true);
    }, OPEN_MS);
  };
  const leaveCorner = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    hoverSuppressed.current = false;
    if (!open) clear();
  };
  const focusFirst = () => requestAnimationFrame(() => drawer.current?.querySelector<HTMLButtonElement>('button')?.focus());

  React.useEffect(() => {
    if (!open) return;
    const ownedPanels = () => Array.from(drawer.current?.querySelectorAll('[aria-haspopup][aria-expanded="true"][aria-controls]') ?? [])
      .map(control => document.getElementById(control.getAttribute('aria-controls')!))
      .filter((panel): panel is HTMLElement => panel !== null);
    const inside = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return false;
      if (corner.current?.contains(target) || drawer.current?.contains(target)) return true;
      // The session manager lives in a separate React root. Each menu trigger identifies the panel it opened.
      const portal = target.closest('[data-popover-panel]');
      return Boolean(portal && ownedPanels().some(panel => portal.contains(panel)));
    };
    const leave = () => {
      if (timer.current === null) timer.current = window.setTimeout(dismissPreview, CLOSE_MS);
    };
    const enter = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && inside(event.target)) clear();
    };
    const out = (event: PointerEvent) => {
      // Entering an iframe can end the event stream in this document. Schedule from the leaving side as well.
      if (event.pointerType === 'mouse' && inside(event.target) && !inside(event.relatedTarget)) leave();
    };
    const outside = (event: PointerEvent) => { if (!inside(event.target)) dismissPreview(); };
    let tabFrame = 0;
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Tab' && !docked) {
        cancelAnimationFrame(tabFrame);
        tabFrame = requestAnimationFrame(() => { if (!inside(document.activeElement)) dismissPreview(); });
      } else if (event.key === 'Escape' && (!docked || inside(document.activeElement)) && !ownedPanels().length) {
        event.preventDefault();
        if (docked) setDocked(false);
        dismiss();
        trigger.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener('keydown', keyDown);
    let stopLeft = () => {};
    if (!docked) {
      window.addEventListener('pointerover', enter, true);
      window.addEventListener('pointerout', out, true);
      window.addEventListener('pointerdown', outside, true);
      /* not for another app taking the focus: a screenshot tool pictures the sidebar as it was */
      stopLeft = onFocusLeft(dismissPreview);
    }
    return () => {
      cancelAnimationFrame(tabFrame);
      window.removeEventListener('pointerover', enter, true);
      window.removeEventListener('pointerout', out, true);
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', keyDown);
      stopLeft();
    };
  }, [open, docked, clear, dismiss, dismissPreview]);
  return { open, docked, corner, trigger, drawer, hover, leaveCorner, showPreview, toggle, dismissPreview, focusFirst };
}
