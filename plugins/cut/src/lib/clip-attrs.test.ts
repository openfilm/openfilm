import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attrsOf, groupsOf, motionKeyframes, pasteAttrs, type AttrClip, type AttrGroup } from './clip-attrs.ts';
import { declared, maskCss, maskDefault, maskOf, maskStrokeOf, withDeclarations, writeMotion, type Motion, type TimelineBlock } from '@openfilm/film/page';

const ALL = new Set<AttrGroup>(['place', 'blend', 'volume', 'fade']);
const video = (id: string, more: Partial<AttrClip> = {}): AttrClip => ({ id, src: `${id}.mp4`, ...more } as AttrClip);

test('a clip\'s attributes: its place, its blending, its volume and its fades', () => {
  const red = video('red', { box: { x: 10, y: 20, w: 960, h: 540, r: 5 }, style: 'opacity: 0.5; mix-blend-mode: screen; border-radius: 8px', volume: 0.4, overrides: [{ fade: [0.5, 1] }] as never });
  const attrs = attrsOf(red);
  assert.deepEqual(attrs.place, { x: 10, y: 20, w: 960, h: 540, r: 5 });
  assert.deepEqual(attrs.blend, { opacity: '0.5', mode: 'screen' });
  assert.equal(attrs.volume, 0.4);
  assert.deepEqual(attrs.fade, [0.5, 1]);
  assert.deepEqual(groupsOf(attrs), ['place', 'frame', 'blend', 'volume', 'fade'], 'no mask, none offered; round corners are a frame');
  assert.deepEqual(groupsOf(attrsOf(video('plain'))), ['place', 'blend', 'volume', 'fade'], 'a plain clip has these alone');
  assert.deepEqual(groupsOf(attrsOf({ id: 'bed', src: 'bed.wav' } as AttrClip)), ['volume', 'fade'], 'a sound has no picture');
});

test('pasted: the ticked groups, onto clips that can take them; the rest of a style stays; a fade fits the clip', () => {
  const attrs = attrsOf(video('red', { box: { x: 10, y: 20, w: 960, h: 540 }, style: 'opacity: 0.5', volume: 0.4, overrides: [{ fade: [2, 2] }] as never }));
  const blue = { loc: 'film.html#0.2', clip: video('blue', { style: 'filter: blur(2px)' }), lengthS: 6 };
  const bed = { loc: 'film.html#1.0', clip: { id: 'bed', src: 'bed.wav' } as AttrClip, lengthS: 3 };
  assert.deepEqual(pasteAttrs(attrs, ALL, [blue, bed]), [
    { loc: 'film.html#0.2', prop: 'box', value: { x: 10, y: 20, w: 960, h: 540 } },
    { loc: 'film.html#0.2', prop: 'style', value: 'filter: blur(2px); opacity: 0.5' },
    { loc: 'film.html#0.2', prop: 'volume', value: 0.4 },
    { loc: 'film.html#0.2', prop: 'fade', value: [2, 2] },
    { loc: 'film.html#1.0', prop: 'volume', value: 0.4 },
    { loc: 'film.html#1.0', prop: 'fade', value: [1.5, 1.5] },
  ]);
  /* only the place ticked; the clip copied from is left alone */
  assert.deepEqual(pasteAttrs(attrs, new Set(['place']), [blue, { loc: 'film.html#0.0', clip: video('red'), lengthS: 6 }]), [
    { loc: 'film.html#0.2', prop: 'box', value: { x: 10, y: 20, w: 960, h: 540 } },
  ]);
  /* a clip with no place of its own copied: the target's goes too (it is back to its default) */
  assert.deepEqual(pasteAttrs(attrsOf(video('plain')), new Set(['place']), [blue]), [{ loc: 'film.html#0.2', prop: 'box', value: null }]);
});

