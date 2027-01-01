import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTabs, projectGone } from './tabs.mjs';

const ids = () => { let n = 0; return () => `t${++n}`; };

test('a tab per project, new ones beside the one in front, a project already open brought to the front instead', () => {
  const tabs = createTabs({ newId: ids() });
  assert.deepEqual(tabs.list(), [], 'none until a project is picked');
  const a = tabs.open({ projectId: 'A', title: 'Launch' });
  tabs.open({ projectId: 'B' });
  assert.deepEqual(tabs.list().map((t) => [t.projectId, t.active]), [['A', false], ['B', true]]);
  assert.equal(tabs.open({ projectId: 'A' }).id, a.id, 'A is open already');
  assert.equal(tabs.activeId(), a.id);
  tabs.open({ projectId: 'C' });
  assert.deepEqual(tabs.list().map((t) => t.projectId), ['A', 'C', 'B'], 'right of the one in front');
  assert.equal(tabs.report(tabs.byProject('B').id, { title: 'Chapter 2' }), true);
  assert.equal(tabs.list().find((t) => t.projectId === 'B').title, 'Chapter 2');
});

test('sidebar cleanup confirms missing folders and keeps busy, active, restored and reopened tabs (#785)', async () => {
  const tabs = createTabs({ newId: ids() });
  const projects = ['present', 'missing', 'removed', 'back', 'reopened', 'working', 'asking', 'exporting', 'generating', 'detached', 'browser', 'active'];
  for (const projectId of projects) tabs.open({ projectId });
  const requested = new Set(projects);
  const listed = [{ id: 'present' }, { id: 'missing', missing: true }];
  const active = tabs.activeId();
  const inUse = new Set(['detached']);
  const protectedTab = tab => inUse.has(tab.projectId);
  assert.equal(await tabs.forgetGoneSidebarTabs(new Set(['present', 'detached']), listed, () => assert.fail('nothing missing'), protectedTab), false);
  await assert.rejects(tabs.forgetGoneSidebarTabs(requested, listed, async () => { throw new Error('Studio offline'); }, protectedTab), /offline/);
  assert.equal(tabs.list().length, projects.length);
  const changed = await tabs.forgetGoneSidebarTabs(requested, listed, async () => {
    inUse.add('browser');
    tabs.setAgents(['working'], ['asking']);
    tabs.report(tabs.byProject('exporting').id, { exporting: 0 });
    tabs.report(tabs.byProject('generating').id, { generating: true });
    tabs.close(tabs.byProject('reopened').id);
    tabs.reopen();
    tabs.activate(active);
    return [...listed, { id: 'back' }];
  }, protectedTab);
  assert.equal(changed, true);
  const gone = ['missing', 'removed'];
  assert.equal(tabs.activeId(), active);
  assert.deepEqual(tabs.list().map(t => t.projectId), projects.filter(id => !gone.includes(id)));
});

test('closing: the next to the right comes forward; the last closed leaves none; a closed one opens again', () => {
  const tabs = createTabs({ newId: ids() });
  const a = tabs.open({ projectId: 'A' }); const b = tabs.open({ projectId: 'B' }); const c = tabs.open({ projectId: 'C' });
  tabs.activate(b.id);
  assert.equal(tabs.close(b.id).id, c.id);
  assert.equal(tabs.close(c.id).id, a.id, 'none to the right: the left');
  assert.equal(tabs.close(a.id), null, 'none left');
  assert.equal(tabs.activeId(), null);
  assert.equal(tabs.reopen().projectId, 'A');
  assert.equal(tabs.reopen().projectId, 'C');
  assert.deepEqual(tabs.list().map((t) => t.projectId), ['A', 'C'], 'each back where it was');
  tabs.open({ projectId: 'B' });
  tabs.close(tabs.byProject('B').id);
  tabs.open({ projectId: 'B' });
  assert.equal(tabs.reopen()?.projectId, 'B', 'a closed project open again already: brought forward');
});

test('sidebar removals survive restart, while opening or reopening a project restores its row', () => {
  const tabs = createTabs({ newId: ids() });
  const a = tabs.open({ projectId: 'A' });
  const b = tabs.open({ projectId: 'B' });
  tabs.close(a.id);
  tabs.hideFromSidebar('C');
  assert.equal(tabs.activeId(), b.id);
  assert.deepEqual(tabs.offSidebar(), ['A', 'C']);

  const restored = createTabs({ saved: tabs.saved() });
  restored.close(restored.activeId(), { keepOnSidebar: true });
  assert.deepEqual(restored.offSidebar(), ['A', 'C'], 'startup leaves the sidebar alone');
  restored.open({ projectId: 'C' });
  assert.deepEqual(restored.offSidebar(), ['A']);
  restored.closeProjects(['A']);
  assert.deepEqual(restored.offSidebar(), [], 'a project gone from Projects needs no sidebar preference');

  assert.equal(tabs.reopen().projectId, 'A');
  assert.deepEqual(tabs.offSidebar(), ['C']);
});

