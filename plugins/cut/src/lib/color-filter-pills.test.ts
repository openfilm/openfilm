import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  colorLayerRows, dragColorLayer, amountAction, colorStepTargets, stepLocked, cfLangIsZh, colorFilterIsZh, shotMarkers,
  filterBadge, isColorFilterFocusTarget, paramChips, projectClipFiltersForClip, removeAllAction, removeClipAction,
  removeClipsAction, restoreAction, rowBulkToggleActions, rowBulkToggleEnabled, rowColorFilterItems, rowHasColorFilters,
  shouldBlockColorFilterKey, toggleAction, adjustParamAction, signedParamNumber, type ColorFilterEntry,
} from './color-filter-pills.ts';

function entry(over: Partial<ColorFilterEntry> & { filterId: string }): ColorFilterEntry {
  return {
    filterId: over.filterId,
    layerPath: over.layerPath ?? `looks/fx-${over.filterId}.ctf`,
    label: over.label ?? `滤镜${over.filterId}`,
    origin: over.origin ?? 'agent',
    agentId: over.agentId ?? null,
    presetId: over.presetId ?? null,
    baseParams: over.baseParams ?? {},
    amount: over.amount ?? 1,
    reason: over.reason ?? null,
    scopeClipIds: over.scopeClipIds ?? ['clipA'],
    disabledClipIds: over.disabledClipIds ?? [],
    groupScope: over.groupScope ?? 'clip',
    editedByPerson: over.editedByPerson ?? false,
    linkedAfterUrls: over.linkedAfterUrls ?? [],
    paramsDigest: over.paramsDigest ?? null,
    createdAt: over.createdAt ?? '2026-12-25T00:00:00Z',
    updatedAt: over.updatedAt ?? '2026-12-25T00:00:00Z',
  };
}

const fx = (id: string) => `looks/fx-${id}.ctf`;

test('serial projection inserts bypassed nodes at saved slots and isolates preview scopes after splitting', () => {
  const a = entry({ filterId: 'a', scopeClipIds: ['clipA', 'clipB'] });
  const b = { ...entry({ filterId: 'b', scopeClipIds: ['clipB'] }), lockedClipIds: ['clipB'] };
  const split = { ...entry({ filterId: 'split', disabledClipIds: ['clipA'] }), familyId: 'b', positions: { clipA: 0 } };
  const entries = { a, b, split };
  assert.deepEqual(projectClipFiltersForClip('clipA', [fx('a')], entries).map(n => [n.filterId, n.enabled]), [['split', false], ['a', true]]);
  assert.deepEqual(colorStepTargets(a, entries, ['clipA']).map(e => e.scopeClipIds), [['clipA']]);
  assert.deepEqual(a.scopeClipIds, ['clipA', 'clipB']);
  assert.equal(stepLocked(colorStepTargets(split, entries, ['clipA'])), false);
  const linked = colorStepTargets(split, entries, ['clipA', 'clipB']);
  assert.deepEqual(linked.map(e => e.layerPath), [fx('b'), fx('split')]);
  assert.equal(stepLocked(linked), true);
});


test('reopening a card shows only its manually zeroed controls, even after JSON reload', () => {
  const baseParams = { adjust: { contrast: 0, exposure: 0, saturation: 6, fade: 0 } };
  const a = { ...entry({ filterId: 'a', baseParams, editedByPerson: true }), manualZeroKeys: ['contrast', 'fade'] };
  const b = entry({ filterId: 'b', baseParams, editedByPerson: true });
  const labels = (e: ColorFilterEntry) => paramChips(JSON.parse(JSON.stringify(e))).map(c => c.text);
  assert.deepEqual(labels(a), ['对比度 0', '饱和度 +6', '褪色 0']);
  assert.deepEqual(labels(b), ['饱和度 +6']);
  assert.deepEqual(labels({ ...a, baseParams: { adjust: { contrast: 8 } } }), ['对比度 +8']);
  assert.deepEqual(labels(a), ['对比度 0', '饱和度 +6', '褪色 0']);
});

