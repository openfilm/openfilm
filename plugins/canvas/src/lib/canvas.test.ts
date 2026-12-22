import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  askedNode, canvasId, canvasKey, copyOf, emptyHistory, inputsChanged, inputsKey, inputsOf, isStale, makeName, makeRequest, mergeCanvasDocs, modesFor, nextOrder, readCanvasDoc, receiptOf, redo, remember, reorder, separateGroupEdges, wireSources, undo, withVersion,
  type CanvasDoc,
} from './canvas.ts';

test('a first-frame model with mixed references can send a lone reference video from canvas', () => {
  const spec = { frames: 'first' as const, refs: 9, clip: true, voice: true, seconds: [5, 30] as [number, number], referenceMaxSeconds: 15 };
  const node = { id: 'v', make: 'video' as const, x: 0, y: 0, prompt: 'Keep the camera move', opts: { sec: 22 } };
  const clip = { from: 'v1', media: 'video' as const, path: 'assets/source video.mp4' };
  assert.deepEqual(modesFor(spec), ['text', 'omni', 'first', 'refs']);
  assert.deepEqual(makeRequest(node, [clip], 'edit', spec), {
    verb: 'video', unused: 0,
    args: { out: 'edit', prompt: 'Keep the camera move', duration: '15', video: 'assets/source video.mp4' },
  });
  assert.equal(makeRequest(node, [], 'edit', spec).args.duration, '22');
});

test('a saved mixed-reference node submits every supported wired reference in its own media order', () => {
  const spec = { refs: 10, clip: 5, voice: 5, frames: true };
  const node = { id: 'make', make: 'video' as const, x: 0, y: 0, prompt: 'Use the references', opts: { mode: 'omni' as const } };
  const inputs = [
    { from: 'photo', media: 'image', path: 'assets/character.jpg' },
    { from: 'a', media: 'video', path: 'assets/a.mp4' },
    { from: 'voice', media: 'audio', path: 'assets/voice.wav' },
    { from: 'b', media: 'video', path: 'assets/b.mp4' },
  ] as const;
  const result = makeRequest(node, inputs, 'scene', spec);
  assert.equal(result.unused, 0);
  assert.equal(result.args['first-frame'], undefined);
  assert.deepEqual(result.args.video, ['assets/a.mp4', 'assets/b.mp4']);
  assert.deepEqual(result.args['input-reference'], ['assets/character.jpg']);
  assert.equal(result.args.voice, 'assets/voice.wav');
});

test('a board as sent is read node by node: notes and files, and edges between nodes it has', () => {
  assert.deepEqual(readCanvasDoc({
    nodes: [
      { id: 'a', x: 1, y: 2, w: 240, h: 140, text: 'Open on the city' },
      { id: 'b', x: 300, y: 0, path: 'assets/dawn.mp4' },
      { id: 'b', x: 0, y: 0, text: 'twice' },
      { id: 'c', x: 'far', y: 0, text: 'nowhere' },
      { id: 'd', x: 0, y: 0 },
    ],
    edges: [{ id: 'e1', from: 'a', to: 'b' }, { id: 'e2', from: 'a', to: 'gone' }, null],
  }), {
    nodes: [{ id: 'a', x: 1, y: 2, w: 240, h: 140, text: 'Open on the city' }, { id: 'b', x: 300, y: 0, path: 'assets/dawn.mp4' }],
    edges: [{ id: 'e1', from: 'a', to: 'b' }],
  });
  assert.deepEqual(readCanvasDoc(null), { nodes: [], edges: [] });
});

test('a note is read with its color, and with none for gray or one there is not', () => {
  assert.deepEqual(readCanvasDoc({
    nodes: [
      { id: 'a', x: 0, y: 0, text: 'tinted', color: 'green' },
      { id: 'b', x: 0, y: 0, text: 'plain', color: 'gray' },
      { id: 'c', x: 0, y: 0, text: 'odd', color: 'teal' },
    ],
    edges: [],
  }).nodes, [
    { id: 'a', x: 0, y: 0, text: 'tinted', color: 'green' },
    { id: 'b', x: 0, y: 0, text: 'plain' },
    { id: 'c', x: 0, y: 0, text: 'odd' },
  ]);
});