test('a mask and its stroke are pasted, drawn again in the target\'s box; its faded edges and the rest of its style stay', () => {
  const box = { x: 0, y: 0, w: 960, h: 540 };
  const shape = { ...maskDefault('ellipse', box), x: 30, feather: 10 };
  const stroke = { position: 'outside' as const, width: 4, color: '#ffffff' };
  const masked = withDeclarations('opacity: 0.8', maskCss(() => undefined, shape, box, stroke) as Record<string, string | null>);
  const attrs = attrsOf(video('red', { box, style: masked }));
  assert.deepEqual(groupsOf(attrs), ['place', 'blend', 'mask', 'volume', 'fade']);
  /* the target, square, with faded edges of its own */
  const edges = withDeclarations('filter: blur(2px)', { 'mask-image': 'linear-gradient(to right, transparent 0%, #000 10%)', 'mask-composite': null });
  const blue = { loc: 'film.html#0.2', clip: video('blue', { box: { x: 0, y: 0, w: 500, h: 500 }, style: edges }), lengthS: 6 };
  const [edit] = pasteAttrs(attrs, new Set(['mask']), [blue]);
  assert.equal(edit?.prop, 'style');
  const style = String(edit!.value);
  const read = (prop: string) => declared(style, prop);
  const got = maskOf(read('mask-image'), read('mask-composite'), { w: 500, h: 500 })!;
  for (const [k, v] of Object.entries(shape)) {
    if (typeof v === 'number') assert.ok(Math.abs((got as unknown as Record<string, number>)[k]! - v) < 0.05, `${k}: the same, in % of its box`);
    else assert.equal((got as unknown as Record<string, unknown>)[k], v);
  }
  assert.deepEqual(maskStrokeOf(read('filter')), stroke);
  assert.match(read('filter') ?? '', /^blur\(2px\) /, 'its own filter kept');
  assert.match(read('mask-image') ?? '', /^linear-gradient\(to right, transparent 0%, #000 10%\), /, 'its faded edges kept, above the mask');
  assert.equal(read('opacity'), undefined, 'blending not ticked');
});

test('a line of words onto others: its style and its animation, each on its own; what it has not set goes back to the page\'s own', () => {
  const words = (id: string, overrides: unknown[]): AttrClip => ({ id, src: 'saved/openfilm/text-plain/index.html', overrides } as unknown as AttrClip);
  const red = words('red', [
    { at: ':root', style: { '--color': '#ff0000', '--stroke': '6px', '--size': '80vh', '--in': 'pop', '--in-time': '0.4s' } },
    { at: '.t', text: 'Hello' },
  ]);
  const attrs = attrsOf(red);
  assert.deepEqual(attrs.text, { look: { '--color': '#ff0000', '--stroke': '6px', '--size': '80vh' }, motion: { '--in': 'pop', '--in-time': '0.4s' } });
  assert.deepEqual(groupsOf(attrs), ['place', 'blend', 'text', 'textMotion', 'fade']);
  assert.equal(attrsOf(video('v')).text, null, 'a video has no words');
  const blue = { loc: 'film.html#0.1', clip: words('blue', [
    { at: ':root', style: { '--font': 'Serif', '--glow': '4px', '--out': 'fade' } },
    { at: '.t', text: 'World', runs: [{ from: 0, to: 2, style: { color: '#00ff00', fontStyle: 'italic', verticalAlign: 'super' } }] },
    { fade: [0.5, 0] },
  ]), lengthS: 3 };
  assert.deepEqual(pasteAttrs(attrs, new Set(['text']), [blue]), [{ loc: 'film.html#0.1', prop: 'overrides', value: [
    { at: ':root', style: { '--out': 'fade', '--color': '#ff0000', '--stroke': '6px', '--size': '80vh' } },
    /* its words stay; what a look says of them (their own color, italic) gives way to the look's */
    { at: '.t', text: 'World', runs: [{ from: 0, to: 2, style: { verticalAlign: 'super' } }] },
    { fade: [0.5, 0] },
  ] }]);
  assert.deepEqual(pasteAttrs(attrs, new Set(['textMotion']), [blue]), [{ loc: 'film.html#0.1', prop: 'overrides', value: [
    { at: ':root', style: { '--font': 'Serif', '--glow': '4px', '--in': 'pop', '--in-time': '0.4s' } },
    { at: '.t', text: 'World', runs: [{ from: 0, to: 2, style: { color: '#00ff00', fontStyle: 'italic', verticalAlign: 'super' } }] },
    { fade: [0.5, 0] },
  ] }]);
  /* onto a video: nothing of the words */
  assert.deepEqual(pasteAttrs(attrs, new Set(['text', 'textMotion']), [{ loc: 'film.html#0.2', clip: video('v'), lengthS: 3 }]), []);
});

test('how a sound is changed is pasted onto what has one, and offered only where the copy has it', () => {
  const audio = { denoise: 0.5, voice: 'robot', place: 'hall', wet: 0.3 };
  const attrs = attrsOf(video('red', { overrides: [{ fade: [0.5, 0], audio }] as never }));
  assert.deepEqual(attrs.audio, audio);
  assert.deepEqual(groupsOf(attrs), ['place', 'blend', 'volume', 'audio', 'fade']);
  const bed = { loc: 'film.html#1.0', clip: { id: 'bed', src: 'bed.wav' } as AttrClip, lengthS: 3 };
  const card = { loc: 'film.html#0.1', clip: { id: 'card', src: 'scenes/card.html' } as AttrClip, lengthS: 3 };
  assert.deepEqual(pasteAttrs(attrs, new Set(['audio']), [bed, card]), [{ loc: 'film.html#1.0', prop: 'audio', value: audio }]);
});

const pasted = (from: AttrClip, groups: AttrGroup[], onto: AttrClip, lengthS = 6, more: Parameters<typeof attrsOf>[1] = {}) => {
  const edits = pasteAttrs(attrsOf(from, more), new Set(groups), [{ loc: 'film.html#0.1', clip: onto, lengthS }]);
  const style = String(edits.find((e) => e.prop === 'style')?.value ?? '');
  return { edits, style, read: (prop: string) => declared(style, prop) };
};

test('a crop, how it fills its box, what is behind it and its frame are pasted, a crop as round as the box it is cut from', () => {
  const from = video('red', { style: 'object-fit: cover; clip-path: inset(10% 0% 10% 0% round 12px); --of-fill: blur 50; border-radius: 12px; filter: brightness(1.2) drop-shadow(4px 8px 24px #00000073)' });
  assert.deepEqual(groupsOf(attrsOf(from)), ['place', 'crop', 'frame', 'blend', 'color', 'volume', 'fade']);
  const all = pasted(from, ['crop', 'frame'], video('blue', { style: 'opacity: 0.5; filter: contrast(1.1)' }));
  assert.equal(all.read('object-fit'), 'cover');
  assert.equal(all.read('--of-fill'), 'blur 50');
  assert.equal(all.read('border-radius'), '12px');
  assert.equal(all.read('clip-path'), 'inset(10% 0% 10% 0% round 12px)');
  assert.equal(all.read('filter'), 'contrast(1.1) drop-shadow(4px 8px 24px #00000073)', 'its own color stays, the shadow comes');
  assert.equal(all.read('opacity'), '0.5');
  /* the crop alone, onto a clip with corners of its own: cut as round as those */
  assert.equal(pasted(from, ['crop'], video('blue', { style: 'border-radius: 4px' })).read('clip-path'), 'inset(10% 0% 10% 0% round 4px)');
  /* the frame alone, onto one without: its corners and no crop */
  const framed = pasted(from, ['frame'], video('blue'));
  assert.equal(framed.read('clip-path'), undefined);
  assert.equal(framed.read('border-radius'), '12px');
  /* onto a page: cropped, and no more of how a picture fills its box */
  const page = pasted(from, ['crop'], { id: 'card', src: 'scenes/card.html' } as AttrClip);
  assert.equal(page.read('clip-path'), 'inset(10% 0% 10% 0%)');
  assert.equal(page.read('object-fit'), undefined);
});

test('onto a picture turned over, corners, shadow and mask are pasted as they are seen', () => {
  const box = { x: 0, y: 0, w: 960, h: 540 };
  const shape = { ...maskDefault('ellipse', box), x: 20 };
  const from = video('red', { box, style: withDeclarations('border-radius: 30px 0px 0px 0px; filter: drop-shadow(10px 4px 6px #000000)', maskCss(() => undefined, shape, box) as Record<string, string | null>) });
  const { read } = pasted(from, ['frame', 'mask'], video('blue', { box, style: '--of-flip: x' }));
  assert.equal(read('--of-flip'), 'x', 'it stays turned over');
  assert.equal(read('border-radius'), '0px 30px 0px 0px');
  assert.match(read('filter') ?? '', /drop-shadow\(-10px 4px 6px #000000\)/);
  assert.ok(Math.abs(maskOf(read('mask-image'), read('mask-composite'), box)!.x - 80) < 0.05, 'the mask on the side it was');
  /* turned over by the paste, what it has of its own is seen where it was */
  const turned = pasted(video('red', { style: '--of-flip: x' }), ['crop'], video('blue', { box, style: 'border-radius: 30px 0px 0px 0px; filter: drop-shadow(10px 4px 6px #000000)' }));
  assert.equal(turned.read('--of-flip'), 'x');
  assert.equal(turned.read('border-radius'), '0px 30px 0px 0px');
  assert.match(turned.read('filter') ?? '', /drop-shadow\(-10px /);
});

test('its motions are pasted with their keyframes, shortened to fit; a slot it has none in is emptied', () => {
  const keyframes = { 'motion-in-rise': 'from { translate: 0 20vh }', 'motion-out-fade': 'to { opacity: 0 }' };
  const from = video('red', { style: 'opacity: 0.9; animation: motion-in-rise 1.2s cubic-bezier(0.2, 0, 0, 1) backwards, motion-out-fade 0.8s ease-in calc(var(--clip-length) - 0.8s) forwards' });
  const attrs = attrsOf(from, { keyframes });
  assert.deepEqual(attrs.motion, {
    in: { name: 'motion-in-rise', body: keyframes['motion-in-rise'], secs: 1.2, ease: 'cubic-bezier(0.2, 0, 0, 1)' },
    out: { name: 'motion-out-fade', body: keyframes['motion-out-fade'], secs: 0.8, ease: 'ease-in' },
  });
  assert.deepEqual(motionKeyframes(attrs), keyframes);
  const onto = video('blue', { style: 'animation: motion-loop-sway 2s linear infinite, blue--scale 1s linear both' });
  assert.equal(pasted(from, ['motion'], onto, 6, { keyframes }).read('animation'),
    'motion-in-rise 1.2s cubic-bezier(0.2, 0, 0, 1) backwards, motion-out-fade 0.8s ease-in calc(var(--clip-length) - 0.8s) forwards, blue--scale 1s linear both');
  assert.equal(pasted(from, ['motion'], onto, 1, { keyframes }).read('animation'),
    'motion-in-rise 0.6s cubic-bezier(0.2, 0, 0, 1) backwards, motion-out-fade 0.4s ease-in calc(var(--clip-length) - 0.4s) forwards, blue--scale 1s linear both');
  assert.deepEqual(pasted(from, ['motion'], { id: 'bed', src: 'bed.wav' } as AttrClip, 6, { keyframes }).edits, [], 'a sound takes none');
});

test('its keyframes are pasted at the same moments; its own on it before give way', () => {
  const keyframes = { 'red--scale': '0% { scale: 1 } 100% { scale: 1.5 }' };
  const from = video('red', { style: 'animation: red--scale 2s linear both' });
  const { edits } = pasted(from, ['keys'], video('blue'), 6, { keyframes });
  assert.deepEqual(edits, [{ loc: 'film.html#0.1', prop: 'motion', value: { scale: [{ t: 0, v: 1 }, { t: 2, v: 1.5 }] } }]);
});

test('the keyframes a color moves by go with the color, its others by themselves', () => {
  const keyframes = { 'red--scale': '0% { scale: 1 } 100% { scale: 1.5 }', 'red--color-exposure': '0% { --color-exposure: 0 } 100% { --color-exposure: 1 }', 'red--of-grain': '0% { --of-grain: 0 } 100% { --of-grain: 1 }' };
  const from = video('red', { style: 'animation: red--scale 2s linear both, red--color-exposure 2s linear both, red--of-grain 1s linear both' });
  const attrs = attrsOf(from, { keyframes });
  assert.deepEqual(groupsOf(attrs), ['place', 'keys', 'blend', 'color', 'volume', 'fade'], 'a color though no file says it');
  assert.deepEqual([Object.keys(attrs.keys!), Object.keys(attrs.color!.keys)], [['scale'], ['color-exposure', 'of-grain']]);
  const blue = (): AttrClip => video('blue'), own: Motion = { opacity: [{ t: 0, v: 0.5 }], 'color-tint': [{ t: 0, v: 9 }] };
  const onto = (groups: AttrGroup[], clip = blue()) => pasteAttrs(attrs, new Set(groups), [{ loc: 'film.html#0.1', clip, lengthS: 6, motion: own }]).find((e) => e.prop === 'motion')?.value as Motion | undefined;
  assert.deepEqual(onto(['keys']), { ...attrs.keys, 'color-tint': own['color-tint'] }, 'its own color goes on moving');
  assert.deepEqual(onto(['color']), { opacity: own.opacity, ...attrs.color!.keys });
  assert.deepEqual(onto(['keys', 'color']), { ...attrs.keys, ...attrs.color!.keys });
  assert.equal(onto(['blend']), undefined);
  assert.equal(onto(['color'], { id: 'blue', src: 'card.html' } as AttrClip), undefined, 'a page has another color');
});

test('its color in CSS, its cutout, its retouching and its quality go onto what takes them', () => {
  const from = video('red', { style: '--of-lut: url(looks/red.ctf); --of-vignette: 0.4; --of-cutout: 1; --of-cutout-color: #00ff00; --of-beauty-smooth: 0.5; --of-denoise: 50; filter: saturate(1.4)' });
  const attrs = attrsOf(from);
  assert.deepEqual(groupsOf(attrs), ['place', 'blend', 'color', 'cutout', 'beauty', 'quality', 'volume', 'fade']);
  assert.equal(attrs.color!.graded, true);
  const every: AttrGroup[] = ['color', 'cutout', 'beauty', 'quality'];
  const footage = pasted(from, every, video('blue', { style: '--of-grain: 0.2; --of-beauty-slim: 0.3; filter: brightness(1.1) drop-shadow(0px 8px 24px #00000073)' }));
  assert.equal(footage.read('--of-vignette'), '0.4');
  assert.equal(footage.read('--of-grain'), undefined, 'the finish it had gives way');
  assert.equal(footage.read('filter'), 'saturate(1.4) drop-shadow(0px 8px 24px #00000073)');
  assert.equal(footage.read('--of-cutout'), '1');
  assert.equal(footage.read('--of-cutout-color'), '#00ff00');
  assert.equal(footage.read('--of-beauty-smooth'), '0.5');
  assert.equal(footage.read('--of-beauty-slim'), undefined);
  assert.equal(footage.read('--of-denoise'), '50');
  assert.equal(footage.read('--of-lut'), undefined, 'its files are the editor\'s to write');
  const still = pasted(from, every, { id: 'photo', src: 'photo.jpg' } as AttrClip);
  assert.equal(still.read('--of-cutout'), '1');
  assert.equal(still.read('--of-denoise'), undefined, 'a still has no frames to clean');
  assert.deepEqual(pasted(from, every, { id: 'card', src: 'scenes/card.html' } as AttrClip).edits, [], 'a page takes none of them');
  assert.ok(!groupsOf(attrsOf(video('red', { style: '--of-cutout: 1; --of-cutout-track: abc' }))).includes('cutout'), 'one that follows a thing in this picture is its own');
});

test('its speed is offered when it is not its own, with the points it changes along', () => {
  const block = (more: Partial<TimelineBlock>) => ({ id: 'red', kind: 'video', label: 'red', startMs: 0, endMs: 4000, src: 'red.mp4', inMs: 0, sourceDurMs: 8000, anchor: { trimFrom: 0 }, ...more }) as TimelineBlock;
  assert.equal(attrsOf(video('red'), { block: block({}) }).speed, null);
  assert.deepEqual(attrsOf(video('red'), { block: block({ speed: 2 }) }).speed, { speed: 2, points: null });
  assert.ok(groupsOf(attrsOf(video('red'), { block: block({ speed: 2 }) })).includes('speed'));
  const bent = attrsOf(video('red'), { block: block({ speed: 2, curve: [[0, 1], [8, 4]] }) }).speed!;
  assert.equal(bent.points!.length, 2);
  assert.ok(bent.points![1]!.v > bent.points![0]!.v);
});

test('a mask is copied with its keyframes, a clip\'s other keyframes left to their own box; onto a picture turned over it moves as it was seen to', () => {
  const mask = { shape: 'rect', x: 20, y: 50, w: 40, h: 40, rotate: 0, feather: 0, radius: 0, invert: false } as const;
  const { style, keyframes } = writeMotion({ id: 'a', style: withDeclarations('', maskCss(() => undefined, mask, { w: 640, h: 360 })!) },
    { translate: [{ t: 0, v: [0, 0] }, { t: 1, v: [10, 0] }], 'mask-x': [{ t: 0, v: 20 }, { t: 1, v: 60 }], 'mask-y': [{ t: 0, v: 50 }, { t: 1, v: 50 }] });
  const from = { id: 'a', src: 'a.mp4', box: { x: 0, y: 0, w: 640, h: 360 }, style };
  const attrs = attrsOf(from, { keyframes: keyframes as Record<string, string> });
  assert.deepEqual([Object.keys(attrs.keys!), Object.keys(attrs.mask!.keys)], [['translate'], ['mask-x', 'mask-y']]);
  const motionOnto = (groups: AttrGroup[], css: string, motion: Motion = {}) => pasteAttrs(attrs, new Set(groups), [{ loc: '@1', lengthS: 3, motion, clip: { id: 'b', src: 'b.mp4', box: { x: 0, y: 0, w: 320, h: 180 }, style: css } }])
    .find((e) => e.prop === 'motion')?.value as Motion | undefined;
  assert.deepEqual(motionOnto(['mask'], ''), attrs.mask!.keys);
  assert.deepEqual(motionOnto(['mask'], '--of-flip: x')!['mask-x'], [{ t: 0, v: 80 }, { t: 1, v: 40 }]);
  const own: Motion = { scale: [{ t: 0, v: 2 }], 'mask-w': [{ t: 0, v: 9 }] };
  assert.deepEqual(motionOnto(['mask'], '', own), { scale: own.scale, ...attrs.mask!.keys }, 'its own mask\'s go, its others stay');
  assert.deepEqual(motionOnto(['keys'], '', own), { translate: attrs.keys!.translate, 'mask-w': own['mask-w'] });
  assert.equal(motionOnto(['blend'], '', own), undefined);
});

test('graded videos and stills offer color, sound never does, and the editor handles the files', () => {
  const style = '--of-lut: url(looks/shot-v1.ctf)';
  for (const src of ['clip.mp4', 'photo.png']) {
    const attrs = attrsOf({ id: 'v1', src, style });
    assert.equal(attrs.color?.graded, true);
    assert.ok(groupsOf(attrs).includes('color'));
    const target = { loc: 'film.html#0.2', clip: video('v2', { style: 'opacity: 0.7' }), lengthS: 5 };
    assert.deepEqual(pasteAttrs(attrs, new Set(['color']), [target]), []);
  }
  for (const clip of [{ src: 'voice.wav' }, { src: 'clip.mp4', sound: true }]) {
    assert.ok(!groupsOf(attrsOf({ id: 'a', ...clip, style })).includes('color'));
  }
});

test('an ungraded shot can explicitly supply empty color for paste, leaving other keyframes alone', () => {
  for (const src of ['photo.png', 'shot.mp4']) {
    const attrs = attrsOf({ id: 'plain', src }, { includePlainColor: true });
    assert.ok(groupsOf(attrs).includes('color'));
    assert.equal(attrs.color?.graded, false);
    const motion: Motion = { opacity: [{ t: 0, v: 0.6 }], 'color-exposure': [{ t: 0, v: 1 }] };
    const target = { loc: 'film.html#0.2', clip: video('dest'), lengthS: 3, motion };
    const edits = pasteAttrs(attrs, new Set(['color']), [target]);
    assert.deepEqual(edits.find((e) => e.prop === 'motion')?.value, { opacity: motion.opacity });
    assert.deepEqual(pasteAttrs(attrs, new Set(), [target]), []);
  }
  for (const src of ['voice.wav', 'page.html']) {
    assert.ok(!groupsOf(attrsOf({ id: 'plain', src }, { includePlainColor: true })).includes('color'));
  }
});
