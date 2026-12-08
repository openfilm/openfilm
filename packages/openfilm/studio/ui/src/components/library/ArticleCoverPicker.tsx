/**
 * Choosing an article's cover, as Notion's Change cover does: a panel under the button with the default covers
 * (gradients, film looks, plain colours: lib/article-covers), a picture of one's own (picked or dropped on it), or one
 * from a link; Remove at its top. A cover is not needed: an article published with none gets its own. `drawn` false:
 * only a picture of one's own or a link's (the editor's: OpenFilm's drawn covers show in no list nor on a post's page).
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ImageUp, Loader2 } from 'lucide-react';
import { useT } from '@/i18n';
import { COVER_STYLES, coverThumb, type CoverGroup } from '@/lib/article-covers';
import styles from './ArticleCoverPicker.module.css';

const GROUPS: readonly CoverGroup[] = ['gradient', 'film', 'solid'];
const WIDTH = 468;

/* the gallery's small pictures, drawn once a run */
const thumbs = new Map<string, string>();
const thumbOf = (id: string) => {
  let got = thumbs.get(id);
  if (!got) { got = coverThumb(id); thumbs.set(id, got); }
  return got;
};

export interface CoverPickerProps {
  /** the button it opens under */
  anchor: DOMRect;
  /** the default cover on now (its id), if one is */
  current: string | null;
  /** a cover is on (Remove offered) */
  covered: boolean;
  /** the default covers offered (their tab first); false: a picture of one's own or a link's only */
  drawn?: boolean;
  onPick: (id: string) => void;
  onFile: (file: File) => Promise<void>;
  onLink: (url: string) => Promise<void>;
  onRemove: () => void;
  onClose: () => void;
}

export function CoverPicker({ anchor, current, covered, drawn = true, onPick, onFile, onLink, onRemove, onClose }: CoverPickerProps) {
  const t = useT();
  const [tab, setTab] = React.useState<'gallery' | 'upload' | 'link'>(drawn ? 'gallery' : 'upload');
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [link, setLink] = React.useState('');
  const [over, setOver] = React.useState(false);
  const box = React.useRef<HTMLDivElement>(null);

  /* closed by Esc or a press outside it, as a menu is */
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } };
    const press = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', press, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', press, true); };
  }, [onClose]);

  /* under the button, kept inside the window; above it when there is no room under */
  const left = Math.max(12, Math.min(anchor.left, window.innerWidth - WIDTH - 12));
  const below = window.innerHeight - anchor.bottom > 380 || anchor.top < 380;
  const place: React.CSSProperties = below ? { left, top: anchor.bottom + 8 } : { left, bottom: window.innerHeight - anchor.top + 8 };

  const run = async (work: () => Promise<void>, problem: string) => {
    setBusy(true); setFailed(null);
    try { await work(); onClose(); } catch { setFailed(problem); } finally { setBusy(false); }
  };
  const pickFile = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => { const file = input.files?.[0]; if (file) void run(() => onFile(file), t('articleEditor.uploadFailed')); };
    input.click();
  };

  return createPortal(
    <div ref={box} className={styles.picker} style={{ ...place, width: WIDTH }} role="dialog" aria-label={t('articleEditor.changeCover')} data-cover-picker="">
      <div className={styles.tabs} role="tablist">
        {(drawn ? (['gallery', 'upload', 'link'] as const) : (['upload', 'link'] as const)).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setFailed(null); }} data-cover-tab={k}>{t(`articleEditor.cover_${k}`)}</button>
        ))}
        <span className={styles.fill} />
        {covered ? <button type="button" className={styles.remove} onClick={() => { onRemove(); onClose(); }} data-cover-remove="">{t('articleEditor.coverRemove')}</button> : null}
      </div>

      {tab === 'gallery' ? (
        <div className={styles.gallery}>
          {GROUPS.map((group) => (
            <section key={group}>
              <h3>{t(`articleEditor.coverGroup_${group}`)}</h3>
              <div className={styles.grid}>
                {COVER_STYLES.filter((s) => s.group === group).map((s) => {
                  const name = t(`articleEditor.coverStyle_${s.id}`);
                  return (
                    <button key={s.id} type="button" className={styles.thumb} aria-pressed={current === s.id} title={name} aria-label={name}
                      onClick={() => { onPick(s.id); onClose(); }} data-cover-style={s.id}>
                      <img src={thumbOf(s.id)} alt="" />
                      {current === s.id ? <span className={styles.on}><Check size={13} strokeWidth={3} aria-hidden /></span> : null}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : tab === 'upload' ? (
        <div className={styles.pane}>
          <div className={styles.drop} data-over={over || undefined}
            onDragOver={(e) => { if ([...e.dataTransfer.items].some((i) => i.type.startsWith('image/'))) { e.preventDefault(); setOver(true); } }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault(); setOver(false);
              const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'));
              if (file) void run(() => onFile(file), t('articleEditor.uploadFailed'));
            }}>
            <button type="button" className={styles.primary} onClick={pickFile} disabled={busy} data-cover-upload="">
              {busy ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <ImageUp size={15} aria-hidden />}{t('articleEditor.coverUploadButton')}
            </button>
            <p>{t('articleEditor.coverUploadHint')}</p>
          </div>
          {failed ? <p className={styles.failed} role="alert">{failed}</p> : null}
        </div>
      ) : (
        <form className={styles.pane} onSubmit={(e) => { e.preventDefault(); const url = link.trim(); if (/^https?:\/\//i.test(url)) void run(() => onLink(url), t('articleEditor.coverLinkFailed')); }}>
          <input className={styles.link} type="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder={t('articleEditor.coverLinkPlaceholder')} autoFocus spellCheck={false} />
          <button type="submit" className={styles.primary} disabled={busy || !/^https?:\/\/\S+$/i.test(link.trim())} data-cover-link="">
            {busy ? <Loader2 size={15} className={styles.spin} aria-hidden /> : null}{t('articleEditor.coverLinkUse')}
          </button>
          {failed ? <p className={styles.failed} role="alert">{failed}</p> : null}
        </form>
      )}
    </div>,
    document.body,
  );
}
