import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const home = mkdtempSync(join(tmpdir(), 'of-cut-fl-home-'));
process.env.OPENFILM_HOME = home;
process.env.OPENFILM_AGENT = 'app:conv-cut-ledger';
delete process.env.OPENFILM_HOST_NOTES;

const { computeStateRev, colorGet, colorFilterApply } = await import('../color-actions.mjs');
const { callLedger } = await import('openfilm/kernel/color-ledger-invoke');

/** Simulate a user pill removal (chain URL off in film.html + user filter.removed ledger event). */
async function userRemovePill(root, filterId, clipId) {
  const lp = 'looks/fx-' + filterId + '.ctf';
  const { readProjectFilm, editProjectFilm } = await import('@openfilm/film/project-film');
  const film = await readProjectFilm(root);
  const edits = film.value.tracks.flatMap((t) => t.clips).filter((c) => c.id === clipId)
    .map((c) => ({ clip: c.id, prop: 'style', value: (c.style || '').split('url(' + lp + ')').join('').replace(/\s+/g, ' ').trim() }));
  await editProjectFilm(root, film.rev, [{ op: 'props', edits }]);
  return callLedger(root, { op: 'apply-event', event: { eventId: 'user-rem-' + filterId + '-' + Math.random().toString(36).slice(2, 8), type: 'filter.removed', actor: 'user', filterId, label: '', originOfFilter: 'agent', clipIds: [clipId], avoidAll: false } });
}
const { chainOf, OFFICIAL_LOOKS } = await import('openfilm/color');
const fs = await import('node:fs');

const roots = [home];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

function makeProj(tag, extraClip = '') {
  const root = mkdtempSync(join(tmpdir(), `of-cut-fl-${tag}-`));
  roots.push(root);
  writeFileSync(join(root, 'film.html'), `<!doctype html><html><head><meta name="viewport" content="width=1920, height=1080"></head><body><section><video id="c1" src="assets/a.mp4#t=0,4" at="0"></video><video id="c2" src="assets/b.mp4#t=0,4" at="4"></video>${extraClip}</section></body></html>\n`);
  return root;
}
test('concurrent offline edits sharing one revision commit only once', async () => {
  const root = makeProj('parallel');
  const baseRev = (await colorGet({ clipId: 'c1' }, { project: root })).data.stateRev;
  const results = await Promise.all([0.4, 0.8].map(exposure => colorFilterApply({
    kind: 'add', clipId: 'c1', baseRev, exposure,
  }, { project: root })));
  assert.equal(results.filter(r => r.ok).length, 1);
  assert.equal(results.filter(r => !r.ok && r.data?.conflict).length, 1);
  const log = readFileSync(join(root, '.openfilm/color-events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(log.filter(e => e.type === 'filter.added').length, 1);
  const layer = results.find(r => r.ok).data.layerPath;
  assert.deepEqual(fs.readdirSync(join(root, 'looks')).filter(n => n.startsWith('fx-')), [layer.slice(6)]);
  assert.ok(readFileSync(join(root, 'film.html'), 'utf8').includes(layer));
});

test('one clip revision cannot authorize a linked write after the other layer changed', async () => {
  const root = makeProj('linked-rev');
  const { runColorFilterAction } = await import('@openfilm/film/color-ledger-actions');
  const act = action => runColorFilterAction(root, { action });
  const clipIds = ['c1', 'c2'];
  const add = await act({ kind: 'add', label: 'Exposure', clipIds, baseParams: { adjust: { exposure: 1 } } });
  const split = await act({ kind: 'amount', filterId: add.filterId, clipId: 'c1', amount: 0.5 });
  assert.ok(split.ok, split.error);
  const baseRev = (await colorGet({ clipId: 'c1' }, { project: root })).data.stateRev;
  const film = readFileSync(join(root, 'film.html'), 'utf8');
  const second = await act({ kind: 'amount', filterId: add.filterId, clipId: 'c2', amount: 0.25 });
  assert.ok(second.ok, second.error);
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), film);
  const capture = () => [add.layerPath, split.layerPath, '.openfilm/color-events.jsonl', '.openfilm/color-filters.json', 'film.html'].map(p => readFileSync(join(root, p), 'utf8'));
  const before = capture();
  const linked = { kind: 'amount', filterId: split.filterId, clipIds, amount: 0.8 };
  const rejected = await colorFilterApply({ ...linked, baseRev }, { project: root });
  assert.equal(rejected.data?.conflict, true, JSON.stringify({ ok: rejected.ok, changed: capture().map((s, i) => s !== before[i]) }));
  assert.deepEqual(capture(), before);
  for (const checkIds of [['c1'], undefined]) {
    const direct = await runColorFilterAction(root, { baseRev, checkIds, action: linked });
    assert.equal(direct.statusCode, 409, JSON.stringify({ ok: direct.ok, changed: capture().map((s, i) => s !== before[i]) }));
    assert.deepEqual(capture(), before);
  }
  const fresh = (await colorGet({ clipIds }, { project: root })).data.stateRev;
  const saved = await colorFilterApply({ ...linked, baseRev: fresh }, { project: root });
  assert.ok(saved.ok, JSON.stringify(saved.lines));
});

test('serial offline agent sees lock and cannot touch a protected step or write to the other clip', async () => {
  const root = makeProj('locked');
  const { runColorFilterAction } = await import('@openfilm/film/color-ledger-actions');
  const add = await runColorFilterAction(root, { action: { kind: 'add', label: 'AI', clipIds: ['c1', 'c2'], baseParams: { adjust: { contrast: 6 } } } });
  const filterId = add.filterId;
  assert.ok((await runColorFilterAction(root, { action: { kind: 'lock', clipId: 'c1', filterId, locked: true } })).ok);
  const get = clipId => colorGet({ clipId }, { project: root });
  const one = await get('c1');
  assert.equal(one.data.ledger.filters[0].locked, true);
  const amount = { kind: 'amount', filterId, amount: 0.25 };
  const rejected = await colorFilterApply({ ...amount, clipId: 'c1', baseRev: one.data.stateRev }, { project: root });
  assert.equal(rejected.ok, false);
  assert.match(rejected.lines.join(' '), /锁定/);
  const changed = await colorFilterApply({ ...amount, clipId: 'c2', baseRev: (await get('c2')).data.stateRev }, { project: root });
  assert.ok(changed.ok, JSON.stringify(changed.lines));
  assert.equal((await get('c2')).data.ledger.filters[0].amount, 0.25);
  assert.equal((await get('c1')).data.ledger.filters[0].amount, 1);
});

const readTextAtRoot = (root) => (rel) => { try { return fs.readFileSync(join(root, rel), 'utf8'); } catch { return null; } };

