import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askedNode, copyOf, readCanvasDoc, makeRequest, type MakeInput, type MakeOptions, type ModelSpec } from './canvas.ts';
import { canAddPicture, pictureMentions } from './picture-mentions.ts';

const pictures = [
  { id: 'a', name: '山谷', path: 'assets/dawn.png', renamed: true },
  { id: 'b', name: '山谷', path: 'assets/dusk.png', renamed: true },
  { id: 'c', name: 'Sky Bridge', path: 'assets/bridge.png', renamed: true },
];

test('the picker searches titles and filenames, including already connected cards', () => {
  const wired = new Set(['b']);
  assert.deepEqual(pictureMentions(pictures, wired, '山').map(p => [p.id, p.mention, p.connected]), [
    ['b', '山谷 [dusk.png]', true], ['a', '山谷 [dawn.png]', false],
  ]);
  assert.deepEqual(pictureMentions(pictures, wired, 'SKY').map(p => p.mention), ['Sky Bridge']);
  assert.deepEqual(pictureMentions(pictures, wired, 'DAWN').map(p => p.id), ['a']);
});

test('a picked name resolves to the actual picture number including after reordering', () => {
  const inputs: MakeInput[] = pictures.map(p => ({ from: p.id, path: p.path, media: 'image' }));
  const picked = pictureMentions(pictures, new Set(), 'dusk')[0]!;
  const node = { id: 'out', x: 0, y: 0, make: 'image' as const, prompt: `@${picked.mention} at @Sky Bridge` };
  const view = { nameOf: (id: string) => pictures.find(p => p.id === id)!.name, sizeOf: () => undefined };
  const request = makeRequest(askedNode(node, inputs, view), inputs, 'scene');
  assert.deepEqual(request.args.ref, pictures.map(p => p.path));
  assert.equal(request.args.prompt, '山谷 (reference picture 2) at Sky Bridge (reference picture 3)');
  const reversed = [inputs[1]!, inputs[2]!, inputs[0]!];
  const video = makeRequest(askedNode({ ...node, make: 'video' as const }, reversed, view), reversed, 'movie');
  assert.equal(video.args.prompt, '山谷 (reference picture 1) at Sky Bridge (reference picture 2)');
  assert.deepEqual(video.args['input-reference'], ['assets/dusk.png', 'assets/bridge.png', 'assets/dawn.png']);
});

test('matching filenames in different folders still resolve by their selected paths', () => {
  const cards = pictures.slice(0, 2).map(p => ({ ...p, path: `assets/${p.id}/view.png` }));
  const offered = pictureMentions(cards, new Set(), '山');
  const node = { id: 'out', x: 0, y: 0, prompt: '@' + offered[1]!.mention };
  const wired = cards.map(p => ({ from: p.id, path: p.path, media: 'image' as const }));
  assert.equal(askedNode(node, wired, { nameOf: () => '山谷', sizeOf: () => undefined }).prompt, '山谷 (reference picture 2)');
});

test('two copies of a picture keep distinct references through saving, changing versions and rewiring', () => {
  const cards = pictures.slice(0, 2).map(p => ({ ...p, path: 'assets/dusk.png' }));
  const picked = pictureMentions(cards, new Set(), '山');
  const refs = picked.map(p => ({ name: p.mention, from: p.id }));
  const prompt = picked.map(p => '@' + p.mention).join(' then ');
  const doc = readCanvasDoc({ nodes: [{ id: 'out', x: 0, y: 0, make: 'image', prompt, pictureRefs: refs }] });
  const out = doc.nodes[0]!;
  assert.deepEqual(out.pictureRefs, refs);
  const inputs = pictures.slice(0, 2).map(p => ({ from: p.id, path: p.path, media: 'image' as const }));
  const view = { nameOf: () => '山谷', sizeOf: () => undefined };
  const request = makeRequest(askedNode(out, inputs, view), inputs, 'scene');
  assert.deepEqual(request.args.ref, ['assets/dawn.png', 'assets/dusk.png']);
  assert.equal(request.args.prompt, '山谷 (reference picture 1) then 山谷 (reference picture 2)');
  assert.equal(askedNode(out, inputs.slice().reverse(), view).prompt, '山谷 (reference picture 2) then 山谷 (reference picture 1)');
  assert.equal(askedNode(out, inputs.slice(1), view).prompt, '@' + picked[0]!.mention + ' then 山谷 (reference picture 1)');
  const edited = readCanvasDoc({ nodes: [{ ...out, prompt: '@' + picked[1]!.mention }] });
  assert.deepEqual(edited.nodes[0]!.pictureRefs, [refs[1]]);
});

