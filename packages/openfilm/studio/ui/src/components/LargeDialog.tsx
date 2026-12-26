/**
 * A large window with a side: Settings, Features. One frame, so every such window reads the same: its size
 * (dialog-chrome), the side on the left (264 px, the panel color in dark mode) with its search
 * and its places, the page on the right (the raised color) with Close in its corner. `compact`: Settings' own size, no
 * wider than its rows read well at, its title staying at the top as the page goes under it. It is put on the
 * document's body, over the app's chat as well as Studio. Esc pressed in it is its own, before Studio's keys under it
 * (a menu open in it, a card over it or a field takes it first): `onEscape` (a page going back), else it closes; Tab
 * stays in it.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { COMPACT_DIALOG, COMPACT_DIALOG_SIDE, LARGE_DIALOG, LARGE_DIALOG_SIDE } from './dialog-chrome';

/** Whether the window around is the compact one: its search, places and page drawn to its size, Settings' controls light. */
const Compact = React.createContext(false);
export const useCompactDialog = () => React.useContext(Compact);

/* The large windows open, the top one last, each with what its Esc does. */
const opened: Array<{ element: () => HTMLElement | null; escape: () => void }> = [];
/* Esc pressed in the top window is its own, before Studio's keys for what is under it (keyframes or a mask picked
   in the editor take Esc on the window as it is pressed): so this listens from the start, ahead of them. Left to the
   window's own way (below) when a menu is open, another dialog is over it, or a field has the key. */
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    const top = opened[opened.length - 1];
    if (e.key !== 'Escape' || !top) return;
    const el = e.target as HTMLElement | null;
    const element = top.element();
    if (!element || !el || !element.contains(el)) return;
    if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    /* another dialog shown over it (or in it) has the key, the focus left under it or not: a modal one's window, or an
       embedded one's (the Community page, which is no dialog itself) followers list, About, a card it opened */
    if (document.querySelector('[data-popover-panel]')) return;
    if ([...document.querySelectorAll<HTMLElement>('[aria-modal="true"], [role="dialog"]')].some((d) => d !== element && d.getClientRects().length > 0)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    top.escape();
  }, true);
}

