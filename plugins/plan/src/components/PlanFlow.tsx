/**
 * The board: React Flow fed by the layout (layout-adapter's `toFlow`), with its node and edge types and the stage
 * bands drawn in the viewport. What the shell adds around it: the zoom the store holds (applied when it changes from
 * outside — the zoom menu, the shortcuts — written back when the person pans or pinches), a fit of the board on the
 * first layout, on showing another plan, and whenever the store asks (`fitView()`), the hand tool, the minimap, and
 * the board's interactions: a card selects its task, the pane clears the selection and closes every panel, a card
 * drags up and down only (its column keeps its x; on letting go the offset lands in the view's yBias and the layout
 * puts the card where that has it). Cards keep to the layout: nothing here edits their shape, and no wire is drawn by
 * hand (`nodesConnectable={false}`; deleting is the shortcuts' job, not a key React Flow reacts to).
 */
import * as React from 'react';
import { MiniMap, ReactFlow, ReactFlowProvider, useReactFlow, type NodeChange, type Viewport } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useThemeChanges } from 'openfilm/studio/react';
import { toFlow, type PlanFlowEdge, type PlanFlowNode } from '../lib/layout-adapter';
import { CAT_HUE } from '../lib/palette';
import type { CategoryKey } from '../lib/types';
import { planStore, usePlanStore } from '../lib/store';
import { Bands } from './Bands';
import { edgeTypes, nodeTypes } from './plan-nodes';

/** How a fit fills the window: the board goes inside the space the chrome leaves (the plan switcher's pill at the top
    left, the dock at the bottom), with a margin that is a fraction of that space, zoom clamped to the flow's own. */
const FIT = { padding: 0.06, insetX: 24, insetTop: 24, insetBottom: 96, maxZoom: 1, minZoom: 0.1 } as const;

/** True when two zooms differ enough to act on. */
const moved = (a: number, b: number) => Math.abs(a - b) > 0.001;