test('projection: enabled comes from the chain URL in chain order, deduped; unknown URLs make nothing', () => {
  const a = entry({ filterId: 'a', layerPath: fx('a'), scopeClipIds: ['clipA', 'clipB'] });
  const b = entry({ filterId: 'b', layerPath: fx('b'), origin: 'user', scopeClipIds: ['clipA'] });
  const entries = { a, b, c: entry({ filterId: 'c', layerPath: fx('c'), scopeClipIds: ['clipB'] }) };
  const chain = ['looks/in-rec709.ctf', fx('b'), fx('nope'), fx('a'), fx('a'), 'looks/out-rec709.ctf'];
  const got = projectClipFiltersForClip('clipA', chain, entries);
  assert.deepEqual(got.map((x) => [x.filterId, x.enabled]), [['b', true], ['a', true]]);
  assert.deepEqual(got[1]!.sharedWith, ['clipB']);
  assert.deepEqual(got[0]!.sharedWith, []);
  assert.equal(projectClipFiltersForClip('clipA', [fx('unknown')], entries).length, 0, 'an unregistered chain fx URL makes no fake pill');
});

test('projection: disabled shows only when scope AND disabled hold the clip and the chain lacks the URL', () => {
  const disabled = entry({ filterId: 'd', layerPath: fx('d'), scopeClipIds: ['clipA', 'clipB'], disabledClipIds: ['clipA'] });
  const other = entry({ filterId: 'e', layerPath: fx('e'), scopeClipIds: ['clipB'], disabledClipIds: ['clipA'] });
  const entries = { d: disabled, e: other };
  const shown = projectClipFiltersForClip('clipA', [], entries);
  assert.deepEqual(shown.map((x) => [x.filterId, x.enabled]), [['d', false]]);
  assert.deepEqual(shown[0]!.sharedWith, ['clipB']);
  assert.equal(projectClipFiltersForClip('clipB', [], entries).length, 0, 'not disabled on clipB: no pill there');
  const onChain = projectClipFiltersForClip('clipA', [fx('d')], entries);
  assert.deepEqual(onChain.map((x) => [x.filterId, x.enabled]), [['d', true]], 'a chain URL wins over a stale disabled list');
  const both = entry({ filterId: 'f', layerPath: fx('f'), scopeClipIds: ['clipA'], disabledClipIds: ['clipA'] });
  assert.deepEqual(projectClipFiltersForClip('clipA', [fx('f')], { f: both }).map((x) => x.enabled), [true], 'chain + disabled: no duplicate, enabled once');
  assert.equal(projectClipFiltersForClip('', [fx('d')], entries).length, 0, 'no clip id: nothing');
});

test('badges: AI / AI·已手调 (amber) / 人工 / 滤镜 and disabled look (opacity .45 + stripes, no deletion)', () => {
  const ai = filterBadge(entry({ filterId: 'a' }));
  assert.deepEqual([ai.kind, ai.text, ai.agent, ai.amberDot, ai.opacity, ai.stripes], ['ai', 'AI', true, false, 1, false]);
  const edited = filterBadge(entry({ filterId: 'b', editedByPerson: true }));
  assert.deepEqual([edited.kind, edited.text, edited.agent, edited.amberDot], ['ai-edited', 'AI·已手调', true, true]);
  const user = filterBadge(entry({ filterId: 'c', origin: 'user' }));
  assert.deepEqual([user.kind, user.text, user.agent, user.amberDot], ['user', '人工', false, false]);
  const unknown = filterBadge(entry({ filterId: 'd', origin: 'unknown' }));
  assert.deepEqual([unknown.kind, unknown.text], ['unknown', '滤镜']);
  const off = filterBadge(entry({ filterId: 'e' }), false);
  assert.deepEqual([off.text, off.opacity, off.stripes, off.disabled], ['AI', 0.45, true, true]);
});

