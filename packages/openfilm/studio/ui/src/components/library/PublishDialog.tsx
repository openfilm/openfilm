/**
 * A window over the publish page (its chapters, its 说明 in the large editor, the article it goes with), framed as the
 * app's other windows are (the shade, the raised card, its line and shadow: --dialog-*), its name at its top and × at
 * its right. It closes by × (and by Esc, nothing in it being lost: what is done in it is kept as it is done), never
 * by a click beside it (River, 2026-12-05). Put on the document's body, over everything.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useT } from '@/i18n';
import styles from './PublishDialog.module.css';

export function PublishDialog({ title, note, size = 'md', onClose, children, foot, tools, data, busy }: {
  title: string;
  /** a line under its name */
  note?: React.ReactNode;
  /** md: a list to pick from (560); lg: a player beside a list (1040); xl: a page to write (1120, as tall as it can be) */
  size?: 'md' | 'lg' | 'xl';
  onClose: () => void;
  busy?: boolean;
  children: React.ReactNode;
  /** along its foot */
  foot?: React.ReactNode;
  /** beside its name, before × */
  tools?: React.ReactNode;
  data?: Record<string, string>;
}) {
  const t = useT();
  const box = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  React.useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    /* the window, unless what is in it took the focus itself (the 说明's editor, opened to write in) */
    const r = requestAnimationFrame(() => { if (!box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true }); });
    return () => { cancelAnimationFrame(r); if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  return createPortal(
    <div className={styles.back}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className={styles.box} data-size={size} {...data}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.defaultPrevented) return;
          /* a menu or a field's own Esc first */
          if (document.querySelector('[data-popover-panel]')) return;
          e.preventDefault(); e.stopPropagation(); if (!busy) onClose();
        }}>
        <header className={styles.head}>
          <span className={styles.titles}>
            <h2 id={id}>{title}</h2>
            {note ? <p>{note}</p> : null}
          </span>
          {tools ? <span className={styles.tools}>{tools}</span> : null}
          <button type="button" className={styles.close} disabled={busy} onClick={onClose} aria-label={t('articleEditor.close')}><X size={18} strokeWidth={1.9} aria-hidden /></button>
        </header>
        <div className={styles.body}>{children}</div>
        {foot ? <footer className={styles.foot}>{foot}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}
