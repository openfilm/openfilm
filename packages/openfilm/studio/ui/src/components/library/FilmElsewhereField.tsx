/**
 * Where else a film can be watched, on its publish page (lib/film-elsewhere): its address on each platform it was
 * posted on, a chip with the platform's mark and name and a ×. An address pasted, bare or in the words a platform's app
 * copies around it, is taken at once, one typed as Enter is pressed or the box is left; one that is no film's on a
 * platform known here stays in the box, and why is said. Backspace in the empty box takes the last one out.
 *
 * `link`: the film's own page on openfilm.dev, once it is listed: copied here, to go in those posts, so that each way
 * leads to the other (River, 2026-12-27: "update the links of the same video on other social media as one publishes or
 * edits, so that people come both ways").
 */
import * as React from 'react';
import { Check, Copy, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { ELSEWHERE_MOST, elsewhereShown, withElsewhere } from '@/lib/film-elsewhere';
import { platformName } from '@/lib/social-links';
import { SocialMark } from './SocialLinks';
import styles from './FilmModelField.module.css';
import page from './FilmPublishPage.module.css';

export function FilmElsewhereField({ links, onChange, link }: { links: string[]; onChange: (next: string[]) => void; link: string | null }) {
  const t = useT();
  const language = useLanguage();
  const [text, setText] = React.useState('');
  const [why, setWhy] = React.useState<'unknown' | 'page' | null>(null);
  const [copied, setCopied] = React.useState(false);
  React.useEffect(() => { if (!copied) return undefined; const timer = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(timer); }, [copied]);
  const input = React.useRef<HTMLInputElement>(null);
  const shown = elsewhereShown(links);
  const full = shown.length >= ELSEWHERE_MOST;
  /** Taken in: true when something of it was, or it was empty. */
  const take = (said: string): boolean => {
    if (!said.trim()) { setWhy(null); return true; }
    const kept = shown.map((one) => one.href), next = withElsewhere(kept, said);
    setWhy(next.why);
    if (next.list.length > kept.length) onChange(next.list);
    const done = next.why === null || next.list.length > kept.length;
    if (done) setText('');
    return done;
  };
  return (
    <>
      <div className={page.field} data-over={why ?? undefined} data-film-field="elsewhere">
        <span className={page.label}>{t('filmPublish.elsewhere')}<em>{t('filmPublish.elsewhereOptional')}</em></span>
        <div className={styles.box} data-film-elsewhere="" onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); input.current?.focus(); } }}>
          {shown.map(({ href, platform }) => {
            const name = platformName(platform, language);
            return (
              <span key={href} className={styles.chip} title={href} data-film-elsewhere-link={platform.id}>
                <SocialMark platform={platform} size={16} />
                <span className={styles.chipName}>{name}</span>
                <button type="button" onClick={() => { onChange(shown.filter((one) => one.href !== href).map((one) => one.href)); input.current?.focus(); }}
                  aria-label={t('filmPublish.modelRemove').replace('{name}', name)}><X size={12} aria-hidden /></button>
              </span>
            );
          })}
          {full ? <span className={styles.full}>{t('filmPublish.modelsFull').replace('{max}', String(ELSEWHERE_MOST))}</span> : (
            <input ref={input} value={text} spellCheck={false} autoComplete="off" inputMode="url" aria-label={t('filmPublish.elsewhere')} aria-invalid={why ? true : undefined}
              placeholder={t(shown.length ? 'filmPublish.elsewhereMore' : 'filmPublish.elsewherePlaceholder')}
              onChange={(e) => { setText(e.target.value); setWhy(null); }}
              onPaste={(e) => {
                const said = e.clipboardData.getData('text');
                /* into words being typed it goes as it is */
                if (text.trim() || !said.trim()) return;
                e.preventDefault();
                if (!take(said)) setText(said.replace(/\s+/g, ' ').trim());
              }}
              onBlur={() => take(text)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') { e.preventDefault(); take(text); }
                else if (e.key === 'Backspace' && !text && shown.length) onChange(shown.slice(0, -1).map((one) => one.href));
              }} data-film-elsewhere-input="" />
          )}
        </div>
      </div>
      <p className={page.fieldFoot} role={why ? 'status' : undefined} data-problem={why ?? undefined}>
        {t(why === 'page' ? 'filmPublish.elsewherePage' : why ? 'filmPublish.elsewhereUnknown' : 'filmPublish.elsewhereHint')}
        {link && !why ? (
          <button type="button" className={page.footCopy} data-film-link-copy="" onClick={() => { void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => {}); }}>
            {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}{t(copied ? 'work.linkCopied' : 'filmPublish.elsewhereCopy')}
          </button>
        ) : null}
      </p>
    </>
  );
}
