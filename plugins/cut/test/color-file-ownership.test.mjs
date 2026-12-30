import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { registerHooks } from 'node:module';
import { applyOps } from '@openfilm/film';
import { adjustOf, cdlXml, chainOf, compile, elementsOf, newCtf, ownIn, parseColorTransform, setOp, withAdjust } from 'openfilm/color';
import { adjustWrite, canWriteColorFiles, clipAdjust, colorPaths, composeColorWrites, copyWrite, draftOf, lookOf, lookWrite, prepareColorWrite, thenWrite } from '../src/lib/clip-color.ts';
import { attrsOf, pasteAttrs } from '../src/lib/clip-attrs.ts';
import { replaceClip } from '../src/lib/clip-replace.ts';
import { momentWrite, together } from '../src/lib/color-moment.ts';
import { clearMatchWrite, matchWrite, savedMatch } from '../src/lib/match-layer.ts';

// Run the editor's actual file journal. Only the Vite raw imports and HTTP transport are replaced.
const hook = registerHooks({
  resolve(spec, context, next) {
    if (context.parentURL?.endsWith('/color-files.ts') && (spec.endsWith('?raw') || spec === '@openfilm/film/page' || spec === 'openfilm/studio')) {
      return { url: `fixture:${spec}`, shortCircuit: true };
    }
    return next(spec, context);
  },
  load(url, context, next) {
    if (!url.startsWith('fixture:')) return next(url, context);
    const source = url.endsWith('?raw') ? `export default ${JSON.stringify(readFileSync(new URL(`../../../packages/openfilm/src/color/transforms/${url.split('/').pop().slice(0, -4)}`, import.meta.url), 'utf8'))}`
      : url.endsWith('studio') ? 'export class ApiError extends Error {}' : 'export const filmApi = globalThis.colorTestApi';
    return { format: 'module', source, shortCircuit: true };
  },
});
const api = globalThis.colorTestApi = {};
const { colorFilesChanged, readColorTexts, writeColorFiles, STANDARD } = await import('../src/lib/color-files.ts');
hook.deregister();
delete globalThis.colorTestApi;