test('two boards that say the same have one key; ids are new each time', () => {
  const doc = { nodes: [{ id: 'a', x: 0, y: 0, text: '' }], edges: [] };
  assert.equal(canvasKey(doc), canvasKey(structuredClone(doc)));
  assert.notEqual(canvasKey(doc), canvasKey({ ...doc, nodes: [{ ...doc.nodes[0]!, x: 1 }] }));
  assert.notEqual(canvasId('n'), canvasId('n'));
  assert.match(canvasId('e'), /^e/);
});

test('a group is read with its color, a node with its group', () => {
  assert.deepEqual(readCanvasDoc({ nodes: [
    { id: 'g', x: 0, y: 0, w: 400, h: 300, group: 'Opening', color: 'teal' },
    { id: 'a', x: 10, y: 20, text: 'in it', parent: 'g' },
  ], edges: [] }).nodes, [
    { id: 'g', x: 0, y: 0, w: 400, h: 300, group: 'Opening', color: 'gray' },
    { id: 'a', x: 10, y: 20, parent: 'g', text: 'in it' },
  ]);
});

test('undo goes back to the board before each change, redo forward again; a new change ends the redos', () => {
  const a = { nodes: [], edges: [] };
  const b = { nodes: [{ id: 'n', x: 0, y: 0, text: '' }], edges: [] };
  const c = { nodes: [{ id: 'n', x: 5, y: 0, text: '' }], edges: [] };
  let h = remember(emptyHistory(), a);
  h = remember(h, b);
  assert.equal(remember(h, b).past.length, 2, 'the same board twice is one step');
  const back = undo(h, c)!;
  assert.deepEqual(back.doc, b);
  const back2 = undo(back.history, back.doc)!;
  assert.deepEqual(back2.doc, a);
  assert.equal(undo(back2.history, back2.doc), null);
  const fwd = redo(back2.history, back2.doc)!;
  assert.deepEqual(fwd.doc, b);
  assert.deepEqual(redo(fwd.history, fwd.doc)!.doc, c);
  assert.deepEqual(remember(fwd.history, b).future, []);
});

test('a copy is new nodes with their edges between them, a group with what is in it', () => {
  const doc = {
    nodes: [
      { id: 'g', x: 0, y: 0, w: 400, h: 300, group: 'G', color: 'blue' as const },
      { id: 'a', x: 10, y: 20, text: 'a', parent: 'g' },
      { id: 'b', x: 500, y: 0, path: 'assets/b.mp4' },
      { id: 'c', x: 900, y: 0, text: 'c' },
    ],
    edges: [{ id: 'e1', from: 'a', to: 'b' }, { id: 'e2', from: 'b', to: 'c' }],
  };
  const copy = copyOf(doc, new Set(['g', 'b']), { x: 40, y: 40 });
  assert.equal(copy.nodes.length, 3);
  const [g, a, b] = copy.nodes;
  assert.deepEqual({ x: g!.x, y: g!.y, group: g!.group }, { x: 40, y: 40, group: 'G' });
  assert.deepEqual({ x: a!.x, y: a!.y, parent: a!.parent }, { x: 10, y: 20, parent: g!.id }, 'in its copied group, where it was');
  assert.deepEqual({ x: b!.x, path: b!.path }, { x: 540, path: 'assets/b.mp4' });
  assert.ok(copy.nodes.every((n) => !['g', 'a', 'b'].includes(n.id)));
  assert.deepEqual(copy.edges.map((e) => [e.from, e.to]), [[a!.id, b!.id]], 'only the edges between copies');
});