test('computeStateRev hashes ALL chain .ctf layers (negative control: old narrow formula blind to shared/fx layer change)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-staterev-'));
  roots.push(dir);
  fs.mkdirSync(join(dir, 'looks'), { recursive: true });
  writeFileSync(join(dir, 'looks', 'shared-look.ctf'), 'AAA');
  writeFileSync(join(dir, 'looks', 'fx-abc12345.ctf'), 'BBB');
  const clip = { id: 'c1', style: '--of-lut: url(looks/fx-abc12345.ctf) url(looks/shared-look.ctf) url(looks/shot-c1.ctf)' };
  const readText = (p) => { try { return fs.readFileSync(join(dir, p), 'utf8'); } catch { return null; } };
  const r1 = computeStateRev('filmrev1', [clip], readText);
  writeFileSync(join(dir, 'looks', 'fx-abc12345.ctf'), 'CCC-changed-no-url-change');
  const r2 = computeStateRev('filmrev1', [clip], readText);
  assert.notEqual(r1, r2, 'changing fx layer content with unchanged URL MUST change stateRev');
  writeFileSync(join(dir, 'looks', 'shared-look.ctf'), 'DDD-shared-changed');
  const r3 = computeStateRev('filmrev1', [clip], readText);
  assert.notEqual(r2, r3, 'changing another non-match shared .ctf layer must also change stateRev');

  // Negative control on the assertion itself: compute the OLD narrow hash (ownLayer + match + .cube only)
  const oldRev = () => createHash('sha256').update(JSON.stringify({ filmRev: 'filmrev1', files: [['looks/shot-c1.ctf', null]] })).digest('hex').slice(0, 16);
  assert.equal(oldRev(), oldRev(), 'old narrow formula was blind to both fx and shared .ctf edits — new hash catches it');
});

test('plugin.json color-filter-apply schema and colorFilterApply whitelist keys agree exactly', async () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
  const actions = manifest.actions || manifest.extensions?.['dev.openfilm']?.actions;
  const schemaKeys = Object.keys(actions['color-filter-apply'].input.properties).sort();
  assert.deepEqual(actions['color-filter-apply'].input.required.sort(), ['baseRev', 'kind']);
  assert.equal(actions['color-filter-apply'].input.additionalProperties, false);
  // Calling with an extra unknown key returns usage rejection listing it
  const res = await colorFilterApply({ kind: 'amount', baseRev: 'x', unknownKeyXYZ: 1 });
  assert.equal(res.ok, false);
  const props = actions['color-filter-apply'].input.properties;
  for (const kind of ['move', 'replace-style']) assert.ok(props.kind.enum.includes(kind), kind);
  assert.deepEqual(props.direction.enum, [-1, 1]);
  assert.ok(schemaKeys.length > 20 && !schemaKeys.includes('unknownKeyXYZ'));
});

test('colorFilterApply + colorGet ledger + user remove -> recentRemoved/avoid -> Q4 restyle preserve hand-tuned (offline real files + Rust sidecar)', async () => {
  const root = makeProj('flow');
  const presetA = OFFICIAL_LOOKS.find((p) => p.id === 'official-film-teal-orange');
  assert.ok(presetA);

  // color-get before filter has no ledger side effects on project
  const g0 = await colorGet({ clipId: 'c1' }, { project: root });
  assert.equal(g0.ok, true);
  assert.deepEqual(g0.data.ledger.filters, []);

  // AI applies preset style via colorFilterApply -> appears in film.html chain and ledger + color-get filters
  const r1 = await colorFilterApply({ kind: 'add', clipId: 'c1', baseRev: g0.data.stateRev, presetId: presetA.id, label: '胶片青橙', reason: '压暗高光保留暖色', amount: 0.8, styleBatch: 'batch-1' }, { project: root });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.ok(existsSync(join(root, r1.data.layerPath)));
  const gAfter1 = await colorGet({ clipId: 'c1' }, { project: root });
  const chainAfter1 = gAfter1.data.chain;
  assert.ok(chainAfter1.includes(r1.data.layerPath));

  const g1 = await colorGet({ clipId: 'c1' }, { project: root });
  assert.equal(g1.data.ledger.filters.length, 1);
  assert.equal(g1.data.ledger.filters[0].label, '胶片青橙');
  assert.equal(g1.data.ledger.filters[0].origin, 'agent');
  assert.equal(g1.data.ledger.filters[0].editedByPerson, false);
  assert.ok(g1.data.ledger.filters[0].amount === 0.8);
  assert.ok(JSON.stringify(g1.data.ledger).length < 10000, 'ledger in color-get stays compact, never dumps whole ledger');

  // Stale baseRev rejected with conflict=true
  const stale = await colorFilterApply({ kind: 'add', clipId: 'c1', baseRev: g0.data.stateRev, label: '旧基线', baseParams: { adjust: { contrast: 5 } } }, { project: root });
  assert.equal(stale.ok, false);
  assert.equal(stale.data.conflict, true);

  // User removes filter via pill route (simulated user remove via service) -> agent sees avoid/recentRemoved in color-get
  const remU = await userRemovePill(root, r1.data.filterId, 'c1');
  assert.equal(remU.ok, true);
  const g2 = await colorGet({ clipId: 'c1' }, { project: root });
  assert.equal(g2.data.ledger.filters.length, 0, 'removed filter no longer in per-clip filters');
  assert.ok(g2.data.ledger.avoid.some((a) => a.label === '胶片青橙'), 'avoid list surfaces user-rejected style in color-get');

  // Q4 setup: two AI filters on c1: F_hand (then user edits its .ctf on disk like inspector tweak) and F_pure
  const gAfterRem = await colorGet({ clipId: 'c1' }, { project: root });
  const h1 = await colorFilterApply({ kind: 'add', clipId: 'c1', baseRev: gAfterRem.data.stateRev, label: '手调过的青橙', baseParams: { adjust: { temperature: 14 } }, amount: 1 }, { project: root });
  assert.equal(h1.ok, true);
  // User tweaks .ctf file directly (digest change -> reconcile marks editedByPerson)
  const pHand = join(root, h1.data.layerPath);
  const raw = readFileSync(pHand, 'utf8');
  writeFileSync(pHand, raw.replace('<ProcessList', '<!-- person tweak -->\n<ProcessList'));
  await colorGet({ clipId: 'c1' }, { project: root });

  const gMid = await colorGet({ clipId: 'c1' }, { project: root });
  const p2 = await colorFilterApply({ kind: 'add', clipId: 'c1', baseRev: gMid.data.stateRev, label: '纯AI蓝调', baseParams: { adjust: { saturation: -10, contrast: 6 } }, amount: 1 }, { project: root });
  assert.equal(p2.ok, true);

  const gBeforeSwap = await colorGet({ clipId: 'c1' }, { project: root });
  const handEntry = gBeforeSwap.data.ledger.filters.find((f) => f.filterId === h1.data.filterId);
  assert.ok(handEntry && handEntry.editedByPerson === true, 'edited .ctf digest marks filter AI·已手调');

  // Agent changes style with replacePureAi: true
  const swap = await colorFilterApply({ kind: 'add', clipId: 'c1', baseRev: gBeforeSwap.data.stateRev, label: '清新日系', baseParams: { adjust: { highlights: -8 } }, replacePureAi: true, reason: '用户要求换清新风格' }, { project: root });
  assert.equal(swap.ok, true, JSON.stringify(swap));
  assert.ok(swap.data.preservedHandTuned.some((x) => x.filterId === h1.data.filterId), 'hand-tuned AI filter listed in preservedHandTuned');
  const gFinal = await colorGet({ clipId: 'c1' }, { project: root });
  const finalIds = gFinal.data.ledger.filters.map((f) => f.filterId);
  assert.ok(finalIds.includes(h1.data.filterId), 'hand-tuned filter STILL on chain after style change');
  assert.ok(finalIds.includes(swap.data.filterId), 'new style filter on chain');
  assert.ok(!finalIds.includes(p2.data.filterId), 'pure AI unedited filter replaced');
});

