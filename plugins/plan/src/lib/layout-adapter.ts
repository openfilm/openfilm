/**
 * The board's side of the layout: the pure `layout.mjs` turned into what
 * React Flow draws. `toFlow(plan, view)` is what PlanFlow calls; the cards and edges read the cached
 * `boardLayout(plan, view)` for their own geometry; `litEdgeIds` / `chainIds` are the chain highlight the cards and
 * wires dim against; `ICON` is the lucide component behind every icon name lib/cats.ts names. Also holds the edge
 * router: right-out left-in, rounded 7px corners, and a wire that would cross a card detours through the gap
 * between two rows.
 */
import type { Edge, Node } from '@xyflow/react';
import {
  AudioLines, BookOpen, Calendar, Captions, Check, Circle, Clapperboard, ClipboardList, Combine, Download, Eye, Film, Flag,
  Globe, Layers, LoaderCircle, Mic, Music, Palette, Play, Plus, Scissors, Search, Send, ShieldCheck, SlidersHorizontal,
  Sparkles, SquarePen, Target, TriangleAlert, Type as TypeIcon, WandSparkles, type LucideIcon,
} from 'lucide-react';
import { BRIEF_ID, COL_W, PAD_X, ROW_H, TOP, layout, wiresOf } from '../../layout.mjs';
import { isCategory } from './cats';
import type { CategoryKey, Plan, ViewState } from './types';
import type { PlanEdgeData, SummaryNodeData, TaskNodeData } from '../components/plan-nodes';

/** A card's rectangle as layout.mjs leaves it. */
type Box = { x: number; y: number; w: number; h: number; col: number; row: number };

/** The lucide components behind the icon names lib/cats.ts uses on the board. */
export const ICON: Record<string, LucideIcon> = {
  Circle, LoaderCircle, Check, TriangleAlert, Eye,
  ClipboardList, SquarePen, Search, BookOpen,
  Clapperboard, Globe, Layers,
  Scissors, Film,
  WandSparkles, Sparkles, Combine,
  SlidersHorizontal, Palette,
  Mic, Music, AudioLines,
  Captions, Type: TypeIcon,
  Send, Download,
  Calendar, Flag, Play, Plus, ShieldCheck, Target,
};

/* ── the layout, cached ── */

const layoutCache = new WeakMap<object, Map<string, ReturnType<typeof layout>>>();

/** How many layouts to keep per plan: enough for open and collapsed plus recent drag offsets, but bounded —
    every drag landing makes a new key, and an unbounded map would keep a whole board's geometry per landing. */
const LAYOUT_CACHE_MAX = 8;

/** A group's type as the palette takes it (layout.mjs knows only a string; the file holds a CategoryKey). */
const catKey = (cat: string): CategoryKey => (isCategory(cat) ? cat : 'plan');

/**
 * The plan's layout for how it is being looked at, cached per plan: the cards, the stage bands, the frames, the
 * ports. Everything on the board takes its geometry from here, so the adapter and the drawn chrome never disagree.
 * The columns come from layout.mjs's own layering (the same longest-path definition graph.layers gives; not
 * handed in, so the adapter keeps no second import of the graph). The cache keeps the most recent
 * `LAYOUT_CACHE_MAX` keys per plan (oldest evicted first).
 */
export function boardLayout(plan: Plan, view: Pick<ViewState, 'collapsed' | 'yBias'>): ReturnType<typeof layout> {
  const key = `${view.collapsed ? 'c' : 'o'}|${JSON.stringify(view.yBias ?? {})}`;
  let perPlan = layoutCache.get(plan);
  if (!perPlan) {
    perPlan = new Map();
    layoutCache.set(plan, perPlan);
  }
  const hit = perPlan.get(key);
  if (hit) {
    /* refresh recency, so the eviction drops the layouts not looked at longest */
    perPlan.delete(key);
    perPlan.set(key, hit);
    return hit;
  }
  const made = layout(plan, { collapsed: view.collapsed, yBias: view.yBias });
  perPlan.set(key, made);
  while (perPlan.size > LAYOUT_CACHE_MAX) perPlan.delete(perPlan.keys().next().value!);
  return made;
}

/* ── the adapter the board consumes ── */

export type PlanTaskNode = Node<TaskNodeData, 'task'>;
export type PlanBriefNode = Node<TaskNodeData, 'brief'>;
export type PlanSummaryNode = Node<SummaryNodeData, 'summary'>;
export type PlanFlowNode = PlanTaskNode | PlanBriefNode | PlanSummaryNode;
export type PlanFlowEdge = Edge<PlanEdgeData>;

/**
 * The plan as React Flow draws it: one node per card on the board (tasks and the brief card when open; summaries and
 * the still-open cards when collapsed), one edge per wire the layout kept or merged. Edge ids are `from->to`; their
 * data carries the port coordinates the edge draws between (RF has no handles on plan cards, the ports live in the
 * layout).
 */
