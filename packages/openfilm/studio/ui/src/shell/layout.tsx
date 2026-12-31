/**
 * How the project's page is laid out: one arrangement for each workbench laid out in it (lib/workspaces), of the app's
 * chat panel, the library and the blocks the workbench declares (lib/blocks: the edit's viewer, layers, inspector and
 * timeline, the canvas's board, a plugin's own and those it borrows). The shell holds it: the arrangements as stored
 * and the one being rearranged, the app's own panel (lib/host.ts `panel`) kept in step with them, where every panel and
 * block is in the window, the library opened or closed, the layout's menu on the top bar, and the seams and the editor
 * drawn over the page. The blocks of the arrangement among the page's panels are laid out here too (shell/arrangement),
 * each in a slot its workbench draws into; a workbench kept in a box of its own (its manifest's `kept`: the canvas's
 * board) in that box (shell/workbenches), laid out in its own arrangement.
 *
 * How a workbench's blocks are drawn where the panels are docked (the edit's timeline fitted to its tracks, its
 * inspector left out of a narrow window while idle) is the workbench's, told through its wiring (`blocks`, a sizer);
 * without one, each block is drawn as declared.
 */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { blockTitle } from '@/lib/blocks';
import { dockedSidebarWidth, useSidebarWidth } from '@/lib/sidebar-state';
import { hostPanelWidth, studioHost, useHostPanel, workspaceOrigin } from '@/lib/host';
import { FrontContext } from '@/lib/page-front';
import { inAppWindow, ownWindow } from '@/lib/workbench-windows';
import { useStudioPlugins } from '@/lib/plugins';
import { useWorkspaceDraft, useWorkspaceLayouts } from '@/lib/use-workspaces';
import { defaultDockTree, dockFrames, panelMinimum, visibleDockPanels, type DockRect } from '@/lib/workspace-dock';
import { dockedSizes, type BlockRoom, type DrawnBlock } from '@/lib/workspace-preview';
import { centerOf, defaultWorkspace, ownOf, pageOf, shapeTree, workspaceChatWidth, workspaceGeometry, type ArrangementSpec, type BlockPlace, type BlockSpec, type LayoutShape, type WorkspaceLayout } from '@/lib/workspaces';
import { ProjectLayoutMenu } from '@/components/ProjectLayoutMenu';
import { WorkspaceEditor, WorkspaceSeams } from '@/components/WorkspaceEditor';
import type { useProjectFrame } from './ProjectFrame';
import { useSteady, useWiringsOf } from './frame';

