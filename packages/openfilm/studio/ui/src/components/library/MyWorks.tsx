/**
 * My works: everything the person published to the Community, one row a work (not a submission), as a creator studio
 * lists it (YouTube Studio's Content, Bilibili's 稿件管理): how it stands (live, in review, needs changes, taken down;
 * a newer version's state beside a live one), what kind, which version, when, its likes; drafts kept on this computer
 * among them. One opened: its numbers, its versions with how each review went, a new version, taking it down. One way
 * to publish: the Publish button, choosing what (a pack, a film, a tutorial, a plugin or skill), then its own steps.
 * The same for every account, OpenFilm's own too.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Boxes, Clapperboard, EllipsisVertical, FileText, Github, Heart, Loader2, MessageCircle, Plus, Puzzle, Search, SquareTerminal, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { askShare, askShareFilm, askShareTutorial, filmProject, shareApi, usePublishChooser, worksApi, type Work } from '@/lib/community-share';
import { tutorialAgain, type TutorialDraft } from '@/lib/community-tutorials';
import { useOwnPacks } from '@/lib/own-packs';
import { api, type Project } from '@/api';
import { openExample } from '@/lib/plugins-window';

type Filter = 'all' | 'listed' | 'reviewing' | 'changes' | 'drafts' | 'withdrawn';
const KIND_ICON = { pack: Boxes, media: Boxes, film: Clapperboard, tutorial: BookOpen, skill: Puzzle, workbench: Puzzle, connector: Puzzle } as const;
const TONE: Record<string, string> = {
  listed: 'bg-[color-mix(in_srgb,#22c55e_16%,transparent)] text-[#22a55a]',
  reviewing: 'bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--accent)]',
  uploading: 'bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--accent)]',
  changes: 'bg-[color-mix(in_srgb,var(--warn)_16%,transparent)] text-[var(--warn)]',
  withdrawn: 'bg-[var(--bg-field)] text-[var(--text-muted)]',
  drafts: 'bg-[var(--bg-field)] text-[var(--text-muted)]',
};

/** A draft of a share form kept on this computer (CommunityShare useDraft): what it is, its words, how to go on. */
interface Draft { at: string; title: string; kind: 'media' | 'tutorial'; key: string; start: () => void }
function readDrafts(): Draft[] {
  const out: Draft[] = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith('openfilm.share-draft:')) continue;
      const scope = key.slice('openfilm.share-draft:'.length);
      const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as { at: number; value: Record<string, unknown> } | null;
      if (!raw || Date.now() - raw.at > 7 * 86_400_000) continue;
      const at = new Date(raw.at).toISOString();
      if (scope.startsWith('tutorial')) {
        const value = raw.value as unknown as TutorialDraft;
        if (!value.title?.trim() && !value.body?.trim()) continue;
        out.push({ at, title: value.title?.trim() || '…', kind: 'tutorial', key, start: () => askShareTutorial(scope === 'tutorial' ? null : value) });
      } else if (scope.startsWith('media:')) {
        const paths = scope.slice('media:'.length).split('\n').filter(Boolean);
        const value = raw.value as { packTitle?: string; about?: string };
        if (!paths.length) continue;
        out.push({ at, title: value.packTitle?.trim() || paths[0]!.split('/').pop() || '…', kind: 'media', key, start: () => askShare(paths) });
      }
    }
  } catch { /* storage off: no drafts */ }
  return out;
}

