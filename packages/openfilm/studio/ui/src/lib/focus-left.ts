/**
 * What floats over the page (a popover, a context menu, the sidebar's preview) closes once the focus leaves the page for
 * somewhere else in it or in the app: a frame of the page (the stage, a film) or another part of the app (the Browser
 * beside the page, another of its windows) takes a click without the page hearing a press, only its window's blur.
 * Another app taking the focus blurs the window the same way, and there it stays as it was: a screenshot tool takes the
 * focus to picture it (WeChat's, River 2026-12-14: "as soon as WeChat takes a screenshot it hides").
 */
import { studioHost } from './host.ts';

export type FocusPlace = {
  win: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  doc: Pick<Document, 'activeElement' | 'hasFocus'>;
  /** one of the app's windows has the focus (undefined: no app around the page, a browser's tab) */
  appFocused: () => Promise<boolean> | undefined;
};

const thisPage = (): FocusPlace => ({ win: window, doc: document, appFocused: () => studioHost?.appFocused?.() });

/* the focus in a frame of the page: the page's own element for it is the one focused */
const FRAME = /^(IFRAME|FRAME|OBJECT|EMBED)$/;

/** `leave` each time the focus leaves the page for elsewhere in it or in the app, not another app; returns how to stop. */
export function onFocusLeft(leave: () => void, place: FocusPlace = thisPage()): () => void {
  let live = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const blur = () => {
    clearTimeout(timer);
    /* where the focus went is known once the blur is over */
    timer = setTimeout(() => {
      if (!live) return;
      if (FRAME.test(place.doc.activeElement?.tagName ?? '')) { leave(); return; }
      void Promise.resolve(place.appFocused()).then(
        (inApp) => { if (live && inApp === true && !place.doc.hasFocus()) leave(); },
        () => {},
      );
    }, 0);
  };
  place.win.addEventListener('blur', blur);
  return () => {
    live = false;
    clearTimeout(timer);
    place.win.removeEventListener('blur', blur);
  };
}
