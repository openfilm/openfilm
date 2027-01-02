/**
 * "Back to the project as it was": 820 × 690 dialog, the project's versions newest first,
 * each row its time, a mini card coloured by the task's type, who did it, what it changed, and "Back to this moment".
 * A task maps to the version saved for it: the one whose note names it (`plan:<taskId>`, what the runner saves a
 * completed task as) or whose id the task's `versionId` carries. "Now" is the version in use: pale teal, a teal bar
 * at its left. Selecting an earlier row says in amber what going back means — the tasks done after it return to not
 * started — and the footer has "Look" (the files that step changed, opened for looking only) and the red "Back to
 * this moment". Undoing is the in-app notice's action for a moment after.
 *
 * Versions come from Studio's history over its REST API (`/api/projects/:id/history…`, the calls ProjectHistoryControls
 * makes through `@/lib/project-history`; importing that module would cross the plugin boundary, so the fetches are
 * made here against the same routes). Workbench mounts it; it draws while `panels.history` is set (`{ task }`:
 * preselect that task's version). Its 820 × 690 is the dialog's own size — Studio's `LargeDialog` is fixed at
 * 88 dvh / 92 vw — so the dialog uses LargeDialog's chrome constants for its surface and backdrop.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Eye, History, LoaderCircle, RotateCcw, TriangleAlert, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { toast } from 'openfilm/studio';
import { useLanguage } from 'openfilm/studio/react';
import { LARGE_DIALOG_BACKDROP, LARGE_DIALOG_SURFACE } from 'openfilm/studio/ui';
import { catStyle } from '../lib/palette';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import type { CategoryKey, Op, Status } from '../lib/types';
import { Btn, CAT_ICON } from './Inbox';
import { clearNotice, notify } from './Notice';

/** A version as the history API answers it, only what this dialog reads. */
interface Version {
  commit: string;
  at: number;
  kind: string;
  /** the message it was saved with (`plan:<taskId>` for a task's own) */
  name: string;
  /** how many files it changed, when the history says */
  files: number;
}

interface FileChange { path: string; change: 'added' | 'deleted' | 'modified' }

interface Mapping { task: string; cat: CategoryKey; icon: LucideIcon }

/** How long a list the dialog reads: keep the last 30. */
const LIMIT = 30;

const versionsOf = (raw: unknown): Version[] =>
  (Array.isArray(raw) ? raw : []).flatMap((v) => {
    const r = v as Record<string, unknown> | null;
    if (!r || typeof r.commit !== 'string' || !r.commit) return [];
    const told = r.told as Record<string, unknown> | null | undefined;
    return [{
      commit: r.commit,
      at: typeof r.at === 'number' ? r.at : 0,
      kind: typeof r.kind === 'string' ? r.kind : 'saved',
      name: typeof r.name === 'string' ? r.name : '',
      files: told && typeof told.files === 'number' ? told.files : 0,
    }];
  });

/** The project back to a version, as Studio keeps it: what was there is kept as a version first, `before` its id. */
async function checkout(projectId: string, commit: string): Promise<{ before: string | null } | null> {
  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/history/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ commit }),
    });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { before: typeof body?.before === 'string' ? body.before : null };
  } catch {
    return null;
  }
}