test('a making node is read with what it made; the one shown is one of them, the last when it names none', () => {
  const [n] = readCanvasDoc({ nodes: [{ id: 'm', x: 0, y: 0, make: 'video', prompt: 'dawn', opts: { sec: 6, frames: true, odd: 1 },
    versions: ['assets/video/a.mp4', 'assets/video/b.mp4', 3], path: 'assets/video/elsewhere.mp4', made: 'k', by: { agent: 'codex', session: 's1' } }], edges: [] }).nodes;
  assert.deepEqual(n, { id: 'm', x: 0, y: 0, make: 'video', prompt: 'dawn', opts: { sec: 6, frames: true },
    versions: ['assets/video/a.mp4', 'assets/video/b.mp4'], path: 'assets/video/b.mp4', made: 'k', by: { agent: 'codex', session: 's1' } });
  assert.deepEqual(readCanvasDoc({ nodes: [{ id: 'm', x: 0, y: 0, make: 'hologram' }], edges: [] }).nodes, []);
});

test('what is wired into a node comes in its edges\' order; words and pictures, what a node made too', () => {
  const doc = {
    nodes: [
      { id: 'n1', x: 0, y: 0, text: 'cold blue dawn' },
      { id: 'n2', x: 0, y: 0, text: '  ' },
      { id: 'f1', x: 0, y: 0, path: 'assets/a.png' },
      { id: 'f2', x: 0, y: 0, path: 'assets/x.zip' },
      { id: 'm1', x: 0, y: 0, make: 'image' as const, versions: ['assets/image/b.png'], path: 'assets/image/b.png' },
      { id: 'v', x: 0, y: 0, make: 'video' as const, prompt: 'a slow push in' },
    ],
    edges: [
      { id: 'e1', from: 'f1', to: 'v', order: 1 }, { id: 'e2', from: 'n1', to: 'v', order: 0 }, { id: 'e3', from: 'm1', to: 'v' },
      { id: 'e4', from: 'n2', to: 'v' }, { id: 'e5', from: 'f2', to: 'v' }, { id: 'e6', from: 'v', to: 'n1' },
    ],
  };
  const mediaOf = (p: string) => (p.endsWith('.png') ? 'image' as const : null);
  const inputs = inputsOf(doc, 'v', mediaOf);
  assert.deepEqual(inputs, [{ from: 'n1', text: 'cold blue dawn' }, { from: 'f1', path: 'assets/a.png', media: 'image' }, { from: 'm1', path: 'assets/image/b.png', media: 'image' }]);
  const v = doc.nodes[5] as typeof doc.nodes[5] & { make: 'video' };
  assert.deepEqual(makeRequest(v, inputs, 'push'), {
    verb: 'video', unused: 0,
    args: { out: 'push', prompt: 'cold blue dawn\n\na slow push in', duration: '5', 'input-reference': ['assets/a.png', 'assets/image/b.png'] },
  });
  assert.deepEqual(makeRequest({ ...v, opts: { frames: true, sec: 99, ratio: '9:16' } }, inputs, 'push').args,
    { out: 'push', prompt: 'cold blue dawn\n\na slow push in', duration: '30', 'aspect-ratio': '9:16', 'first-frame': 'assets/a.png', 'last-frame': 'assets/image/b.png' });
  assert.deepEqual(makeRequest({ ...v, make: 'image' }, inputs, 'still').args,
    { out: 'still', prompt: 'cold blue dawn\n\na slow push in', ratio: '16:9', ref: ['assets/a.png', 'assets/image/b.png'] }, 'a picture is made from the pictures wired in');
  /* within what the model makes */
  const heygen = { ratios: ['16:9', '9:16'], seconds: [5, 30] as [number, number], refs: 0, frames: true };
  assert.deepEqual(makeRequest({ ...v, opts: { sec: 4, ratio: '4:3' } }, inputs, 'push', heygen).args,
    { out: 'push', prompt: 'cold blue dawn\n\na slow push in', duration: '5', 'aspect-ratio': '16:9', 'first-frame': 'assets/a.png' },
    'a model that takes no references starts from the first picture');
  assert.deepEqual(makeRequest({ ...v, opts: { mode: 'firstLast' } }, inputs, 'push', heygen).args['last-frame'], 'assets/image/b.png', 'between two frames when asked');
  assert.equal(makeRequest({ ...v, opts: { mode: 'text' } }, inputs, 'push').unused, 2, 'from the words alone, the pictures are left');
  assert.deepEqual(modesFor(heygen), ['text', 'first', 'firstLast']);
  assert.deepEqual(modesFor({ refs: 9, frames: true, voice: true }), ['text', 'omni', 'first', 'firstLast', 'refs']);
  /* Muse Video 2 takes no frames: words, its pictures as references, and clips and recordings through OpenFilm's service */
  const muse = { ratios: ['16:9', '9:16', '4:3', '3:4', '1:1', '21:9'], seconds: [4, 30] as [number, number], refs: 20, frames: false, voice: 5, clip: 5, sizes: ['720p'] };
  assert.deepEqual(modesFor(muse), ['text', 'omni', 'refs']);
  assert.deepEqual(modesFor({ ...muse, voice: undefined, clip: undefined }), ['text', 'refs'], 'with your own key, no clip or recording');
  assert.deepEqual(makeRequest({ ...v, opts: { mode: 'firstLast', sec: 45, ratio: '21:9' } }, inputs, 'push', muse).args,
    { out: 'push', prompt: 'cold blue dawn\n\na slow push in', duration: '30', 'aspect-ratio': '21:9', 'input-reference': ['assets/a.png', 'assets/image/b.png'] },
    'a board that asked for two frames gives them as references');
  assert.deepEqual(makeRequest({ ...v, opts: { frames: true } }, inputs, 'push', { refs: 1, frames: false }).args['input-reference'], ['assets/a.png'], 'one that takes no frames, references, as many as it takes');
  assert.equal(makeRequest({ ...v, opts: { sec: 7 } }, inputs, 'push', { only: [5, 10] }).args.duration, '5');
  assert.deepEqual(makeRequest({ ...v, make: 'image', opts: { quality: 'high' } }, inputs, 'still', { refs: 1, qualities: ['low', 'high'] }).args,
    { out: 'still', prompt: 'cold blue dawn\n\na slow push in', ratio: '16:9', quality: 'high', ref: ['assets/a.png'] });
  assert.equal(makeRequest({ ...v, make: 'image' }, inputs, 'still', { refs: 0 }).unused, 2, 'a model that takes no pictures leaves them');
  assert.deepEqual(makeRequest({ ...v, make: 'image', opts: { size: '2k', transparent: true } }, [], 'cut', { sizes: ['1k', '2k'], transparent: true }).args,
    { out: 'cut', prompt: 'a slow push in', ratio: '16:9', size: '2k', transparent: 'true' });
  assert.equal(makeRequest({ ...v, make: 'image', opts: { size: '4k', transparent: true } }, [], 'cut', { sizes: ['1k'] }).args.size, undefined, 'only what the model makes');
  assert.equal(makeRequest({ ...v, opts: { size: '1080p' } }, [], 'push', { sizes: ['720p', '1080p'] }).args.resolution, '1080p');
  /* a GIF of so many frames, an SVG, and a picture redrawn where a mask or a markup says, as the model makes them */
  const gpt = { formats: ['png', 'gif', 'svg'], mask: true, markup: true };
  const still = [{ from: 'p', path: 'assets/a.png', media: 'image' as const }];
  assert.deepEqual(makeRequest({ ...v, make: 'image', opts: { format: 'gif', gifFrames: 6, frameMs: 120 } }, [], 'g', gpt).args, { out: 'g', prompt: 'a slow push in', ratio: '16:9', format: 'gif', frames: '6', 'frame-ms': '120' });
  assert.equal(makeRequest({ ...v, make: 'image', opts: { format: 'gif' } }, [], 'g', { refs: 4 }).args.format, undefined, 'only a model that makes GIFs');
  assert.equal(makeRequest({ ...v, make: 'image', opts: { mask: 'assets/mask.png' } }, still, 'r', gpt).args.mask, 'assets/mask.png');
  assert.equal(makeRequest({ ...v, make: 'image', opts: { mask: 'assets/mask.png' } }, [], 'r', gpt).args.mask, undefined, 'a mask goes with the picture it redraws');
  assert.equal(makeRequest({ ...v, make: 'image', opts: { markup: 'assets/m.png' } }, still, 'r', gpt).args.markup, 'assets/m.png');
  assert.deepEqual(readCanvasDoc({ nodes: [{ id: 'n', x: 0, y: 0, make: 'image', opts: { format: 'gif', gifFrames: 6, mask: 'assets/mask.png' } }], edges: [] }).nodes[0]!.opts, { format: 'gif', gifFrames: 6, mask: 'assets/mask.png' });
  assert.match(makeName({ ...v, prompt: 'A slow push-in, at dawn!' }, 36), /^a-slow-push-in-10$/);
  assert.match(makeName({ ...v, prompt: '黎明' }, 1296), /^video-100$/);
  /* two made in the same moment never share a name (a file each); a preset names it when its words do not */
  assert.notEqual(makeName({ ...v, prompt: '' }, 1296), makeName({ ...v, prompt: '' }, 1296));
  assert.match(makeName({ ...v, prompt: '', preset: 'fullBody' }, 46656), /^full-body-1000$/);
});

