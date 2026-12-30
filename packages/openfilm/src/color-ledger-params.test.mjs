import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFxCtfText, contentDigest, insertBundleIntoStyle, planColorFilterActionFromFilm,
  projectClipFilterEntries, scaleColorBaseParams, stillUnsupportedReasons,
} from './color-ledger-params.mjs';
import { chainOf, chainOrderIssues, ownLayer, pageLut, partsOf } from './color/index.mjs';

const filmWith = (clips, extraTrack = null) => ({
  stage: { w: 1920, h: 1080 },
  tracks: [{ ...(extraTrack || {}), clips }, ...(extraTrack ? [{ clips: [] }] : [])],
});
const vclip = (id, style, src = 'assets/a.mp4') => ({ id, src, time: [0, 4], at: 0, ...(style ? { style } : {}) });

function deepFreeze(o) {
  if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}

test('baseParams immutable + amount round-trip 1 -> 0.5 -> 1 byte-identical CTF and neutral interpolation', () => {
  const base = deepFreeze({
    adjust: { temperature: 12, contrast: -8, exposure: 0.4 },
    curves: { master: [[0, 0.04], [0.5, 0.52], [1, 0.98]] },
    hsl: { orange: { hue: 5, saturation: -12, lightness: 3 } },
    wheels: { shadows: { r: 1.05, g: 1.0, b: 0.95, m: 1.0 } },
    hueCurves: { hueHue: [[0, 0], [0.3, 0.36], [0.7, 0.7], [1, 1]] },
  });
  const c1 = buildFxCtfText(base, 1, 'rt123', { label: '测试', origin: 'agent' });
  const cHalf = buildFxCtfText(base, 0.5, 'rt123', { label: '测试', origin: 'agent' });
  const c1Again = buildFxCtfText(base, 1, 'rt123', { label: '测试', origin: 'agent' });
  assert.equal(c1Again, c1, 'round trip must reproduce byte-identical CTF from immutable baseParams');
  assert.notEqual(cHalf, c1, 'half amount must actually differ');
  assert.deepEqual(scaleColorBaseParams({ adjust: { temperature: 10 } }, 0), { adjust: { temperature: 0 } });
  assert.throws(() => scaleColorBaseParams(base, 1.5), /amount/);
});

test('stillUnsupportedReasons: HSL allowed (drawn by pageLut), non-HSL hue curves rejected; pageLut really changes', () => {
  const hslCtf = buildFxCtfText({ hsl: { red: { hue: 12, saturation: 30, lightness: 5 } } }, 1, 'hsl1', { label: 'HSL', origin: 'agent' });
  assert.deepEqual(stillUnsupportedReasons('looks/fx-hsl1.ctf', hslCtf), [], 'HSL bands render on stills via pageLut, must not be rejected');
  // Independent pixel-domain proof: pageLut of this CTF differs from neutral CTF (not a fake capsule)
  const lutGraded = pageLut([{ name: 'looks/fx-hsl1.ctf', text: hslCtf }]);
  const lutNeutral = pageLut([{ name: 'looks/fx-empty.ctf', text: buildFxCtfText({}, 1, 'e', {}) }]);
  assert.notEqual(JSON.stringify(lutGraded), JSON.stringify(lutNeutral), 'HSL filter must change the still LUT');

  const hueCurveCtf = buildFxCtfText({ hueCurves: { hueHue: [[0, 0], [0.3, 0.4], [0.7, 0.7], [1, 1]] } }, 1, 'hc1', { label: '色相曲线', origin: 'agent' });
  assert.ok(stillUnsupportedReasons('looks/fx-hc1.ctf', hueCurveCtf).length > 0, 'non-HSL hue curve must be reported unsupported on stills');
});