export function LargeDialog({ label, labelledBy, onClose, onEscape, side, children, closeLabel, focusFirst, embedded = false, noClose = false, rise = false, compact = false }: {
  /** what the window is called, when no heading in it names it (`labelledBy`) */
  label?: string;
  labelledBy?: string;
  onClose: () => void;
  /** Esc: true when it was taken (a page went back), else the window closes */
  onEscape?: () => boolean;
  /** its side (none: the page takes the whole window, its own way between places at its top) */
  side?: React.ReactNode;
  children: React.ReactNode;
  closeLabel: string;
  /** what takes the keys as it opens (its search) */
  focusFirst?: React.RefObject<HTMLElement | null>;
  /**
   * Drawn where it is put, as a page (the desktop sidebar's, lib/side-page): no shade, no Close, Tab and the page under
   * it left free; Esc in it still goes back, then closes.
   */
  embedded?: boolean;
  /** its Close drawn by the page itself, where the page has it (the cover design's, in its side's head, as the export center's) */
  noClose?: boolean;
  /** it rises as it opens, as the export center does */
  rise?: boolean;
  /** Settings' size */
  compact?: boolean;
}) {
  const dialog = React.useRef<HTMLDivElement>(null);
  const latest = React.useRef({ onClose, onEscape });
  latest.current = { onClose, onEscape };
  const escape = (e: KeyboardEvent | React.KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    if (!latest.current.onEscape?.()) latest.current.onClose();
  };
  React.useEffect(() => {
    const entry = { element: () => dialog.current, escape: () => { if (!latest.current.onEscape?.()) latest.current.onClose(); } };
    opened.push(entry);
    if (embedded) {
      const r = requestAnimationFrame(() => (focusFirst?.current ?? dialog.current)?.focus({ preventScroll: true }));
      return () => { opened.splice(opened.indexOf(entry), 1); cancelAnimationFrame(r); };
    }
    const previousFocus = document.activeElement as HTMLElement | null;
    /* the keys while nothing in the window has them (Esc), and Tab kept in it */
    const onKey = (e: KeyboardEvent) => {
      if (dialog.current?.contains(document.activeElement)) {
        if (e.key !== 'Tab') return;
        const focusable = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex="0"]'))
          .filter((element) => element.getClientRects().length > 0);
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
        return;
      }
      escape(e);
    };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const r = requestAnimationFrame(() => (focusFirst?.current ?? dialog.current)?.focus());
    return () => {
      opened.splice(opened.indexOf(entry), 1);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      cancelAnimationFrame(r);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const nav = side ? <nav aria-label={label} className={`${compact ? COMPACT_DIALOG_SIDE : LARGE_DIALOG_SIDE} quiet-scroll overflow-y-auto px-3 pb-4 pt-3`}>{side}</nav> : null;
  if (embedded) return (
    <div ref={dialog} role="region" tabIndex={-1} {...(labelledBy ? { 'aria-labelledby': labelledBy } : { 'aria-label': label })}
      onKeyDown={escape} className="flex min-h-0 min-w-0 flex-1 bg-[var(--dialog-main)] outline-none">
      {nav}
      <div className="relative flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
  return createPortal(
    <Compact.Provider value={compact}>
    <div className="fixed inset-0 z-[10050] grid place-items-center bg-[var(--dialog-shade)] p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {/* Esc pressed in the window is its own, before Studio's keys under it (a picked clip let go, a toast) */}
      <div ref={dialog} role="dialog" aria-modal="true" tabIndex={-1} {...(labelledBy ? { 'aria-labelledby': labelledBy } : { 'aria-label': label })}
        onKeyDown={escape} className={`${compact ? COMPACT_DIALOG : LARGE_DIALOG} outline-none`}
        style={rise ? { animation: 'openfilm-rise 0.22s cubic-bezier(0.2, 0.8, 0.2, 1) both' } : undefined}>
        {nav}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {noClose ? null : (
            <button type="button" onClick={onClose} aria-label={closeLabel}
              className={`absolute z-10 flex items-center ${compact ? 'right-3.5 top-3.5 h-8 w-8' : 'right-4 top-4 h-9 w-9'} justify-center rounded-[8px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]`}>
              <X size={compact ? 17 : 19} strokeWidth={1.75} />
            </button>
          )}
          {children}
        </div>
      </div>
    </div>
    </Compact.Provider>,
    document.body,
  );
}

/** The side's search, at its top. */
export const LargeDialogSearch = React.forwardRef<HTMLInputElement, { value: string; onChange: (value: string) => void; placeholder: string }>(
  function LargeDialogSearch({ value, onChange, placeholder }, ref) {
    const compact = useCompactDialog();
    return (
      <label className={`flex shrink-0 items-center text-[var(--text-muted)] transition ${compact
        ? 'mb-1 h-8 gap-2.5 rounded-[8px] bg-[var(--bg-field)] px-2.5 focus-within:bg-[var(--bg-pressed)]'
        : 'mb-3 h-10 gap-2.5 rounded-[9px] border border-[var(--border)] px-3 focus-within:border-[var(--text-muted)]'}`}>
        <Search size={compact ? 15 : 17} strokeWidth={1.75} className="shrink-0" aria-hidden />
        <input ref={ref} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
          className={`min-w-0 flex-1 bg-transparent ${compact ? 'text-[13px]' : 'text-[15px]'} text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]`} />
      </label>
    );
  },
);

/** A group of the side's places, under a quiet name (none: no name). */
export function LargeDialogGroup({ title, children }: { title?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mt-3 flex flex-col gap-0.5">
      {title ? <div className="flex items-center px-2.5 pb-1.5 text-[13px] text-[var(--text-faint)]">{title}</div> : null}
      {children}
    </div>
  );
}

/** One of the side's places: its icon and its name; the one shown pressed; `inset`: one of the place above it. */
export function LargeDialogPlace({ icon, active, onClick, children, end, inset }: {
  icon: React.ReactNode; active: boolean; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; children: React.ReactNode; end?: React.ReactNode; inset?: boolean;
}) {
  const compact = useCompactDialog();
  return (
    <button type="button" aria-current={active ? 'page' : undefined} onClick={onClick}
      className={`flex min-w-0 items-center gap-3 ${compact ? 'rounded-[7px]' : 'rounded-[8px]'} pr-2.5 text-left transition ${compact ? 'h-[30px] !gap-2.5 pl-2.5 text-[13px]' : inset ? 'h-9 pl-9 text-[14.5px]' : 'h-10 pl-2.5 text-[15px]'} ${
        active ? `${compact ? 'bg-[var(--bg-field)]' : 'bg-[var(--bg-pressed)]'} text-[var(--text)]` : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
      }`}>
      <span className={`shrink-0 ${active ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'}`}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {end}
    </button>
  );
}

/** The page's column: in the middle of the room the window gives, its title over it. `untitled`: a compact window's page that begins with a head of its own, its title then only said. */
export function LargeDialogPage({ title, titleId, untitled = false, children, pageKey }: { title?: React.ReactNode; titleId?: string; untitled?: boolean; children: React.ReactNode; pageKey?: string }) {
  const compact = useCompactDialog();
  const [scrolled, setScrolled] = React.useState(false);
  React.useEffect(() => setScrolled(false), [pageKey]);
  if (compact) return (
    <>
      {/* beside the page, never over it: the account's frame does not take a press on a button something covers */}
      <div className={`flex ${untitled ? 'h-[50px]' : 'h-[62px]'} shrink-0 items-center border-b pl-11 pr-14 transition-colors`} style={{ borderColor: scrolled ? 'var(--settings-line)' : 'transparent' }}>
        <div className="mx-auto w-full max-w-[680px] pr-6">
          {title ? <h2 id={titleId} className={untitled ? 'sr-only' : 'text-[17px] font-medium tracking-[-0.01em] text-[var(--text)]'}>{title}</h2> : null}
        </div>
      </div>
      <div key={pageKey} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 2)} className={`quiet-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-11 pb-14 ${untitled ? '' : 'pt-4'} [scrollbar-gutter:stable]`}>
        <div className="mx-auto w-full max-w-[680px]">{children}</div>
      </div>
    </>
  );
  return (
    <div key={pageKey} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-10 pb-12 pt-9">
      <div className="mx-auto w-full max-w-[920px]">
        {title ? <h2 id={titleId} className="mb-7 text-[22px] font-semibold tracking-[-0.015em] text-[var(--text)]">{title}</h2> : null}
        {children}
      </div>
    </div>
  );
}
