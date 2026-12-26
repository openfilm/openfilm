import * as React from 'react';
import { ArrowLeft, Loader2, Scissors, Plus } from 'lucide-react';
import { api as studio } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { analyticsWords } from '@/i18n/social-analytics';
import { socialWords } from '@/i18n/social';
import type { CommunityProfile } from '@/lib/community-share';
import { studioHost } from '@/lib/host';
import { closePlugins, showPluginsLine } from '@/lib/plugins-window';
import { finishImport, requestedExport } from '@/lib/social-open';
import { openProject } from '@/lib/navigate';
import { CreatorStudio } from '../CreatorStudio';
import { PlatformLookup } from './PlatformLookup';
import { CrossPlatform, Portfolio } from './CrossPlatform';
import { Choose } from './Choose';
import { Sequence } from './Sequence';
import { flowWords } from '@/i18n/social-flow';
import flow from './Flow.module.css';
import { Analytics } from './Analytics';
import { Composer } from './Composer';
import { Accounts } from './AccountDirectory';
import { directory } from './accounts';
import { Welcome } from './Welcome';
import { studioHomeWords } from '@/i18n/studio-home';
import { go, Library, Picker, resume } from './Library';
import { changeStatus, postLink, reportsUrl, createDraft, sameFile, sites, withAccounts, type Draft, type Platform, type Source } from './model';
import { videoFor, videoKey } from './versions';
import { versionWords } from '@/i18n/social-versions';
import { Review, SourceBar } from './Review';
import { useOwner, useRecords } from './store';
import styles from './Social.module.css';

interface Props {
  projectId: string | null;
  sub: string;
  profile: CommunityProfile | null;
}