test('planner add inserts fx before ownLayer with valid chain order, refuses empty pill and still-unsupported', () => {
  const style0 = `color: red; --of-lut: url(looks/in-rec709.ctf) url(looks/shot-c1.ctf) url(looks/out-rec709.ctf)`;
  const f = filmWith([vclip('c1', style0), vclip('s1', undefined, 'assets/p.png')]);
  const p = planColorFilterActionFromFilm(f, { entries: {} }, { action: { kind: 'add', clipIds: ['c1'], label: '青橙', baseParams: { adjust: { temperature: 10 } } } });
  assert.equal(p.ok, true);
  assert.equal(p.styles.length, 1);
  const ch = chainOf(p.styles[0].style);
  assert.ok(ch.indexOf(p.layerPath) < ch.indexOf(ownLayer('c1')), 'fx layer must sit before manual ownLayer');
  assert.ok(ch.includes('url(') === false, 'chain URLs normalized');
  const issues = chainOrderIssues ? chainOrderIssues(ch) : [];
  assert.deepEqual(issues || [], []);
  const parts = partsOf(ch);
  assert.ok(parts.layers.includes(p.layerPath) && parts.layers.includes(ownLayer('c1')));

  // Empty pill refused (negative control: no fake no-op capsule)
  const empty = planColorFilterActionFromFilm(f, { entries: {} }, { action: { kind: 'add', clipIds: ['c1'], label: '空', baseParams: {} } });
  assert.equal(empty.ok, false);

  // Still with non-HSL hue curves refused with code still-unsupported and no files written into plan
  const ps = planColorFilterActionFromFilm(f, { entries: {} }, { action: { kind: 'add', clipIds: ['s1'], label: '色相', baseParams: { hueCurves: { hueHue: [[0, 0], [0.3, 0.4], [0.7, 0.7], [1, 1]] } } } });
  assert.equal(ps.ok, false);
  assert.equal(ps.code, 'still-unsupported');

  // Locked track refused
  const fl = { tracks: [{ locked: true, clips: [vclip('lk', null)] }] };
  const plk = planColorFilterActionFromFilm(fl, { entries: {} }, { action: { kind: 'add', clipIds: ['lk'], label: '锁', baseParams: { adjust: { exposure: 1 } } } });
  assert.equal(plk.ok, false);
  assert.equal(plk.statusCode, 409);
});

test('amount rejects fixed external CTF steps, including a linked target, but keeps adjustable steps', () => {
  const external = 'looks/filter-warm-80.ctf';
  const cube = 'looks/luts/white.cube';
  const step = (id, baseParams, linkedAfterUrls) => ({
    filterId: id, familyId: 'warm', layerPath: `looks/fx-${id}.ctf`, label: 'Warm', amount: 1,
    scopeClipIds: [id], baseParams, linkedAfterUrls,
  });
  const amount = (...steps) => {
    const film = filmWith(steps.map(s => vclip(s.filterId, '--of-lut: ' + [s.layerPath, ...s.linkedAfterUrls].map(u => `url(${u})`).join(' '))));
    const entries = Object.fromEntries(steps.map(s => [s.filterId, s]));
    return planColorFilterActionFromFilm(film, { entries }, { action: {
      kind: 'amount', filterId: steps[0].filterId, clipId: steps[0].filterId, clipIds: Object.keys(entries), amount: 0.5,
    } }, { readText: path => path === cube ? 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8) : null });
  };
  const fixed = step('fixed', {}, [external]);
  const adjustable = step('grade', { adjust: { exposure: 1 } }, [external]);
  for (const result of [amount(fixed), amount(step('neutral', { adjust: { exposure: 0 } }, [external])), amount(adjustable, fixed)]) {
    assert.equal(result.ok, false);
    assert.equal(result.statusCode, 400);
    assert.match(result.error, /CTF.*强度/);
  }
  const grade = amount(adjustable);
  assert.ok(grade.ok, grade.error);
  assert.equal(grade.amount, 0.5);
  const mixed = amount(step('mixed', {}, [external, cube]));
  assert.ok(mixed.ok, mixed.error);
  assert.ok(mixed.files.some(f => f.path.endsWith('.cube') && f.path !== cube));
});

