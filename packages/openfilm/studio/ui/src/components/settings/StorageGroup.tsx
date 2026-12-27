/**
 * Settings → General → Storage: a row above About (StorageEntry, what OpenFilm takes and what is free) opens its page
 * (StorageGroup): the projects library, the folder
 * every project is a folder of (studio/server's locations, src/locations.mjs). It shows its folder and the free space
 * on its disk, and can be changed (the system's folder dialog), opened in the file manager, or set back to its default.
 * When projects are in it, a change asks whether they move too; left behind, they stay where they are, and in the list.
 * Exports have no setting: the export dialog picks the folder and keeps the last one.
 *
 * Above it, what OpenFilm takes, as the system's storage page draws a disk: the whole, a bar of it by OpenFilm's areas,
 * and the free space beside it (studio/server/storage.mjs). Under it the same areas as rows, apart so they add up to
 * the whole: its projects and those linked from elsewhere, the library, the person's skills, the cache and what
 * OpenFilm keeps for itself. The projects, the linked ones, the cache and OpenFilm's own each open a page of their own
 * (StorageArea): what is in them, the biggest first, each a click from being shown, cleared or deleted, so the room
 * that grows can be given back. It opens at once and fills in when the folders are measured (the server keeps that a
 * moment). Not the exports: a film exported is the person's own file, in a folder of theirs (the Desktop, unless they
 * pick another), among everything else they keep there (#539).
 *
 * The asset library goes with the projects folder unless the person gives it a place of its own (its row's Change…);
 * Reset puts it back beside the projects.
 */
