/**
 * How to publish to the Community, in OpenFilm itself (not on a site): what each kind of work is, what to prepare, its
 * limits, how it is reviewed, why one is sent back (or, an article, taken down), and its licence, said simply; the
 * Community's rules; the four steps every kind goes through; what people ask. Three ways in: the creator studio's 创作指南
 * (a card for each kind and for the rules, each opening a page of its own: PublishGuide), a short brief at the top of
 * each publish form (GuideBrief), and that kind's whole guide over the form without leaving it (GuideSheet).
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, BookOpen, Scale, X } from 'lucide-react';
import { ARTICLE_ICON, AssetsIcon, FILM_ICON, PLUGIN_ICON, SKILL_ICON } from '../feature-kinds';
import { useT } from '@/i18n';
import { askPublishKind, type PublishKind } from '@/lib/community-share';
import { showPluginsLine } from '@/lib/plugins-window';
import styles from './PublishGuide.module.css';

export type GuideKind = 'film' | 'plugin' | 'skill' | 'assets' | 'article';
/** A page of the guide: a kind's, or the Community's rules. */
export type GuidePage = GuideKind | 'rules';
/* in the order the Community lists them everywhere (River, 2026-12-05: 影片，文章，插件，技能，素材), each its mark there */
export const GUIDE_KINDS: readonly GuideKind[] = ['film', 'article', 'plugin', 'skill', 'assets'];
const MARK: Record<GuidePage, React.ComponentType<{ size?: number; strokeWidth?: number }>> = { film: FILM_ICON, article: ARTICLE_ICON, plugin: PLUGIN_ICON, skill: SKILL_ICON, assets: AssetsIcon, rules: Scale };
/* each one's colour, its mark's on its card */
const TINT: Record<GuidePage, string> = { film: '#f2b36b', plugin: '#9db7ff', skill: '#c9a7ff', assets: '#8fd6a8', article: '#7fd1d6', rules: '#c8c8cf' };
/* what Publish opens for each (as the Community's Publish menu does) */
const PUBLISH: Record<GuideKind, [PublishKind, string?]> = { film: ['film'], plugin: ['code', 'plugin'], skill: ['code', 'skill'], assets: ['pack'], article: ['tutorial'] };

/** A kind's guide: what it is, then what to prepare, its limits, its review, why one is sent back (an article: taken down), its licence. */
export function KindGuide({ kind, onPublish }: { kind: GuideKind; onPublish?: (() => void) | undefined }) {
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
          <h3>{t(kind === 'article' ? 'publishGuide.takenDown' : 'publishGuide.declined')}</h3>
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

/** The Community's rules, for every work and comment: what may be published, what may not, reporting, takedowns and appeals. */
function RulesGuide() {
  const t = useT();
  const k = (key: string) => t(`publishGuide.${key}`);
  return (
    <article className={styles.kind} data-guide-kind="rules">
      <header className={styles.kindHead}>
        <span className={styles.kindMark}><Scale size={22} strokeWidth={1.7} aria-hidden /></span>
        <div>
          <h2>{k('name_rules')}</h2>
          <p>{k('rules_what')}</p>
        </div>
      </header>
      <div className={styles.parts}>
        <section>
          <h3>{k('rulesNo')}</h3>
          <ul>{[1, 2, 3, 4].map((n) => <li key={n}>{k(`rulesNo${n}`)}</li>)}</ul>
        </section>
        <section>
          <h3>{k('rulesOk')}</h3>
          <ul>{[1, 2].map((n) => <li key={n}>{k(`rulesOk${n}`)}</li>)}</ul>
        </section>
        <section>
          <h3>{k('rulesReport')}</h3>
          <p>{k('rulesReportText')}</p>
        </section>
        <section>
          <h3>{k('rulesTakedown')}</h3>
          <p>{k('rulesTakedownText')}</p>
        </section>
      </div>
    </article>
  );
}

/**
 * The creator studio's 创作指南: a card for each kind and for the Community's rules, each saying what it is and how it
 * is reviewed, opening its own page (`kind`: that page, the way back at its top); then the four steps every kind goes
 * through, and what people ask.
 */
export function PublishGuide({ kind }: { kind?: GuidePage }) {
  const t = useT();
  if (kind) {
    return (
      <div className={styles.guide} data-publish-guide={kind}>
        <div>
          <button type="button" className={styles.backTo} onClick={() => showPluginsLine('studio', 'guide')} data-guide-back="">
            <ArrowLeft size={15} aria-hidden />{t('studio.guide')}
          </button>
          {kind === 'rules' ? <RulesGuide /> : <KindGuide kind={kind} onPublish={() => askPublishKind(...PUBLISH[kind])} />}
        </div>
      </div>
    );
  }
  return (
    <div className={styles.guide} data-publish-guide="">
      <ul className={styles.cards}>
        {[...GUIDE_KINDS, 'rules' as const].map((k) => {
          const Mark = MARK[k];
          return (
            <li key={k}>
              <button type="button" className={styles.card} onClick={() => showPluginsLine('studio', `guide:${k}`)} data-guide-card={k}>
                <span className={styles.cardMark} style={{ background: `color-mix(in srgb, ${TINT[k]} 18%, transparent)`, color: TINT[k] }}><Mark size={18} strokeWidth={1.8} aria-hidden /></span>
                <b>{t(`publishGuide.name_${k}`)}</b>
                <p>{t(`publishGuide.${k}_what`)}</p>
                <span className={styles.cardRule}>{t(`publishGuide.rule_${k}`)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <section className={styles.section}>
        <h2>{t('studio.guideSteps')}</h2>
        <ol className={styles.steps}>
          {[1, 2, 3, 4].map((n) => (
            <li key={n}>
              <span className={styles.stepN}>{n}</span>
              <b>{t(`publishGuide.step${n}Name`)}</b>
              <p>{t(`publishGuide.step${n}Text`)}</p>
            </li>
          ))}
        </ol>
      </section>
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
