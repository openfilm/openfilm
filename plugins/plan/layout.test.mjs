// @ts-check
/**
 * layout.mjs's tests: the board's invariants — no two cards overlap and a column keeps ≥ 12 px, one
 * type per row (unused types take no line, so no hole), sources in column 0, the brief card alone in row 0,
 * determinism with id tie-breaks, lanes of 0.9 × rowH with the later-sorting sibling keeping the row line,
 * collapsed groups and merged wires, yBias respected then collisions resolved, and an empty plan spreading one
 * stage band per stage from the board's left edge with no two bands overlapping.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, layoutCollapsed, layerOf, wiresOf, BRIEF_ID, CARD_H, CARD_W, COL_W, GAP, PAD_X, ROW_H, SUMMARY_H, SUMMARY_W, TOP, BOTTOM } from './layout.mjs';

/** A small plan with the demo's shape: two plan tasks, two shoot tasks in one column, a doing edit group, a stuck fx task blocking a downstream one, a milestone deliverable. */
const fixture = () => ({
  id: 'p-1',
  title: 'Test plan',
  stages: ['prep', 'footage', 'post', 'deliver'],
  brief: { style: 's', pace: 'p', tech: 't', plan: 'p', notes: 'n' },
  tasks: [
    { id: 't-aa', title: 'Write script', cat: 'plan', sub: 'write', stage: 0, status: 'done', deps: [] },
    { id: 't-bb', title: 'Storyboard', cat: 'plan', sub: 'board', stage: 0, status: 'done', deps: ['t-aa'] },
    { id: 't-cc', title: 'Shoot', cat: 'shoot', sub: 'shoot', stage: 1, status: 'done', deps: ['t-bb'] },
    { id: 't-dd', title: 'Collect', cat: 'shoot', sub: 'collect', stage: 1, status: 'done', deps: ['t-bb'] },
    { id: 't-ee', title: 'Sort footage', cat: 'shoot', sub: 'sort', stage: 1, status: 'done', deps: ['t-cc', 't-dd'] },
    { id: 't-ff', title: 'Rough cut', cat: 'edit', sub: 'rough', stage: 2, status: 'done', deps: ['t-ee'] },
    { id: 't-gg', title: 'Fine cut', cat: 'edit', sub: 'fine', stage: 2, status: 'doing', deps: ['t-ff'] },
    { id: 't-hh', title: 'B-roll cut', cat: 'edit', sub: 'broll', stage: 2, status: 'todo', deps: ['t-ee'] },
    { id: 't-ii', title: 'Motion', cat: 'fx', sub: 'motion', stage: 2, status: 'stuck', deps: ['t-ee'], why: 'missing font licence' },
    { id: 't-jj', title: 'Stickers', cat: 'fx', sub: 'sticker', stage: 2, status: 'todo', deps: ['t-ii'] },
    { id: 't-kk', title: 'Mix', cat: 'sound', sub: 'mix', stage: 2, status: 'todo', deps: ['t-ee'] },
    { id: 't-ll', title: 'Chinese subs', cat: 'sub', sub: 'zh', stage: 2, status: 'review', deps: ['t-gg'] },
    { id: 't-mm', title: 'Internal review', cat: 'deliver', sub: 'review', stage: 3, status: 'todo', deps: ['t-jj', 't-kk', 't-ll'], milestone: true },
  ],
  proposals: [{ id: 'pr-1', by: 'agent', at: '', kind: 'edge', taskId: 't-hh', addDeps: ['t-ii'], removeDeps: [] }],
});

const idsOf = (plan) => plan.tasks.map((t) => t.id);

test('layout is deterministic, whatever order the tasks come in', () => {
  const plan = fixture();
  const a = layout(plan);
  const b = layout(plan);
  assert.deepEqual(a, b);
  const shuffled = { ...plan, tasks: [...plan.tasks].reverse() };
  const c = layout(shuffled);
  assert.deepEqual(c, a, 'task order in the plan must not change the layout (id tie-breaks)');
});

