// @ts-check
/**
 * The plan board's layout engine: where every card sits, in plain pixels, from nothing but the plan. Pure and
 * browser-safe (imports nothing — the column layering is built in, and a `layers` option lets the caller hand a
 * `graph.layers(plan)` Map in instead; both are the same longest-path layering).
 *
 * Rules: column = longest-path layer (sources in column 0); row = task type in CATS order, with the
 * brief card alone in row 0 at column 0; a type the plan does not use takes no line (the board stays
 * dense instead of showing a hole); same type in the same column offsets sideways of its row by lanes of 0.9 × rowH —
 * the sibling whose id sorts last keeps the row line (e.g. a gather card above its shoot sibling), whatever order
 * the plan lists its tasks in; a top-down pass per column then
 * guarantees ≥ 12 px between cards; `yBias` (drag offsets) is added after, and the pass runs again. Ports: a
 * card's out-edges spread evenly down its right side ordered by target y, its in-edges down the left ordered by
 * source y, so parallel wires never bunch into one point.
 *
 * Collapsed view: tasks fold into one summary card per (type × stage), 200 × 112, on the type's row
 * at the group's mean column; groups holding a `doing` task stay open inside a dashed frame and their tasks stack
 * vertically in it; wires that survive (either end open) stay; the rest merge per pair of groups with a `times`
 * count.
 */

/** Card and board metrics; the board's natural size (the values the workbench's chrome is drawn against). */
export const COL_W = 190;
export const ROW_H = 104;
export const PAD_X = 44;
export const TOP = 62;
export const BOTTOM = 164;
export const CARD_W = 140;
export const CARD_H = 66;
/** The summary card of the collapsed view. */
export const SUMMARY_W = 200;
export const SUMMARY_H = 112;
/** Minimum breathing room between two cards of a column, and between a frame and its cards. */
export const GAP = 12;
/** A lane is this fraction of a row height, off the row's centre line. */
const LANE = 0.9;
/** The categories' order on the board, top to bottom (keep in sync with src/lib/cats.ts CATS). */
const CAT_ORDER = /** @type {Record<string, number>} */ ({
  plan: 1,
  shoot: 2,
  edit: 3,
  fx: 4,
  grade: 5,
  sound: 6,
  sub: 7,
  deliver: 8,
});
/** The id the brief card goes by on the board (it is not a task and has no id of its own). */
export const BRIEF_ID = 'brief';

/**
 * The fields of a task the layout reads. `Plan`/`Task` of src/lib/types.ts satisfy this shape — deliberately
 * without a string index signature, because a TS interface carries no implicit one and `Plan` would stop being
 * assignable to it. The exported functions still take `any` (they accept any plan-like object, however loose);
 * these two types only give the internals real fields to read.
 * @typedef {{ id?: string, cat?: string, stage?: number, status?: string, deps?: string[] }} TaskLike
 */
/** @typedef {{ tasks?: TaskLike[], stages?: string[], brief?: unknown, proposals?: { taskId?: string, addDeps?: string[] }[] }} PlanLike */

/** @typedef {{ x: number, y: number, w: number, h: number, col: number, row: number }} Box a card's rectangle and its column/row */
/** @typedef {{ out: { x: number, y: number }[], in: { x: number, y: number }[] }} Ports a card's wire ends, spread down its sides */
/** @typedef {{ sx: number, sy: number, tx: number, ty: number }} EdgeEnds the anchor points of one wire */
/** @typedef {{ from: string, to: string, kind: 'dep' | 'proposal' }} Wire a dependency or a proposed wire */
/** @typedef {{ from: string, to: string, kind: 'dep' | 'proposal' | 'summary', times: number }} MergedEdge a collapsed-view edge (wires merged per pair of endpoints) */
/** @typedef {{ cat: string, stage: number, x: number, y: number, w: number, h: number, tasks: string[] }} GroupFrame the dashed frame round a group that stays open */
/** @typedef {{ id: string, cat: string, stage: number, tasks: string[] }} SummaryCardInfo one folded group */
/** @typedef {{ name: string, x0: number, x1: number, done: number, total: number }} StageBand a stage band's span and counts (the brief card not counted) */
/** @typedef {Record<string, Box>} NodeMap */
/**
 * The whole layout.
 * @typedef {{
 *   nodes: NodeMap,
 *   cols: number,
 *   width: number,
 *   height: number,
 *   stages: StageBand[],
 *   ports: Record<string, Ports>,
 *   edgePorts: Record<string, EdgeEnds>,
 *   wires: Wire[],
 *   merged: MergedEdge[],
 *   groups: GroupFrame[],
 *   summaries: SummaryCardInfo[],
 * }} Layout
 */

