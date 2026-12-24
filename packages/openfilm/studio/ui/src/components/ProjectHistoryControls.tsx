/**
 * Version history: a date-ordered list, the selected version as the workbenches show it, and the files it changed.
 *
 * Going back, to a version or to before the changes, never asks to save first: what the project holds is kept as a
 * version by itself, and the window offers to take it back. One file can be put back alone. Deleted versions wait on a
 * page of their own until their time is over, or the person empties them.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronRight,
  FolderOpen,
  History,
  ListFilter,
  ListChecks,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Undo2,
  Trash2,
  X,
} from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { api } from '@/api';
import {
  autoFailedText,
  changeParts,
  counted,
  daysLeft,
  fileNames,
  filterHistoryVersions,
  HISTORY_VERSION_TYPES,
  historyApi,
  historyVersionType,
  isAutomatic,
  listed,
  sentences,
  versionLabel,
  type Change,
  type HistoryProgress,
  type HistorySize,
  type HistoryState,
  type HistoryVersionType,
  type Restored,
  type Summary,
  type Version,
} from '@/lib/project-history';
import { formatBytes } from '@/lib/project-sources';
import { recycleRefusalOf, recycleWhyWords } from '@/lib/recycle';
import { usePart } from '@/studio/parts';
import { CardButton } from './Card';
import { LARGE_DIALOG, LARGE_DIALOG_BACKDROP, LARGE_DIALOG_SIDE } from './dialog-chrome';
import { Ask, FileRow, useKeysKept, VersionRow } from './ProjectHistoryParts';
import { SettingsSwitch } from './settings/ui';
import { Tooltip } from './Tooltip';
import { cannotKeep, type ProjectHistory } from './use-project-history';

type Translate = (key: string) => string;
/* `room`: what the project holds cannot be kept before going back to `to` (null: to before the changes), the disk is full */
type Dialog = { kind: 'save' } | { kind: 'discard' } | { kind: 'restore' | 'copy' | 'name'; version: Version } | { kind: 'delete'; commits: string[] }
  | { kind: 'empty' } | { kind: 'room'; to: string | null; needs: number; free: number };
/** What came of an action, said at the foot of the window, and what can be done about it there. */
type Notice = { text: string; action?: { label: string; run: () => void } };
/** Bytes less than this are not worth a line. */
const WORTH_SAYING = 1024 * 1024;

function progressText(progress: HistoryProgress, t: Translate): string {
  const key = {
    scan: 'versions.progressScan',
    store: 'versions.progressStore',
    write: 'versions.progressWrite',
    migrate: 'versions.progressMigrate',
  }[progress.phase];
  return t(key).replace('{done}', String(progress.done)).replace('{total}', String(progress.total));
}

export function ProjectHistoryButton({
  open,
  onClick,
  className,
}: {
  open: boolean;
  onClick: () => void;
  className?: string;
}) {
  const t = useT();
  return (
    <Tooltip label={t('projectMenu.history')} side="bottom">
      <button
        type="button"
        onClick={onClick}
        aria-label={t('projectMenu.history')}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={className}
      >
        <History size={16} />
      </button>
    </Tooltip>
  );
}