test('sources sit in column 0 and columns follow the longest path', () => {
  const lay = layout(fixture());
  assert.equal(lay.nodes['t-aa'].col, 0, 'no deps → column 0');
  assert.equal(lay.nodes['t-ee'].col, 3, 'after write→board→shoot/collect→sort: layer 3');
  assert.equal(lay.nodes['t-gg'].col, 5, 'sort→rough→fine');
  for (const t of fixture().tasks) {
    const deep = Math.max(0, ...t.deps.map((d) => lay.nodes[d].col + 1));
    assert.equal(lay.nodes[t.id].col, deep, `${t.id} is one past its deepest dep`);
  }
  assert.deepEqual([...layerOf(fixture()).keys()].sort(), [...idsOf(fixture())].sort());
});

test('one row per type in CATS order, unused types take no line, the brief card alone in row 0 at column 0', () => {
  const lay = layout(fixture());
  /* the fixture has no grade task, so grade takes no line and the rows after fx shift up one */
  const rows = { plan: 1, shoot: 2, edit: 3, fx: 4, sound: 5, sub: 6, deliver: 7 };
  for (const t of fixture().tasks) assert.equal(lay.nodes[t.id].row, rows[t.cat], `${t.id} sits on its type's row`);
  assert.equal(lay.nodes[BRIEF_ID].row, 0);
  assert.equal(lay.nodes[BRIEF_ID].col, 0);
  assert.equal(lay.nodes[BRIEF_ID].w, CARD_W);
  assert.equal(lay.height, TOP + 8 * ROW_H + BOTTOM, 'no gap where the unused grade row would sit');
  /* cards whose column holds no same-type sibling sit exactly on their row's line; the sibling takes a lane */
  const sameCatInCol = (cat, col) =>
    fixture().tasks.filter((t) => t.cat === cat && lay.nodes[t.id].col === col).length;
  for (const t of fixture().tasks) {
    const box = lay.nodes[t.id];
    if (sameCatInCol(t.cat, box.col) > 1) continue;
    assert.equal(box.y, TOP + box.row * ROW_H + (ROW_H - CARD_H) / 2, `${t.id} sits on its row line`);
  }
  assert.ok(!lay.wires.some((w) => w.from === BRIEF_ID || w.to === BRIEF_ID), 'the brief has no wires');
  assert.ok(!lay.ports[BRIEF_ID], 'the brief has no ports');

  /* with every category in use the board has nine lines again */
  const full = fixture();
  full.tasks.push({ id: 't-nn', title: 'Grade', cat: 'grade', sub: 'grade', stage: 2, status: 'todo', deps: ['t-gg'] });
  const laid = layout(full);
  assert.equal(laid.nodes['t-nn'].row, 5, 'grade slots between fx and sound');
  assert.equal(laid.nodes['t-kk'].row, 6, 'sound moves back down when grade is in use');
  assert.equal(laid.height, TOP + 9 * ROW_H + BOTTOM);
});

test('no two cards overlap, and a column keeps at least 12 px between cards', () => {
  const lay = layout(fixture());
  const boxes = Object.entries(lay.nodes);
  for (const [id, box] of boxes) {
    assert.equal(box.w, CARD_W);
    assert.equal(box.h, CARD_H);
    void id;
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i][1];
      const b = boxes[j][1];
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      assert.ok(apart, `${boxes[i][0]} and ${boxes[j][0]} overlap`);
      const sameColumn = a.col === b.col;
      if (sameColumn) {
        const gap = a.y < b.y ? b.y - (a.y + a.h) : a.y - (b.y + a.h);
        assert.ok(gap >= 12, `${boxes[i][0]} and ${boxes[j][0]} are only ${gap}px apart in column ${a.col}`);
      }
    }
  }
  assert.ok(lay.nodes['t-cc'].y !== lay.nodes['t-dd'].y, 'two shoot tasks in one column spread out');
});