function Board() {
  const flow = useReactFlow<PlanFlowNode, PlanFlowEdge>();
  /* the flow's own box: the right-panel effect watches it shrink when the workbench pads for a panel */
  const hostRef = React.useRef<HTMLDivElement>(null);
  const plan = usePlanStore((store) => store.plan);
  const view = usePlanStore((store) => store.view);
  const fitRequest = usePlanStore((store) => store.fitRequest);
  const themeChanges = useThemeChanges();
  const dark = React.useMemo(() => document.documentElement.dataset.theme === 'dark', [themeChanges]); // eslint-disable-line react-hooks/exhaustive-deps

  const laid = React.useMemo(
    () => (plan ? toFlow(plan, view) : { nodes: [] as PlanFlowNode[], edges: [] as PlanFlowEdge[], bounds: { width: 0, height: 0 } }),
    // the layout reads only the collapsed flag and the drag offsets of the view; a pan or zoom landing must not
    // rebuild every card and wire
    [plan, view.collapsed, view.yBias], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const nodes = laid.nodes;
  const edges = laid.edges;

  /* A card drags up and down only: while one is dragged, its y comes from the drag and its x stays where the layout
     has it (the node is not the layout's — the layout is fed again from the yBias once the drag lands). */
  const [drag, setDrag] = React.useState<Record<string, number> | null>(null);
  const dragNow = React.useRef<Record<string, number> | null>(null);
  const dragFrom = React.useRef<Record<string, number>>({});
  const shown = React.useMemo(
    () =>
      nodes.map((node) => {
        const held = node.type === 'task' ? node : { ...node, draggable: false };
        const y = drag?.[node.id];
        return y === undefined ? held : { ...held, position: { ...held.position, y } };
      }),
    [nodes, drag],
  );

  const onNodesChange = React.useCallback(
    (changes: NodeChange<PlanFlowNode>[]) => {
      const next: Record<string, number> = {};
      for (const change of changes) {
        if (change.type !== 'position' || !change.position) continue;
        if (nodes.find((node) => node.id === change.id)?.type !== 'task') continue;
        next[change.id] = change.position.y;
      }
      if (!Object.keys(next).length) return;
      /* the ref has the latest positions even when the render that would carry them has not flushed */
      dragNow.current = { ...(dragNow.current ?? {}), ...next };
      setDrag(dragNow.current);
    },
    [nodes],
  );

  const onNodeDragStart = React.useCallback((_event: MouseEvent | TouchEvent, node: PlanFlowNode, dragged: PlanFlowNode[]) => {
    /* every card the drag takes along (a selection dragged together), so each lands in the yBias */
    dragFrom.current = {};
    for (const held of dragged.length ? dragged : [node]) dragFrom.current[held.id] = held.position.y;
  }, []);

  const onNodeDragStop = React.useCallback(() => {
    const movedNodes = dragNow.current;
    const from = dragFrom.current;
    dragNow.current = null;
    dragFrom.current = {};
    setDrag(null);
    if (!movedNodes) return;
    const yBias = planStore.view.yBias;
    for (const [id, y] of Object.entries(movedNodes)) {
      const start = from[id];
      if (start === undefined) continue;
      const dy = Math.round(y - start);
      if (dy !== 0) planStore.moveTask(id, (yBias[id] ?? 0) + dy);
    }
  }, []);

  /* ── zoom: the store's is applied from outside; the flow's is written back as the person moves the board ── */
  const appliedZoom = React.useRef(view.zoom);
  React.useEffect(() => {
    if (!moved(appliedZoom.current, view.zoom)) return;
    appliedZoom.current = view.zoom;
    const at = flow.getViewport();
    void flow.setViewport({ x: at.x, y: at.y, zoom: view.zoom });
  }, [view.zoom, flow]);

  const onMoveEnd = React.useCallback((_event: unknown, viewport: Viewport) => {
    appliedZoom.current = viewport.zoom;
    const at = planStore.view;
    if (!moved(at.zoom, viewport.zoom) && Math.abs(at.pan.x - viewport.x) < 0.5 && Math.abs(at.pan.y - viewport.y) < 0.5) return;
    planStore.setView({ zoom: viewport.zoom, pan: { x: viewport.x, y: viewport.y } });
  }, []);

  /* ── fit: the first layout, another plan shown, or the store asking (the zoom menu's fit-the-window, the shortcuts).
     Computed from the layout's own bounds and applied straight to the viewport: the flow renders only the cards in
     view (onlyRenderVisibleElements), so those past the edge are never measured and the flow's own fitView would
     fit just the visible handful — and, clamped at zoom 1, silently change nothing. ── */
  const fit = React.useCallback(() => {
    const host = hostRef.current;
    const vw = host?.clientWidth ?? 0;
    const vh = host?.clientHeight ?? 0;
    if (!vw || !vh || !(laid.bounds.width > 0)) return;
    const availW = Math.max(100, vw - 2 * FIT.insetX);
    const availH = Math.max(100, vh - FIT.insetTop - FIT.insetBottom);
    const zoom = Math.max(FIT.minZoom, Math.min(FIT.maxZoom,
      (availW * (1 - 2 * FIT.padding)) / laid.bounds.width,
      (availH * (1 - 2 * FIT.padding)) / laid.bounds.height));
    const x = FIT.insetX + (availW - laid.bounds.width * zoom) / 2;
    const y = FIT.insetTop + (availH - laid.bounds.height * zoom) / 2;
    appliedZoom.current = zoom;
    void flow.setViewport({ x, y, zoom });
    planStore.setView({ zoom, pan: { x, y } });
  }, [flow, laid.bounds.width, laid.bounds.height]);

  React.useEffect(() => {
    if (fitRequest !== 0) fit();
  }, [fitRequest, fit]);

  /* ── the board steps aside for a right panel: the run, who is online and the inbox set `--plan-right` on the workbench
     (Workbench pads by it). Opening one remembers the viewport, then fits the room that is left — as soon as the flow
     really is narrower, observed, not slept over; closing puts the remembered view back, so the person's zoom and pan
     survive the panel ── */
  const panels = usePlanStore((store) => store.panels);
  const sideOpen = Boolean(panels.run || panels.presence || panels.inbox);
  const sideWas = React.useRef(sideOpen);
  const savedView = React.useRef<{ x: number; y: number; zoom: number } | null>(null);
  React.useEffect(() => {
    if (sideWas.current === sideOpen) return;
    sideWas.current = sideOpen;
    if (sideOpen) {
      const at = flow.getViewport();
      savedView.current = { x: at.x, y: at.y, zoom: at.zoom };
      const host = hostRef.current;
      if (!host) {
        fit();
        return undefined;
      }
      /* the panel's effect sets the width after this one runs; the first callback reports the old size */
      const before = host.clientWidth;
      const ro = new ResizeObserver((entries) => {
        const now = entries[entries.length - 1]?.contentRect.width ?? host.clientWidth;
        if (Math.abs(now - before) < 1) return;
        ro.disconnect();
        fit();
      });
      ro.observe(host);
      /* if the size never lands (a panel that never got its width), still fit once */
      const guard = window.setTimeout(() => {
        ro.disconnect();
        fit();
      }, 500);
      return () => {
        ro.disconnect();
        window.clearTimeout(guard);
      };
    }
    const saved = savedView.current;
    savedView.current = null;
    if (saved) {
      appliedZoom.current = saved.zoom;
      void flow.setViewport(saved);
      planStore.setView({ zoom: saved.zoom, pan: { x: saved.x, y: saved.y } });
    }
    return undefined;
  }, [sideOpen, fit, flow]);

  /* collapsing folds the selected card away: its chain highlight would dim every merged wire of the folded
     board, and the folded view reads better with neutral wires */
  React.useEffect(() => {
    planStore.select(null);
  }, [view.collapsed]);

  const fittedPlan = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!plan || nodes.length === 0) return;
    if (fittedPlan.current === plan.id) return;
    fittedPlan.current = plan.id;
    /* an empty plan (only the brief card) pins to the origin, shifted down a little: the board's own padding puts the
       card at the top left, under the plan switcher's pill (which would otherwise sit on the first band's title), and
       fitting the little board would center it in the workbench instead */
    if (plan.tasks.length === 0 && !view.collapsed) {
      const pinned = { x: 0, y: 44, zoom: 1 };
      appliedZoom.current = 1;
      void flow.setViewport(pinned);
      planStore.setView({ zoom: 1, pan: { x: pinned.x, y: pinned.y } });
      return;
    }
    const at = planStore.view;
    /* never looked at (the view is fresh): fit; looked at before: back to how it was */
    const untouched = at.zoom === 1 && at.pan.x === 0 && at.pan.y === 0;
    if (untouched) fit();
    else {
      appliedZoom.current = at.zoom;
      void flow.setViewport({ x: at.pan.x, y: at.pan.y, zoom: at.zoom });
    }
  }, [plan, nodes, fit, flow, view.collapsed]);

  /* ── the board's own interactions ── */
  const onNodeClick = React.useCallback((_event: React.MouseEvent, node: PlanFlowNode) => {
    /* a brief and a summary card answer for themselves (open the brief's detail, expand the summary) */
    if (node.type !== 'task') return;
    planStore.select(node.data.id);
  }, []);

  const onPaneClick = React.useCallback(() => {
    planStore.select(null);
    planStore.closeAll();
  }, []);

  /* ── the minimap's cards, coloured by type ── */
  const catOf = React.useMemo(() => {
    const map = new Map<string, CategoryKey>();
    for (const task of plan?.tasks ?? []) map.set(task.id, task.cat);
    return map;
  }, [plan]);
  const miniColor = React.useCallback(
    (node: PlanFlowNode) => {
      if (node.type !== 'task') return 'transparent';
      const cat = catOf.get(node.data.id);
      return cat ? `var(--plan-cat-${CAT_HUE[cat]}-3)` : 'transparent';
    },
    [catOf],
  );

  return (
    <div ref={hostRef} className="h-full min-h-0 w-full">
      <ReactFlow<PlanFlowNode, PlanFlowEdge>
        nodes={shown}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesConnectable={false}
        deleteKeyCode={null}
        selectionKeyCode={null}
        zoomOnDoubleClick={false}
        zoomOnScroll={false}
        panOnScroll
        zoomOnPinch
        panOnDrag={view.hand ? true : [1, 2]}
        selectionOnDrag={!view.hand}
        multiSelectionKeyCode={['Meta', 'Shift', 'Control']}
        minZoom={0.1}
        maxZoom={4}
        paneClickDistance={8}
        nodeClickDistance={8}
        onlyRenderVisibleElements
        proOptions={{ hideAttribution: true }}
        colorMode={dark ? 'dark' : 'light'}
        onNodesChange={onNodesChange}
        onNodeDragStart={onNodeDragStart}
        onNodeDragStop={onNodeDragStop}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        onMoveEnd={onMoveEnd}
        className={view.hand ? 'cursor-grab' : undefined}
      >
        <Bands />
        {view.minimap && nodes.some((n) => n.type === 'task' || n.type === 'summary') ? (
          <MiniMap
            position="bottom-right"
            pannable
            zoomable
            style={{ width: 150, height: 86, marginBottom: 60, marginRight: view.outline ? 336 : 8 }}
            nodeColor={miniColor}
            nodeStrokeColor={() => 'transparent'}
          />
        ) : null}
      </ReactFlow>
    </div>
  );
}

/** The board, with the flow's store around it (Bands draws in the viewport, so it lives inside the flow). */
export default function PlanFlow() {
  return (
    <ReactFlowProvider>
      <Board />
    </ReactFlowProvider>
  );
}