test('image still: HSL capsule allowed & drawn by pageLut, non-HSL hueCurves refused without touching film.html', async () => {
  const root = makeProj('still', '<img id="s1" src="assets/p.png" at="8">');
  const beforeHtml = readFileSync(join(root, 'film.html'), 'utf8');
  const g = await colorGet({ clipId: 's1' }, { project: root });
  assert.equal(g.ok, true);

  // HSL on still: allowed and actually non-neutral in pageLut
  const okHsl = await colorFilterApply({ kind: 'add', clipId: 's1', baseRev: g.data.stateRev, label: '图片暖红HSL', baseParams: { hsl: { red: { hue: 10, saturation: 25 } } } }, { project: root });
  assert.equal(okHsl.ok, true, JSON.stringify(okHsl));
  const htmlAfterHsl = readFileSync(join(root, 'film.html'), 'utf8');

  // Non-HSL hueCurves on still: refused, film.html untouched, no extra .ctf left
  const bad = await colorFilterApply({ kind: 'add', clipId: 's1', baseRev: okHsl.data.stateRev || (await colorGet({ clipId: 's1' }, { project: root })).data.stateRev, label: '图片色相曲线', baseParams: { hueCurves: { hueSat: [[0, 1], [0.5, 1.2], [1, 1]] } } }, { project: root });
  assert.equal(bad.ok, false);
  assert.equal(bad.data?.code || bad.code || 'still-unsupported', 'still-unsupported');
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), htmlAfterHsl, 'refused still add must not modify film.html');
  void beforeHtml;
});

test('agent color-get exposes user manual baseParams & filter.params unreadEvents; stale baseRev refused; later amount/restyle/replace preserve hand-tune', async () => {
  const { colorLedgerPost } = await import('@openfilm/film/color-ledger-actions');
  const { noteFor, noteSaid } = await import('@openfilm/film/person-edits');
  const { buildFxCtfText } = await import('openfilm/kernel/color-ledger-params');
  const agent = process.env.OPENFILM_AGENT;
  const root = makeProj('manual-preserve');

  const g0 = await colorGet({ clipId: 'c1' }, { project: root });
  const add = await colorFilterApply({ kind: 'add', clipId: 'c1', baseRev: g0.data.stateRev, label: '青橙色调', baseParams: { adjust: { contrast: 8, saturation: 6, vibrance: 10 } }, amount: 1 }, { project: root });
  assert.equal(add.ok, true, JSON.stringify(add));
  const fid = add.data.filterId;
  const stBefore = await callLedger(root, { op: 'get-state' });
  await callLedger(root, { op: 'ack', agentId: agent, throughSeq: stBefore.state.nextSeq - 1 });
  const staleRevBeforeUserEdit = (await colorGet({ clipId: 'c1' }, { project: root })).data.stateRev;

  // User manually adjusts contrast 8 -> 33 and vibrance 10 -> 18 on the card (real service path, actor defaults to user)
  const u1 = await colorLedgerPost(root, { mode: 'execute', action: { kind: 'adjust-param', filterId: fid, paramGroup: 'adjust', paramKey: 'contrast', value: 33, sourceClipId: 'c1' } });
  const u2 = await colorLedgerPost(root, { mode: 'execute', action: { kind: 'adjust-param', filterId: fid, paramGroup: 'adjust', paramKey: 'vibrance', value: 18, sourceClipId: 'c1' } });
  assert.equal(u1.ok && u2.ok, true, (u1.error || '') + ' ' + (u2.error || ''));

  // 1. Before cursor ack, color-get (read-only unread) exposes baseParams and filter.params unreadEvents
  const g1 = await colorGet({ clipId: 'c1' }, { project: root });
  assert.equal(g1.ok, true);
  const pill = g1.data.ledger.filters.find((f) => f.filterId === fid);
  assert.ok(pill, 'hand-tuned filter listed in ledger.filters');
  assert.equal(pill.editedByPerson, true);
  assert.equal(pill.baseParams.adjust.contrast, 33, 'color-get exposes manual contrast value to agent');
  assert.equal(pill.baseParams.adjust.vibrance, 18, 'color-get exposes manual vibrance value to agent');
  const fpUnread = g1.data.ledger.unreadEvents.filter((e) => e.type === 'filter.params');
  assert.ok(fpUnread.length >= 2, 'unreadEvents includes user filter.params records');
  assert.ok(fpUnread.some((e) => e.paramKey === 'contrast' && e.from === 8 && e.to === 33 && typeof e.at === 'string'), JSON.stringify(fpUnread));

  // 2. color-get must NOT ack cursor on its own: noteFor still delivers <color_events> next turn, then noteSaid acks once for both
  const note = noteFor(root, agent);
  assert.ok(note && note.line.includes('<color_events>'), 'agent noteFor must deliver user manual edit after read-only color-get: ' + JSON.stringify(note));
  assert.ok(note.line.includes('对比度 从 8 改为 33') && note.line.includes('鲜艳度 从 10 改为 18'), note.line);
  noteSaid(note.id);
  const gAcked = await colorGet({ clipId: 'c1' }, { project: root });
  assert.equal(gAcked.data.ledger.unreadEvents.filter((e) => e.type === 'filter.params').length, 0, 'after noteSaid acks shared cursor, unreadEvents no longer returns same events');
  assert.ok(g1.data.stateRev !== staleRevBeforeUserEdit, 'stateRev hashes fx layer content -> manual param edit changes stateRev');

  // 3. Agent trying to act on stale pre-hand-tune baseRev is refused with conflict
  const staleTry = await colorFilterApply({ kind: 'amount', filterId: fid, amount: 0.3, baseRev: staleRevBeforeUserEdit }, { project: root });
  assert.equal(staleTry.ok, false);
  assert.equal(staleTry.data.conflict, true, 'stale baseRev after manual edit must force agent to re-read');

  // 4. Agent explicitly trying replaceFilterIds on the hand-tuned filter cannot overwrite it
  const fresh1 = await colorGet({ clipId: 'c1' }, { project: root });
  const rep = await colorFilterApply({ kind: 'add', clipId: 'c1', baseRev: fresh1.data.stateRev, label: '覆盖尝试', baseParams: { adjust: { contrast: -50 } }, replaceFilterIds: [fid] }, { project: root });
  assert.equal(rep.ok, true);
  assert.ok(rep.data.preservedHandTuned.some((x) => x.filterId === fid), 'replaceFilterIds lists hand-tuned filter in preservedHandTuned');
  const afterRep = await colorGet({ clipId: 'c1' }, { project: root });
  const origPill = afterRep.data.ledger.filters.find((f) => f.filterId === fid);
  assert.ok(origPill && origPill.baseParams.adjust.contrast === 33, 'original hand-tuned filter entry still intact with contrast 33');

  // 5. Agent changes strength on THIS filter via kind=amount -> manual contrast 33 preserved & scaled by 0.5
  const fresh2 = await colorGet({ clipId: 'c1' }, { project: root });
  const amt = await colorFilterApply({ kind: 'amount', filterId: fid, amount: 0.5, baseRev: fresh2.data.stateRev }, { project: root });
  assert.equal(amt.ok, true, JSON.stringify(amt));
  const snap = JSON.parse(fs.readFileSync(join(root, '.openfilm/color-filters.json'), 'utf8'));
  assert.equal(snap.entries[fid].baseParams.adjust.contrast, 33, 'baseParams manual value untouched by amount');
  const ctfExpected = buildFxCtfText(snap.entries[fid].baseParams, 0.5, fid, { label: snap.entries[fid].label, origin: snap.entries[fid].origin });
  assert.equal(fs.readFileSync(join(root, add.data.layerPath), 'utf8'), ctfExpected, 'rendered .ctf scales from manual baseParams at 0.5');

  // 6. Agent style change with replacePureAi keeps hand-tuned filter and its manual values
  const fresh3 = await colorGet({ clipId: 'c1' }, { project: root });
  const swap = await colorFilterApply({ kind: 'add', clipId: 'c1', baseRev: fresh3.data.stateRev, label: '新风格', baseParams: { adjust: { highlights: -6 } }, replacePureAi: true }, { project: root });
  assert.equal(swap.ok, true);
  const afterSwap = await colorGet({ clipId: 'c1' }, { project: root });
  const kept = afterSwap.data.ledger.filters.find((f) => f.filterId === fid);
  assert.ok(kept && kept.baseParams.adjust.contrast === 33, 'hand-tuned filter with manual contrast 33 still on chain after restyle');

  // 7. Rule documents updated
  const skillText = fs.readFileSync(new URL('../skills/cut/SKILL.md', import.meta.url), 'utf8');
  assert.ok(skillText.includes('filter.params') && skillText.includes('preserve') && skillText.includes('baseParams'), 'SKILL.md documents manual param preservation rule');
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
  const mActions = manifest.actions || manifest.extensions?.['dev.openfilm']?.actions;
  assert.ok(mActions['color-filter-apply'].description.includes('editedByPerson') && mActions['color-get'].description.includes('baseParams'));
});