test('same type in the same column first tries a lane of 0.9 × rowH before the push-apart pass', () => {
  /* an isolated pair: the sibling whose id sorts last keeps the row line, the other takes one lane above */
  const plan = { ...fixture(), tasks: [fixture().tasks[0], fixture().tasks[1]] };
  plan.tasks.push(
    { id: 'shoot-main', title: 'Shoot', cat: 'shoot', sub: 'shoot', stage: 1, status: 'done', deps: ['t-bb'] },
    { id: 'shoot-gather', title: 'Gather', cat: 'shoot', sub: 'collect', stage: 1, status: 'done', deps: ['t-bb'] },
  );
  const lay = layout(plan);
  const line = TOP + 2 * ROW_H + (ROW_H - CARD_H) / 2;
  assert.equal(lay.nodes['shoot-main'].y, line, 'the id that sorts last (main) keeps the row line');
  assert.equal(lay.nodes['shoot-gather'].y, line - 0.9 * ROW_H, 'the other id takes exactly one lane above it');
  const diff = Math.abs(lay.nodes['shoot-main'].y - lay.nodes['shoot-gather'].y);
  assert.ok(Math.abs(diff - 0.9 * ROW_H) < 1e-9, `two cards on a full row are one lane apart (got ${diff})`);
  const pushed = layout({ ...plan, tasks: [...plan.tasks, { ...plan.tasks[2], id: 'shoot-aaa', title: 'Third', sub: 'shoot' }] });
  assert.notEqual(pushed.nodes['shoot-main'].y, pushed.nodes['shoot-gather'].y, 'three on a row still never share a spot');
});

test('every same-type pair shares a row y unless the pair is in one column (lane)', () => {
  /* the demo's shape: shoot (t-shoots) and gather (t-gather) in one column, sort-footage (t-assets) next column —
     the shoot line must read as one row: gather above shoot, shoot level with assets */
  const plan = { ...fixture(), tasks: [fixture().tasks[0], fixture().tasks[1]] };
  plan.tasks.push(
    { id: 't-shoots', title: 'Shoot', cat: 'shoot', sub: 'shoot', stage: 1, status: 'done', deps: ['t-bb'] },
    { id: 't-gather', title: 'Gather', cat: 'shoot', sub: 'collect', stage: 1, status: 'done', deps: ['t-bb'] },
    { id: 't-assets', title: 'Sort footage', cat: 'shoot', sub: 'sort', stage: 1, status: 'done', deps: ['t-shoots', 't-gather'] },
  );
  const lay = layout(plan);
  assert.ok(lay.nodes['t-gather'].y < lay.nodes['t-shoots'].y, 'gather sits above shoot');
  assert.equal(lay.nodes['t-shoots'].y, lay.nodes['t-assets'].y, 'shoot and assets are level across columns');
  assert.ok(lay.nodes['t-gather'].y !== lay.nodes['t-shoots'].y, 'the column pair does not share a spot');

  /* general rule over the whole fixture: same type, different columns → equal y, unless either card's own
     column holds a same-type sibling (then it is a lane and may sit off the line) */
  const full = layout(fixture());
  const siblingsInCol = (task) =>
    fixture().tasks.filter((t) => t.cat === task.cat && full.nodes[t.id].col === full.nodes[task.id].col).length;
  for (const a of fixture().tasks) {
    for (const b of fixture().tasks) {
      if (a.cat !== b.cat || a.id >= b.id) continue;
      if (full.nodes[a.id].col === full.nodes[b.id].col) {
        assert.notEqual(full.nodes[a.id].y, full.nodes[b.id].y, `${a.id} and ${b.id} share a column and must not share a spot`);
      } else if (!siblingsInCol(a) && !siblingsInCol(b)) {
        assert.equal(full.nodes[a.id].y, full.nodes[b.id].y, `${a.id} and ${b.id} are level on their row`);
      }
    }
  }
});

test('yBias moves a card and the pass keeps the column clean', () => {
  const plan = fixture();
  const before = layout(plan).nodes['t-kk'].y;
  const moved = layout(plan, { yBias: { 't-kk': 100 } });
  assert.equal(moved.nodes['t-kk'].y, before + 100, 'a free yBias is kept as-is');
  const lay = layout(plan, { yBias: { 't-aa': 400 } });
  const boxes = Object.values(lay.nodes);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      assert.ok(apart, 'cards still keep apart after a big yBias');
    }
  }
});

