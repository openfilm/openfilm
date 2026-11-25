/**
 * How to publish to the Community, in OpenFilm itself (not on a site): what each kind of work is, what to prepare, its
 * limits, how it is reviewed, why one is sent back, and its licence, said simply; the four steps every kind goes
 * through; what people ask. Three ways in: the creator studio's 发布指南 page (all of it, a kind at a time,
 * PublishGuide), a short brief at the top of each publish form (GuideBrief), and that kind's whole guide over the form
 * without leaving it (GuideSheet).
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Blocks, Boxes, Clapperboard, Sparkles, X, type LucideIcon } from 'lucide-react';
import { useT } from '@/i18n';
import { askPublishKind } from '@/lib/community-share';
import { WorkTabs } from './Store';
import styles from './PublishGuide.module.css';

export type GuideKind = 'film' | 'plugin' | 'skill' | 'assets';
/* in the order the Community lists them everywhere */
export const GUIDE_KINDS: readonly GuideKind[] = ['film', 'plugin', 'skill', 'assets'];
const MARK: Record<GuideKind, LucideIcon> = { film: Clapperboard, plugin: Blocks, skill: Sparkles, assets: Boxes };
/* what Publish opens for each (plugins and skills share one form) */
const PUBLISH: Record<GuideKind, 'film' | 'code' | 'pack'> = { film: 'film', plugin: 'code', skill: 'code', assets: 'pack' };

/** A kind's guide: what it is, then what to prepare, its limits, its review, why one is sent back, its licence. */
function KindGuide({ kind, onPublish }: { kind: GuideKind; onPublish?: (() => void) | undefined }) {
  const t = useT();
  const k = (key: string) => t(`publishGuide.${kind}_${key}`);
  const list = (key: string) => [1, 2, 3].map((n) => k(`${key}${n}`)).filter((line) => line && !line.startsWith('publishGuide.'));
  const Mark = MARK[kind];
  return (
    <article className={styles.kind} data-guide-kind={kind}>
      <header className={styles.kindHead}>
        <span className={styles.kindMark}><Mark size={22} strokeWidth={1.7} aria-hidden /></span>
        <div>
          <h2>{t(`publishGuide.name_${kind}`)}</h2>
          <p>{k('what')}</p>
        </div>
        {onPublish ? <button type="button" className={styles.publish} onClick={onPublish} data-guide-publish={kind}>{t(`publishGuide.publish_${kind}`)}</button> : null}
      </header>
      <div className={styles.parts}>
        <section>
          <h3>{t('publishGuide.prepare')}</h3>
          <ol>{list('prepare').map((line) => <li key={line}>{line}</li>)}</ol>
        </section>
        <section>
          <h3>{t('publishGuide.limits')}</h3>
          <p>{k('limits')}</p>
        </section>
        <section>
          <h3>{t('publishGuide.review')}</h3>
          <p>{k('review')}</p>
        </section>
        <section>
          <h3>{t('publishGuide.declined')}</h3>
          <ul>{list('declined').map((line) => <li key={line}>{line}</li>)}</ul>
        </section>
        <section>
          <h3>{t('publishGuide.license')}</h3>
          <p>{k('license')}</p>
        </section>
      </div>
    </article>
  );
}

/** The creator studio's 发布指南: the four steps, a kind at a time (`kind`: the one shown first), what people ask. */
export function PublishGuide({ kind = 'film' }: { kind?: GuideKind }) {
  const t = useT();
  const [at, setAt] = React.useState<GuideKind>(kind);
  React.useEffect(() => { setAt(kind); }, [kind]);
  return (
    <div className={styles.guide} data-publish-guide="">
      <ol className={styles.steps}>
        {[1, 2, 3, 4].map((n) => (
          <li key={n}>
            <span className={styles.stepN}>{n}</span>
            <b>{t(`publishGuide.step${n}Name`)}</b>
            <p>{t(`publishGuide.step${n}Text`)}</p>
          </li>
        ))}
      </ol>
      <div>
        <WorkTabs tabs={GUIDE_KINDS.map((k) => ({ id: k, label: t(`publishGuide.name_${k}`) }))} at={at} onAt={setAt} />
        <KindGuide key={at} kind={at} onPublish={() => askPublishKind(PUBLISH[at])} />
      </div>
      <section className={styles.faq}>
        <h2>{t('publishGuide.faqTitle')}</h2>
        <dl>
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n}>
              <dt>{t(`publishGuide.q${n}`)}</dt>
              <dd>{t(`publishGuide.a${n}`)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

/** A kind's whole guide over a publish form, without leaving it (Esc, the cross or a press beside it closes it). */
export function GuideSheet({ kind, onClose }: { kind: GuideKind; onClose: () => void }) {
  const t = useT();
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  return createPortal(
    <div className={styles.back} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-guide-sheet={kind}>
      <div role="dialog" aria-modal="true" aria-label={t('studio.guide')} className={styles.sheet}>
        <button type="button" className={styles.close} aria-label={t('works.close')} onClick={onClose}><X size={18} aria-hidden /></button>
        <KindGuide kind={kind} />
      </div>
    </div>,
    document.body,
  );
}

/**
 * The top of a publish form: what this kind needs, in two lines, and its whole guide a press away (GuideSheet), so the
 * rules are read where the work is published, not looked for elsewhere.
 */
export function GuideBrief({ kind }: { kind: GuideKind }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  return (
    <div className={styles.brief} data-guide-brief={kind}>
      <BookOpen size={16} strokeWidth={1.8} aria-hidden className={styles.briefMark} />
      <p><b>{t(`publishGuide.brief_${kind}`)}</b> <span>{t(`publishGuide.${kind}_limits`)}</span></p>
      <button type="button" onClick={() => setOpen(true)}>{t('publishGuide.seeAll')}</button>
      {open ? <GuideSheet kind={kind} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}
