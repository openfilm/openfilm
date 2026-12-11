import React from 'react';
import { studioHost } from './host';
import { CONTEXT_LAYOUTS_KEY, CURRENT_WORKSPACE_KEY, PAGE_DEFAULT_LAYOUT, PAGE_FIELDS, WORKSPACES_KEY, contextKey, defaultWorkspace, normalizeLayout, ownOf, parseContextLayouts, parseWorkspaceStarts, parseWorkspaces, readPageLayout, readWorkspaceLayout, readWorkspaceProfiles, serializeContextLayouts, serializeProfiles, serializeWorkspaces, type ArrangementSpec, type ContextLayouts, type PageLayout, type SavedWorkspace, type WorkspaceLayout, type WorkspaceMode, type WorkspaceProfiles, type WorkspaceStarts } from './workspaces';

/** An arrangement whose blocks are not known yet (its plugin not listed): the page's own blocks only. */
const unknown = (name: string): ArrangementSpec => ({ name, blocks: [] });

/** The page's own fields (the chat's column, the library), kept once for every arrangement. */
export const PAGE_LAYOUT_KEY = 'openfilm.workspace.page.v1';
/** As kept, else as the page first has them. */
function readPage(): PageLayout {
  try { const kept = readPageLayout(JSON.parse(localStorage.getItem(PAGE_LAYOUT_KEY) ?? 'null')); if (kept) return kept; } catch { /* none kept */ }
  return PAGE_DEFAULT_LAYOUT;
}
const pagePatch = (patch: Partial<WorkspaceLayout>): Partial<PageLayout> => Object.fromEntries(PAGE_FIELDS.flatMap((key) => (patch[key] === undefined ? [] : [[key, patch[key]]])));

/*
 * The arrangements and the page's fields, one copy in the page: the pages of a project's timelines are kept in the
 * window together (lib/navigate keepPages), and each draws the project laid out as the others are. A change made in
 * the one in front is the others' at once, so going to another timeline never shows the layout it had before (the
 * browser's storage event, which tells the other pages of this browser, is never told to the page that wrote).
 */
function pageStore<T>(read: () => T) {
  let value: T | undefined;
  const told = new Set<() => void>();
  return {
    get: (): T => (value === undefined ? (value = read()) : value),
    set(next: T): void {
      if (next === value) return;
      value = next;
      for (const listener of [...told]) listener();
    },
    /** `update` from the copy as it is now; the same object back changes nothing */
    update(update: (previous: T) => T): void { this.set(update(this.get())); },
    subscribe(listener: () => void): () => void {
      told.add(listener);
      return () => { told.delete(listener); };
    },
  };
}
/* each arrangement as it was last changed, in any conversation and timeline (an earlier OpenFilm's one layout for all):
   what a new one opens in when no saved layout is marked for new ones and none was in front in this page yet */
const profilesKept = pageStore<WorkspaceProfiles>(() => readWorkspaceProfiles({ getItem: key => localStorage.getItem(key) }));
const pageKept = pageStore<PageLayout>(readPage);

/* the saved layouts (the layout's menu, 自定义布局) and the one each arrangement's new ones open in */
interface Saved { rows: readonly SavedWorkspace[]; starts: WorkspaceStarts }
function readSaved(): Saved {
  try { const raw = localStorage.getItem(WORKSPACES_KEY); const rows = parseWorkspaces(raw); return { rows, starts: parseWorkspaceStarts(raw, rows) }; }
  catch { return { rows: [], starts: {} }; }
}
const savedKept = pageStore<Saved>(readSaved);
/** The saved layouts and the one each arrangement's new ones open in, as kept. */
export const useSavedWorkspaces = (): Saved => React.useSyncExternalStore(savedKept.subscribe, savedKept.get);
/** Keeps the saved layouts and their marks (false: this browser could not keep them, they last this page). */
export function keepSavedWorkspaces(rows: readonly SavedWorkspace[], starts: WorkspaceStarts): boolean {
  const marks = Object.fromEntries(Object.entries(starts).filter(([name, id]) => rows.some((row) => row.id === id && row.layout.mode === name)));
  savedKept.set({ rows, starts: marks });
  try { localStorage.setItem(WORKSPACES_KEY, serializeWorkspaces(rows, marks)); return true; } catch { return false; }
}
/** The saved layout `name`'s new ones open in (none marked: undefined). */
const startOf = (saved: Saved, name: string): WorkspaceLayout | undefined => {
  const id = saved.starts[name];
  return id ? saved.rows.find((row) => row.id === id)?.layout : undefined;
};