test('saved and restored, moved; agents, exports and generations keep a page from being let go', () => {
  let t = 0;
  const tabs = createTabs({ newId: ids(), now: () => t });
  tabs.open({ projectId: 'A', title: 'One' }); tabs.open({ projectId: 'B', title: 'Two' }); tabs.open({ projectId: 'C' });
  tabs.move(tabs.byProject('B').id, 0);
  assert.deepEqual(tabs.saved(), { tabs: [{ projectId: 'B', title: 'Two' }, { projectId: 'A', title: 'One' }, { projectId: 'C', title: '' }], active: 2 });
  const again = createTabs({ newId: ids(), saved: { tabs: [{ projectId: 'B' }, { projectId: 'B' }, { projectId: null }, { projectId: 'C' }], active: 9 } });
  assert.deepEqual(again.list().map((x) => [x.projectId, x.active]), [['B', false], ['C', true]], 'a project twice: once; none without a project; the active index kept in range');
  t = 10 * 60_000;
  tabs.setAgents(['A']);
  tabs.report(tabs.byProject('B').id, { exporting: 0.4, exportStage: 'Muxing media' });
  assert.equal(tabs.list().find((x) => x.projectId === 'B').exportStage, 'Muxing media');
  assert.deepEqual(tabs.idle(5 * 60_000), [], 'A works, B exports, C is in front');
  tabs.setAgents([]);
  assert.deepEqual(tabs.idle(5 * 60_000), [tabs.byProject('A').id]);
  tabs.report(tabs.byProject('A').id, { generating: true });
  assert.deepEqual(tabs.idle(5 * 60_000), []);
  tabs.report(tabs.byProject('A').id, { generating: false });
  assert.deepEqual(tabs.idle(5 * 60_000), [tabs.byProject('A').id]);
  assert.equal(tabs.setAgents([], ['A']), true);
  assert.equal(tabs.list().find((x) => x.projectId === 'A').asking, true);
  tabs.report(tabs.byProject('B').id, { exporting: null });
  assert.equal(tabs.list().find((x) => x.projectId === 'B').exportStage, undefined);
});

test('the pages shown most lately behind the front are kept, however long ago', () => {
  let t = 0;
  const tabs = createTabs({ newId: ids(), now: () => t });
  for (const projectId of ['A', 'B', 'C', 'D']) { tabs.open({ projectId }); t += 1000; }
  tabs.activate(tabs.byProject('B').id);
  t += 1000;
  tabs.activate(tabs.byProject('D').id);
  t += 60 * 60_000;
  const id = (p) => tabs.byProject(p).id;
  assert.deepEqual(tabs.idle(30 * 60_000), [id('A'), id('B'), id('C')]);
  assert.deepEqual(tabs.idle(30 * 60_000, 2), [id('A')], 'B (shown last behind D) and C stay');
  assert.deepEqual(tabs.idle(30 * 60_000, 9), []);
});

test('projects gone take their tabs together: the one in front among them, none in front after, none kept to open again', () => {
  let n = 0;
  const tabs = createTabs({ newId: () => `t${++n}` });
  for (const projectId of ['a', 'b', 'c', 'd']) tabs.open({ projectId });
  tabs.activate(tabs.byProject('b').id);
  /* b in front, gone with c: the projects shown (none in front), never a neighbour's page brought forward */
  const { closed, front } = tabs.closeProjects(['b', 'c']);
  assert.deepEqual(closed.sort(), ['t2', 't3']);
  assert.equal(front, null);
  assert.equal(tabs.activeId(), null);
  assert.deepEqual(tabs.list().map((t) => t.projectId), ['a', 'd']);
  assert.ok(tabs.list().every((t) => !t.active));
  /* one behind gone: the one in front stays in front */
  tabs.activate(tabs.byProject('d').id);
  assert.equal(tabs.closeProjects(['a']).front.projectId, 'd');
  /* the last ones gone: none in front; nothing of theirs to open again, nor a tab of them closed before */
  tabs.open({ projectId: 'a' });
  tabs.close(tabs.byProject('a').id);
  assert.equal(tabs.closeProjects(['a', 'd']).front, null);
  assert.equal(tabs.list().length, 0);
  assert.equal(tabs.reopen(), null);
  /* the projects shown (none in front), one gone: still none in front */
  for (const projectId of ['x', 'y', 'z']) tabs.open({ projectId });
  tabs.activate(null);
  assert.equal(tabs.closeProjects(['y']).front, null);
  assert.equal(tabs.activeId(), null);
  /* a project with no tab changes nothing */
  tabs.activate(tabs.byProject('z').id);
  assert.deepEqual(tabs.closeProjects(['nope']).closed, []);
  assert.equal(tabs.get(tabs.activeId()).projectId, 'z');
});