test('a node is stale when what it would be asked is not what it made the one shown from', () => {
  const node = { id: 'v', x: 0, y: 0, make: 'image' as const, prompt: 'dawn', path: 'assets/image/a.png', versions: ['assets/image/a.png'] };
  const inputs = [{ from: 'n', text: 'cold' }];
  const made = { ...node, made: inputsKey(node, inputs) };
  assert.equal(isStale(made, inputs), false);
  assert.equal(isStale(made, [{ from: 'n', text: 'warm' }]), true);
  assert.equal(isStale({ ...made, prompt: 'dusk' }, inputs), true);
  /* said on the node only when what is wired in changed: its own words and settings changed, the person knows */
  assert.equal(inputsChanged({ ...made, prompt: 'dusk' }, inputs), false);
  assert.equal(inputsChanged(made, [{ from: 'n', text: 'warm' }]), true);
  assert.equal(inputsChanged({ ...made, made: 'abc' }, [{ from: 'n', text: 'warm' }]), false, 'a key from before, of one part: not said');
  assert.equal(isStale({ ...node }, []), false, 'nothing known it was made from');
});

test('a node made and left as it is is not stale, whatever its service was asked in its place', () => {
  const still = { from: 'p', path: 'assets/a.png', media: 'image' as const };
  const now = { nameOf: () => 'Mia', sizeOf: () => ({ w: 1080, h: 1920 }), spec: { frames: true, refs: 4 }, voice: 'anna' };
  const node = { id: 'v', x: 0, y: 0, prompt: 'dawn', path: 'assets/v', versions: ['assets/v'] };
  const clip = { ...node, make: 'video' as const, opts: { sec: 5, mode: 'first' as const } };
  const named = { ...node, make: 'image' as const, prompt: '@Mia at dawn' };
  const voice = { ...node, make: 'tts' as const };
  assert.deepEqual(askedNode(clip, [still], now).opts, { sec: 5, mode: 'first', ratio: '9:16' });
  assert.equal(askedNode(named, [still], now).prompt, 'Mia (reference picture 1) at dawn');
  assert.deepEqual(askedNode(voice, [], now).opts, { voice: 'anna' });
  assert.deepEqual(askedNode({ ...clip, opts: { ...clip.opts, ratio: '1:1' } }, [still], now).opts, { sec: 5, mode: 'first', ratio: '1:1' }, 'a shape picked is kept');
  for (const [n, inputs, old] of [
    [clip, [still], '17wl81c-wre0cn'], [named, [still], '8wzvht-wre0cn'], [voice, [], '1a7jxsm-w7k42t'],
  ] as const) {
    const stale = (x: CanvasDoc['nodes'][number], into: Parameters<typeof isStale>[1] = inputs) => isStale(x, into, askedNode(x, into, now));
    /* the key kept now, and the one 0.5.5 kept */
    for (const made of [inputsKey(n, inputs), old]) {
      const kept = { ...n, made };
      assert.equal(stale(kept), false);
      assert.equal(stale({ ...kept, prompt: 'dusk' }), true, 'its words changed');
      assert.equal(stale({ ...kept, model: 'other' }), true, 'its model changed');
      assert.equal(stale(kept, [{ ...still, path: 'assets/b.png' }]), true, 'what is wired in changed');
    }
  }
});

