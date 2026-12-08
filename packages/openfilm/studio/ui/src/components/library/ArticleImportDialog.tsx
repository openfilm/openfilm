/**
 * Import's window, over the article being written (River, 2026-12-05: pressing Import should open a window that says
 * what can be brought in, not a bare file chooser). What it takes, each kind a card that opens the file chooser for
 * it, as Notion's Import lists its sources: Markdown or plain text, a web page, a Word document, Notion's export (lib/
 * article-import). Then a place to drop a file of any of them, and what happens to it: its first heading becomes the
 * title, its pictures come with it, an empty page becomes it and a written one has it added after. Closed by its ×, Esc
 * or a click beside it (nothing in it is lost; River, 2026-12-05: a click on the blank around it closes it); it closes
 * by itself once the file is in.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { FileArchive, FileCode2, FileText, Globe, Loader2, Upload, X } from 'lucide-react';
import { useT } from '@/i18n';
import { IMPORT_ACCEPT } from '@/lib/article-import';
import styles from './ArticleWritePage.module.css';

const KINDS = [
  { id: 'markdown', accept: '.md,.markdown,.txt', icon: FileCode2 },
  { id: 'html', accept: '.html,.htm', icon: Globe },
  { id: 'word', accept: '.docx', icon: FileText },
  { id: 'notion', accept: '.zip', icon: FileArchive },
] as const;

export function ArticleImportDialog({ busy, into, onFile, onClose }: {
  busy: boolean;
  /** the language it goes into, when it is not the original */
  into: string | null;
  onFile: (file: File) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [over, setOver] = React.useState(false);
  const choose = (accept: string) => {
    if (busy) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => { const file = input.files?.[0]; if (file) onFile(file); };
    input.click();
  };
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.of-menu')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  return createPortal(
    <div className={styles.back} data-article-import-window=""
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="article-import-title" className={`${styles.box} ${styles.importBox}`}>
        <header className={styles.boxHead}>
          <h2 id="article-import-title">{t('articleEditor.importTitle')}</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label={t('articleEditor.close')} title={t('articleEditor.close')} data-article-import-close=""><X size={17} aria-hidden /></button>
        </header>
        <div className={styles.importBody}>
          <p className={styles.importIntro}>{into ? t('articleEditor.importInto').replace('{lang}', into) : t('articleEditor.importIntro')}</p>
          {/* what it takes, each opening the chooser for its kind */}
          <div className={styles.importKinds}>
            {KINDS.map(({ id, accept, icon: Icon }) => (
              <button key={id} type="button" className={styles.importKind} onClick={() => choose(accept)} disabled={busy} data-article-import-kind={id}>
                <span className={styles.importMark} data-kind={id}><Icon size={20} aria-hidden /></span>
                <span className={styles.importWords}>
                  <b>{t(`articleEditor.import_${id}`)}</b>
                  <small>{t(`articleEditor.import_${id}Note`)}</small>
                </span>
              </button>
            ))}
          </div>
          {/* or a file of any of them dropped here */}
          <div className={styles.importDrop} data-over={over || undefined} data-article-import-drop=""
            onDragOver={(e) => { if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) { e.preventDefault(); setOver(true); } }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const file = e.dataTransfer.files[0]; if (file && !busy) onFile(file); }}>
            {busy ? (
              <><Loader2 size={20} className={styles.spin} aria-hidden /><b>{t('articleEditor.importing')}</b></>
            ) : (
              <>
                <Upload size={20} aria-hidden />
                <b>{t('articleEditor.importDrop')}</b>
                <button type="button" onClick={() => choose(IMPORT_ACCEPT)} data-article-import-choose="">{t('articleEditor.importChoose')}</button>
              </>
            )}
          </div>
          <ul className={styles.importRules}>
            <li>{t('articleEditor.importRuleTitle')}</li>
            <li>{t('articleEditor.importRulePictures')}</li>
            <li>{t('articleEditor.importRuleWhere')}</li>
          </ul>
        </div>
      </div>
    </div>,
    document.body,
  );
}