test('a later pick cannot reuse a label bound to another card after a rename or a disconnect', () => {
  const old = [{ name: '山谷', from: 'a' }];
  const [other] = pictureMentions([pictures[1]!], new Set(), '山', old);
  assert.notEqual(other!.mention, old[0]!.name);
  const picked = { name: other!.mention, from: other!.id };
  const refs = [...old, picked];
  const saved = (prompt: string) => readCanvasDoc({ nodes: [{ id: 'out', x: 0, y: 0, make: 'image', prompt, pictureRefs: refs }] });
  assert.deepEqual(saved('@' + picked.name + ' and @山谷').nodes[0]!.pictureRefs, refs);
  assert.deepEqual(saved('@' + picked.name).nodes[0]!.pictureRefs, [picked]);
  const [same] = pictureMentions([pictures[0]!], new Set(), '山', old);
  assert.equal(same!.mention, old[0]!.name);
});

test('adding a picture through @ stays within the reference or frame capacity of the current mode', () => {
  const options: Array<['image' | 'video', MakeOptions, ModelSpec]> = [
    ['image', {}, { refs: 2 }], ['image', {}, { refs: 0 }], ['video', {}, { frames: 'first-required' }],
    ['video', { mode: 'firstLast' }, { refs: 0 }], ['video', { mode: 'text' }, {}], ['video', {}, { refs: 3 }],
    ['video', {}, { needs: 'audio' }], ['video', {}, { needs: 'clip', refs: 1 }], ['video', {}, { frames: false, refs: 0 }],
  ];
  for (const [make, opts, spec] of options) {
    for (let n = 0; n <= 3; n++) {
      const inputs = Array.from({ length: n + 1 }, (_, i) => ({ from: String(i), path: `${i}.png`, media: 'image' as const }));
      const request = makeRequest({ id: 'out', x: 0, y: 0, make, opts }, inputs, 'out', spec);
      assert.equal(canAddPicture(make, opts, spec, n, false, false), request.unused === 0);
    }
  }
});

test('the selected card survives changing versions, renaming, reordering, saving and duplication', () => {
  const prompt = 'Use @山谷 [dusk.png] for the sky';
  const source = { id: 'b', make: 'image', x: 1, y: 0, versions: ['assets/new.png'], path: 'assets/new.png' };
  const out = { id: 'out', x: 2, y: 0, make: 'image', prompt, pictureRefs: [{ name: '山谷 [dusk.png]', from: 'b' }] };
  const doc = readCanvasDoc({ nodes: [source, out], edges: [{ id: 'e', from: 'b', to: 'out' }] });
  const refs = [
    { from: 'a', path: 'assets/dusk.png', media: 'image' as const },
    { from: 'b', path: 'assets/new.png', media: 'image' as const },
  ];
  const view = { nameOf: (id: string) => id === 'a' ? '山谷' : 'Evening', sizeOf: () => undefined };
  const target = doc.nodes[1]!;
  assert.equal(askedNode(target, refs, view).prompt, 'Use Evening (reference picture 2) for the sky');
  assert.equal(askedNode(target, refs.slice().reverse(), view).prompt, 'Use Evening (reference picture 1) for the sky');
  assert.equal(askedNode(target, refs.slice(0, 1), view).prompt, prompt);
  const copy = copyOf(doc, new Set(['b', 'out']), { x: 0, y: 1 });
  assert.equal(copy.nodes[1]!.pictureRefs?.[0]?.from, copy.nodes[0]!.id);
  assert.equal(readCanvasDoc({ nodes: [{ ...out, prompt: 'new prompt' }] }).nodes[0]!.pictureRefs, undefined);
});

test('a filename in an older prompt follows one unambiguous version history', () => {
  const prompt = 'Use @山谷 [dusk.png]';
  const node = { id: 'out', x: 0, y: 0, prompt };
  const inputs = pictures.slice(0, 2).map(p => ({ from: p.id, path: 'assets/' + p.id + '.png', media: 'image' as const }));
  const view = { nameOf: () => '山谷', sizeOf: () => undefined, versionsOf: (id: string) => id === 'b' ? ['assets/dusk.png'] : [] };
  assert.equal(askedNode(node, inputs, view).prompt, 'Use 山谷 (reference picture 2)');
  assert.equal(askedNode(node, inputs, { ...view, versionsOf: () => ['assets/dusk.png'] }).prompt, prompt);
  assert.equal(askedNode(node, inputs.slice(0, 1), view).prompt, prompt);
});