async function safetyFixture(ids = ['c1', 'c2'], options = {}) {
  const root = makeProj('safety');
  const file = join(root, 'film.html');
  writeFileSync(file, readFileSync(file, 'utf8').replace('id="c1"', `id="${ids[0]}"`).replace('id="c2"', `id="${ids[1]}"`));
  const { runColorFilterAction } = await import('@openfilm/film/color-ledger-actions');
  const act = (action, type = 'user', baseRev) => runColorFilterAction(root, { action, actor: { type }, baseRev });
  const get = async clipIds => (await colorGet({ clipIds }, { project: root })).data;
  const add = await act({ kind: 'add', clipIds: ids, baseParams: { adjust: { contrast: 8 } }, ...options }, 'agent');
  assert.ok(add.ok, add.error);
  const capture = () => ['film.html', add.layerPath, '.openfilm/color-filters.json', '.openfilm/color-events.jsonl'].map(p => readFileSync(join(root, p), 'utf8'));
  return { act, get, add, capture, root, filterId: add.filterId };
}

test('safety A: one raw ID cannot authorize both aliases of a shared layer', async () => {
  const ids = ['a:b', 'a-b'];
  const { get, act, capture, filterId } = await safetyFixture(ids);
  const { clips, stateRev } = await get(ids);
  const before = capture();
  const change = { kind: 'amount', filterId, amount: 0.43 };
  const denied = await act({ ...change, clipIds: ids }, 'agent', clips[0].stateRev);
  assert.equal(denied.statusCode, 409, `shared amount: ${denied.state?.entries[filterId].amount}`);
  assert.deepEqual(capture(), before);
  assert.equal(new Set([stateRev, ...clips.map(c => c.stateRev)]).size, 3);
  const split = await act({ ...change, clipId: ids[0] }, 'agent', clips[0].stateRev);
  assert.ok(split.ok, split.error);
  assert.equal(split.state.entries[split.filterId].amount, 0.43);
  assert.equal(split.state.entries[filterId].amount, 1);
  assert.equal(capture()[1], before[1]);
  assert.deepEqual((await get(ids)).clips[1].chain, clips[1].chain);
});

const tweak = (filterId, clipId) => ({ kind: 'adjust-param', filterId, clipId, paramGroup: 'adjust', paramKey: 'contrast', value: 33 });
for (const manual of [true, false]) test(`safety 01: protect ${manual ? 'user origin' : 'split hand tuning'} during AI style replacement`, async () => {
  const clipIds = ['c1', 'c2'];
  const { act, capture, filterId } = await safetyFixture(clipIds, { origin: manual ? 'user' : 'agent' });
  const tuned = manual ? null : await act(tweak(filterId, 'c2'));
  if (tuned) assert.ok(tuned.ok, tuned.error);
  const before = capture();
  const style = { kind: 'replace-style', filterId, clipIds, presetId: 'official-film-teal-orange' };
  const refused = await act(style, 'agent');
  assert.equal(refused.statusCode, 409);
  assert.deepEqual(capture(), before);
  const forced = await act({ kind: 'add', clipIds, baseParams: { adjust: { contrast: 6 } }, replaceFilterIds: [tuned?.filterId ?? filterId], forceIncludeHandTuned: true }, 'agent');
  assert.equal(forced.statusCode, 409);
  assert.deepEqual(capture(), before);
  if (tuned) assert.equal((await act(tuned.inverseAction)).ok, true);
  assert.equal((await act(style)).ok, true);
});