/** Ids compare as strings, shortest first, so every order in here is deterministic. */
const byId = (/** @type {string} */ a, /** @type {string} */ b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The longest-path layering: sources at 0, one plus the deepest dep otherwise. Deterministic (ids break ties), and a
 * cycle cannot hang it — its members are layered after the acyclic part, ignoring the edges that close the loop
 * (`checkPlan` is what reports the cycle).
 * @param {any} plan
 * @returns {Map<string, number>}
 */
export function layerOf(plan) {
  const tasks = /** @type {TaskLike[]} */ (Array.isArray(plan?.tasks) ? plan.tasks : []);
  const byTask = /** @type {Map<string, TaskLike>} */ (new Map(tasks.map((t) => [String(t.id), t])));
  const ids = [...byTask.keys()].sort(byId);
  const known = new Set(ids);
  /** @type {Map<string, string[]>} */
  const depsOf = new Map();
  /** @type {Map<string, string[]>} */
  const dependents = new Map();
  for (const id of ids) {
    const deps = (byTask.get(id)?.deps ?? []).map(String).filter((d) => known.has(d) && d !== id);
    depsOf.set(id, deps);
    for (const d of deps) {
      if (!dependents.has(d)) dependents.set(d, []);
      dependents.get(d)?.push(id);
    }
  }
  /** @type {Map<string, number>} */
  const layer = new Map(ids.map((id) => [id, 0]));
  const indeg = new Map(ids.map((id) => [id, depsOf.get(id)?.length ?? 0]));
  let ready = ids.filter((id) => indeg.get(id) === 0);
  const done = new Set(ready);
  while (ready.length) {
    /** @type {string[]} */
    const next = [];
    for (const id of ready) {
      for (const m of dependents.get(id) ?? []) {
        layer.set(m, Math.max(layer.get(m) ?? 0, (layer.get(id) ?? 0) + 1));
        indeg.set(m, (indeg.get(m) ?? 1) - 1);
        if (indeg.get(m) === 0) next.push(m);
      }
    }
    ready = [...new Set(next)].sort(byId);
    for (const id of ready) done.add(id);
  }
  /* cycle members: layer them after what is acyclic, ignoring edges that close the loop */
  for (let pass = 0; pass < ids.length; pass++) {
    const left = ids.filter((id) => !done.has(id));
    if (!left.length) break;
    let moved = false;
    for (const id of left) {
      const open = (depsOf.get(id) ?? []).filter((d) => !done.has(d) && d !== id);
      if (open.length) continue;
      layer.set(id, Math.max(0, ...(depsOf.get(id) ?? []).map((d) => (layer.get(d) ?? -1) + 1)));
      done.add(id);
      moved = true;
    }
    if (!moved) break;
  }
  return layer;
}

/**
 * The wires the board draws from a plan: every dependency, plus the wires an open proposal would add (kind
 * `proposal`). Sorted, deduped, deterministic; both ends must be known tasks.
 * @param {any} plan
 * @returns {Wire[]}
 */
export function wiresOf(plan) {
  const tasks = /** @type {TaskLike[]} */ (Array.isArray(plan?.tasks) ? plan.tasks : []);
  const known = new Set(tasks.map((t) => String(t.id)));
  /** @type {Wire[]} */
  const wires = [];
  /** @type {Set<string>} */
  const seen = new Set();
  const push = (/** @type {string} */ from, /** @type {string} */ to, /** @type {Wire['kind']} */ kind) => {
    if (!known.has(from) || !known.has(to) || from === to) return;
    const key = `${from}>${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    wires.push({ from, to, kind });
  };
  for (const t of [...tasks].sort((a, b) => byId(String(a.id), String(b.id)))) {
    for (const d of Array.isArray(t.deps) ? t.deps : []) push(String(d), String(t.id), 'dep');
  }
  const proposals = /** @type {{ taskId?: string, addDeps?: string[] }[]} */ (Array.isArray(plan?.proposals) ? plan.proposals : []);
  for (const p of proposals) {
    for (const d of Array.isArray(p?.addDeps) ? p.addDeps : []) push(String(d), String(p.taskId), 'proposal');
  }
  wires.sort((a, b) => (a.from === b.from ? (a.to === b.to ? (a.kind < b.kind ? -1 : 1) : byId(a.to, b.to)) : byId(a.from, b.from)));
  return wires;
}

/**
 * Widen `layers` (a Map or a `(plan) => Map`) into a per-id Map, or fall back to this module's own layering.
 * @param {any} plan
 * @param {Map<string, number> | ((p: any) => Map<string, number>) | undefined} layers
 * @returns {Map<string, number>}
 */
function columnsOf(plan, layers) {
  const map = typeof layers === 'function' ? layers(plan) : layers instanceof Map ? layers : layerOf(plan);
  const out = /** @type {Map<string, number>} */ (new Map());
  for (const t of Array.isArray(plan?.tasks) ? /** @type {TaskLike[]} */ (plan.tasks) : []) {
    const n = map.get(String(t.id));
    out.set(String(t.id), typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);
  }
  return out;
}

const cardX = (/** @type {number} */ col) => PAD_X + col * COL_W + (COL_W - CARD_W) / 2;
const cardY = (/** @type {number} */ row) => TOP + row * ROW_H + (ROW_H - CARD_H) / 2;
const colCenter = (/** @type {number} */ col) => PAD_X + col * COL_W + COL_W / 2;

/**
 * The rows a plan's board uses: the brief card's own (0) plus one line per category the tasks actually use, in
 * CATS order. An unused category leaves no gap, so a board like the demo's (no grade task) keeps the mock's
 * density instead of a hole where the empty row would sit. An unknown category falls back to the plan line.
 * @param {TaskLike[]} tasks
 * @returns {{ rowOf: (cat: string | undefined) => number, rows: number }}
 */
function rowsOf(tasks) {
  const used = new Set();
  for (const t of tasks) {
    const c = String(t.cat ?? '');
    if (CAT_ORDER[c] != null) used.add(c);
  }
  const cats = [...used].sort((a, b) => CAT_ORDER[a] - CAT_ORDER[b]);
  const byCat = new Map(cats.map((c, i) => [c, i + 1]));
  const rowOf = (/** @type {string | undefined} */ cat) => {
    const hit = byCat.get(String(cat ?? ''));
    return hit ?? byCat.get('plan') ?? 1;
  };
  return { rowOf, rows: cats.length + 1 };
}

/**
 * Push the cards of every column apart, top to bottom, so neighbours keep `GAP` pixels (the anti-overlap pass).
 * @param {NodeMap} nodes
 * @returns {void} mutates `nodes`
 */
function separate(nodes) {
  /** @type {Map<number, { id: string, box: Box }[]>} */
  const cols = new Map();
  for (const id of Object.keys(nodes).sort(byId)) {
    const box = nodes[id];
    if (!cols.has(box.col)) cols.set(box.col, []);
    cols.get(box.col)?.push({ id, box });
  }
  for (const entries of cols.values()) {
    entries.sort((a, b) => (a.box.y === b.box.y ? byId(a.id, b.id) : a.box.y - b.box.y));
    for (let i = 1; i < entries.length; i++) {
      const prev = entries[i - 1].box;
      const box = entries[i].box;
      if (box.y < prev.y + prev.h + GAP) box.y = prev.y + prev.h + GAP;
    }
  }
}

/**
 * The wire ends: a card's out-edges spread evenly down its right side ordered by target y, its in-edges down the
 * left ordered by source y (single wire at the middle, two at thirds, …). Fills `ports` and `edgePorts`.
 * @param {NodeMap} nodes
 * @param {{ from: string, to: string }[]} edges
 * @returns {{ ports: Record<string, Ports>, edgePorts: Record<string, EdgeEnds> }}
 */
function makePorts(nodes, edges) {
  /** @type {Record<string, { out: string[], in: string[] }>} */
  const ends = {};
  for (const e of edges) {
    if (!nodes[e.from] || !nodes[e.to]) continue;
    (ends[e.from] ??= { out: [], in: [] }).out.push(e.to);
    (ends[e.to] ??= { out: [], in: [] }).in.push(e.from);
  }
  /** @type {Record<string, Ports>} */
  const ports = {};
  /** @type {Record<string, EdgeEnds>} */
  const edgePorts = {};
  const sideY = (/** @type {string} */ id, /** @type {string[]} */ others, /** @type {'out' | 'in'} */ side) => {
    const box = nodes[id];
    others.sort((/** @type {string} */ a, /** @type {string} */ b) => (nodes[a].y === nodes[b].y ? byId(a, b) : nodes[a].y - nodes[b].y));
    return others.map((_other, i) => ({
      x: side === 'out' ? box.x + box.w : box.x,
      y: box.y + box.h * (others.length === 1 ? 0.5 : (i + 1) / (others.length + 1)),
    }));
  };
  for (const id of Object.keys(ends).sort(byId)) {
    const out = sideY(id, ends[id].out, 'out');
    const inn = sideY(id, ends[id].in, 'in');
    ports[id] = { out, in: inn };
  }
  for (const e of edges) {
    if (!nodes[e.from] || !nodes[e.to]) continue;
    const fi = ends[e.from].out.indexOf(e.to);
    const ti = ends[e.to].in.indexOf(e.from);
    const sourcePort = ports[e.from].out[fi];
    const targetPort = ports[e.to].in[ti];
    if (!sourcePort || !targetPort) continue;
    edgePorts[`${e.from}>${e.to}`] = { sx: sourcePort.x, sy: sourcePort.y, tx: targetPort.x, ty: targetPort.y };
  }
  return { ports, edgePorts };
}

/**
 * Lay a plan out. `opts.layers` may hand in a `graph.layers(plan)` Map (or the function itself); without it the
 * built-in same-definition layering is used. `opts.now` is accepted for callers that pass a clock to every pure
 * module; the layout does not read the clock.
 * @param {any} plan
 * @param {{ collapsed?: boolean, yBias?: Record<string, number>, now?: Date | number, layers?: Map<string, number> | ((p: any) => Map<string, number>) }} [opts]
 * @returns {Layout}
 */
export function layout(plan, { collapsed = false, yBias = {}, now, layers } = {}) {
  void now;
  const tasks = /** @type {TaskLike[]} */ (Array.isArray(plan?.tasks) ? plan.tasks : []);
  const col = columnsOf(plan, layers);
  const { rowOf, rows } = rowsOf(tasks);
  /** @type {NodeMap} */
  const nodes = {};
  if (plan?.brief) nodes[BRIEF_ID] = { x: cardX(0), y: cardY(0), w: CARD_W, h: CARD_H, col: 0, row: 0 };

  /** @type {SummaryCardInfo[]} */
  const summaries = [];
  /** @type {GroupFrame[]} */
  const groups = [];
  /** @type {Map<string, string>} task id → its summary's id, when the task is folded */
  const folded = new Map();
  const wires = wiresOf(plan);

  if (!collapsed) {
    /** @type {Record<string, number>} */
    const seen = {};
    /* ids run descending here: the sibling whose id sorts last keeps the row line, the earlier ids take the
       lanes above it (a gather card above its shoot sibling, a fine-cut card above its rough-cut one) */
    for (const t of [...tasks].sort((a, b) => byId(String(b.id), String(a.id)))) {
      const row = rowOf(t.cat);
      const c = col.get(String(t.id)) ?? 0;
      let y = cardY(row);
      const key = `${row}:${c}`;
      seen[key] = (seen[key] ?? 0) + 1;
      const k = seen[key];
      if (k > 1) y += (k % 2 === 0 ? -1 : 1) * ROW_H * LANE * Math.ceil((k - 1) / 2);
      nodes[String(t.id)] = { x: cardX(c), y, w: CARD_W, h: CARD_H, col: c, row };
    }
  } else {
    /* collapsed: fold by (type × stage); a group with a doing task stays open, its tasks stacked in a frame */
    /** @type {Map<string, TaskLike[]>} */
    const byGroup = new Map();
    for (const t of tasks) {
      const key = `${String(t.cat)}|${Number(t.stage) || 0}`;
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key)?.push(t);
    }
    const keys = [...byGroup.keys()].sort((a, b) => {
      const [ca, sa] = a.split('|');
      const [cb, sb] = b.split('|');
      return rowOf(ca) - rowOf(cb) || Number(sa) - Number(sb) || byId(a, b);
    });
    for (const key of keys) {
      const [cat, stageStr] = key.split('|');
      const stage = Number(stageStr);
      const row = rowOf(cat);
      const members = byGroup.get(key)?.sort((a, b) => byId(String(a.id), String(b.id))) ?? [];
      const ids = members.map((t) => String(t.id));
      if (members.some((t) => t.status === 'doing')) {
        /* stays open: tasks stack vertically at the group's mean column; the frame wraps wherever they land */
        const meanCol = Math.round(members.reduce((sum, t) => sum + (col.get(String(t.id)) ?? 0), 0) / members.length);
        members.forEach((t, i) => {
          nodes[String(t.id)] = { x: colCenter(meanCol) - SUMMARY_W / 2 + 25, y: cardY(row) + i * (CARD_H + GAP), w: CARD_W, h: CARD_H, col: meanCol, row };
        });
        groups.push({ cat, stage, x: 0, y: 0, w: 0, h: 0, tasks: ids });
      } else {
        const id = `sum-${cat}-${stage}`;
        const meanCol = Math.round(members.reduce((sum, t) => sum + (col.get(String(t.id)) ?? 0), 0) / members.length);
        nodes[id] = { x: colCenter(meanCol) - SUMMARY_W / 2, y: TOP + row * ROW_H + (ROW_H - SUMMARY_H) / 2, w: SUMMARY_W, h: SUMMARY_H, col: meanCol, row };
        summaries.push({ id, cat, stage, tasks: ids });
        for (const tid of ids) folded.set(tid, id);
      }
    }
  }

  separate(nodes);
  for (const [id, bias] of Object.entries(yBias ?? {})) {
    if (nodes[id] && Number.isFinite(bias)) nodes[id].y += bias;
  }
  separate(nodes);

  /* frames wrap the final boxes of the tasks that stayed open */
  for (const g of groups) {
    const boxes = g.tasks.map((id) => nodes[id]).filter(Boolean);
    const x0 = Math.min(...boxes.map((b) => b.x));
    const y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.w));
    const y1 = Math.max(...boxes.map((b) => b.y + b.h));
    g.x = x0 - 24;
    g.y = y0 - 34;
    g.w = x1 - x0 + 48;
    g.h = y1 - y0 + 64;
  }

  /* edges: open-view wires, or the collapsed view's mix of kept wires and merged ones */
  /** @type {Wire[]} */
  let edges = wires;
  /** @type {MergedEdge[]} */
  let merged = [];
  if (collapsed) {
    const open = (/** @type {string} */ id) => !folded.has(id);
    edges = wires.filter((w) => open(w.from) && open(w.to));
    /** @type {Map<string, MergedEdge>} */
    const agg = new Map();
    for (const w of wires) {
      if (open(w.from) && open(w.to)) continue;
      const from = folded.get(w.from) ?? w.from;
      const to = folded.get(w.to) ?? w.to;
      if (from === to) continue; /* a wire inside one folded group is inside its summary card */
      const key = `${from}>${to}`;
      const kind = folded.has(w.from) && folded.has(w.to) ? 'summary' : w.kind;
      const hit = agg.get(key);
      if (hit) hit.times += 1;
      else agg.set(key, { from, to, kind, times: 1 });
    }
    merged = [...agg.values()].sort((a, b) => (a.from === b.from ? byId(a.to, b.to) : byId(a.from, b.from)));
  }

  const { ports, edgePorts } = makePorts(nodes, [...edges, ...merged]);

  /* stage count first: an empty plan needs it for its width, so the bands spread from the left edge */
  const stageNames = /** @type {string[]} */ (Array.isArray(plan?.stages) ? plan.stages.map(String) : []);
  let maxStage = 0;
  for (const t of tasks) maxStage = Math.max(maxStage, Number(t.stage) || 0);
  const stageCount = Math.max(stageNames.length, maxStage + 1, 1);

  /* board bounds: columns seen anywhere (folded tasks' natural columns included), so both views share one width;
     with no tasks at all the board is as wide as the stages, one column each */
  let maxCol = 0;
  for (const c of col.values()) maxCol = Math.max(maxCol, c);
  for (const box of Object.values(nodes)) maxCol = Math.max(maxCol, box.col);
  const cols = Math.max(1, maxCol + 1, tasks.length === 0 ? stageCount : 1);
  const width = 2 * PAD_X + cols * COL_W;

  /* stage bands over the natural columns of every task of the stage (the brief card is not a task) */
  /** @type {StageBand[]} */
  const stages = [];
  for (let s = 0; s < stageCount; s++) {
    const members = tasks.filter((t) => (Number(t.stage) || 0) === s);
    const colsHere = members.map((t) => col.get(String(t.id)) ?? 0);
    const band = {
      name: stageNames[s] ?? '',
      x0: colsHere.length ? cardX(Math.min(...colsHere)) - 18 : -1,
      x1: colsHere.length ? PAD_X + (Math.max(...colsHere) + 1) * COL_W - (COL_W - CARD_W) / 2 + 18 : -1,
      done: members.filter((t) => t.status === 'done').length,
      total: members.length,
    };
    stages.push(band);
  }
  if (tasks.length === 0) {
    /* an empty plan: every stage takes exactly one column, starting at the board's left edge */
    for (let s = 0; s < stages.length; s++) {
      stages[s].x0 = cardX(s) - 18;
      stages[s].x1 = s + 1 < stages.length ? cardX(s + 1) - 18 : width - 18;
    }
  } else {
    for (let i = 0; i < stages.length; i++) {
      if (stages[i].x0 >= 0) continue;
      const prev = stages[i - 1];
      const next = stages.slice(i + 1).find((b) => b.x0 >= 0);
      stages[i].x0 = prev ? prev.x1 : cardX(0) - 18;
      stages[i].x1 = next ? next.x0 : width - 18;
    }
  }

  return { nodes, cols, width, height: TOP + rows * ROW_H + BOTTOM, stages, ports, edgePorts, wires: collapsed ? edges : wires, merged, groups, summaries };
}

/**
 * `layoutCollapsed(plan, opts)` = `layout(plan, { …opts, collapsed: true })` (the collapsed view's entry point).
 * @param {any} plan
 * @param {{ collapsed?: boolean, yBias?: Record<string, number>, now?: Date | number, layers?: Map<string, number> | ((p: any) => Map<string, number>) }} [opts]
 * @returns {Layout}
 */
export function layoutCollapsed(plan, opts = {}) {
  return layout(plan, { ...opts, collapsed: true });
}