test('soft contrast appears between contrast and highlights in both filter card languages', () => {
  const e = entry({ filterId: 'soft', baseParams: { adjust: { highlights: 8, 'soft-contrast': -40, contrast: 10 } } });
  assert.deepEqual(paramChips(e, true).map(c => c.text), ['对比度 +10', '柔和对比度 -40', '高光 +8']);
  assert.deepEqual(paramChips(e, false).map(c => c.text), ['Contrast +10', 'Soft contrast -40', 'Highlights +8']);
});

test('param chips: non-zero adjust with Chinese names, HSL dots, curve points, presetId', () => {
  const e = entry({
    filterId: 'p',
    presetId: 'warm-1',
    baseParams: {
      adjust: { temperature: 8, contrast: 10, exposure: 0, tint: -2.5 },
      hsl: {
        red: { hue: 20, saturation: 0, lightness: 0 },
        blue: { hue: 0, saturation: 0, lightness: 0 },
        green: { saturation: -10 },
      },
      curves: { master: [[0, 0], [0.5, 0.55], [1, 1]], red: [[0, 0], [1, 1]] },
    },
  });
  const zh = paramChips(e, true);
  assert.deepEqual(zh.filter((c) => c.kind === 'adjust').map((c) => c.text), ['色温 +8', '色调 -2.5', '对比度 +10']);
  assert.deepEqual(zh.filter((c) => c.kind === 'hsl').map((c) => c.key), ['red', 'green']);
  assert.equal(zh.find((c) => c.key === 'red' && c.kind === 'hsl')!.dot, '#ef4444');
  assert.equal(zh.find((c) => c.kind === 'curves')!.text, '曲线 5 点');
  assert.equal(zh.find((c) => c.kind === 'preset')!.text, '预设 warm-1');
  const en = paramChips(e, false);
  assert.deepEqual(en.filter((c) => c.kind === 'adjust').map((c) => c.text), ['Temp +8', 'Tint -2.5', 'Contrast +10']);
  assert.equal(en.find((c) => c.kind === 'curves')!.text, 'Curves 5 pts');
  assert.equal(en.find((c) => c.kind === 'preset')!.text, 'Preset warm-1');
  assert.deepEqual(paramChips(entry({ filterId: 'empty' }), true), []);
  assert.equal(cfLangIsZh('zh-CN'), true);
  assert.equal(cfLangIsZh('ZH'), true);
  assert.equal(cfLangIsZh('en-US'), false);
  assert.equal(cfLangIsZh(null), false);
  assert.equal(colorFilterIsZh(), false, 'outside a browser there is no zh document');
});

test('each graded shot has one marker at every zoom, with no per-step time spans', () => {
  const a = entry({ filterId: 'a', scopeClipIds: ['wide'] });
  const b = entry({ filterId: 'b', origin: 'user', scopeClipIds: ['wide'] });
  const c = entry({ filterId: 'c', scopeClipIds: ['narrow'] });
  const d = entry({ filterId: 'd', scopeClipIds: ['narrow'] });
  const entries = { a, b, c, d };
  const chains = new Map<string, string[]>([
    ['wide', [fx('a'), fx('b')]],
    ['narrow', [fx('c'), fx('d')]],
    ['none', []],
  ]);
  const blocks = [
    { id: 'bw', clipId: 'wide', startMs: 1000, endMs: 1500 },
    { id: 'bn', clipId: 'narrow', startMs: 2000, endMs: 2200 },
    { id: 'b0', clipId: 'none', startMs: 3000, endMs: 4000 },
    { id: 'bcap', startMs: 4000, endMs: 5000 },
  ];
  assert.deepEqual([...shotMarkers(blocks, chains, entries)].map(([id, filters]) => [id, filters.map(f => f.filterId)]), [
    ['bw', ['a', 'b']], ['bn', ['c', 'd']],
  ]);
  chains.set('none', ['looks/in-rec709.ctf', 'looks/out-rec709.ctf']);
  assert.ok(!shotMarkers(blocks, chains, entries).has('b0'), 'standard conversion alone is not a shot correction');
  chains.set('none', ['looks/in-sony-slog3.ctf', 'looks/out-rec709.ctf']);
  assert.ok(shotMarkers(blocks, chains, entries).has('b0'), 'custom footage development is retained');
  chains.set('none', ['looks/shot-none.ctf']);
  assert.deepEqual(shotMarkers(blocks, chains, entries).get('b0'), [], 'manual correction without ledger');
});