test('Q6 remove current clip by default vs allClips group, restore puts URL back, projection keeps disabled pills', () => {
  const baseStyle = '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-c1.ctf) url(looks/out-rec709.ctf)';
  const add = planColorFilterActionFromFilm(filmWith([vclip('c1', baseStyle), vclip('c2', baseStyle)]), { entries: {} },
    { actor: { type: 'agent' }, action: { kind: 'add', clipIds: ['c1', 'c2'], label: '共享青橙', baseParams: { adjust: { contrast: 10 } }, groupScope: 'clip' } });
  assert.equal(add.ok, true);
  const fid = add.filterId, lp = add.layerPath;
  const s1 = add.styles.find((s) => s.id === 'c1').style;
  const s2 = add.styles.find((s) => s.id === 'c2').style;
  const f2 = filmWith([vclip('c1', s1), vclip('c2', s2)]);
  const snap = { entries: { [fid]: { filterId: fid, layerPath: lp, label: '共享青橙', origin: 'agent', amount: 1, scopeClipIds: ['c1', 'c2'], disabledClipIds: [], linkedAfterUrls: [] } } };

  const remOne = planColorFilterActionFromFilm(f2, snap, { actor: { type: 'user' }, action: { kind: 'remove', filterId: fid, clipId: 'c1' } });
  assert.equal(remOne.ok, true);
  assert.deepEqual(remOne.affectedClipIds, ['c1']);
  assert.deepEqual(remOne.remainingClipIds, ['c2']);
  assert.equal(remOne.ledgerEvent.actor, 'user');
  assert.equal(remOne.ledgerEvent.avoidAll, false);

  // toggle off keeps pill in disabled projection
  const tog = planColorFilterActionFromFilm(f2, snap, { action: { kind: 'toggle', filterId: fid, clipId: 'c2', enabled: false } });
  assert.equal(tog.ok, true);
  const entriesTog = { [fid]: { ...snap.entries[fid], disabledClipIds: ['c2'] } };
  const projTog = projectClipFilterEntries('c2', chainOf(tog.styles.find((s) => s.id === 'c2').style), entriesTog);
  assert.equal(projTog.length, 1);
  assert.equal(projTog[0].enabled, false, 'toggled-off filter still shows as disabled pill');

  const restore = planColorFilterActionFromFilm(remOne.styles.reduce((acc, s) => f2.tracks[0].clips.map((c) => c.id === s.id ? { ...c, style: s.style } : c), f2.tracks[0].clips) ? filmWith(f2.tracks[0].clips.map((c) => ({ ...c, style: remOne.styles.find((x) => x.id === c.id)?.style ?? c.style }))) : f2, snap, { action: { kind: 'restore', filterId: fid, clipIds: ['c1'] } });
  assert.equal(restore.ok, true);
  assert.ok(chainOf(restore.styles.find((s) => s.id === 'c1').style).includes(lp));

  const remAll = planColorFilterActionFromFilm(f2, snap, { actor: { type: 'user' }, action: { kind: 'remove', filterId: fid, allClips: true } });
  assert.deepEqual(remAll.affectedClipIds.sort(), ['c1', 'c2']);
  assert.equal(remAll.ledgerEvent.avoidAll, true);
});