test('projects deleted from the projects page: the front goes to the projects, not to the next project (#570)', () => {
  const tabs = createTabs({ newId: ids() });
  for (const projectId of ['a', 'b', 'c']) tabs.open({ projectId });
  tabs.activate(tabs.byProject('b').id);
  /* b's page shows the projects and b is deleted there: no tab comes forward */
  const { closed, front } = tabs.closeProjects(['b'], { toProjects: true });
  assert.deepEqual(closed, ['t2']);
  assert.equal(front, null);
  assert.equal(tabs.activeId(), null);
  assert.deepEqual(tabs.list().map((t) => [t.projectId, t.active]), [['a', false], ['c', false]]);
  /* a project whose tab is behind: the one in front stays */
  tabs.activate(tabs.byProject('a').id);
  assert.equal(tabs.closeProjects(['c'], { toProjects: true }).front.projectId, 'a');
});

test('a project is gone for its tab when it is off the list or its folder is; a file of it gone, it stays (#304)', () => {
  const projects = [
    { id: 'here', missing: false },
    /* an agent's tool that deletes a file and adds it whole a while later: Studio does not say the project missing */
    { id: 'rewriting', missing: false },
    { id: 'moved', missing: true, missingReason: 'folder' },
    { id: 'older', missing: true },
  ];
  assert.equal(projectGone(projects, 'rewriting'), false);
  assert.equal(projectGone(projects, 'here'), false);
  assert.equal(projectGone(projects, 'moved'), true);
  assert.equal(projectGone(projects, 'older'), true, 'missing for no reason said: its folder');
  assert.equal(projectGone(projects, 'deleted'), true, 'off the list');
  /* so a tab closes only for those */
  const tabs = createTabs({ newId: ids() });
  for (const p of projects) tabs.open({ projectId: p.id });
  tabs.open({ projectId: 'deleted' });
  tabs.closeProjects(tabs.list().map((t) => t.projectId).filter((id) => projectGone(projects, id)));
  assert.deepEqual(tabs.list().map((t) => t.projectId).sort(), ['here', 'rewriting']);
});

test('abandoning a never-presented tab restores sidebar and reopen state while preserving presented or busy tabs (#1015)', () => {
  const tabs = createTabs({ newId: ids() });
  const a = tabs.open({ projectId: 'A', title: 'Alpha' });
  assert.equal(tabs.markPresented(a.id), true);
  assert.equal(tabs.abandon(a.id), false, 'a tab shown once stays until explicitly closed');

  const b = tabs.open({ projectId: 'B', title: 'Beta' });
  tabs.activate(a.id);
  assert.equal(tabs.abandon(b.id), true);
  assert.deepEqual(tabs.list().map((t) => t.projectId), ['A']);
  assert.deepEqual(tabs.offSidebar(), [], 'abandoning a failed open does not hide the project from the sidebar');
  assert.equal(tabs.reopen(), null, 'an unshown tab does not enter reopen history');

  tabs.hideFromSidebar('C');
  assert.deepEqual(tabs.offSidebar(), ['C']);
  const c = tabs.open({ projectId: 'C' });
  assert.deepEqual(tabs.offSidebar(), []);
  assert.equal(tabs.abandon(c.id), true);
  assert.equal(tabs.activeId(), null);
  assert.deepEqual(tabs.offSidebar(), ['C'], 'prior off-sidebar choice is restored when initial open fails');

  tabs.open({ projectId: 'D', title: 'Delta' });
  tabs.markPresented(tabs.byProject('D').id);
  tabs.close(tabs.byProject('D').id, { keepOnSidebar: true });
  const reopened = tabs.reopen();
  assert.equal(reopened?.projectId, 'D');
  assert.equal(tabs.abandon(reopened.id), true);
  assert.equal(tabs.reopen()?.projectId, 'D', 'a failed reopen remains available to try again');

  const busy = tabs.open({ projectId: 'E' });
  tabs.setAgents(['E']);
  assert.equal(tabs.abandon(busy.id), false, 'an agent working in a tab prevents silent abandonment');
});