export function toFlow(
  plan: Plan,
  view: ViewState,
): { nodes: PlanFlowNode[]; edges: PlanFlowEdge[]; bounds: { width: number; height: number } } {
  const lay = boardLayout(plan, view);
  const nodes = Object.entries(lay.nodes).map(([id, box]): PlanFlowNode => {
    const position = { x: box.x, y: box.y };
    const size = { width: box.w, height: box.h };
    const still = { draggable: false, selectable: true, deletable: false, connectable: false };
    if (id === BRIEF_ID) return { id, type: 'brief', position, ...size, data: { id }, ...still };
    const sum = lay.summaries.find((s) => s.id === id);
    if (sum) return { id, type: 'summary', position, ...size, data: { id, cat: catKey(sum.cat), stage: sum.stage, tasks: sum.tasks }, ...still };
    return { id, type: 'task', position, ...size, data: { id }, draggable: true, selectable: true, deletable: false, connectable: false };
  });
  const everyWire: { from: string; to: string; kind: PlanEdgeData['kind']; times: number }[] = [
    ...lay.wires.map((w) => ({ ...w, times: 1 })),
    ...lay.merged,
  ];
  const edges = everyWire.map((w): PlanFlowEdge => {
    const ends = lay.edgePorts[`${w.from}>${w.to}`];
    const source = lay.nodes[w.from];
    const target = lay.nodes[w.to];
    return {
      id: `${w.from}->${w.to}`,
      source: w.from,
      target: w.to,
      type: 'plan',
      deletable: false,
      selectable: false,
      data: {
        id: `${w.from}->${w.to}`,
        source: w.from,
        target: w.to,
        kind: w.kind,
        ...(w.times > 1 ? { times: w.times } : {}),
        sx: ends?.sx ?? (source ? source.x + source.w : 0),
        sy: ends?.sy ?? (source ? source.y + source.h / 2 : 0),
        tx: ends?.tx ?? (target ? target.x : 0),
        ty: ends?.ty ?? (target ? target.y + target.h / 2 : 0),
      },
    };
  });
  return { nodes, edges, bounds: { width: lay.width, height: lay.height } };
}

/* ── the edge router ── */

/** Corner radius of the rounded-orthogonal wires. */
const CORNER = 7;

const round2 = (n: number) => Math.round(n * 100) / 100;
const same = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;

/**
 * A rounded-orthogonal SVG path through `points` (every turn is a right angle), corners cut at `r`.
 */