test('Q4 replacePureAi replaces only unedited agent layers and preserves hand-tuned AI and user layers', () => {
  const f0 = filmWith([vclip('c1', null)]);
  const mkAdd = (label, origin) => planColorFilterActionFromFilm(f0, { entries: {} }, { action: { kind: 'add', clipIds: ['c1'], label, origin, baseParams: { adjust: { contrast: 8 } } } });
  const aPure = mkAdd('纯AI青橙', 'agent');
  const aEdited = mkAdd('AI暖金已手调', 'agent');
  const aUser = mkAdd('人工滤镜', 'user');
  let style = f0.tracks[0].clips[0].style;
  const entries = {};
  for (const [p, edited] of [[aPure, false], [aEdited, true], [aUser, false]]) {
    const oldUrl = p.layerPath;
    // apply layer insertion sequentially on chain
    style = insertBundleIntoStyle(style, [p.layerPath], [], 'c1');
    entries[p.filterId] = { filterId: p.filterId, layerPath: oldUrl, label: p.label, origin: p.origin, amount: 1, scopeClipIds: ['c1'], editedByPerson: edited };
  }
  void aPure; void aEdited; void aUser;
  const filmNow = filmWith([vclip('c1', style)]);
  const next = planColorFilterActionFromFilm(filmNow, { entries }, {
    actor: { type: 'agent' },
    action: { kind: 'add', clipIds: ['c1'], label: '日系清新', origin: 'agent', baseParams: { adjust: { saturation: -15 } }, replacePureAi: true, styleBatch: 'batch-2' },
  });
  assert.equal(next.ok, true);
  const ch = chainOf(next.styles[0].style);
  assert.ok(ch.includes(aPure.layerPath) === false, 'pure AI unedited layer replaced');
  assert.ok(ch.includes(aEdited.layerPath), 'hand-tuned AI layer preserved on chain');
  assert.ok(ch.includes(aUser.layerPath), 'user-origin layer preserved on chain');
  assert.ok(next.superseded.some((s) => s.filterId === aPure.filterId));
  assert.ok(!next.superseded.some((s) => s.filterId === aEdited.filterId || s.filterId === aUser.filterId));
  const preservedIds = next.preservedHandTuned.map((x) => x.filterId);
  assert.ok(preservedIds.includes(aEdited.filterId) && preservedIds.includes(aUser.filterId));

  // rename emits filter.renamed with new label and updated paramsDigest when readText given
  const lp = aPure.layerPath;
  const ctf = buildFxCtfText({ adjust: { contrast: 8 } }, 1, aPure.filterId, { label: '纯AI青橙', origin: 'agent' });
  const ren = planColorFilterActionFromFilm(filmNow, { entries }, { actor: { type: 'user' }, action: { kind: 'rename', filterId: aPure.filterId, label: '新名字' } }, { readText: (p) => (p === lp ? ctf : null) });
  assert.equal(ren.ok, true);
  assert.equal(ren.ledgerEvent.type, 'filter.renamed');
  assert.equal(ren.ledgerEvent.label, '新名字');
  assert.equal(ren.files.length, 1);
  assert.equal(ren.ledgerEvent.paramsDigest, contentDigest(ren.files[0].text));
});


test('plan add/restore/toggle materialize missing standard input/output CTF files without overwriting existing ones', () => {
  const standard = { 'looks/in-rec709.ctf': 'IN_STD', 'looks/out-rec709.ctf': 'OUT_STD' };
  const film = filmWith([vclip('c1')]);
  // negative control of pure planner alone (without opts.standard it cannot know file contents)
  const bare = planColorFilterActionFromFilm(film, { entries: {} }, { actor: { type: 'agent' }, action: { kind: 'add', clipIds: ['c1'], label: 'A', baseParams: { adjust: { contrast: 8 } } } });
  assert.equal(bare.ok, true);
  assert.ok(chainOf(bare.styles[0].style).includes('looks/in-rec709.ctf'), 'chain references in-rec709');
  assert.ok(!bare.files.some((f) => f.path === 'looks/in-rec709.ctf'), 'pure planner has no fs without opts.standard');

  // with opts.standard and missing on disk: both standard files must be in files
  const onDisk = { 'looks/fx-unused.ctf': 'x' };
  const planned = planColorFilterActionFromFilm(film, { entries: {} }, { actor: { type: 'agent' }, action: { kind: 'add', clipIds: ['c1'], label: 'A', baseParams: { adjust: { contrast: 8 } } } }, {
    standard, readText: (rel) => (rel in onDisk ? onDisk[rel] : null),
  });
  assert.equal(planned.ok, true);
  const byPath = Object.fromEntries(planned.files.map((f) => [f.path, f.text]));
  assert.equal(byPath['looks/in-rec709.ctf'], 'IN_STD', 'missing in-rec709 must be written');
  assert.equal(byPath['looks/out-rec709.ctf'], 'OUT_STD', 'missing out-rec709 must be written');

  // existing custom standard file is never overwritten
  const customIn = { 'looks/in-rec709.ctf': 'CUSTOM_IN' };
  const planned2 = planColorFilterActionFromFilm(film, { entries: {} }, { actor: { type: 'agent' }, action: { kind: 'add', clipIds: ['c1'], label: 'B', baseParams: { adjust: { contrast: 6 } } } }, {
    standard, readText: (rel) => (rel in customIn ? customIn[rel] : null),
  });
  assert.ok(!planned2.files.some((f) => f.path === 'looks/in-rec709.ctf'), 'existing in-rec709 left untouched');
  assert.ok(planned2.files.some((f) => f.path === 'looks/out-rec709.ctf'), 'still-missing out-rec709 still written');
});

