import React from 'react';
import { CURRENT_WORKSPACE_KEY, PAGE_DEFAULT_LAYOUT, PAGE_FIELDS, defaultWorkspace, normalizeLayout, ownOf, pageOf, readPageLayout, readWorkspaceLayout, readWorkspaceProfiles, serializeProfiles, type ArrangementSpec, type PageLayout, type WorkspaceLayout, type WorkspaceMode, type WorkspaceProfiles } from './workspaces';

/** An arrangement whose blocks are not known yet (its plugin not listed): the page's own blocks only. */
const unknown = (name: string): ArrangementSpec => ({ name, blocks: [] });

/** The page's own fields (the chat's column, the library), kept once for every arrangement. */
export const PAGE_LAYOUT_KEY = 'openfilm.workspace.page.v1';
/** As kept; before this version kept them once, as the first arrangement kept had them (an earlier version's first is the edit's), so nothing moves. */
function readPage(profiles: WorkspaceProfiles): PageLayout {
  try { const kept = readPageLayout(JSON.parse(localStorage.getItem(PAGE_LAYOUT_KEY) ?? 'null')); if (kept) return kept; } catch { /* as the arrangements have them */ }
  const from = Object.values(profiles)[0];
  return from ? pageOf(from) : PAGE_DEFAULT_LAYOUT;
}
const pagePatch = (patch: Partial<WorkspaceLayout>): Partial<PageLayout> => Object.fromEntries(PAGE_FIELDS.flatMap((key) => (patch[key] === undefined ? [] : [[key, patch[key]]])));

/**
 * The arrangements in use, kept in this browser: the one of `mode` and any other by its name (`layoutOf`), each as
 * kept with every block its workbench declares (`specs`, lib/blocks), and the way to change one.
 */
export function useWorkspaceLayouts(mode: WorkspaceMode, specs: ReadonlyMap<string, ArrangementSpec>) {
  const [profiles, setProfiles] = React.useState<WorkspaceProfiles>(() => readWorkspaceProfiles({ getItem: key => localStorage.getItem(key) }));
  /* the page's fields, the same for every arrangement (lib/workspaces PAGE_FIELDS) */
  const [page, setPage] = React.useState<PageLayout>(() => readPage(profiles));
  const modeRef = React.useRef(mode); modeRef.current = mode;
  const specsRef = React.useRef(specs); specsRef.current = specs;
  const latest = React.useRef(profiles); latest.current = profiles;
  const [storageFailed, setStorageFailed] = React.useState(false);
  /* the arrangements shown with their blocks known: each is kept from then on, as it is drawn, though none changed it */
  const shown = React.useRef(new Set<string>());
  const layoutOfRef = React.useRef<(name: string) => WorkspaceLayout>(() => { throw new Error('not yet'); });
  const kept = () => {
    const out: Record<string, WorkspaceLayout> = { ...latest.current };
    for (const name of shown.current) out[name] ??= layoutOfRef.current(name);
    return serializeProfiles(out);
  };
  const save = () => { try { localStorage.setItem(CURRENT_WORKSPACE_KEY, kept()); setStorageFailed(false); } catch { setStorageFailed(true); } };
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
    const flush = () => { try { localStorage.setItem(CURRENT_WORKSPACE_KEY, kept()); localStorage.setItem(PAGE_LAYOUT_KEY, JSON.stringify(pageRef.current)); } catch { /* The mounted effect reports storage failures. */ } };
    const changed = (event: StorageEvent) => {
      if (event.key === PAGE_LAYOUT_KEY) {
        let next: PageLayout | null = null;
        try { next = readPageLayout(JSON.parse(event.newValue ?? 'null')); } catch { /* not one */ }
        if (next) setPage(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next!);
        return;
      }
      if (event.key !== CURRENT_WORKSPACE_KEY) return;
      const next = readWorkspaceProfiles({ getItem: key => localStorage.getItem(key) });
      setProfiles(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('storage', changed);
    return () => { window.removeEventListener('pagehide', flush); window.removeEventListener('storage', changed); flush(); };
  }, []);
  // A native resize is already on screen. Keep the origin of each in-memory snapshot so an
  // older acknowledgement can never send its width back to the host after the next resize.
  const nativeWidths = React.useRef(new WeakSet<PageLayout>());
  const update = React.useCallback((patch: Partial<WorkspaceLayout>, origin?: 'host') => {
    const target = patch.mode ?? modeRef.current;
    const pageChange = pagePatch(patch);
    if (Object.keys(pageChange).length) setPage(previous => {
      const next = readPageLayout({ ...previous, ...pageChange });
      if (!next || JSON.stringify(next) === JSON.stringify(previous)) return previous;
      if (origin === 'host' || (pageChange.chatWidth === undefined && nativeWidths.current.has(previous))) nativeWidths.current.add(next);
      return next;
    });
    const own = ownOf(patch);
    if (!Object.keys(own).some((key) => key !== 'mode')) return;
    setProfiles(previous => {
      const spec = specsRef.current.get(target) ?? unknown(target);
      const now = normalizeLayout(previous[target] ?? defaultWorkspace(spec), spec);
      const read = readWorkspaceLayout({ ...now, ...own, blocks: { ...now.blocks, ...own.blocks }, mode: target });
      const next = read && normalizeLayout(read, spec);
      if (!next || JSON.stringify(next) === JSON.stringify(previous[target])) return previous;
      return { ...previous, [target]: next };
    });
  }, []);
  /* each arrangement as kept, with its blocks as declared and the page's fields: the same object while none changes */
  const made = React.useRef(new Map<string, { kept: WorkspaceLayout | undefined; spec: ArrangementSpec; page: PageLayout; layout: WorkspaceLayout }>());
  const layoutOf = React.useCallback((name: string): WorkspaceLayout => {
    const spec = specs.get(name) ?? unknown(name), kept = profiles[name];
    const was = made.current.get(name);
    if (was && was.kept === kept && was.spec === spec && was.page === page) return was.layout;
    const layout = { ...normalizeLayout(kept ?? defaultWorkspace(spec), spec), ...page };
    made.current.set(name, { kept, spec, page, layout });
    return layout;
  }, [profiles, specs, page]);
  const [viewport, setViewport] = React.useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  React.useEffect(() => { let frame = 0; const resize = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => setViewport({ width: window.innerWidth, height: window.innerHeight })); }; window.addEventListener('resize', resize); return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', resize); }; }, []);
  layoutOfRef.current = layoutOf;
  /* the arrangement shown is kept from when it is first shown with its blocks known: written a moment after, nothing drawn again */
  const known = specs.has(mode);
  const saveRef = React.useRef(save); saveRef.current = save;
  React.useEffect(() => {
    if (!known || shown.current.has(mode)) return;
    shown.current.add(mode);
    if (!latest.current[mode]) window.setTimeout(() => saveRef.current(), 400);
  }, [known, mode]);
  return { layout: layoutOf(mode), layoutOf, update, nativeWidth: nativeWidths.current.has(page), viewport, storageFailed };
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