/** The files one version changed (the "Look" list). */
async function changesOf(projectId: string, commit: string): Promise<FileChange[] | null> {
  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/history/versions/${encodeURIComponent(commit)}`);
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return (Array.isArray(body?.files) ? body!.files : []).flatMap((f) => {
      const r = f as Record<string, unknown> | null;
      if (!r || typeof r.path !== 'string') return [];
      return [{ path: r.path, change: r.change === 'added' || r.change === 'deleted' ? r.change : 'modified' as const }];
    });
  } catch {
    return null;
  }
}

export function HistoryDialog() {
  const plan = usePlanStore((s) => s.plan);
  const t = useWords();
  const language = useLanguage();
  const value = usePlanStore((s) => s.panels.history);
  const anchor = React.useRef<HTMLSpanElement>(null);

  const [projectId, setProjectId] = React.useState<string | null>(null);
  const [loaded, setLoaded] = React.useState<Loaded | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const [mode, setMode] = React.useState<'task' | 'time'>('task');
  const [agentsOnly, setAgentsOnly] = React.useState(true);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [files, setFiles] = React.useState<FileChange[] | null>(null);
  const [showFiles, setShowFiles] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const versions = loaded?.versions ?? [];
  const head = loaded?.head ?? null;

  /* read the versions while the dialog is open */
  React.useEffect(() => {
    if (!value) return undefined;
    let live = true;
    const id = anchor.current?.closest('[project-id]')?.getAttribute('project-id') ?? null;
    setProjectId(id);
    setLoaded(null);
    setFailed(false);
    setSelected(null);
    setFiles(null);
    setShowFiles(false);
    setBusy(false);
    if (!id) {
      setFailed(true);
      return undefined;
    }
    void (async () => {
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(id)}/history?limit=${LIMIT}`);
        const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!live) return;
        const list = versionsOf(body?.versions);
        const status = body?.status as Record<string, unknown> | undefined;
        const headCommit = status && typeof status.head === 'string' ? status.head : list[0]?.commit ?? null;
        setLoaded({ versions: list, head: headCommit });
        /* preselect the asked task's version, else the one in use */
        const focus = plan?.tasks.find((x) => x.id === (value.task ?? null));
        const mapped = focus ? list.find((v) => v.commit === focus.versionId || v.name === `plan:${focus.id}`) : undefined;
        setSelected((mapped ?? list.find((v) => v.commit === headCommit) ?? list[0] ?? null)?.commit ?? null);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [value, attempt]);

  /* the task each version belongs to: the one its note names, or the one pointing at it */
  const mapOf = React.useMemo(() => {
    const out = new Map<string, Mapping>();
    for (const v of versions) {
      const task = plan?.tasks.find((x) => x.versionId === v.commit || v.name === `plan:${x.id}`);
      if (task) out.set(v.commit, { task: task.title, cat: task.cat, icon: CAT_ICON[task.cat] });
    }
    return out;
  }, [versions, plan]);

  /* the rows shown: by-task keeps only the versions a task claims, a task's together, groups by their newest */
  const rows = React.useMemo(() => {
    const all = versions.filter((v) => !agentsOnly || v.kind === 'agent');
    if (mode === 'time') return all.map((v) => ({ v, group: null as string | null }));
    const groups = new Map<string, Version[]>();
    for (const v of all) {
      const m = mapOf.get(v.commit);
      if (!m) continue;
      const had = groups.get(m.task);
      if (had) had.push(v);
      else groups.set(m.task, [v]);
    }
    const out: { v: Version; group: string | null }[] = [];
    for (const [task, group] of [...groups].sort((a, b) => (b[1][0]?.at ?? 0) - (a[1][0]?.at ?? 0))) {
      for (const v of group) out.push({ v, group: group.length > 1 ? task : null });
    }
    return out;
  }, [versions, agentsOnly, mode, mapOf]);

  /* Esc closes it, before Studio's keys under it, unless a popover has the key */
  React.useEffect(() => {
    if (!value) return undefined;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[data-popover-panel]')) return;
      e.stopPropagation();
      planStore.close('history');
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [value]);

  /* Open with the focus inside the dialog and keep Tab cycling inside it: aria-modal keeps a screen reader in,
     this keeps the keyboard in — with the focus left behind, Enter presses whatever asked for the history. */
  const cardRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!value) return undefined;
    const card = cardRef.current;
    if (!card) return undefined;
    const focusables = () => Array.from(card.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ));
    focusables()[0]?.focus();
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented) return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (!card.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onTab, true);
    return () => window.removeEventListener('keydown', onTab, true);
  }, [value]);

  /* what the selected version changed, read while it is chosen */
  React.useEffect(() => {
    if (!projectId || !selected || selected === head) {
      setFiles(null);
      return undefined;
    }
    let live = true;
    setFiles(null);
    void changesOf(projectId, selected).then((list) => {
      if (live) setFiles(list ?? []);
    });
    return () => {
      live = false;
    };
  }, [projectId, selected, head]);

  if (!value) return null;

  const chosen = versions.find((v) => v.commit === selected) ?? null;
  const now = chosen !== null && chosen.commit === head;

  /** the tasks whose saved version is newer than this one: going back puts them (from these statuses) to not started */
  const afterOf = (version: Version): Map<string, Status> => {
    const statuses = new Map<string, Status>();
    for (const x of plan?.tasks ?? []) {
      if (x.status === 'todo' || !x.versionId) continue;
      const at = versions.find((v) => v.commit === x.versionId)?.at ?? 0;
      if (at > version.at) statuses.set(x.id, x.status);
    }
    return statuses;
  };

  const clock = (at: number) =>
    new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
  const dayOf = (at: number) => {
    const day = new Date(at).toDateString();
    if (day === new Date().toDateString()) return t('history.today');
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    return day === yesterday.toDateString()
      ? t('history.yesterday')
      : new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric' }).format(at);
  };
  const whoOf = (v: Version) => (v.kind === 'agent' ? t('history.byAgent') : t('history.byMe'));
  const kindLabel = (v: Version) => {
    switch (v.kind) {
      case 'agent': return t('history.kindAgent');
      case 'before-restore': return t('history.kindBeforeRestore');
      case 'restore': return t('history.kindRestore');
      case 'upgrade': return t('history.kindUpgrade');
      case 'parked': return t('history.kindParked');
      case 'named': return t('history.kindNamed');
      default: return t('history.kindSaved');
    }
  };
  const titleOf = (v: Version) => mapOf.get(v.commit)?.task ?? (v.name.replace(/^plan:.+$/, '') || kindLabel(v));
  const noteOf = (v: Version) => (v.files > 0 ? t('history.changedFiles', { n: v.files }) : kindLabel(v));

  /** going back: Studio's checkout, then the tasks done after that version back to not started. */
  const goBack = async (target: Version) => {
    if (!projectId || busy) return;
    setBusy(true);
    const statuses = afterOf(target);
    const result = await checkout(projectId, target.commit);
    setBusy(false);
    if (!result) {
      toast(t('history.restoreFailed'), { error: true });
      return;
    }
    await planStore.reload();
    const ops: Op[] = [];
    for (const x of planStore.plan?.tasks ?? []) {
      const from = statuses.get(x.id);
      if (from && x.status === from) ops.push({ op: 'set', id: x.id, field: 'status', from, to: 'todo' });
    }
    if (ops.length) await planStore.apply(ops);
    setSelected(target.commit);
    notify({
      kind: 'wait',
      title: t('history.restored', { time: clock(target.at) }),
      action: result.before
        ? { label: t('history.undo'), run: () => void undo(result.before!, statuses) }
        : undefined,
    });
  };

  /** take the going-back back: Studio kept what was there as its own version */
  const undo = async (before: string, statuses: Map<string, Status>) => {
    if (!projectId || busy) return;
    setBusy(true);
    const result = await checkout(projectId, before);
    setBusy(false);
    if (!result) {
      toast(t('history.restoreFailed'), { error: true });
      return;
    }
    await planStore.reload();
    const ops: Op[] = [];
    for (const x of planStore.plan?.tasks ?? []) {
      const to = statuses.get(x.id);
      if (to && x.status === 'todo') ops.push({ op: 'set', id: x.id, field: 'status', from: 'todo', to });
    }
    if (ops.length) await planStore.apply(ops);
    clearNotice();
  };

  const warn = chosen && !now ? afterOf(chosen).size : 0;
  const Mini = ({ v }: { v: Version }) => {
    const m = mapOf.get(v.commit);
    const Icon = m ? m.icon : History;
    const look = m
      ? ({ ...catStyle(m.cat), background: 'var(--pc1)', boxShadow: 'inset 0 0 0 1px var(--pc4)', color: 'var(--pc5)' } as React.CSSProperties)
      : undefined;
    return (
      <span className={`flex h-[30px] items-center gap-1.5 overflow-hidden rounded-lg px-2 text-[12px] font-medium ${m ? '' : 'bg-[var(--bg-field)] text-[var(--text-muted)] shadow-[inset_0_0_0_1px_var(--border)]'}`}
        style={look}>
        <Icon size={12} className="shrink-0" />
        <span className="truncate">{m ? m.task : titleOf(v)}</span>
      </span>
    );
  };

  let prevDay = '';
  return (
    <>
      {/* stays unported so the dialog can find the workbench element by its `project-id` */}
      <span ref={anchor} aria-hidden className="contents" />
      {createPortal(
        <div className={LARGE_DIALOG_BACKDROP}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget && !busy) planStore.close('history');
          }}>
          <div ref={cardRef} role="dialog" aria-modal="true" aria-label={t('history.title')}
            className={`${LARGE_DIALOG_SURFACE} relative flex flex-col overflow-hidden text-[var(--text)]`}
            style={{ width: 820, height: 690, maxWidth: '92vw', maxHeight: '92dvh' }}
            onPointerDown={(e) => e.stopPropagation()}>
            <div className="flex flex-none items-center gap-2.5 pb-3 pl-5 pr-4 pt-4">
              <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[7px] text-[15px]"
                style={{ ...catStyle('deliver'), background: 'var(--pc1)', boxShadow: 'inset 0 0 0 1px var(--pc4)', color: 'var(--pc5)' } as React.CSSProperties}>
                <History size={15} />
              </span>
              <h2 className="text-[18px] font-semibold tracking-[-0.01em]">{t('history.title')}</h2>
              <span className="min-w-0 truncate text-[12px] text-[var(--text-faint)]">{t('history.subtitle')}</span>
              <button type="button" aria-label={t('common.close')} onClick={() => planStore.close('history')}
                className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                <X size={16} />
              </button>
            </div>
            <div className="flex flex-none items-center gap-3 px-5 pb-2.5">
              <div className="flex rounded-lg bg-[var(--bg-field)] p-0.5">
                {(['task', 'time'] as const).map((m) => (
                  <button key={m} type="button" onClick={() => setMode(m)}
                    className={`h-6 rounded-md px-2.5 text-[12px] font-medium transition-colors ${mode === m ? 'bg-[var(--bg-raised)] text-[var(--text)] shadow-[0_1px_2px_rgba(0,0,0,0.12)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                    {t(m === 'task' ? 'history.byTask' : 'history.byTime')}
                  </button>
                ))}
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text)]">
                <input type="checkbox" checked={agentsOnly} onChange={(e) => setAgentsOnly(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--accent)]" />
                {t('history.agentsOnly')}
              </label>
              <span className="ml-auto text-[11.5px] text-[var(--text-faint)]">{t('history.hint')}</span>
            </div>
            <div className="mx-3.5 min-h-0 flex-1 overflow-y-auto px-0.5 pb-2">
              {failed ? (
                <button type="button" onClick={() => setAttempt((n) => n + 1)}
                  className="px-2 py-4 text-left text-[12px] leading-relaxed text-[var(--text-muted)]">
                  {t('history.loadFailed')} · <span className="underline">{t('history.retry')}</span>
                </button>
              ) : !loaded ? (
                <LoaderCircle size={16} className="mx-auto my-6 animate-spin text-[var(--text-faint)]" />
              ) : !rows.length ? (
                <p className="px-2 py-6 text-center text-[12px] text-[var(--text-faint)]">{t('history.none')}</p>
              ) : (
                rows.map(({ v, group }) => {
                  const day = dayOf(v.at);
                  const showDay = mode === 'time' && day !== prevDay;
                  prevDay = day;
                  const isNow = v.commit === head;
                  const isChosen = v.commit === selected;
                  return (
                    <React.Fragment key={v.commit}>
                      {group ? <p className="px-2 pt-2 text-[10px] font-medium text-[var(--text-faint)]">{group}</p> : null}
                      {showDay ? <p className="px-2 pb-1.5 pt-2.5 text-[10px] font-medium text-[var(--text-faint)]">{day}</p> : null}
                      <div className={`relative grid grid-cols-[44px_150px_96px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-[12.5px] ${isNow ? 'bg-[var(--accent-soft)]' : isChosen ? 'bg-[var(--bg-hover)] shadow-[inset_0_0_0_1px_var(--warn)]' : ''}`}>
                        {isNow ? <span aria-hidden className="absolute bottom-2 left-0 top-2 w-[3px] rounded-full bg-[var(--accent)]" /> : null}
                        <span className="tabular-nums text-[12px] text-[var(--text-faint)]">{clock(v.at)}</span>
                        <Mini v={v} />
                        <span className="truncate text-[var(--text-muted)]">{whoOf(v)}</span>
                        <span className="truncate text-[12px] text-[var(--text-faint)]">{noteOf(v)}</span>
                        {isNow ? (
                          <span className="pr-2 text-[11.5px] font-semibold text-[var(--accent)]">{t('history.now')}</span>
                        ) : (
                          <button type="button" disabled={busy}
                            onClick={() => {
                              setSelected(v.commit);
                              void goBack(v);
                            }}
                            className="inline-flex h-[26px] shrink-0 items-center gap-1 rounded-lg bg-[var(--bg-raised)] px-2 text-[11.5px] font-medium text-[var(--text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40">
                            <RotateCcw size={12} className="shrink-0" />
                            {t('history.goBack')}
                          </button>
                        )}
                      </div>
                    </React.Fragment>
                  );
                })
              )}
            </div>
            {showFiles && chosen && !now ? (
              <div className="mx-5 mb-2 max-h-[120px] flex-none overflow-y-auto rounded-[9px] border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1.5">
                <p className="px-1 pb-1 text-[11px] font-semibold text-[var(--text-faint)]">{t('history.filesTitle')}</p>
                {files === null ? (
                  <p className="px-1 py-1 text-[11.5px] text-[var(--text-faint)]">{t('history.loading')}</p>
                ) : files.length ? (
                  <>
                    {files.slice(0, 8).map((f) => (
                      <p key={f.path} className="truncate px-1 py-0.5 text-[11px] text-[var(--text-muted)]" style={{ fontFamily: 'var(--font-mono)' }}>
                        <span className={f.change === 'added' ? 'text-[var(--ok)]' : f.change === 'deleted' ? 'text-[var(--err)]' : ''}>
                          {f.change === 'added' ? '+' : f.change === 'deleted' ? '−' : '·'}
                        </span>
                        {' '}
                        {f.path}
                      </p>
                    ))}
                    {files.length > 8 ? <p className="px-1 pt-0.5 text-[11px] text-[var(--text-faint)]">{t('inbox.diffMore', { n: files.length - 8 })}</p> : null}
                  </>
                ) : (
                  <p className="px-1 py-1 text-[11.5px] text-[var(--text-faint)]">{t('history.noChanges')}</p>
                )}
              </div>
            ) : null}
            {warn > 0 && chosen ? (
              <div className="mx-5 mb-2 flex flex-none items-center gap-2 rounded-[9px] bg-[color-mix(in_srgb,var(--warn)_12%,transparent)] px-3 py-2 text-[12.5px]">
                <TriangleAlert size={14} className="shrink-0 text-[var(--warn)]" />
                <span className="min-w-0">{t('history.warn', { time: clock(chosen.at), n: warn })}</span>
              </div>
            ) : null}
            <div className="flex flex-none items-center gap-2 border-t border-[var(--border)] px-5 py-3">
              <span className="min-w-0 flex-1 text-[11.5px] leading-[1.5] text-[var(--text-faint)]">{t('history.footnote')}</span>
              {chosen && !now ? (
                <>
                  <Btn icon={Eye} onClick={() => setShowFiles((s) => !s)}>
                    {showFiles ? t('history.hidePreview') : t('history.previewBtn', { time: clock(chosen.at) })}
                  </Btn>
                  <Btn kind="red" icon={RotateCcw} disabled={busy} onClick={() => chosen && void goBack(chosen)}>
                    {t('history.goBack')}
                  </Btn>
                </>
              ) : null}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

interface Loaded {
  versions: Version[];
  /** the version in use (the "Now" row) */
  head: string | null;
}
