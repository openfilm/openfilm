import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../server/ops.mjs';
import { chainOf, chainOrderIssues } from 'openfilm/color';
import { preserveCurrentFxInStyle, rebaseChainStyleOps } from './lut-undo-merge.ts';

const fx = 'looks/fx-a1b2c3d4.ctf';
const baseChain = 'url(looks/in-rec709.ctf) url(looks/shot-c1.ctf) url(looks/out-rec709.ctf)';
const withFxChain = `url(looks/in-rec709.ctf) url(${fx}) url(looks/shot-c1.ctf) url(looks/out-rec709.ctf)`;

test('preserveCurrentFxInStyle keeps agent fx URL on current chain while undo restores old non-fx style', () => {
  const current = `--of-lut: ${withFxChain}; opacity: 1`;
  const oldTarget = `--of-lut: ${baseChain}; opacity: 0.5`;
  const merged = preserveCurrentFxInStyle(current, oldTarget, 'c1')!;
  const ch = chainOf(merged);
  assert.ok(ch.includes(fx), 'fx URL preserved after old style undo');
  assert.ok(merged.includes('opacity: 0.5'), 'other CSS declarations still undone to target');
  assert.ok(ch.indexOf(fx) < ch.indexOf('looks/shot-c1.ctf'), 'fx stays before ownLayer');
  assert.deepEqual(chainOrderIssues(ch) || [], []);

  // Negative control: without merge, applying old target style wipes fx URL
  assert.ok(!chainOf(oldTarget).includes(fx), 'negative control confirms raw inverse target would clobber fx');

  // When no fx on current chain, target returned untouched (same reference)
  assert.equal(preserveCurrentFxInStyle(baseChain, oldTarget, 'c1'), oldTarget);
  // When target already has fx, unchanged
  assert.equal(preserveCurrentFxInStyle(withFxChain, `--of-lut: ${withFxChain}`, 'c1'), `--of-lut: ${withFxChain}`);
});

test('rebaseChainStyleOps protects fields and props style ops during undo and leaves non-style ops alone', () => {
  const film = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ id: 'c1', src: 'a.mp4', at: 0, style: `--of-lut: ${withFxChain}` }] }],
  } as never;
  const undoOps = [{ op: 'fields', clip: 'c1', fields: { style: `--of-lut: ${baseChain}` } }] as never;
  const rebased = rebaseChainStyleOps(film, undoOps) as typeof undoOps;
  assert.notEqual(rebased, undoOps);
  const after = applyOps(structuredClone(film) as never, rebased as never) as { tracks: Array<{ clips: Array<{ style?: string }> }> };
  assert.ok(chainOf(after.tracks[0].clips[0].style).includes(fx), 'applied undo result still contains fx URL');

  // props style undo also rebased
  const propOps = [{ op: 'props', edits: [{ clip: 'c1', prop: 'style', value: `--of-lut: ${baseChain}` }] }] as never;
  const rProp = rebaseChainStyleOps(film, propOps) as typeof propOps;
  assert.ok(String(rProp[0].edits[0].value).includes(fx));

  // Non-style op untouched (same reference)
  const other = [{ op: 'fields', clip: 'c1', fields: { volume: 0.5 } }] as never;
  assert.equal(rebaseChainStyleOps(film, other), other);
});
