/**
 * The one-line pill at the bottom center that goes away on its own (4s): "the button did nothing, and here is why"
 * (a notice), or something failed (an error: red text, role alert). A notice may carry one action, a button at its end
 * (it stays a little longer then).
 *
 *   const toast = useToast();
 *   toast.show('The video isn’t ready yet');   toast.showError('Rename failed. Please retry.');
 *   toast.show('Added to the top right', { label: 'Open', run: open });
 *   <Toast toast={toast.current} />
 */
import React from 'react';

/** A button at a notice's end: its words, and what it does (the notice goes with it). */
export type ToastAction = { label: string; run: () => void };
export type ToastMessage = { text: string; error?: boolean; action?: ToastAction };

const TOAST_MS = 4000;
const ACTION_MS = 6000;

export interface ToastState {
  /** What is showing now (null: nothing). */
  current: ToastMessage | null;
  /** Show a notice, with an action at its end if given; replaces whatever is showing and restarts the 4s. */
  show: (text: string, action?: ToastAction) => void;
  /** Show an error. */
  showError: (text: string) => void;
  clear: () => void;
}

export function useToast(): ToastState {
  const [current, setCurrent] = React.useState<ToastMessage | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const put = React.useCallback((message: ToastMessage | null) => {
    setCurrent(message);
    if (timer.current) clearTimeout(timer.current);
    timer.current = message ? setTimeout(() => setCurrent(null), message.action ? ACTION_MS : TOAST_MS) : null;
  }, []);
  const show = React.useCallback((text: string, action?: ToastAction) => put(action ? { text, action: { label: action.label, run: () => { put(null); action.run(); } } } : { text }), [put]);
  const showError = React.useCallback((text: string) => put({ text, error: true }), [put]);
  const clear = React.useCallback(() => put(null), [put]);
  return React.useMemo(() => ({ current, show, showError, clear }), [current, show, showError, clear]);
}

/** The part of the window the pill is centered in, by what is kept off each side (px): the editor's room beside the
    app's chat column (drawn over the page, which would hide half the pill under it). */
export type ToastRoom = { left: number; right: number; bottom: number };

export function Toast({ toast, room }: { toast: ToastMessage | null; room?: ToastRoom }) {
  if (!toast) return null;
  /* the middle of the room: left + (width - left - right) / 2 */
  const placed: React.CSSProperties = room ? { left: `calc((100% + ${room.left - room.right}px) / 2)`, bottom: 24 + room.bottom,
    maxWidth: `calc(100% - ${room.left + room.right + 32}px)` } : {};
  return (
    <div
      /* keyed by the text so a new message rises again instead of swapping silently */
      key={toast.text}
      role={toast.error ? 'alert' : 'status'}
      className={`pointer-events-none fixed bottom-6 left-1/2 z-[10200] -translate-x-1/2 rounded-full border bg-[var(--bg-raised)] px-4 py-2 text-[12.5px] font-medium shadow-[var(--shadow-lg)] ${
        toast.error ? 'border-[var(--err)]/40 text-[var(--err)]' : 'border-[var(--border)] text-[var(--text)]'
      }`}
      style={{ ...placed, animation: 'openfilm-rise 0.16s ease-out both' }}
    >
      {toast.text}
      {toast.action ? (
        <button type="button" onClick={toast.action.run}
          className="pointer-events-auto -my-1 -mr-2 ml-3 rounded-full px-2.5 py-1 font-semibold text-[var(--accent)] hover:bg-[var(--bg-hover)]">
          {toast.action.label}
        </button>
      ) : null}
    </div>
  );
}
