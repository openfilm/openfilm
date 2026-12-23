import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askedNode, makeRequest, type MakeInput, type MakeOptions, type ModelSpec } from './canvas.ts';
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