export function MyWorksPage({ stamp, ownSkills, onShareSkill, onGithub }: {
  /** a share ended: read again */
  stamp: number;
  /** the person's own plugins and skills, to publish */
  ownSkills: Array<{ uid: string; name: string; title: string }>;
  onShareSkill: (uid: string) => void;
  onGithub: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [read, setRead] = React.useState<{ signedIn: boolean; works: Work[] } | 'failed' | null>(null);
  const [again, setAgain] = React.useState(0);
  const [filter, setFilter] = React.useState<Filter>('all');
  const [kind, setKind] = React.useState<string>('all');
  const [query, setQuery] = React.useState('');
  const [picked, setPicked] = React.useState<string | null>(null);
  const [drafts, setDrafts] = React.useState<Draft[]>(() => readDrafts());
  const [choosing, setChoosing] = usePublishChooser();
  React.useEffect(() => {
    let live = true;
    void worksApi.mine().then((r) => { if (live) setRead(r); }, () => { if (live) setRead('failed'); });
    setDrafts(readDrafts());
    return () => { live = false; };
  }, [stamp, again]);
  const works = read && read !== 'failed' ? read.works : [];
  const count = (f: Filter) => (f === 'drafts' ? drafts.length : f === 'all' ? works.length + drafts.length : works.filter((w) => w.state === f || (f === 'reviewing' && w.state === 'uploading')).length);
  const shown = works.filter((w) => (filter === 'all' || w.state === filter || (filter === 'reviewing' && w.state === 'uploading'))
    && (kind === 'all' || w.kind === kind || (kind === 'pack' && w.kind === 'media')) && (!query.trim() || w.title.toLowerCase().includes(query.trim().toLowerCase())));
  const shownDrafts = (filter === 'all' || filter === 'drafts') && (kind === 'all' || drafts.some((d) => d.kind === kind)) ? drafts.filter((d) => (kind === 'all' || d.kind === kind) && (!query.trim() || d.title.toLowerCase().includes(query.trim().toLowerCase()))) : [];
  const open = works.find((w) => w.key === picked) ?? null;
  const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(language, { month: 'short', day: 'numeric' }); };
  const kinds = [...new Set(works.map((w) => (w.kind === 'media' ? 'pack' : w.kind)))];

  return (
    <div className="flex min-h-0 flex-col" data-my-works="">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="relative">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('works.search')} aria-label={t('works.search')}
            className="h-8 w-[200px] rounded-full border border-[var(--border)] bg-transparent pl-8 pr-3 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--text-muted)]" />
        </span>
        <span className="flex-1" />
        <button type="button" onClick={() => setChoosing(true)} data-works-publish=""
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--text)] px-4 text-[13.5px] font-medium text-[var(--bg-raised)]"><Plus size={15} aria-hidden />{t('works.publish')}</button>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t('works.title')}>
        {(['all', 'listed', 'reviewing', 'changes', 'drafts', 'withdrawn'] as const).map((f) => (
          <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} data-works-filter={f}
            className={`h-7 rounded-full px-3 text-[13px] transition ${filter === f ? 'bg-[var(--bg-selected)] font-medium text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'} ${f === 'changes' && count(f) ? 'text-[var(--warn)]' : ''}`}>
            {t(`works.${f}`)}<span className="ml-1 tabular-nums opacity-70">{count(f)}</span>
          </button>
        ))}
        <span className="flex-1" />
        {kinds.length > 1 ? (
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('works.allKinds')}
            className="h-7 rounded-full border border-[var(--border)] bg-transparent px-2.5 text-[13px] text-[var(--text-muted)] outline-none">
            <option value="all">{t('works.allKinds')}</option>
            {kinds.map((k) => <option key={k} value={k}>{t(`works.kind_${k}`)}</option>)}
          </select>
        ) : null}
      </div>
      <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_300px] gap-5 max-[900px]:grid-cols-1">
        <div className="min-w-0">
          {read === null ? <p className="py-6"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>
            : read === 'failed' ? <p role="alert" className="py-6 text-[14px] text-[var(--warn)]">{t('works.loadFailed')}</p>
              : !read.signedIn ? <p className="py-6 text-[14px] text-[var(--text-faint)]">{t('works.signedOut')}</p>
                : !shown.length && !shownDrafts.length ? (
                  <div className="flex flex-col items-start gap-3 rounded-[12px] border border-dashed border-[var(--border)] px-5 py-6">
                    <p className="text-[14px] text-[var(--text-muted)]">{works.length || drafts.length ? t('works.noneFiltered') : t('works.none')}</p>
                    {!works.length && !drafts.length ? <button type="button" onClick={() => setChoosing(true)} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 text-[13px] text-[var(--text)] hover:bg-[var(--bg-field)]"><Plus size={14} aria-hidden />{t('works.publish')}</button> : null}
                  </div>
                ) : (
                  <ul className="flex flex-col">
                    {shown.map((w) => {
                      const Icon = KIND_ICON[w.kind];
                      return (
                        <li key={w.key}>
                          <button type="button" onClick={() => setPicked(w.key === picked ? null : w.key)} aria-pressed={w.key === picked} data-work={w.key}
                            className={`flex w-full min-w-0 items-center gap-3 rounded-[10px] px-2.5 py-2.5 text-left transition ${w.key === picked ? 'bg-[var(--bg-selected)]' : 'hover:bg-[var(--bg-hover)]'}`}>
                            <span className="grid h-10 w-16 shrink-0 place-items-center rounded-[7px] bg-[var(--bg-field)] text-[var(--text-faint)]"><Icon size={18} aria-hidden /></span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[14px] text-[var(--text)]">{w.title}</span>
                              <span className={`block truncate text-[12.5px] ${w.state === 'changes' ? 'text-[var(--warn)]' : 'text-[var(--text-faint)]'}`}>
                                {w.state === 'changes' && w.note ? w.note : [t(`works.kind_${w.kind}`), `v${w.version}`, t('works.editedAgo').replace('{when}', when(w.at)), ...(w.items > 1 ? [t('works.items').replace('{n}', String(w.items))] : [])].join(' · ')}
                              </span>
                            </span>
                            {w.state === 'listed' ? <span className="hidden shrink-0 items-center gap-1 text-[12.5px] tabular-nums text-[var(--text-faint)] sm:inline-flex"><Heart size={12} aria-hidden />{w.likes}</span> : null}
                            <span className={`shrink-0 rounded-full px-2.5 text-[12px] leading-[22px] ${TONE[w.state]}`}>{t(`works.${w.state}`)}</span>
                            {w.pending ? <span className={`hidden shrink-0 rounded-full px-2.5 text-[12px] leading-[22px] md:inline ${TONE[w.pending]}`}>{t(`works.pending${w.pending[0]!.toUpperCase()}${w.pending.slice(1)}`)}</span> : null}
                          </button>
                        </li>
                      );
                    })}
                    {shownDrafts.map((d) => (
                      <li key={d.key} className="flex min-w-0 items-center gap-3 rounded-[10px] px-2.5 py-2.5" data-work-draft={d.key}>
                        <span className="grid h-10 w-16 shrink-0 place-items-center rounded-[7px] border border-dashed border-[var(--border)] text-[var(--text-faint)]"><FileText size={17} aria-hidden /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] text-[var(--text)]">{d.title}</span>
                          <span className="block truncate text-[12.5px] text-[var(--text-faint)]">{t(`works.kind_${d.kind === 'media' ? 'pack' : 'tutorial'}`)} · {t('works.draft')}</span>
                        </span>
                        <button type="button" onClick={() => { try { localStorage.removeItem(d.key); } catch { /* off */ } setDrafts(readDrafts()); }} aria-label={t('works.deleteDraft')} title={t('works.deleteDraft')}
                          className="rounded-md p-1.5 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><X size={14} aria-hidden /></button>
                        <button type="button" onClick={d.start} className="h-7 rounded-full border border-[var(--border)] px-3 text-[12.5px] text-[var(--text)] hover:bg-[var(--bg-field)]">{t('works.continue')}</button>
                      </li>
                    ))}
                  </ul>
                )}
        </div>
        <aside className="min-w-0 border-l border-[var(--border)] pl-5 max-[900px]:border-l-0 max-[900px]:pl-0" aria-label={open?.title ?? t('works.title')}>
          {open ? <WorkDetail key={open.key} work={open} when={when} onChanged={() => setAgain((n) => n + 1)} onShareSkill={onShareSkill} ownSkills={ownSkills} />
            : <p className="pt-2 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('works.noWork')}</p>}
        </aside>
      </div>
      {choosing ? <PublishChooser ownSkills={ownSkills} onClose={() => setChoosing(false)} onShareSkill={(uid) => { setChoosing(false); onShareSkill(uid); }} onGithub={() => { setChoosing(false); onGithub(); }} /> : null}
    </div>
  );
}