/*
 * Each conversation's own layout of each timeline (lib/workspaces CONTEXT_LAYOUTS_KEY), one copy in the page. Written
 * a moment after a change, each context changed here put over what is kept then: the app's other tabs keep theirs.
 */
const contextsKept = pageStore<ContextLayouts>(() => { try { return parseContextLayouts(localStorage.getItem(CONTEXT_LAYOUTS_KEY)); } catch { return parseContextLayouts(null); } });
const contextsChanged = new Set<string>(), conversationsChanged = new Set<string>();
let contextsTimer = 0;
function saveContexts(): void {
  if (contextsTimer) { window.clearTimeout(contextsTimer); contextsTimer = 0; }
  if (!contextsChanged.size && !conversationsChanged.size) return;
  const ours = contextsKept.get();
  let stored: ContextLayouts;
  try { stored = parseContextLayouts(localStorage.getItem(CONTEXT_LAYOUTS_KEY)); } catch { stored = parseContextLayouts(null); }
  const contexts = { ...stored.contexts }, conversations = { ...stored.conversations };
  for (const key of contextsChanged) if (ours.contexts[key]) contexts[key] = ours.contexts[key];
  /* the latest last: the oldest are let go first */
  for (const project of conversationsChanged) if (ours.conversations[project] !== undefined) { delete conversations[project]; conversations[project] = ours.conversations[project]; }
  contextsChanged.clear(); conversationsChanged.clear();
  try { localStorage.setItem(CONTEXT_LAYOUTS_KEY, serializeContextLayouts({ contexts, conversations })); } catch { /* kept in this page */ }
}
function changeContexts(change: (previous: ContextLayouts) => ContextLayouts, changed: { context?: string; project?: string }): void {
  const before = contextsKept.get();
  contextsKept.update(change);
  if (contextsKept.get() === before) return;
  if (changed.context) contextsChanged.add(changed.context);
  if (changed.project) conversationsChanged.add(changed.project);
  if (!contextsTimer) contextsTimer = window.setTimeout(saveContexts, 100);
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', saveContexts);

/* each arrangement as it was last in front in this page (shown or changed): what a new conversation or timeline opens in
   when no saved layout is marked for new ones, so making one never moves the panels */
const lastInFront = new Map<string, WorkspaceLayout>();

const noConversations = () => () => {};
const noneShown = () => null;
/**
 * The conversation the app's chat shows of the window's project (lib/host `conversations`): '' in a browser, which has
 * none; the one it showed last while it has not said yet; null when it never did.
 */
function useConversation(project: string | null): string | null {
  const host = studioHost?.conversations;
  const list = React.useSyncExternalStore(host?.subscribe ?? noConversations, host?.get ?? noneShown);
  const remembered = React.useSyncExternalStore(contextsKept.subscribe, () => (project ? contextsKept.get().conversations[project] : undefined));
  const told = project && list?.projectId === project && list.current ? list.current : null;
  React.useEffect(() => {
    if (!project || !told || told === contextsKept.get().conversations[project]) return;
    changeContexts((previous) => ({ ...previous, conversations: { ...previous.conversations, [project]: told } }), { project });
  }, [project, told]);
  if (!host) return '';
  return told ?? remembered ?? null;
}

/* what another page of this browser wrote: this page's copy too */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === WORKSPACES_KEY) { savedKept.set(readSaved()); return; }
    if (event.key === PAGE_LAYOUT_KEY) {
      let next: PageLayout | null = null;
      try { next = readPageLayout(JSON.parse(event.newValue ?? 'null')); } catch { /* not one */ }
      if (next) pageKept.update(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next!);
      return;
    }
    if (event.key !== CURRENT_WORKSPACE_KEY) return;
    const next = readWorkspaceProfiles({ getItem: key => localStorage.getItem(key) });
    profilesKept.update(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
  });
}
/* A native resize is already on screen. Each snapshot of the page's fields that came from the app is marked, so an
   older acknowledgement can never send its width back to the host after the next resize (in the page, as the copy is). */
const nativeWidths = new WeakSet<PageLayout>();

/** Where a page is: its project (a timeline's own), the project of its window's tab (whose chat's conversation it
    is laid out for), and whether it is the page in front (lib/page-front). */
export interface WorkspaceWhere { page: string; window: string; front: boolean }

/**
 * The arrangements in use, kept in this browser: the one of `mode` and any other by its name (`layoutOf`), each with
 * every block its workbench declares (`specs`, lib/blocks), and the way to change one. Each conversation's timeline
 * (`where`: the page, and the conversation the chat shows of its window's project) keeps its own, as it was left
 * there; one never shown opens in the saved layout marked for new ones, else as the arrangement was last in front
 * (River, 2026-12-07: each conversation and timeline its own layout, not one for all, a new one not always the default). Without
 * `where`, the arrangements are the page's alone, as last in front.
 */
