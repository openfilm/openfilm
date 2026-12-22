/**
 * 作品管理: everything the person published to the Community, as a creator studio lists it (YouTube Studio's Content,
 * Bilibili's 稿件管理, the Unity publisher portal): one row a work (not a version), tabs by kind with how many each
 * has, how they stand as chips with their counts (none shown while empty), a table of its picture and name, how it
 * stands, its version (a newer one's state under the live one), when it changed, how many got it, its likes and
 * comments; what one does with a row in its own column at its right as the pointer is over it (its details, its page
 * in the Community, more: a new version, its link, deleting it). Rows are ticked to be deleted together, the table's
 * head then saying how many and Delete. Deleting is for good, as YouTube's and Bilibili's is: said plainly, with a box
 * to tick, before it is done (DeleteWorks). A row opened is the work's own page here: its numbers and facts, its
 * versions with how each review went, its comments, and what needs changing with why. Drafts kept on this computer are
 * rows too. Publishing starts from the Community's Publish (lib/community-share askPublishKind), its steps in a window
 * over this page (PublishFlows).
 */
import { reviewNote } from '@/lib/community-review';
import React from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowUpRight, Copy, Ellipsis, EllipsisVertical, FileText, Loader2, PenLine, PencilLine, RefreshCw, Search, Trash2, Upload, X } from 'lucide-react';
import { ReplyIcon } from '../ReplyIcon';
import { ARTICLE_ICON, AssetsIcon, FILM_ICON, PLUGIN_ICON, SKILL_ICON } from '../feature-kinds';
import { LANGUAGES, useLanguage, useT } from '@/i18n';
import { wordsApi, type EditedField, type WorkWords, type WordsBy } from '@/lib/community-words';
import { askEditFilm, askPublishKind, askShare, askShareFilm, askShareTutorial, shareTutorialAgain, shareApi, worksApi, type PublishKind, type Work } from '@/lib/community-share';
import { refreshArticles, type TutorialDraft } from '@/lib/community-tutorials';
import { SKILLS_CHANGED, sourcesApi } from '@/lib/project-sources';
import { CardButton } from '../Card';
import { useOwnPacks } from '@/lib/own-packs';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { MenuSelect } from '../MenuSelect';
import { Card, CommentThreads, Metrics, Quiet, useCommentsOn } from './StudioParts';
import { Toast, useToast } from '../Toast';
import studio from './CreatorStudio.module.css';
import { useSocial } from '@/lib/community-social';
import { dropCached, useCached } from '@/lib/community-cache';
import { usePart } from '@/studio/parts';
import { useMyName } from '@/lib/community-profiles';
import { FilmReview } from './FilmReview';

type State = 'all' | 'listed' | 'reviewing' | 'changes' | 'rejected' | 'drafts' | 'withdrawn';
type Kind = 'all' | 'pack' | 'film' | 'tutorial' | 'workbench' | 'skill';
/* as Publish and the Community's chips mark them (feature-kinds) */
const KIND_ICON = { pack: AssetsIcon, media: AssetsIcon, film: FILM_ICON, tutorial: ARTICLE_ICON, skill: SKILL_ICON, workbench: PLUGIN_ICON, connector: PLUGIN_ICON } as const;
export const kindOf = (w: Pick<Work, 'kind'>): Exclude<Kind, 'all'> => (w.kind === 'media' ? 'pack' : w.kind === 'connector' ? 'workbench' : w.kind);
export const TONE: Record<string, string> = {
  listed: 'text-[#2fbf71] before:bg-[#2fbf71]',
  reviewing: 'text-[var(--accent)] before:bg-[var(--accent)]',
  uploading: 'text-[var(--accent)] before:bg-[var(--accent)]',
  interrupted: 'text-[var(--warn)] before:bg-[var(--warn)]',
  changes: 'text-[var(--warn)] before:bg-[var(--warn)]',
  rejected: 'text-[var(--danger,#e5484d)] before:bg-[var(--danger,#e5484d)]',
  withdrawn: 'text-[var(--text-muted)] before:bg-[var(--text-faint)]',
  drafts: 'text-[var(--text-muted)] before:bg-[var(--text-faint)]',
};
/* the table's columns, its head's and every row's alike: the tick, the work, how it stands, its version, when it
   changed, how many got it, its likes, its comments, what to do with it (its own column, so nothing moves when it shows) */
