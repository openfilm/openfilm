import * as React from 'react';
import { ArrowUpRight, ChevronRight, Film, FolderOpen, Plus, Trash2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { socialWords } from '@/i18n/social';
import { api as studio } from '@/api';
import { showPluginsLine } from '@/lib/plugins-window';
import { studioHost, type HostSocialExport } from '@/lib/host';
import { Channel, trial } from './Channel';
import { videoFor, videoKey } from './versions';
import { versionWords } from '@/i18n/social-versions';
import { flowWords } from '@/i18n/social-flow';
import ui from './Flow.module.css';
import { CreatorLogin } from './CreatorBrowser';
import { counts, overseas, platforms, supportsCreator, type Account, type Draft, type Platform } from './model';
import base from '../CreatorStudio.module.css';
import styles from './Social.module.css';

export function go(step: string, id = '', extra = '') {
  showPluginsLine('studio', ['social', step, id, extra].filter(Boolean).join(':'));
}

export function resume(draft: Draft) {
  go(draft.targets.some(t => t.status !== 'draft') ? 'review' : 'edit', draft.id);
}

export function Picker({ projectId, onPick, onError, busy }: {
  projectId: string | null; onPick: (path: string) => void; onError: () => void; busy: boolean;
}) {
  const lang = useLanguage();
  const s = socialWords(lang);
  const [recent, setRecent] = React.useState<HostSocialExport[]>([]);
  const api = studioHost!.social!;
  React.useEffect(() => {
    let live = true;
    async function read() {
      // On Home there is no current project. Limit history reads to recently used projects.
      const ids = projectId ? [projectId] : (await studio.projects()).filter(p => !p.missing)
        .sort((a, b) => b.openedAt - a.openedAt).slice(0, 6).map(p => p.id);
      const jobs = (await Promise.all(ids.map(id => api.recent(id)))).flat();
      if (live) setRecent(jobs.sort((a, b) => b.finishedAt - a.finishedAt).slice(0, 12));
    }
    void read().catch(() => { if (live) setRecent([]); });
    return () => { live = false; };
  }, [api, projectId]);
  return <div className={styles.stack} data-social-picker="">
    <div className={styles.start}>
      <FolderOpen size={32} strokeWidth={1.45} />
      <div className={ui.startChannels} aria-hidden>{platforms.map(p => <Channel key={p} platform={p} />)}</div>
      <h2>{s('start')}</h2><p>{s('startHint')}</p>
      <button className={styles.primary} disabled={busy} onClick={async () => {
        const path = await api.pickVideo();
        if (path) onPick(path);
      }}>{s('browse')}</button>
    </div>
    {recent.length > 0 && <section className={styles.card}>
      <h2>{s('recent')}</h2>
      {recent.map(job => <button className={styles.item} key={job.projectId + ':' + job.jobId} disabled={busy} title={job.path}
        onClick={() => void api.fromExport(job).catch(onError)} data-social-export={job.jobId}>
        <Film size={18} /><span><b>{job.name}</b><small>{job.path.split(/[\\/]/).pop()} · {new Date(job.finishedAt).toLocaleString(lang)}</small></span><ChevronRight size={15} />
      </button>)}
    </section>}
    <p>{s('privacy')}</p>
  </div>;
}

export function Accounts({ accounts, onChange, onOpen }: {
  accounts: Account[]; onChange: (accounts: Account[]) => void; onOpen: (platform: Platform) => void;
}) {
  const lang = useLanguage();
  const s = socialWords(lang);
  const f = flowWords(lang);
  const [platform, setPlatform] = React.useState<Platform>('douyin');
  const [label, setLabel] = React.useState('');
  const taken = accounts.some(a => a.platform === platform && a.label === label.trim());
  return <div className={styles.stack} data-social-accounts="">
    <p>{s('aliasInfo')}</p>
    <form className={styles.row} onSubmit={event => {
      event.preventDefault();
      if (taken) return;
      onChange([...accounts, { platform, id: crypto.randomUUID(), label: label.trim() }]);
      setLabel('');
    }}>
      <select aria-label={s('accounts')} value={platform} onChange={e => setPlatform(e.target.value as Platform)}>
        {platforms.map(p => <option value={p} key={p}>{s(p)}</option>)}
      </select>
      <input aria-label={s('alias')} maxLength={50} placeholder={s('alias')} value={label} onChange={e => setLabel(e.target.value)} />
      <button className={styles.primary} disabled={taken}><Plus size={15} />{s('add')}</button>
    </form>
    <p>{f('newSites')}</p>
    {(lang === 'zh-CN' ? [false, true] : [true, false]).map(world => <section key={String(world)} className={styles.card}>
      <h2>{f(world ? 'global' : 'domestic')}</h2>
      {platforms.filter(p => overseas.includes(p) === world).flatMap(p => accounts.filter(a => a.platform === p).map(a =>
        <div className={ui.account} data-social-account-row={a.id} key={a.id}>
          <b className={styles.flex}><Channel platform={p} /> {s(p)} <small>{a.label || (p === 'youtube' ? f('manual') : trial(p) ? f('experimental') : f('verified'))}</small></b>
          {p !== 'youtube' && supportsCreator(p) && studioHost?.social?.bilibili
            ? <CreatorLogin accountId={a.id} platform={p} onRemove={a.label ? () => onChange(accounts.filter(item => a !== item)) : undefined} />
            : a.label && <button className={styles.button} onClick={() => onChange(accounts.filter(item => a !== item))}>{s('remove')}</button>}
          <button title={s('open')} className={styles.button} onClick={() => onOpen(p)}>{f('manual')}<ArrowUpRight size={14} /></button>
        </div>))}
    </section>)}
  </div>;
}

export function Library({ drafts, works, onDelete, owner }: {
  drafts: Draft[]; works: boolean; onDelete: (draft: Draft) => void; owner: string;
}) {
  const lang = useLanguage();
  const s = socialWords(lang);
  const t = useT();
  const key = 'openfilm.studio.scope.' + owner;
  const [scope, setScope] = React.useState(() => localStorage.getItem(key) ?? '');
  const [removing, setRemoving] = React.useState('');
  const filtered = drafts.filter(d => !scope || d.targets.some(x => x.selected && x.account.platform === scope));
  const summary = counts(filtered.flatMap(d => d.targets.filter(x => !scope || x.account.platform === scope)));
  const todo = filtered.filter(d => counts(d.targets.filter(x => !scope || x.account.platform === scope)).pending > 0);
  const needed = new Set(todo);
  return <div className={styles.stack} data-social-library="">
    <div className={styles.row}>
      {works && <>
        <b>{s('videos')}</b>
        <button className={styles.button} onClick={() => showPluginsLine('publish')}>{s('communityWorks')}</button>
      </>}
      <select className={styles.scope} aria-label={s('all')} value={scope} onChange={event => {
        localStorage.setItem(key, event.target.value);
        setScope(event.target.value);
      }}>
        <option value="">{s('all')}</option>
        {platforms.map(p => <option key={p} value={p}>{s(p)}</option>)}
      </select>
    </div>
    {!works && <div className={base.metrics}>
      <button className={base.metric} onClick={() => go('works')}><span>{s('work')}</span><b>{filtered.length}</b><small>{summary.platforms} {s('platformCount')} · {summary.selected} {s('tasks')}</small></button>
      <button className={base.metric} disabled={!todo.length} onClick={() => todo[0] && resume(todo[0])}><span>{s('pending')}</span><b>{summary.pending}</b><small>{s('tasks')}</small></button>
      <button className={base.metric} onClick={() => go('analytics')}><span>{s('recorded')}</span><b>{summary.recorded}</b><small>{s('analytics')}</small></button>
    </div>}
    <section className={styles.card}>
      <header><h2>{works ? s('videos') : s('last')}</h2>{!works && <button onClick={() => go('works')}>{t('studio.works')}<ChevronRight size={14} /></button>}</header>
      {!filtered.length && <p>{s('none')}</p>}
      {(works ? filtered : [...todo, ...filtered.filter(d => !needed.has(d))].slice(0, 8)).map(d => {
        const targets = d.targets.filter(a => a.selected && (!scope || a.account.platform === scope));
        const count = new Set(targets.map(a => videoKey(videoFor(d, a)))).size;
        return <div className={styles.row} key={d.id}>
          <button className={styles.item} data-social-video={d.id} title={d.source.path} onClick={() => resume(d)}>
            <span className={styles.thumb}>{d.common.cover ? <img src={d.common.cover} alt="" /> : <Film size={20} />}</span>
            <span><b>{d.common.title || d.source.name}</b>
              <small>{d.source.name} · {count > 1 && versionWords(lang)('count', count) + ' · '}{new Date(d.source.finishedAt || d.createdAt).toLocaleString(lang)}</small>
              <small className={ui.miniChannels}>{targets.map(a => <i key={a.account.id}
                title={[s(a.account.platform), a.account.label, s(a.status)].filter(Boolean).join(' · ')}>
                <Channel platform={a.account.platform} size={14} /><span>{targets.length <= 3 && s(a.account.platform)} {s(a.status)}</span>
              </i>)}{!targets.length && s('draft')}</small>
            </span><ChevronRight size={15} />
          </button>
          {targets.some(a => a.status === 'submitted' || a.status === 'live' || a.link) &&
            <button className={styles.button} onClick={() => go('analytics', d.id)}>{s('analytics')}</button>}
          {works && <button title={s('remove')} aria-label={s('remove')} className={styles.button} onClick={() => setRemoving(d.id)}><Trash2 size={14} /></button>}
          {removing === d.id && <div className={styles.row} role="alert">
            <p>{s('removeDraft')}</p>
            <button className={styles.button} onClick={() => setRemoving('')}>{s('cancel')}</button>
            <button className={styles.button} onClick={() => { onDelete(d); setRemoving(''); }}>{s('confirm')}</button>
          </div>}
        </div>;
      })}
    </section>
  </div>;
}
