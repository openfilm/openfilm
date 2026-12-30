// @ts-check
// Color actions tests after `color-set` retirement (2026-12-25 incident: the AI graded through color-set,
// which wrote only the manual looks/shot-*.ctf layer and left no timeline capsule). The old color-set write cases
// were removed with the retired capability and replaced by guard/redirect cases below; capsule add/amount/remove/
// restore, edit-preserving restyle, delete-notify and undo-merge coverage lives in color-filter-ledger.test.mjs,
// plugins/film/server/color-ledger-actions.test.mjs and src/lib/lut-undo-merge.test.ts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { filmHtml } from '@openfilm/film';
import {
  ADJUST_KEYS,
  ADJUST_RANGE,
  COLOR_RULES_VERSION,
  chainOf,
  compile,
  cubeText,
  ownLayer,
  parseCube,
  withAdjust,
  withChain,
  withCurves,
  withHsl,
  withHueCurves,
  withWheels,
} from 'openfilm/color';
import { actionsOf, runAction } from 'openfilm/testing/actions';
import { answerMcp, toolName } from 'openfilm/testing/mcp-server';
import { readProjectFilm, editProjectFilm } from '@openfilm/film/project-film';
import { colorFilterApply, colorGet, colorMeasure, colorSet, measureProjectClip } from '../color-actions.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CUT_DIR = resolve(__dirname, '..');
const MANIFEST_PATH = join(CUT_DIR, 'plugin.json');
const SKILL_PATH = join(CUT_DIR, 'skills/cut/SKILL.md');

const EXPECTED_ADJUST_KEYS = [
  'temperature', 'tint', 'exposure', 'contrast', 'soft-contrast', 'highlights', 'shadows',
  'whites', 'blacks', 'brilliance', 'saturation', 'vibrance', 'fade',
];

/** @param {any} actual @param {number[][]} expected @param {string} [label] */
function assertPointsClose(actual, expected, label = 'points') {
  assert.ok(Array.isArray(actual), `${label} must be an array`);
  assert.equal(actual.length, expected.length, `${label} length`);
  for (let i = 0; i < expected.length; i++) {
    assert.ok(Math.abs(actual[i][0] - expected[i][0]) < 1e-4 && Math.abs(actual[i][1] - expected[i][1]) < 1e-4,
      `${label} ${i}: ${JSON.stringify(actual[i])} vs ${JSON.stringify(expected[i])}`);
  }
}

/** Builds a valid non-trivial 17^3 3D LUT that warms highlights and slightly shifts blue. */
function makeNonTrivialCube() {
  const size = 17;
  const lut = new Float32Array(size ** 3 * 3);
  let k = 0;
  for (let b = 0; b < size; b++) {
    const fb = b / (size - 1);
    for (let g = 0; g < size; g++) {
      const fg = g / (size - 1);
      for (let r = 0; r < size; r++) {
        const fr = r / (size - 1);
        lut[k++] = Math.min(1, fr * 1.15 + 0.04);
        lut[k++] = fg * 0.98;
        lut[k++] = Math.max(0, fb * 0.82);
      }
    }
  }
  return cubeText({ size, lut }, 'Warm Test LUT');
}

/** @param {string} root @returns {Record<string, string>} */
function treeOf(root) {
  /** @type {Record<string, string>} */
  const out = {};
  /** @param {string} dir */
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else out[abs.slice(root.length + 1)] = readFileSync(abs, 'utf8');
    }
  };
  walk(root);
  return out;
}

/** @param {string} root @param {Array<Record<string, any>>} clips */
function writeFilm(root, clips) {
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }), 'utf8');
}

/** @param {string} root @param {string} clipId @param {string} ctfText */
async function attachManualLayer(root, clipId, ctfText) {
  mkdirSync(join(root, 'looks'), { recursive: true });
  writeFileSync(join(root, ownLayer(clipId)), ctfText, 'utf8');
  const film = await readProjectFilm(root);
  assert.ok(film.value, 'film readable');
  const clip = film.value.tracks.flatMap((/** @type {any} */ t) => t.clips).find((/** @type {any} */ c) => c.id === clipId);
  assert.ok(clip, `clip ${clipId} exists`);
  const style = withChain(clip.style, [...chainOf(clip.style), ownLayer(clipId)]);
  await editProjectFilm(root, film.rev, [{ op: 'props', edits: [{ clip: clipId, prop: 'style', value: style }] }]);
}