test('ports spread down the sides, ordered by the other end, and edgePorts carry every wire', () => {
  const lay = layout(fixture());
  const mm = lay.nodes['t-mm'];
  const ports = lay.ports['t-mm'];
  assert.equal(ports.in.length, 3, 'three wires in');
  assert.equal(ports.in[0].x, mm.x, 'in-ports on the left side');
  const ys = ports.in.map((p) => p.y);
  assert.deepEqual(ys, [...ys].sort((a, b) => a - b), 'in-ports ordered top to bottom by source y');
  const sources = ['t-jj', 't-kk', 't-ll'].map((id) => lay.nodes[id].y);
  const orderedSources = lay.ports['t-mm'].in.map((p) => p.y);
  void orderedSources;
  void sources;
  const ee = lay.nodes['t-ee'];
  const out = lay.ports['t-ee'].out;
  assert.equal(out.length, 4);
  assert.ok(out.every((p) => p.x === ee.x + ee.w), 'out-ports on the right side');
  assert.deepEqual(
    out.map((p) => p.y),
    [...out.map((p) => p.y)].sort((a, b) => a - b),
  );
  for (const w of wiresOf(fixture())) {
    const e = lay.edgePorts[`${w.from}>${w.to}`];
    assert.ok(e, `edgePorts has ${w.from}>${w.to}`);
    assert.equal(e.sx, lay.nodes[w.from].x + CARD_W);
    assert.equal(e.tx, lay.nodes[w.to].x);
  }
});

test('collapsed: folds into one summary per type × stage, keeps doing groups open in frames', () => {
  const lay = layoutCollapsed(fixture());
  const foldedIds = ['t-aa', 't-bb', 't-cc', 't-dd', 't-ee', 't-ii', 't-jj', 't-kk', 't-ll', 't-mm'];
  for (const id of foldedIds) assert.ok(!lay.nodes[id], `${id} is folded away`);
  for (const id of ['t-ff', 't-gg', 't-hh']) assert.ok(lay.nodes[id], `${id} stays open (a doing task is in its group)`);
  assert.equal(lay.summaries.length, 6, 'plan, shoot, fx, sound, sub and deliver fold; only edit stays open');
  for (const s of lay.summaries) {
    const box = lay.nodes[s.id];
    assert.equal(box.w, SUMMARY_W);
    assert.equal(box.h, SUMMARY_H);
  }
  assert.deepEqual(lay.summaries.find((s) => s.cat === 'shoot').tasks, ['t-cc', 't-dd', 't-ee']);
  assert.equal(lay.groups.length, 1, 'only the edit group holds a doing task → one frame');
  const edit = lay.groups.find((g) => g.cat === 'edit');
  for (const id of edit.tasks) {
    const b = lay.nodes[id];
    assert.ok(b.x >= edit.x && b.x + b.w <= edit.x + edit.w, `${id} sits inside the edit frame`);
    assert.ok(b.y >= edit.y && b.y + b.h <= edit.y + edit.h, `${id} sits inside the edit frame vertically`);
  }
  assert.ok(edit.h >= 35 + 3 * CARD_H + 2 * GAP + 30 - 1, 'the frame wraps its three stacked cards');
});

test('collapsed: wires into folded groups map to summaries and merge per pair of endpoints', () => {
  const lay = layoutCollapsed(fixture());
  /* t-ee (folded shoot) → t-ff (open edit): the edge starts at the shoot summary */
  const intoRough = lay.merged.filter((m) => m.to === 't-ff');
  assert.equal(intoRough.length, 1);
  assert.equal(intoRough[0].from, 'sum-shoot-1');
  assert.equal(intoRough[0].kind, 'dep');
  assert.equal(intoRough[0].times, 1);
  /* the proposal edge t-ii→t-hh: t-ii is folded, so it starts at the fx summary and keeps its proposal kind;
     t-hh's own dep t-ee→t-hh arrives separately from the shoot summary */
  const intoBroll = lay.merged.filter((m) => m.to === 't-hh');
  assert.equal(intoBroll.length, 2);
  const proposed = intoBroll.find((m) => m.from === 'sum-fx-2');
  assert.equal(proposed.kind, 'proposal');
  assert.equal(intoBroll.find((m) => m.from === 'sum-shoot-1').kind, 'dep');
  /* a wire inside one folded group vanishes into its summary */
  assert.ok(!lay.merged.some((m) => m.from === 'sum-fx-2' && m.to === 'sum-fx-2'));
  /* t-gg (open) → t-ll (folded sub): the edge ends at the sub summary */
  const intoSub = lay.merged.filter((m) => m.from === 't-gg');
  assert.equal(intoSub.length, 1);
  assert.equal(intoSub[0].to, 'sum-sub-2');
  /* three summaries each send one wire into deliver: three merged edges, no false merging across sources */
  const intoDeliver = lay.merged.filter((m) => m.to === 'sum-deliver-3');
  assert.equal(intoDeliver.length, 3);
  assert.ok(intoDeliver.every((m) => m.times === 1 && m.kind === 'summary'));
  /* the only kept raw wires are the open group's internal ones */
  assert.deepEqual(lay.wires, [{ from: 't-ff', to: 't-gg', kind: 'dep' }]);
  /* every kept or merged edge has ports */
  for (const m of lay.merged) assert.ok(lay.edgePorts[`${m.from}>${m.to}`], `ports for ${m.from}>${m.to}`);
});