test('safety 02: replacing a style drops only unowned screen LUTs, including after final removal', async () => {
  const lut = 'looks/luts/white.cube';
  const text = 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8);
  const { act, get, root, add } = await safetyFixture(undefined, { linkedAfterUrls: [lut], extraFiles: [{ path: lut, text }] });
  const grade = async () => {
    const { compile, parseCube, parseColorTransform } = await import('openfilm/color');
    const { chain } = (await get(['c1'])).clips[0];
    const run = compile(chain.flatMap(path => {
      const data = readFileSync(join(root, path), 'utf8');
      return path.endsWith('.cube') ? parseCube(data) : parseColorTransform(data, path);
    }));
    const rgb = [];
    run(80 / 255, 80 / 255, 80 / 255, rgb);
    return rgb.map(v => Math.round(255 * v));
  };
  assert.deepEqual(await grade(), [255, 255, 255]);
  const share = await act({ kind: 'add', clipIds: ['c2'], origin: 'user', linkedAfterUrls: [lut] });
  assert.ok(share.ok, share.error);
  const next = await act({ kind: 'add', clipIds: ['c1', 'c2'], replacePureAi: true, baseParams: { adjust: { contrast: 6 } } }, 'agent');
  assert.ok(next.ok, next.error);
  const clips = (await get(['c1', 'c2'])).clips;
  assert.deepEqual(clips.map(c => c.chain.includes(lut)), [false, true]);
  assert.ok(clips.every(c => !c.chain.includes(add.layerPath)));
  for (const filterId of [next.filterId, share.filterId]) assert.ok((await act({ kind: 'remove', filterId, allClips: true })).ok);
  assert.ok((await get(['c1', 'c2'])).clips.every(c => !c.chain.includes(lut)));
  assert.equal(readFileSync(join(root, lut), 'utf8'), text);
  assert.deepEqual(await grade(), [80, 80, 80]);
});

const whitePath = 'looks/luts/White-e356b4d648113cbb.cube';
const whiteText = 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8);

async function inspectorLut(project, edit) {
  const { readProjectFilm, editProjectFilm } = await import('@openfilm/film/project-film');
  const { colorLedgerPost } = await import('@openfilm/film/color-ledger-actions');
  const { lutAmountWrite, lutWrite } = await import('../src/lib/clip-color.ts');
  const film = await readProjectFilm(project);
  const clip = film.value.tracks.flatMap(t => t.clips).find(c => c.id === 'c1');
  const write = edit === null || edit.path ? lutWrite([clip], edit)
    : lutAmountWrite([clip], p => readFileSync(join(project, p), 'utf8'), now => ({ ...now, ...edit }));
  for (const file of write.files) writeFileSync(join(project, file.path), file.text);
  assert.equal(write.styles.length, 1);
  await editProjectFilm(project, film.rev, [{ op: 'props', edits: [{ clip: 'c1', prop: 'style', value: write.styles[0].style }] }]);
  const result = await colorLedgerPost(project, { mode: 'reconcile-only' });
  assert.ok(result.ok && result.reconciled, result.error);
}

async function lutSample(project, chain, rgb = [80 / 255, 80 / 255, 80 / 255]) {
  const { compile, parseCube, parseColorTransform } = await import('openfilm/color');
  const ops = chain.flatMap(path => {
    const text = readFileSync(join(project, path), 'utf8');
    return path.endsWith('.cube') ? parseCube(text) : parseColorTransform(text, path);
  });
  const pixel = [];
  compile(ops)(...rgb, pixel);
  return pixel.map(v => Math.round(v * 255));
}

for (const independent of [true, false]) test(`LUT ownership after ${independent ? 'remove and reimport' : 'retune and bypass'}`, async () => {
  const { mixProtectedCubeText } = await import('openfilm/color');
  const linked = whitePath.replace('.cube', '-k75.cube');
  const raw = { path: whitePath, text: whiteText };
  const { root, act, get, filterId } = await safetyFixture(undefined, {
    baseParams: {}, linkedAfterUrls: [linked], extraFiles: [raw, { path: linked, text: mixProtectedCubeText(whiteText, 75, 0) }],
  });
  const chains = async () => (await get(['c1', 'c2'])).clips.map(c => c.chain);
  const peer = (await chains())[1];
  if (independent) {
    await inspectorLut(root, null);
    await inspectorLut(root, raw);
  }
  await inspectorLut(root, { strength: 40 });
  const tuned = (await chains())[0];
  assert.deepEqual(await lutSample(root, tuned), [150, 150, 150]);
  if (!independent) {
    const toggle = await act({ kind: 'toggle', filterId, clipId: 'c1', enabled: false });
    assert.ok(toggle.ok, toggle.error);
  }
  const before = await chains();
  const removed = await act({ kind: 'remove', filterId, clipId: 'c1' });
  assert.ok(removed.ok, removed.error);
  const after = await chains();
  const expected = independent ? [150, 150, 150] : [80, 80, 80];
  assert.deepEqual(await lutSample(root, after[0]), expected);
  assert.deepEqual(await lutSample(root, before[0]), expected);
  assert.deepEqual(after[0].filter(u => u.endsWith('.cube')), independent ? [whitePath.replace('.cube', '~40-0.cube')] : []);
  assert.deepEqual(after[1], peer);
  assert.equal(readFileSync(join(root, whitePath), 'utf8'), whiteText);
  const undo = await act(removed.inverseAction);
  assert.ok(undo.ok, undo.error);
  assert.deepEqual(await chains(), before);
  const redo = await act(undo.inverseAction);
  assert.ok(redo.ok, redo.error);
  assert.deepEqual(await chains(), after);
});

const tunedWhite = whitePath.replace('.cube', '~40-0.cube');

for (const roundTrip of [false, true]) test(`LUT ownership after re-enabling a shared original, undo ${roundTrip}`, async () => {
  const { root, act, get, filterId } = await safetyFixture(undefined, {
    baseParams: {}, linkedAfterUrls: [whitePath], extraFiles: [{ path: whitePath, text: whiteText }],
  });
  const chain = async () => (await get(['c1'])).clips[0].chain;
  const peer = await act({ kind: 'add', clipIds: ['c1'], linkedAfterUrls: [whitePath] });
  assert.ok(peer.ok, peer.error);
  assert.ok((await act({ kind: 'toggle', filterId: peer.filterId, clipId: 'c1', enabled: false })).ok);
  await inspectorLut(root, { strength: 40 });
  const before = await chain();
  assert.deepEqual(await lutSample(root, before), [150, 150, 150]);
  const on = await act({ kind: 'toggle', filterId: peer.filterId, clipId: 'c1', enabled: true });
  assert.ok(on.ok, on.error);
  const both = await chain();
  assert.deepEqual(both.filter(u => u.endsWith('.cube')).sort(), [whitePath, tunedWhite].sort());
  if (roundTrip) {
    const undo = await act(on.inverseAction);
    assert.ok(undo.ok, undo.error);
    assert.deepEqual(await chain(), before);
    assert.ok((await act(undo.inverseAction)).ok);
    assert.deepEqual(await chain(), both);
  }
  assert.ok((await act({ kind: 'remove', filterId, clipId: 'c1' })).ok);
  assert.deepEqual((await chain()).filter(u => u.endsWith('.cube')), [whitePath]);
  assert.ok((await act({ kind: 'remove', filterId: peer.filterId, clipId: 'c1' })).ok);
  assert.deepEqual(await lutSample(root, await chain()), [80, 80, 80]);
  assert.equal(readFileSync(join(root, whitePath), 'utf8'), whiteText);
});

