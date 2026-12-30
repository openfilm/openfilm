import * as React from 'react';
import { Check, Plus, ChevronDown, ChevronRight, FileText, LockKeyhole, RotateCcw, Sparkles, UsersRound } from 'lucide-react';
import { selectTargets, type Group } from './flow';
import { accountWords } from '@/i18n/social-accounts';
import { socialWords } from '@/i18n/social';
import { AccountPicker, type SaveAccounts } from './AccountPicker';
import { Toast, useToast } from '../../Toast';
import { Channel } from './Channel';
import { useOwner } from './store';
import { flowWords } from '@/i18n/social-flow';
import { useLanguage } from '@/i18n';
import { socialCoverWords } from '@/i18n/social-cover';
import { packSocialDraft } from 'openfilm/kernel/social-profiles';
import { composeWords } from '@/i18n/social-compose';
import { studioHost } from '@/lib/host';
import { copyFor, isSavedAccount, type Account, overseas, platformLabel, type Copy, type Draft, type Target } from './model';
import { changeCopy, changeTarget, followCommon } from './compose';
import { VideoVersions } from './VideoVersions';
import { frameOf, videoFor, videoKey } from './versions';
import { Cover } from './Cover';
import { ComposeAI } from './ComposeAI';
import styles from './Composer.module.css';

interface ComposerProps {
  draft: Draft;
  onChange: (draft: Draft) => void;
  onReview: () => void;
  accounts: Account[];
  onSaveAccounts: SaveAccounts;
  onAccounts: () => void;
  initialTarget?: string;
  renderVideo: (account?: Target) => React.ReactNode;
}