test('timed grades pack from the bottom, sharing a row at a cut and moving as one', () => {
  const a = { id: 'a', startMs: 0, endMs: 4000, steps: [] };
  const b = { ...a, id: 'b', startMs: 4000, endMs: 8000 };
  const c = { ...a, id: 'c', startMs: 1000, endMs: 7000 };
  assert.deepEqual(colorLayerRows([b, a, c]).map(row => row.map(l => l.id)), [['a', 'b'], ['c']]);
  assert.deepEqual(colorLayerRows([c, { ...a, endMs: 8000 }]).map(row => row.map(l => l.id)), [['c'], ['a']]);
  assert.deepEqual(dragColorLayer(c, 'move', 2000, 8000, 25), { ...c, startMs: 2000, endMs: 8000 });
  assert.deepEqual(dragColorLayer(c, 'move', -2000, 8000, 25), { ...c, startMs: 0, endMs: 6000 });
  assert.deepEqual(dragColorLayer(c, 'start', -2000, 8000, 25), { ...c, startMs: 0 });
  assert.deepEqual(dragColorLayer(c, 'end', -7000, 8000, 25), { ...c, endMs: 1040 });
  assert.deepEqual(dragColorLayer(c, 'end', 88, 8000, 25), { ...c, endMs: 7080 });
});

test('row helpers: presence, flat items and the bulk eye direction (all on → off, else on)', () => {
  const a = entry({ filterId: 'a', scopeClipIds: ['c1'] });
  const b = entry({ filterId: 'b', scopeClipIds: ['c2'], disabledClipIds: ['c2'] });
  const entries = { a, b };
  const chains = new Map<string, string[]>([['c1', [fx('a')]], ['c2', []]]);
  const blocks = [{ id: 'b1', clipId: 'c1' }, { id: 'b2', clipId: 'c2' }];
  assert.equal(rowHasColorFilters(blocks, chains, entries), true);
  assert.equal(rowHasColorFilters([{ id: 'x', clipId: 'c3' }], chains, entries), false);
  assert.deepEqual(rowColorFilterItems(blocks, chains, entries).map((i) => [i.clipId, i.filter.filterId, i.filter.enabled]), [['c1', 'a', true], ['c2', 'b', false]]);
  const items = rowColorFilterItems(blocks, chains, entries);
  assert.deepEqual(rowBulkToggleActions(items), [{ clipId: 'c2', filterId: 'b', enabled: true }]);
  assert.deepEqual(rowBulkToggleActions(items.slice(0, 1)), [{ clipId: 'c1', filterId: 'a', enabled: false }]);
  assert.equal(rowBulkToggleEnabled([{ enabled: true }, { enabled: true }]), false);
  assert.equal(rowBulkToggleEnabled([{ enabled: true }, { enabled: false }]), true);
  assert.equal(rowBulkToggleEnabled([{ enabled: false }]), true);
});