export function StudioHome({ profile, projectId, sub }: Props) {
  const owner = useOwner();
  const { records, error, saving, store } = useRecords(owner);
  const lang = useLanguage();
  const s = socialWords(lang);
  const t = useT();
  const api = studioHost!.social!;
  const f = flowWords(lang);
  const [running, setRunning] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [, step, id = '', target, selection] = sub.split(':');
  const [issue, setIssue] = React.useState<'noFile' | 'failedOpen' | 'noProject' | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [files, setFiles] = React.useState(new Map<string, Source | null>());
  const current = React.useRef<string | null>(sub);
  const page = React.useRef<HTMLDivElement>(null);
  const found = records?.drafts.find(d => d.id === id);
  const source = found?.source;
  React.useLayoutEffect(() => {
    if (step === 'review' && found && !saving) void store.syncTargets(found);
  }, [step, found, saving, store]);
  React.useLayoutEffect(() => {
    current.current = sub;
    page.current?.closest('[data-community-scroll]')?.scrollTo(0, 0);
    setFiles(new Map());
    setBusy(false);
    setIssue(null);
    return () => { current.current = null; store.flush(); };
  }, [sub, store]);

  async function pick(file: Pick<Source, 'path' | 'name'> & Partial<Source>) {
    if (!records || current.current !== sub) return;
    setBusy(true);
    setIssue(null);
    try {
      const info = await api.inspect(file.path);
      if (current.current !== sub) return;
      if (!info) { setIssue('noFile'); return; }
      if (step === 'import') finishImport(id);
      const known = records.drafts.find(d => d.source.path === file.path && sameFile(d.source, info) &&
        (!file.jobId || !d.source.jobId || (file.jobId === d.source.jobId && file.projectId === d.source.projectId)));
      if (known) {
        if (file.jobId && !known.source.jobId) {
          if (!await store.save({ ...known, source: { ...file, ...info } }) || current.current !== sub) return;
        }
        resume(known);
        return;
      }
      if (file.jobId) {
        const parents = records.drafts.filter(d => d.targets.some(t => t.selected && t.video?.path === file.path &&
          t.video.jobId === file.jobId && t.video.projectId === file.projectId && sameFile(t.video, info)));
        if (parents.length === 1) { resume(parents[0]); return; }
      }
      const draft = createDraft({ ...file, ...info }, records.accounts);
      if (await store.save(draft) && current.current === sub) go('edit', draft.id);
    } catch {
      setIssue('noFile');
    } finally {
      setBusy(false);
    }
  }

  const imported = step === 'import' ? requestedExport(id) : null;
  const loaded = Boolean(records);
  React.useEffect(() => {
    if (!loaded || !imported) return;
    // Defer until the mount has survived Strict Mode's cleanup.
    const timer = setTimeout(() => void pick(imported), 0);
    return () => clearTimeout(timer);
  }, [imported, loaded]);

  const variants = found?.targets.flatMap(t => (step === 'edit' || t.selected) && t.video ? [t.video] : []) ?? [];
  const signature = JSON.stringify(variants.map(videoKey));
  React.useEffect(() => {
    if (!source || (step !== 'edit' && step !== 'review')) return;
    let sequence = 0;
    const all = new Map([source, ...variants].map(s => [videoKey(s), s]));
    async function check() {
      const current = ++sequence;
      const next = new Map<string, Source | null>();
      for (const [key, file] of all) {
        const info = await api.inspect(file.path).catch(() => null);
        if (sequence !== current) return;
        next.set(key, info && sameFile(file, info) ? { ...file, ...info } : null);
      }
      setFiles(next);
    }
    void check();
    window.addEventListener('focus', check);
    return () => { ++sequence; window.removeEventListener('focus', check); };
  }, [source, signature, step, sub]);

  if (!records) return <div role="status" className="grid flex-1 place-items-center">{error ?
    <button onClick={() => void store.reload()}>{s(error)} · {s('reload')}</button> : <Loader2 className="animate-spin" size={20} />}</div>;
  const { drafts, accounts, reports } = records;
  const first = !drafts.length && !reports.length;
  const accountList = (home = false) => <Accounts home={home} accounts={accounts} disabled={saving || !!error}
    onSave={rows => store.accounts(accounts, rows)} onLookup={accountId => go('analytics', 'lookup', 'accounts:' + accountId)} />;
  const lookup = typeof api.bilibili === 'function';
  const openLookup = (from: string) => lookup && <button className={styles.button} data-social-lookup-open=""
    onClick={() => go('analytics', 'lookup', from)}>{analyticsWords[lang].lookup}</button>;
  const onOpen = (platform: Platform) => {
    setIssue(null);
    void api.open(sites[platform][0]).catch(() => setIssue('failedOpen'));
  };
  const openReport = (platform: Platform) => {
    setIssue(null);
    void api.open(reportsUrl(platform)).catch(() => setIssue('failedOpen'));
  };
  const editProject = async (d: Draft) => {
    const from = d.source.projectId;
    if (!from) return;
    if (from !== projectId) {
      const projects = await studio.projects(true).catch(() => []);
      if (current.current !== sub) return;
      if (!projects.some(p => p.id === from && !p.missing)) { setIssue('noProject'); return; }
    }
    closePlugins();
    if (projectId !== from) openProject(from);
  };
  const back = (onClick: () => void, label = s('back')) => <button className={styles.button} onClick={onClick}><ArrowLeft size={14} />{label}</button>;
  const choose = <button className={styles.primary} onClick={() => go('choose')}><Plus size={14} />{s('choose')}</button>;
  const steps = (draft: Draft) => (
    <div className={flow.steps} data-social-steps="">
      {(['edit', 'review', 'analytics'] as const).map((tab, i) =>
        <React.Fragment key={tab}>
          {i > 0 && <span />}
          <button type="button" aria-current={step === tab ? 'step' : undefined}
            disabled={running || tab === 'review' && !draft.targets.some(t => t.selected) ||
              tab === 'analytics' && !draft.targets.some(t => t.selected && ['submitted', 'live'].includes(t.status))}
            onClick={() => go(tab, draft.id)}>
            {i + 1} · {f((['copyStep', 'reviewStep', 'dataStep'] as const)[i])}
          </button>
        </React.Fragment>)}
    </div>
  );
  let title: string = studioHomeWords(lang)('home');
  let active: 'overview' | 'works' | 'analytics' | 'accounts' = 'overview';
  let actions: React.ReactNode = null;
  let body: React.ReactNode;
  if (step === 'accounts') {
    active = 'accounts';
    title = s('accounts');
    actions = found ? back(() => go('edit', found.id), s('prepare')) : openLookup('accounts');
    body = accountList();
  } else if (step === 'analytics') {
    active = 'analytics';
    title = s('analytics');
    const rows = drafts.filter(d => d.targets.some(x => x.selected && (x.status === 'submitted' || x.status === 'live' || x.link)));
    const draft = rows.find(d => d.id === id) ?? rows[0];
    const standalone = lookup && (id === 'lookup' || !draft);
    if (standalone) {
      actions = target === 'home' ? back(() => showPluginsLine('studio')) : target === 'accounts' || target === 'choose' ? back(() => go(target)) :
        draft ? back(() => go('analytics', target || draft.id), s('videos')) : choose;
      const sourceDraft = selection && rows.find(d => d.id === target);
      const anchor = sourceDraft && sourceDraft.targets.find(t => t.selected && t.status === 'submitted' &&
        t.account.id === selection && !t.observations.length && !t.link && accounts.some(a => a.id === selection));
      const binding = sourceDraft && anchor ? { account: anchor.account, title: sourceDraft.common.title || sourceDraft.source.name,
        onLink: async (postId: string) => {
          const next = changeStatus(sourceDraft, anchor.account.id, 'submitted', postLink(anchor.account.platform, postId));
          if (next !== sourceDraft && await store.save(next) && current.current === sub) go('analytics', sourceDraft.id);
        } } : undefined;
      body = <PlatformLookup key={owner + sub} binding={binding}
        initialAccount={target === 'accounts' ? accounts.find(a => a.id === selection) : undefined} accounts={accounts} drafts={drafts} reports={reports} revision={records.revision}
        saving={saving || !!error} onChange={next => void store.reports(next)} onExport={item => go('analytics', item.id)} />;
    } else {
      actions = <>{draft && openLookup(draft.id)}{back(() => go('works'), t('studio.works'))}</>;
      body = draft ? <>
        {steps(draft)}
        <Choose disabled={running} label={s('videos')} data-social-report-video="" value={draft.id} onPick={id => go('analytics', id)}
          choices={rows.map(d => ({ value: d.id, label: (d.common.title || d.source.name) + ' · ' + new Date(d.source.finishedAt || d.createdAt).toLocaleString(lang) }))} />
        <Sequence key={draft.id} store={store} draft={draft} mode="report" disabled={editing || saving || !!error} onLock={setRunning} />
        <fieldset className={flow.frame} disabled={running}>
        <CrossPlatform key={draft.id} draft={draft} reports={reports} saving={saving || !!error} onSave={d => store.save(d)}
          onSelect={id => {
            const section = document.querySelector<HTMLElement>('[data-social-readings="' + CSS.escape(id) + '"]');
            section?.scrollIntoView({ block: 'center' });
            section?.focus({ preventScroll: true });
          }} />
        <Analytics onEditing={setEditing} key={draft.id} draft={draft} saving={saving || !!error} onOpen={openReport}
          onPick={accountId => go('analytics', 'lookup', draft.id + ':' + accountId)}
          reports={reports} onReports={next => void store.reports(next)}
          onLink={(accountId, link) => void store.save(changeStatus(draft, accountId, 'submitted', link))} onTimeline={draft.source.projectId ? () => editProject(draft) : undefined}
          onObservations={(accountId, observations) => void store.save({ ...draft, targets: draft.targets.map(x => x.account.id === accountId ? { ...x, observations } : x) })} />
        </fieldset>
      </> : <p>{s('noData')}</p>;
    }
  } else if ((step === 'edit' || step === 'review') && found) {
    active = 'works';
    const checked = files.get(videoKey(found.source));
    const ready = Boolean(checked);
    const invalid = checked === null;
    // Older drafts have no display dimensions. Enrich the original without changing
    // its receipt or creating a disk write just because a user opened the editor.
    const draft = withAccounts(checked && !found.source.width ?
      { ...found, source: { ...found.source, width: checked.width, height: checked.height, codec: checked.codec } } : found, accounts);
    const review = step === 'review';
    title = s(review ? 'review' : 'distribute');
    actions = <>
      {found.source.projectId && <button className={styles.button} onClick={() => editProject(found)}><Scissors size={14} />{s('timeline')}</button>}
      {review ? back(() => go('edit', id), s('prepare')) : back(() => go('works'), t('studio.works'))}
    </>;
    body = <>
      {steps(draft)}
      {review && !variants.length && <SourceBar draft={draft} ready={ready} />}
      {review && invalid && !variants.length && <div className={styles.row} role="alert"><p className={styles.warning}>{s('noFile')}</p>{choose}</div>}
      {review ? <Review key={draft.id} draft={draft} store={store} files={files} ready={!saving && !error} onRefresh={store.refreshNative} onSave={store.save} onEdit={accountId => go('edit', id, accountId)} onOpen={onOpen}
        focus={target} onInvalid={file => setFiles(old => new Map(old).set(videoKey(file), null))} onAnalytics={() => go('analytics', id)} /> :
        <Composer key={owner + draft.id} draft={draft} initialTarget={target} onChange={store.edit} onReview={() => go('review', id)}
          accounts={accounts} onSaveAccounts={(rows, accountId) => store.accounts(accounts, rows, accountId ? { draftId: id, accountId } : undefined)}
          onAccounts={() => go('accounts', id)} renderVideo={account => {
            const file = account ? videoFor(draft, account) : draft.source;
            const current = files.get(videoKey(file));
            return <>
              <SourceBar draft={draft} target={account?.video ? account : undefined} ready={!!current} />
              {current === null && <div className={styles.row} role="alert">
                <p className={styles.warning}>{account?.video ? versionWords(lang)('missing') : s('noFile')}</p>
                {!account?.video && choose}
              </div>}
            </>;
          }} />}
    </>;
  } else if (!step && first) {
    actions = openLookup('home');
    body = <Welcome onChoose={() => go('choose')}>{accountList(true)}</Welcome>;
  } else if (step === 'choose' || step === 'import') {
    title = s('choose');
    actions = <>{openLookup('choose')}{back(() => showPluginsLine('studio'))}</>;
    body = busy ? <Loader2 size={18} className="animate-spin" /> :
      <Picker projectId={projectId} busy={busy} onPick={path => void pick({ path, name: path.split(/[\\/]/).pop() || path })} onError={() => setIssue('noFile')} />;
  } else {
    if (step === 'works') { active = 'works'; title = t('studio.works'); }
    actions = choose;
    body = <>
      <Library drafts={drafts} works={step === 'works'} owner={owner} onDelete={d => void store.save(d, true)} />
      {step !== 'works' && <Portfolio drafts={drafts} reports={reports} onOpen={d => go('analytics', d.id)} />}
    </>;
  }
  return <CreatorStudio section="overview" social={active} accountCount={directory(accounts).length} title={title} profile={profile}
    actions={<div className={styles.row}>{actions}</div>}>
    <div ref={page} className={styles.page} key={sub} data-social-step={step || 'overview'}>
      {error ? <div role="alert" className={styles.warning}>{s(error)} <button className={styles.button} onClick={() => void store.reload()}>{s('reload')}</button></div> :
        (step === 'edit' || step === 'review' || step === 'analytics') && <small className={styles.saved} data-social-saved={!saving}>{s(saving ? 'saving' : 'saved')}</small>}
      {issue && <p role="alert" className={styles.warning}>{s(issue)}</p>}
      {body}
    </div>
  </CreatorStudio>;
}