const COLUMNS = 'grid-cols-[20px_minmax(220px,1fr)_100px_88px_84px_56px_48px_48px_100px]';
const TABLE_MIN = 'min-w-[860px]';
const BOX = 'h-[15px] w-[15px] shrink-0 cursor-pointer accent-[var(--accent)]';
/* in the order the Community lists them everywhere: films, plugins, skills, assets, then articles */
/* in the Community's order: films, articles, plugins, skills, assets (River, 2026-12-05) */
const KINDS = ['film', 'tutorial', 'workbench', 'skill', 'pack'] as const;
/* each kind's way to publish one (the Community's Publish menu), and its guide's name */
const PUBLISH_OF: Record<Exclude<Kind, 'all'>, { kind: PublishKind; sort?: string; guide: string }> = {
  film: { kind: 'film', guide: 'film' }, workbench: { kind: 'code', sort: 'plugin', guide: 'plugin' }, skill: { kind: 'code', sort: 'skill', guide: 'skill' },
  pack: { kind: 'pack', guide: 'assets' }, tutorial: { kind: 'tutorial', guide: 'article' },
};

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
  /* the rows ticked, by key, to be deleted together; and the works asked to be deleted, while that is asked */
  const [chosen, setChosen] = React.useState<ReadonlySet<string>>(() => new Set());
  const [deleting, setDeleting] = React.useState<Work[] | null>(null);
  const toast = useToast();
  React.useEffect(() => { setDrafts(readDrafts()); }, [stamp]);
  /* what is ticked is of what is shown: another kind, state or search starts afresh */
  React.useEffect(() => { setChosen(new Set()); }, [kind, state, query]);
  const works = read && read !== 'failed' ? read.works : [];
  const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(language, { year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', month: 'short', day: 'numeric' }); };
  const open = focus ? works.find((w) => w.entry === focus || w.key === focus || look(w).entry === focus) ?? null : null;
  const openTitle = open ? look(open).title : null;
  React.useEffect(() => { onTitle?.(openTitle); }, [openTitle, onTitle]);
  /* deleted: read again (an article's list too), said in a line; what could not be, said as a problem */
  const deleted = (gone: Work[], problem?: string) => {
    setDeleting(null);
    setChosen(new Set());
    reload();
    if (gone.some((w) => w.kind === 'tutorial')) refreshArticles();
    /* the Community's lists here read again without them: its plugins and skills (Studio read them again as it
       deleted), its films */
    if (gone.some((w) => kindOf(w) === 'skill' || kindOf(w) === 'workbench')) window.dispatchEvent(new Event(SKILLS_CHANGED));
    if (gone.some((w) => w.kind === 'film')) void sourcesApi.examples({ anew: true });
    if (problem) toast.showError(problem);
    else if (gone.length) toast.show(gone.length === 1 ? t('works.deletedOne').replace('{title}', look(gone[0]!).title) : t('works.deletedMany').replace('{n}', String(gone.length)));
  };
  if (open) return <WorkPage work={open} look={look(open)} when={when} ownSkills={ownSkills} onShareSkill={onShareSkill} onBack={() => onFocus(null)} onDeleted={(gone, problem) => { onFocus(null); deleted(gone, problem); }} />;
  if (focus && read === null) return <p className="py-10"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>;

  const ofKind = (w: Work) => kind === 'all' || kindOf(w) === kind;
  const inState = (w: Work, s: State) => s === 'all' || w.state === s || (s === 'reviewing' && awaitingReview(w));
  const matches = (title: string) => !query.trim() || title.toLowerCase().includes(query.trim().toLowerCase());
  const draftsOf = (k: Kind) => drafts.filter((d) => k === 'all' || d.kind === k);
  const kindCount = (k: Kind) => works.filter((w) => k === 'all' || kindOf(w) === k).length + draftsOf(k).length;
  const count = (s: State) => (s === 'drafts' ? draftsOf(kind).length : works.filter((w) => ofKind(w) && inState(w, s)).length + (s === 'all' ? draftsOf(kind).length : 0));
  const shown = works.filter((w) => ofKind(w) && inState(w, state) && matches(look(w).title))
    .sort((a, b) => (sort === 'likes' ? b.likes - a.likes : 0) || (a.at < b.at ? 1 : -1));
  const shownDrafts = state === 'all' || state === 'drafts' ? draftsOf(kind).filter((d) => matches(d.title)) : [];

  if (read === null) return <p className="py-10"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>;
  if (read === 'failed') return <p role="alert" className="py-10 text-[14px] text-[var(--warn)]">{t('works.loadFailed')}</p>;
  if (!read.signedIn) return <p className="py-10 text-[14px] text-[var(--text-faint)]">{t('works.signedOut')}</p>;
  if (!works.length && !drafts.length) return <FirstWork />;

  const picked = shown.filter((w) => chosen.has(w.key));
  const every = shown.length > 0 && picked.length === shown.length;
  const choose = (key: string) => setChosen((now) => { const next = new Set(now); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const chooseAll = () => setChosen(every ? new Set() : new Set(shown.map((w) => w.key)));
  /* a kind with nothing yet: the way to publish one, not an empty table */
  const bare = kind !== 'all' && state === 'all' && !query.trim() && !kindCount(kind);
  const head = `h-10 items-center border-b border-[var(--frame-line,var(--border))] px-3`;
  return (
    <div className="flex min-h-0 flex-col" data-my-works="">
      {/* the kinds of work, as a studio's tabs, each with how many */}
      <div className="mb-4 flex items-center gap-6 overflow-x-auto border-b border-[var(--frame-line,var(--border))]" role="tablist" aria-label={t('works.title')}>
        {(['all', ...KINDS] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setState('all'); }} data-works-kind={k}
            className={`relative -mb-px inline-flex h-10 shrink-0 items-center gap-1.5 text-[14px] font-semibold transition ${kind === k ? 'text-[var(--text)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2.5px] after:rounded-full after:bg-[var(--accent)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
            {k === 'all' ? t('works.all') : t(`works.kind_${k}`)}
            <span className="text-[12px] font-medium tabular-nums text-[var(--text-faint)]">{kindCount(k)}</span>
          </button>
        ))}
      </div>
      {bare ? <BareKind kind={kind} /> : (
        <>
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
            <div className={TABLE_MIN}>
              {/* the table's head; with rows ticked, how many and what to do with them, in its place (the tick where it was) */}
              {picked.length ? (
                <div className={`flex gap-3 ${head}`} role="toolbar" aria-label={t('works.selected').replace('{n}', String(picked.length))} data-works-bulk={picked.length}>
                  <span className="grid w-5 place-items-center">
                    <input type="checkbox" className={BOX} checked={every} ref={(el) => { if (el) el.indeterminate = !every; }} onChange={chooseAll} aria-label={t('works.selectAll')} />
                  </span>
                  <span className="text-[13px] font-medium text-[var(--text)]">{t('works.selected').replace('{n}', String(picked.length))}</span>
                  <span className="flex-1" />
                  <button type="button" onClick={() => setChosen(new Set())} className="h-8 rounded-full px-3 text-[13px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">{t('works.clearSelection')}</button>
                  <button type="button" onClick={() => setDeleting(picked)} data-works-delete-chosen=""
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--err,#e5484d)] px-3.5 text-[13px] font-medium text-white hover:brightness-110">
                    <Trash2 size={14} aria-hidden />{t('works.delete')}
                  </button>
                </div>
              ) : (
                <div className={`grid ${COLUMNS} gap-x-3 ${head} text-[12px] font-medium text-[var(--text-faint)]`} role="row">
                  <span className="grid place-items-center">{shown.length ? <input type="checkbox" className={BOX} checked={false} onChange={chooseAll} aria-label={t('works.selectAll')} /> : null}</span>
                  <span>{t('works.colWork')}</span><span>{t('works.colState')}</span><span>{t('works.colVersion')}</span><span>{t('works.colUpdated')}</span>
                  <span className="text-right">{t('works.gets')}</span><span className="text-right">{t('works.likes')}</span><span className="text-right">{t('works.comments')}</span><span />
                </div>
              )}
              {!shown.length && !shownDrafts.length ? <p className="px-3 py-8 text-[14px] text-[var(--text-faint)]">{t('works.noneFiltered')}</p> : null}
              <ul>
                {shown.map((w) => {
                  const l = look(w);
                  return <WorkRow key={w.key} work={w} look={l} when={when} chosen={chosen.has(w.key)} onChoose={() => choose(w.key)} onOpen={() => onFocus(l.entry ?? w.entry ?? w.key)}
                    onDelete={() => setDeleting([w])} ownSkills={ownSkills} onShareSkill={onShareSkill} />;
                })}
                {shownDrafts.map((d) => (
                  <li key={d.key} className={`group grid ${COLUMNS} items-center gap-x-3 border-b border-[var(--frame-line,var(--border))] px-3 py-2.5`} data-work-draft={d.key}>
                    <span />
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="grid h-[45px] w-20 shrink-0 place-items-center rounded-[8px] border border-dashed border-[var(--border)] text-[var(--text-faint)]"><FileText size={18} aria-hidden /></span>
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-medium text-[var(--text)]">{d.title}</span>
                        <span className="block truncate text-[12.5px] text-[var(--text-faint)]">{t(`works.kind_${d.kind}`)} · {t('works.draft')}</span>
                      </span>
                    </span>
                    <span className={`inline-flex items-center gap-1.5 text-[13px] before:h-1.5 before:w-1.5 before:rounded-full ${TONE.drafts}`}>{t('works.drafts')}</span>
                    <span className="text-[13px] text-[var(--text-faint)]">—</span>
                    <span className="text-[13px] tabular-nums text-[var(--text-muted)]">{when(d.at)}</span>
                    <span className="col-span-4 flex justify-end gap-1.5">
                      <button type="button" onClick={d.start} className="h-7 rounded-full border border-[var(--border)] px-3 text-[12.5px] text-[var(--text)] hover:bg-[var(--bg-field)]">{t('works.continue')}</button>
                      <button type="button" onClick={() => { try { localStorage.removeItem(d.key); } catch { /* off */ } setDrafts(readDrafts()); }} aria-label={t('works.deleteDraft')} title={t('works.deleteDraft')}
                        className="grid h-7 w-7 place-items-center rounded-full text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><X size={14} aria-hidden /></button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}
      {deleting ? <DeleteWorks works={deleting} look={look} onDone={deleted} onCancel={() => setDeleting(null)} /> : null}
      <Toast toast={toast.current} />
    </div>
  );
}

/** A kind the person has published nothing of yet: what it is, and the way to publish one. */
function BareKind({ kind }: { kind: Exclude<Kind, 'all'> }) {
  const t = useT();
  const how = PUBLISH_OF[kind];
  return (
    <div className="flex flex-col items-center gap-3 rounded-[14px] border border-dashed border-[color-mix(in_srgb,var(--text)_16%,transparent)] px-6 py-12 text-center" data-works-bare={kind}>
      <p className="max-w-[440px] text-[14px] leading-relaxed text-[var(--text-muted)]">{t(`publishGuide.${how.guide}_what`)}</p>
      <button type="button" onClick={() => askPublishKind(how.kind, how.sort)} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--text)] px-4 text-[13.5px] font-semibold text-[var(--bg-raised)] hover:opacity-90">
        <Upload size={14} aria-hidden />{t(`publishGuide.publish_${how.guide}`)}
      </button>
    </div>
  );
}

/** No work yet: what one may publish, each its own way in (a film's notes once a film of theirs is listed: not yet). */
export function FirstWork() {
  const t = useT();
  /* in the Community's order: films, plugins, assets (River, 2026-12-05) */
  const kinds: Array<[PublishKind, React.ComponentType<{ size?: number; className?: string }>]> = [['film', FILM_ICON], ['code', PLUGIN_ICON], ['pack', AssetsIcon]];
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

/**
 * Whether a work has versions the person sees: a plugin's or a skill's do (those who installed it are updated, and
 * each says what changed); a film, a pack, a post is changed and reviewed again, with no version to it (River,
 * 2026-12-10: "a video has no versions; skills and plugins need them").
 */
export const versioned = (work: Pick<Work, 'kind'>) => work.kind === 'skill' || work.kind === 'workbench' || work.kind === 'connector';

/**
 * What changing a work starts from here, and what its button says: a film edited (its words, its video kept as listed
 * until a project here is picked to replace it: library/FilmPublishPage FilmEditPage), a pack of one's own, a skill of one's own (its next
 * version), a tutorial made a draft. Sent back to be changed: 修改后重交.
 */
function useAgain(work: Work, ownSkills: Array<{ uid: string; name: string; title: string }>, onShareSkill: (uid: string) => void, listedAs: string | null = null) {
  const t = useT();
  const packs = useOwnPacks();
  const [owner = '', name = ''] = work.key.replace(/^(films|tutorials)\//, '').replace(/^skill:/, '').split('/');
  const pack = work.kind === 'pack' || work.kind === 'media' ? packs.find((p) => Object.values(p.name).some((n) => n.trim().toLowerCase() === work.title.trim().toLowerCase())) : undefined;
  const skill = ['skill', 'workbench', 'connector'].includes(work.kind) ? ownSkills.find((k) => k.name === name) : undefined;
  const can = Boolean(work.kind === 'film' || pack || skill || work.kind === 'tutorial');
  const label = work.state === 'changes' ? t('works.fix') : versioned(work) ? t('works.shareAgain') : t('works.edit');
  const start = async () => {
    if (work.kind === 'film') { askEditFilm(owner, name); return; }
    if (pack) { askShare([pack.path]); return; }
    if (skill) { onShareSkill(skill.uid); return; }
    if (work.kind === 'tutorial') await shareTutorialAgain(owner, name);
  };
  /* the listed version's submission; one only in review: that one */
  const listed = work.versions.find((v) => v.state === 'approved')?.id ?? (work.state === 'reviewing' || work.state === 'uploading' ? work.latest : null);
  /* its page on openfilm.dev: by the entry the Community lists it under (a pack shared as its things: its pack's) */
  const entry = listedAs ?? work.entry;
  const link = entry?.startsWith('pack:') ? `https://openfilm.dev/packs/${entry.slice(5)}`
    : work.kind === 'tutorial' ? `https://openfilm.dev/tutorials/${owner}/${name}`
      : work.kind === 'film' ? `https://openfilm.dev/films/${owner}/${name}` : `https://openfilm.dev/@${owner}`;
  return { can, start, listed, link, label };
}

/** Whether a work's upload stopped before the Community had all its files, and nothing sends it any more. */
export const stoppedOf = (w: Pick<Work, 'state' | 'pending'>): boolean => w.state === 'interrupted' || w.pending === 'interrupted';
export const awaitingReview = (w: Work) => w.state === 'reviewing' || w.state === 'uploading' || w.pending === 'reviewing' || w.pending === 'uploading';

/**
 * A work whose upload stopped (the app quit, or its share failed, and it was not begun again; River, 2026-12-11: such a
 * film said it was uploading for good): published on from where it was, a film from its project's own Publish page as it was
 * written (none here: the film's, where one is picked), the files the Community has already not sent again; or that
 * version taken back, the work as it was before it.
 */
function useStopped(work: Work, again: ReturnType<typeof useAgain>) {
  const filmShare = usePart('community.film');
  const [owner = '', name = ''] = work.key.replace(/^films\//, '').split('/');
  const resume = async () => {
    if (work.kind !== 'film') { await again.start(); return; }
    const bound = await filmShare?.bound?.(owner, name).catch(() => null);
    if (bound) askShareFilm(bound.id); else askEditFilm(owner, name);
  };
  const drop = async () => {
    await shareApi.withdraw(work.latest);
    dropCached('works:mine:');
  };
  return { stopped: stoppedOf(work), canResume: work.kind === 'film' || again.can, resume, drop };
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

/* a work's plays, likes and comments as its page in the Community counts them (a pack shared as its things: its pack's) */
function useCounted(work: Work, look: WorkLook) {
  const social = useSocial();
  const entry = (look.entry ?? work.entry)?.toLowerCase();
  const c = entry ? social.counts[entry] : undefined;
  const plays = work.kind === 'film' && work.state === 'listed' ? c?.views ?? null : null;
  return { ...work, likes: c?.likes ?? work.likes, comments: c?.comments ?? work.comments, plays };
}

/** One work in the table: its tick, its picture and name, how it stands, its versions, when, how many got it, likes and comments; what to do in its own column. */
function WorkRow({ work: given, look, when, chosen, onChoose, onOpen, onDelete, ownSkills, onShareSkill }: {
  work: Work; look: WorkLook; when: (iso: string) => string; chosen: boolean; onChoose: () => void; onOpen: () => void; onDelete: () => void;
  ownSkills: Array<{ uid: string; name: string; title: string }>; onShareSkill: (uid: string) => void;
}) {
  const gets = useGets()(given, look);
  const t = useT();
  const language = useLanguage();
  const work = useCounted(given, look);
  const again = useAgain(work, ownSkills, onShareSkill, look.entry ?? null);
  const stop = useStopped(work, again);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const listed = work.state === 'listed';
  const failed = (e: unknown) => setProblem(e instanceof Error ? e.message : String(e));
  const items: ContextMenuEntry[] = [
    /* its upload stopped: published on, or taken back, in place of a change */
    ...(stop.stopped ? [
      ...(stop.canResume ? [{ id: 'resume', label: t('works.resume'), icon: <Upload size={15} />, onSelect: () => { void stop.resume().catch(failed); } }] : []),
      { id: 'drop', label: t('works.dropUpload'), icon: <X size={15} />, onSelect: () => { void stop.drop().catch(failed); } },
    ] : again.can ? [{ id: 'again', label: again.label, icon: versioned(work) ? <RefreshCw size={15} /> : <PenLine size={15} />, onSelect: () => { void again.start().catch(failed); } }] : []),
    ...(look.onView && listed ? [{ id: 'view', label: t('works.open'), icon: <ArrowUpRight size={15} />, onSelect: look.onView }] : []),
    { id: 'link', label: t('works.copyLink'), icon: <Copy size={15} />, onSelect: () => { void navigator.clipboard.writeText(again.link).catch(() => {}); } },
    { id: 'gap', separator: true },
    { id: 'delete', label: `${t('works.delete')}…`, icon: <Trash2 size={15} />, danger: true, onSelect: onDelete },
  ];
  const number = (n: number | null) => (listed && n != null ? n.toLocaleString() : '—');
  return (
    <li className="border-b border-[var(--frame-line,var(--border))]" data-work={work.key}>
      <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(); }} aria-selected={chosen}
        className={`group grid ${COLUMNS} cursor-pointer items-center gap-x-3 px-3 py-2.5 transition ${chosen ? 'bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]' : 'hover:bg-[var(--bg-hover)]'}`}>
        <span className="grid place-items-center" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" className={BOX} checked={chosen} onChange={onChoose} aria-label={t('works.selectOne').replace('{title}', look.title)} data-work-tick={work.key} />
        </span>
        <span className="flex min-w-0 items-center gap-3">
          <span className="relative h-[45px] w-20 shrink-0 overflow-hidden rounded-[8px] bg-[var(--bg-field)]">{look.cover}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-medium text-[var(--text)]">{look.title}</span>
            <span className={`block truncate text-[12.5px] ${work.state === 'changes' ? 'text-[var(--warn)]' : 'text-[var(--text-faint)]'}`}>
              {work.plays != null ? <span data-work-plays="">{t('film.viewCount').replace('{n}', work.plays.toLocaleString(language))} · </span> : null}
              {work.state === 'changes' && work.note ? reviewNote(work.note, t).summary : look.meta ?? t(`works.kind_${kindOf(work)}`)}
            </span>
          </span>
        </span>
        <span className="min-w-0">
          <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] before:h-1.5 before:w-1.5 before:shrink-0 before:rounded-full ${TONE[work.state]}`}>{t(`works.${work.state}`)}</span>
        </span>
        <span className="min-w-0 text-[13px] tabular-nums text-[var(--text-muted)]">
          {versioned(work) ? `v${work.version}` : '—'}
          {work.pending ? <span className={`block truncate text-[12px] ${work.pending === 'changes' ? 'text-[var(--warn)]' : 'text-[var(--accent)]'}`}>{versioned(work) ? `v${work.versions[0]?.version ?? ''} ${t(`works.${work.pending}`)}` : t(`works.editPending_${work.pending}`)}</span> : null}
        </span>
        <span className="text-[13px] tabular-nums text-[var(--text-muted)]">{when(work.at)}</span>
        <span className="text-right text-[13px] tabular-nums text-[var(--text-muted)]">{number(gets)}</span>
        <span className="text-right text-[13px] tabular-nums text-[var(--text-muted)]">{number(work.likes)}</span>
        <span className="text-right text-[13px] tabular-nums text-[var(--text-muted)]">{number(work.comments)}</span>
        {/* what one does with it: shown as the pointer is over the row (or a key is in it, or its menu is open) */}
        <span className={`flex items-center justify-end gap-0.5 transition-opacity ${menu ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`} onClick={(e) => e.stopPropagation()}>
          <IconButton label={t('works.details')} onClick={onOpen}><PencilLine size={15} aria-hidden /></IconButton>
          {look.onView && listed ? <IconButton label={t('works.open')} onClick={look.onView}><ArrowUpRight size={15} aria-hidden /></IconButton> : <span className="h-8 w-8" aria-hidden />}
          <IconButton label={t('communityHome.more')} expanded={Boolean(menu)} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 4 }); }}><EllipsisVertical size={15} aria-hidden /></IconButton>
        </span>
      </div>
      {problem ? <p role="alert" className="px-3 pb-2 text-[13px] text-[var(--warn)]">{problem}</p> : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" items={items} onClose={() => setMenu(null)} /> : null}
    </li>
  );
}

function IconButton({ label, onClick, expanded, children }: { label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; expanded?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); onClick(e); }} {...(expanded === undefined ? {} : { 'aria-haspopup': 'menu' as const, 'aria-expanded': expanded })}
      className={`grid h-8 w-8 place-items-center rounded-full hover:bg-[var(--bg-field)] hover:text-[var(--text)] ${expanded ? 'bg-[var(--bg-field)] text-[var(--text)]' : 'text-[var(--text-muted)]'}`}>{children}</button>
  );
}

/**
 * Deleting works for good, said plainly before it is done, as YouTube Studio asks: which, that they go from the
 * Community, the person's page and their works, that their likes, comments and saves go with them, that what others
 * already got stays theirs; a box to tick that it cannot be undone; then each is deleted in turn (the Community's
 * `DELETE submissions/:id`, every version of it). What could not be is said, here when nothing went, else after.
 */
function DeleteWorks({ works, look, onDone, onCancel }: {
  works: Work[]; look: (w: Work) => WorkLook; onDone: (gone: Work[], problem?: string) => void; onCancel: () => void;
}) {
  const t = useT();
  const [sure, setSure] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const box = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { box.current?.focus(); }, []);
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) { e.preventDefault(); e.stopImmediatePropagation(); onCancel(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [busy, onCancel]);
  const title = works.length === 1 ? t('works.deleteTitle') : t('works.deleteTitleMany').replace('{n}', String(works.length));
  const go = async () => {
    setBusy(true);
    setProblem(null);
    const gone: Work[] = [];
    let why = '';
    for (const w of works) {
      try { await shareApi.deleteWork(w.latest); gone.push(w); } catch (e) { why = e instanceof Error ? e.message : String(e); }
    }
    setBusy(false);
    if (gone.length === works.length) { onDone(gone); return; }
    if (!gone.length) { setProblem(t('works.deleteFailed').replace('{why}', why)); return; }
    onDone(gone, t('works.deleteSome').replace('{done}', String(gone.length)).replace('{left}', String(works.length - gone.length)).replace('{why}', why));
  };
  return createPortal(
    <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-[var(--dialog-shade)] p-4" style={{ animation: 'openfilm-rise 0.16s ease-out both' }}
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }} data-works-delete={works.length}>
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-[460px] rounded-[14px] border border-[var(--dialog-line)] bg-[var(--dialog-bg)] p-5 shadow-[var(--dialog-shadow)]">
        <h2 className="text-[16px] font-semibold leading-snug text-[var(--text)]">{title}</h2>
        <ul className="mt-3.5 flex flex-col gap-2">
          {works.slice(0, 3).map((w) => {
            const l = look(w);
            return (
              <li key={w.key} className="flex items-center gap-3 rounded-[10px] bg-[var(--bg-field)] p-2">
                <span className="relative h-10 w-[72px] shrink-0 overflow-hidden rounded-[7px] bg-[var(--bg-hover)]">{l.cover}</span>
                <span className="min-w-0">
                  <span className="block truncate text-[13.5px] font-medium text-[var(--text)]">{l.title}</span>
                  <span className="block truncate text-[12px] text-[var(--text-faint)]">{[t(`works.kind_${kindOf(w)}`), versioned(w) ? `v${w.version}` : null, t(`works.${w.state}`)].filter(Boolean).join(' · ')}</span>
                </span>
              </li>
            );
          })}
          {works.length > 3 ? <li className="px-2 text-[12.5px] text-[var(--text-faint)]">{t('works.andMore').replace('{n}', String(works.length - 3))}</li> : null}
        </ul>
        <ul className="mt-4 list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-[var(--text-muted)]">
          <li>{t('works.deleteGone')}</li>
          <li>{t('works.deleteSaid')}</li>
          <li>{t('works.deleteCopies')}</li>
        </ul>
        <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-[13px] font-medium text-[var(--text)]">
          <input ref={box} type="checkbox" className={BOX} checked={sure} disabled={busy} onChange={(e) => setSure(e.target.checked)} data-works-delete-sure="" />
          {t('works.deleteSure')}
        </label>
        {problem ? <p role="alert" className="mt-3 text-[13px] leading-relaxed text-[var(--warn)]">{problem}</p> : null}
        <div className="mt-5 flex items-center justify-end gap-2">
          <CardButton weight="quiet" disabled={busy} onClick={onCancel}>{t('communityHome.cancel')}</CardButton>
          <CardButton weight="danger" disabled={!sure || busy} onClick={() => void go()} className="disabled:opacity-40" data-works-delete-go="">
            {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : null}{busy ? t('works.deleting') : t('works.deleteForGood')}
          </CardButton>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * One work's own page in 作品管理, as YouTube Studio's page of one video is: the way back; a head card (its picture,
 * what sort it is, its name, how it stands, its version and when it changed; a new version, its page in the Community,
 * more); what needs changing and why; then tabs: its overview (its numbers as a strip, its facts, the latest said on
 * it), its versions as a timeline with how each review went, its words in every language, and what was said on it, in
 * threads answered here.
 */
function WorkPage({ work, look, when, ownSkills, onShareSkill, onBack, onDeleted }: {
  work: Work; look: WorkLook; when: (iso: string) => string; ownSkills: Array<{ uid: string; name: string; title: string }>; onShareSkill: (uid: string) => void;
  onBack: () => void; onDeleted: (gone: Work[], problem?: string) => void;
}) {
  const t = useT();
  const review = reviewNote(work.note || work.versions[0]?.note, t);
  const counted = useCounted(work, look);
  const gets = useGets()(work, look);
  const again = useAgain(work, ownSkills, onShareSkill, look.entry ?? null);
  const stop = useStopped(work, again);
  const [tab, setTab] = React.useState<'overview' | 'versions' | 'words' | 'comments'>('overview');
  /* the work as the Community's pages name it: its words are written there */
  const entry = look.entry ?? work.entry;
  const listed = work.state === 'listed';
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [stamp, setStamp] = React.useState(0);
  const toast = useToast();
  const me = useMyName();
  const said = useCommentsOn(listed && entry ? [work] : [], () => look, stamp);
  const Icon = KIND_ICON[work.kind];
  const busyWith = (run: () => Promise<void>) => { setBusy(true); void run().catch((e) => toast.showError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false)); };
  const startAgain = () => busyWith(again.start);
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
            {versioned(work) ? <span className="tabular-nums">v{work.version}</span> : null}
            {work.pending ? <span className={work.pending === 'changes' ? 'text-[var(--warn)]' : 'text-[var(--accent)]'}>{versioned(work) ? t(`works.pending${work.pending[0]!.toUpperCase()}${work.pending.slice(1)}`) : t(`works.editPending_${work.pending}`)}</span> : null}
            <span>{t('works.editedAgo').replace('{when}', when(work.at))}</span>
          </p>
          <div className={studio.workActions}>
            {again.can && !stop.stopped ? (
              <button type="button" disabled={busy} onClick={startAgain} className={studio.primary} data-work-again="">
                {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : versioned(work) ? <RefreshCw size={14} aria-hidden /> : <PenLine size={14} aria-hidden />}{again.label}
              </button>
            ) : null}
            {look.onView && listed ? <button type="button" onClick={look.onView} className={studio.ghost}><ArrowUpRight size={14} aria-hidden />{t('works.open')}</button> : null}
            <button type="button" aria-label={t('communityHome.more')} title={t('communityHome.more')} aria-haspopup="menu" className={studio.round}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }}><Ellipsis size={16} aria-hidden /></button>
          </div>
        </div>
      </section>
      {stop.stopped ? (
        <div className={studio.changes} data-work-stopped="">
          <b>{t('works.interruptedTitle')}</b>
          <p>{t('works.interruptedNote')}</p>
          <div className={studio.stoppedActions}>
            {stop.canResume ? (
              <button type="button" disabled={busy} onClick={() => busyWith(stop.resume)} className={studio.primary} data-work-resume="">
                {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Upload size={14} aria-hidden />}{t('works.resume')}
              </button>
            ) : null}
            <button type="button" disabled={busy} onClick={() => busyWith(stop.drop)} className={studio.ghost} data-work-drop="">{t('works.dropUpload')}</button>
          </div>
        </div>
      ) : work.kind === 'film' && (work.state === 'reviewing' || work.pending === 'reviewing') ? (
        <FilmReview key={work.latest} film={work.key} submission={work.latest} at={work.versions.find((v) => v.id === work.latest)?.at} title={work.title} />
      ) : work.state === 'changes' || work.pending === 'changes' ? (
        <div className={studio.changes} data-work-changes="">
          <b>{t('works.changesTitle')}</b>
          <p className="break-words">{review.summary}</p>
          <p>{t(review.original && work.kind === 'film' ? 'works.checkSourceSteps' : 'works.changesNext')}</p>
          {review.original ? (
            <details className="mt-2 text-[13px] text-[var(--text-muted)]">
              <summary className="cursor-pointer">{t('works.originalMessage')}</summary>
              <p className="select-text break-words" dir="auto">{review.original}</p>
            </details>
          ) : null}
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
            <span>{t(k === 'versions' && !versioned(work) ? 'works.tab_history' : `works.tab_${k}`)}{k === 'versions' ? <i>{work.versions.length}</i> : k === 'comments' ? <i>{counted.comments}</i> : null}</span>
          </button>
        ))}
      </div>
      <div className="pt-5">
        {tab === 'overview' ? (
          <div className={studio.board}>
            <Metrics label={t('works.tab_overview')} items={[
              ...(work.kind === 'film' && listed ? [{ key: 'plays', label: t('works.plays'), value: counted.plays }] : []),
              { key: 'likes', label: t('works.likes'), value: listed ? counted.likes : null },
              { key: 'comments', label: t('works.comments'), value: listed ? counted.comments : null, ...(listed && entry ? { go: () => setTab('comments') } : {}) },
              { key: 'gets', label: t('works.gets'), value: listed && gets != null ? gets : null },
            ]} />
            <div className={studio.columns}>
              <Card title={t('studio.workInfo')} data="info">
                <dl className={studio.info}>
                  <div><dt>{t('studio.infoKind')}</dt><dd>{t(`works.kind_${kindOf(work)}`)}{look.meta ? ` · ${look.meta}` : ''}</dd></div>
                  {versioned(work) ? <div><dt>{t('studio.infoVersion')}</dt><dd className="tabular-nums">v{work.version}</dd></div> : null}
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
                  {said === null ? <p className={studio.quiet}>…</p> : said.length ? threads(said.slice(0, 3)) : <Quiet icon={ReplyIcon} text={t('studio.noCommentsShort')} />}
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
                    <b className="tabular-nums">{versioned(work) ? `v${v.version}` : t(i === work.versions.length - 1 ? 'works.historyFirst' : 'works.historyEdit')}</b>
                    <span>{t(`assetDrawer.submissionState_${v.state}`)}</span>
                    {i === current ? <i>{t('works.current')}</i> : null}
                    <time>{when(v.at)}</time>
                  </p>
                  {v.note ? <p className={studio.timelineNote}>{reviewNote(v.note, t).summary}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        ) : tab === 'words' && entry ? <WordsTab entry={entry} />
          : said === null ? <p className="py-6"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>
            : said.length ? threads(said) : <div className={studio.empty}><ReplyIcon size={22} strokeWidth={1.6} aria-hidden /><p>{t('studio.noComments')}</p></div>}
      </div>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} items={[
          { id: 'link', label: t('works.copyLink'), icon: <Copy size={15} />, onSelect: () => { void navigator.clipboard.writeText(again.link).then(() => toast.show(t('works.copied')), () => {}); } },
          { id: 'gap', separator: true },
          { id: 'delete', label: `${t('works.delete')}…`, icon: <Trash2 size={15} />, danger: true, onSelect: () => setDeleting(true) },
        ]} onClose={() => setMenu(null)} />
      ) : null}
      {deleting ? <DeleteWorks works={[work]} look={() => look} onDone={onDeleted} onCancel={() => setDeleting(false)} /> : null}
      <Toast toast={toast.current} />
    </div>
  );
}

/**
 * A work's words in every language: their own language first, as it is listed (changed with the work, by 编辑 or a new
 * version, and reviewed again: River, 2026-12-10, whatever is listed goes through review), then each other one,
 * OpenFilm's translation or theirs, each saved on its own; one of theirs given back to OpenFilm to translate.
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

/** One language of a work's words: whose they are, each word to edit, saved on its own; the author's own, only read. */
function LangWords({ entry, lang, words, onSaved }: { entry: string; lang: string; words: WorkWords; onSaved: (words: WorkWords) => void }) {
  const t = useT();
  const own = lang === words.source;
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
      {own ? <p className="-mt-1 mb-3 text-[12.5px] text-[var(--text-faint)]" data-words-own="">{t('words.ownLocked')}</p> : null}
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
              {long ? <textarea value={value} rows={2} readOnly={own} onChange={(e) => setDraft({ ...draft, [f]: e.target.value })} placeholder={t('words.none')} className={`${field} resize-y py-2 leading-relaxed ${own ? 'text-[var(--text-muted)]' : ''}`} />
                : <input value={value} readOnly={own} onChange={(e) => setDraft({ ...draft, [f]: e.target.value })} placeholder={t('words.none')} className={`${field} h-9 ${own ? 'text-[var(--text-muted)]' : ''}`} />}
            </label>
          );
        })}
      </div>
      {!own && (changed.length || problem) ? (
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
