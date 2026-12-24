/**
 * The frame of a dialog of Chat's home (SceneDialog, FilmDialog): what it makes is shown at the left, what there is to
 * give it stands at the right. Files dropped anywhere in the window are the dialog's. ← and → go to the ones beside the
 * one open, in the row it was opened from; Escape and a press outside close it.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, CircleArrowDown, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { dropped, filesIn } from '@/lib/held-files';
import styles from './Dialog.module.css';

/** What every dialog of the home is told: how it is left, what it was opened from, and the ones beside it (none: it is the first, or the last). */
export interface Left { onClose: () => void; /** in its card: the focus goes back there */ from?: React.RefObject<HTMLElement | null> | undefined; onPrevious?: (() => void) | undefined; onNext?: (() => void) | undefined }

/* a choice (a set of radio buttons) is one stop: the one chosen */
const FOCUSABLE = 'button:not(:disabled):not([tabindex="-1"]), textarea, input:not([hidden]):not([type="radio"]), input[type="radio"]:checked';
const writing = (el: Element | null) => el instanceof HTMLElement && el.matches('textarea, input');

export function HomeDialog({ label, onClose, from, onPrevious, onNext, onFiles, children }: Left & {
  /** the id of the words that name it */
  label: string;
  /** files dropped on it; none: it takes no files */
  onFiles?: ((files: File[]) => void) | undefined; children: React.ReactNode;
}) {
  const t = useT();
  const language = useLanguage();
  const shade = React.useRef<HTMLDivElement>(null);
  const [over, setOver] = React.useState(false);
  /* what had the focus before anything in here took it */
  const [before] = React.useState(() => document.activeElement as HTMLElement | null);
  const now = React.useRef({ onClose, onPrevious, onNext });
  now.current = { onClose, onPrevious, onNext };
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        /* the one it is typed with first (a Chinese word being chosen) */
        if (event.isComposing) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        now.current.onClose();
        return;
      }
      const beside = event.key === 'ArrowLeft' ? now.current.onPrevious : event.key === 'ArrowRight' ? now.current.onNext : undefined;
      if (beside && !event.metaKey && !event.ctrlKey && !event.altKey && !writing(document.activeElement)) { event.preventDefault(); beside(); return; }
      if (event.key !== 'Tab') return;
      const all = [...(shade.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => el.offsetParent !== null);
      const first = all[0], last = all.at(-1), at = document.activeElement;
      if (!shade.current?.contains(at) || (event.shiftKey ? at === first : at === last)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      const back = from?.current?.closest('button') ?? before;
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const holdsFiles = (event: React.DragEvent) => event.dataTransfer.types.includes('Files');
  return createPortal(
    <div ref={shade} className={styles.shade}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
      /* what is dropped anywhere is the dialog's; nothing of it is the page's under it */
      onDragOver={(event) => { event.stopPropagation(); if (!onFiles || !holdsFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(true); }}
      onDragLeave={(event) => { event.stopPropagation(); if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(event) => {
        event.stopPropagation();
        if (!onFiles || !holdsFiles(event)) return;
        event.preventDefault();
        setOver(false);
        const { files, folders } = dropped(event.dataTransfer);
        void Promise.all(folders.map(filesIn)).catch(() => []).then((inThem) => onFiles([...files, ...inThem.flat()]));
      }}>
      {onPrevious ? <button type="button" className={styles.beside} data-side="start" aria-label={t('chatHome.earlier')} onClick={onPrevious} data-scene-previous=""><ChevronLeft size={22} aria-hidden /></button> : null}
      <div role="dialog" aria-modal="true" aria-labelledby={label} lang={language} className={styles.dialog} data-over={over || undefined}>
        {children}
        <button type="button" className={styles.close} aria-label={t('chatHome.close')} onClick={onClose}><X size={18} aria-hidden /></button>
        {over ? <div className={styles.letGo} aria-hidden><CircleArrowDown size={30} strokeWidth={1.7} /><b>{t('chatHome.letGo')}</b></div> : null}
      </div>
      {onNext ? <button type="button" className={styles.beside} data-side="end" aria-label={t('chatHome.later')} onClick={onNext} data-scene-next=""><ChevronRight size={22} aria-hidden /></button> : null}
    </div>,
    document.body,
  );
}