test('action builders: remove only-current vs allClips vs restore vs toggle vs amount', () => {
  const only = removeClipAction('f1', 'clipA');
  assert.deepEqual(only, { kind: 'remove', filterId: 'f1', clipId: 'clipA' });
  assert.equal('allClips' in only, false);
  assert.equal('clipIds' in only, false);
  const all = removeAllAction('f1');
  assert.deepEqual(all, { kind: 'remove', filterId: 'f1', allClips: true });
  assert.equal('clipId' in all, false);
  assert.deepEqual(restoreAction('f1', ['clipA', 'clipB']), { kind: 'restore', filterId: 'f1', clipIds: ['clipA', 'clipB'] });
  assert.deepEqual(removeClipsAction('f1', ['clipA']), { kind: 'remove', filterId: 'f1', clipIds: ['clipA'] });
  assert.deepEqual(toggleAction('f1', 'clipA', false), { kind: 'toggle', filterId: 'f1', clipId: 'clipA', enabled: false });
  assert.deepEqual(toggleAction('f1', undefined, true), { kind: 'toggle', filterId: 'f1', enabled: true });
  assert.deepEqual(amountAction('f1', 0.4), { kind: 'amount', filterId: 'f1', amount: 0.4 });
});

test('key guard: a target inside [data-color-filter-ui] blocks Delete/Backspace/remove; ordinary targets do not', () => {
  const inFilterUi = { closest: (selector: string) => (selector === '[data-color-filter-ui]' ? {} : null) } as unknown as EventTarget;
  const ordinaryBlock = { closest: () => null } as unknown as EventTarget;
  const textNode = { nodeType: 3, parentElement: null } as unknown as EventTarget;
  assert.equal(isColorFilterFocusTarget(inFilterUi), true);
  assert.equal(isColorFilterFocusTarget(ordinaryBlock), false);
  assert.equal(isColorFilterFocusTarget(textNode), false, 'a text node has no closest()');
  assert.equal(isColorFilterFocusTarget(null), false);
  assert.equal(isColorFilterFocusTarget(undefined), false);
  assert.equal(isColorFilterFocusTarget({} as unknown as EventTarget), false);
  /* positive: filter UI target with removal keys */
  assert.equal(shouldBlockColorFilterKey(inFilterUi, 'Delete', null), true);
  assert.equal(shouldBlockColorFilterKey(inFilterUi, 'Backspace', null), true);
  assert.equal(shouldBlockColorFilterKey(inFilterUi, 'x', 'remove'), true);
  assert.equal(shouldBlockColorFilterKey(inFilterUi, 'x', 'ripple-delete'), true);
  /* negative controls: the same keys on a clip/text node/null still reach the timeline's own removal */
  assert.equal(shouldBlockColorFilterKey(ordinaryBlock, 'Delete', 'remove'), false);
  assert.equal(shouldBlockColorFilterKey(textNode, 'Backspace', 'ripple-delete'), false);
  assert.equal(shouldBlockColorFilterKey(null, 'Delete', 'remove'), false);
  /* and another key inside the filter UI is not a clip removal */
  assert.equal(shouldBlockColorFilterKey(inFilterUi, 'ArrowRight', 'frame-next'), false);
});

test('adjustParamAction builds serializable filter.params command without mutating point arrays; signedParamNumber matches chip formatting', () => {
  const pts: [number, number][] = [[0, 0], [0.5, 0.6], [1, 1]];
  const a1 = adjustParamAction('fx1', 'adjust', 'contrast', 25, 'c1');
  assert.deepEqual(a1, { kind: 'adjust-param', filterId: 'fx1', paramGroup: 'adjust', paramKey: 'contrast', value: 25, sourceClipId: 'c1' });
  const a2 = adjustParamAction('fx1', 'curves', 'master', pts);
  assert.deepEqual(a2, { kind: 'adjust-param', filterId: 'fx1', paramGroup: 'curves', paramKey: 'master', value: [[0, 0], [0.5, 0.6], [1, 1]] });
  (a2.value as [number, number][])[0][1] = 0.99;
  assert.equal(pts[0][1], 0, 'builder clones point array so later edits do not mutate caller array');
  assert.equal(signedParamNumber(8), '+8');
  assert.equal(signedParamNumber(-12), '-12');
  assert.equal(signedParamNumber(0), '0');
  assert.equal(signedParamNumber(0.35), '+0.35');
});