/** One work opened: its numbers, its versions and how each review went, a new version, taking it down. */
function WorkDetail({ work, when, onChanged, onShareSkill, ownSkills }: {
  work: Work; when: (iso: string) => string; onChanged: () => void; onShareSkill: (uid: string) => void; ownSkills: Array<{ uid: string; name: string; title: string }>;
}) {
  const t = useT();
  const packs = useOwnPacks();
  const [busy, setBusy] = React.useState(false);
  const [sure, setSure] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [menu, setMenu] = React.useState(false);
  const Icon = KIND_ICON[work.kind];
  const [owner = '', name = ''] = work.key.replace(/^(films|tutorials)\//, '').replace(/^skill:/, '').split('/');
  /* its next version: shared from where it came from here (a film's project, a pack of one's own, a skill of one's own),
     a tutorial made a draft again */
  const project = work.kind === 'film' ? filmProject(name) : null;
  const pack = work.kind === 'pack' ? packs.find((p) => Object.values(p.name).some((n) => n.trim().toLowerCase() === work.title.trim().toLowerCase())) : undefined;
  const skill = ['skill', 'workbench', 'connector'].includes(work.kind) ? ownSkills.find((k) => k.name === name) : undefined;
  const canAgain = Boolean(project || pack || skill || work.kind === 'tutorial');
  const shareAgain = () => {
    if (project) { askShareFilm(project); return; }
    if (pack) { askShare([pack.path]); return; }
    if (skill) { onShareSkill(skill.uid); return; }
    if (work.kind === 'tutorial') {
      setBusy(true); setProblem(null);
      void tutorialAgain(owner, name).then((draft) => askShareTutorial(draft), (e) => setProblem(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
    }
  };
  /* taking it down: the listed version's submission; one only in review: that one */
  const listedSubmission = work.versions.find((v) => v.state === 'approved')?.id ?? (work.state === 'reviewing' || work.state === 'uploading' ? work.latest : null);
  const takeDown = () => {
    if (!listedSubmission) return;
    if (!sure) { setSure(true); return; }
    setBusy(true); setProblem(null);
    void shareApi.withdraw(listedSubmission).then(onChanged, (e) => setProblem(e instanceof Error ? e.message : String(e))).finally(() => { setBusy(false); setSure(false); });
  };
  const link = work.kind === 'tutorial' ? `https://openfilm.dev/tutorials/${owner}/${name}` : `https://openfilm.dev/@${work.key.match(/(?:films|tutorials)\/([^/]+)|skill:([^/]+)|packs\/([^-]+)-|media\/([^-]+)-/)?.slice(1).find(Boolean) ?? ''}`;
  return (
    <div data-work-detail={work.key}>
      <div className="grid aspect-video w-full place-items-center rounded-[10px] bg-[var(--bg-field)] text-[var(--text-faint)]"><Icon size={28} aria-hidden /></div>
      <h3 className="mt-3 text-[15px] font-semibold leading-snug text-[var(--text)]">{work.title}</h3>
      <p className="mt-0.5 text-[12.5px] text-[var(--text-faint)]">{t(`works.kind_${work.kind}`)} · v{work.version}</p>
      {work.state === 'listed' || work.state === 'withdrawn' ? (
        <dl className="mt-3 grid grid-cols-2 gap-2">
          <div className="rounded-[8px] bg-[var(--bg-field)] px-3 py-2"><dd className="text-[16px] font-semibold tabular-nums text-[var(--text)]">{work.likes}</dd><dt className="flex items-center gap-1 text-[12px] text-[var(--text-muted)]"><Heart size={11} aria-hidden />{t('works.likes')}</dt></div>
          <div className="rounded-[8px] bg-[var(--bg-field)] px-3 py-2"><dd className="text-[16px] font-semibold tabular-nums text-[var(--text)]">{work.comments}</dd><dt className="flex items-center gap-1 text-[12px] text-[var(--text-muted)]"><MessageCircle size={11} aria-hidden />{t('works.comments')}</dt></div>
        </dl>
      ) : null}
      {work.state === 'changes' && work.note ? <p className="mt-3 rounded-[8px] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-3 py-2 text-[13px] leading-relaxed text-[var(--text)]">{work.note}</p> : null}
      <p className="mb-1.5 mt-4 text-[12px] font-medium text-[var(--text-muted)]">{t('works.versions')}</p>
      <ol className="flex flex-col gap-2">
        {work.versions.map((v, i) => (
          <li key={v.id} className="text-[13px] leading-snug">
            <span className="text-[var(--text)]">v{v.version}</span>
            <span className="text-[var(--text-faint)]"> · {t(`assetDrawer.submissionState_${v.state}`)} · {when(v.at)}</span>
            {v.state === 'approved' && i === work.versions.findIndex((x) => x.state === 'approved') ? <span className="ml-1.5 rounded-full bg-[var(--bg-field)] px-1.5 text-[11px] text-[var(--text-muted)]">{t('works.current')}</span> : null}
            {v.note ? <span className="mt-0.5 block text-[12.5px] text-[var(--text-muted)]">{v.note}</span> : null}
          </li>
        ))}
      </ol>
      <div className="relative mt-4 flex flex-wrap items-center gap-2">
        {canAgain ? <button type="button" disabled={busy} onClick={shareAgain} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 text-[13px] text-[var(--text)] hover:bg-[var(--bg-field)] disabled:opacity-50">
          {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : null}{work.state === 'changes' ? t('works.fix') : t('works.shareAgain')}</button> : null}
        {work.kind === 'film' && work.state === 'listed' ? <button type="button" onClick={() => openExample(`${owner}/${name}`)} className="h-8 rounded-full px-3 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('works.open')}</button> : null}
        <button type="button" onClick={() => setMenu((m) => !m)} aria-label={t('communityHome.more')} aria-haspopup="menu" aria-expanded={menu}
          className="grid h-8 w-8 place-items-center rounded-full border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--bg-field)]"><EllipsisVertical size={15} aria-hidden /></button>
        {menu ? (
          <div role="menu" className="of-menu absolute left-0 top-10 z-10 min-w-[180px]" onMouseLeave={() => setMenu(false)}>
            <button type="button" role="menuitem" className="of-menu-item w-full" onClick={() => { void navigator.clipboard.writeText(link).catch(() => {}); setMenu(false); }}>{t('works.copyLink')}</button>
            {listedSubmission ? <button type="button" role="menuitem" className="of-menu-item w-full text-[var(--menu-danger,#fa8080)]" onClick={() => { setMenu(false); takeDown(); }}>{t('works.withdraw')}</button> : null}
          </div>
        ) : null}
      </div>
      {sure ? (
        <div className="mt-3 flex items-center gap-2 text-[13px]">
          <span className="text-[var(--warn)]">{t('works.withdrawSure')}</span>
          <button type="button" disabled={busy} onClick={takeDown} className="h-7 rounded-full bg-[var(--warn)] px-3 text-[12.5px] font-medium text-white disabled:opacity-50">{t('works.withdraw')}</button>
          <button type="button" onClick={() => setSure(false)} className="h-7 rounded-full px-2 text-[12.5px] text-[var(--text-muted)]">{t('communityHome.cancel')}</button>
        </div>
      ) : null}
      {problem ? <p role="alert" className="mt-2 text-[13px] text-[var(--warn)]">{problem}</p> : null}
    </div>
  );
}

/** Publish: what to publish first, then where it comes from; each goes on to its own steps. */
function PublishChooser({ ownSkills, onClose, onShareSkill, onGithub }: {
  ownSkills: Array<{ uid: string; name: string; title: string }>; onClose: () => void; onShareSkill: (uid: string) => void; onGithub: () => void;
}) {
  const t = useT();
  const packs = useOwnPacks();
  const [what, setWhat] = React.useState<'pack' | 'film' | 'code' | null>(null);
  const [projects, setProjects] = React.useState<Project[] | null>(null);
  React.useEffect(() => { if (what === 'film' && projects === null) void api.projects().then(setProjects, () => setProjects([])); }, [what, projects]);
  const go = (fn: () => void) => { onClose(); fn(); };
  const choice = (key: 'pack' | 'film' | 'tutorial' | 'code', Icon: typeof Boxes, title: string, note: string) => (
    <button key={key} type="button" data-publish-choice={key} onClick={() => (key === 'tutorial' ? go(() => askShareTutorial(null)) : setWhat(key))}
      className="flex flex-col items-start gap-1.5 rounded-[12px] border border-[var(--border)] p-4 text-left transition hover:border-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
      <Icon size={20} className="text-[var(--text)]" aria-hidden />
      <span className="text-[14px] font-medium text-[var(--text)]">{title}</span>
      <span className="text-[12.5px] leading-snug text-[var(--text-muted)]">{note}</span>
    </button>
  );
  const row = (key: string, label: string, onPick: () => void) => (
    <li key={key}><button type="button" onClick={onPick} className="flex w-full min-w-0 items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[14px] text-[var(--text)] hover:bg-[var(--bg-hover)]"><span className="truncate">{label}</span></button></li>
  );
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[rgba(0,0,0,0.45)] p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-publish-chooser="">
      <div role="dialog" aria-modal="true" aria-label={t('works.choose')} className="w-full max-w-[520px] rounded-[14px] border border-[var(--border)] bg-[var(--bg-raised)] p-5 shadow-[0_24px_64px_rgba(0,0,0,0.45)]">
        <div className="mb-4 flex items-center gap-2">
          {what ? <button type="button" onClick={() => setWhat(null)} className="rounded-md px-1.5 py-0.5 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('works.back')}</button> : null}
          <h2 className="flex-1 text-[16px] font-semibold text-[var(--text)]">{what === 'pack' ? t('works.pickPack') : what === 'film' ? t('works.pickFilm') : what === 'code' ? t('works.pickCode') : t('works.choose')}</h2>
          <button type="button" onClick={onClose} aria-label={t('works.close')} className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-field)] hover:text-[var(--text)]"><X size={18} aria-hidden /></button>
        </div>
        {what === null ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              {choice('pack', Boxes, t('works.choosePack'), t('works.choosePackNote'))}
              {choice('film', Clapperboard, t('works.chooseFilm'), t('works.chooseFilmNote'))}
              {choice('tutorial', BookOpen, t('works.chooseTutorial'), t('works.chooseTutorialNote'))}
              {choice('code', Puzzle, t('works.chooseCode'), t('works.chooseCodeNote'))}
            </div>
            <button type="button" onClick={() => go(onGithub)} className="mt-4 inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-faint)] hover:text-[var(--text)]"><Github size={13} aria-hidden /><SquareTerminal size={13} aria-hidden />{t('works.developer')}</button>
          </>
        ) : what === 'pack' ? (
          <>
            {packs.length ? <ul className="flex max-h-[320px] flex-col overflow-y-auto">{packs.map((p) => row(p.id, p.name['zh-CN'] ?? p.name.en ?? Object.values(p.name)[0] ?? p.id, () => go(() => askShare([p.path]))))}</ul>
              : <p className="text-[13.5px] leading-relaxed text-[var(--text-muted)]">{t('works.pickPackNone')}</p>}
            <p className="mt-3 text-[12.5px] text-[var(--text-faint)]">{t('works.pickFiles')}</p>
          </>
        ) : what === 'film' ? (
          projects === null ? <p><Loader2 size={15} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>
            : projects.filter((p) => !p.missing).length ? <ul className="flex max-h-[320px] flex-col overflow-y-auto">{projects.filter((p) => !p.missing).map((p) => row(p.id, p.name, () => go(() => askShareFilm(p.id))))}</ul>
              : <p className="text-[13.5px] text-[var(--text-muted)]">{t('works.pickFilmNone')}</p>
        ) : (
          ownSkills.length ? <ul className="flex max-h-[320px] flex-col overflow-y-auto">{ownSkills.map((k) => row(k.uid, k.title, () => onShareSkill(k.uid)))}</ul>
            : <p className="text-[13.5px] text-[var(--text-muted)]">{t('works.pickCodeNone')}</p>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** A share's own steps, in a window over My works: closed, the person is back among their works. */
export function PublishWindow({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[rgba(0,0,0,0.45)] p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-publish-window="">
      <div role="dialog" aria-modal="true" className="max-h-[92vh] w-full max-w-[720px] overflow-y-auto rounded-[14px] border border-[var(--border)] bg-[var(--bg-raised)] p-6 shadow-[0_24px_64px_rgba(0,0,0,0.45)]">
        {children}
      </div>
    </div>,
    document.body,
  );
}