test('adjust-param planner: numeric param edit rebuilds fx CTF from merged baseParams at current amount, strict ranges & noop', () => {
  const base = { adjust: { contrast: 8, saturation: 6, vibrance: 10, exposure: 0.4 }, curves: { master: [[0, 0], [1, 1]] } };
  const ctfInit = buildFxCtfText(base, 0.6, 'p1abc', { label: '青橙', origin: 'agent' });
  const style = `--of-lut: url(looks/fx-p1abc.ctf) url(looks/shot-c1.ctf)`;
  const film = deepFreeze(filmWith([vclip('c1', style), vclip('c2', `--of-lut: url(looks/fx-p1abc.ctf) url(looks/shot-c2.ctf)`)]));
  const snap = { entries: { p1abc: { filterId: 'p1abc', layerPath: 'looks/fx-p1abc.ctf', label: '青橙', origin: 'agent', amount: 0.6, baseParams: base, scopeClipIds: ['c1', 'c2'], disabledClipIds: [], editedByPerson: false, paramsDigest: contentDigest(ctfInit) } } };

  const plan = planColorFilterActionFromFilm(film, snap, {
    action: { kind: 'adjust-param', filterId: 'p1abc', paramGroup: 'adjust', paramKey: 'contrast', value: 25, sourceClipId: 'c2', clipIds: ['c1', 'c2'] },
  }, { randomHex: 'abcdef1234', nowIso: '2026-12-26T02:00:00.000Z', readText: () => ctfInit });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  assert.deepEqual(plan.styles, [], 'layer URL chain unchanged -> no timeline page CAS write needed');
  assert.equal(plan.files.length, 1);
  const expectedBase = { ...base, adjust: { ...base.adjust, contrast: 25 } };
  assert.equal(plan.files[0].text, buildFxCtfText(expectedBase, 0.6, 'p1abc', { label: '青橙', origin: 'agent' }), 'CTF scaled from NEW baseParams at existing amount 0.6');
  assert.deepEqual(plan.ledgerEvent.paramGroup, 'adjust');
  assert.equal(plan.ledgerEvent.paramKey, 'contrast');
  assert.equal(plan.ledgerEvent.paramLabel, '对比度');
  assert.equal(plan.ledgerEvent.from, 8);
  assert.equal(plan.ledgerEvent.to, 25);
  assert.equal(plan.ledgerEvent.actor, 'user', 'default actor for card action without body.actor is user');
  assert.deepEqual(plan.ledgerEvent.clipIds, ['c1', 'c2']);
  assert.equal(plan.ledgerEvent.sourceClipId, 'c2');
  assert.equal(plan.ledgerEvent.at, '2026-12-26T02:00:00.000Z');
  assert.deepEqual(plan.ledgerEvent.baseParams, expectedBase);
  assert.equal(plan.ledgerEvent.paramsDigest, contentDigest(plan.files[0].text));

  // Exact range bounds from ADJUST_RANGE (exposure [-4,4] step 0.05, fade [0,100], contrast [-100,100])
  for (const [k, v] of [['contrast', 150], ['contrast', -150], ['exposure', 5], ['fade', -1], ['saturation', 100.5 * 2], ['sharpness', 5], ['contrast', NaN], ['contrast', Infinity], ['contrast', '12']]) {
    const bad = planColorFilterActionFromFilm(film, snap, { action: { kind: 'adjust-param', filterId: 'p1abc', clipId: 'c1', paramGroup: 'adjust', paramKey: k, value: v } });
    assert.equal(bad.ok, false, `must refuse out-of-range/bad ${k}=${v}`);
    assert.equal(bad.statusCode, 400);
  }
  // Exact min/max allowed
  assert.equal(planColorFilterActionFromFilm(film, snap, { action: { kind: 'adjust-param', filterId: 'p1abc', clipId: 'c1', paramKey: 'contrast', value: -100 } }).ok, true);
  assert.equal(planColorFilterActionFromFilm(film, snap, { action: { kind: 'adjust-param', filterId: 'p1abc', clipId: 'c1', paramKey: 'exposure', value: 0.05 } }).ok, true);

  // Unchanged value -> noop with zero writes and zero ledger event
  const noop = planColorFilterActionFromFilm(film, snap, { action: { kind: 'adjust-param', filterId: 'p1abc', clipId: 'c1', paramKey: 'contrast', value: 8 } });
  assert.equal(noop.ok, true);
  assert.equal(noop.noop, true);
  assert.equal(noop.ledgerEvent, null);
  assert.deepEqual(noop.files, []);
});