export function orthPath(points: [number, number][], r = CORNER): string {
  const pts: [number, number][] = [];
  for (const p of points) {
    const last = pts[pts.length - 1];
    if (!last || !same(last, p)) pts.push(p);
  }
  if (pts.length < 2) return '';
  const at = (i: number) => `${round2(pts[i][0])},${round2(pts[i][1])}`;
  if (pts.length === 2) return `M${at(0)}L${at(1)}`;
  let d = `M${at(0)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1];
    const [cx, cy] = pts[i];
    const [nx, ny] = pts[i + 1];
    const inLen = Math.hypot(cx - px, cy - py);
    const outLen = Math.hypot(nx - cx, ny - cy);
    const cut = Math.min(r, inLen / 2, outLen / 2);
    const inX = cx - ((cx - px) / (inLen || 1)) * cut;
    const inY = cy - ((cy - py) / (inLen || 1)) * cut;
    const outX = cx + ((nx - cx) / (outLen || 1)) * cut;
    const outY = cy + ((ny - cy) / (outLen || 1)) * cut;
    d += `L${round2(inX)},${round2(inY)}Q${at(i)} ${round2(outX)},${round2(outY)}`;
  }
  return `${d}L${at(pts.length - 1)}`;
}

/**
 * The wire's bend points between two cards: out of the source's right, into the target's left. A straight hop when
 * the two ends share a height; the plain rounded `Z` otherwise; and when the wire would span two or more columns,
 * a detour through the gap between two rows, so it never crosses a card sitting in an intermediate column (art
 * spec 3.5's long cross-column edges). Returns the points plus the middle of its longest stretch (where a ×n label sits).
 */
export function routeEdge(
  source: string,
  target: string,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  nodes: Record<string, Box>,
): { points: [number, number][]; labelX: number; labelY: number } {
  const a = nodes[source];
  const b = nodes[target];
  const straight: [number, number][] = Math.abs(sy - ty) < 0.5 ? [[sx, sy], [tx, ty]] : [[sx, sy], [(sx + tx) / 2, sy], [(sx + tx) / 2, ty], [tx, ty]];
  if (!a || !b || b.col - a.col < 2) return finish(straight);
  /* detour: down a column boundary, across a row gap, back up at the target's boundary */
  const x1 = PAD_X + (a.col + 1) * COL_W;
  const x2 = PAD_X + b.col * COL_W;
  const low = Math.min(a.row, b.row);
  const high = Math.max(a.row, b.row);
  const gaps: number[] = [];
  for (let r = low; r < high; r++) gaps.push(TOP + (r + 1) * ROW_H);
  if (low === high) gaps.push(TOP + (low + 1) * ROW_H);
  const cy = gaps.reduce((best, y) => (Math.abs(y - sy) < Math.abs(best - sy) ? y : best), gaps[0]);
  const pts: [number, number][] = [[sx, sy], [x1, sy], [x1, cy], [x2, cy], [x2, ty], [tx, ty]];
  return finish(pts);

  function finish(points: [number, number][]) {
    const clean: [number, number][] = [];
    for (const p of points) {
      const last = clean[clean.length - 1];
      if (!last || !same(last, p)) clean.push(p);
    }
    let best = 0;
    let at = 0;
    for (let i = 0; i + 1 < clean.length; i++) {
      const len = Math.hypot(clean[i + 1][0] - clean[i][0], clean[i + 1][1] - clean[i][1]);
      if (len > best) {
        best = len;
        at = i;
      }
    }
    return {
      points: clean,
      labelX: (clean[at][0] + clean[at + 1][0]) / 2,
      labelY: (clean[at][1] + clean[at + 1][1]) / 2,
    };
  }
}

/** The geometry of one wire: its anchor points and the path between them. */
export function edgeGeometry(
  edge: { source: string; target: string },
  ports: Record<string, { out: { x: number; y: number }[]; in: { x: number; y: number }[] }> | undefined,
  nodes: Record<string, Box>,
): { d: string; sx: number; sy: number; tx: number; ty: number; labelX: number; labelY: number } {
  const a = nodes[edge.source];
  const b = nodes[edge.target];
  const out = ports?.[edge.source]?.out ?? [];
  const inn = ports?.[edge.target]?.in ?? [];
  const pick = (list: { x: number; y: number }[], near: number, fallback: { x: number; y: number }) =>
    list.length === 0
      ? fallback
      : list.length === 1
        ? list[0]
        : list.reduce((best, p) => (Math.abs(p.y - near) < Math.abs(best.y - near) ? p : best), list[0]);
  const start = pick(out, b ? b.y + b.h / 2 : 0, a ? { x: a.x + a.w, y: a.y + a.h / 2 } : { x: 0, y: 0 });
  const end = pick(inn, a ? a.y + a.h / 2 : 0, b ? { x: b.x, y: b.y + b.h / 2 } : { x: 0, y: 0 });
  const routed = routeEdge(edge.source, edge.target, start.x, start.y, end.x, end.y, nodes);
  return { d: orthPath(routed.points), sx: start.x, sy: start.y, tx: end.x, ty: end.y, labelX: routed.labelX, labelY: routed.labelY };
}

/* ── the chain highlight (a selection keeps the whole upstream + downstream lit, the rest fades) ── */

const chainCache = new WeakMap<object, Map<string, { up: Set<string>; down: Set<string> }>>();

/** Everything behind `id` (`up`) and everything waiting on it (`down`), transitively over the plan's wires. */
export function chainOf(plan: Plan, id: string): { up: Set<string>; down: Set<string> } {
  let perPlan = chainCache.get(plan);
  if (!perPlan) {
    perPlan = new Map();
    chainCache.set(plan, perPlan);
  }
  const hit = perPlan.get(id);
  if (hit) return hit;
  const depsOf = new Map<string, Set<string>>();
  const dependents = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!depsOf.has(a)) depsOf.set(a, new Set());
    if (!dependents.has(b)) dependents.set(b, new Set());
    depsOf.get(a)!.add(b);
    dependents.get(b)!.add(a);
  };
  for (const w of wiresOf(plan)) link(w.from, w.to);
  const walk = (from: string, next: (x: string) => Iterable<string>) => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const n of next(cur)) {
        if (!seen.has(n)) {
          seen.add(n);
          stack.push(n);
        }
      }
    }
    return seen;
  };
  /* up = what this task depends on (walk the wires backwards), down = what waits on it (walk forwards).
     The two must not be swapped: litEdgeIds names the DIRECT wires of the task against exactly these two sets,
     and a swap leaves every direct wire of the focused card dim while lighting the rest of the chain. */
  const made = { up: walk(id, (x) => dependents.get(x) ?? []), down: walk(id, (x) => depsOf.get(x) ?? []) };
  perPlan.set(id, made);
  return made;
}

/** The chain's cards: the task, everything behind it, everything waiting on it. */
export function chainIds(plan: Plan, id: string): Set<string> {
  const { up, down } = chainOf(plan, id);
  return new Set([id, ...up, ...down]);
}

/**
 * The chain's wires, in the mock's sense (plan-mock.js litEdges): out of the task into its downstream, into the
 * task from its upstream, and the wires wholly inside either side. Edge ids in the `from->to` shape toFlow uses.
 */
export function litEdgeIds(plan: Plan, id: string): Set<string> {
  const { up, down } = chainOf(plan, id);
  const lit = new Set<string>();
  for (const w of wiresOf(plan)) {
    const inUp = up.has(w.from) && up.has(w.to);
    const inDown = down.has(w.from) && down.has(w.to);
    if ((w.from === id && down.has(w.to)) || (w.to === id && up.has(w.from)) || inUp || inDown) {
      lit.add(`${w.from}->${w.to}`);
    }
  }
  return lit;
}