const fit = { base: { slope: [1, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1.1 }, strength: 80 };
const shot = (id, layer, src = 'other.mp4') => ({ id, src, time: [0, 4], style: `--of-lut: url(looks/in-rec709.ctf) url(looks/shot-${layer}.ctf) url(looks/out-rec709.ctf)` });
const grade = (layer, exposure, old) => {
  const t = exposure ? withAdjust(null, { exposure }, 'shot-' + layer) : newCtf('shot-' + layer);
  return old ? setOp(t, 'match', cdlXml('match', { saturation: 0.3 })) : t;
};
let serial = 0;
function project(clips, files, key = p => p.toLowerCase()) {
  const id = `ownership-${++serial}`;
  const disk = new Map(Object.entries({ ...STANDARD, ...files }).map(([p, text]) => [key(p), text]));
  const read = p => p && disk.get(key(p)) || null;
  let film = { tracks: [{ clips }] };
  const all = () => film.tracks[0].clips, get = name => all().find(c => c.id === name);
  const writes = [];
  api.readPage = async (_, p) => read(p) == null ? null : { text: read(p), rev: read(p) };
  api.writePage = async (_, p, text, expected) => {
    assert.equal(read(p), expected, `unexpected revision for ${p}`);
    writes.push(key(p));
    if (text == null) disk.delete(key(p)); else disk.set(key(p), text);
    return text;
  };
  // Parsing the same standard input/output transforms on every undo dominates this matrix.
  const transforms = new Map();
  const state = name => {
    const clip = get(name), chain = chainOf(clip.style), path = ownIn(chain, name), layer = read(path), rgb = [];
    compile(chain.flatMap(p => {
      const value = read(p);
      if (!transforms.has(value)) transforms.set(value, parseColorTransform(value, p));
      return transforms.get(value);
    }))(0.7, 0.25, 0.18, rgb);
    return { chain, path, exposure: adjustOf(layer).exposure, rgb: rgb.map(v => Math.round(255 * v)),
      old: layer ? elementsOf(layer).filter(e => e.name === 'match').map(e => layer.slice(e.from, e.to)) : [],
      fits: chain.filter(p => p.startsWith('looks/match-')).map(p => savedMatch(read(p))), files: chain.map(read) };
  };
  const snapshot = () => ({ film: structuredClone(film), files: [...disk].sort(), states: all().map(c => state(c.id)) });
  const journal = [];
  async function change(targets, asked, ops = []) {
    const peers = all().filter(c => !targets.includes(c.id)).map(c => [c.id, state(c.id)]);
    const before = snapshot();
    const w = asked && await prepareColorWrite(asked, all(), paths => readColorTexts(id, paths));
    if (w) assert.ok(canWriteColorFiles(w, all()), 'commit refused');
    const step = await writeColorFiles(id, w?.files ?? []);
    assert.notEqual(typeof step, 'string', String(step));
    if (w) {
      const edits = w.styles.map(s => {
        if (s.expect !== undefined) assert.equal(get(s.id).style ?? null, s.expect);
        return { clip: s.id, prop: 'style', value: s.style };
      });
      if (edits.length) ops.push({ op: 'props', edits });
    }
    film = applyOps(structuredClone(film), ops);
    const after = snapshot();
    async function check(expected) {
      for (const [name, previous] of peers) assert.deepEqual(state(name), previous, `changed unselected clip ${name}`);
      assert.deepEqual(snapshot(), expected);
      for (const clip of all()) {
        const text = await readColorTexts(id, colorPaths(clip));
        assert.equal(clipAdjust(clip, text).exposure, state(clip.id).exposure, `inspector ${clip.id}`);
      }
    }
    const replay = async direction => {
      const expected = direction === 'undo' ? before : after;
      assert.equal(await step[direction](), null);
      film = structuredClone(expected.film);
      await check(expected);
    };
    await check(after);
    await replay('undo');
    await replay('redo');
    journal.push(replay);
  }
  return { all, get, state, read, writes, change,
    async history() {
      for (const replay of [...journal].reverse()) await replay('undo');
      for (const replay of journal) await replay('redo');
    },
    async match(names, warm = false, strength = 80) {
      const clips = names.map(get), text = await readColorTexts(id, warm ? [...disk.keys()] : clips.flatMap(c => chainOf(c.style)));
      await change(names, matchWrite(clips, text, new Map(names.map(name => [name, { ...fit, strength: name === 'x-613a62' ? 36 : strength }])), STANDARD, all()));
    },
    async edit(name, exposure) {
      const clip = get(name), text = await readColorTexts(id, colorPaths(clip));
      await change([name], adjustWrite([clip], text, () => ({ exposure }), STANDARD));
      assert.equal(state(name).exposure, exposure);
    },
  };
}

for (const [parent, child] of [['x-41', 'A'], ['A', 'a'], ['x-666f6f2d32', 'foo-2']]) {
  test(`insert ${child}.mp4 from ${parent}, match, adjust, reopen and retune`, async () => {
    const p = project([shot(parent, parent, child + '.mp4')], { [`looks/shot-${parent}.ctf`]: grade(parent, 0.8) });
    await p.change([], null, [{ op: 'insert', from: parent, track: 0 }]);
    assert.equal(p.all()[1].id, child);
    await p.match([child]);
    await p.edit(child, 1.25);
    await p.match([child], false, 45);
    assert.deepEqual(p.state(child).fits, [{ ...fit, strength: 45 }]);
    assert.deepEqual([p.state(parent).exposure, p.state(parent).rgb], [0.8, [218, 91, 70]]);
    await p.history();
  });
}

for (const mode of ['plain reset', 'clear', 'bare', 'shared reset', 'migration', 'cold', 'warm']) {
  test(`old three-moment match → fixed → manual (${mode})`, async () => {
    const plain = mode === 'plain reset', id = plain ? 'other' : 'a:b', peer = plain ? 'copy' : 'a-b', layer = plain ? id : peer;
    const exposure = mode === 'bare' ? 0 : 0.3;
    const clips = [shot(id, layer), shot(peer, layer)];
    const files = { [`looks/shot-${layer}.ctf`]: grade(layer, exposure, true) };
    const guards = ['looks/shot-x-613a62.2.ctf', 'looks/match-x-613a62.ctf'];
    const occupied = ['cold', 'warm'].includes(mode);
    if (occupied) {
      for (const suffix of ['', '.1']) {
        const path = `x-613a62${suffix}`;
        clips.push(shot(`reserved${suffix}`, path));
        files[`looks/shot-${path}.ctf`] = grade(path, -0.5);
      }
      for (const path of guards) files[path] = grade('unreferenced', -1);
    }
    const p = project(clips, files);
    assert.deepEqual(p.state(peer).rgb, exposure ? [126, 92, 83] : [115, 82, 74]);
    await p.match([id], mode === 'warm');
    assert.deepEqual([p.state(id).exposure, p.state(id).old, p.state(id).fits], [exposure, [], [fit]]);
    if (mode === 'clear') await p.change([id], clearMatchWrite([p.get(id)]));
    if (mode.endsWith('reset')) {
      await p.edit(id, 0);
      assert.equal(p.state(id).path, null);
    }
    await p.edit(id, 1.25);
    assert.deepEqual([p.state(id).old, p.state(id).fits], [[], mode === 'clear' ? [] : [fit]]);
    await p.history();
    if (occupied) for (const path of guards) {
      assert.ok(!p.writes.includes(path), `overwrote ${path}`);
      assert.equal(p.read(path), files[path]);
    }
  });
}

for (const [id, peer] of [['v1', 'copy'], ['a:b', 'a-b'], ['a-b', 'a:b'], ['A', 'a'], ['x-613a62', 'a:b']]) {
  for (const action of ['split', 'paste attributes', 'copy grade', 'replace media', 'clear and edit', 'retune copy']) {
    test(`${id} beside ${peer}: ${action}`, async () => {
      const layer = id.replace(':', '-'), clips = [shot(id, layer), shot('donor', 'donor')];
      if (action !== 'split' && action !== 'retune copy') clips.push(shot(peer, layer));
      const p = project(clips, { [`looks/shot-${layer}.ctf`]: grade(layer, 0.3, true), 'looks/shot-donor.ctf': grade('donor', 0.8) });
      if (action === 'split' || action === 'retune copy') {
        if (action === 'retune copy') await p.match([id]);
        await p.change([id], null, [{ op: 'split', clip: id, at: 2, time: [0, 2], restTime: [2, 4], restId: peer }]);
        assert.deepEqual(p.state(peer), p.state(id));
        if (action === 'retune copy') {
          await p.match([peer], false, 52);
          assert.deepEqual(p.state(peer).fits, [{ ...fit, strength: 52 }]);
        }
      } else if (action === 'replace media') {
        const { edits } = replaceClip(p.get(id), 4000, { path: 'new.mp4', kind: 'video', durationMs: 4500 });
        await p.change([id], null, [{ op: 'props', edits: edits.map(e => ({ clip: id, ...e })) }]);
        assert.equal(p.get(id).src, 'new.mp4');
      } else if (action === 'clear and edit') {
        await p.match([id]);
        await p.change([id], clearMatchWrite([p.get(id)]));
        assert.deepEqual(p.state(id).fits, []);
      } else {
        const donor = p.get('donor'), clip = p.get(id);
        if (action === 'copy grade') await p.change([id], copyWrite(donor, [clip], p.read, STANDARD));
        else {
          const attrs = attrsOf(donor), edits = pasteAttrs(attrs, new Set(['color']), [{ loc: '0:0', clip, lengthS: 4 }]);
          assert.ok(attrs.shot && attrs.color);
          const style = edits.find(e => e.prop === 'style')?.value ?? clip.style;
          await p.change([id], lookWrite([{ id, style }], lookOf(donor, p.read), p.read, STANDARD));
        }
        assert.equal(p.state(id).exposure, 0.8);
      }
      await p.edit(id, 1.25);
      await p.history();
    });
  }
}

for (const pair of [['a:b', 'x-613a62'], ['a:b', 'a-b'], ['A', 'a']]) for (const reverse of [false, true]) {
  test(`batch ${pair.join(' / ')} ${reverse ? 'BA' : 'AB'}: migrate then edit both and either`, async () => {
    const [a, b] = pair, ids = reverse ? [b, a] : pair;
    const p = project([shot(a, 'a-b'), shot(b, 'parent'), shot('watch', 'a-b')], {
      'looks/shot-a-b.ctf': grade('a-b', 0.3, true), 'looks/shot-parent.ctf': grade('parent', 0.8, true),
    });
    await p.match(ids);
    assert.deepEqual(pair.map(id => p.state(id).exposure), [0.3, 0.8]);
    assert.notEqual(p.state(a).path.toLowerCase(), p.state(b).path.toLowerCase());
    await p.change(ids, together(ids.map(name => adjustWrite([p.get(name)], p.read, () => ({ exposure: name === a ? 1.3 : 1.8 }), STANDARD))));
    assert.deepEqual(pair.map(id => p.state(id).exposure), [1.3, 1.8]);
    await p.edit(a, 1.25);
    await p.history();
  });
}

for (const mode of ['then', 'compose']) for (const reverse of [false, true]) {
  test(`${mode} keeps distinct drafts with identical proposed filenames (${reverse ? 'BA' : 'AB'})`, async () => {
    const p = project([shot('a:b', 'one'), shot('a-b', 'two'), shot('other', 'one')], {
      'looks/shot-one.ctf': grade('one', 0.3, true), 'looks/shot-two.ctf': grade('two', 0.8, true),
    });
    const ids = reverse ? ['a-b', 'a:b'] : ['a:b', 'a-b'];
    const clips = ids.map(p.get);
    const first = (cs, read) => adjustWrite(cs, read, () => ({ contrast: 20 }), STANDARD);
    const second = (cs, read) => adjustWrite(cs, read, () => ({ temperature: 12 }), STANDARD);
    const w = mode === 'then' ? thenWrite(first(clips, p.read), clips, p.read, second)
      : composeColorWrites(clips, [first, second], p.read);
    await p.change(ids, w);
    assert.deepEqual(['a:b', 'a-b'].map(id => p.state(id).exposure), [0.3, 0.8]);
    for (const id of ids) {
      const adj = clipAdjust(p.get(id), p.read);
      assert.deepEqual([adj.contrast, adj.temperature], [20, 12]);
    }
    await p.history();
  });
}

test('multiple unread suffixes are occupied on disk for both shot and match', async () => {
  const guards = Object.fromEntries(['shot', 'match'].flatMap(role => ['', '.1', '.2', '.3'].map(suffix =>
    [`looks/${role}-x-613a62${suffix}.ctf`, grade('guard', -1)])));
  const p = project([shot('a:b', 'a-b'), shot('a-b', 'a-b')], { ...guards, 'looks/shot-a-b.ctf': grade('a-b', 0.3, true) });
  await p.match(['a:b']);
  await p.edit('a:b', 1.25);
  assert.deepEqual(p.state('a:b').fits, [fit]);
  await p.history();
  for (const [path, bytes] of Object.entries(guards)) {
    assert.ok(!p.writes.includes(path));
    assert.equal(p.read(path), bytes);
  }
});

for (const keyed of [false, true]) test(`preview keeps each colliding clip's own draft, keyed=${keyed}`, async () => {
  const clips = [shot('a:b', 'one'), shot('a-b', 'two'), shot('other', 'one')];
  const p = project(clips, { 'looks/shot-one.ctf': grade('one', 0.3, true), 'looks/shot-two.ctf': grade('two', 0.8, true) });
  const selected = clips.slice(0, 2);
  const w = adjustWrite(selected, p.read, () => ({ contrast: 20 }), STANDARD);
  const motion = keyed ? { 'color-temperature': [{ t: 0, v: 12 }] } : {};
  const preview = momentWrite(w, selected, () => motion, () => 0, p.read, () => null, STANDARD);
  for (const [i, clip] of selected.entries()) {
    const draft = draftOf(preview, clip.id);
    const layer = draft.texts[ownIn(draft.files, clip.id)];
    assert.equal(adjustOf(layer).exposure, [0.3, 0.8][i]);
    assert.equal(adjustOf(layer).contrast, 20);
    if (keyed) assert.equal(adjustOf(layer).temperature, 12);
  }
  await p.change(selected.map(c => c.id), w);
  await p.history();
});

for (const operation of ['clear', 'retune']) test(`copy grade with a fixed reference, then ${operation} only the recipient`, async () => {
  const p = project([shot('parent', 'one'), shot('copy', 'two'), shot('watch', 'two')], {
    'looks/shot-one.ctf': grade('one', 0.8), 'looks/shot-two.ctf': grade('two', 0.3),
  });
  await p.match(['parent']);
  await p.change(['copy'], copyWrite(p.get('parent'), [p.get('copy')], p.read, STANDARD));
  assert.deepEqual(p.state('copy').fits, [fit]);
  if (operation === 'clear') await p.change(['copy'], clearMatchWrite([p.get('copy')]));
  else await p.match(['copy'], false, 52);
  assert.deepEqual(p.state('copy').fits, operation === 'clear' ? [] : [{ ...fit, strength: 52 }]);
  await p.edit('copy', 1.25);
  await p.history();
});

test('copy grade onto a three-moment match without stacking a fixed match on top', async () => {
  const p = project([shot('parent', 'one'), shot('copy', 'two'), shot('watch', 'two')], {
    'looks/shot-one.ctf': grade('one', 0.8), 'looks/shot-two.ctf': grade('two', 0.3, true),
  });
  await p.match(['parent']);
  await p.change(['copy'], copyWrite(p.get('parent'), [p.get('copy')], p.read, STANDARD));
  assert.deepEqual([p.state('copy').old, p.state('copy').fits], [[], [fit]]);
  await p.history();
});

test('paste a grade with a fixed match, then match again without embedding a second CDL in the shot', async () => {
  const p = project([shot('parent', 'one'), shot('copy', 'two'), shot('watch', 'two')], {
    'looks/shot-one.ctf': grade('one', 0.8), 'looks/shot-two.ctf': grade('two', 0.3, true),
  });
  await p.match(['parent']);
  const donor = p.get('parent'), clip = p.get('copy');
  const edits = pasteAttrs(attrsOf(donor), new Set(['color']), [{ loc: '0:0', clip, lengthS: 4 }]);
  const style = edits.find(e => e.prop === 'style')?.value ?? clip.style;
  await p.change(['copy'], lookWrite([{ id: 'copy', style }], lookOf(donor, p.read), p.read, STANDARD));
  assert.deepEqual([p.state('copy').old, p.state('copy').fits, p.state('copy').rgb], [[], [fit], p.state('parent').rgb]);
  await p.match(['copy'], false, 52);
  const { path, old, fits } = p.state('copy');
  assert.deepEqual([old, fits], [[], [{ ...fit, strength: 52 }]]);
  assert.ok(!elementsOf(p.read(path)).some(op => op.name === 'match-cdl'), 'fixed match baked into hand grade');
  await p.history();
});

for (const action of ['clear', 'retune']) test(`split a legacy fixed reference without ownership metadata, then ${action}`, async () => {
  const parent = shot('parent', 'one');
  const legacy = matchWrite([parent], () => null, new Map([['parent', fit]]), STANDARD);
  const fixed = legacy.files.find(f => f.path === 'looks/match-parent.ctf');
  parent.style = parent.style.replace('url(looks/out-rec709.ctf)', 'url(looks/match-parent.ctf) url(looks/out-rec709.ctf)');
  const p = project([parent], { 'looks/shot-one.ctf': grade('one', 0.8), [fixed.path]: fixed.text });
  await p.change(['parent'], null, [{ op: 'split', clip: 'parent', at: 2, time: [0, 2], restTime: [2, 4], restId: 'copy' }]);
  assert.deepEqual(p.state('copy').fits, [fit]);
  if (action === 'clear') {
    const clear = clearMatchWrite([p.get('copy')], p.read);
    assert.equal(clear.styles.length, 1, 'missing clear operation for inherited reference');
    await p.change(['copy'], clear);
  } else await p.match(['copy'], false, 52);
  assert.deepEqual(p.state('copy').fits, action === 'clear' ? [] : [{ ...fit, strength: 52 }]);
  await p.edit('copy', 1.25);
  await p.history();
});

test('copy preserves the order of exposure and a non-uniform fixed match', async () => {
  const p = project([shot('parent', 'one'), shot('copy', 'two'), shot('watch', 'two')], {
    'looks/shot-one.ctf': grade('one', 0.8), 'looks/shot-two.ctf': grade('two', 0.3),
  });
  const measured = { ...fit, base: { ...fit.base, slope: [1.25, 0.9, 0.75] } };
  await p.change(['parent'], matchWrite([p.get('parent')], p.read, new Map([['parent', measured]]), STANDARD, p.all()));
  await p.change(['copy'], copyWrite(p.get('parent'), [p.get('copy')], p.read, STANDARD));
  assert.deepEqual(p.state('copy').rgb, p.state('parent').rgb);
  await p.history();
});

for (const action of ['copy', 'paste']) test(`${action} unchanged CTF bytes from an inherited path do not activate an unrelated file`, async () => {
  // The CTF's internal ProcessList id can survive renaming its file. Only the chain says what is worn.
  const p = project([shot('parent', 'one'), shot('copy', 'copy.1'), shot('watch', 'copy')], {
    'looks/shot-one.ctf': grade('one', 0.8), 'looks/shot-copy.1.ctf': grade('copy', 0.8), 'looks/shot-copy.ctf': grade('copy', -1),
  });
  const source = p.get('parent'), targets = [p.get('copy')];
  const w = action === 'copy' ? copyWrite(source, targets, p.read, STANDARD) : lookWrite(targets, lookOf(source, p.read), p.read, STANDARD);
  await p.change(['copy'], w);
  assert.equal(p.state('copy').exposure, 0.8);
  assert.deepEqual(p.state('copy').rgb, p.state('parent').rgb);
  await p.edit('copy', 1.25);
  await p.history();
});

test('a new timeline reader during a disk probe prevents reusing a previously private file', async () => {
  const p = project([shot('a', 'one'), shot('peer', 'two')], {
    'looks/shot-one.ctf': grade('one', 0.8), 'looks/shot-two.ctf': grade('two', 0.3),
  });
  await p.edit('a', 1);
  const before = p.state('a'), peer = p.state('peer');
  let live = p.all();
  const w = adjustWrite([p.get('a')], p.read, () => ({ exposure: 1.25 }), STANDARD);
  const prepared = await prepareColorWrite(w, live, async () => {
    live = [...live, { ...p.get('a'), id: 'new reader' }];
    return p.read;
  });
  assert.ok(canWriteColorFiles(prepared, p.all()));
  assert.equal(canWriteColorFiles(prepared, live), false);
  assert.deepEqual([p.state('a'), p.state('peer')], [before, peer]);
  await p.history();
});

test('retuning an owned layer keeps the timeline byte-identical when only the file changes', async () => {
  const p = project([shot('one', 'shared'), shot('peer', 'shared')], { 'looks/shot-shared.ctf': grade('shared', 0.3, true) });
  await p.edit('one', 1);
  const style = p.get('one').style;
  await p.edit('one', 1.25);
  assert.equal(p.get('one').style, style);
  await p.history();
});

test('journal uses the revision returned by a later undo, still refuses another writer', async () => {
  const id = `history-${++serial}`, path = 'looks/shot-one.ctf';
  let rev = 0, current = null;
  api.readPage = async () => current;
  api.writePage = async (_, p, text, expected) => {
    assert.equal(p, path);
    if ((current?.rev ?? null) !== expected) throw Error('changed on disk');
    current = text === null ? null : { text, rev: String(++rev) };
    return current?.rev ?? null;
  };
  const first = await writeColorFiles(id, [{ path, text: 'first', createOnly: true }]);
  const second = await writeColorFiles(id, [{ path, text: 'second' }]);
  assert.equal(await second.undo(), null);
  assert.equal(current.text, 'first');
  assert.equal(await first.undo(), null);
  assert.equal(current, null);
  assert.equal(await first.redo(), null);
  assert.equal(await second.redo(), null);
  assert.equal(current.text, 'second');
  current = { text: 'someone else', rev: String(++rev) };
  assert.match(await second.undo(), /changed on disk/);
  assert.equal(current.text, 'someone else');
});

for (const relative of ['./looks/', 'looks//', '././looks/', 'looks/子目录/../', 'looks/./']) {
  for (const role of ['shot', 'match']) test(`relative URL ${relative} protects the other ${role} reader across history and reopen`, async () => {
    const file = `looks/${role}-a.ctf`;
    const alias = `${relative}${role}-a.ctf`;
    const owner = shot('a', 'a'), peer = shot('peer', 'a');
    owner.style = `--of-${role}-file: a ${encodeURIComponent(file)}; ` + owner.style.replace('looks/shot-a.ctf', file);
    peer.style = peer.style.replace('looks/shot-a.ctf', alias);
    const bytes = role === 'shot' ? grade('a', 0.3) : matchWrite([{ id: 'a' }], () => null, new Map([['a', fit]]), STANDARD).files.find(f => f.path === file).text;
    const key = path => posix.normalize(path).replace(/\/$/, '');
    const p = project([owner, peer], { [file]: bytes }, key), before = p.state('peer');
    if (role === 'shot') await p.edit('a', 1.25);
    else {
      await p.match(['a'], false, 25);
      assert.equal(p.state('a').fits[0].strength, 25);
    }
    await p.history();
    assert.ok(!p.writes.includes(file));
    const clips = structuredClone(p.all()), paths = clips.flatMap(c => chainOf(c.style));
    const reopened = project(clips, Object.fromEntries(paths.map(path => [path, p.read(path)])), key);
    assert.deepEqual(reopened.state('peer'), before);
    assert.equal(reopened.get('peer').style, peer.style);
    assert.equal(reopened.read(alias), bytes);
    assert.equal(role === 'shot' ? adjustOf(reopened.read(alias)).exposure : savedMatch(reopened.read(alias)).strength, role === 'shot' ? 0.3 : 80);
    assert.deepEqual(reopened.state('a'), p.state('a'));
  });
}

// A trailing slash is not a playable CTF extension. It must still prevent overwriting the file.
for (const role of ['shot', 'match']) test(`relative URL with a trailing slash blocks a private ${role} write`, () => {
  const path = `looks/${role}-a.ctf`;
  const owner = { id: 'a', style: `--of-${role}-file: a ${encodeURIComponent(path)}; --of-lut: url(${path})` };
  const peer = { id: 'other', style: `--of-lut: url(${path}/)` };
  const w = { styles: [], files: [{ clipId: 'a', path, text: 'changed' }] };
  assert.ok(canWriteColorFiles(w, [owner]));
  assert.equal(canWriteColorFiles(w, [owner, peer]), false);
});

test('draft references: first grade from an inspector without a style', async () => {
  // The inspector supplies empty CSS for a clip whose timeline has no style attribute.
  const clip = { id: 'one' };
  const asked = adjustWrite([{ ...clip, style: '' }], () => null, () => ({ exposure: 1 }), STANDARD);
  const w = await prepareColorWrite(asked, [clip], async () => () => null);
  assert.equal(canWriteColorFiles(w, [clip]), true);
  assert.equal(canWriteColorFiles(w, [{ ...clip, style: 'opacity: 0.6' }]), false);
  assert.deepEqual(w.files.map(f => f.path), ['looks/shot-one.ctf', 'looks/in-rec709.ctf', 'looks/out-rec709.ctf']);
});

function owned(id, role = 'shot') {
  const clip = shot(id, id);
  const file = `looks/${role}-${id}.ctf`;
  return { ...clip, style: `--of-${role}-file: ${id} ${encodeURIComponent(file)}; ` + clip.style.replace(`looks/shot-${id}.ctf`, file) };
}

for (const role of ['shot', 'match']) for (const when of ['no change', 'unrefreshed', 'refreshed', 'before commit', 'same text new revision']) {
  test(`draft revision: ${role}, ${when}`, async () => {
    const id = `draft-${++serial}`, clips = ['a', 'b'].map(name => owned(name, role));
    const [a, b] = clips.map(c => chainOf(c.style)[1]);
    const fitted = (name, strength) => matchWrite([{ id: name }], () => null, new Map([[name, { ...fit, strength }]]), STANDARD).files.find(f => f.clipId === name).text;
    const original = role === 'shot' ? grade('b', 0.8) : fitted('b', 80);
    const external = when === 'same text new revision' ? original : role === 'shot' ? grade('b', -1) : fitted('b', 94);
    const first = role === 'shot' ? grade('a', 0.3) : fitted('a', 80);
    const disk = new Map([[a, { text: first, rev: 'a1' }], [b, { text: original, rev: 'b1' }]]);
    let rev = 0;
    api.readPage = async (_, p) => disk.get(p) ?? (STANDARD[p] ? { text: STANDARD[p], rev: 'standard' } : null);
    const changeB = async () => {
      disk.set(b, { text: external, rev: 'external' });
      if (when !== 'unrefreshed') {
        colorFilesChanged(id, [b]);
        await readColorTexts(id, [b]);
      }
    };
    api.writePage = async (_, path, text, expect) => {
      if (disk.get(path)?.rev !== expect) throw Error('409 changed on disk');
      const receipt = String(++rev);
      disk.set(path, { text, rev: receipt });
      if (rev === 1 && path === a && when !== 'no change' && when !== 'before commit') await changeB();
      return receipt;
    };
    const read = paths => readColorTexts(id, paths);
    const shown = await read(clips.flatMap(c => chainOf(c.style)));
    const asked = role === 'shot' ? adjustWrite(clips, shown, () => ({ contrast: 20 }), STANDARD)
      : matchWrite(clips, shown, new Map(clips.map(c => [c.id, { ...fit, strength: 25 }])), STANDARD, clips);
    if (when === 'before commit') await changeB();
    const write = await prepareColorWrite(asked, clips, read);
    const result = await writeColorFiles(id, write.files, write.base);
    if (when === 'no change') {
      assert.notEqual(typeof result, 'string');
      for (const p of [a, b]) assert.equal(role === 'shot' ? adjustOf(disk.get(p).text).contrast : savedMatch(disk.get(p).text).strength, role === 'shot' ? 20 : 25);
      assert.equal(await result.undo(), null);
      assert.equal(disk.get(b).text, original);
      assert.equal(await result.redo(), null);
    } else {
      assert.equal(typeof result, 'string', 'report the stale edit');
      assert.ok(result.length);
      assert.equal(disk.get(a).text, first, 'roll back A');
      assert.deepEqual(disk.get(b), { text: external, rev: 'external' }, 'keep B');
    }
  });
}

for (const action of ['adjust', 'copy', 'preset', 'match', 'paste']) for (const when of ['before', 'reading', 'writing']) {
  test(`draft references: ${action} rejects a changed target while ${when}`, async () => {
    const a = owned('a'), b = owned('b'), id = `refs-${++serial}`;
    if (when === 'reading') a.style = shot('a', 'a').style;
    const disk = new Map(Object.entries({ ...STANDARD, 'looks/shot-a.ctf': grade('a', 0.3), 'looks/shot-b.ctf': grade('b', 0.8), 'looks/shot-a.1.ctf': grade('a', -1) }));
    const before = [...disk];
    let live = [a, b];
    const replace = () => {
      const style = when === 'before' ? a.style.replaceAll('shot-a.ctf', 'shot-a.1.ctf') : 'opacity: 0.6';
      live = [{ ...a, style }, b];
    };
    api.readPage = async (_, p) => disk.has(p) ? { text: disk.get(p), rev: disk.get(p) } : null;
    api.writePage = async (_, p, text, expect) => {
      assert.equal(disk.get(p) ?? null, expect);
      if (text === null) disk.delete(p); else disk.set(p, text);
      if (when === 'writing') replace();
      return text;
    };
    const reader = await readColorTexts(id, live.flatMap(c => chainOf(c.style)));
    const asked = action === 'adjust' ? adjustWrite([a], reader, () => ({ exposure: 1.25 }), STANDARD)
      : action === 'paste' ? lookWrite([a], lookOf(b, reader), reader, STANDARD)
      : action === 'copy' ? copyWrite(b, [a], reader, STANDARD)
      : action === 'match' ? matchWrite([a], reader, new Map([['a', fit]]), STANDARD, live)
      : composeColorWrites([a], [(cs, read) => adjustWrite(cs, read, () => ({ exposure: 1.25 }), STANDARD)], reader);
    if (when === 'before') replace();
    const w = await prepareColorWrite(asked, live, paths => {
      if (when === 'reading') replace();
      return readColorTexts(id, paths);
    });
    if (when === 'writing') {
      assert.ok(canWriteColorFiles(w, live));
      const step = await writeColorFiles(id, w.files, w.base);
      assert.notEqual(typeof step, 'string');
      assert.equal(canWriteColorFiles(w, live), false);
      assert.equal(await step.rollback('clip changed'), 'clip changed');
    } else assert.equal(canWriteColorFiles(w, live), false);
    assert.deepEqual([...disk], before);
  });
}

for (const change of ['same owner', 'different chain']) test(`draft references: reject ${change} after a batch starts`, async () => {
  const a = owned('a'), b = owned('b');
  const read = p => STANDARD[p] ?? grade('b', 0.8);
  const asked = adjustWrite([a, b], read, () => ({ contrast: 20 }), STANDARD);
  const w = await prepareColorWrite(asked, [a, b], async () => read);
  assert.ok(canWriteColorFiles(w, [a, b]));
  const style = change === 'same owner' ? b.style + '; opacity: 0.6' : b.style.replace('url(looks/out-', 'url(looks/match-b.ctf) url(looks/out-');
  assert.equal(canWriteColorFiles(w, [a, { ...b, style }]), false);
});

// A conditional PUT protects B, but another writer can also change A after A's receipt.
test('draft revision: an earlier target changed while a later file was being written', async () => {
  const id = `earlier-${++serial}`, clips = [owned('a'), owned('b')];
  const [a, b] = clips.map(c => chainOf(c.style)[1]);
  const initial = grade('b', 0.8), external = grade('a', -1);
  const files = new Map([[a, grade('a', 0.3)], [b, initial]]);
  api.readPage = async (_, p) => {
    const text = files.get(p) ?? STANDARD[p];
    return text ? { text, rev: text } : null;
  };
  api.writePage = async (_, p, text, rev) => {
    if (files.get(p) !== rev) throw new Error('409 changed on disk');
    files.set(p, text);
    if (p === b && text !== initial) files.set(a, external);
    return text;
  };
  const read = paths => readColorTexts(id, paths);
  const text = await read(clips.flatMap(c => chainOf(c.style)));
  const w = await prepareColorWrite(adjustWrite(clips, text, () => ({ contrast: 20 }), STANDARD), clips, read);
  const result = await writeColorFiles(id, w.files, w.base);
  assert.equal(typeof result, 'string');
  assert.match(result, /shot-a\.ctf/);
  assert.equal(files.get(a), external);
  assert.equal(files.get(b), initial);
});


for (const action of ['save', 'undo', 'redo', 'rollback']) {
  test(`color conflict: a ${action} receipt overtaken by another writer is not success`, async () => {
    const id = `receipt-${++serial}`, a = 'looks/a.ctf', b = 'looks/b.ctf';
    const disk = new Map([[a, 'a0'], [b, 'b0']]);
    const writes = [{ path: a, text: 'a1' }, { path: b, text: 'b1' }];
    let inject = action === 'save' || action === 'rollback';
    api.readPage = async (_, p) => ({ text: disk.get(p), rev: disk.get(p) });
    api.writePage = async (_, p, text, rev) => {
      if (rev !== disk.get(p)) throw Error(`stale ${p}`);
      if (action === 'rollback' && p === b) throw Error('refused B');
      disk.set(p, text);
      if (inject && (action === 'rollback' ? text === 'a0' : p === (action === 'undo' ? a : b))) {
        inject = false;
        disk.set(p, 'external');
      }
      return text;
    };
    const step = await writeColorFiles(id, writes);
    if (action === 'redo') assert.equal(await step.undo(), null);
    inject = true;
    const result = action === 'undo' || action === 'redo' ? await step[action]() : step;
    assert.equal(typeof result, 'string');
    if (action === 'rollback') assert.match(result, /refused B[\s\S]*Rollback failed.*a\.ctf/);
    else assert.match(result, /changed.*\.ctf/);
    assert.deepEqual([...disk.values()], action === 'undo' ? ['external', 'b1'] : action === 'rollback' ? ['external', 'b0'] : ['a0', 'external']);
  });
}

test('color conflict: a save confirmation read failure rolls back the written file', async (t) => {
  const id = `confirm-${++serial}`, a = 'looks/a.ctf', b = 'looks/b.ctf';
  const disk = new Map([[a, 'a0'], [b, 'b0']]);
  let fail = false;
  api.readPage = async (_, p) => {
    if (fail) { fail = false; throw Error('confirmation read failed'); }
    return { text: disk.get(p), rev: disk.get(p) };
  };
  api.writePage = async (_, p, text, rev) => {
    if (rev !== disk.get(p)) throw Error(`stale ${p}`);
    disk.set(p, text);
    if (p === a && text === 'a1') fail = true;
    return text;
  };
  const result = await writeColorFiles(id, [{ path: a, text: 'a1' }, { path: b, text: 'b1' }]);
  t.diagnostic(JSON.stringify({ case: 'confirmation-read-fails', result, disk: [...disk] }));
  assert.equal(typeof result, 'string');
  assert.match(result, /a\.ctf/);
  assert.match(result, /confirmation read failed/);
  assert.deepEqual([...disk], [[a, 'a0'], [b, 'b0']]);
});

test('color conflict: an external write before save confirmation is preserved and reported', async (t) => {
  const id = `confirm-${++serial}`, a = 'looks/a.ctf', b = 'looks/b.ctf';
  const disk = new Map([[a, 'a0'], [b, 'b0']]);
  api.readPage = async (_, p) => ({ text: disk.get(p), rev: disk.get(p) });
  api.writePage = async (_, p, text, rev) => {
    if (rev !== disk.get(p)) throw Error(`stale ${p}`);
    disk.set(p, text);
    if (p === a && text === 'a1') disk.set(a, 'external');
    return text;
  };
  const result = await writeColorFiles(id, [{ path: a, text: 'a1' }, { path: b, text: 'b1' }]);
  t.diagnostic(JSON.stringify({ case: 'external-before-confirmation', result, disk: [...disk] }));
  assert.equal(typeof result, 'string');
  assert.match(result, /changed after write.*a\.ctf/);
  assert.match(result, /Rollback failed.*a\.ctf/);
  assert.deepEqual([...disk], [[a, 'external'], [b, 'b0']]);
});
