/**
 * 作品管理: everything the person published to the Community, as a creator studio lists it (YouTube Studio's Content,
 * Bilibili's 稿件管理, the Unity publisher portal): one row a work (not a version), tabs by kind, how they stand as
 * chips with their counts (none shown while empty), a table of its picture and name, how it stands, its version (a
 * newer one's state beside the live one), when it changed, its likes and comments; what one does with a row at its
 * right as the pointer is over it (its details, its page in the Community, more: a new version, its link, taking it
 * down). A row opened is the work's own page here: its numbers and facts, its versions with how each review went, its
 * comments, and what needs changing with why. Drafts kept on this computer are rows too. Publishing starts from the
 * Community's Publish (lib/community-share askPublishKind), its steps in a window over this page (PublishFlows).
 */
import React from 'react';
import { ArrowLeft, ArrowUpRight, BookOpen, Boxes, Clapperboard, Copy, Ellipsis, EllipsisVertical, FileText, Loader2, MessageCircle, PencilLine, Puzzle, RefreshCw, Search, Trash2, Upload, X } from 'lucide-react';
import { LANGUAGES, useLanguage, useT } from '@/i18n';
import { wordsApi, type EditedField, type WorkWords, type WordsBy } from '@/lib/community-words';
import { askPublishKind, askShare, askShareFilm, askShareTutorial, filmProject, shareApi, worksApi, type PublishKind, type Work } from '@/lib/community-share';
import { tutorialAgain, type TutorialDraft } from '@/lib/community-tutorials';
import { useOwnPacks } from '@/lib/own-packs';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { MenuSelect } from '../MenuSelect';
import { Card, CommentThreads, Metrics, Quiet, useCommentsOn } from './StudioParts';
import { Toast, useToast } from '../Toast';
import studio from './CreatorStudio.module.css';
import { useSocial } from '@/lib/community-social';
import { useCached } from '@/lib/community-cache';
import { useMyName } from '@/lib/community-profiles';

type State = 'all' | 'listed' | 'reviewing' | 'changes' | 'rejected' | 'drafts' | 'withdrawn';
type Kind = 'all' | 'pack' | 'film' | 'tutorial' | 'workbench' | 'skill';
const KIND_ICON = { pack: Boxes, media: Boxes, film: Clapperboard, tutorial: BookOpen, skill: Puzzle, workbench: Puzzle, connector: Puzzle } as const;
const kindOf = (w: Pick<Work, 'kind'>): Exclude<Kind, 'all'> => (w.kind === 'media' ? 'pack' : w.kind === 'connector' ? 'workbench' : w.kind);
export const TONE: Record<string, string> = {
  listed: 'text-[#2fbf71] before:bg-[#2fbf71]',
  reviewing: 'text-[var(--accent)] before:bg-[var(--accent)]',
  uploading: 'text-[var(--accent)] before:bg-[var(--accent)]',
  changes: 'text-[var(--warn)] before:bg-[var(--warn)]',
  rejected: 'text-[var(--danger,#e5484d)] before:bg-[var(--danger,#e5484d)]',
  withdrawn: 'text-[var(--text-muted)] before:bg-[var(--text-faint)]',
  drafts: 'text-[var(--text-muted)] before:bg-[var(--text-faint)]',
};
const COLUMNS = 'grid-cols-[minmax(280px,1fr)_120px_150px_104px_64px_64px_64px]';

/** How a work looks where it is listed: its name in the person's language, its picture, a line of what it is, how
    many got it (when counted), and its page in the Community. Given by whoever knows the Community's lists (PluginsPane). */
export interface WorkLook {
  title: string; cover: React.ReactNode; meta?: string; gets?: number | null; onView?: () => void;
  /** the work as the Community's pages name it, when it is not the work's own entry (a pack shared as its things) */
  entry?: string | null;
}

/** A draft of a share form kept on this computer (PublishFlows useDraft): what it is, its words, how to go on. */
export interface Draft { at: string; title: string; kind: 'pack' | 'tutorial'; key: string; start: () => void }
export function readDrafts(): Draft[] {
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
        const value = raw.value as { packTitle?: string };
        if (!paths.length) continue;
        out.push({ at, title: value.packTitle?.trim() || paths[0]!.split('/').pop() || '…', kind: 'pack', key, start: () => askShare(paths) });
      }
    }
  } catch { /* storage off: no drafts */ }
  return out;
}

/**
 * The person's works as the Community lists them: what was read last at once (kept on this computer too), read again
 * under it (when older than half a minute, after a share ended: `stamp`, or asked: `reload`). Shared by 作品管理 and
 * the creator studio's other sections, so going between them reads nothing again.
 */
export function useMyWorks(stamp = 0): { read: { signedIn: boolean; works: Work[] } | 'failed' | null; reload: () => void } {
  const me = useMyName();
  const { value, failed, reload } = useCached(`works:mine:${me ?? ''}`, worksApi.mine, { persist: true, stamp });
  return { read: value ?? (failed ? 'failed' : null), reload };
}