test('a node is not stale for its board being saved and opened again', () => {
  /* the settings in the order they were picked, one of them off again */
  const node = { id: 'v', x: 0, y: 0, make: 'video' as const, prompt: 'dawn', path: 'v.mp4', versions: ['v.mp4'], opts: { mode: 'first' as const, ratio: '9:16', count: 1, transparent: false } };
  const [opened] = readCanvasDoc({ nodes: [{ ...node, made: inputsKey(node, []) }], edges: [] }).nodes;
  assert.equal(isStale(opened!, []), false);
  assert.equal(isStale({ ...opened!, opts: { ...opened!.opts, ratio: '1:1' } }, []), true);
});

test('a new edge goes after the others into its node; one can be put first', () => {
  const doc = { nodes: [], edges: [{ id: 'a', from: 'x', to: 'v', order: 0 }, { id: 'b', from: 'y', to: 'v', order: 1 }, { id: 'c', from: 'z', to: 'w' }] };
  assert.equal(nextOrder(doc, 'v'), 2);
  assert.equal(nextOrder(doc, 'w'), 0);
  assert.deepEqual(reorder(doc, 'v', 'b').map((e) => [e.id, e.order]), [['a', 1], ['b', 0], ['c', undefined]]);
});

test('what a node made is its newest version, shown', () => {
  assert.deepEqual(withVersion({ versions: ['a', 'b'], path: 'a', made: 'k1' }, { path: 'c', made: 'k2' }), { versions: ['a', 'b', 'c'], path: 'c', made: 'k2' });
  assert.deepEqual(withVersion({}, { path: 'a', made: 'k' }), { versions: ['a'], path: 'a', made: 'k' });
});