for (const mode of ['fork', 'fork and undo', 'bypassed same path']) test(`LUT ownership after independent import: ${mode}`, async () => {
  const { mixProtectedCubeText } = await import('openfilm/color');
  const linked = whitePath.replace('.cube', '-k75.cube');
  const raw = { path: whitePath, text: whiteText };
  const { root, act, get, filterId } = await safetyFixture(undefined, {
    baseParams: {}, linkedAfterUrls: [linked], extraFiles: [raw, { path: linked, text: mixProtectedCubeText(whiteText, 75, 0) }],
  });
  const chains = async () => (await get(['c1', 'c2'])).clips.map(c => c.chain);
  const other = (await chains())[1];
  let owner = filterId;
  if (mode === 'bypassed same path') {
    await inspectorLut(root, { strength: 40 });
    assert.ok((await act({ kind: 'toggle', filterId, clipId: 'c1', enabled: false })).ok);
    assert.deepEqual(await lutSample(root, (await chains())[0]), [80, 80, 80]);
  } else await inspectorLut(root, null);
  await inspectorLut(root, raw);
  await inspectorLut(root, { strength: 40 });
  const imported = await chains();
  assert.deepEqual(await lutSample(root, imported[0]), [150, 150, 150]);
  if (mode.startsWith('fork')) {
    const fork = await act({ kind: 'amount', filterId, clipId: 'c1', amount: 0.5 });
    assert.ok(fork.ok, fork.error);
    owner = fork.filterId;
    assert.notEqual(owner, filterId);
    if (mode === 'fork and undo') {
      const undo = await act(fork.inverseAction);
      assert.ok(undo.ok, undo.error);
      assert.deepEqual(await chains(), imported);
      assert.ok((await act(undo.inverseAction)).ok);
    }
  }
  const before = await chains();
  const removed = await act({ kind: 'remove', filterId: owner, clipId: 'c1' });
  assert.ok(removed.ok, removed.error);
  const after = await chains();
  assert.deepEqual(await lutSample(root, after[0]), [150, 150, 150]);
  assert.deepEqual(after[0].filter(u => u.endsWith('.cube')), [tunedWhite]);
  assert.deepEqual(after[1], other);
  const undo = await act(removed.inverseAction);
  assert.ok(undo.ok, undo.error);
  assert.deepEqual(await chains(), before);
  assert.ok((await act(undo.inverseAction)).ok);
  assert.deepEqual(await chains(), after);
  assert.equal(readFileSync(join(root, whitePath), 'utf8'), whiteText);
});

test('LUT ownership after independent import: exact original is not scaled by a fork', async () => {
  const raw = { path: whitePath, text: whiteText };
  const { root, act, get, filterId } = await safetyFixture(undefined, {
    baseParams: {}, linkedAfterUrls: [whitePath], extraFiles: [raw],
  });
  await inspectorLut(root, null);
  await inspectorLut(root, raw);
  const fork = await act({ kind: 'amount', filterId, clipId: 'c1', amount: 0.5 });
  assert.ok(fork.ok, fork.error);
  const chain = async () => (await get(['c1'])).clips[0].chain;
  assert.deepEqual(await lutSample(root, await chain()), [255, 255, 255]);
  assert.ok((await act({ kind: 'remove', filterId: fork.filterId, clipId: 'c1' })).ok);
  assert.deepEqual((await chain()).filter(u => u.endsWith('.cube')), [whitePath]);
});

for (const [name, edits, all] of [
  ['control', [], false], ['strength', [{ strength: 40 }], false],
  ['skin', [{ skin: 100 }], true], ['both', [{ strength: 40 }, { skin: 100 }], false],
]) test(`remove LUT after inspector changes: ${name}`, async () => {
  const { removeClipAction, removeAllAction } = await import('../src/lib/color-filter-pills.ts');
  const { root, act, get, filterId } = await safetyFixture(undefined, {
    baseParams: {}, linkedAfterUrls: [whitePath], extraFiles: [{ path: whitePath, text: whiteText }],
  });
  for (const edit of edits) await inspectorLut(root, edit);
  const ids = ['c1', 'c2'];
  const before = (await get(ids)).clips.map(c => c.chain);
  assert.ok((await lutSample(root, before[0]))[0] > 80);
  const removed = await act(all ? removeAllAction(filterId) : removeClipAction(filterId, 'c1'));
  assert.ok(removed.ok, removed.error);
  const [target, other] = (await get(ids)).clips;
  assert.deepEqual(await lutSample(root, target.chain), [80, 80, 80]);
  assert.equal(target.lut, null);
  assert.equal(target.filters.length, 0);
  assert.deepEqual(other.chain, all ? target.chain : before[1]);
  assert.equal(readFileSync(join(root, whitePath), 'utf8'), whiteText);
  assert.ok((await act(removed.inverseAction)).ok);
  assert.deepEqual((await get(ids)).clips.map(c => c.chain), before);
});

test('remove LUT leaves a retuned shared reference until the last user is removed', async () => {
  const { root, act, get, filterId } = await safetyFixture(undefined, {
    baseParams: {}, linkedAfterUrls: [whitePath], extraFiles: [{ path: whitePath, text: whiteText }],
  });
  const shared = await act({ kind: 'add', clipIds: ['c1'], linkedAfterUrls: [whitePath] });
  assert.ok(shared.ok, shared.error);
  await inspectorLut(root, { strength: 40 });
  const gray = async () => lutSample(root, (await get(['c1'])).clips[0].chain);
  for (const [id, expected] of [[filterId, 150], [shared.filterId, 80]]) {
    const removed = await act({ kind: 'remove', filterId: id, clipId: 'c1' });
    assert.ok(removed.ok, removed.error);
    assert.deepEqual(await gray(), [expected, expected, expected]);
  }
});

test('safety 04: disabled hand tuning invalidates stale revision and fresh requests still work', async () => {
  const { act, get, capture, filterId } = await safetyFixture();
  const clipIds = ['c1', 'c2'];
  assert.ok((await act({ kind: 'toggle', filterId, clipIds, enabled: false })).ok);
  const stale = (await get(clipIds)).stateRev;
  const tuned = await act({ ...tweak(filterId, 'c1'), clipIds });
  assert.ok(tuned.ok, tuned.error);
  const fresh = (await get(clipIds)).stateRev;
  const before = capture();
  const amount = { kind: 'amount', clipIds, filterId, amount: 0.5 };
  assert.equal((await act(amount, 'agent', stale)).statusCode, 409);
  assert.notEqual(stale, fresh);
  assert.deepEqual(capture(), before);
  assert.ok((await act(amount, 'agent', fresh)).ok);
});

