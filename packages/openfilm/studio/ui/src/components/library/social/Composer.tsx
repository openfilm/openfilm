import * as React from 'react';
import { Check, ChevronDown, ChevronRight, FileText, LockKeyhole, RotateCcw, Sparkles, UsersRound } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { composeWords } from '@/i18n/social-compose';
import { studioHost } from '@/lib/host';
import { copyFor, platformLabel, type Copy, type Draft, type Target } from './model';
import { changeCopy, changeTarget, followCommon } from './compose';
import { Cover } from './Cover';
import { ComposeAI } from './ComposeAI';
import styles from './Composer.module.css';

interface ComposerProps {
  draft: Draft;
  onChange: (draft: Draft) => void;
  onReview: () => void;
  onAccounts: () => void;
  initialTarget?: string;
}

export function Composer({ draft, onChange, onReview, onAccounts, initialTarget }: ComposerProps) {
  const lang = useLanguage();
  const w = composeWords[lang];
  const [editing, setEditing] = React.useState(initialTarget);
  const [expanded, setExpanded] = React.useState(true);
  const [making, setMaking] = React.useState<'text' | 'image' | null>(null);
  const target = draft.targets.find((item) => item.account.id === editing);
  const id = target?.account.id;
  const locked = target && target.status !== 'draft';
  const recorded = draft.targets.some(item => item.status !== 'draft');
  const count = draft.targets.filter((item) => item.selected && item.status === 'draft').length;
  const copy = target ? copyFor(draft, target) : draft.common;
  const key = React.useId();
  const name = (item: Target) => [platformLabel(item.account.platform, lang), item.account.label].filter(Boolean).join(' · ');
  const set = (patch: Partial<Copy>) => onChange(changeCopy(draft, id, patch));
  const edit = (next?: string) => {
    setMaking(null);
    setEditing(next);
    setExpanded(false);
  };
  const field = (which: keyof Copy) => (
    <div className={styles.label}>
      {which === 'cover' ? <span>{w.cover}</span> : <label htmlFor={key + which}>{w[which]}</label>}
      {target && !locked ? Object.hasOwn(target.overrides, which) ? (
        <button type="button" onClick={() => onChange(followCommon(draft, target.account.id, which))}
          aria-label={w.reset + ' · ' + w[which]} title={which === 'cover' ? w.reset : draft.common[which] || w.empty}
          data-social-reset={which}><RotateCcw size={12} aria-hidden />{w.reset}</button>
      ) : <small>{w.follows}</small> : null}
    </div>
  );

  return (
    <div className={styles.composer} data-social-compose="">
      <div className={styles.layout}>
        <nav className={styles.side} aria-label={w.destinations}>
          <div className={styles.head}>
            <h3>{w.destinations} <small>{count}</small></h3>
            <button type="button" className={styles.expand} onClick={() => setExpanded(!expanded)} aria-expanded={expanded}
              aria-controls={key + 'accounts'}>{expanded ? w.hide : w.choose}<ChevronDown size={14} aria-hidden /></button>
          </div>
          <div className={styles.accounts} id={key + 'accounts'} data-expanded={expanded}>
            <button type="button" aria-pressed={!target} className={styles.shared} onClick={() => edit()} data-social-common="">
              <FileText size={15} aria-hidden />{w.common}<ChevronRight size={14} aria-hidden />
            </button>
            {draft.targets.map((item) => {
              const frozen = item.status !== 'draft';
              const account = item.account;
              const custom = Object.keys(item.overrides).length > 0;
              return (
                <div key={account.id} className={styles.row} data-active={id === account.id} data-social-target={account.id}>
                  {frozen ? <LockKeyhole size={14} className={styles.lock} aria-hidden /> : (
                    <label className={styles.check}>
                      <input type="checkbox" aria-label={name(item)} checked={item.selected} onChange={() =>
                        onChange(changeTarget(draft, account.id, (value) => ({ ...value, selected: !value.selected })))} />
                      <span><Check size={12} strokeWidth={3} aria-hidden /></span>
                    </label>
                  )}
                  <button type="button" className={styles.account} onClick={() => edit(account.id)} aria-pressed={id === account.id} title={name(item)}>
                    <span><b>{platformLabel(account.platform, lang)}</b>{account.label && <small>{account.label}</small>}</span>
                    {frozen || custom ? <i>{frozen ? w.locked : w.custom}</i> : null}
                    <ChevronRight size={14} aria-hidden />
                  </button>
                </div>
              );
            })}
            <button type="button" className={styles.manage} onClick={onAccounts}><UsersRound size={15} aria-hidden />{w.accounts}</button>
          </div>
        </nav>
        <section className={styles.editor} aria-label={target ? name(target) : w.common}>
          <div className={styles.head}>
            <h3>{target ? name(target) : w.common}</h3>
            {!locked && draft.source.projectId && studioHost?.canvasWriting ? (
              <button type="button" className={styles.secondary} onClick={() => setMaking('text')} data-social-ai-text="">
                <Sparkles size={14} aria-hidden />{w.write}
              </button>
            ) : null}
          </div>
          <p className={styles.note}>{locked ? w.lockedNote : !target ? w.commonNote : target.selected ? w.singleNote : w.excluded}</p>
          <div className={styles.fields}>
            <div>
              {field('title')}
              <input id={key + 'title'} className={styles.input} data-social-title="" value={copy.title} readOnly={locked}
                placeholder={w.titleHint} onChange={(event) => set({ title: event.target.value })} />
              {field('body')}
              <textarea id={key + 'body'} className={styles.input} data-social-body="" rows={5} value={copy.body} readOnly={locked}
                placeholder={w.bodyHint} onChange={(event) => set({ body: event.target.value })} />
              {field('tags')}
              <input id={key + 'tags'} className={styles.input} data-social-tags="" value={copy.tags} readOnly={locked}
                placeholder={w.tagsHint} onChange={(event) => set({ tags: event.target.value })} />
            </div>
            <div>
              {field('cover')}
              <Cover key={id} source={draft.source} cover={copy.cover} platform={target?.account.platform} locked={Boolean(locked)}
                onChange={(cover) => set({ cover })} onGenerate={() => setMaking('image')} />
            </div>
          </div>
          {field('time')}
          <div className={styles.time}>
            <input id={key + 'time'} type="datetime-local" className={styles.input} data-social-time="" readOnly={locked}
              value={copy.time} onChange={(event) => set({ time: event.target.value })} />
            {copy.time && !locked ? <button type="button" className={styles.quiet} onClick={() => set({ time: '' })}>{w.clear}</button> : null}
            <p className={styles.note}>{w.timeNote}</p>
          </div>
        </section>
      </div>
      <div className={styles.footer}>
        <span>{count || recorded ? w.reviewNote : w.pickFirst}</span>
        <button type="button" className={styles.primary} disabled={!count && !recorded} onClick={onReview} data-social-review="">
          {count ? w.reviewCount.replace('{n}', String(count)) : w.review}<ChevronRight size={14} aria-hidden />
        </button>
      </div>
      {making && !locked && draft.source.projectId ? (
        <ComposeAI mode={making} source={draft.source} projectId={draft.source.projectId} copy={copy}
          platform={target && platformLabel(target.account.platform, lang)} overrides={target?.overrides}
          onClose={() => setMaking(null)} onApply={(patch) => { set(patch); setMaking(null); }} />
      ) : null}
    </div>
  );
}