/** `value`, the same one until what it holds changes (compared as JSON): the frame is not told anew by every render. */
function useSame<T>(value: T): T {
  const key = JSON.stringify(value);
  return React.useMemo(() => value, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The room a docked arrangement keeps round the panes (for the app's panel, for the library docked beside them). */
const insetStyle = ({ inset }: ReturnType<typeof workspaceGeometry>): React.CSSProperties => ({ marginLeft: inset.left, marginRight: inset.right, marginBottom: inset.bottom });
/** A block's box where the panels float; none where they are docked. */
const freeBox = (rect: { left: number; top: number; width: number; height: number } | undefined): React.CSSProperties =>
  (rect ? { position: 'fixed', zIndex: 30, ...rect, paddingTop: 0, borderTop: !inAppWindow() && rect.top === workspaceOrigin().top ? '1px solid var(--dock-line)' : 0 } : {});
/** An arrangement whose blocks are not known yet (its plugin not listed): the page's own blocks only. */
const UNKNOWN = new Map<string, ArrangementSpec>();
const unknownSpec = (name: string): ArrangementSpec => { let spec = UNKNOWN.get(name); if (!spec) UNKNOWN.set(name, spec = { name, blocks: [] }); return spec; };

/**
 * The layout of the project's page. `keptOpen`: the workbench kept in a box of its own that is shown (it has its own
 * arrangement; null: none is); `kept`: every workbench kept in a box of its own, each laid out in its arrangement while
 * hidden too; `noBench`: no workbench is on; `among`: the arrangement laid out among the page's panels (the edit's, or
 * the one of the workbench shown there); `specs`: every arrangement's blocks (lib/blocks); `inPage`: whether a
 * workbench draws its blocks now (its plugin on); `rearranging`: written here, whether the panels are being rearranged
 * (the workbench shown stays the one it is meanwhile, shell/workbenches); `where`: the page's project (a timeline's own)
 * and its window's, once read: each conversation's timeline is laid out as it was left there (lib/use-workspaces).
 */
export function useLayout(of: { dockSidebar: boolean; keptOpen: string | null; kept: readonly string[]; noBench: boolean; among: string; specs: ReadonlyMap<string, ArrangementSpec>; inPage: (workbench: string) => boolean; rearranging: React.RefObject<boolean>; hideEditor: boolean; startingChat: boolean; front?: boolean; where?: { page: string; window: string } | null }) {
  const { dockSidebar, keptOpen, noBench, among, specs, inPage, rearranging, hideEditor } = of;
  /* a page behind the one in front (lib/page-front) tells the app nothing of the window: what it would is kept as told */
  const front = of.front ?? true;
  const frontRef = React.useRef(front);
  frontRef.current = front;
  /* the same list while it names the same ones */
  const keptKey = of.kept.join('\n');
  const kept = React.useMemo(() => (keptKey ? keptKey.split('\n') : []), [keptKey]);
  const t = useT();
  const language = useLanguage();
  /* the workspace's own setter, made further down */
  const updateWorkspaceRef = React.useRef<(patch: Partial<WorkspaceLayout>) => void>(() => {});
  /* every plugin off: no workbench is shown, only the library (and the app's chat), which opens. Once Studio has said
     which plugins are on: what this browser kept of them is of an earlier launch */
  const pluginsRead = useStudioPlugins() !== null;
  React.useEffect(() => { if (noBench && pluginsRead) updateWorkspaceRef.current({ assets: true }); }, [noBench, pluginsRead]);

  /* ── layout ── */
  const workspaceMode = keptOpen ?? among;
  const specOf = React.useCallback((name: string) => specs.get(name) ?? unknownSpec(name), [specs]);
  const shownSpec = specOf(workspaceMode), amongSpec = specOf(among);
  const { layout: storedWorkspace, layoutOf, update: commitWorkspace, nativeWidth, viewport: windowSize, storageFailed: workspaceStorageFailed } = useWorkspaceLayouts(workspaceMode, specs, of.where ? { ...of.where, front } : null);
  /* the docked sidebar's width: 224 until its edge is dragged, less in a narrow window (lib/sidebar-state) */
  const draggedSidebar = useSidebarWidth();
  const workspaceLeft = dockSidebar ? dockedSidebarWidth(draggedSidebar, windowSize.width) : 0;
  const viewport = React.useMemo(() => ({ ...windowSize, ...workspaceOrigin(), left: workspaceLeft }), [windowSize, workspaceLeft]);
  const workspaceViewport = React.useMemo(() => ({ width: windowSize.width - workspaceLeft, height: windowSize.height }), [windowSize, workspaceLeft]);
  const layoutDraft = useWorkspaceDraft();
  /* the page's fields (the chat's column, the library) are the app's, the same in every arrangement and while one is
     rearranged (lib/use-workspaces) */
  const workspacePrefs = React.useMemo(() => (layoutDraft.draft ? { ...layoutDraft.draft, ...pageOf(storedWorkspace) } : storedWorkspace), [layoutDraft.draft, storedWorkspace]);
  const amongPrefs = workspaceMode === among ? workspacePrefs : layoutOf(among);
  /* each kept workbench's arrangement, as shown or as kept */
  const keptPrefs = React.useMemo(() => Object.fromEntries(kept.map((name) => [name, workspaceMode === name ? workspacePrefs : layoutOf(name)])), [kept, workspaceMode, workspacePrefs, layoutOf]);
  rearranging.current = layoutDraft.draft !== null;
  const updateWorkspace = React.useCallback((patch: Partial<WorkspaceLayout>, origin?: 'host') => {
    if (layoutDraft.active.current) layoutDraft.update(patch); else commitWorkspace(patch, origin);
  }, [layoutDraft.active, layoutDraft.update, commitWorkspace]);
  updateWorkspaceRef.current = updateWorkspace;
  /* a block of the arrangement shown changed (shown or hidden, sized): one it does not have is left alone */
  const placeRef = React.useRef({ layout: workspacePrefs, spec: shownSpec });
  placeRef.current = { layout: workspacePrefs, spec: shownSpec };
  const placeBlock = React.useCallback((key: string, patch: Partial<BlockPlace>) => {
    const { layout, spec } = placeRef.current;
    const place = layout.blocks[key];
    if (!place || !spec.blocks.some((b) => b.key === key)) return;
    updateWorkspace({ blocks: { [key]: { ...place, ...patch } } });
  }, [updateWorkspace]);
  /* a block by its workbench and id, as the arrangement shown names it */
  const openBlock = React.useCallback((owner: string, id: string, open: boolean) => {
    const block = placeRef.current.spec.blocks.find((b) => b.owner === owner && b.id === id);
    if (block && block !== centerOf(placeRef.current.spec)) placeBlock(block.key, { open });
  }, [placeBlock]);
  /* an editor's own window (lib/workbench-windows) shows the editor alone: the library is the main window's, in its chat's
     column, where it is opened and closed */
  const alone = ownWindow() !== null;
  const assetsPaneOpen = !alone && workspacePrefs.assets;
  /* a block is drawn when its workbench is in the page (one of another workbench's whose plugin is off is not) */
  const drawnIn = React.useCallback((spec: ArrangementSpec) => (key: string) => { const block = spec.blocks.find((b) => b.key === key); return !block || block.owner === spec.name || inPage(block.owner); }, [inPage]);

  /* ── the app Studio is embedded in (lib/host.ts): its own panel beside the panes, kept in step with the arrangement ── */
  const hostPanel = useHostPanel();
  const chatOpen = Boolean(hostPanel?.open);
  const editorHidden = hideEditor && chatOpen;
  /* an app that hosts Studio can keep the media in a drawer of its own panel (window.openfilmHost panel.assets): no
     left pane then, the viewer first on the left */
  const hostAssets = hostPanel?.assets ?? null;
  /* the page's panels docked: the chat's column at its side, the library beside it (or in it) */
  const dockOf = (layout: WorkspaceLayout) => {
    const active = layout.mode === workspaceMode ? hostPanel : null;
    return workspaceGeometry({ ...layout, assets: !alone && layout.assets, chat: active?.open ?? layout.chat,
      libraryDock: !hostAssets ? (layout.libraryDock === 'chat' || layout.libraryDock === 'top' ? 'left' : layout.libraryDock) : layout.libraryDock === 'chat' ? 'chat' : 'top' },
      viewport, active?.width ?? (hostPanel && layout.chat ? workspaceChatWidth(viewport.width - viewport.left, layout.chatWidth) : 0));
  };
  const amongDock = useSame(dockOf(amongPrefs));
  const keptDocks = useSame(Object.fromEntries(kept.map((name) => [name, dockOf(keptPrefs[name]!)])));
  const dockGeometry = (keptOpen != null ? keptDocks[keptOpen] : undefined) ?? amongDock;
  /* where the workbench's panels float (an arrangement with a tree of splits): each block's box in the window, in the
     room the page's panels leave; null when docked */
  const roomOf = (dock: ReturnType<typeof workspaceGeometry>) => ({ left: dock.inset.left, top: viewport.top, width: viewport.width - dock.inset.right, height: viewport.height - dock.inset.bottom });
  const amongFree = React.useMemo(() => (amongPrefs.tree ? dockFrames(amongPrefs.tree, roomOf(amongDock), visibleDockPanels(amongPrefs, amongSpec, drawnIn(amongSpec)), panelMinimum(amongSpec)) : null), [amongPrefs, amongSpec, amongDock, viewport, drawnIn]); // eslint-disable-line react-hooks/exhaustive-deps
  const keptFree = React.useMemo(() => Object.fromEntries(kept.map((name) => {
    const prefs = keptPrefs[name]!, spec = specOf(name);
    return [name, prefs.tree ? dockFrames(prefs.tree, roomOf(keptDocks[name]!), visibleDockPanels(prefs, spec), panelMinimum(spec)) : null];
  })), [kept, keptPrefs, specOf, keptDocks, viewport]); // eslint-disable-line react-hooks/exhaustive-deps
  const freeGeometry = keptOpen != null ? keptFree[keptOpen] ?? null : amongFree;

  /* ── the blocks among the page's panels where they are docked: the room they share, measured where they are drawn
     (shell/arrangement), and each as its workbench draws it there ── */
  const [blockRoom, setBlockRoom] = React.useState<BlockRoom>({ width: 0, height: 0 });
  const sizers = useWiringsOf('blocks');
  const seamLabel = React.useCallback((block: BlockSpec) => t('layout.resizeBlock').replace('{name}', blockTitle(block, language)), [t, language]);
  const sizesOf = React.useCallback((spec: ArrangementSpec, layout: WorkspaceLayout, room: BlockRoom, free: Readonly<Partial<Record<string, DockRect>>> | null) =>
    dockedSizes(spec, layout, room, free, (owner) => sizers.get(owner), seamLabel), [sizers, seamLabel]);
  const amongDrawn = useSame(React.useMemo(() => sizesOf(amongSpec, amongPrefs, blockRoom, amongFree?.panels ?? null), [sizesOf, amongSpec, amongPrefs, blockRoom, amongFree]));
  /* the arrangement among the panels as its workbenches read it (shell/frame): its blocks, their places, the room they
     share and their boxes where the panels float */
  const arrangement = React.useMemo(() => ({ spec: amongSpec, layout: amongPrefs, room: blockRoom, free: amongFree?.panels ?? null }), [amongSpec, amongPrefs, blockRoom, amongFree]);
  const workspaceLayout: WorkspaceLayout = { ...workspacePrefs, chat: hostPanel?.open ?? workspacePrefs.chat,
    chatWidth: hostPanel?.preferredWidth ?? workspacePrefs.chatWidth };
  const restoringHost = React.useRef(false);
  /* the page's fields as last told to the app: only those changed since are told again, so what the app changed
     meanwhile (the assets opened from the chat right after it moved) is never put back by a value Studio had before */
  const toldHost = React.useRef<WorkspaceLayout | null>(null);
  const applyHostWorkspace = (next: WorkspaceLayout) => {
    const native = studioHost?.panel, before = toldHost.current;
    toldHost.current = next;
    if (!frontRef.current) return;
    const changed = (key: keyof WorkspaceLayout) => !before || before[key] !== next[key];
    if (changed('chat') && !next.chat && (next.libraryDock === 'chat' || next.libraryDock === 'top') && native?.assets?.open) hostAssets?.setOpen(false);
    if (changed('chatSide') || changed('libraryDock')) hostPanel?.setPlacement({ side: next.chatSide, libraryDock: next.libraryDock });
    if (changed('chat')) hostPanel?.setOpen(next.chat);
    if (changed('assets') && native?.assets?.open !== next.assets) hostAssets?.setOpen(next.assets);
  };
  const hostApplyRef = React.useRef(applyHostWorkspace); hostApplyRef.current = applyHostWorkspace;
  // Apply Studio changes (as kept, from another tab) before mirroring the app's own back into the page's fields.
  React.useLayoutEffect(() => {
    const next = workspacePrefs;
    restoringHost.current = true;
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      try { hostApplyRef.current(next); }
      finally { restoringHost.current = false; }
    });
    return () => { live = false; restoringHost.current = false; };
  }, [workspacePrefs.chat, workspacePrefs.assets, workspacePrefs.libraryDock, workspacePrefs.chatSide]); // eslint-disable-line react-hooks/exhaustive-deps

  // A profile loaded from storage or a layout draft can set the column. A native
  // resize only updates storage; its acknowledgement must not suppress the next live resize either.
  const restoreWidth = Boolean(layoutDraft.draft) || !nativeWidth;
  const preferred = workspacePrefs.chatWidth;
  React.useLayoutEffect(() => {
    const panel = studioHost?.panel;
    const before = panel?.preferredWidth;
    if (!front || !restoreWidth || !panel || preferred === before) return;
    let live = true;
    queueMicrotask(() => {
      if (live && panel.preferredWidth === before) panel.setWidth?.(preferred, true);
    });
    return () => { live = false; };
  }, [workspaceMode, preferred, restoreWidth, front]);

  React.useEffect(() => {
    // A profile can already match the host and produce no change event. Read the current host, not an older render's
    // snapshot, so a later drag is never mistaken for an acknowledgement of that profile.
    const mirror = () => {
      const native = studioHost?.panel;
      if (!hostPanel || !native) return;
      /* the chat's side and the library's place, as the chat's … menu set them */
      updateWorkspace({ chat: native.open, chatWidth: native.preferredWidth ?? hostPanel.preferredWidth,
        ...(native.side ? { chatSide: native.side } : {}), ...(native.libraryDock ? { libraryDock: native.libraryDock } : {}),
        ...(hostAssets && native.assets ? { assets: native.assets.open } : {}) }, 'host');
    };
    if (!restoringHost.current) { mirror(); return; }
    /* Studio is telling the app its fields this moment (a microtask queued before this one): what the app changed in
       the same render is read once it has, not lost */
    let live = true;
    queueMicrotask(() => { if (live && !restoringHost.current) mirror(); });
    return () => { live = false; };
  }, [hostPanel?.open, hostPanel?.preferredWidth, hostPanel?.side, hostPanel?.libraryDock, hostAssets?.open, workspaceMode, updateWorkspace]);
  /* a preset or a saved layout: the workbench's own blocks and tree, the page's panels left as they are; of panels that
     keep their places, its shape, its splits as resized and its blocks (shown, sized) */
  const applyWorkspace = (next: WorkspaceLayout) => {
    if (next.mode !== workspaceMode) return;
    if (shownSpec.fixedLayout) updateWorkspace({ shape: next.shape ?? null, tree: next.shape ? next.tree : null, blocks: next.blocks });
    else updateWorkspace(ownOf(next));
  };
  const resetWorkspace = () => applyWorkspace(defaultWorkspace(shownSpec));
  /* a fixed arrangement laid out another way (LAYOUT_SHAPES): its shape's tree made anew */
  const applyShape = (shape: LayoutShape) => {
    if (!shownSpec.fixedLayout) return;
    updateWorkspace(shape === 'standard' ? { shape: null, tree: null } : { shape, tree: shapeTree(shownSpec, shape) });
  };
  /* the shape shown as it first is: its splits made anew, its blocks as wide and tall as declared (shown or not as now) */
  const resetShape = () => {
    if (!shownSpec.fixedLayout) return;
    const shape = workspacePrefs.shape ?? null;
    const blocks = Object.fromEntries(shownSpec.blocks.map((b) => [b.key, { open: workspacePrefs.blocks[b.key]?.open ?? b.open, edge: b.edge, size: b.size }]));
    updateWorkspace({ shape, tree: shape ? shapeTree(shownSpec, shape) : null, blocks });
  };
  /* begun from the panes as they are drawn now: the blocks among the panels as drawn (none: as stored) */
  const beginLayoutEdit = () => {
    if (shownSpec.fixedLayout) return;
    const drawn = workspaceMode === among ? Object.fromEntries(Object.entries(amongDrawn).map(([key, block]) => [key, block.size])) : {};
    layoutDraft.begin({ ...workspaceLayout, tree: workspaceLayout.tree ?? defaultDockTree({ ...workspaceLayout, chatWidth: hostPanel?.width || workspaceLayout.chatWidth }, shownSpec, drawn) });
  };
  const cancelLayoutEdit = () => { layoutDraft.close(); };
  const finishLayoutEdit = () => { const next = layoutDraft.draft; if (!next) return; layoutDraft.close(); commitWorkspace(ownOf(next)); };
  /* the arrangement shown as it first is, its panels floating: its blocks fitted to their content (none: as declared) */
  const resetLayoutEdit = () => {
    const next = { ...defaultWorkspace(shownSpec), ...pageOf(workspacePrefs) };
    const fits = workspaceMode === among ? Object.fromEntries(Object.entries(amongDrawn).flatMap(([key, block]) => (block.fit != null ? [[key, block.fit]] : []))) : {};
    layoutDraft.change({ ...next, tree: defaultDockTree(next, shownSpec, fits) });
  };
  /* Only a new chat has no title strip. A conversation with its editor hidden still has its controls. */
  const chatTop = of.startingChat ? 0 : viewport.top;
  React.useLayoutEffect(() => {
    if (!front) return undefined;
    const bounds = editorHidden ? { left: workspaceLeft, top: chatTop, width: viewport.width - workspaceLeft, height: viewport.height - chatTop } : null;
    let live = true;
    queueMicrotask(() => { if (live) studioHost?.panel?.setBounds?.(bounds, workspaceLeft); });
    return () => { live = false; };
  }, [editorHidden, workspaceLeft, chatTop, viewport.width, viewport.height, front]);
  React.useEffect(() => () => { if (frontRef.current) studioHost?.panel?.setBounds?.(null); }, []);
  const chatWidth = hostPanel?.width ?? 0;
  const chatSide = workspacePrefs.chatSide;
  const chatLibraryRect = { left: chatSide === 'right' ? viewport.width - chatWidth : viewport.left,
    top: viewport.top, width: chatWidth, height: viewport.height - viewport.top };
  /* the library in the app's chat column (an app that has one keeps it there): over the chat, only its composer showing
     (`chat`), or above it, the column split in two (`top`, its height the library's, the chat keeping at least 240) */
  const inColumn = hostAssets ? (workspacePrefs.libraryDock === 'chat' ? 'chat' as const : 'top' as const) : null;
  const topHeight = Math.round(Math.max(160, Math.min(workspacePrefs.libraryHeight, chatLibraryRect.height - 240)));
  const independentLibrary = !inColumn;
  const libraryOpen = independentLibrary ? assetsPaneOpen : Boolean(hostAssets?.open);
  /* one kept beside the work before (an earlier version put it there) is above the chat now: the column holds it */
  React.useEffect(() => {
    if (hostAssets && workspacePrefs.libraryDock !== 'chat' && workspacePrefs.libraryDock !== 'top') updateWorkspace({ libraryDock: 'top' });
  }, [Boolean(hostAssets), workspacePrefs.libraryDock, updateWorkspace]); // eslint-disable-line react-hooks/exhaustive-deps
  /* above the chat, open: the app is told how much of the column's top it takes, the chat below it */
  const assetsTop = inColumn === 'top' && libraryOpen ? topHeight : 0;
  React.useLayoutEffect(() => { if (front) hostPanel?.setAssetsTop(assetsTop); }, [assetsTop, Boolean(hostPanel), front]); // eslint-disable-line react-hooks/exhaustive-deps
  const openLibrary = (open: boolean) => { updateWorkspace({ assets: open }); hostAssets?.setOpen(open); };

  /* how the panes and each kept workbench's box are placed: the room kept round them where the panels are docked,
     and the box where they float (its arrangement's main block's) */
  /* beside the app's panel, its side follows the panel's width the moment the app tells it (--host-panel-width, before
     React renders this), so a fast drag of the panel's seam leaves no gap between the two */
  const besidePanel = (style: React.CSSProperties, dock: ReturnType<typeof workspaceGeometry>, layout: WorkspaceLayout): React.CSSProperties => {
    const panel = layout.mode === workspaceMode && hostPanel?.open ? hostPanel.width : 0;
    const side = layout.chatSide;
    const rest = dock.inset[side] - panel;
    return panel && rest >= 0 ? { ...style, [side === 'left' ? 'marginLeft' : 'marginRight']: `calc(${hostPanelWidth()} + ${rest}px)` } : style;
  };
  const places = React.useMemo(() => {
    /* Split panels already have window coordinates. A surface over them still needs the page's margins. */
    const surface = besidePanel(insetStyle(amongDock), amongDock, amongPrefs);
    return {
      surface,
      among: amongFree ? {} : surface,
      kept: Object.fromEntries(kept.map((name) => {
        const free = keptFree[name], dock = keptDocks[name]!;
        return [name, { room: free ? {} : besidePanel(insetStyle(dock), dock, keptPrefs[name]!), frame: freeBox(free?.panels[centerOf(specOf(name))?.key ?? name]) }];
      })) as Readonly<Record<string, { room: React.CSSProperties; frame: React.CSSProperties }>>,
    };
  }, [amongFree, keptFree, amongDock, keptDocks, specOf, amongPrefs, keptPrefs, kept, workspaceMode, hostPanel?.open, hostPanel?.width]); // eslint-disable-line react-hooks/exhaustive-deps
  const blockBox = React.useCallback((key: string) => freeBox(amongFree?.panels[key]), [amongFree]);

  /* ── what the shell draws with, and what a workbench is told: each the same one until it changes ── */
  /* the app's own panel beside the panes (none: the app has no such panel): whether it is open, and the way to open or fold it */
  const chatThere = Boolean(hostPanel);
  const does = useSteady({
    applyWorkspace, resetWorkspace, applyShape, resetShape, beginLayoutEdit, cancelLayoutEdit, finishLayoutEdit, resetLayoutEdit, openLibrary,
    toggleChat: () => hostPanel?.setOpen(!chatOpen),
    /* sizes the app's panel (`done`: the drag is over) */
    setPanelWidth: (width: number, done?: boolean) => { hostPanel?.setWidth(width, done); },
  });
  const chat = React.useMemo(() => (chatThere ? { open: chatOpen, toggle: does.toggleChat } : undefined), [chatThere, chatOpen, does]);
  /* where the library's pane is: docked on its own, or in the app's panel over the chat, with the seam that sizes the
     panel while the pane covers it. Open or not, the side it is docked on and its box, `free` when the panels float,
     how much of its foot the app's composer covers (`under`; `beside`, beside the way back to the chat), and that seam
     (null: none) */
  const libraryPane = useSame({
    open: libraryOpen, dock: inColumn ?? dockGeometry.dock,
    /* in the chat's column: the side it is on (its line toward the work, as the column's own) */
    ...(inColumn ? { side: chatSide } : {}),
    rect: inColumn === 'top' ? { ...chatLibraryRect, height: topHeight } : inColumn ? chatLibraryRect : dockGeometry.library,
    under: inColumn === 'chat' ? hostAssets?.bottom ?? 0 : 0, beside: inColumn === 'chat' ? hostAssets?.beside ?? 0 : 0,
    /* the seam that sizes the column, beside the library (the column's own is under it, or below it) */
    seam: !editorHidden && inColumn && hostAssets?.open && hostPanel ? { label: hostPanel.label, width: hostPanel.width,
      bottom: inColumn === 'chat' ? hostAssets.bottom : viewport.height - viewport.top - topHeight, side: chatSide } : null,
  });
  const layoutEditing = Boolean(layoutDraft.draft);
  const { draft, canUndo, canRedo, checkpoint, change, undo, redo } = layoutDraft;
  /* the arrangement being rearranged (`draft`; null: none is), and its steps taken back and again */
  const rearranged = React.useMemo(() => ({ draft, canUndo, canRedo, checkpoint, change, undo, redo }), [draft, canUndo, canRedo, checkpoint, change, undo, redo]);
  /* each preset of the menu as the window would show it: its blocks as their workbenches draw them */
  const previewSizes = React.useCallback((layout: WorkspaceLayout, room: BlockRoom): Readonly<Record<string, DrawnBlock>> => sizesOf(specOf(layout.mode), layout, room, null), [sizesOf, specOf]);

  return {
    workspaceMode, workspacePrefs, shownSpec, workspaceLayout: useSame(workspaceLayout), workspaceViewport, workspaceLeft, workspaceStorageFailed,
    layoutDraft: rearranged, layoutEditing, updateWorkspace, placeBlock, openBlock, previewSizes,
    amongFree, keptFree, freeGeometry, amongDock, keptDocks, places, blockBox, arrangement, amongDrawn, setBlockRoom, drawnIn,
    chat, chatThere, editorHidden, libraryPane,
    applyWorkspace: does.applyWorkspace, resetWorkspace: does.resetWorkspace, applyShape: does.applyShape, resetShape: does.resetShape, beginLayoutEdit: does.beginLayoutEdit,
    cancelLayoutEdit: does.cancelLayoutEdit, finishLayoutEdit: does.finishLayoutEdit, resetLayoutEdit: does.resetLayoutEdit, openLibrary: does.openLibrary, setPanelWidth: does.setPanelWidth,
  };
}

/**
 * Workspace presets and the layout editor, opened from the top bar.
 */
export function LayoutMenu({ frame, className }: { frame: ReturnType<typeof useProjectFrame>; className?: string }) {
  const { workspaceLayout, shownSpec, applyWorkspace, resetWorkspace, applyShape, resetShape, beginLayoutEdit, chatThere, workspaceViewport, layoutEditing, workspaceStorageFailed, previewSizes, benchPlugins } = frame;
  /* the words of the workbench whose arrangement it is (one someone made is not among OpenFilm's own plugins) */
  const title = benchPlugins.find((p) => p.workbench === workspaceLayout.mode)?.title;
  /* Cut's (and a plugin's) panels: its presets, rearranged by hand (Edit layout) and its saved layouts; panels that keep
     their places (`fixedLayout`): a few ways to lay them out and the saved layouts; none for one block alone (the
     canvas), which has nothing to lay out */
  return React.useMemo(() => !shownSpec.blocks.length || (shownSpec.fixedLayout && shownSpec.blocks.length < 2) ? null : (
    <ProjectLayoutMenu className={className}
      value={workspaceLayout} spec={shownSpec} title={title} onChange={applyWorkspace} onReset={shownSpec.fixedLayout ? resetShape : resetWorkspace}
      onShape={applyShape}
      hasChat={chatThere} viewport={workspaceViewport} sizes={previewSizes} onEdit={beginLayoutEdit} layoutEditing={layoutEditing} storageFailed={workspaceStorageFailed} />
  ), [className, workspaceLayout, shownSpec, title, applyWorkspace, resetWorkspace, applyShape, resetShape, chatThere, workspaceViewport, previewSizes, beginLayoutEdit, layoutEditing, workspaceStorageFailed]);
}

/**
 * Over the page: the seams between the panels where they float, and the editor while they are rearranged. Drawn once
 * the project was read.
 */
export function LayoutOver({ frame }: { frame: ReturnType<typeof useProjectFrame> }) {
  const front = React.useContext(FrontContext);
  const { loaded, failure, workspacePrefs, shownSpec, benchPlugins, freeGeometry, layoutDraft, updateWorkspace, finishLayoutEdit, cancelLayoutEdit, resetLayoutEdit } = frame;
  /* The handles live on document.body. A hidden timeline or editor would still cover the active web page. */
  if (!front || !loaded || failure || frame.noBench || frame.wholeSurface != null) return null;
  return (
    <>
      {frame.newWorkbenchTab !== 'active' && freeGeometry && workspacePrefs.tree ? <WorkspaceSeams tree={workspacePrefs.tree} frames={freeGeometry} editing={Boolean(layoutDraft.draft)} onChange={tree => updateWorkspace({ tree })} onCheckpoint={layoutDraft.draft ? layoutDraft.checkpoint : undefined} /> : null}
      {layoutDraft.draft && freeGeometry ? <WorkspaceEditor value={layoutDraft.draft} spec={shownSpec} title={benchPlugins.find((p) => p.workbench === layoutDraft.draft!.mode)?.title} frames={freeGeometry} onChange={layoutDraft.change}
        onDone={finishLayoutEdit} onCancel={cancelLayoutEdit} onUndo={layoutDraft.undo} onRedo={layoutDraft.redo} canUndo={layoutDraft.canUndo} canRedo={layoutDraft.canRedo}
        onReset={resetLayoutEdit} /> : null}
    </>
  );
}