describe('cut color actions & measureProjectClip', () => {
  /** @type {string} */
  let tmpRoot;
  /** @type {string} */
  let tmpHome;
  /** @type {string | undefined} */
  let prevHome;
  /** @type {Record<string, import('../../../packages/openfilm/src/actions.mjs').Action>} */
  let actionsByName;

  before(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'cut-color-act-'));
    tmpHome = mkdtempSync(join(tmpdir(), 'cut-color-home-'));
    prevHome = process.env.OPENFILM_HOME;
    process.env.OPENFILM_HOME = tmpHome;

    mkdirSync(join(tmpRoot, 'fixtures'), { recursive: true });
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=0x505050:size=320x180:rate=25:duration=2',
      '-vf', 'drawbox=x=80:y=40:w=160:h=100:color=0xc88c6e:t=fill',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      join(tmpRoot, 'fixtures/v.mp4'),
    ]);

    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
    const parsed = actionsOf(manifest.extensions['dev.openfilm'].actions, 'cut', CUT_DIR, { own: true });
    actionsByName = Object.fromEntries(parsed.map((a) => [a.name, a]));
  });

  after(() => {
    if (prevHome === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = prevHome;
    rmSync(tmpRoot, { recursive: true, force: true });
    rmSync(tmpHome, { recursive: true, force: true });
  });

  /** @param {string} tag @param {Array<Record<string, any>>} clips */
  const newProject = (tag, clips) => {
    const root = join(tmpRoot, `p-${tag}-${Math.random().toString(36).slice(2, 8)}`);
    writeFilm(root, clips);
    return root;
  };
  /** @param {string} root */
  const ctxOf = (root) => ({ project: root, cwd: root });

  it('registers color-filter-apply and keeps legacy color-set schema only for a retirement redirect', () => {
    for (const name of ['color-get', 'color-set', 'color-measure', 'color-filter-apply']) {
      const action = actionsByName[name];
      assert.ok(action, `action '${name}' should be parsed from plugin.json`);
      assert.ok(existsSync(action.run.file), `run file should exist: ${action.run.file}`);
    }
    assert.equal(actionsByName['color-get'].effects, 'read');
    assert.equal(actionsByName['color-set'].effects, 'write');
    assert.equal(actionsByName['color-measure'].effects, 'read');
    assert.equal(actionsByName['color-filter-apply'].effects, 'write');

    assert.deepEqual(ADJUST_KEYS, EXPECTED_ADJUST_KEYS);
    for (const name of ['color-set', 'color-filter-apply']) {
      const props = actionsByName[name].input.properties;
      for (const k of ADJUST_KEYS) {
        assert.ok(props[k], `${name} schema missing adjust key '${k}'`);
        assert.equal(props[k].minimum, ADJUST_RANGE[k].min, `${name} ${k} minimum mismatch`);
        assert.equal(props[k].maximum, ADJUST_RANGE[k].max, `${name} ${k} maximum mismatch`);
      }
      assert.deepEqual(props['soft-contrast'], { type: 'number', minimum: -100, maximum: 100 });
    }
    assert.equal(actionsByName['color-set'].input.additionalProperties, false);
    assert.deepEqual(actionsByName['color-filter-apply'].input.required.sort(), ['baseRev', 'kind']);
    assert.equal(actionsByName['color-filter-apply'].input.additionalProperties, false);

    // Guidance regression guard: skill + action descriptions must send every AI color change to color-filter-apply.
    const setDesc = String(actionsByName['color-set'].description || '');
    assert.match(setDesc, /RETIRED/);
    assert.match(setDesc, /color-filter-apply/);
    const getDesc = String(actionsByName['color-get'].description || '');
    assert.match(getDesc, /color-filter-apply/);
    assert.ok(!/keep color-set/.test(getDesc), 'color-get must not advertise color-set for manual-layer corrections');
    const applyDesc = String(actionsByName['color-filter-apply'].description || '');
    assert.match(applyDesc, /ONLY agent action/);
    assert.match(applyDesc, /color-set is retired/);
    assert.equal(applyDesc, JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')).extensions['dev.openfilm'].actions['color-filter-apply'].description);
    assert.match(String(actionsByName['color-preset-list'].description || ''), /color-filter-apply/);

    const skill = readFileSync(SKILL_PATH, 'utf8');
    assert.match(skill, /color-filter-apply/);
    const colorSetLines = skill.split('\n').filter((l) => l.includes('color-set'));
    assert.ok(colorSetLines.length >= 1, 'skill must explicitly say color-set is retired');
    for (const line of colorSetLines) assert.match(line, /retired|refused|停用/, `skill line still endorses color-set: ${line}`);
    assert.ok(!/Call \`color-set\`|Use \`color-set\`/.test(skill));
  });

  it('refuses every legacy color-set write shape with a redirect and never touches disk/ledger/provenance', async () => {
    const root = newProject('refuse', [{ id: 'a', src: 'assets/none.mp4', at: 0, time: [0, 2] }]);
    const ctx = ctxOf(root);
    const g0 = await colorGet({ clipId: 'a' }, ctx);
    assert.equal(g0.ok, true);
    const baseRev = /** @type {any} */ (g0.data).stateRev;
    const before = treeOf(root);
    const incidentCurves = [[0, 0], [0.09, 0.001], [0.35, 0.3], [0.7, 0.76], [1, 1]];
    const legacyInputs = [
      { 'soft-contrast': 30 },
      { temperature: 25 },
      { exposure: 0.5, contrast: 15, reason: 'lift midtones and crisp contrast' },
      { presetId: 'official-film-teal-orange' },
      { hsl: { red: { hue: 10, saturation: 20 } } },
      { curves: { master: incidentCurves }, reason: 'Log 灰片还原：S-Log3 解码曲线，恢复对比与色彩' },
      { hueCurves: { hueSat: [[0, 1], [0.5, 1.2], [1, 1]] } },
      { wheels: { shadows: { r: 1.05 } } },
      { lut: '0123456789abcdef' },
      { removeLut: true },
      { filter: 'filters/warm-film', filterAmount: 0.5 },
      { removeFilter: true },
      { matchReference: 'assets/ref.png', matchStrength: 0.8, protectSkin: true },
      { removeMatch: true },
    ];
    for (const extra of legacyInputs) {
      const res = await runAction(actionsByName['color-set'], { clipId: 'a', baseRev, ...extra }, ctx);
      assert.equal(res.ok, false, `legacy color-set must be refused: ${JSON.stringify(extra)}`);
      const text = res.lines.join('\n');
      assert.match(text, /已停用/);
      assert.match(text, /color-filter-apply/);
      assert.equal(/** @type {any} */ (res.data)?.code, 'color-set-retired');
      assert.equal(/** @type {any} */ (res.data)?.use, 'color-filter-apply');
      assert.deepEqual(treeOf(root), before, `refused color-set touched files: ${JSON.stringify(extra)}`);
    }
    // Schema-level rejection still applies to unknown keys; also no writes.
    const unknown = await runAction(actionsByName['color-set'], { clipId: 'a', baseRev, unknownKey: 1 }, ctx);
    assert.equal(unknown.ok, false);
    assert.deepEqual(treeOf(root), before);

    // Direct function call behaves the same and writes nothing.
    const direct = await colorSet({ clipId: 'a', baseRev, curves: { master: incidentCurves } }, ctx);
    assert.equal(direct.ok, false);
    assert.equal(/** @type {any} */ (direct.data)?.code, 'color-set-retired');
    assert.deepEqual(treeOf(root), before);

    const gAfter = await colorGet({ clipId: 'a' }, ctx);
    assert.equal(gAfter.ok, true);
    assert.equal(/** @type {any} */ (gAfter.data).stateRev, baseRev, 'refused color-set must not change stateRev');
    assert.deepEqual(/** @type {any} */ (gAfter.data).ledger.filters, []);

    // The same baseRev is still accepted by the sanctioned capsule action (no hidden state mutation).
    const ok = await colorFilterApply({
      kind: 'add', clipId: 'a', baseRev, label: 'Log 灰片还原',
      reason: 'S-Log3 解码曲线，恢复对比与色彩', curves: { master: incidentCurves },
    }, ctx);
    assert.equal(ok.ok, true, ok.lines.join('; '));
    const gFinal = await colorGet({ clipId: 'a' }, ctx);
    assert.equal(/** @type {any} */ (gFinal.data).ledger.filters.length, 1);
    assert.equal(/** @type {any} */ (gFinal.data).ledger.filters[0].filterId, /** @type {any} */ (ok.data).filterId);
  });

  it('rejects out-of-range soft-contrast before either action writes', async () => {
    const root = newProject('soft-bounds', [{ id: 'a', src: 'assets/a.mp4', at: 0, time: [0, 2] }]);
    const ctx = ctxOf(root);
    const initial = await runAction(actionsByName['color-get'], { clipId: 'a' }, ctx);
    assert.equal(initial.ok, true);
    const baseRev = /** @type {any} */ (initial.data).stateRev;
    const before = treeOf(root);
    for (const name of ['color-set', 'color-filter-apply']) {
      for (const value of [-101, 101]) {
        const input = { clipId: 'a', baseRev, 'soft-contrast': value };
        const result = await runAction(actionsByName[name], name === 'color-set' ? input : { ...input, kind: 'add' }, ctx);
        assert.equal(result.ok, false);
        assert.equal(result.usage, true);
        assert.match(result.lines.join('\n'), value < 0 ? /soft-contrast.*at least -100/ : /soft-contrast.*at most 100/);
        assert.deepEqual(treeOf(root), before);
      }
    }
  });

  it('negative control: a manual looks/shot-*.ctf grade (old color-set output) produces zero capsules', async () => {
    const root = newProject('manual', [{ id: 'c1', src: 'assets/a.mp4', at: 0, time: [0, 2] }]);
    const manual = withCurves(withAdjust(null, { exposure: 0.4 }, 'shot-c1'), { master: [[0, 0], [0.5, 0.55], [1, 1]] }, 'shot-c1');
    await attachManualLayer(root, 'c1', manual);

    const g = await colorGet({ clipId: 'c1' }, ctxOf(root));
    assert.equal(g.ok, true);
    assert.ok(Math.abs(/** @type {any} */ (g.data).adjust.exposure - 0.4) < 1e-6);
    assert.ok(/** @type {any} */ (g.data).chain.includes(ownLayer('c1')));
    // Projection used by the timeline color strip comes from ledger entries only.
    assert.deepEqual(/** @type {any} */ (g.data).ledger.filters, [], 'manual shot layer must NOT become a capsule');
    assert.equal(existsSync(join(root, '.openfilm/color-filters.json')), false);
    assert.equal(readdirSync(join(root, 'looks')).some((n) => n.startsWith('fx-')), false);
  });

  it('color-filter-apply curves (incident call rerouted) creates a real capsule + ledger; amount/remove/restore stay consistent', async () => {
    const root = newProject('pill', [{ id: 'c1', src: 'assets/a.mp4', at: 0, time: [0, 2] }]);
    const ctx = ctxOf(root);
    const g0 = await colorGet({ clipId: 'c1' }, ctx);
    assert.equal(g0.ok, true);
    const master = [[0, 0], [0.09, 0.001], [0.35, 0.3], [0.7, 0.76], [1, 1]];
    const add = await colorFilterApply({
      kind: 'add', clipId: 'c1', baseRev: /** @type {any} */ (g0.data).stateRev,
      label: 'Log 灰片还原', reason: 'S-Log3 解码曲线，恢复对比与色彩', curves: { master },
    }, ctx);
    assert.equal(add.ok, true, add.lines.join('\n'));
    const added = /** @type {any} */ (add.data);
    assert.match(added.layerPath, /^looks\/fx-[0-9a-f]+\.ctf$/);
    assert.equal(added.kind, 'add');
    assert.ok(add.lines.join('\n').includes('胶囊'), 'result must tell the agent the capsule is visible');
    assert.ok(existsSync(join(root, added.layerPath)));
    assert.ok(!existsSync(join(root, ownLayer('c1'))), 'no manual shot layer written');
    assert.ok(!existsSync(join(root, 'looks/match-c1.ctf')));
    assert.ok(readFileSync(join(root, 'film.html'), 'utf8').includes(`url(${added.layerPath})`));

    const g1 = await colorGet({ clipId: 'c1' }, ctx);
    assert.equal(g1.ok, true);
    const g1d = /** @type {any} */ (g1.data);
    assert.equal(g1d.ledger.filters.length, 1);
    const pill = g1d.ledger.filters[0];
    assert.equal(pill.filterId, added.filterId);
    assert.equal(pill.label, 'Log 灰片还原');
    assert.equal(pill.origin, 'agent');
    assert.equal(pill.enabled, true);
    assert.equal(pill.amount, 1);
    assert.equal(pill.editedByPerson, false);
    assert.ok(g1d.chain.includes(added.layerPath));

    const ledgerAfterAdd = JSON.parse(readFileSync(join(root, '.openfilm/color-filters.json'), 'utf8'));
    const entry = ledgerAfterAdd.entries[added.filterId];
    assert.ok(entry, 'ledger entry exists');
    assert.equal(entry.layerPath, added.layerPath);
    assert.equal(entry.baseParams.curves.master.length, master.length);
    for (let i = 0; i < master.length; i++) {
      assert.ok(Math.abs(entry.baseParams.curves.master[i][0] - master[i][0]) < 1e-4
        && Math.abs(entry.baseParams.curves.master[i][1] - master[i][1]) < 1e-4, `ledger curve point ${i}`);
    }
    const fxInitial = readFileSync(join(root, added.layerPath), 'utf8');
    const eventTypes = () => readFileSync(join(root, '.openfilm/color-events.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l).type);
    assert.ok(eventTypes().includes('filter.added'));

    // Strength change: capsule stays, CTF rebuilds from immutable baseParams, ledger records filter.amount.
    const amt = await colorFilterApply({ kind: 'amount', filterId: added.filterId, baseRev: g1d.stateRev, amount: 0.5 }, ctx);
    assert.equal(amt.ok, true, amt.lines.join('\n'));
    const g2d = /** @type {any} */ ((await colorGet({ clipId: 'c1' }, ctx)).data);
    assert.equal(g2d.ledger.filters.length, 1);
    assert.equal(g2d.ledger.filters[0].filterId, added.filterId);
    assert.equal(g2d.ledger.filters[0].amount, 0.5);
    const ledgerAfterAmt = JSON.parse(readFileSync(join(root, '.openfilm/color-filters.json'), 'utf8'));
    assert.equal(ledgerAfterAmt.entries[added.filterId].amount, 0.5);
    assert.equal(ledgerAfterAmt.entries[added.filterId].baseParams.curves.master.length, master.length);
    assert.notEqual(readFileSync(join(root, added.layerPath), 'utf8'), fxInitial, 'half-strength CTF differs from full strength');
    assert.ok(eventTypes().includes('filter.amount'));

    // Remove: capsule gone from chain, .ctf kept for undo, agent removal adds no user avoid.
    const rem = await colorFilterApply({ kind: 'remove', filterId: added.filterId, clipId: 'c1', baseRev: g2d.stateRev }, ctx);
    assert.equal(rem.ok, true, rem.lines.join('\n'));
    const g3d = /** @type {any} */ ((await colorGet({ clipId: 'c1' }, ctx)).data);
    assert.equal(g3d.ledger.filters.length, 0);
    assert.ok(!g3d.chain.includes(added.layerPath));
    assert.ok(existsSync(join(root, added.layerPath)), '.ctf kept for undo');
    assert.deepEqual(g3d.ledger.avoid, [], 'agent removal must not mark user dislike');
    assert.ok(eventTypes().includes('filter.removed'));

    // Restore: capsule returns to chain and projection (undo path).
    const rest = await colorFilterApply({ kind: 'restore', filterId: added.filterId, clipIds: ['c1'], baseRev: g3d.stateRev }, ctx);
    assert.equal(rest.ok, true, rest.lines.join('\n'));
    const g4d = /** @type {any} */ ((await colorGet({ clipId: 'c1' }, ctx)).data);
    assert.equal(g4d.ledger.filters.length, 1);
    assert.equal(g4d.ledger.filters[0].filterId, added.filterId);
    assert.equal(g4d.ledger.filters[0].enabled, true);
    assert.ok(g4d.chain.includes(added.layerPath));
    assert.ok(eventTypes().includes('filter.restored'));
  });

  it('colorMeasure and measureProjectClip return identical metrics and reflect a capsule exposure grade', async () => {
    const root = newProject('measure', [{ id: 'b', src: 'assets/v.mp4', at: 0, time: [0, 2] }]);
    copyFileSync(join(tmpRoot, 'fixtures/v.mp4'), join(root, 'assets/v.mp4'));
    const ctx = ctxOf(root);

    const actRes = await colorMeasure({ clipId: 'b', sourceTime: 0.5 }, ctx);
    assert.equal(actRes.ok, true);
    const d1 = /** @type {any} */ (actRes.data);
    assert.equal(typeof d1.luma.p0_5, 'number');
    assert.equal(typeof d1.luma.p99_5, 'number');
    assert.equal(d1.luma.unit, '%');
    assert.equal(typeof d1.clippedPct, 'number');
    assert.equal(typeof d1.crushedPct, 'number');
    assert.equal(d1.balanceRG.length, 3);
    assert.equal(d1.balanceBG.length, 3);
    assert.equal(d1.skin.refDeg, 123);
    assert.equal(d1.rulesVersion, COLOR_RULES_VERSION);

    const directRes = await measureProjectClip(root, { clipId: 'b', sourceTime: 0.5 });
    assert.equal(directRes.ok, true);
    assert.deepEqual(directRes.data, d1);

    const gb = /** @type {any} */ ((await colorGet({ clipId: 'b' }, ctx)).data);
    const graded = await colorFilterApply({
      kind: 'add', clipId: 'b', baseRev: gb.stateRev, label: '提亮 +1.5EV',
      reason: 'measure exposure test', baseParams: { adjust: { exposure: 1.5 } },
    }, ctx);
    assert.equal(graded.ok, true, graded.lines.join('\n'));

    const actAfter = await colorMeasure({ clipId: 'b', sourceTime: 0.5 }, ctx);
    assert.equal(actAfter.ok, true);
    const d2 = /** @type {any} */ (actAfter.data);
    assert.ok(d2.chain.length > 0, 'graded clip should have non-empty chain');
    assert.ok(
      d2.luma.p0_5 > d1.luma.p0_5 + 5 && d2.luma.p99_5 > d1.luma.p99_5 + 5,
      `expected luma to rise after +1.5 exposure: before=${d1.luma.p0_5}..${d1.luma.p99_5}, after=${d2.luma.p0_5}..${d2.luma.p99_5}`,
    );
    const ga = /** @type {any} */ ((await colorGet({ clipId: 'b' }, ctx)).data);
    assert.equal(ga.ledger.filters.length, 1, 'exposure grade is a capsule too');
  });

  it('personal preset list/save/delete works and applying a personal preset via color-filter-apply makes a capsule', async () => {
    const root = newProject('preset', [
      { id: 'a', src: 'assets/a.mp4', at: 0, time: [0, 2] },
      { id: 'b', src: 'assets/b.mp4', at: 2, time: [0, 2] },
    ]);
    const ctx = ctxOf(root);
    const manualB = withCurves(withAdjust(null, { temperature: 10 }, 'shot-b'), { blue: [[0, 0.04], [0.5, 0.49], [1, 0.95]] }, 'shot-b');
    await attachManualLayer(root, 'b', manualB);

    /** @param {string} name @param {Record<string, any>} [input] */
    const run = async (name, input = {}) => {
      const r = await runAction(actionsByName[name], input, ctx);
      return { ok: r.ok, lines: r.lines, data: r.ok ? JSON.parse(r.lines.join('\n')) : null };
    };
    const list = await run('color-preset-list');
    assert.ok(list.ok);
    assert.ok(list.data.presets.some((/** @type {{ id: string, official: boolean }} */ p) => p.id === 'official-night-blue' && p.official));

    for (const args of [{ name: 'Missing' }, { clipId: 'b', name: '  ' }, { clipId: 'missing', name: 'No source' }, { clipId: 'b', name: 'X', overwrite: true }]) {
      assert.equal((await run('color-preset-save', args)).ok, false);
    }
    const saved = await run('color-preset-save', { clipId: 'b', name: 'Teal test' });
    assert.ok(saved.ok, saved.lines.join(' '));
    const presetId = saved.data.preset.id;
    assert.equal(saved.data.preset.adjust.temperature, 10);
    assertPointsClose(saved.data.preset.curves.blue, [[0, 0.04], [0.5, 0.49], [1, 0.95]], 'preset.curves.blue');
    assert.deepEqual(saved.data.preset.includes, {
      adjust: true, curves: true, hueCurves: false, hsl: false, wheels: false, filter: false, lut: false,
    });
    assert.equal((await run('color-preset-save', { clipId: 'b', name: 'Teal test' })).data.skippedDuplicate, true);
    assert.equal((await run('color-preset-list')).data.presets.filter((/** @type {{ id: string, official: boolean }} */ p) => p.id === presetId && !p.official).length, 1);

    const ga0 = /** @type {any} */ ((await colorGet({ clipId: 'a' }, ctx)).data);
    const applied = await colorFilterApply({ kind: 'add', clipId: 'a', baseRev: ga0.stateRev, presetId }, ctx);
    assert.equal(applied.ok, true, applied.lines.join('\n'));
    const ga1 = /** @type {any} */ ((await colorGet({ clipId: 'a' }, ctx)).data);
    assert.equal(ga1.ledger.filters.length, 1);
    assert.equal(ga1.ledger.filters[0].presetId, presetId);
    assert.ok(!existsSync(join(root, ownLayer('a'))), 'applying a preset capsule must not write manual shot-a.ctf');
    assert.ok(readFileSync(join(root, 'film.html'), 'utf8').includes(`url(${/** @type {any} */ (applied.data).layerPath})`));

    for (const id of ['official-night-blue', '../file', 'a'.repeat(65), 'missing']) {
      assert.equal((await run('color-preset-delete', { presetId: id })).ok, false);
    }
    assert.equal((await run('color-preset-delete', { presetId })).data.deleted, true);
    assert.equal((await run('color-preset-delete', { presetId })).ok, false);
    const missing = await colorFilterApply({ kind: 'add', clipId: 'a', baseRev: ga1.stateRev, presetId }, ctx);
    assert.equal(missing.ok, false);
    assert.match(missing.lines.join(' '), /找不到预设/);
    const ga2 = /** @type {any} */ ((await colorGet({ clipId: 'a' }, ctx)).data);
    assert.equal(ga2.stateRev, ga1.stateRev);
  });

  it('deleting a missing personal preset leaves the library and its backup untouched', async () => {
    const file = join(tmpHome, 'look-presets.json');
    const snapshot = () => [file, `${file}.bak`].map((p) => (existsSync(p) ? readFileSync(p, 'utf8') : null));
    const before = snapshot();
    const root = newProject('del', [{ id: 'a', src: 'assets/a.mp4', at: 0, time: [0, 2] }]);
    const result = await runAction(actionsByName['color-preset-delete'], { presetId: 'missing-id' }, ctxOf(root));
    assert.equal(result.ok, false);
    assert.match(result.lines.join(' '), /找不到预设/);
    assert.deepEqual(snapshot(), before);
  });

  it('MCP tools/list and tools/call: color-get/measure/filter-apply JSON; cut_color-set returns isError redirect', async () => {
    const root = newProject('mcp', [{ id: 'b', src: 'assets/v.mp4', at: 0, time: [0, 2] }]);
    copyFileSync(join(tmpRoot, 'fixtures/v.mp4'), join(root, 'assets/v.mp4'));
    const ctx = ctxOf(root);
    const mcpWhere = { cwd: root, home: tmpHome, run: 'openfilm', say: () => {} };

    const listRes = /** @type {any} */ (await answerMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, mcpWhere));
    const toolNames = new Set(listRes.result.tools.map((/** @type {any} */ t) => t.name));
    for (const name of ['color-get', 'color-measure', 'color-set', 'color-filter-apply']) {
      assert.ok(toolNames.has(toolName(actionsByName[name])), `MCP tools/list should expose ${toolName(actionsByName[name])}`);
    }

    /** @param {string} actionName @param {Record<string, any>} args @param {number} rpcId */
    const callTool = async (actionName, args, rpcId) => {
      const rpc = /** @type {any} */ (await answerMcp({
        jsonrpc: '2.0', id: rpcId, method: 'tools/call',
        params: { name: toolName(actionsByName[actionName]), arguments: args },
      }, mcpWhere));
      assert.equal(rpc?.error, undefined, `MCP tools/call ${actionName} returned error: ${JSON.stringify(rpc?.error)}`);
      return { isError: Boolean(rpc?.result?.isError), text: String(rpc?.result?.content?.[0]?.text ?? '') };
    };

    const getR = await callTool('color-get', { clipId: 'b' }, 2);
    assert.equal(getR.isError, false, getR.text);
    const getJson = JSON.parse(getR.text);
    assert.equal(typeof getJson.stateRev, 'string');
    assert.ok(getJson.stateRev.length > 0);
    assert.ok(Array.isArray(getJson.availableLuts));
    assert.deepEqual(Object.keys(getJson.adjust).sort(), [...EXPECTED_ADJUST_KEYS].sort());
    for (const k of EXPECTED_ADJUST_KEYS) assert.equal(typeof getJson.adjust[k], 'number');
    assert.equal(getJson.adjust['soft-contrast'], 0);
    const getAns = await runAction(actionsByName['color-get'], { clipId: 'b' }, ctx);
    assert.equal(getAns.ok, true);
    assert.deepEqual(JSON.parse(getAns.lines.join('\n')), getAns.data);

    const measureR = await callTool('color-measure', { clipId: 'b', sourceTime: 0.5 }, 3);
    assert.equal(measureR.isError, false, measureR.text);
    const measureJson = JSON.parse(measureR.text);
    assert.equal(typeof measureJson.luma?.p0_5, 'number');
    assert.equal(typeof measureJson.luma?.p99_5, 'number');
    assert.equal(typeof measureJson.clippedPct, 'number');
    assert.equal(typeof measureJson.crushedPct, 'number');
    assert.ok(Array.isArray(measureJson.balanceRG) && measureJson.balanceRG.length === 3);
    assert.ok(Array.isArray(measureJson.balanceBG) && measureJson.balanceBG.length === 3);
    assert.equal(measureJson.skin?.refDeg, 123);
    const measureAns = await runAction(actionsByName['color-measure'], { clipId: 'b', sourceTime: 0.5 }, ctx);
    assert.equal(measureAns.ok, true);
    assert.deepEqual(JSON.parse(measureAns.lines.join('\n')), measureAns.data);

    const before = treeOf(root);
    const setR = await callTool('color-set', { clipId: 'b', baseRev: getJson.stateRev, contrast: 10, reason: 'mcp json lines test' }, 4);
    assert.equal(setR.isError, true, 'cut_color-set must be flagged as an error');
    assert.match(setR.text, /已停用/);
    assert.match(setR.text, /color-filter-apply/);
    assert.deepEqual(treeOf(root), before, 'MCP color-set refusal must not write anything');

    const applyR = await callTool('color-filter-apply', {
      kind: 'add', clipId: 'b', baseRev: getJson.stateRev, label: 'MCP 曲线',
      reason: 'mcp json test', contrast: 10, 'soft-contrast': -40, curves: { master: [[0, 0], [0.4, 0.35], [1, 1]] },
    }, 5);
    assert.equal(applyR.isError, false, applyR.text);
    assert.match(applyR.text, /胶囊/, 'MCP result must announce the timeline capsule');
    assert.match(applyR.text, /filterId=/);
    const g2 = JSON.parse((await callTool('color-get', { clipId: 'b' }, 6)).text);
    assert.equal(g2.ledger.filters.length, 1);
    assert.match(g2.ledger.filters[0].filterId, /^[0-9a-f]+$/);
    assert.equal(g2.ledger.filters[0].label, 'MCP 曲线');
    assert.equal(g2.ledger.filters[0].baseParams.adjust['soft-contrast'], -40);
    assert.equal(g2.ledger.filters[0].baseParams.adjust.contrast, 10);
    assert.deepEqual(g2.adjust, getJson.adjust, 'an AI filter must leave manual sliders unchanged');
    assert.equal(g2.ledger.filters[0].origin, 'agent');
    assert.ok(g2.chain.some((/** @type {string} */ p) => /^looks\/fx-[0-9a-f]+\.ctf$/.test(p)));
    assert.ok(existsSync(join(root, g2.ledger.filters[0].layerPath)));
  });
});

describe('cut color-get structured fields & legacy read-only surfaces', () => {
  /** @type {string} */
  let tmpRoot;
  /** @type {string} */
  let tmpHome;
  /** @type {string | undefined} */
  let prevHome;
  /** @type {Record<string, import('../../../packages/openfilm/src/actions.mjs').Action>} */
  let actionsByName;
  /** @type {{ project: string, cwd: string }} */
  let proj;

  before(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'cut-color-fields-'));
    tmpHome = mkdtempSync(join(tmpdir(), 'cut-color-fields-home-'));
    prevHome = process.env.OPENFILM_HOME;
    process.env.OPENFILM_HOME = tmpHome;
    proj = { project: tmpRoot, cwd: tmpRoot };
    writeFilm(tmpRoot, [
      { id: 'v', src: 'assets/v.mp4', at: 0, time: [0, 2] },
      { id: 's', src: 'assets/p.png', at: 2, time: [0, 4] },
    ]);
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
    const parsed = actionsOf(manifest.extensions['dev.openfilm'].actions, 'cut', CUT_DIR, { own: true });
    actionsByName = Object.fromEntries(parsed.map((a) => [a.name, a]));
  });

  after(() => {
    if (prevHome === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = prevHome;
    rmSync(tmpRoot, { recursive: true, force: true });
    rmSync(tmpHome, { recursive: true, force: true });
  });

  /** @param {string} clipId */
  const get = async (clipId) => {
    const r = await runAction(actionsByName['color-get'], { clipId }, proj);
    assert.equal(r.ok, true, r.lines.join('; '));
    return /** @type {any} */ (r.data);
  };

  it('exposes hsl, curves, hueCurves, wheels in color-get and keeps legacy color-set schema keys for the redirect', async () => {
    const props = actionsByName['color-set'].input.properties;
    for (const k of ['hsl', 'curves', 'hueCurves', 'wheels', 'removeLut']) {
      assert.ok(props[k], `color-set schema missing structured field '${k}'`);
    }
    assert.equal(props.removeLut.type, 'boolean');
    assert.equal(props.hsl.additionalProperties, false);
    assert.equal(props.curves.additionalProperties, false);
    assert.equal(props.hueCurves.additionalProperties, false);
    assert.equal(props.wheels.additionalProperties, false);
    assert.equal(actionsByName['color-set'].input.additionalProperties, false);

    const gv = await get('v');
    assert.deepEqual(gv.hsl.red, { hue: 0, saturation: 0, lightness: 0 });
    assert.deepEqual(gv.curves.master, [[0, 0], [0.5, 0.5], [1, 1]]);
    assert.deepEqual(gv.curves.red, [[0, 0], [0.5, 0.5], [1, 1]]);
    assert.ok(Array.isArray(gv.hueCurves.hueSat) && gv.hueCurves.hueSat.length === 6);
    assert.ok(gv.hueCurves.hueSat.every((/** @type {number[]} */ p) => p[1] === 1));
    assert.deepEqual(gv.wheels.shadows, { r: 1, g: 1, b: 1, m: 1 });
    assert.deepEqual(gv.wheels.midtones, { r: 1, g: 1, b: 1, m: 1 });
    assert.deepEqual(gv.wheels.highlights, { r: 1, g: 1, b: 1, m: 1 });
    assert.equal(gv.clips[0].kind, 'video');
    assert.deepEqual(gv.clips[0].hsl, gv.hsl);
    assert.deepEqual(gv.clips[0].curves, gv.curves);
    assert.deepEqual(gv.clips[0].hueCurves, gv.hueCurves);
    assert.deepEqual(gv.clips[0].wheels, gv.wheels);

    const gs = await get('s');
    assert.equal(gs.clips[0].kind, 'still');
    assert.deepEqual(gs.curves.master, [[0, 0], [0.5, 0.5], [1, 1]]);
  });

  it('color-get reads a structured manual layer (person inspector grade) without creating any capsule', async () => {
    let manual = withAdjust(null, { exposure: 0.25, contrast: 8 }, 'shot-v');
    manual = withCurves(manual, { master: [[0, 0], [0.4, 0.35], [1, 1]] }, 'shot-v');
    manual = withHsl(manual, { red: { hue: 12, saturation: 20, lightness: 0 }, blue: { hue: 0, saturation: 0, lightness: -15 } }, 'shot-v');
    manual = withHueCurves(manual, { hueSat: [[0, 1], [0.5, 1.3], [1, 1]] }, 'shot-v');
    manual = withWheels(manual, { shadows: { r: 1.05, g: 1, b: 0.95, m: 1 }, midtones: { r: 1, g: 1, b: 1, m: 1.1 } }, 'shot-v');
    await attachManualLayer(tmpRoot, 'v', manual);

    const g = await get('v');
    assert.ok(Math.abs(g.adjust.exposure - 0.25) < 1e-6);
    assert.equal(g.adjust.contrast, 8);
    assertPointsClose(g.curves.master, [[0, 0], [0.4, 0.35], [1, 1]]);
    assert.equal(g.hsl.red.hue, 12);
    assert.equal(g.hsl.red.saturation, 20);
    assert.equal(g.hsl.blue.lightness, -15);
    assertPointsClose(g.hueCurves.hueSat, [[0, 1], [0.5, 1.3], [1, 1]]);
    assert.equal(g.wheels.shadows.r, 1.05);
    assert.equal(g.wheels.midtones.m, 1.1);
    assert.deepEqual(g.ledger.filters, [], 'manual structured grade must not appear as a capsule');
  });

  it('refuses legacy structured color-set writes (hsl/curves/hueCurves/wheels/LUT) without touching disk', async () => {
    const g = await get('v');
    const baseRev = g.stateRev;
    const before = treeOf(tmpRoot);
    const legacy = [
      { exposure: 0.25, curves: { master: [[0, 0], [0.4, 0.35], [1, 1]] } },
      { hsl: { red: { hue: 12, saturation: 20 } } },
      { hueCurves: { hueSat: [[0, 1], [0.5, 1.3], [1, 1]] } },
      { wheels: { shadows: { r: 1.05 } } },
      { removeLut: true },
    ];
    for (const extra of legacy) {
      const res = await colorSet({ clipId: 'v', baseRev, ...extra }, proj);
      assert.equal(res.ok, false, `expected retired refusal for ${JSON.stringify(extra)}`);
      assert.equal(/** @type {any} */ (res.data)?.code, 'color-set-retired');
      assert.match(res.lines.join(' '), /color-filter-apply/);
      assert.deepEqual(treeOf(tmpRoot), before, `refused color-set touched disk: ${JSON.stringify(extra)}`);
    }
  });
});

describe('cut library filters read + legacy color-set refusal', () => {
  /** @type {string} */
  let tmpRoot;
  /** @type {string} */
  let tmpHome;
  /** @type {string} */
  let tmpLib;
  /** @type {string | undefined} */
  let prevHome;
  /** @type {string | undefined} */
  let prevShared;
  /** @type {string | undefined} */
  let prevBuiltIn;
  /** @type {Record<string, import('../../../packages/openfilm/src/actions.mjs').Action>} */
  let actionsByName;
  /** @type {{ project: string, cwd: string }} */
  let proj;

  const WARM_ID = 'filters/warm-film';
  const COOL_ID = 'filters/cool-night';

  before(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'cut-filter-act-'));
    tmpHome = mkdtempSync(join(tmpdir(), 'cut-filter-home-'));
    tmpLib = mkdtempSync(join(tmpdir(), 'cut-filter-lib-'));
    prevHome = process.env.OPENFILM_HOME;
    prevShared = process.env.OPENFILM_SHARED_HOME;
    prevBuiltIn = process.env.OPENFILM_BUILT_IN_LIBRARY;
    process.env.OPENFILM_HOME = tmpHome;
    process.env.OPENFILM_SHARED_HOME = tmpHome;
    process.env.OPENFILM_BUILT_IN_LIBRARY = tmpLib;
    proj = { project: tmpRoot, cwd: tmpRoot };

    const warmGrade = { mix: [1.05, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.95, 0], sat: 0.9 };
    const coolGrade = { sat: 1.1, all: Array.from({ length: 17 }, (_, i) => Math.round((i / 16) * 1000) / 1000) };
    writeFileSync(join(tmpLib, 'index.json'), JSON.stringify({
      version: 1,
      groups: {},
      items: [
        { id: WARM_ID, cat: 'filter', kind: 'look', name: { en: 'Warm Film', 'zh-CN': '暖调胶片' }, grade: warmGrade },
        { id: COOL_ID, cat: 'filter', kind: 'look', name: { en: 'Cool Night', 'zh-CN': '冷夜' }, grade: coolGrade },
        { id: 'texts/plain', cat: 'text', kind: 'textstyle', name: { en: 'Plain' }, vars: { '--a': 'b' } },
      ],
    }), 'utf8');

    writeFilm(tmpRoot, [
      { id: 'v', src: 'assets/v.mp4', at: 0, time: [0, 2] },
      { id: 'p', src: 'assets/p.png', at: 2, time: [0, 4] },
    ]);
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
    const parsed = actionsOf(manifest.extensions['dev.openfilm'].actions, 'cut', CUT_DIR, { own: true });
    actionsByName = Object.fromEntries(parsed.map((a) => [a.name, a]));
  });

  after(() => {
    if (prevHome === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = prevHome;
    if (prevShared === undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = prevShared;
    if (prevBuiltIn === undefined) delete process.env.OPENFILM_BUILT_IN_LIBRARY; else process.env.OPENFILM_BUILT_IN_LIBRARY = prevBuiltIn;
    rmSync(tmpRoot, { recursive: true, force: true });
    rmSync(tmpHome, { recursive: true, force: true });
    rmSync(tmpLib, { recursive: true, force: true });
  });

  /** @param {string} clipId */
  const get = async (clipId) => {
    const r = await runAction(actionsByName['color-get'], { clipId }, proj);
    assert.equal(r.ok, true, r.lines.join('; '));
    return /** @type {any} */ (r.data);
  };

  it('exposes real library filters in color-get and refuses legacy color-set filter writes without touching disk', async () => {
    const props = actionsByName['color-set'].input.properties;
    assert.ok(props.filter, 'color-set schema missing filter');
    assert.ok(props.filterAmount, 'color-set schema missing filterAmount');
    assert.ok(props.removeFilter, 'color-set schema missing removeFilter');
    assert.equal(props.filter.type, 'string');
    assert.equal(props.filterAmount.minimum, 0);
    assert.equal(props.filterAmount.maximum, 1);
    assert.equal(props.removeFilter.type, 'boolean');
    assert.equal(actionsByName['color-set'].input.additionalProperties, false);

    const g = await get('v');
    assert.ok(Array.isArray(g.availableFilters), 'color-get should expose availableFilters');
    const ids = g.availableFilters.map((/** @type {any} */ f) => f.id).sort();
    assert.deepEqual(ids, [COOL_ID, WARM_ID].sort());
    const warm = g.availableFilters.find((/** @type {any} */ f) => f.id === WARM_ID);
    assert.equal(warm.slug, 'warm-film');
    assert.equal(warm.title, 'Warm Film');
    assert.equal(warm.cid, null);
    assert.equal(g.filter, null);
    const gs = await get('p');
    assert.equal(gs.clips[0].kind, 'still');
    assert.ok(Array.isArray(gs.availableFilters));

    const before = treeOf(tmpRoot);
    for (const extra of [
      { filter: WARM_ID },
      { filter: WARM_ID, filterAmount: 0.6 },
      { filterAmount: 0.4 },
      { removeFilter: true },
      { filter: 'not-in-library' },
    ]) {
      const res = await colorSet({ clipId: 'v', baseRev: g.stateRev, ...extra }, proj);
      assert.equal(res.ok, false, `expected retired refusal for ${JSON.stringify(extra)}`);
      assert.equal(/** @type {any} */ (res.data)?.code, 'color-set-retired');
      assert.match(res.lines.join(' '), /color-filter-apply/);
      assert.deepEqual(treeOf(tmpRoot), before, `refused color-set filter write touched disk: ${JSON.stringify(extra)}`);
    }
  });
});

describe('cut shot match read + legacy color-set refusal', () => {
  /** @type {string} */
  let tmpRoot;
  /** @type {string} */
  let tmpHome;
  /** @type {string | undefined} */
  let prevHome;
  /** @type {string | undefined} */
  let prevShared;
  /** @type {Record<string, import('../../../packages/openfilm/src/actions.mjs').Action>} */
  let actionsByName;
  /** @type {{ project: string, cwd: string }} */
  let proj;

  before(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'cut-match-act-'));
    tmpHome = mkdtempSync(join(tmpdir(), 'cut-match-home-'));
    prevHome = process.env.OPENFILM_HOME;
    prevShared = process.env.OPENFILM_SHARED_HOME;
    process.env.OPENFILM_HOME = tmpHome;
    process.env.OPENFILM_SHARED_HOME = tmpHome;
    proj = { project: tmpRoot, cwd: tmpRoot };
    writeFilm(tmpRoot, [
      { id: 'a', src: 'assets/src.mp4', at: 0, time: [0, 2] },
      { id: 'p', src: 'assets/p.png', at: 2, time: [0, 4] },
    ]);
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
    const parsed = actionsOf(manifest.extensions['dev.openfilm'].actions, 'cut', CUT_DIR, { own: true });
    actionsByName = Object.fromEntries(parsed.map((a) => [a.name, a]));
  });

  after(() => {
    if (prevHome === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = prevHome;
    if (prevShared === undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = prevShared;
    rmSync(tmpRoot, { recursive: true, force: true });
    rmSync(tmpHome, { recursive: true, force: true });
  });

  it('exposes match state in color-get and refuses legacy color-set match writes without touching disk', async () => {
    const props = actionsByName['color-set'].input.properties;
    for (const k of ['matchReference', 'matchStrength', 'protectSkin', 'removeMatch']) assert.ok(props[k], `color-set schema missing ${k}`);
    assert.equal(props.matchReference.type, 'string');
    assert.equal(props.matchStrength.minimum, 0);
    assert.equal(props.matchStrength.maximum, 1);
    assert.equal(props.protectSkin.type, 'boolean');
    assert.equal(props.removeMatch.type, 'boolean');
    assert.equal(actionsByName['color-set'].input.additionalProperties, false);

    const g0r = await runAction(actionsByName['color-get'], { clipId: 'a' }, proj);
    assert.equal(g0r.ok, true, g0r.lines.join('; '));
    const g0 = /** @type {any} */ (g0r.data);
    assert.deepEqual(g0.match, { applied: false, layer: null, cdl: null });

    const before = treeOf(tmpRoot);
    for (const extra of [
      { matchReference: 'assets/ref.png', matchStrength: 0.8, protectSkin: true },
      { removeMatch: true },
      { matchReference: '../outside.png' },
      { matchReference: 'https://example.com/ref.png' },
      { matchStrength: 0.5 },
      { protectSkin: false },
      { matchValue: 1 },
    ]) {
      const res = await colorSet({ clipId: 'a', baseRev: g0.stateRev, ...extra }, proj);
      assert.equal(res.ok, false, `expected retired refusal for ${JSON.stringify(extra)}`);
      assert.equal(/** @type {any} */ (res.data)?.code, 'color-set-retired');
      assert.match(res.lines.join(' '), /color-filter-apply/);
      assert.deepEqual(treeOf(tmpRoot), before, `refused color-set match write touched disk: ${JSON.stringify(extra)}`);
    }
  });

  it('color-get reads a copied fixed match from the active chain only', async () => {
    const root = join(tmpRoot, 'copied-match');
    const path = 'looks/match-parent.2.ctf';
    const mark = `--of-match-file: parent ${encodeURIComponent(path)}`;
    writeFilm(root, [
      { id: 'copy', src: 'assets/src.mp4', at: 0, time: [0, 2], style: withChain(mark, [path]) },
      { id: 'cleared', src: 'assets/src.mp4', at: 2, time: [0, 2], style: withChain(mark, ['looks/match-group.ctf']) },
    ]);
    const result = await colorGet({ clipIds: ['copy', 'cleared'] }, { project: root, cwd: root });
    assert.ok(result.ok, result.lines.join('; '));
    const clips = /** @type {any} */ (result.data).clips;
    assert.deepEqual(clips.map((/** @type {any} */ c) => c.match.layer), [path, null]);
  });

  it('color-get distinguishes a legacy split reference from a shared layer by its saved match', async () => {
    const { cdlXml, newCtf, setOp } = await import('openfilm/color');
    const root = join(tmpRoot, 'split-match');
    const paths = ['looks/match-parent.ctf', 'looks/match-group.ctf'];
    const ids = ['copy', 'grouped'];
    writeFilm(root, ids.map((id, i) => ({ id, src: 'assets/src.mp4', at: 2 * i, time: [0, 2], style: withChain(null, [paths[i]]) })));
    mkdirSync(join(root, 'looks'), { recursive: true });
    const saved = cdlXml('match-cdl', { saturation: 1, description: 'OpenFilm match v1 80 1 1 1 0 0 0 1 1 1 1' });
    writeFileSync(join(root, paths[0]), setOp(newCtf('match-parent'), 'match-cdl', saved));
    writeFileSync(join(root, paths[1]), withAdjust(null, { exposure: 0.3 }, 'match-group'));
    const result = await colorGet({ clipIds: ids }, { project: root, cwd: root });
    assert.ok(result.ok, result.lines.join('; '));
    const clips = /** @type {any} */ (result.data).clips;
    assert.deepEqual(clips.map((/** @type {any} */ c) => c.match.layer), [paths[0], null]);
  });

  it('color-get follows the active match URL for encoded, shared legacy and disambiguated layers', async () => {
    const paths = ['looks/match-x-613a62.ctf', 'looks/match-a-b.ctf', 'looks/match-a.1.ctf'];
    const ids = ['a:b', 'a-b', 'a'];
    const root = join(tmpRoot, 'match-paths');
    writeFilm(root, ids.map((id, i) => ({ id, src: 'assets/src.mp4', at: 2 * i, time: [0, 2], style: withChain(null, [paths[i]]) })));
    const result = await colorGet({ clipIds: ids }, { project: root, cwd: root });
    assert.ok(result.ok, result.lines.join('; '));
    const clips = /** @type {any} */ (result.data).clips;
    assert.deepEqual(clips.map((/** @type {any} */ c) => c.match.layer), paths);
  });
});