export function Composer({ draft, onChange, onReview, onAccounts, accounts, onSaveAccounts, initialTarget, renderVideo }: ComposerProps) {
  const lang = useLanguage();
  const w = composeWords[lang];
  const f = flowWords(lang);
  const labels = accountWords(lang);
  const toast = useToast();
  const [adding, setAdding] = React.useState(false);
  const saved = draft.targets.filter(t => isSavedAccount(t.account) && !t.removed);
  const areas = lang === 'zh-CN' ? [false, true] : [true, false];
  const sections = [
    ...(saved.length ? [{ title: socialWords(lang)('accounts'), items: saved, world: undefined }] : []),
    ...areas.map(world => ({ title: f(world ? 'global' : 'domestic'), world,
      items: draft.targets.filter(t => !isSavedAccount(t.account) && overseas.includes(t.account.platform) === world) })),
  ];
  const prefs = 'openfilm.studio.channels.' + useOwner();
  const [favorites, setFavorites] = React.useState<string[]>(() => {
    try {
      const list: unknown = JSON.parse(localStorage.getItem(prefs) || '[]');
      if (Array.isArray(list)) return list.filter(id => typeof id === 'string');
    } catch { /* A missing preference never selects an account. */ }
    return [];
  });
  const groups = (['every', 'domestic', 'global', 'reuse', 'clear'] as const).filter(group =>
    group !== 'reuse' || draft.targets.some(item => !item.removed && favorites.includes(item.account.id) && item.status === 'draft'));
  const selected = draft.targets.filter(t => t.selected && t.status === 'draft').map(t => t.account.id);
  const remembered = selected.length > 0 && selected.length === favorites.length && selected.every(id => favorites.includes(id));
  const saveGroup = () => {
    if (!selected.length) return;
    localStorage.setItem(prefs, JSON.stringify(selected));
    setFavorites(selected);
  };
  const [editing, setEditing] = React.useState(initialTarget);
  const [expanded, setExpanded] = React.useState(true);
  const [writing, setWriting] = React.useState(false);
  const target = draft.targets.find((item) => !item.removed && item.account.id === editing);
  const id = target?.account.id;
  const locked = target && target.status !== 'draft';
  const recorded = draft.targets.some(item => item.status !== 'draft');
  const count = draft.targets.filter((item) => item.selected && item.status === 'draft').length;
  const source = target ? videoFor(draft, target) : draft.source;
  const copy = target ? copyFor(draft, target) : draft.common;
  const key = React.useId();
  const name = (item: Target) => [platformLabel(item.account.platform, lang), item.account.label].filter(Boolean).join(' · ');
  const set = (patch: Partial<Copy>) => {
    const next = changeCopy(draft, id, patch);
    // Refuse an oversized replacement here, before it can block unrelated edits in the store.
    if (patch.cover && JSON.stringify(packSocialDraft(next)).length > 32 * 1024 * 1024) {
      toast.show(socialCoverWords[lang].tooLarge);
      return;
    }
    onChange(next);
  };
  const edit = (next?: string) => {
    setWriting(false);
    setEditing(next);
    setExpanded(false);
  };
  const channels = React.useRef<HTMLDivElement>(null);
  const select = (group: Group) => {
    const next = selectTargets(draft, group, favorites);
    onChange(next);
    const list = channels.current;
    if (list) {
      const selected = next.targets.filter(item => item.selected && item.status === 'draft');
      const world = selected.length && selected.every(t => overseas.includes(t.account.platform)) ? true :
        selected.length && selected.every(t => !overseas.includes(t.account.platform)) ? false : lang !== 'zh-CN';
      const first = list.querySelector<HTMLElement>('[data-chosen="true"]') ??
        list.querySelector<HTMLElement>('[data-world="' + world + '"]');
      if (first) list.scrollTop += first.getBoundingClientRect().top - list.getBoundingClientRect().top;
    }
    if (target && !locked) { setEditing(undefined); setWriting(false); }
  };
  const field = (which: 'cover' | 'title' | 'body' | 'tags' | 'time') => (
    <div className={styles.label}>
      {which === 'cover' ? <span>{w.cover}</span> : <label htmlFor={key + which}>{w[which]}</label>}
      {target && !locked ? Object.hasOwn(target.overrides, which) ? (
        <button type="button" onClick={() => onChange(followCommon(draft, target.account.id, which))}
          aria-label={w.reset + ' · ' + w[which]} title={which === 'cover' ? w.reset : draft.common[which] || w.empty}
          data-social-reset={which}><RotateCcw size={12} aria-hidden />{w.reset}</button>
      ) : <small>{w.follows}</small> : null}
    </div>
  );

  return <>
    {adding && <AccountPicker accounts={accounts} useNow onSave={onSaveAccounts} onClose={notice => {
      setAdding(false);
      if (notice) { toast.show(notice); channels.current?.scrollTo(0, 0); }
    }} />}
    <Toast toast={toast.current} />
    {renderVideo(target)}
    {draft.targets.some(t => t.removed) && <p role="status">{labels('removed')}</p>}
    <div className={styles.composer} data-social-compose="">
      <div className={styles.layout}>
        <nav className={styles.side} aria-label={w.destinations}>
          <div className={styles.head}>
            <h3>{w.destinations} <small>{count}</small></h3>
            <button type="button" className={styles.expand} onClick={() => setExpanded(!expanded)} aria-expanded={expanded}
              aria-controls={key + 'accounts'}>{expanded ? w.hide : w.choose}<ChevronDown size={14} aria-hidden /></button>
          </div>
          <div className={styles.accounts} id={key + 'accounts'} data-expanded={expanded}>
            <div className={styles.group}>
              {groups.map(group => <button type="button" key={group} data-social-group={group}
                onClick={() => select(group)} disabled={group === 'clear' && !count}>{f(group)}</button>)}
            </div>
            <button type="button" aria-pressed={!target} className={styles.shared} onClick={() => edit()} data-social-common="">
              <FileText size={15} aria-hidden />{w.common}<ChevronRight size={14} aria-hidden />
            </button>
            <button className={styles.manage} type="button" data-social-add="" onClick={() => setAdding(true)}>
              <Plus size={15} />{labels('select')}</button>
            <div ref={channels} className={styles.channelList}>
            {sections.map(({ title, items, world }) => <React.Fragment key={String(world)}>
            {world === areas[0] && <div className={styles.hint}><b>{labels('quick')}</b><p>{labels('quickHint')}</p></div>}
            <div className={styles.groupTitle} data-world={world}>{title}</div>
            {items.map((item) => {
              const frozen = item.status !== 'draft';
              const account = item.account;
              const custom = item.video || item.placement || Object.keys(item.overrides).length > 0;
              return (
                <div key={account.id} className={styles.row} data-chosen={item.selected} data-active={id === account.id} data-social-target={account.id}>
                  {frozen ? <LockKeyhole size={14} className={styles.lock} aria-hidden /> : (
                    <label className={styles.check}>
                      <input type="checkbox" aria-label={name(item)} checked={item.selected} onChange={() =>
                        onChange(changeTarget(draft, account.id, (value) => ({ ...value, selected: !value.selected })))} />
                      <span><Check size={12} strokeWidth={3} aria-hidden /></span>
                    </label>
                  )}
                  <button type="button" className={styles.account} onClick={() => edit(account.id)} aria-pressed={id === account.id} title={name(item)}>
                    <Channel platform={account.platform} size={16} />
                    <span><b>{platformLabel(account.platform, lang)}</b>{(account.label || item.video) && <small>{[account.label, item.video && frameOf(item.video)].filter(Boolean).join(' · ')}</small>}</span>
                    {frozen || custom ? <i>{frozen ? w.locked : w.custom}</i> : null}
                    <ChevronRight size={14} aria-hidden />
                  </button>
                </div>
              );
            })}
            </React.Fragment>)}
            </div>
            {count > 0 && <button type="button" className={styles.quiet} disabled={remembered}
              data-social-favorites="" onClick={saveGroup}>{remembered ? f('favorites') : f('remember')}</button>}
            <button type="button" className={styles.manage} onClick={onAccounts}><UsersRound size={15} aria-hidden />{w.accounts}</button>
          </div>
        </nav>
        <section className={styles.editor} aria-label={target ? name(target) : w.common}>
          <div className={styles.head}>
            <h3>{target ? name(target) : w.common}</h3>
            {!locked && draft.source.projectId && studioHost?.canvasWriting ? (
              <button type="button" className={styles.secondary} onClick={() => setWriting(true)} data-social-ai-text="">
                <Sparkles size={14} aria-hidden />{w.write}
              </button>
            ) : null}
          </div>
          <p className={styles.note}>{locked ? w.lockedNote : !target ? f('common') : target.selected ? w.singleNote : w.excluded}</p>
          <VideoVersions draft={draft} target={target} onChange={onChange} />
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
              <Cover key={(id || '') + videoKey(source)} projectId={draft.source.projectId} source={source} copy={copy} platform={target?.account.platform} locked={Boolean(locked)}
                onChange={set} />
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
        <span>{count ? <>{f('chosen')} {count} · {w.reviewNote}</> : recorded ? w.reviewNote : w.pickFirst}</span>
        <button type="button" className={styles.primary} disabled={!count && !recorded} onClick={onReview} data-social-review="">
          {count ? w.reviewCount.replace('{n}', String(count)) : w.review}<ChevronRight size={14} aria-hidden />
        </button>
      </div>
      {writing && !locked && draft.source.projectId ? (
        <ComposeAI mode="text" source={source} projectId={draft.source.projectId} copy={copy}
          platform={target && platformLabel(target.account.platform, lang)} overrides={target?.overrides}
          onClose={() => setWriting(false)} onApply={(patch) => { set(patch); setWriting(false); }} />
      ) : null}
    </div>
  </>;
}
