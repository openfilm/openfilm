import { participationLabels } from './i18n/participation';
import { useEffect, useRef, type ReactNode } from 'react';
import { X, RotateCw } from 'lucide-react';
import { handToChat } from '@/lib/chat-hand';
import { closePlugins } from '@/lib/plugins-window';
import { sideHistory } from '@/lib/side-history';
import { festivalModal } from './dialog';
import { demoMode, changeGuestPage } from './campaign';
import styles from './Participation.module.css';

export function beginFilm(words = '') {
  if (words) handToChat({ files: [], words });
  changeGuestPage(null);
  closePlugins();
  sideHistory.open({ page: 'home' });
}

/** `hold`: something is being made or written here, so a stray click beside it or an Escape does not throw it away; its X does. */
export function Participation({ en, title, close, children, ink = false, headingAction, className = '', hold = false }: {
  en: boolean; title: string; close: () => void; children: ReactNode; ink?: boolean; className?: string; headingAction?: ReactNode; hold?: boolean;
}) {
  const words = participationLabels(en);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog {...festivalModal} className={styles.dialog + ' ' + className} lang={en ? 'en' : 'zh-CN'} data-ink={ink || undefined}
    ref={ref} aria-label={title} onCancel={e => { if (hold) e.preventDefault(); else close(); }}
    onKeyDown={e => { festivalModal.onKeyDown(e); if (hold && e.key === 'Escape') e.preventDefault(); }} onClick={e => {
      if (hold) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (e.target === ref.current && (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)) close();
    }}>
    <div className={styles.body}>
      <header><h2>{title}</h2>{headingAction}<button type="button" onClick={close} aria-label={words.close}><X size={18}/></button></header>
      {children}
      {demoMode && <small className={styles.demo}>{words.preview}</small>}
    </div>
  </dialog>;
}

export function Notice({busy, error, refresh, en}: {busy: boolean; error: string; refresh: () => void; en: boolean}) {
  const words = participationLabels(en);
  return error ? <p role="alert" className={styles.error}>{error}
    <button onClick={() => refresh()} type="button"><RotateCw size={13}/>{words.refresh}</button></p>
    : busy ? <small role="status">{words.waiting}</small> : null;
}