export function ProjectHistoryControls({
  projectId,
  projectName,
  history,
  open,
  onClose,
  onOpenProject,
}: {
  projectId: string;
  projectName: string;
  history: ProjectHistory;
  open: boolean;
  onClose: () => void;
  onOpenProject: (id: string) => void;
}) {
  /* a version shown as it plays, as the plugin that plays the project's work draws it (studio/parts `history.preview`) */
  const VersionPreview = usePart('history.preview');
  const t = useT();
  const language = useLanguage();
  const { state, busy, progress, refresh } = history;
  const [autoVersions, setAutoVersions] = React.useState<boolean | null>(null);
  const [savingAutoVersions, setSavingAutoVersions] = React.useState(false);
  const [autoVersionsError, setAutoVersionsError] = React.useState(false);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [deletedView, setDeletedView] = React.useState(false);
  const [deletedState, setDeletedState] = React.useState<HistoryState | null>(null);
  const [deletedError, setDeletedError] = React.useState<string | null>(null);
  const [deletedLimit, setDeletedLimit] = React.useState(50);
  const [deletedAttempt, setDeletedAttempt] = React.useState(0);
  const [selecting, setSelecting] = React.useState(false);
  const [checked, setChecked] = React.useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = React.useState('');
  const [typeOverride, setTypeOverride] = React.useState<ReadonlySet<HistoryVersionType> | null>(null);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const filterBox = React.useRef<HTMLDivElement>(null);
  const filterButton = React.useRef<HTMLButtonElement>(null);
  const filterPanelId = React.useId();
  const filtersOpenRef = React.useRef(filtersOpen);
  filtersOpenRef.current = filtersOpen;
  const [namedOnly, setNamedOnly] = React.useState(false);
  const [dialog, setDialog] = React.useState<Dialog | null>(null);
  const [input, setInput] = React.useState('');
  const [notice, setNotice] = React.useState<Notice | null>(null);
  const [size, setSize] = React.useState<HistorySize | null>(null);
  const [files, setFiles] = React.useState<Change[] | null>(null);
  const [filesFailed, setFilesFailed] = React.useState(false);
  const [filesAttempt, setFilesAttempt] = React.useState(0);
  const [filesExpanded, setFilesExpanded] = React.useState(true);
  const filesPanelId = React.useId();
  const panel = React.useRef<HTMLDivElement>(null);
  const close = React.useRef(onClose);
  close.current = onClose;
  const dialogRef = React.useRef(dialog);
  dialogRef.current = dialog;
  const status = state?.status;
  const changes = status?.changes;
  const listState = deletedView ? deletedState : state;
  const all = React.useMemo(() => listState?.versions ?? [], [listState]);
  // Search and type filters never change the selected video or remove the current-editing entry.
  const selectedVersion = all.find((v) => v.commit === selected) ?? null;
  const working = !selectedVersion;
  const isHead = selectedVersion?.commit === status?.head;
  const shownTypes = typeOverride ?? new Set(HISTORY_VERSION_TYPES);
  const filtersActive = shownTypes.size !== HISTORY_VERSION_TYPES.length || namedOnly;
  const dates = React.useMemo(
    () => ({
      clock: new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit' }),
      day: new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric' }),
      full: new Intl.DateTimeFormat(language, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
    }),
    [language]
  );
  const label = (v: Version) => {
    const l = versionLabel(v, all);
    return l.key
      ? t(l.key)
          .replace('{name}', l.name ?? '')
          .replace('{time}', l.at ? dates.full.format(l.at) : '')
      : l.name ?? '';
  };
  /* in a sentence, a version with no name is told by when it was saved too: there are many of its kind */
  const called = (v: Version) => (v.name || !v.at ? label(v) : `${label(v)} · ${dates.full.format(v.at)}`);
  /* what a version changed, or what is not saved yet: in the film's terms, the first `most` of them */
  const changed = (summary: Summary | null | undefined, files: number, most = 2) =>
    listed(language, changeParts(summary, files).slice(0, most).map((part) => counted(t(part.key), part.n)));
  const named = (list: readonly string[]) => fileNames(language, list, t('versions.moreFiles'));
  const dayOf = (at: number) => {
    const day = new Date(at).toDateString();
    if (day === new Date().toDateString()) return t('versions.today');
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    return day === yesterday.toDateString() ? t('versions.yesterday') : dates.day.format(at);
  };

  const typeLabel = (v: Version) =>
    t(`versions.type${historyVersionType(v)[0].toUpperCase()}${historyVersionType(v).slice(1)}`);
  const versions = filterHistoryVersions(all, {
    types: shownTypes,
    namedOnly,
    search,
    textOf: (v) => [label(v), typeLabel(v), changed(v.told?.summary, v.told?.files ?? 0, 9), v.at > 0 ? dates.full.format(v.at) : '', dayOf(v.at)].join(' '),
  });
  const selectable = versions.filter((version) => deletedView || version.commit !== status?.head);
  const selectedCommits = [...checked].filter((id) => all.some((version) => version.commit === id) && (deletedView || id !== status?.head));
  const switchView = (deleted: boolean) => {
    setDeletedView(deleted);
    setSelected(null);
    setSelecting(false);
    setChecked(new Set());
    setNotice(null);
    setSearch('');
    setNamedOnly(false);
    setTypeOverride(null);
  };
  const toggleChecked = (id: string) => setChecked((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  React.useEffect(() => {
    if (!open || !deletedView) return;
    let live = true;
    setDeletedError(null);
    void historyApi.load(projectId, deletedLimit, true).then((fresh) => {
      if (!live) return;
      if (fresh.state) setDeletedState(fresh.state);
      setDeletedError(fresh.error);
    });
    return () => { live = false; };
  }, [open, projectId, deletedView, deletedLimit, deletedAttempt, state?.deletedCount]);
  /* the room the versions take: read when the window opens, and as versions come and go, not at every edit */
  const kept = state ? `${state.versions[0]?.commit} ${state.versions.length} ${state.deletedCount}` : null;
  React.useEffect(() => {
    if (!open || kept === null) return;
    let live = true;
    void historyApi.size(projectId).then((fresh) => { if (live && fresh) setSize(fresh); });
    return () => { live = false; };
  }, [open, projectId, kept]);
  React.useEffect(() => { setChecked(new Set()); }, [search, namedOnly, typeOverride]);
  const resetFilters = () => {
    setSearch('');
    setNamedOnly(false);
    setTypeOverride(null);
  };
  React.useEffect(() => {
    if (!filtersOpen) return;
    const outside = (event: PointerEvent) => {
      if (!filterBox.current?.contains(event.target as Node)) setFiltersOpen(false);
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [filtersOpen]);

  React.useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);
  React.useEffect(() => {
    if (!open || savingAutoVersions) return;
    let live = true;
    void api.prefs().then((prefs) => { if (live) setAutoVersions(prefs.autoVersions); }, () => {
      if (live) setAutoVersionsError(true);
    });
    return () => { live = false; };
  }, [open, savingAutoVersions]);
  const changeAutoVersions = async (enabled: boolean) => {
    setSavingAutoVersions(true);
    setAutoVersionsError(false);
    try { setAutoVersions((await api.setPrefs({ autoVersions: enabled })).autoVersions); }
    catch { setAutoVersionsError(true); }
    finally { setSavingAutoVersions(false); }
  };
  React.useEffect(() => {
    setSelected(null);
    setDeletedView(false);
    setDeletedState(null);
    setDeletedLimit(50);
    setSelecting(false);
    setChecked(new Set());
    setNamedOnly(false);
    setSearch('');
    setTypeOverride(null);
    setFiltersOpen(false);
    setDialog(null);
    setNotice(null);
    setAutoVersionsError(false);
  }, [open, projectId]);
  React.useEffect(() => { setSize(null); }, [projectId]);
  React.useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLButtonElement>('[data-history-close]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (dialogRef.current || e.defaultPrevented) return;
      if (e.key === 'Escape' && filtersOpenRef.current) {
        e.preventDefault();
        setFiltersOpen(false);
        filterButton.current?.focus();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
      }
      if (e.key === 'Tab') {
        const buttons = [
          ...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)') ?? []),
        ].filter((el) => el.getClientRects().length);
        const first = buttons[0],
          last = buttons.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [open]);
  useKeysKept(panel, open && !dialog);
  const commit = selectedVersion?.commit ?? null;
  React.useEffect(() => {
    if (!open || !commit || deletedView) return;
    let active = true;
    setFiles(null);
    setFilesFailed(false);
    void historyApi.versionChanges(projectId, commit).then((result) => {
      if (active) {
        setFiles(result?.files ?? null);
        setFilesFailed(result === null);
      }
    });
    return () => {
      active = false;
    };
  }, [open, projectId, commit, filesAttempt, deletedView]);

  if (!open) return null;
  const currentFiles = working ? changes?.files ?? [] : files;
  const currentCount = working ? changes?.count ?? 0 : currentFiles?.length ?? 0;
  const title = selectedVersion ? label(selectedVersion) : t(deletedView ? 'versions.deletedVersions' : 'versions.workingCopy');
  const counting = (key: string, n: number) => counted(t(key), n);
  const recover = async (commits: string[]) => {
    if (await history.recover(commits)) {
      setChecked(new Set());
      setSelected(null);
      setNotice({ text: counting('versions.recoveredRecords', commits.length) });
    }
  };

  /* files the trash would not take (Windows' Recycle Bin refusing a big one): the version is restored around them,
     each with why, the Recycle Bin's own answer in the person's language when that is what refused */
  const keptWords = (list: Restored['kept']) => {
    if (!list?.length) return null;
    const said = list.map((k) => {
      const refusal = recycleRefusalOf(k.recycle);
      return `${k.path} (${refusal ? recycleWhyWords(t, refusal) : k.error})`;
    });
    return t('versions.kept').replace('{n}', String(list.length)).replace('{files}', () => said.join(', '));
  };
  const about = (key: string, list: readonly string[]) => (list.length ? t(key).replace('{files}', () => named(list)) : null);
  /* what putting files back has to say: `done`, and every file that is not as it was asked for, with why */
  const restoredWords = (done: string | null, body: Restored) => sentences(language, [
    done,
    about('versions.missing', body.missing ?? []),
    about('versions.failedLinked', (body.failed ?? []).filter((f) => f.why === 'linked').map((f) => f.path)),
    about('versions.failedInUse', (body.failed ?? []).filter((f) => f.why !== 'linked').map((f) => f.path)),
    keptWords(body.kept),
  ]);
  /**
   * The project back to a version (null: the one in use, its changes discarded). What it holds is kept as a
   * version first; `anyway`: also when that cannot be. `undoing`: it is the last such step taken back.
   */
  const goBack = async (to: string | null, { anyway = false, undoing = false } = {}) => {
    setDialog(null);
    setNotice(null);
    const was = status?.head ?? null;
    const result = to ? await history.checkout(to, anyway) : await history.discard(anyway);
    if (!result.ok) {
      if (cannotKeep(result)) setDialog({ kind: 'room', to, needs: Number(result.body?.needs) || 0, free: Number(result.body?.free) || 0 });
      return;
    }
    /* where it was before: the version made of it, or the one it was at when nothing was unsaved */
    const before = result.body.before ?? (to && !anyway ? was : null);
    setSelected(undoing ? null : to);
    setNotice({
      text: restoredWords(t(undoing ? 'versions.undone' : to ? 'versions.restored' : 'versions.discarded'), result.body),
      action: before && before !== to && !undoing ? { label: t('versions.undo'), run: () => void goBack(before, { undoing: true }) } : undefined,
    });
  };
  /** One file alone, as a version has it; `undoing`: as it was before that, gone when it was not there. */
  const fileBack = async (from: string, path: string, undoing = false) => {
    setNotice(null);
    const was = status?.head ?? null;
    const result = await history.files(from, [path], undoing);
    if (!result.ok) return;
    const { body } = result;
    const done = !body.missing?.length && !body.failed?.length && !body.kept?.length;
    const before = body.before ?? was;
    setNotice({
      text: restoredWords(done ? (undoing ? t('versions.undone') : about('versions.fileRestored', [path])) : null, body),
      action: done && before && !undoing ? { label: t('versions.undo'), run: () => void fileBack(before, path, true) } : undefined,
    });
  };
  const restore = async (v: Version) => {
    /* a file a plugin needs lost (`lost`): there is nothing to keep (a version without it would be empty), and only
       that file comes back from the version: the other files, an agent's work among them, stay as they are. Back
       meanwhile ('dirty'): asked again, as a whole version */
    if (!status?.lost?.length) return goBack(v.commit);
    setDialog(null);
    const result = await history.restoreLost(v.commit);
    if (result.ok) { setSelected(v.commit); setNotice({ text: t('versions.lostRestored').replace('{files}', status.lost.join(', ')) }); }
    else if (result.code === 'dirty') setDialog({ kind: 'restore', version: v });
  };
  const submit = async () => {
    if (!dialog) return;
    if (dialog.kind === 'restore') return restore(dialog.version);
    if (dialog.kind === 'discard') return goBack(null);
    if (dialog.kind === 'room') return goBack(dialog.to, { anyway: true });
    if (dialog.kind === 'save') {
      const result = await history.save(input.trim());
      if (!result.ok) return;
      setDialog(null);
      setSelected(null);
      setNotice({ text: about('versions.savedUnkept', result.body.unkept ?? []) ?? t('versions.saved') });
      return;
    }
    setDialog(null);
    if (dialog.kind === 'name') {
      await history.name(dialog.version.commit, input.trim());
    } else if (dialog.kind === 'delete') {
      const { commits } = dialog;
      if (!(await history.delete(commits))) return;
      setChecked(new Set());
      if (selected && commits.includes(selected)) setSelected(null);
      setNotice({ text: counting('versions.deletedRecords', commits.length) });
    } else if (dialog.kind === 'empty') {
      const result = await history.empty();
      if (!result.ok) return;
      const { versions: gone, bytes } = result.body;
      setChecked(new Set());
      setSelected(null);
      setNotice({ text: sentences(language, [counting('versions.emptied', gone), bytes >= WORTH_SAYING && t('versions.emptiedSize').replace('{size}', formatBytes(bytes))]) });
    } else {
      const result = await history.copy(dialog.version.commit, input.trim());
      if (!result.ok) return;
      const { project, missing, failed } = result.body;
      const short = [...(missing ?? []), ...(failed ?? []).map((f) => f.path)];
      if (!short.length) return onOpenProject(project.id);
      setNotice({ text: about('versions.copyShort', short) ?? '', action: { label: t('versions.copyOpen'), run: () => onOpenProject(project.id) } });
    }
  };
  /* how long deleted versions are kept: 30 days unless told; null: until the person empties them */
  const keepDays = size ? size.keepDays : 30;
  const deletedCount = state?.deletedCount ?? 0;
  /** What each question says, and its last, main choice. */
  const asking = (d: Dialog): { title: string; body: string; main: string; danger?: boolean } => {
    switch (d.kind) {
      case 'save': return { title: t('versions.saveTitle'), body: t('versions.saveBody'), main: t('versions.saveVersion') };
      case 'name': return { title: t('versions.renameTitle'), body: t('versions.saveBody'), main: t('versions.renameConfirm') };
      case 'copy': return { title: t('versions.copyTitle').replace('{name}', () => called(d.version)), body: t('versions.copyBody'), main: t('versions.copyConfirm') };
      case 'discard': return { title: t('versions.discardTitle'), body: t('versions.discardBody'), main: t('versions.discardConfirm') };
      case 'delete': return {
        title: counting('versions.deleteTitle', d.commits.length),
        body: keepDays === null ? t('versions.deleteBodyKept') : t('versions.deleteBody').replace('{days}', String(keepDays)),
        main: t('versions.deleteConfirm'), danger: true,
      };
      case 'empty': return {
        title: counting('versions.emptyTitle', deletedCount),
        body: sentences(language, [t('versions.emptyBody'), size && size.deleted >= WORTH_SAYING && t('versions.emptyFrees').replace('{size}', formatBytes(size.deleted))]),
        main: t('versions.emptyConfirm'), danger: true,
      };
      case 'room': return {
        title: t('versions.roomTitle'),
        body: sentences(language, [d.needs > 0 && t('versions.roomNeeds').replace('{needs}', formatBytes(d.needs)).replace('{free}', formatBytes(d.free)), t('versions.roomBody')]),
        main: t('versions.roomGoOn'), danger: true,
      };
      case 'restore': return {
        title: t('versions.restoreTitle').replace('{name}', () => called(d.version)),
        body: status?.lost?.length ? t('versions.restoreLostBody').replace('{files}', status.lost.join(', ')) : t(changes ? 'versions.saveRestoreBody' : 'versions.restoreBody'),
        main: t(status?.lost?.length ? 'versions.restoreLostOnly' : 'versions.restore'),
      };
    }
  };
  const ask = dialog ? asking(dialog) : null;
  /* a file as the version shown has it; among the current edits, as the version in use has it (a new one it has not) */
  const fileBackOf = (f: Change) => {
    const from = working ? (f.change === 'added' ? null : status?.head) : commit;
    return from ? { label: t(working ? 'versions.revertFile' : 'versions.restoreFile'), disabled: !!busy, run: () => void fileBack(from, f.path) } : undefined;
  };
  let previousDay = '';
  return (
    <>
      {createPortal(
        <div
          className={LARGE_DIALOG_BACKDROP}
          onClick={() => {
            if (!dialogRef.current && !busy) onClose();
          }}
        >
          <div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-label={t('versions.title')}
            tabIndex={-1}
            className={`${LARGE_DIALOG} outline-none`}
            style={{ animation: 'openfilm-rise 0.16s ease-out both' }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
            }}
          >
            <aside className={LARGE_DIALOG_SIDE}>
              <div className="flex shrink-0 items-center gap-2 px-5 pb-4 pt-5">
                <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-tight">{t('versions.title')}</h2>
                <button type="button" disabled={!!busy || !state} aria-label={t(selecting ? 'versions.cancelSelection' : 'versions.selectVersions')} aria-pressed={selecting}
                  onClick={() => { setSelecting(!selecting); setChecked(new Set()); }}
                  className={`flex shrink-0 items-center gap-1 rounded-lg p-1.5 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] disabled:opacity-40 ${selecting ? 'bg-[var(--bg-raised)] text-[var(--text)]' : ''}`}>
                  <ListChecks size={14} /><span className="hidden sm:inline">{t(selecting ? 'versions.cancelSelection' : 'versions.selectVersions')}</span>
                </button>
              </div>
              <div className="mx-3 mb-3 grid shrink-0 grid-cols-2 gap-1 rounded-lg bg-[var(--bg-field)] p-1">
                <button type="button" disabled={!!busy} aria-pressed={!deletedView} onClick={() => switchView(false)} className={`rounded-md px-2 py-1.5 text-[11px] ${!deletedView ? 'bg-[var(--bg-raised)] text-[var(--text)] shadow-[var(--shadow-sm)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>{t('versions.savedVersions')}</button>
                <button type="button" disabled={!!busy} aria-pressed={deletedView} onClick={() => switchView(true)} className={`rounded-md px-2 py-1.5 text-[11px] ${deletedView ? 'bg-[var(--bg-raised)] text-[var(--text)] shadow-[var(--shadow-sm)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>{t('versions.deletedVersions')} {state?.deletedCount ? `(${state.deletedCount})` : ''}</button>
              </div>
              {!deletedView && <div className="mx-3 mb-3 shrink-0 px-1">
                <div className="flex items-center justify-between gap-2"
                  title={sentences(language, [t('versions.autoSaveHint'), keepDays !== null && t('versions.autoSaveKept').replace('{n}', String(keepDays))])}>
                  <span className="text-[12px] text-[var(--text-muted)]">{t('versions.autoSave')}</span>
                  <SettingsSwitch label={t('versions.autoSave')} checked={autoVersions === true} disabled={autoVersions === null || savingAutoVersions}
                    onChange={(enabled) => void changeAutoVersions(enabled)} />
                </div>
                {autoVersionsError && <p role="alert" className="mt-1 text-[11px] text-[var(--err)]">{t('versions.autoSaveError')}</p>}
                {autoVersions && state && state.autoFailed !== null ? (
                  <p role="alert" className="mt-1 text-[11px] leading-relaxed text-[var(--err)]">{autoFailedText(t, language, state.autoFailed)}</p>
                ) : null}
              </div>}
              <div ref={filterBox} className="relative z-10 mx-3 mb-4 flex shrink-0 gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search
                    size={13}
                    aria-hidden
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]"
                  />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    aria-label={t('versions.search')}
                    placeholder={t('versions.search')}
                    className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] pl-8 pr-2 text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--border-strong)]"
                  />
                </div>
                <button
                  ref={filterButton}
                  type="button"
                  onClick={() => setFiltersOpen((v) => !v)}
                  aria-label={t('versions.filterVersions')}
                  aria-expanded={filtersOpen}
                  aria-controls={filterPanelId}
                  className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition ${
                    filtersActive || filtersOpen
                      ? 'border-[var(--border-strong)] bg-[var(--bg-raised)] text-[var(--text)]'
                      : 'border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <ListFilter size={14} strokeWidth={filtersActive ? 2.25 : 1.6} />
                </button>
                {filtersOpen ? (
                  /* the popup menu (globals.css .of-menu): the version types, each a line with its box */
                  <fieldset
                    id={filterPanelId}
                    aria-label={t('versions.filterVersions')}
                    className="of-menu absolute left-0 right-0 top-[calc(100%+6px)]"
                  >
                    <legend className="sr-only">{t('versions.filterVersions')}</legend>
                    <p className="of-menu-header">{t('versions.versionTypes')}</p>
                    {HISTORY_VERSION_TYPES.map((type) => (
                      <label
                        key={type}
                        className="of-menu-item cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={shownTypes.has(type)}
                          onChange={(e) => {
                            const next = new Set(shownTypes);
                            if (e.target.checked) next.add(type);
                            else next.delete(type);
                            setTypeOverride(next);
                          }}
                          className="h-3 w-3 accent-[var(--text)]"
                        />
                        <span className="flex-1">{t(`versions.type${type[0].toUpperCase()}${type.slice(1)}`)}</span>
                        <span className="of-menu-hint tabular-nums">
                          {all.filter((v) => historyVersionType(v) === type).length}
                        </span>
                      </label>
                    ))}
                    <div aria-hidden className="of-menu-sep" />
                    <label className="of-menu-item cursor-pointer">
                      <input
                        type="checkbox"
                        checked={namedOnly}
                        onChange={(e) => setNamedOnly(e.target.checked)}
                        className="h-3 w-3 accent-[var(--text)]"
                      />
                      {t('versions.namedOnly')}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setTypeOverride(null);
                        setNamedOnly(false);
                      }}
                      className="mt-1 w-full rounded-[var(--menu-row-radius)] border !border-[var(--menu-line)] py-1 text-[length:var(--menu-font-small)] text-[var(--menu-muted)] hover:bg-[var(--menu-hover)] hover:text-[var(--menu-text)]"
                    >
                      {t('versions.showAllTypes')}
                    </button>
                  </fieldset>
                ) : null}
              </div>
              <div className="shrink-0 px-3 pb-3">
                <button
                  type="button"
                  disabled={!state}
                  onClick={() => {
                    switchView(false);
                  }}
                  aria-pressed={working && !deletedView}
                  className={`relative flex w-full items-center gap-2.5 rounded-xl px-3 py-3 text-left transition ${
                    working && !deletedView ? 'bg-[var(--bg-raised)] shadow-[var(--shadow-sm)]' : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {working && !deletedView ? (
                    <span aria-hidden className="absolute bottom-4 left-0 top-4 w-0.5 rounded-full bg-[var(--accent)]" />
                  ) : null}
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-field)] text-[var(--text-muted)]">
                    <FolderOpen size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12px] font-semibold">{t('versions.workingCopy')}</span>
                    <span className="mt-1 block text-[10px] leading-relaxed text-[var(--text-muted)]">
                      {!state
                        ? t('versions.working')
                        : changes
                        ? t('versions.unsaved').replace('{changes}', () => changed(changes.summary, changes.count))
                        : t('versions.matchesSaved')}
                    </span>
                  </span>
                  {state && !changes ? (
                    <Check size={12} aria-hidden className="shrink-0 text-[var(--text-faint)]" />
                  ) : null}
                </button>
              </div>
              {selecting && <div className="flex shrink-0 items-center gap-2 border-t border-[var(--border)] px-4 py-2 text-[11px]">
                <button type="button" disabled={!!busy || !selectable.length} onClick={() => setChecked(new Set(selectable.every((version) => checked.has(version.commit)) ? [] : selectable.map((version) => version.commit)))} className="text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-40">{t(selectable.length && selectable.every((version) => checked.has(version.commit)) ? 'versions.clearSelection' : 'versions.selectVisible')}</button>
                <span className="flex-1 text-[var(--text-faint)]">{t('versions.selectionCount').replace('{n}', String(selectedCommits.length))}</span>
                <button type="button" disabled={!!busy || !selectedCommits.length} onClick={() => deletedView ? void recover(selectedCommits) : setDialog({ kind: 'delete', commits: selectedCommits })} className={`flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-[var(--bg-hover)] disabled:opacity-40 ${deletedView ? 'text-[var(--text)]' : 'text-[var(--err)]'}`}>
                  {deletedView ? <RotateCcw size={12} /> : <Trash2 size={12} />}{t(deletedView ? 'versions.recoverRecords' : 'versions.deleteSelected')}
                </button>
              </div>}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-[var(--border)] px-3 pb-3">
                {deletedView && !deletedState && !deletedError ? <Loader2 size={15} className="mx-auto my-6 animate-spin text-[var(--text-faint)]" /> : null}
                {deletedView && deletedError ? <button type="button" onClick={() => setDeletedAttempt((n) => n + 1)} className="px-2 py-4 text-left text-[12px] leading-relaxed text-[var(--text-muted)]">{t(deletedError)} <span className="underline">{t('versions.retry')}</span></button> : null}
                {versions.map((v) => {
                  const day = dayOf(v.at),
                    showDay = previousDay !== day;
                  previousDay = day;
                  const inUse = v.commit === status?.head;
                  const fixed = inUse && !deletedView;
                  const left = deletedView ? daysLeft(size?.until[v.commit]) : null;
                  return (
                    <React.Fragment key={v.commit}>
                      {showDay ? (
                        <p className="px-2 pb-2 pt-4 text-[10px] font-medium text-[var(--text-faint)]">{day}</p>
                      ) : null}
                      <VersionRow
                        version={v}
                        type={historyVersionType(v)}
                        name={label(v)}
                        time={v.at > 0 ? dates.clock.format(v.at) : ''}
                        said={left !== null ? (left ? counting('versions.daysLeft', left) : t('versions.lastDay')) : changed(v.told?.summary, v.told?.files ?? 0)}
                        badge={inUse ? t('versions.inUse') : undefined}
                        small={isAutomatic(v)}
                        chosen={selectedVersion?.commit === v.commit}
                        select={selecting ? {
                          label: t('versions.selectVersion').replace('{name}', label(v)),
                          on: checked.has(v.commit) && !fixed,
                          disabled: !!busy || fixed,
                          why: fixed ? t('versions.errorDeleteCurrent') : undefined,
                          onChange: () => toggleChecked(v.commit),
                        } : undefined}
                        onOpen={() => {
                          setSelected(v.commit);
                          setNotice(null);
                        }}
                      />
                    </React.Fragment>
                  );
                })}
                {listState && !versions.length ? (
                  <div className="px-2 py-7 text-center">
                    <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                      {t(all.length ? 'versions.noMatchingVersions' : deletedView ? 'versions.noDeletedVersions' : 'versions.noVersions')}
                    </p>
                    {all.length ? (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="mt-2 text-[11px] text-[var(--text-muted)] underline underline-offset-4"
                      >
                        {t('versions.resetFilters')}
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {listState?.more ? (
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => deletedView ? setDeletedLimit((limit) => limit + 50) : void history.showMore()}
                    className="w-full px-3 py-2 text-left text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]"
                  >
                    {t('versions.showMore')}
                  </button>
                ) : null}
                {!deletedView && versions.length && size && size.bytes >= WORTH_SAYING ? (
                  <p className="px-2 pt-4 text-[10px] text-[var(--text-faint)]">{t('versions.versionsSize').replace('{size}', formatBytes(size.bytes))}</p>
                ) : null}
              </div>
              {deletedView && deletedCount > 0 ? (
                <div className="shrink-0 border-t border-[var(--border)] p-3">
                  <p className="mb-2.5 px-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    {sentences(language, [
                      keepDays === null ? t('versions.deletedKeptUntil') : t('versions.deletedKept').replace('{n}', String(keepDays)),
                      size && size.deleted >= WORTH_SAYING && t('versions.deletedSize').replace('{size}', formatBytes(size.deleted)),
                    ])}
                  </p>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => setDialog({ kind: 'empty' })}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-2 py-2 text-[12px] text-[var(--err)] hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40"
                  >
                    <Trash2 size={13} />
                    {t('versions.emptyDeleted')}
                  </button>
                </div>
              ) : null}
              {working && state && !deletedView ? (
                <div className="shrink-0 border-t border-[var(--border)] p-3">
                  <button
                    type="button"
                    disabled={!!busy || !changes}
                    title={!changes ? t('versions.matchesSaved') : undefined}
                    onClick={() => {
                      setInput('');
                      setDialog({ kind: 'save' });
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-2 py-2 text-[12px] hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40"
                  >
                    <Plus size={13} />
                    {t('versions.saveVersion')}
                  </button>
                </div>
              ) : null}
            </aside>
            <div className="flex min-w-0 flex-1 flex-col">
              <header className="flex shrink-0 items-start gap-3 px-5 py-4">
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1">
                    <h3 className="min-w-0 truncate text-[14px] font-semibold" title={title}>
                      {title}
                    </h3>
                    {selectedVersion && !deletedView ? (
                      <Tooltip label={t('versions.rename')} side="bottom">
                        <button
                          type="button"
                          disabled={!!busy}
                          onClick={() => {
                            setInput(selectedVersion.name);
                            setDialog({ kind: 'name', version: selectedVersion });
                          }}
                          aria-label={t('versions.rename')}
                          className="shrink-0 rounded p-1 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                        >
                          <Pencil size={12} />
                        </button>
                      </Tooltip>
                    ) : null}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                    {selectedVersion
                      ? [selectedVersion.at > 0 ? dates.full.format(selectedVersion.at) : '', changed(selectedVersion.told?.summary, selectedVersion.told?.files ?? 0, 4)].filter(Boolean).join(' · ')
                      : t('versions.workingCopyHint')}
                  </p>
                </div>
                {busy ? <Loader2 size={15} className="mt-1 animate-spin text-[var(--text-faint)]" /> : null}
                <button
                  data-history-close
                  type="button"
                  onClick={onClose}
                  aria-label={t('versions.close')}
                  className="rounded-lg p-1 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                >
                  <X size={16} />
                </button>
              </header>
              {!state ? (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                  {history.error ? (
                    <>
                      <p className="max-w-sm text-[12px] leading-relaxed text-[var(--text-muted)]">{t(history.error)}</p>
                      <CardButton onClick={() => void refresh()}>{t('versions.retry')}</CardButton>
                    </>
                  ) : (
                    <Loader2 size={18} className="animate-spin text-[var(--text-faint)]" />
                  )}
                </div>
              ) : deletedView ? (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-[var(--text-faint)]">
                  <Trash2 size={28} strokeWidth={1.3} />
                  {selectedVersion ? <p className="max-w-sm text-[12px] leading-relaxed">{t('versions.deletedPreviewHint')}</p> : null}
                  {selectedVersion && <CardButton disabled={!!busy} onClick={() => void recover([selectedVersion.commit])}><RotateCcw size={12} />{t('versions.recoverRecords')}</CardButton>}
                </div>
              ) : (
                <div
                  className="grid min-h-0 flex-1"
                  style={{ gridTemplateRows: `minmax(0, 1fr) ${filesExpanded ? 'clamp(128px, 22dvh, 216px)' : '40px'}` }}
                >
                  {VersionPreview ? (
                    <VersionPreview
                      key={`${projectId}:${commit ?? 'working'}`}
                      projectId={projectId}
                      commit={commit}
                    />
                  ) : <div />}
                  <section className="flex min-h-0 flex-col border-t border-[var(--border)]" aria-label={t('versions.fileChanges')}>
                    <div className="flex h-10 shrink-0 items-center gap-2 px-5">
                      <h4 className="min-w-0 text-[12px] font-medium">
                        <button
                          type="button"
                          onClick={() => setFilesExpanded((expanded) => !expanded)}
                          aria-expanded={filesExpanded}
                          aria-controls={filesPanelId}
                          className="flex items-center gap-2 rounded py-1 text-[var(--text-muted)] transition hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                        >
                          <ChevronRight size={13} className={`shrink-0 transition-transform ${filesExpanded ? 'rotate-90' : ''}`} />
                          {t('versions.fileChanges')}
                          <span className="rounded bg-[var(--bg-field)] px-1.5 py-0.5 text-[10px] tabular-nums text-[var(--text-faint)]">{currentCount}</span>
                        </button>
                      </h4>
                      <span className="ml-auto hidden text-[10px] text-[var(--text-faint)] md:inline">
                        {!working ? t('versions.sincePrevious') : status?.head ? t('versions.sinceSaved') : null}
                      </span>
                      {working && changes && status?.head ? (
                        <Tooltip label={t('versions.discardAll')}>
                          <button
                            type="button"
                            disabled={!!busy}
                            onClick={() => setDialog({ kind: 'discard' })}
                            aria-label={t('versions.discardAll')}
                            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                          >
                            <Undo2 size={13} />
                          </button>
                        </Tooltip>
                      ) : null}
                    </div>
                    <div id={filesPanelId} hidden={!filesExpanded} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-2 [scrollbar-gutter:stable]">
                      {!working && filesFailed ? (
                        <button
                          type="button"
                          onClick={() => setFilesAttempt((n) => n + 1)}
                          className="px-2 py-1 text-[12px] text-[var(--text-muted)]"
                        >
                          {t('versions.filesFailed')} <span className="underline">{t('versions.retry')}</span>
                        </button>
                      ) : currentFiles === null ? (
                        <div className="px-2 py-2">
                          <Loader2 size={13} className="animate-spin text-[var(--text-faint)]" />
                        </div>
                      ) : currentFiles.length ? (
                        <ul>
                          {currentFiles.map((f) => (
                            <FileRow key={f.path} file={f} state={t(`versions.file${f.change[0].toUpperCase()}${f.change.slice(1)}`)} back={fileBackOf(f)} />
                          ))}
                          {currentCount > currentFiles.length ? (
                            <li className="px-2 py-1 text-[11px] text-[var(--text-faint)]">
                              {t('versions.moreFiles').replace('{n}', String(currentCount - currentFiles.length))}
                            </li>
                          ) : null}
                        </ul>
                      ) : (
                        <p className="px-2 pb-2 text-[12px] text-[var(--text-faint)]">{t('versions.noChanges')}</p>
                      )}
                    </div>
                  </section>
                </div>
              )}
              <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--border)] bg-[color-mix(in_srgb,var(--bg-field)_45%,transparent)] px-5 py-3.5">
                <div
                  className="min-w-0 flex-1 basis-full text-[11px] leading-relaxed text-[var(--text-muted)] lg:basis-0"
                  role="status"
                >
                  {progress
                    ? progressText(progress, t)
                    : notice?.text ?? (deletedView ? '' : t(working ? 'versions.workingCopyHint' : 'versions.previewHint'))}
                  {!progress && notice?.action ? (
                    <button type="button" disabled={!!busy} onClick={notice.action.run}
                      className="ml-2 font-medium text-[var(--text)] underline underline-offset-4 disabled:opacity-40">
                      {notice.action.label}
                    </button>
                  ) : null}
                </div>
                {selectedVersion && !deletedView ? (
                  <>
                    <CardButton
                      weight="quiet"
                      disabled={!!busy || !!isHead}
                      title={isHead ? t('versions.errorDeleteCurrent') : undefined}
                      onClick={() => setDialog({ kind: 'delete', commits: [selectedVersion.commit] })}
                    ><Trash2 size={12} />{t('versions.deleteVersion')}</CardButton>
                    <CardButton
                      className="ml-auto"
                      disabled={!!busy}
                      onClick={() => {
                        setInput(
                          t('versions.copyDefault')
                            .replace('{project}', () => projectName)
                            .replace('{name}', () => selectedVersion.name || (selectedVersion.at > 0 ? dates.day.format(selectedVersion.at) : label(selectedVersion)))
                        );
                        setDialog({ kind: 'copy', version: selectedVersion });
                      }}
                    >
                      {t('versions.copy')}
                    </CardButton>
                    <CardButton
                      weight="primary"
                      disabled={!!busy || (!!isHead && !changes)}
                      onClick={() => setDialog({ kind: 'restore', version: selectedVersion })}
                    >
                      <RotateCcw size={12} />
                      {t('versions.restore')}
                    </CardButton>
                  </>
                ) : null}
              </footer>
            </div>
          </div>
        </div>,
        document.body
      )}
      {dialog && ask ? (
        <Ask
          key={dialog.kind}
          title={ask.title}
          body={ask.body}
          careful={dialog.kind === 'empty' || dialog.kind === 'room'}
          onCancel={() => setDialog(null)}
          input={
            dialog.kind === 'save' || dialog.kind === 'name' || dialog.kind === 'copy'
              ? {
                  value: input,
                  onChange: setInput,
                  placeholder: t(dialog.kind === 'copy' ? 'versions.copyName' : 'versions.namePlaceholder'),
                }
              : undefined
          }
          actions={[
            { label: t('versions.cancel'), weight: 'quiet', onClick: () => setDialog(null) },
            {
              label: ask.main,
              weight: ask.danger ? 'danger' : 'primary',
              disabled: !!busy || (dialog.kind === 'copy' && !input.trim()),
              onClick: () => void submit(),
            },
          ]}
        />
      ) : null}
    </>
  );
}