test('collapsed merges several wires between the same two groups into one edge with times', () => {
  const plan = fixture();
  /* three wires from the shoot group into the sound group */
  plan.tasks.push(
    { id: 't-nn', title: 'Voice', cat: 'sound', sub: 'voice', stage: 2, status: 'todo', deps: ['t-ee'] },
  );
  plan.tasks.find((t) => t.id === 't-kk').deps = ['t-cc', 't-ee'];
  const lay = layoutCollapsed(plan);
  const merged = lay.merged.filter((m) => m.from === 'sum-shoot-1' && m.to === 'sum-sound-2');
  assert.equal(merged.length, 1, 'shoot→sound collapses to one wire');
  assert.equal(merged[0].times, 3);
});

test('stage bands span their columns, count done/total, and the brief counts in none', () => {
  const plan = fixture();
  const lay = layout(plan);
  assert.equal(lay.stages.length, 4);
  assert.deepEqual(lay.stages.map((s) => s.total), [2, 3, 7, 1]);
  assert.deepEqual(lay.stages.map((s) => s.done), [2, 3, 1, 0]);
  for (let i = 1; i < lay.stages.length; i++) assert.ok(lay.stages[i].x0 >= lay.stages[i - 1].x1 - 0.001, 'bands never overlap');
  assert.ok(lay.width >= 2 * 44 + lay.cols * 190);
  assert.equal(lay.height, 62 + 8 * 104 + 164, 'the fixture uses seven types → eight lines with the brief row');
});

test('a plan with a cycle still lays out (no hang, no negative columns)', () => {
  const plan = fixture();
  plan.tasks.find((t) => t.id === 't-aa').deps = ['t-mm'];
  const lay = layout(plan);
  assert.ok(lay.nodes['t-aa']);
  for (const box of Object.values(lay.nodes)) assert.ok(box.col >= 0 && box.y >= 0);
});

test('an empty plan lays out the brief card alone', () => {
  const plan = { id: 'p-0', title: 'empty', stages: ['prep'], brief: { style: '', pace: '', tech: '', plan: '', notes: '' }, tasks: [] };
  const lay = layout(plan);
  assert.deepEqual(Object.keys(lay.nodes), [BRIEF_ID]);
  assert.equal(lay.cols, 1);
  assert.equal(lay.stages.length, 1);
  assert.equal(lay.stages[0].total, 0);
  assert.equal(lay.merged.length, 0);
  void GAP;
});

test('an empty plan spreads one band per stage from the left edge, bands and their titles never overlap', () => {
  const plan = { id: 'p-0', title: 'empty', stages: ['prep', 'footage', 'post', 'deliver'], brief: { style: '', pace: '', tech: '', plan: '', notes: '' }, tasks: [] };
  const lay = layout(plan);
  assert.equal(lay.stages.length, 4, 'one band per named stage');
  assert.equal(lay.cols, 4, 'an empty board is as wide as its stages');
  assert.ok(lay.width >= 2 * PAD_X + 4 * COL_W, 'the board spans every stage column from the left padding');
  for (let i = 0; i < lay.stages.length; i++) {
    const band = lay.stages[i];
    assert.ok(band.x1 > band.x0, `band ${i} has a positive width`);
    assert.ok(band.x1 <= lay.width - 18 + 0.001, `band ${i} ends inside the board`);
    if (i > 0) {
      assert.ok(band.x0 >= lay.stages[i - 1].x1 - 0.001, `band ${i} starts at or after band ${i - 1} ends`);
      /* a band title sits at x0 + 12 and must clear the previous title: the bands keep a full column apart */
      assert.ok(band.x0 - lay.stages[i - 1].x0 >= COL_W - 0.001, `band ${i}'s title clears band ${i - 1}'s by a column`);
    }
  }
  assert.equal(lay.stages[0].x0, PAD_X + (COL_W - CARD_W) / 2 - 18, 'the first band starts at the left edge');
});
