/**
 * A small window over the page, with what is behind it dimmed: Esc or a press beside it puts it away, and the keyboard
 * stays in it. What is said meanwhile is said in front of it, and ⌘Z goes back what the line there says.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { canUndoSaid, undoLast } from '@/lib/library-undo';
import { isTextField } from '../typing-target';
import veil from './ask.module.css';
import { Notice, windowsCell } from './Notice';
import css from './roles.module.css';

const FIELDS = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

export function Window({ label, width, onClose, children, ...data }: { label: string; width: number; onClose: () => void; children: React.ReactNode } & { [data: `data-${string}`]: string }) {
  const t = useT();
  const box = React.useRef<HTMLDivElement>(null);
  const [id] = React.useState(() => Symbol(label));
  React.useEffect(() => { windowsCell.set([...windowsCell.get(), id]); return () => windowsCell.set(windowsCell.get().filter((one) => one !== id)); }, [id]);
  const close = React.useRef(onClose);
  close.current = onClose;
  React.useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!box.current?.contains(before)) box.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      /* a menu or a panel of its own (the picker of a color), or the large view, has the keyboard while it is open */
      if (document.querySelector('.of-menu, [data-popover-panel], [data-asset-viewer]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close.current();
      } else if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'z' && !isTextField(event.target) && canUndoSaid()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        void undoLast({ undone: t('libraryPage.undone'), failed: t('libraryPage.undoFailed') });
      } else if (event.key === 'Tab') {
        const all = [...box.current?.querySelectorAll<HTMLElement>(FIELDS) ?? []];
        const [first, last] = [all[0], all.at(-1)];
        const now = document.activeElement;
        if (!first || !last) return;
        if (event.shiftKey ? now === first || now === box.current : now === last) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      }
    };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); before?.focus?.({ preventScroll: true }); };
  }, [t]);
  return createPortal(
    <div className={veil.veil} onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }} onKeyDown={(event) => event.stopPropagation()}>
      <div ref={box} className={css.window} style={{ width: `min(${width}px, calc(100vw - 48px))` }} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} {...data}>{children}</div>
      <Notice of={id} />
    </div>, document.body,
  );
}