import React from 'react';
import { ChevronRight, Eraser, FolderOpen, HardDrive, ListX, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { api, LIBRARY_EVENT, type AppPart, type AutoClean, type ProjectUsage, type RecycledProject, type StorageUsage, type StudioLocations } from '@/api';
import { studioHost } from '@/lib/host';
import { refreshSaved } from '@/lib/saved';
import { ConfirmDialog } from '../ConfirmDialog';
import { SettingsButton, SettingsField, SettingsGroup, SettingsItem, SettingsSwitch, settingsError, settingsOpen, settingsRows } from './ui';
import { takeOffList } from '@/lib/project-listing';
import css from './settings.module.css';

type Which = keyof StudioLocations;
/* the projects folder (null: its default); the library to where it belongs, or to a place of its own (`to`; null:
   back with the projects) */
type Move = { which: 'projects'; folder: string | null } | { which: 'saved'; to?: string | null };

/** Bytes as the person reads a disk's free space: GB, or MB below one. */
export function size(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(bytes >= 1e11 ? 0 : 1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/** Bytes a folder takes, down to nothing: GB, MB, or 0. */
function amount(bytes: number): string {
  return bytes < 5e5 ? '0 MB' : size(bytes);
}

/** The cache's budget as a round figure: 20 GB, not 20.0 GB; MB below one. */
function budgetSize(bytes: number): string {
  return bytes >= 1e9 ? `${Number((bytes / 1e9).toFixed(1))} GB` : size(bytes);
}

/* OpenFilm's areas, as the sidebar has them (its projects, those linked from elsewhere, the library, the person's
   skills) and the rest it keeps (the cache, its own): the bar draws them and the list under it names them,
   each in its color. Apart from one another (a project's cache is counted in the cache), so they add up to the whole */
const ink = (percent: number) => `color-mix(in srgb, var(--text) ${percent}%, var(--settings-page))`;
const KINDS = [
  { key: 'projects', color: ink(100) },
  { key: 'linked', color: ink(74) },
  { key: 'saved', color: ink(58) },
  { key: 'skills', color: ink(45) },
  { key: 'cache', color: ink(33) },
  { key: 'app', color: ink(22) },
] as const;
type Kind = (typeof KINDS)[number]['key'];
/** The areas with a page of their own. */
export type StorageArea = 'projects' | 'linked' | 'cache' | 'app';
const AREAS: readonly string[] = ['projects', 'linked', 'cache', 'app'];
export const isStorageArea = (k: string): k is StorageArea => AREAS.includes(k);
export const colorOf = (k: Kind) => KINDS.find((x) => x.key === k)?.color ?? ink(22);
/** Under this a kind is too small to draw or list (it reads as 0 MB). */
const SHOWN = 5e5;

/** What each area takes. */
function byKind(u: StorageUsage): Record<Kind, number> {
  const sum = (list: ProjectUsage[]) => list.reduce((n, p) => n + Math.max(0, p.total - (p.cache ?? 0)), 0);
  return {
    projects: sum(u.projects.filter((p) => !p.linked)),
    linked: sum(u.projects.filter((p) => p.linked)),
    saved: u.places?.saved ?? 0,
    skills: u.places?.skills ?? 0,
    cache: u.projects.reduce((n, p) => n + (p.cache ?? 0), 0) + (u.savedCache?.cache ?? 0),
    app: u.places?.app ?? 0,
  };
}

/**
 * What OpenFilm takes, as the system's storage page draws a disk: its whole at the top, a bar of it in its kinds, and
 * beside it how much is still free on the disk (its own size and what else is on it are the system's to say).
 */
function Overview({ kinds, free }: { kinds: Record<Kind, number> | null; free: number | null }) {
  const t = useT();
  const total = kinds ? Object.values(kinds).reduce((a, b) => a + b, 0) : 0;
  const pct = (n: number) => `${total ? (n / total) * 100 : 0}%`;
  return (
    <div data-storage-overview="" className="pb-5 pt-1">
      <div className="flex items-baseline gap-2">
        <span className="text-[32px] font-normal leading-[1.2] tabular-nums tracking-[-0.03em] text-[var(--text)]">{kinds ? amount(total) : '…'}</span>
        <span className="text-[13px] text-[var(--text-muted)]">{t('settings.storage.ours')}</span>
        {free != null ? <span className="ml-auto text-[12.5px] tabular-nums text-[var(--text-faint)]">{t('settings.storage.free').replace('{size}', size(free))}</span> : null}
      </div>
      <div className="mt-3.5 flex h-1 gap-[2px] overflow-hidden rounded-[2px] bg-[var(--bg-field)]" role="img"
        aria-label={kinds ? KINDS.filter((k) => kinds[k.key] >= SHOWN).map((k) => `${t(`settings.storage.area.${k.key}`)} ${amount(kinds[k.key])}`).join(', ') : t('settings.storage.usageLoading')}>
        {kinds ? KINDS.map((k) => kinds[k.key] >= SHOWN ? <span key={k.key} title={`${t(`settings.storage.area.${k.key}`)} · ${amount(kinds[k.key])}`}
          className="h-full" style={{ width: pct(kinds[k.key]), minWidth: 3, background: k.color }} /> : null)
          : <span className="h-full w-full animate-pulse bg-[var(--bg-field)] motion-reduce:animate-none" />}
      </div>
    </div>
  );
}

/** Whether single files brought into the library stay where they are; not on, they are kept in it. */
function FilesStayRow() {
  const t = useT();
  const [on, setOn] = React.useState<boolean | null>(null);
  React.useEffect(() => { let live = true; void api.prefs().then((prefs) => { if (live) setOn(prefs.filesStay); }, () => {}); return () => { live = false; }; }, []);
  const change = (filesStay: boolean) => { setOn(filesStay); void api.setPrefs({ filesStay }).then((prefs) => setOn(prefs.filesStay), () => setOn(!filesStay)); };
  return (
    <SettingsItem title={t('settings.storage.filesStay')} description={t('settings.storage.filesStayNote')}
      control={<SettingsSwitch label={t('settings.storage.filesStay')} checked={on === true} disabled={on === null} onChange={change} />} />
  );
}

/** A kind's mark in a row: a dot in its bar color. */
const Swatch = ({ color }: { color: string }) => <span className="h-2 w-2 rounded-full" style={{ background: color }} />;


/** A row of the list: its mark, name and what it says, its size; `onOpen`: its page a click away. */
function StorageRow({ icon, name, note, bytes, onOpen }: {
  icon: React.ReactNode; name: string; note?: string; bytes: number | null; onOpen?: () => void;
}) {
  const head = (
    <>
      <span className="flex w-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[13.5px] leading-[1.45] text-[var(--text)]">{name}</span>
        {note ? <span className="block truncate text-[12px] text-[var(--text-faint)]">{note}</span> : null}
      </span>
      <span className="shrink-0 text-[13px] tabular-nums text-[var(--text-muted)]">{bytes == null ? '…' : amount(bytes)}</span>
      {onOpen ? <ChevronRight size={15} aria-hidden className="shrink-0 text-[var(--text-faint)]" /> : <span className="w-[15px] shrink-0" />}
    </>
  );
  return onOpen ? (
    <button type="button" onClick={onOpen} data-storage-area="" className={`flex w-full items-center gap-3 py-2.5 ${settingsOpen}`}>{head}</button>
  ) : <div className="flex items-center gap-3 py-2.5">{head}</div>;
}

/** A small button with an icon alone, its name to the pointer and to a screen reader. */
function IconAction({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick}
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] disabled:pointer-events-none disabled:opacity-35 ${danger ? 'hover:text-[var(--err)]' : 'hover:text-[var(--text)]'}`}>
      {children}
    </button>
  );
}

/**
 * One thing in an area's page: its name, what it says, a thin bar of its size against the biggest there (in the area's
 * color), its size, and what can be done with it, there when pointed at or focused.
 */
function EntryRow({ name, note, title, bytes, most, color, actions }: {
  name: string; note?: React.ReactNode; title?: string; bytes: number; most: number; color: string; actions?: React.ReactNode;
}) {
  return (
    <li className="group flex items-center gap-4 py-3" title={title}>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] text-[var(--text)]">{name}</div>
        {note ? <div className="mt-0.5 truncate text-[12px] text-[var(--text-faint)]">{note}</div> : null}
        <div className="mt-1.5 h-[3px] w-full max-w-[320px] overflow-hidden rounded-full bg-[var(--bg-field)]">
          <div className="h-full rounded-full" style={{ width: `${most ? Math.max(1.5, (bytes / most) * 100) : 0}%`, background: color }} />
        </div>
      </div>
      <span className="w-[72px] shrink-0 text-right text-[13.5px] tabular-nums text-[var(--text-muted)]">{amount(bytes)}</span>
      <div className="flex w-[104px] shrink-0 justify-end gap-0.5 opacity-60 transition group-hover:opacity-100 group-focus-within:opacity-100">{actions}</div>
    </li>
  );
}

/** An area's page above its list: how much is in it, and what can be done with all of it. */
function AreaHead({ line, action }: { line: string; action?: React.ReactNode }) {
  return (
    <div className="mb-2 flex min-h-8 items-center gap-4">
      <span className="flex-1 text-[13px] tabular-nums text-[var(--text-muted)]">{line}</span>
      {action}
    </div>
  );
}

const projectOwn = (p: ProjectUsage) => Math.max(0, p.total - p.cache);

/**
 * An area's page (Settings → General → Storage → it): the projects, the linked ones, the cache by project, and what
 * OpenFilm keeps for itself; each thing shown, cleared, taken off the list or deleted from here.
 */
export function StorageAreaPage({ area }: { area: StorageArea }) {
  const t = useT();
  const [usage, setUsage] = React.useState<StorageUsage | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState<{ title: string; description?: string; confirm: string; run: () => Promise<unknown> } | null>(null);
  const reload = React.useCallback((fresh = false) => api.storage(fresh).then(setUsage, () => {}), []);
  React.useEffect(() => { if (area !== 'app') void reload(); }, [area, reload]);

  /* one thing at a time; the list measured again after */
  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    setNotice(null);
    try { await work(); } catch (e) { setNotice(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); if (area !== 'app') await reload(true); }
  };
  const confirm = asking ? (
    <ConfirmDialog open title={asking.title} description={asking.description} confirmLabel={asking.confirm} danger
      onConfirm={() => { const a = asking; setAsking(null); void run('confirm', a.run); }} onCancel={() => setAsking(null)} />
  ) : null;
  const notes = notice ? <p className={`pt-3 ${settingsError}`} role="alert">{notice}</p> : null;

  if (area === 'app') return <AppArea />;
  if (!usage) return <div className="flex justify-center py-10 text-[var(--text-faint)]"><Loader2 size={18} className="animate-spin" aria-hidden /></div>;

  if (area === 'cache') {
    /* each project's cache, and the library's (what is made of its files) */
    const saved = usage.savedCache;
    const list = [
      ...usage.projects.map((p) => ({ key: p.id, name: p.name, title: p.path as string | undefined, cache: p.cache, clearable: p.clearable, clear: () => api.clearProjectCache(p.id) })),
      ...(saved ? [{ key: ':saved', name: t('settings.storage.area.saved'), title: undefined, cache: saved.cache, clearable: saved.clearable, clear: () => api.clearSavedCache() }] : []),
    ].filter((p) => p.cache >= SHOWN).sort((a, b) => b.cache - a.cache);
    const total = list.reduce((n, p) => n + p.cache, 0);
    return (
      <div data-storage-page="cache">
        <AreaHead line={t('settings.storage.count').replace('{count}', String(list.length)).replace('{size}', amount(total))}
          action={<SettingsButton disabled={busy !== null || usage.clearable < 1e6} onClick={() => void run('all', async () => {
            const done = await api.clearStorage();
            setNotice(t('settings.storage.cleared').replace('{size}', amount(done.freed)));
          })}>{busy === 'all' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Eraser size={14} aria-hidden />}{t('settings.storage.clearAll')}</SettingsButton>} />
        {notice ? <p className="pt-3 text-[13px] text-[var(--text-muted)]" role="status">{notice}</p> : null}
        {list.length ? (
          <ul className={settingsRows}>
            {list.map((p) => (
              <EntryRow key={p.key} name={p.name} title={p.title} bytes={p.cache} most={list[0].cache} color={colorOf('cache')}
                note={t('settings.storage.clearable').replace('{size}', amount(p.clearable))}
                actions={(
                  <IconAction label={t('settings.storage.clearOne')} disabled={busy !== null || p.clearable < 1e6}
                    onClick={() => void run(p.key, p.clear)}>
                    {busy === p.key ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Eraser size={15} aria-hidden />}
                  </IconAction>
                )} />
            ))}
          </ul>
        ) : <p className="py-8 text-center text-[14px] text-[var(--text-faint)]">{t('settings.storage.emptyArea')}</p>}
      </div>
    );
  }

  const linked = area === 'linked';
  const list = usage.projects.filter((p) => Boolean(p.linked) === linked).sort((a, b) => projectOwn(b) - projectOwn(a));
  const total = list.reduce((n, p) => n + projectOwn(p), 0);
  const parts = (p: ProjectUsage) => t('settings.storage.parts').replace('{media}', amount(p.media)).replace('{history}', amount(p.history))
    .replace('{talk}', amount(p.talk)).replace('{files}', amount(Math.max(0, p.total - p.media - p.cache - p.history - p.talk)))
    /* only what it holds: a part that takes nothing is left out */
    .split(' · ').filter((part) => !part.endsWith(` ${amount(0)}`)).join(' · ');
  const changed = () => window.dispatchEvent(new Event(LIBRARY_EVENT));
  return (
    <div data-storage-page={area}>
      <AreaHead line={t('settings.storage.count').replace('{count}', String(list.length)).replace('{size}', amount(total))} />
      {notes}
      {list.length ? (
        <ul className={settingsRows}>
          {list.map((p) => (
            <EntryRow key={p.id} name={p.name} title={p.path} bytes={projectOwn(p)} most={projectOwn(list[0])} color={colorOf(area)}
              note={linked ? p.path : parts(p)}
              actions={(
                <>
                  <IconAction label={t('settings.storage.showIn')} onClick={() => void api.revealProject(p.id).catch(() => {})}><FolderOpen size={15} aria-hidden /></IconAction>
                  {linked ? (
                    <IconAction label={`${t('settings.storage.unlist')}: ${t('settings.storage.unlistHint')}`} disabled={busy !== null}
                      onClick={() => void run(p.id, async () => {
                        /* off the list, the Projects page's and the sidebar's, its tab closed (lib/project-listing) */
                        const { working, failed } = await takeOffList([p.id]);
                        if (working.length) throw new Error(t('projects.agentRunningRemove'));
                        if (failed.length) throw new Error(t('projects.removeFromListFailed'));
                        changed();
                      })}><ListX size={15} aria-hidden /></IconAction>
                  ) : null}
                  <IconAction label={t('settings.storage.delete')} danger disabled={busy !== null}
                    onClick={() => setAsking({ title: t('settings.storage.deleteTitle').replace('{name}', p.name), description: t('settings.storage.deleteDesc'),
                      confirm: t('settings.storage.delete'), run: async () => { await api.deleteProject(p.id); changed(); } })}>
                    {busy === p.id ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Trash2 size={15} aria-hidden />}
                  </IconAction>
                </>
              )} />
          ))}
        </ul>
      ) : <p className="py-8 text-center text-[14px] text-[var(--text-faint)]">{t('settings.storage.emptyArea')}</p>}
      {confirm}
    </div>
  );
}

/**
 * What OpenFilm keeps for itself, part by part (studio/server/storage.mjs appParts), the biggest first: the recycle
 * bin's projects (each put back or deleted for good, or all at once), what it downloaded, its cache of examples and
 * pictures (cleared), the skills' catalogue, drafts, logs, settings. Each part's folder a click away.
 */
function AppArea() {
  const t = useT();
  const locale = useLanguage();
  const [parts, setParts] = React.useState<AppPart[] | null>(null);
  const [bin, setBin] = React.useState<RecycledProject[] | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ text: string; error?: boolean } | null>(null);
  const [asking, setAsking] = React.useState<{ title: string; description?: string; confirm: string; run: () => Promise<unknown> } | null>(null);
  const load = React.useCallback(async () => {
    const [p, b] = await Promise.all([api.appParts().catch(() => []), api.recycled().catch(() => [])]);
    setParts(p);
    setBin(b);
  }, []);
  React.useEffect(() => { void load(); }, [load]);
  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    setNotice(null);
    try { await work(); } catch (e) { setNotice({ text: e instanceof Error ? e.message : String(e), error: true }); }
    finally { setBusy(null); await load(); void api.storage(true).catch(() => {}); }
  };
  if (!parts) return <div className="flex justify-center py-10 text-[var(--text-faint)]"><Loader2 size={18} className="animate-spin" aria-hidden /></div>;
  const shown = parts.filter((p) => p.bytes >= SHOWN || (p.key === 'recycle' && bin?.length));
  const total = parts.reduce((n, p) => n + p.bytes, 0);
  const when = (iso: string) => { const at = new Date(iso); return Number.isNaN(at.getTime()) ? iso : at.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' }); };
  const color = colorOf('app');
  return (
    <div data-storage-page="app">
      <AreaHead line={t('settings.storage.count').replace('{count}', String(shown.length)).replace('{size}', amount(total))} />
      {notice ? <p className={`pt-3 ${notice.error ? settingsError : 'text-[13px] text-[var(--text-muted)]'}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</p> : null}
      <ul className={settingsRows}>
        {shown.map((p) => {
          const name = t(`settings.storage.part.${p.key}`);
          const note = t(`settings.storage.partNote.${p.key}`).replace('{count}', String(bin?.length ?? 0));
          const open = p.paths.length ? <IconAction label={t('settings.storage.showIn')} onClick={() => void api.openAppPart(p.key).catch(() => {})}><FolderOpen size={15} aria-hidden /></IconAction> : null;
          if (p.key === 'recycle') {
            return (
              <li key={p.key} className="py-1">
                <ul>
                  <EntryRow name={name} note={note} bytes={p.bytes} most={shown[0].bytes} color={color}
                    actions={<>{open}<IconAction label={t('recycleBin.empty')} danger disabled={busy !== null || !bin?.length}
                      onClick={() => setAsking({ title: t('recycleBin.emptyConfirmTitle'), description: t('recycleBin.deleteForGoodHint'), confirm: t('recycleBin.deleteForGood'),
                        run: () => api.deleteRecycled(null) })}><Trash2 size={15} aria-hidden /></IconAction></>} />
                </ul>
                {bin?.length ? (
                  <ul data-storage-bin="" className="mb-2 ml-8 border-l border-[var(--border)]">
                    {bin.map((item) => (
                      <EntryRow key={item.id} name={item.name} title={item.from} bytes={item.size} most={bin[0] ? Math.max(...bin.map((b) => b.size)) : 0} color={color}
                        note={`${t('recycleBin.deletedAt')} ${when(item.at)} · ${item.from}`}
                        actions={(
                          <>
                            <IconAction label={t('recycleBin.restore')} disabled={busy !== null}
                              onClick={() => void run(item.id, async () => { await api.restoreRecycled([item.id]); setNotice({ text: t('recycleBin.restored').replace('{n}', '1') }); })}>
                              {busy === item.id ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <RotateCcw size={15} aria-hidden />}
                            </IconAction>
                            <IconAction label={t('recycleBin.deleteForGood')} danger disabled={busy !== null}
                              onClick={() => setAsking({ title: t('recycleBin.deleteForGoodTitle').replace('{n}', '1'), description: t('recycleBin.deleteForGoodHint'),
                                confirm: t('recycleBin.deleteForGood'), run: () => api.deleteRecycled([item.id]) })}><Trash2 size={15} aria-hidden /></IconAction>
                          </>
                        )} />
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          }
          const items = p.items?.filter((i) => i.bytes >= SHOWN) ?? [];
          return (
            <EntryRow key={p.key} name={name} bytes={p.bytes} most={shown[0].bytes} color={color}
              note={items.length ? `${note} · ${items.slice(0, 4).map((i) => `${i.name} ${amount(i.bytes)}`).join(' · ')}` : note}
              actions={(
                <>
                  {open}
                  {p.key === 'cache' ? (
                    <IconAction label={`${t('settings.storage.clearApp')} ${amount(p.clearable ?? 0)}`} disabled={busy !== null || (p.clearable ?? 0) < 1e6}
                      onClick={() => void run('cache', async () => { const done = await api.clearAppCache(); setNotice({ text: t('settings.storage.cleared').replace('{size}', amount(done.freed)) }); })}>
                      {busy === 'cache' ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Eraser size={15} aria-hidden />}
                    </IconAction>
                  ) : null}
                </>
              )} />
          );
        })}
      </ul>
      {asking ? (
        <ConfirmDialog open title={asking.title} description={asking.description} confirmLabel={asking.confirm} danger
          onConfirm={() => { const a = asking; setAsking(null); void run('confirm', a.run); }} onCancel={() => setAsking(null)} />
      ) : null}
    </div>
  );
}

/** Whether what can be made again or was thrown away is cleaned by itself (on unless turned off), its rules, and what it freed last. */
function AutoCleanRow() {
  const t = useT();
  const locale = useLanguage();
  const [auto, setAuto] = React.useState<AutoClean | null>(null);
  React.useEffect(() => { void api.autoClean().then(setAuto, () => {}); }, []);
  if (!auto) return null;
  const turn = (on: boolean) => { setAuto({ ...auto, on }); void api.setAutoClean(on).then(setAuto, () => setAuto(auto)); };
  const when = auto.last ? new Date(auto.last.at).toLocaleDateString(locale, { month: 'short', day: 'numeric' }) : '';
  return (
    <SettingsItem
      title={t('settings.storage.auto')}
      description={(
        <>
          {t('settings.storage.autoHint').replace('{cache}', String(auto.cacheDays)).replace('{budget}', budgetSize(auto.budget ?? 20e9))
            .replace('{bin}', String(auto.binDays)).replace('{app}', String(auto.appCacheDays)).replaceAll('{versions}', String(auto.versionDays))}
          {auto.on && auto.last && auto.last.freed >= SHOWN ? <span className="mt-1 block text-[12.5px] text-[var(--text-faint)]">{t('settings.storage.autoLast').replace('{when}', when).replace('{size}', amount(auto.last.freed))}</span> : null}
        </>
      )}
      control={<SettingsSwitch checked={auto.on} label={t('settings.storage.auto')} onChange={turn} />}
    />
  );
}

/** General's row: how much OpenFilm takes and how much is free on the disk, the storage page a click away. */
export function StorageEntry({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const [usage, setUsage] = React.useState<StorageUsage | null>(null);
  const [free, setFree] = React.useState<number | null>(null);
  React.useEffect(() => {
    let live = true;
    void api.storage().then((u) => { if (live) setUsage(u); }, () => {});
    void api.locations().then((l) => { if (live) setFree(l.projects.free ?? null); }, () => {});
    return () => { live = false; };
  }, []);
  const total = usage ? Object.values(byKind(usage)).reduce((a, b) => a + b, 0) : null;
  const line = [
    `${t('settings.storage.ours')} ${total == null ? '…' : amount(total)}`,
    ...(free != null ? [t('settings.storage.free').replace('{size}', size(free))] : []),
  ].join(' · ');
  return (
    <button type="button" onClick={onOpen} data-storage-row="" className={`flex w-full items-center gap-3.5 py-3 text-left ${settingsOpen}`}>
      <span className={css.tile}><HardDrive size={17} strokeWidth={1.75} aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] leading-[1.45] text-[var(--text)]">{t('settings.storage.manage')}</span>
        <span className="mt-0.5 block text-[12.5px] leading-[1.55] tabular-nums text-[var(--text-muted)]">{line}</span>
      </span>
      <ChevronRight size={16} className="shrink-0 text-[var(--text-faint)]" aria-hidden />
    </button>
  );
}

/** `titled`: with its heading (a page that says what it is above it leaves it out); `onArea`: an area's page opened */
export function StorageGroup({ titled = true, onArea }: { titled?: boolean; onArea?: (area: StorageArea) => void }) {
  const t = useT();
  const [where, setWhere] = React.useState<StudioLocations | null>(null);
  const [busy, setBusy] = React.useState<Which | null>(null);
  const [error, setError] = React.useState<{ which: Which; text: string } | null>(null);
  /* where no folder dialog can open (a browser on another system), the path is typed */
  const [typing, setTyping] = React.useState<string | null>(null);
  /* a new folder for a library with projects in it: whether they move too */
  const [asking, setAsking] = React.useState<Move | null>(null);
  const [projectNote, setProjectNote] = React.useState<string | null>(null);
  const [savedNote, setSavedNote] = React.useState<string | null>(null);
  const load = React.useCallback(() => { void api.locations().then(setWhere).catch(() => {}); }, []);
  React.useEffect(load, [load]);
  /* measured once the page is open (every project's folder is read: a moment for a big library) */
  const [usage, setUsage] = React.useState<StorageUsage | null>(null);
  const projectsPath = where?.projects.path;
  const savedPath = where?.saved.path;
  React.useEffect(() => {
    if (!projectsPath) return;
    let live = true;
    void api.storage().then((u) => { if (live) setUsage(u); }, () => {});
    return () => { live = false; };
  }, [projectsPath, savedPath]);
  if (!where) return null;
  const { projects, saved } = where;

  const apply = async ({ which, ...destination }: Move, move = false) => {
    setBusy(which);
    setError(null);
    setProjectNote(null);
    setSavedNote(null);
    try {
      const done = 'folder' in destination ? await api.moveLibrary(destination.folder, move)
        : destination.to !== undefined ? await api.chooseSaved(destination.to) : await api.moveSaved();
      setTyping(null);
      setWhere(done.locations);
      if (done.locations.saved.path !== saved.path) refreshSaved();
      if (done.failed.length) setError({ which, text: t('settings.storage.moveFailed').replace('{names}', done.failed.map((f) => f.name).join(', ')) });
      if (done.moved) {
        const moved = t('settings.storage.moved').replace('{count}', String(done.moved));
        /* across disks, an old folder the trash would not take stays on the old disk: said, with where */
        const left = done.left?.length ? ' ' + t('settings.storage.moveLeft').replace('{paths}', () => done.left.map((f) => f.path).join(', ')) : '';
        setProjectNote(moved + left);
      }
      if (done.savedMove) {
        const { recycled, from } = done.savedMove;
        setSavedNote(t(recycled ? 'settings.storage.savedRecycled' : 'settings.storage.savedLeft').replace('{path}', () => from));
      }
    } catch (e) {
      setError({ which, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };
  const keep = (folder: string | null) => {
    const move: Move = { which: 'projects', folder };
    if ((projects.count > 0 || saved.followsProjects) && (folder ?? projects.default) !== projects.path) setAsking(move);
    else void apply(move);
  };
  const change = async () => {
    const ask = { title: t('settings.storage.projectsPick'), button: t('settings.storage.pickButton'), at: projects.path };
    try {
      const pick = studioHost?.folders?.pick;
      const picked = pick ? await pick(ask) : await api.pickFolder(ask.title, ask.at);
      if (picked) keep(picked);
    } catch {
      setTyping(projects.path);
    }
  };

  /* where the library goes inside a folder picked for it: the folder itself when named Saved, else a Saved in it */
  const savedIn = (folder: string) => (/[\\/]saved$/i.test(folder.replace(/[\\/]+$/, '')) ? folder.replace(/[\\/]+$/, '') : `${folder.replace(/[\\/]+$/, '')}${folder.includes('\\') && !folder.includes('/') ? '\\' : '/'}Saved`);
  const changeSaved = async () => {
    const ask = { title: t('settings.storage.savedPick'), button: t('settings.storage.pickButton'), at: saved.path };
    try {
      const pick = studioHost?.folders?.pick;
      const picked = pick ? await pick(ask) : await api.pickFolder(ask.title, ask.at);
      if (picked) setAsking({ which: 'saved', to: picked });
    } catch { /* no folder dialog here: as it was */ }
  };

  const projectRow = (
    <SettingsItem
      title={t('settings.storage.projects')}
      description={(
        <>
          {typing !== null ? (
            <form className="mt-2 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (!busy && typing.trim()) keep(typing.trim()); }}>
              <SettingsField autoFocus value={typing} onChange={(e) => setTyping(e.target.value)} spellCheck={false}
                aria-label={t('settings.storage.projects')} className="font-mono text-[13px]"
                onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setTyping(null); } }} />
              <SettingsButton type="submit" variant="primary" disabled={Boolean(busy) || !typing.trim()}>{t('settings.storage.save')}</SettingsButton>
            </form>
          ) : (
            <span className="mt-1 block break-all font-mono text-[12px]" title={projects.path}>{projects.path}</span>
          )}
          {projects.free != null ? <span className="mt-0.5 block text-[12.5px]">{t('settings.storage.free').replace('{size}', size(projects.free))}</span> : null}
          {projectNote ? <span className="mt-1 block text-[12.5px]" role="status">{projectNote}</span> : null}
          {error?.which === 'projects' ? <span className={`mt-1 block ${settingsError}`} role="alert">{error.text}</span> : null}
        </>
      )}
      control={(
        <>
          {projects.chosen ? (
            <SettingsButton variant="quiet" disabled={Boolean(busy)} onClick={() => keep(null)} title={projects.default}>{t('settings.storage.reset')}</SettingsButton>
          ) : null}
          <SettingsButton disabled={Boolean(busy)} onClick={() => void api.openLocation('projects').catch(() => {})}>{t('settings.storage.show')}</SettingsButton>
          <SettingsButton disabled={Boolean(busy)} onClick={() => void change()}>{t('settings.storage.change')}</SettingsButton>
        </>
      )}
    />
  );

  const asksForProjects = asking?.which === 'projects' && projects.count > 0;
  const description = asking?.which === 'saved'
    ? asking.to === null ? t('settings.storage.savedBackTo').replace('{path}', () => saved.default ?? saved.target)
      : `${t('settings.storage.savedMoveTo').replace('{path}', () => (asking.to ? savedIn(asking.to) : saved.target))}${asking.to ? ` ${t('settings.storage.savedChangeNote')}` : ''}`
    : asking && [
      asksForProjects ? t('settings.storage.moveDesc').replace('{count}', String(projects.count))
        .replace('{from}', () => projects.path).replace('{to}', () => asking.folder ?? projects.default) : '',
      saved.followsProjects ? t('settings.storage.savedFollowsProjects') : '',
    ].filter(Boolean).join(' ');

  return (
    <>
    <SettingsGroup title={titled ? t('settings.storage.group') : undefined}>
      <Overview kinds={usage ? byKind(usage) : null} free={where.projects.free ?? null} />
      {(() => {
        const kinds = usage ? byKind(usage) : null;
        const count = (linked: boolean) => usage ? String(usage.projects.filter((p) => Boolean(p.linked) === linked).length) : '…';
        const note = (k: Kind) => t(`settings.storage.areaNote.${k}`).replace('{count}', k === 'projects' ? count(false) : count(true));
        return (
          <div data-storage-list="" className="pb-1 pt-2">
            {/* measured, an area that takes nothing is left out (the projects and the cache stay) */}
            {KINDS.filter((k) => !kinds || k.key === 'projects' || k.key === 'cache' || kinds[k.key] >= SHOWN).map((k) => {
              const area = k.key;
              return (
                <StorageRow key={k.key} icon={<Swatch color={k.color} />} name={t(`settings.storage.area.${k.key}`)} note={note(k.key)}
                  bytes={kinds ? kinds[k.key] : null} onOpen={onArea && isStorageArea(area) ? () => onArea(area) : undefined} />
              );
            })}
          </div>
        );
      })()}
    </SettingsGroup>
    <SettingsGroup>
      {projectRow}
      <SettingsItem
        title={t('settings.storage.savedFolder')}
        description={(
          <>
            <span className="mt-1 block break-all font-mono text-[12px]" title={saved.path}>{saved.path}</span>
            {saved.free != null ? <span className="mt-0.5 block text-[12.5px]">{t('settings.storage.free').replace('{size}', size(saved.free))}</span> : null}
            {saved.chosen ? <span className="mt-0.5 block text-[12.5px]">{t('settings.storage.savedOwnPlace')}</span> : null}
            {busy ? <span className="mt-1 block text-[12.5px]" role="status">{t('settings.storage.moving')}</span> : null}
            {savedNote ? <span className="mt-1 block text-[12.5px]" role="status">{savedNote}</span> : null}
            {error?.which === 'saved' ? <span className={`mt-1 block ${settingsError}`} role="alert">{error.text}</span> : null}
          </>
        )}
        control={(
          <>
            {saved.chosen ? (
              <SettingsButton variant="quiet" disabled={Boolean(busy)} onClick={() => setAsking({ which: 'saved', to: null })} title={saved.default}>{t('settings.storage.reset')}</SettingsButton>
            ) : null}
            <SettingsButton disabled={Boolean(busy)} onClick={() => void api.openLocation('saved').catch(() => {})}>{t('settings.storage.show')}</SettingsButton>
            {saved.path !== saved.target ? <SettingsButton disabled={Boolean(busy)} onClick={() => setAsking({ which: 'saved' })}>{t('settings.storage.savedMove')}</SettingsButton>
              : !saved.fixed ? <SettingsButton disabled={Boolean(busy)} onClick={() => void changeSaved()}>{t('settings.storage.change')}</SettingsButton> : null}
          </>
        )}
      />
      <FilesStayRow />
      <AutoCleanRow />
    </SettingsGroup>
      <ConfirmDialog
        open={!!asking}
        title={t(asksForProjects ? 'settings.storage.moveTitle' : 'settings.storage.savedMove')}
        description={description || undefined}
        confirmLabel={t(asksForProjects ? 'settings.storage.moveYes' : asking?.which === 'saved' ? 'settings.storage.savedMove' : 'settings.storage.change')}
        altLabel={asksForProjects ? t('settings.storage.moveNo') : undefined}
        onConfirm={() => { const a = asking; setAsking(null); if (a) void apply(a, asksForProjects); }}
        onAlt={() => { const a = asking; setAsking(null); if (a) void apply(a); }}
        onCancel={() => setAsking(null)}
      />
    </>
  );
}