export function useWorkspaceLayouts(mode: WorkspaceMode, specs: ReadonlyMap<string, ArrangementSpec>, where: WorkspaceWhere | null = null) {
  const profiles = React.useSyncExternalStore(profilesKept.subscribe, profilesKept.get);
  /* the page's fields, the same for every arrangement (lib/workspaces PAGE_FIELDS) */
  const page = React.useSyncExternalStore(pageKept.subscribe, pageKept.get);
  const saved = React.useSyncExternalStore(savedKept.subscribe, savedKept.get);
  const conversation = useConversation(where?.window ?? null);
  /* this page's place among the contexts: none until its conversation is known (laid out as a new one, kept nowhere) */
  const context = where && conversation !== null ? contextKey(where.page, conversation) : null;
  const own = React.useSyncExternalStore(contextsKept.subscribe, () => (context ? contextsKept.get().contexts[context]?.arrangements : undefined));
  const modeRef = React.useRef(mode); modeRef.current = mode;
  const specsRef = React.useRef(specs); specsRef.current = specs;
  const latest = React.useRef(profiles); latest.current = profiles;
  const contextRef = React.useRef(context); contextRef.current = context;
  const scoped = where !== null;
  const [storageFailed, setStorageFailed] = React.useState(false);
  const save = () => { try { localStorage.setItem(CURRENT_WORKSPACE_KEY, serializeProfiles(latest.current)); setStorageFailed(false); } catch { setStorageFailed(true); } };
  React.useEffect(() => {
    const timer = window.setTimeout(save, 100);
    return () => window.clearTimeout(timer);
  }, [profiles]); // eslint-disable-line react-hooks/exhaustive-deps
  const pageRef = React.useRef(page); pageRef.current = page;
  React.useEffect(() => {
    const timer = window.setTimeout(() => { try { localStorage.setItem(PAGE_LAYOUT_KEY, JSON.stringify(page)); } catch { setStorageFailed(true); } }, 100);
    return () => window.clearTimeout(timer);
  }, [page]);
  React.useEffect(() => {
    const flush = () => { try { localStorage.setItem(CURRENT_WORKSPACE_KEY, serializeProfiles(latest.current)); localStorage.setItem(PAGE_LAYOUT_KEY, JSON.stringify(pageRef.current)); } catch { /* The mounted effect reports storage failures. */ } saveContexts(); };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, []);
  /* what an arrangement of this page is laid out from: as it was left here, else as a new one opens (undefined: as
     its workbench declares it) */
  const sourceOf = (name: string, here: Readonly<Record<string, WorkspaceLayout>> | undefined, kept: Saved, last: WorkspaceProfiles): WorkspaceLayout | undefined =>
    here?.[name] ?? (scoped ? startOf(kept, name) ?? lastInFront.get(name) : undefined) ?? last[name];
  const update = React.useCallback((patch: Partial<WorkspaceLayout>, origin?: 'host') => {
    const target = patch.mode ?? modeRef.current;
    const pageChange = pagePatch(patch);
    if (Object.keys(pageChange).length) pageKept.update(previous => {
      const next = readPageLayout({ ...previous, ...pageChange });
      if (!next || JSON.stringify(next) === JSON.stringify(previous)) return previous;
      if (origin === 'host' || (pageChange.chatWidth === undefined && nativeWidths.has(previous))) nativeWidths.add(next);
      return next;
    });
    const change = ownOf(patch);
    if (!Object.keys(change).some((key) => key !== 'mode')) return;
    const spec = specsRef.current.get(target) ?? unknown(target);
    const ctx = contextRef.current;
    const source = sourceOf(target, ctx ? contextsKept.get().contexts[ctx]?.arrangements : undefined, savedKept.get(), profilesKept.get());
    const now = normalizeLayout(source ?? defaultWorkspace(spec), spec);
    const read = readWorkspaceLayout({ ...now, ...change, blocks: { ...now.blocks, ...change.blocks }, mode: target });
    const next = read && normalizeLayout(read, spec);
    if (!next || JSON.stringify(next) === JSON.stringify(source)) return;
    /* this conversation's timeline as changed, and the arrangement as last changed and in front */
    lastInFront.set(target, next);
    if (ctx) changeContexts((previous) => {
      const entry = previous.contexts[ctx];
      return { ...previous, contexts: { ...previous.contexts, [ctx]: { at: Date.now(), arrangements: { ...entry?.arrangements, [target]: next } } } };
    }, { context: ctx });
    profilesKept.update(previous => (JSON.stringify(next) === JSON.stringify(previous[target]) ? previous : { ...previous, [target]: next }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /* each arrangement as kept, with its blocks as declared and the page's fields: the same object while none changes */
  const made = React.useRef(new Map<string, { kept: WorkspaceLayout | undefined; spec: ArrangementSpec; page: PageLayout; layout: WorkspaceLayout }>());
  const layoutOf = React.useCallback((name: string): WorkspaceLayout => {
    const spec = specs.get(name) ?? unknown(name), kept = sourceOf(name, own, saved, profiles);
    const was = made.current.get(name);
    if (was && was.kept === kept && was.spec === spec && was.page === page) return was.layout;
    const layout = { ...normalizeLayout(kept ?? defaultWorkspace(spec), spec), ...page };
    made.current.set(name, { kept, spec, page, layout });
    return layout;
  }, [profiles, specs, page, own, saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const [viewport, setViewport] = React.useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  React.useEffect(() => { let frame = 0; const resize = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => setViewport({ width: window.innerWidth, height: window.innerHeight })); }; window.addEventListener('resize', resize); /* resized since the first render (lib/window-size) */ if (window.innerWidth !== viewport.width || window.innerHeight !== viewport.height) resize(); return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', resize); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const layoutOfRef = React.useRef(layoutOf); layoutOfRef.current = layoutOf;
  /* the arrangement in front, its blocks known: kept for this conversation's timeline as it opens the first time (a
     saved layout marked later, or another one changed, leaves it as it is), and as the one last in front, which a new
     one opens in when no saved layout is marked (kept as the last changed too when none was yet, written a moment
     after, nothing drawn again). A page behind the one in front keeps nothing: it is not seen yet */
  const known = specs.has(mode);
  const front = where?.front ?? true;
  React.useEffect(() => {
    if (!known || !front || (scoped && !context)) return;
    const shown = layoutOfRef.current(mode);
    if (context) changeContexts((previous) => {
      const entry = previous.contexts[context];
      return { ...previous, contexts: { ...previous.contexts, [context]: { at: Date.now(), arrangements: entry?.arrangements[mode] ? entry.arrangements : { ...entry?.arrangements, [mode]: shown } } } };
    }, { context });
    lastInFront.set(mode, shown);
    profilesKept.update(previous => (previous[mode] ? previous : { ...previous, [mode]: shown }));
  }, [known, front, context, mode, scoped]);
  return { layout: layoutOf(mode), layoutOf, update, nativeWidth: nativeWidths.has(page), viewport, storageFailed };
}

/** Layout editing is a transaction. Pointer previews never write preferences until Done. A patch's `blocks` are merged by key. */
export function useWorkspaceDraft() {
  type Edit = { value: WorkspaceLayout; past: WorkspaceLayout[]; future: WorkspaceLayout[] };
  const [edit,setEdit] = React.useState<Edit|null>(null);
  const active = React.useRef(false); active.current = edit !== null;
  const begin = React.useCallback((value: WorkspaceLayout) => setEdit({value:structuredClone(value),past:[],future:[]}),[]);
  const update = React.useCallback((patch: Partial<WorkspaceLayout>) => setEdit(previous => {
    if (!previous) return previous;
    const value = readWorkspaceLayout({...previous.value,...patch,blocks:{...previous.value.blocks,...patch.blocks},mode:previous.value.mode});
    return value && JSON.stringify(value)!==JSON.stringify(previous.value) ? {...previous,value} : previous;
  }),[]);
  const checkpoint = React.useCallback(() => setEdit(previous => !previous || JSON.stringify(previous.past.at(-1))===JSON.stringify(previous.value) ? previous : {...previous,past:[...previous.past,previous.value].slice(-40),future:[]}),[]);
  const change = React.useCallback((value: WorkspaceLayout) => setEdit(previous => !previous || JSON.stringify(value)===JSON.stringify(previous.value) ? previous : {value,past:[...previous.past,previous.value].slice(-40),future:[]}),[]);
  const undo = React.useCallback(() => setEdit(previous => !previous?.past.length ? previous : {value:previous.past.at(-1)!,past:previous.past.slice(0,-1),future:[previous.value,...previous.future]}),[]);
  const redo = React.useCallback(() => setEdit(previous => !previous?.future.length ? previous : {value:previous.future[0],past:[...previous.past,previous.value],future:previous.future.slice(1)}),[]);
  const close = React.useCallback(() => {active.current=false;setEdit(null);},[]);
  return { draft:edit?.value ?? null, active, begin, update, checkpoint, change, undo, redo, close, canUndo:!!edit?.past.length, canRedo:!!edit?.future.length };
}