test('a receipt is read past the lines a service says while it works', () => {
  assert.deepEqual(receiptOf('Taking the background out on this computer with BiRefNet Lite…\n{\n "src": "assets/a-cutout.png"\n}'), { src: 'assets/a-cutout.png' });
  assert.deepEqual(receiptOf('{"src":"assets/b.png"}'), { src: 'assets/b.png' });
});

test('a node read back keeps the style, the camera move and the camera picked for it', () => {
  const doc = readCanvasDoc({ nodes: [{ id: 'a', x: 0, y: 0, make: 'image', prompt: '', opts: { ratio: '1:1', style: 'anime', effect: 'orbit', camera: 'film35|auto|18|2_8' } }], edges: [] });
  assert.deepEqual(doc.nodes[0]!.opts, { ratio: '1:1', style: 'anime', effect: 'orbit', camera: 'film35|auto|18|2_8' });
});

test('a board changed here and by an agent meanwhile merges by node: each side keeps what only it changed, the person\'s stands where both did', () => {
  const base: CanvasDoc = { nodes: [{ id: 'a', x: 0, y: 0, text: 'one' }, { id: 'b', x: 400, y: 0, text: 'two' }, { id: 'g', x: 0, y: 400, group: 'Shots', color: 'gray' }, { id: 'c', x: 10, y: 10, parent: 'g', text: 'in it' }], edges: [{ id: 'e', from: 'a', to: 'b' }] };
  /* the person moved a, rewrote b and took the group away (and what was in it with it) */
  const ours: CanvasDoc = { nodes: [{ id: 'a', x: 50, y: 0, text: 'one' }, { id: 'b', x: 400, y: 0, text: 'two, again' }], edges: [{ id: 'e', from: 'a', to: 'b' }] };
  /* an agent rewrote b too, added a note wired from a, and put a node in the group */
  const theirs: CanvasDoc = { nodes: [...base.nodes.map((n) => (n.id === 'b' ? { ...n, text: 'the agent\'s' } : n)), { id: 'n', x: 0, y: 800, text: 'new' }, { id: 'd', x: 20, y: 20, parent: 'g', text: 'also in it' }],
    edges: [...base.edges, { id: 'f', from: 'a', to: 'n' }] };
  const merged = mergeCanvasDocs(base, ours, theirs);
  assert.deepEqual(merged.nodes.map((n) => n.id), ['a', 'b', 'n', 'd']);
  assert.equal(merged.nodes[0]!.x, 50);
  assert.equal(merged.nodes[1]!.text, 'two, again', 'both changed it: the person\'s');
  assert.equal(merged.nodes[3]!.parent, undefined, 'its group is gone: in none');
  assert.deepEqual(merged.edges.map((e) => e.id), ['e', 'f']);
  /* nothing changed on one side: the other's whole */
  assert.equal(canvasKey(mergeCanvasDocs(base, base, theirs)), canvasKey(readCanvasDoc(theirs)));
  assert.equal(canvasKey(mergeCanvasDocs(base, ours, base)), canvasKey(readCanvasDoc(ours)));
});