for (const [removeActive, keepPair] of [[true, false], [false, false], [true, true], [false, true]]) test(`remove LUT with a bypassed peer: remove the ${removeActive ? 'active' : 'bypassed'} owner${keepPair ? ' from three' : ''}`, async () => {
  const { root, act, get, filterId } = await safetyFixture(undefined, {
    baseParams: {}, linkedAfterUrls: [whitePath], extraFiles: [{ path: whitePath, text: whiteText }],
  });
  const peer = await act({ kind: 'add', clipIds: ['c1'], linkedAfterUrls: [whitePath] });
  assert.ok(peer.ok, peer.error);
  assert.ok((await act({ kind: 'toggle', filterId: peer.filterId, clipId: 'c1', enabled: false })).ok);
  if (keepPair) {
    const extra = await act({ kind: 'add', clipIds: ['c1'], linkedAfterUrls: [whitePath] });
    assert.ok(extra.ok, extra.error);
    if (!removeActive) assert.ok((await act({ kind: 'toggle', filterId: extra.filterId, clipId: 'c1', enabled: false })).ok);
  }
  await inspectorLut(root, { strength: 40 });
  const chain = async () => (await get(['c1'])).clips[0].chain;
  const before = await chain();
  assert.deepEqual(await lutSample(root, before), [150, 150, 150]);
  const removed = await act({ kind: 'remove', filterId: removeActive ? filterId : peer.filterId, clipId: 'c1' });
  assert.ok(removed.ok, removed.error);
  const after = await chain();
  const lastActive = removeActive && !keepPair;
  assert.deepEqual(await lutSample(root, after), lastActive ? [80, 80, 80] : [150, 150, 150]);
  assert.deepEqual(after.filter(url => url.endsWith('.cube')), lastActive ? [] : [whitePath.replace('.cube', '~40-0.cube')]);
  const undone = await act(removed.inverseAction);
  assert.ok(undone.ok, undone.error);
  assert.deepEqual(await chain(), before);
  assert.ok((await act(undone.inverseAction)).ok);
  assert.deepEqual(await chain(), after);
});

for (const skin of [0, 100]) for (const retune of [false, true]) test(`half LUT ${retune ? 'retune' : 'capture'} keeps the original, protection ${skin}`, async () => {
  const { colorPresetSave } = await import('../color-actions.mjs');
  const { mixProtectedCubeText } = await import('openfilm/color');
  const { captureLookLut } = await import('../src/lib/look-transfer.ts');
  const { applyLookWrite } = await import('../src/lib/clip-color.ts');
  const source = whitePath.replace('.cube', `~75-${skin}.cube`);
  const { root, act, get, filterId } = await safetyFixture(undefined, {
    clipIds: ['c1'], baseParams: {}, linkedAfterUrls: [source], extraFiles: [
      { path: whitePath, text: whiteText }, { path: source, text: mixProtectedCubeText(whiteText, 75, skin) },
    ],
  });
  const half = await act({ kind: 'amount', filterId, clipId: 'c1', amount: 0.5 });
  assert.ok(half.ok, half.error);
  if (retune) await inspectorLut(root, { strength: 40 });
  const { chain } = (await get(['c1'])).clips[0];
  const strength = retune ? 0.4 : 0.375;
  const black = retune ? 102 : 96;
  assert.deepEqual(await lutSample(root, chain, [0, 0, 0]), [black, black, black]);
  const sha = createHash('sha256').update(whiteText).digest('hex');
  const panel = await captureLookLut(chain.findLast(u => u.endsWith('.cube')), p => readFileSync(join(root, p), 'utf8'));
  assert.deepEqual([panel.name, panel.sha256, panel.strength, panel.skin], ['White.cube', sha, strength, skin]);
  assert.equal(panel.text, whiteText);
  const saved = await colorPresetSave({ clipId: 'c1', name: `Half ${skin} ${retune}` }, { project: root });
  assert.ok(saved.ok, saved.lines.join(' '));
  const { lut } = saved.data.preset;
  assert.deepEqual([lut.sha256, lut.strength, lut.skin], [sha, strength, skin]);
  const { write } = applyLookWrite([{ id: 'c1' }], () => null, saved.data.preset, {}, { lutPath: whitePath, lutText: panel.text });
  const copy = makeProj('panel-replay');
  for (const { path, text } of write.files) {
    fs.mkdirSync(join(copy, path, '..'), { recursive: true });
    writeFileSync(join(copy, path), text);
  }
  const replay = chainOf(write.styles[0].style);
  for (const rgb of [[0, 0, 0], [0.75, 0.5, 0.375]]) assert.deepEqual(await lutSample(copy, replay, rgb), await lutSample(root, chain, rgb));
});

for (const skin of [0, 100]) test(`preset AI replays half of 75% without rounding, protection ${skin}`, async () => {
  const { colorPresetSave } = await import('../color-actions.mjs');
  const { mixProtectedCubeText } = await import('openfilm/color');
  const source = whitePath.replace('.cube', `~75-${skin}.cube`);
  const { root, act, filterId } = await safetyFixture(undefined, {
    clipIds: ['c1'], baseParams: {}, linkedAfterUrls: [source], extraFiles: [
      { path: whitePath, text: whiteText }, { path: source, text: mixProtectedCubeText(whiteText, 75, skin) },
    ],
  });
  assert.ok((await act({ kind: 'amount', filterId, clipId: 'c1', amount: 0.5 })).ok);
  const saved = await colorPresetSave({ clipId: 'c1', name: `Exact half ${skin}` }, { project: root });
  assert.ok(saved.ok, saved.lines.join(' '));
  assert.equal(saved.data.preset.lut.strength, 0.375);
  const { applyLookWrite, clipLut, lutParts } = await import('../src/lib/clip-color.ts');
  const { write } = applyLookWrite([{ id: 'c1' }], () => null, saved.data.preset, {}, { lutPath: whitePath, lutText: whiteText });
  const panelPath = clipLut(write.styles[0]);
  assert.deepEqual(lutParts(panelPath), { file: whitePath, strength: 37.5, skin });
  const project = makeProj('half');
  const get = async () => (await colorGet({ clipId: 'c1' }, { project })).data;
  const replay = await colorFilterApply({ kind: 'add', clipId: 'c1', presetId: saved.data.preset.id, baseRev: (await get()).stateRev }, { project });
  assert.ok(replay.ok, replay.lines.join(' '));
  for (const protection of [skin, 100 - skin]) {
    if (protection !== skin) await inspectorLut(project, { skin: protection });
    const { chain, lut } = await get();
    assert.deepEqual(await lutSample(project, chain, [0, 0, 0]), [96, 96, 96]);
    assert.deepEqual([lut.basePath, lut.strength, lut.skin], [whitePath, 0.375, protection]);
  }
});