export function MyWorksPage({ stamp, focus, look, ownSkills, onShareSkill, onFocus, onTitle }: {
  /** a share ended: read again */
  stamp: number;
  /** the work to open at once (its Community entry or key), from its page's "Manage" */
  focus?: string | null;
  look: (work: Work) => WorkLook;
  /** the person's own plugins and skills, to publish again */
  ownSkills: Array<{ uid: string; name: string; title: string }>;
  onShareSkill: (uid: string) => void;
  /** a work opened or closed here (its entry or key; null: the list) */
  onFocus: (key: string | null) => void;
  /** the name of the work open here (null: none), for the way to it at the top */
  onTitle?: (title: string | null) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const { read, reload } = useMyWorks(stamp);
  const [state, setState] = React.useState<State>('all');
  const [kind, setKind] = React.useState<Kind>('all');
  const [query, setQuery] = React.useState('');
  const [sort, setSort] = React.useState<'updated' | 'likes'>('updated');
  const [drafts, setDrafts] = React.useState<Draft[]>(() => readDrafts());
  React.useEffect(() => { setDrafts(readDrafts()); }, [stamp]);
  const works = read && read !== 'failed' ? read.works : [];
  const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(language, { year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', month: 'short', day: 'numeric' }); };
  const open = focus ? works.find((w) => w.entry === focus || w.key === focus || look(w).entry === focus) ?? null : null;
  const openTitle = open ? look(open).title : null;
  React.useEffect(() => { onTitle?.(openTitle); }, [openTitle, onTitle]);
  if (open) return <WorkPage work={open} look={look(open)} when={when} ownSkills={ownSkills} onShareSkill={onShareSkill} onBack={() => onFocus(null)} onChanged={reload} />;
  if (focus && read === null) return <p className="py-10"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>;

  const ofKind = (w: Work) => kind === 'all' || kindOf(w) === kind;
  const inState = (w: Work, s: State) => s === 'all' || w.state === s || (s === 'reviewing' && w.state === 'uploading');
  const matches = (title: string) => !query.trim() || title.toLowerCase().includes(query.trim().toLowerCase());
  /* in the order the Community lists them everywhere: films, plugins, skills, assets (notes from before, a tutorial last) */
  const kinds = (['film', 'workbench', 'skill', 'pack', 'tutorial'] as const).filter((k) => works.some((w) => kindOf(w) === k) || drafts.some((d) => d.kind === k));
  const count = (s: State) => (s === 'drafts' ? drafts.filter((d) => kind === 'all' || d.kind === kind).length : works.filter((w) => ofKind(w) && inState(w, s)).length + (s === 'all' ? drafts.filter((d) => kind === 'all' || d.kind === kind).length : 0));
  const shown = works.filter((w) => ofKind(w) && inState(w, state) && matches(look(w).title))
    .sort((a, b) => (sort === 'likes' ? b.likes - a.likes : 0) || (a.at < b.at ? 1 : -1));
  const shownDrafts = state === 'all' || state === 'drafts' ? drafts.filter((d) => (kind === 'all' || d.kind === kind) && matches(d.title)) : [];

  if (read === null) return <p className="py-10"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>;
  if (read === 'failed') return <p role="alert" className="py-10 text-[14px] text-[var(--warn)]">{t('works.loadFailed')}</p>;
  if (!read.signedIn) return <p className="py-10 text-[14px] text-[var(--text-faint)]">{t('works.signedOut')}</p>;
  if (!works.length && !drafts.length) return <FirstWork />;

  return (
    <div className="flex min-h-0 flex-col" data-my-works="">
      {/* the kinds of work, as a studio's tabs */}
      {kinds.length > 1 ? <div className="mb-4 flex items-center gap-6 border-b border-[var(--frame-line,var(--border))]" role="tablist" aria-label={t('works.title')}>
        {(['all', ...kinds] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setState('all'); }} data-works-kind={k}
            className={`relative -mb-px h-10 text-[14px] font-semibold transition ${kind === k ? 'text-[var(--text)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2.5px] after:rounded-full after:bg-[var(--accent)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
            {k === 'all' ? t('works.all') : t(`works.kind_${k}`)}
          </button>
        ))}
      </div> : null}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="relative">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('works.search')} aria-label={t('works.search')}
            className="h-8 w-[220px] rounded-full border border-[var(--border)] bg-transparent pl-8 pr-3 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--text-muted)]" />
        </span>
        {(['all', 'listed', 'reviewing', 'changes', 'rejected', 'drafts', 'withdrawn'] as const).filter((s) => s === 'all' || count(s) > 0).map((s) => (
          <button key={s} type="button" aria-pressed={state === s} onClick={() => setState(s)} data-works-state={s}
            className={`h-8 rounded-full px-3 text-[13px] transition ${state === s ? 'bg-[var(--text)] font-medium text-[var(--bg-raised)]' : `border border-[var(--border)] hover:bg-[var(--bg-hover)] ${s === 'changes' ? 'text-[var(--warn)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}`}>
            {t(`works.${s}`)}<span className="ml-1.5 tabular-nums opacity-70">{count(s)}</span>
          </button>
        ))}
        <span className="flex-1" />
        <MenuSelect label={t('works.sort')} size="md" block={false} menuWidth="content" value={sort} onPick={(v) => setSort(v as 'updated' | 'likes')}
          groups={[{ choices: [{ value: 'updated', label: t('works.sortUpdated') }, { value: 'likes', label: t('works.sortLikes') }] }]} />
      </div>
      <div className="min-w-0 overflow-x-auto">
        <div className={`grid ${COLUMNS} min-w-[850px] items-center gap-x-4 border-b border-[var(--border)] px-3 pb-2 text-[12px] font-medium text-[var(--text-faint)]`} role="row">
          <span>{t('works.colWork')}</span><span>{t('works.colState')}</span><span>{t('works.colVersion')}</span><span>{t('works.colUpdated')}</span>
          <span className="text-right">{t('works.gets')}</span><span className="text-right">{t('works.likes')}</span><span className="text-right">{t('works.comments')}</span>
        </div>
        {!shown.length && !shownDrafts.length ? <p className="px-3 py-8 text-[14px] text-[var(--text-faint)]">{t('works.noneFiltered')}</p> : null}
        <ul className="min-w-[850px]">
          {shown.map((w) => { const l = look(w); return <WorkRow key={w.key} work={w} look={l} when={when} onOpen={() => onFocus(l.entry ?? w.entry ?? w.key)} onChanged={reload} ownSkills={ownSkills} onShareSkill={onShareSkill} />; })}
          {shownDrafts.map((d) => (
            <li key={d.key} className={`group grid ${COLUMNS} items-center gap-x-4 border-b border-[var(--border)] px-3 py-3`} data-work-draft={d.key}>
              <span className="flex min-w-0 items-center gap-3">
                <span className="grid h-[54px] w-24 shrink-0 place-items-center rounded-[8px] border border-dashed border-[var(--border)] text-[var(--text-faint)]"><FileText size={18} aria-hidden /></span>
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-medium text-[var(--text)]">{d.title}</span>
                  <span className="block truncate text-[12.5px] text-[var(--text-faint)]">{t(`works.kind_${d.kind}`)} · {t('works.draft')}</span>
                </span>
              </span>
              <span className={`inline-flex items-center gap-1.5 text-[13px] before:h-1.5 before:w-1.5 before:rounded-full ${TONE.drafts}`}>{t('works.drafts')}</span>
              <span className="text-[13px] text-[var(--text-faint)]">—</span>
              <span className="text-[13px] tabular-nums text-[var(--text-muted)]">{when(d.at)}</span>
              <span className="col-span-3 flex justify-end gap-1.5">
                <button type="button" onClick={d.start} className="h-7 rounded-full border border-[var(--border)] px-3 text-[12.5px] text-[var(--text)] hover:bg-[var(--bg-field)]">{t('works.continue')}</button>
                <button type="button" onClick={() => { try { localStorage.removeItem(d.key); } catch { /* off */ } setDrafts(readDrafts()); }} aria-label={t('works.deleteDraft')} title={t('works.deleteDraft')}
                  className="rounded-md p-1.5 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><X size={14} aria-hidden /></button>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** No work yet: what one may publish, each its own way in (a film's notes once a film of theirs is listed: not yet). */
export function FirstWork() {
  const t = useT();
  const kinds: Array<[PublishKind, typeof Boxes]> = [['pack', Boxes], ['film', Clapperboard], ['code', Puzzle]];
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center" data-works-first="">
      <span className="grid h-14 w-14 place-items-center rounded-full bg-[var(--bg-field)] text-[var(--text-muted)]"><Upload size={22} aria-hidden /></span>
      <h2 className="mt-4 text-[18px] font-semibold text-[var(--text)]">{t('works.firstTitle')}</h2>
      <p className="mt-1.5 max-w-[420px] text-[14px] leading-relaxed text-[var(--text-muted)]">{t('works.firstNote')}</p>
      <div className="mt-6 grid w-full max-w-[520px] grid-cols-3 gap-3">
        {kinds.map(([k, Icon]) => (
          <button key={k} type="button" onClick={() => askPublishKind(k)} data-publish-choice={k}
            className="flex flex-col items-center gap-2 rounded-[12px] border border-[var(--border)] px-3 py-4 transition hover:border-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
            <Icon size={20} className="text-[var(--text)]" aria-hidden />
            <span className="text-[13.5px] font-medium text-[var(--text)]">{t(`works.choose_${k}`)}</span>
            <span className="text-[12px] leading-snug text-[var(--text-faint)]">{t(`works.choose_${k}Note`)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** What publishing a work again starts from here: a film's project, a pack of one's own, a skill of one's own, a tutorial made a draft. */
function useAgain(work: Work, ownSkills: Array<{ uid: string; name: string; title: string }>, onShareSkill: (uid: string) => void, listedAs: string | null = null) {
  const packs = useOwnPacks();
  const [owner = '', name = ''] = work.key.replace(/^(films|tutorials)\//, '').replace(/^skill:/, '').split('/');
  const project = work.kind === 'film' ? filmProject(name) : null;
  const pack = work.kind === 'pack' || work.kind === 'media' ? packs.find((p) => Object.values(p.name).some((n) => n.trim().toLowerCase() === work.title.trim().toLowerCase())) : undefined;
  const skill = ['skill', 'workbench', 'connector'].includes(work.kind) ? ownSkills.find((k) => k.name === name) : undefined;
  const can = Boolean(project || pack || skill || work.kind === 'tutorial');
  const start = async () => {
    if (project) { askShareFilm(project); return; }
    if (pack) { askShare([pack.path]); return; }
    if (skill) { onShareSkill(skill.uid); return; }
    if (work.kind === 'tutorial') askShareTutorial(await tutorialAgain(owner, name));
  };
  /* taking it down: the listed version's submission; one only in review: that one */
  const listed = work.versions.find((v) => v.state === 'approved')?.id ?? (work.state === 'reviewing' || work.state === 'uploading' ? work.latest : null);
  /* its page on openfilm.dev: by the entry the Community lists it under (a pack shared as its things: its pack's) */
  const entry = listedAs ?? work.entry;
  const link = entry?.startsWith('pack:') ? `https://openfilm.dev/packs/${entry.slice(5)}`
    : work.kind === 'tutorial' ? `https://openfilm.dev/tutorials/${owner}/${name}`
      : work.kind === 'film' ? `https://openfilm.dev/films/${owner}/${name}` : `https://openfilm.dev/@${owner}`;
  return { can, start, listed, link };
}

/**
 * How many got a work: a plugin's, a skill's or a pack's installs (its look's), a film's how many made it their own
 * (做同款), as the Community counts it now; null when it is not counted.
 */
export function useGets(): (work: Work, look: WorkLook) => number | null {
  const social = useSocial();
  return (work, look) => {
    if (look.gets != null) return look.gets;
    if (work.kind !== 'film') return null;
    const entry = (look.entry ?? work.entry ?? '').toLowerCase();
    return entry ? social.counts[entry]?.remixes ?? 0 : null;
  };
}

/* a work's likes and comments as its page in the Community counts them (a pack shared as its things: its pack's) */
function useCounted(work: Work, look: WorkLook): Work {
  const social = useSocial();
  const c = look.entry ? social.counts[look.entry] : undefined;
  return c ? { ...work, likes: c.likes ?? work.likes, comments: c.comments ?? work.comments } : work;
}

/** One work in the table: its picture and name, how it stands, its versions, when, likes and comments; what to do at its right. */
function WorkRow({ work: given, look, when, onOpen, onChanged, ownSkills, onShareSkill }: {
  work: Work; look: WorkLook; when: (iso: string) => string; onOpen: () => void; onChanged: () => void;
  ownSkills: Array<{ uid: string; name: string; title: string }>; onShareSkill: (uid: string) => void;
}) {
  const gets = useGets()(given, look);
  const t = useT();
  const work = useCounted(given, look);
  const again = useAgain(work, ownSkills, onShareSkill, look.entry ?? null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [sure, setSure] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const items: ContextMenuEntry[] = [
    ...(again.can ? [{ id: 'again', label: work.state === 'changes' ? t('works.fix') : t('works.shareAgain'), icon: <RefreshCw size={15} />, onSelect: () => { void again.start().catch((e) => setProblem(e instanceof Error ? e.message : String(e))); } }] : []),
    { id: 'link', label: t('works.copyLink'), icon: <Copy size={15} />, onSelect: () => { void navigator.clipboard.writeText(again.link).catch(() => {}); } },
    ...(again.listed ? [{ id: 'withdraw', label: t('works.withdraw'), icon: <Trash2 size={15} />, danger: true, onSelect: () => setSure(true) }] : []),
  ];
  return (
    <li className="border-b border-[var(--border)]" data-work={work.key}>
      <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}
        className={`group grid ${COLUMNS} cursor-pointer items-center gap-x-4 px-3 py-3 transition hover:bg-[var(--bg-hover)]`}>
        <span className="flex min-w-0 items-center gap-3">
          <span className="relative h-[54px] w-24 shrink-0 overflow-hidden rounded-[8px] bg-[var(--bg-field)]">{look.cover}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-medium text-[var(--text)]">{look.title}</span>
            <span className={`block truncate text-[12.5px] ${work.state === 'changes' ? 'text-[var(--warn)]' : 'text-[var(--text-faint)]'}`}>
              {work.state === 'changes' && work.note ? work.note : look.meta ?? t(`works.kind_${kindOf(work)}`)}
            </span>
          </span>
          {/* what one does with it, as the pointer is over it */}
          <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex" onClick={(e) => e.stopPropagation()}>
            <IconButton label={t('works.details')} onClick={onOpen}><PencilLine size={15} aria-hidden /></IconButton>
            {look.onView && work.state === 'listed' ? <IconButton label={t('works.open')} onClick={look.onView}><ArrowUpRight size={15} aria-hidden /></IconButton> : null}
            <IconButton label={t('communityHome.more')} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 4 }); }}><EllipsisVertical size={15} aria-hidden /></IconButton>
          </span>
        </span>
        <span className="min-w-0">
          <span className={`inline-flex items-center gap-1.5 text-[13px] before:h-1.5 before:w-1.5 before:rounded-full ${TONE[work.state]}`}>{t(`works.${work.state}`)}</span>
        </span>
        <span className="min-w-0 text-[13px] tabular-nums text-[var(--text-muted)]">
          v{work.version}{work.pending ? <span className={`ml-1.5 text-[12px] ${work.pending === 'changes' ? 'text-[var(--warn)]' : 'text-[var(--accent)]'}`}>· v{work.versions[0]?.version ?? ''} {t(`works.${work.pending}`)}</span> : null}
        </span>
        <span className="text-[13px] tabular-nums text-[var(--text-muted)]">{when(work.at)}</span>
        <span className="text-right text-[13px] tabular-nums text-[var(--text-muted)]">{work.state === 'listed' && gets != null ? gets.toLocaleString() : '—'}</span>
        <span className="text-right text-[13px] tabular-nums text-[var(--text-muted)]">{work.state === 'listed' ? work.likes : '—'}</span>
        <span className="text-right text-[13px] tabular-nums text-[var(--text-muted)]">{work.state === 'listed' ? work.comments : '—'}</span>
      </div>
      {sure ? <Withdraw work={work} listed={again.listed} onDone={() => { setSure(false); onChanged(); }} onCancel={() => setSure(false)} /> : null}
      {problem ? <p role="alert" className="px-3 pb-2 text-[13px] text-[var(--warn)]">{problem}</p> : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" items={items} onClose={() => setMenu(null)} /> : null}
    </li>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); onClick(e); }}
      className="grid h-8 w-8 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-field)] hover:text-[var(--text)]">{children}</button>
  );
}

/** Taking a work down, said once more before it is done. */
function Withdraw({ work, listed, onDone, onCancel }: { work: Work; listed: string | null; onDone: () => void; onCancel: () => void }) {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  if (!listed) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 bg-[color-mix(in_srgb,var(--warn)_8%,transparent)] px-3 py-2.5 text-[13px]" data-work-withdraw={work.key}>
      <span className="min-w-0 flex-1 text-[var(--text)]">{t('works.withdrawNote')}</span>
      {problem ? <span role="alert" className="text-[var(--warn)]">{problem}</span> : null}
      <button type="button" onClick={onCancel} className="h-7 rounded-full px-3 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('communityHome.cancel')}</button>
      <button type="button" disabled={busy} onClick={() => { setBusy(true); void shareApi.withdraw(listed).then(onDone, (e) => setProblem(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false)); }}
        className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--warn)] px-3 text-[12.5px] font-medium text-white disabled:opacity-50">
        {busy ? <Loader2 size={12} className="animate-spin" aria-hidden /> : null}{t('works.withdraw')}
      </button>
    </div>
  );
}

/**
 * One work's own page in 作品管理, as YouTube Studio's page of one video is: the way back; a head card (its picture,
 * what sort it is, its name, how it stands, its version and when it changed; a new version, its page in the Community,
 * more); what needs changing and why; then tabs: its overview (its numbers as a strip, its facts, the latest said on
 * it), its versions as a timeline with how each review went, its words in every language, and what was said on it, in
 * threads answered here.
 */
function WorkPage({ work, look, when, ownSkills, onShareSkill, onBack, onChanged }: {
  work: Work; look: WorkLook; when: (iso: string) => string; ownSkills: Array<{ uid: string; name: string; title: string }>; onShareSkill: (uid: string) => void;
  onBack: () => void; onChanged: () => void;
}) {
  const t = useT();
  const counted = useCounted(work, look);
  const gets = useGets()(work, look);
  const again = useAgain(work, ownSkills, onShareSkill, look.entry ?? null);
  const [tab, setTab] = React.useState<'overview' | 'versions' | 'words' | 'comments'>('overview');
  /* the work as the Community's pages name it: its words are written there */
  const entry = look.entry ?? work.entry;
  const listed = work.state === 'listed';
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [sure, setSure] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [stamp, setStamp] = React.useState(0);
  const toast = useToast();
  const me = useMyName();
  const said = useCommentsOn(listed && entry ? [work] : [], () => look, stamp);
  const Icon = KIND_ICON[work.kind];
  const startAgain = () => { setBusy(true); void again.start().catch((e) => toast.showError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false)); };
  const current = work.versions.findIndex((v) => v.state === 'approved');
  /* first listed: the oldest version's day */
  const first = work.versions[work.versions.length - 1]?.at ?? work.at;
  const tabs = ['overview', 'versions', ...(entry && listed ? ['words' as const, 'comments' as const] : [])] as const;
  const threads = (items: NonNullable<typeof said>) => (
    <CommentThreads items={items} me={me} look={() => look} showWork={false} onChanged={() => setStamp((n) => n + 1)} onProblem={(x) => toast.showError(x)} />
  );
  return (
    <div data-work-page={work.key}>
      <button type="button" onClick={onBack} className={studio.back} data-work-back="">
        <ArrowLeft size={15} aria-hidden />{t('works.title')}
      </button>
      <section className={studio.workHead}>
        <span className={studio.workCover}>{look.cover}</span>
        <div className={studio.workWords}>
          <p className={studio.workKind}><Icon size={13} aria-hidden />{t(`works.kind_${kindOf(work)}`)}{look.meta ? <><span aria-hidden>·</span>{look.meta}</> : null}</p>
          <h1>{look.title}</h1>
          <p className={studio.workLine}>
            <span className={`inline-flex items-center gap-1.5 before:h-1.5 before:w-1.5 before:rounded-full ${TONE[work.state]}`}>{t(`works.${work.state}`)}</span>
            <span className="tabular-nums">v{work.version}</span>
            {work.pending ? <span className={work.pending === 'changes' ? 'text-[var(--warn)]' : 'text-[var(--accent)]'}>{t(`works.pending${work.pending[0]!.toUpperCase()}${work.pending.slice(1)}`)}</span> : null}
            <span>{t('works.editedAgo').replace('{when}', when(work.at))}</span>
          </p>
          <div className={studio.workActions}>
            {again.can ? (
              <button type="button" disabled={busy} onClick={startAgain} className={studio.primary} data-work-again="">
                {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <RefreshCw size={14} aria-hidden />}{work.state === 'changes' ? t('works.fix') : t('works.shareAgain')}
              </button>
            ) : null}
            {look.onView && listed ? <button type="button" onClick={look.onView} className={studio.ghost}><ArrowUpRight size={14} aria-hidden />{t('works.open')}</button> : null}
            <button type="button" aria-label={t('communityHome.more')} title={t('communityHome.more')} aria-haspopup="menu" className={studio.round}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }}><Ellipsis size={16} aria-hidden /></button>
          </div>
        </div>
      </section>
      {sure ? <div className="mt-4 overflow-hidden rounded-[12px]"><Withdraw work={work} listed={again.listed} onDone={() => { setSure(false); onChanged(); }} onCancel={() => setSure(false)} /></div> : null}
      {work.state === 'changes' || work.pending === 'changes' ? (
        <div className={studio.changes} data-work-changes="">
          <b>{t('works.changesTitle')}</b>
          <p>{work.note ?? work.versions[0]?.note ?? t('works.changesNone')}</p>
          <p>{t('works.changesNext')}</p>
        </div>
      ) : work.state === 'rejected' || work.pending === 'rejected' ? (
        <div className={studio.changes} data-work-rejected="">
          <b>{t('works.rejectedTitle')}</b>
          <p>{work.note ?? work.versions[0]?.note ?? t('works.changesNone')}</p>
          <p>{t('works.rejectedNext')}</p>
        </div>
      ) : null}

      <div className={studio.tabs} role="tablist">
        {tabs.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-work-tab={k}>
            <span>{t(`works.tab_${k}`)}{k === 'versions' ? <i>{work.versions.length}</i> : k === 'comments' ? <i>{counted.comments}</i> : null}</span>
          </button>
        ))}
      </div>
      <div className="pt-5">
        {tab === 'overview' ? (
          <div className={studio.board}>
            <Metrics label={t('works.tab_overview')} items={[
              { key: 'likes', label: t('works.likes'), value: listed ? counted.likes : null },
              { key: 'comments', label: t('works.comments'), value: listed ? counted.comments : null, ...(listed && entry ? { go: () => setTab('comments') } : {}) },
              { key: 'gets', label: t('works.gets'), value: listed && gets != null ? gets : null },
            ]} />
            <div className={studio.columns}>
              <Card title={t('studio.workInfo')} data="info">
                <dl className={studio.info}>
                  <div><dt>{t('studio.infoKind')}</dt><dd>{t(`works.kind_${kindOf(work)}`)}{look.meta ? ` · ${look.meta}` : ''}</dd></div>
                  <div><dt>{t('studio.infoVersion')}</dt><dd className="tabular-nums">v{work.version}</dd></div>
                  <div><dt>{t('studio.infoFirst')}</dt><dd>{when(first)}</dd></div>
                  <div><dt>{t('studio.infoUpdated')}</dt><dd>{when(work.at)}</dd></div>
                  {work.items ? <div><dt>{t('studio.infoItems')}</dt><dd className="tabular-nums">{work.items.toLocaleString()}</dd></div> : null}
                  <div><dt>{t('studio.infoLink')}</dt><dd><button type="button" className={studio.linkCopy} title={again.link}
                    onClick={() => { void navigator.clipboard.writeText(again.link).then(() => toast.show(t('works.copied')), () => {}); }}>
                    <span>{again.link.replace(/^https:\/\//, '')}</span><Copy size={13} aria-hidden /></button></dd></div>
                </dl>
              </Card>
              {listed && entry ? (
                <Card title={t('studio.latestComments')} data="comments" all={said && said.length > 3 ? () => setTab('comments') : undefined}>
                  {said === null ? <p className={studio.quiet}>…</p> : said.length ? threads(said.slice(0, 3)) : <Quiet icon={MessageCircle} text={t('studio.noCommentsShort')} />}
                </Card>
              ) : null}
            </div>
          </div>
        ) : tab === 'versions' ? (
          <ol className={studio.timeline} data-work-versions="">
            {work.versions.map((v, i) => (
              <li key={v.id} data-state={v.state} data-current={i === current || undefined}>
                <span className={studio.timelineDot} aria-hidden />
                <div className={studio.timelineBody}>
                  <p className={studio.timelineHead}>
                    <b className="tabular-nums">v{v.version}</b>
                    <span>{t(`assetDrawer.submissionState_${v.state}`)}</span>
                    {i === current ? <i>{t('works.current')}</i> : null}
                    <time>{when(v.at)}</time>
                  </p>
                  {v.note ? <p className={studio.timelineNote}>{v.note}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        ) : tab === 'words' && entry ? <WordsTab entry={entry} />
          : said === null ? <p className="py-6"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>
            : said.length ? threads(said) : <div className={studio.empty}><MessageCircle size={22} strokeWidth={1.6} aria-hidden /><p>{t('studio.noComments')}</p></div>}
      </div>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} items={[
          { id: 'link', label: t('works.copyLink'), icon: <Copy size={15} />, onSelect: () => { void navigator.clipboard.writeText(again.link).then(() => toast.show(t('works.copied')), () => {}); } },
          ...(again.listed ? [{ id: 'withdraw', label: t('works.withdraw'), icon: <Trash2 size={15} />, danger: true, onSelect: () => setSure(true) }] : []),
        ]} onClose={() => setMenu(null)} />
      ) : null}
      <Toast toast={toast.current} />
    </div>
  );
}

/**
 * A work's words in every language, as its author edits them: their own language first (its words: changed, without a
 * new version, and what OpenFilm translated from them is translated again), then each other one, OpenFilm's
 * translation or theirs, each saved on its own; one of theirs given back to OpenFilm to translate.
 */
function WordsTab({ entry }: { entry: string }) {
  const t = useT();
  const [words, setWords] = React.useState<WorkWords | null | 'failed'>(null);
  React.useEffect(() => {
    let live = true;
    void wordsApi.read(entry).then((w) => { if (live) setWords(w); }, () => { if (live) setWords('failed'); });
    return () => { live = false; };
  }, [entry]);
  if (words === null) return <p className="py-6"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>;
  if (words === 'failed') return <p role="alert" className="py-6 text-[14px] text-[var(--warn)]">{t('words.failed')}</p>;
  const order = [words.source, ...LANGUAGES.map((l) => l.code).filter((c) => c !== words.source)];
  return (
    <div className="max-w-[760px]" data-work-words={entry}>
      {/* a Community that translates nothing (no model) promises no translation */}
      <p className="mb-5 text-[13.5px] leading-relaxed text-[var(--text-muted)]">{t(words.translating === false ? 'words.noteOff' : 'words.note')}</p>
      <div className="flex flex-col gap-3">
        {order.map((lang) => <LangWords key={`${lang}:${JSON.stringify(words.langs[lang] ?? {})}`} entry={entry} lang={lang} words={words} onSaved={setWords} />)}
      </div>
    </div>
  );
}

const LIMITS: Record<EditedField, number> = { name: 60, about: 300, title: 80, description: 300 };
const BADGE: Record<WordsBy, string> = {
  source: 'bg-[var(--text)] text-[var(--bg-raised)]',
  author: 'bg-[color-mix(in_srgb,#2fbf71_18%,transparent)] text-[#2fbf71]',
  machine: 'bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--accent)]',
  none: 'bg-[var(--bg-field)] text-[var(--text-muted)]',
};

/** One language of a work's words: whose they are, each word to edit, saved on its own. */
function LangWords({ entry, lang, words, onSaved }: { entry: string; lang: string; words: WorkWords; onSaved: (words: WorkWords) => void }) {
  const t = useT();
  const said = words.langs[lang] ?? { by: {} };
  const [draft, setDraft] = React.useState<Partial<Record<EditedField, string>>>(() => Object.fromEntries(words.fields.map((f) => [f, said[f] ?? ''])));
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const by = (f: EditedField): WordsBy => said.by[f] ?? 'none';
  const state: WordsBy = lang === words.source ? 'source' : words.fields.some((f) => by(f) === 'author') ? 'author' : words.fields.some((f) => by(f) === 'machine') ? 'machine' : 'none';
  const changed = words.fields.filter((f) => (draft[f] ?? '').trim() !== (said[f] ?? '').trim());
  const valid = words.fields.every((f) => [...(draft[f] ?? '')].length <= LIMITS[f]) && (lang !== words.source || words.fields.every((f) => (draft[f] ?? '').trim()));
  const write = (what: Partial<Record<EditedField, string>>) => {
    setBusy(true); setProblem(null);
    void wordsApi.write(entry, lang, what).then(onSaved, (e) => setProblem(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  const name = LANGUAGES.find((l) => l.code === lang)?.name ?? lang;
  const off = words.translating === false;
  return (
    <section className="rounded-[12px] border border-[var(--border)] px-4 py-3.5" data-words-lang={lang} data-words-by={state}>
      <header className="mb-3 flex items-center gap-2">
        <h3 className="text-[14px] font-semibold text-[var(--text)]">{name}</h3>
        {state === 'source' ? <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${BADGE.source}`}>{t('words.by_source')}</span> : null}
        <span className="flex-1" />
        {state === 'author' ? (
          <button type="button" disabled={busy} onClick={() => write(Object.fromEntries(words.fields.filter((f) => by(f) === 'author').map((f) => [f, ''])))}
            className="text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-50">{t(off ? 'words.giveBackOff' : 'words.giveBack')}</button>
        ) : null}
      </header>
      <div className="flex flex-col gap-2.5">
        {words.fields.map((f) => {
          const long = f === 'about' || f === 'description';
          const value = draft[f] ?? '';
          const field = 'w-full rounded-[8px] border border-[var(--border)] bg-transparent px-3 text-[14px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--text-muted)]';
          return (
            <label key={f} className="block">
              <span className="mb-1 flex items-baseline justify-between text-[12px] text-[var(--text-muted)]">
                {/* whose this word is in this language: theirs, OpenFilm's translation, or none yet */}
                <span className="inline-flex items-center gap-2">{t(`words.field_${f}`)}{state !== 'source' ? <span className={`rounded-full px-1.5 py-px text-[11px] font-medium ${BADGE[by(f)]}`}>{t(off && by(f) === 'none' ? 'words.by_untranslated' : `words.by_${by(f)}`)}</span> : null}</span><span className={`tabular-nums ${[...value].length > LIMITS[f] ? 'text-[var(--warn)]' : 'text-[var(--text-faint)]'}`}>{[...value].length} / {LIMITS[f]}</span></span>
              {long ? <textarea value={value} rows={2} onChange={(e) => setDraft({ ...draft, [f]: e.target.value })} placeholder={t('words.none')} className={`${field} resize-y py-2 leading-relaxed`} />
                : <input value={value} onChange={(e) => setDraft({ ...draft, [f]: e.target.value })} placeholder={t('words.none')} className={`${field} h-9`} />}
            </label>
          );
        })}
      </div>
      {changed.length || problem ? (
        <footer className="mt-3 flex items-center gap-3">
          <p className={`min-w-0 flex-1 text-[12.5px] ${problem ? 'text-[var(--warn)]' : 'text-[var(--text-faint)]'}`}>{problem ?? (lang === words.source ? t(off ? 'words.sourceNoteOff' : 'words.sourceNote') : t('words.authorNote'))}</p>
          {changed.length ? <button type="button" onClick={() => setDraft(Object.fromEntries(words.fields.map((f) => [f, said[f] ?? ''])))} className="h-8 rounded-full px-3 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('communityHome.cancel')}</button> : null}
          {changed.length ? (
            <button type="button" disabled={busy || !valid} onClick={() => write(Object.fromEntries(changed.map((f) => [f, (draft[f] ?? '').trim()])))}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--text)] px-4 text-[13px] font-medium text-[var(--bg-raised)] disabled:opacity-40">
              {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : null}{t('words.save')}
            </button>
          ) : null}
        </footer>
      ) : null}
    </section>
  );
}