test('a single group wire follows member changes, preserves explicit inputs and survives ungrouping', () => {
  const target = { id: 'v', x: 500, y: 0, make: 'video' as const, path: 'video.mp4' };
  const doc: CanvasDoc = { nodes: [
    { id: 'g', x: 0, y: 0, group: 'References' },
    { id: 'a', x: 200, y: 0, parent: 'g', path: 'a.png' },
    { id: 'b', x: 0, y: 0, parent: 'g', path: 'b.png' },
    { id: 'c', x: 0, y: 200, parent: 'g', text: 'a quiet street' },
    target,
  ], edges: [{ id: 'group', from: 'g', to: 'v', order: 0 }] };
  const inputs = () => inputsOf(doc, 'v', () => 'image');
  assert.deepEqual(inputs().map((i) => i.from), ['a', 'b', 'c']);
  const made = { ...target, made: inputsKey(target, inputs()) };
  doc.nodes.push({ id: 'd', x: 0, y: 400, parent: 'g', make: 'image' });
  assert.deepEqual(wireSources(doc, 'v').map(({ node }) => node.id), ['a', 'b', 'c', 'd']);
  doc.nodes.at(-1)!.path = 'd.png';
  assert.ok(inputsChanged(made, inputs()));
  delete doc.nodes[2]!.parent;
  assert.deepEqual(inputs().map((i) => i.from), ['a', 'c', 'd']);
  doc.edges.push({ id: 'single', from: 'a', to: 'v', order: 1 });
  const before = inputs();
  assert.deepEqual(before.map((i) => i.from), ['c', 'd', 'a']);
  assert.deepEqual(makeRequest(target, before, 'take', { refs: 3 }).args['input-reference'], ['d.png', 'a.png']);
  doc.edges = separateGroupEdges(doc, new Set(['g']));
  doc.nodes.shift();
  assert.deepEqual(inputs(), before);
  assert.equal(doc.edges.length, 3);
  assert.equal(doc.edges[2]!.id, 'single');
});

test('a group cannot feed its destination back into itself, even on an imported board', () => {
  const doc = readCanvasDoc({ nodes: [
    { id: 'g', x: 0, y: 0, group: 'References' },
    { id: 't', x: 0, y: 0, parent: 'g', text: 'target' },
  ], edges: [{ id: 'e', from: 'g', to: 't' }] });
  assert.deepEqual(wireSources(doc, 't'), []);
});

test('ComfyUI audio keeps the workflow voice and duration when switching models', () => {
  const base = { id: 'sound', x: 0, y: 0, prompt: 'Welcome', opts: { sec: 30, voice: 'other-service' } };
  const speech = { ...base, make: 'tts' as const };
  assert.deepEqual(makeRequest(speech, [], 'intro', { workflowAudio: true }).args, { out: 'intro', text: 'Welcome' });
  assert.equal(makeRequest(speech, [], 'intro').args.voice, 'other-service');
  assert.deepEqual(makeRequest({ ...base, make: 'music' }, [], 'theme', { workflowAudio: true }).args, { out: 'theme', prompt: 'Welcome' });
});