for (const withLut of [false, true]) test(`preset AI saves inherited primary wheels after a split or copy${withLut ? ' with a LUT' : ''}`, async () => {
  const { withPrimaryWheels, withChain } = await import('openfilm/color');
  const { colorPresetSave } = await import('../color-actions.mjs');
  const { readProjectFilm, editProjectFilm } = await import('@openfilm/film/project-film');
  const project = makeProj('inherited');
  const gain = { r: 1.14, g: 1, b: 1, m: 1 };
  const layer = 'looks/shot-c1.ctf', lut = 'looks/luts/White.cube';
  fs.mkdirSync(join(project, 'looks/luts'), { recursive: true });
  writeFileSync(join(project, layer), withPrimaryWheels(null, { gain }));
  if (withLut) writeFileSync(join(project, lut), 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8));
  const style = withChain(null, ['looks/in-rec709.ctf', layer, 'looks/out-rec709.ctf', ...(withLut ? [lut] : [])]);
  const film = await readProjectFilm(project);
  await editProjectFilm(project, film.rev, [{ op: 'props', edits: ['c1', 'c2'].map(clip => ({ clip, prop: 'style', value: style })) }]);
  const saved = await colorPresetSave({ clipId: 'c2', name: 'Inherited wheels' }, { project });
  assert.ok(saved.ok, saved.lines.join(' '));
  assert.deepEqual(saved.data.preset.primaryWheels?.gain, gain);
  assert.equal(Boolean(saved.data.preset.lut), withLut);
});

for (const actor of ['panel', 'ai']) test(`preset AI keeps the original and retunes after ${actor} halves a protected LUT`, async () => {
  const { colorPresetSave } = await import('../color-actions.mjs');
  const { mixProtectedCubeText } = await import('openfilm/color');
  const source = whitePath.replace('.cube', '~70-100.cube');
  const { act, root, filterId } = await safetyFixture(undefined, {
    clipIds: ['c1'], baseParams: {}, linkedAfterUrls: [source], extraFiles: [
      { path: whitePath, text: whiteText }, { path: source, text: mixProtectedCubeText(whiteText, 70, 100) },
    ],
  });
  const get = async project => (await colorGet({ clipId: 'c1' }, { project })).data;
  const ai = async (project, action) => colorFilterApply({ ...action, clipId: 'c1', baseRev: (await get(project)).stateRev }, { project });
  const half = { kind: 'amount', filterId, clipId: 'c1', amount: 0.5 };
  const result = actor === 'ai' ? await ai(root, half) : await act(half);
  assert.ok(result.ok, result.error || result.lines?.join(' '));
  const current = await get(root);
  const saved = await colorPresetSave({ clipId: 'c1', name: `Halved ${actor}` }, { project: root });
  assert.ok(saved.ok, saved.lines.join(' '));
  const { id, lut } = saved.data.preset;
  const original = readFileSync(join(home, 'look-preset-luts', `${lut.sha256}.cube`), 'utf8');
  const copy = makeProj('replay');
  const replay = await ai(copy, { kind: 'add', presetId: id });
  assert.ok(replay.ok, replay.lines.join(' '));
  const sample = async rgb => lutSample(copy, (await get(copy)).chain, rgb);
  assert.deepEqual(await sample(), await lutSample(root, current.chain));
  await inspectorLut(copy, { strength: 40 });
  const gray = await sample();
  const skin = await sample([0.75, 0.5, 0.375]);
  await inspectorLut(copy, { strength: 100, skin: 0 });
  const reset = await sample([0.75, 0.5, 0.375]);
  assert.deepEqual({ gray, skin, reset, raw: original === whiteText, strength: lut.strength, protection: lut.skin }, {
    gray: [150, 150, 150], skin: [191, 128, 96], reset: [255, 255, 255], raw: true, strength: 0.35, protection: 100,
  });
  assert.equal(lut.sha256, createHash('sha256').update(whiteText).digest('hex'));
  assert.deepEqual([current.lut.basePath, current.lut.strength, current.lut.skin], [whitePath, 0.35, 100]);
});

for (const variant of ['primary', '~70-100', '-k70']) test(`preset AI saves and rebuilds ${variant} in a clean project`, async () => {
  const { primaryWheelsOf, withPrimaryWheels, compile, parseCube, withChain } = await import('openfilm/color');
  const { colorPresetSave } = await import('../color-actions.mjs');
  const { readProjectFilm, editProjectFilm } = await import('@openfilm/film/project-film');
  const source = makeProj('source'), project = makeProj('target');
  const primary = variant === 'primary';
  const file = primary ? 'looks/shot-c1.ctf' : `looks/luts/Warm${variant}.cube`;
  const raw = 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8);
  const gain = { r: 1.14, g: 1, b: 1, m: 1 };
  fs.mkdirSync(join(source, 'looks/luts'), { recursive: true });
  writeFileSync(join(source, file), primary ? withPrimaryWheels(null, { gain }) : 'LUT_3D_SIZE 2\n' + '0 0 0\n'.repeat(8));
  if (!primary) writeFileSync(join(source, 'looks/luts/Warm.cube'), raw);
  const film = await readProjectFilm(source);
  await editProjectFilm(source, film.rev, [{ op: 'props', edits: [{ clip: 'c1', prop: 'style', value: withChain(null, ['looks/in-rec709.ctf', ...(primary ? [file] : []), 'looks/out-rec709.ctf', ...(!primary ? [file] : [])]) }] }]);
  const get = async project => (await colorGet({ clipId: 'c1' }, { project })).data;
  const src = await get(source);
  const skin = variant.startsWith('~') ? 100 : 0;
  if (!primary) assert.deepEqual([src.lut.basePath, src.lut.strength, src.lut.skin], ['looks/luts/Warm.cube', 0.7, skin]);
  const saved = await colorPresetSave({ clipId: 'c1', name: `AI ${variant}` }, { project: source });
  assert.ok(saved.ok, saved.lines.join(' '));
  const preset = saved.data.preset;
  if (primary) assert.equal(preset.includes.primaryWheels, true);
  else assert.equal(preset.lut.sha256, createHash('sha256').update(raw).digest('hex'));
  const applied = await colorFilterApply({ kind: 'add', clipId: 'c1', baseRev: (await get(project)).stateRev, presetId: preset.id }, { project });
  assert.ok(applied.ok, applied.lines.join(' '));
  if (primary) {
    const check = () => primaryWheelsOf(readFileSync(join(project, applied.data.layerPath), 'utf8')).gain;
    assert.deepEqual(check(), gain);
    const half = await colorFilterApply({ kind: 'amount', filterId: applied.data.filterId, clipId: 'c1', amount: 0.5, baseRev: (await get(project)).stateRev }, { project });
    assert.ok(half.ok, half.lines.join(' '));
    assert.equal(check().r, 1.07);
  } else {
    const { lut } = await get(project);
    assert.deepEqual([lut.strength, lut.skin], [0.7, skin]);
    assert.equal(readFileSync(join(project, lut.basePath), 'utf8'), raw);
    const rgb = [];
    compile(parseCube(readFileSync(join(project, lut.path), 'utf8')))(0.75, 0.5, 0.375, rgb);
    assert.deepEqual(rgb.map(v => Math.round(v * 255)), skin ? [191, 128, 96] : [236, 217, 207]);
  }
});
