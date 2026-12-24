/** The same Library as the sidebar, over Chat's draft. No project exists until first send. */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Inbox, X } from 'lucide-react';
import { useT } from '@/i18n';
import type { HeldFile } from '@/lib/held-files';
import { LibraryPage } from '../LibraryPage';
import { Tooltip } from '../Tooltip';
import { useFileDialog } from './HeldFiles';
import styles from './AssetPicker.module.css';

interface Props {
  held: readonly HeldFile[];
  onPick: (files: readonly HeldFile[]) => void;
  onFiles: (files: File[]) => void;
  onReturn: () => void;
}

export function AssetPicker({ held, onPick, onFiles, onReturn }: Props) {
  const t = useT();
  const label = t('desktopNavigation.library');
  const [open, setOpen] = React.useState(false);
  const dialog = useFileDialog(onFiles);
  const panel = React.useRef<HTMLDivElement>(null);
  const close = React.useCallback(() => { setOpen(false); onReturn(); }, [onReturn]);

  React.useLayoutEffect(() => {
    if (open) panel.current?.focus({ preventScroll: true });
  }, [open]);
  React.useEffect(() => {
    if (!open) return;
    // Listen on the way back up. A viewer, a menu, or an edit in progress owns the first
    // Escape. Focus can be on body immediately after a portaled menu disappears.
    const key = (event: KeyboardEvent) => {
      const root = panel.current;
      if (!root || event.defaultPrevented || event.isComposing) return;
      if (!(event.target instanceof Node) || (event.target !== document.body && !root.contains(event.target))) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== 'Tab' || document.querySelector('[data-asset-viewer][aria-modal=true], [data-pack-details]')) return;
      const stops = [...root.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex], video[controls], audio[controls]')]
        .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length);
      const first = stops[0], last = stops.at(-1);
      if (!first || !last) return;
      if (event.target === root || event.target === document.body || event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, close]);

  return <>
    <Tooltip label={open ? undefined : label}>
      <button type="button" className={styles.trigger} data-home-assets="" aria-haspopup="dialog" aria-expanded={open}
        aria-label={label} onClick={() => setOpen(true)}>
        <Inbox size={16} strokeWidth={1.75} aria-hidden />
      </button>
    </Tooltip>
    {open && createPortal(
      <div className={styles.shade}
        // A portal still bubbles to the composer's click-to-focus and drop handlers in React.
        onMouseDown={event => event.stopPropagation()}
        onClick={event => { if (event.target === event.currentTarget) close(); }}
        onDragOver={event => { event.stopPropagation(); event.preventDefault(); }}
        onDragLeave={event => event.stopPropagation()}
        onDrop={event => { event.stopPropagation(); event.preventDefault(); }}>
        <div ref={panel} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={styles.panel} data-home-picker="">
          <LibraryPage projectId={null} home={{
            held,
            onPick: files => { onPick(files); close(); },
            onBrowse: () => { close(); dialog.open({ accept: '', many: true }); },
          }} />
          <button type="button" className={styles.close} data-home-picker-close="" aria-label={t('chatHome.close')} onClick={close}>
            <X size={16} strokeWidth={1.6} aria-hidden />
          </button>
        </div>
      </div>,
      document.body,
    )}
    {dialog.input}
  </>;
}