test('adjust-param planner: curves channel edit preserves other channels and validates OCIO curve contract', () => {
  const base = { curves: { master: [[0, 0], [0.5, 0.5], [1, 1]], red: [[0, 0], [1, 1]] }, adjust: { contrast: 5 } };
  const ctfInit = buildFxCtfText(base, 1, 'c1cur', { label: '曲线滤镜', origin: 'agent' });
  const film = deepFreeze(filmWith([vclip('c1', `url(looks/fx-c1cur.ctf)`)]));
  const snap = { entries: { c1cur: { filterId: 'c1cur', layerPath: 'looks/fx-c1cur.ctf', label: '曲线滤镜', origin: 'agent', amount: 1, baseParams: base, scopeClipIds: ['c1'] } } };
  const nextMaster = [[0, 0], [0.3, 0.42], [0.7, 0.75], [1, 1]];
  const plan = planColorFilterActionFromFilm(film, snap, { action: { kind: 'adjust-param', filterId: 'c1cur', paramGroup: 'curves', paramKey: 'master', value: nextMaster } }, { randomHex: 'ccdd1122', readText: () => ctfInit });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  assert.deepEqual(plan.ledgerEvent.baseParams.curves.master, nextMaster);
  assert.deepEqual(plan.ledgerEvent.baseParams.curves.red, base.curves.red, 'other curve channel preserved');
  assert.equal(plan.ledgerEvent.fromPoints, 3);
  assert.equal(plan.ledgerEvent.toPoints, 4);
  assert.equal(plan.files[0].text, buildFxCtfText(plan.ledgerEvent.baseParams, 1, 'c1cur', { label: '曲线滤镜', origin: 'agent' }));

  for (const badVal of [[[0, 0]], [[0.8, 0.2], [0.2, 0.3]], [[-0.1, 0], [1, 1]], [[0, 0.9], [1, 0.1]]]) {
    const bad = planColorFilterActionFromFilm(film, snap, { action: { kind: 'adjust-param', filterId: 'c1cur', paramGroup: 'curves', paramKey: 'master', value: badVal } });
    assert.equal(bad.ok, false, 'invalid curve points must be refused: ' + JSON.stringify(badVal));
    assert.equal(bad.statusCode, 400);
  }
  assert.equal(planColorFilterActionFromFilm(film, snap, { action: { kind: 'adjust-param', filterId: 'c1cur', paramGroup: 'curves', paramKey: 'luma', value: nextMaster } }).ok, false);
});
