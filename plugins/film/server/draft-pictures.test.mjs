import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../lib/film-doc.mjs';
import { open } from '../lib/shared.mjs';
import { checkFrames, draftPictureMotion, editorMotion, lengthOf, pictureMotion, viewBoxOf } from './draft-pictures.mjs';
import { planNleTimeline } from './nle.mjs';
import { jianyingDraft } from './jianying.mjs';

const stage = { w: 1920, h: 1080 };
/** A frame as samplePicturePage reads it: the element's matrix, its box, how its picture sits in it. */
const frame = (/** @type {Partial<import('./draft-pictures.mjs').PictureFrame>} */ f = {}) => ({ m: [1, 0, 0, 1, 0, 0], o: 1, w: 1920, h: 1080, fit: 'contain', position: '50% 50%', view: 'none', ...f });
const sample = (/** @type {Partial<import('./draft-pictures.mjs').PictureFrame>[]} */ frames, nw = 1920, nh = 1080) => ({ nw, nh, graded: false, vision: {}, frames: frames.map(frame) });
const timing = (/** @type {number} */ n, fade = /** @type {[number, number] | null} */ (null)) => ({ seconds: Array.from({ length: n }, (_, i) => i / 25), length: n / 25, fade });
const near = (/** @type {number[]} */ a, /** @type {number[]} */ b, e = 1e-6) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= e);

test('lengths as the browser computes them: px, a share, an edge offset', () => {
  assert.equal(lengthOf('12px', 100), 12);
  assert.equal(lengthOf('25%', 200), 50);
  assert.equal(lengthOf('0', 10), 0);
  assert.equal(lengthOf('calc(100% - 10px)', 200), 190);
  assert.equal(lengthOf('calc(50% + -4px)', 100), 46);
  assert.equal(lengthOf('3em', 100), null);
  assert.equal(lengthOf('7', 100), null);
});

test('the part of the file a view box keeps', () => {
  assert.deepEqual(viewBoxOf('none', 400, 200), { x: 0, y: 0, w: 400, h: 200 });
  assert.deepEqual(viewBoxOf('inset(10px 25%)', 400, 200), { x: 100, y: 10, w: 200, h: 180 });
  assert.deepEqual(viewBoxOf('xywh(10px 20px 100px 50%)', 400, 200), { x: 10, y: 20, w: 100, h: 100 });
  assert.deepEqual(viewBoxOf('rect(0px 200px 100px 0px)', 400, 200), { x: 0, y: 0, w: 200, h: 100 });
  assert.equal(viewBoxOf('inset(10px round 4px)', 400, 200), null);
});

test('draft filters and inset masks match the browser or leave the complete look to the renderer', async (t) => {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('no ffmpeg');
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-inset-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = { w: 200, h: 100 };
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=200x100:rate=10:duration=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', join(dir, 'shot.mp4')]);
  const clips = [
    { id: 'bar', class: 'bar' },
    { id: 'graded', class: 'bar cool' },
    { id: 'round', style: 'clip-path: circle(35%)' },
    { id: 'soft', style: 'clip-path: inset(15% round 4px)' },
    { id: 'mixed', style: 'filter: opacity(.25) blur(1px)' },
    { id: 'mask', style: 'mask-image: linear-gradient(black, transparent)' },
    { id: 'partial', style: 'clip-path: inset(32.5% 20% 7.5% 45%); opacity: .8; filter: brightness(100%) saturate(1) opacity(50%)' },
    { id: 'moving', style: 'animation: wipe 1s linear both' },
    { id: 'letterbox', class: 'bar', box: { x: 0, y: 0, w: 100, h: 100 } },
    { id: 'cut', style: 'filter: opacity(.5); object-fit: cover', box: { x: 0, y: 0, w: 100, h: 100 } },
  ].map((c, at) => ({ ...c, src: 'shot.mp4', at, time: [0.5, 1.5] }));
  const html = filmHtml({ stage: file, tracks: [{ clips }] }).replace('</head>', `<style>
    .bar { clip-path: inset(38% 14% 38% 14%) }
    .cool { filter: contrast(1.14) brightness(0.93) saturate(1.22) hue-rotate(-8deg) }
    @keyframes wipe { from { clip-path: inset(0% 10%) } to { clip-path: inset(0% 20%) } }
  </style></head>`);
  writeFileSync(join(dir, 'film.html'), html);
  const session = await open(dir);
  try {
    const { film } = session;
    const ask = (id) => ({ id, kind: 'video', at: clips.findIndex(c => c.id === id), seconds: [0, 0.5, 0.9],
      length: 1, fade: null, stage: file, file, allowRectangle: true });
    const forbidden = () => assert.fail('unsupported effects require no video seek or screenshot');
    const probe = { page: film.page, seek: forbidden, capture: forbidden };
    const body = () => film.page.evaluate(() => document.body.outerHTML);
    const before = await body();
    for (const [id, reason] of [['graded', 'a filter'], ['round', 'a clip path'], ['soft', 'a clip path'], ['mixed', 'a filter'], ['mask', 'a mask']]) {
      assert.deepEqual(await draftPictureMotion(probe, ask(id)), { reason });
    }
    assert.deepEqual(await draftPictureMotion(probe, { ...ask('bar'), allowRectangle: false }), { reason: 'a clip path' });
    assert.equal(await body(), before, 'off-screen filter checks restore the host styles');
    const bar = await draftPictureMotion(film, ask('bar'));
    assert.deepEqual(bar.rectangle, { left: 0.14, top: 0.38, right: 0.86, bottom: 0.62 });
    const partial = await draftPictureMotion(film, ask('partial'));
    assert.deepEqual(partial, { place: { x: 0, y: 0, scale: 1, rotation: 0, alpha: 0.4 }, keys: [],
      rectangle: { left: 0.45, top: 0.325, right: 0.8, bottom: 0.925 } });
    for (const id of ['moving', 'letterbox', 'cut']) assert.ok('reason' in await draftPictureMotion(film, ask(id)), id);
    const pictures = [bar, partial].map((draftMotion, at) => ({ id: String(at), kind: 'video', src: 'shot.mp4', path: '/p/shot.mp4',
      at, end: at + 1, from: 0.5, speed: 1, track: 0, hidden: false, styled: true, draftMotion, facts: { ...file, duration: 2, hasVideo: true } }));
    const plan = planNleTimeline({ stage: file, duration: 2, pictures, sounds: [] },
      { title: 'Masks', fps: 30, audio: 'clips', media: 'link', mediaDir: '/d/Masks/media', editable: true });
    const { info } = jianyingDraft(plan, { name: 'Masks', folder: '/d/Masks', root: '/d' });
    assert.deepEqual(info.materials.videos.map(v => v.path), ['/p/shot.mp4']);
    assert.deepEqual(info.materials.common_mask.map(({ config: m }) => [m.centerX, m.centerY, m.width, m.height]),
      [[0, 0, 0.72, 0.24], [0.25, -0.25, 0.35, 0.6]]);
    for (const [i, s] of info.tracks[0].segments.entries()) {
      assert.ok(s.extra_material_refs.includes(info.materials.common_mask[i].id));
      assert.deepEqual(s.source_timerange, { start: 500000, duration: 1000000 });
      assert.equal(s.clip.alpha, i === 0 ? 1 : 0.4);
    }
  } finally { await session.close(); }
});

test('a picture fitted whole in a box lands where its box is, at the fit\'s size: no cut', () => {
  const m = pictureMotion(sample([{ m: [1, 0, 0, 1, 480, 270], w: 960, h: 540 }]), stage, timing(1));
  assert.ok(!('reason' in m));
  assert.ok(near(m.affines[0], [0.5, 0, 0, 0.5, 480, 270]));
  assert.deepEqual(m.source, { x: 0, y: 0, w: 1920, h: 1080 });
  assert.equal(m.cut, false);
  /* the editor fits 1920 × 1080 to the canvas and halves it; its middle the canvas's */
  const e = editorMotion(m, stage, { rect: m.source, scale: 1 });
  assert.ok(!('reason' in e));
  assert.deepEqual(e.place, { x: 0, y: 0, scale: 0.5, rotation: 0, alpha: 1 });
  assert.deepEqual(e.keys, []);
});

test('a fill cut by a box inside the picture is a cut that shows; one cut only by the picture\'s own edges is none', () => {
  /* footage covering the left half: the half of the file in its middle shows, and the box's right edge is on the picture */
  const half = pictureMotion(sample([{ w: 960, h: 1080, fit: 'cover' }]), stage, timing(1));
  assert.ok(!('reason' in half));
  assert.equal(half.cut, true);
  assert.deepEqual(half.source, { x: 480, y: 0, w: 960, h: 1080 });
  /* a square photo covering the whole picture: what spills out of the box spills out of the picture too */
  const square = pictureMotion(sample([{ fit: 'cover' }], 1080, 1080), stage, timing(1));
  assert.ok(!('reason' in square));
  assert.equal(square.cut, false);
  assert.deepEqual(square.source, { x: 0, y: 0, w: 1080, h: 1080 });
  assert.ok(near(square.affines[0], [16 / 9, 0, 0, 16 / 9, 0, -420]));
  /* the same, drawn smaller: now its box's edges are on the picture */
  const small = pictureMotion(sample([{ fit: 'cover', m: [0.8, 0, 0, 0.8, 192, 108] }], 1080, 1080), stage, timing(1));
  assert.ok(!('reason' in small) && small.cut);
});

test('what the editor\'s clip can\'t be: stretched, skewed, flipped, cut differently as it plays', () => {
  assert.match(/** @type {any} */ (pictureMotion(sample([{ fit: 'fill', w: 960, h: 1080 }]), stage, timing(1))).reason, /stretched/);
  assert.match(/** @type {any} */ (pictureMotion(sample([{ m: [1, 0, 0.3, 1, 0, 0] }]), stage, timing(1))).reason, /skewed/);
  assert.match(/** @type {any} */ (pictureMotion(sample([{ m: [-1, 0, 0, 1, 1920, 0] }]), stage, timing(1))).reason, /flipped/);
  const panned = sample([{ w: 960, h: 1080, fit: 'cover', position: '0% 50%' }, { w: 960, h: 1080, fit: 'cover', position: '100% 50%' }]);
  assert.match(/** @type {any} */ (pictureMotion(panned, stage, timing(2))).reason, /cut differently/);
});

test('a photo pushed in over two seconds: two keyframes of its size; its fade, keyframes of its opacity', () => {
  const frames = Array.from({ length: 50 }, (_, i) => {
    const s = 1 + (0.25 * i) / 49;
    return { m: [s, 0, 0, s, 960 - 960 * s, 540 - 540 * s] };
  });
  const m = pictureMotion(sample(frames), stage, timing(50, [0.4, 0]));
  assert.ok(!('reason' in m));
  const e = editorMotion(m, stage, { rect: m.source, scale: 1 });
  assert.ok(!('reason' in e));
  const keys = Object.fromEntries(e.keys.map((k) => [k.property, k.points]));
  assert.deepEqual(Object.keys(keys).sort(), ['KFTypeAlpha', 'KFTypeScaleX']);
  assert.deepEqual(keys.KFTypeScaleX, [[0, 1], [49, 1.25]]);
  /* in from clear over 0.4 s (10 frames), held after: the hold is no keyframe */
  assert.deepEqual(keys.KFTypeAlpha.map(([i, a]) => [i, Math.round(a * 100) / 100]), [[0, 0], [10, 1]]);
  /* a picture that holds still: its settings, no keyframe */
  const still = pictureMotion(sample([{}, {}]), stage, timing(2));
  assert.ok(!('reason' in still));
  assert.deepEqual(editorMotion(still, stage, { rect: still.source, scale: 1 }).keys, []);
});

test('a turn and a size of a layer smaller than its file: the editor\'s scale is of the layer\'s own px', () => {
  const r = (30 * Math.PI) / 180;
  const m = pictureMotion(sample([{ m: [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 960, 0], w: 960, h: 540 }]), stage, timing(1));
  assert.ok(!('reason' in m));
  const whole = editorMotion(m, stage, { rect: m.source, scale: 1 });
  const half = editorMotion(m, stage, { rect: m.source, scale: 0.5 });
  assert.ok(!('reason' in whole) && !('reason' in half));
  assert.ok(Math.abs(whole.place.rotation - 30) < 1e-6);
  /* a layer drawn at half the file's size fits the canvas at twice: the same scale there */
  assert.equal(half.place.scale, whole.place.scale);
  assert.equal(whole.place.scale, 0.5);
});

test('the frames compared with the browser\'s: the middle of the most shown, and the furthest from it', () => {
  const frames = Array.from({ length: 30 }, (_, i) => ({ m: [1, 0, 0, 1, i * 10, 0], o: i < 5 ? i / 5 : 1 }));
  const m = pictureMotion(sample(frames), stage, timing(30));
  assert.ok(!('reason' in m));
  assert.deepEqual(checkFrames(m), [17, 3], 'frame 3 is the furthest shown at least half as much as the most');
  const still = pictureMotion(sample([{}, {}, {}]), stage, timing(3));
  assert.ok(!('reason' in still));
  assert.deepEqual(checkFrames(still), [1]);
});

test('a clip moved by its motion in a draft: the file itself, its settings and keyframes, its own sound\'s volume keyframes after them', () => {
  const facts = { w: 1920, h: 1080, duration: 10, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
  const draftMotion = { place: { x: 0.1, y: -0.2, scale: 0.5, rotation: 12, alpha: 0.8 }, keys: [{ property: /** @type {const} */ ('KFTypePositionX'), points: /** @type {[number, number][]} */ ([[0, 0.1], [29, 0.4]]) }] };
  const plan = planNleTimeline({ stage, duration: 2, pictures: [
    { id: 'shot', kind: 'video', src: 'a.mp4', path: '/p/a.mp4', at: 0, end: 2, from: 1, speed: 1, track: 0, hidden: false, styled: true, faded: true, facts, draftMotion },
    { id: 'drawn', kind: 'video', src: 'a.mp4', path: '/p/a.mp4', at: 0, end: 2, from: 1, speed: 1, track: 1, hidden: false, styled: true, facts },
  ], sounds: [{ id: 'shot', src: 'a.mp4', path: '/p/a.mp4', at: 0, from: 1, to: 3, speed: 1, volume: 0.5, enabled: true, role: 'footage', picture: 'shot', track: 0, facts, levels: [[0, 1], [1, 0.5]] }] },
  { title: 'Moved', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/d/Moved/media', editable: true, audioTracks: 'source', embeddedAudio: true });
  const clips = plan.video.flatMap((t) => t.clips);
  const moved = clips.find((c) => c.name === 'shot');
  assert.deepEqual(moved?.draftMotion, draftMotion);
  assert.equal(plan.files.find((f) => f.id === moved?.fileId)?.job.kind, 'copy', 'the file itself');
  assert.equal(plan.files.find((f) => f.id === clips.find((c) => c.name === 'drawn')?.fileId)?.job.kind, 'render', 'without a motion, drawn as before');
  const { info } = jianyingDraft(plan, { name: 'Moved', folder: '/d/Moved', root: '/d' });
  const segment = info.tracks.flatMap((/** @type {any} */ t) => t.segments).find((/** @type {any} */ s) => info.materials.videos.find((/** @type {any} */ m) => m.id === s.material_id)?.material_name === 'a.mp4');
  assert.deepEqual(segment.clip, { alpha: 0.8, flip: { horizontal: false, vertical: false }, rotation: 12, scale: { x: 0.5, y: 0.5 }, transform: { x: 0.1, y: -0.2 } });
  assert.deepEqual(segment.common_keyframes.map((/** @type {any} */ k) => k.property_type), ['KFTypePositionX', 'KFTypeVolume']);
  /* on its file's clock, as 剪映 reads a segment's keyframes: the clip starts 1 s into a.mp4 */
  assert.deepEqual(segment.common_keyframes[0].keyframe_list.map((/** @type {any} */ p) => [p.time_offset, p.values[0]]), [[1_000_000, 0.1], [1_966_667, 0.4]]);
  const volume = segment.common_keyframes[1].keyframe_list.map((/** @type {any} */ p) => p.time_offset);
  assert.deepEqual([volume[0], volume.at(-1)], [1_000_000, 3_000_000], 'its sound\'s, on the same clock');
});

test('footage cut by its box, a layer of its own: a render of the part that shows, moved by the clip\'s settings, the sound recorded with it in it', () => {
  const facts = { w: 1920, h: 1080, duration: 10, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
  /* footage covering the left half: its middle half shows, at its own size */
  const motion = pictureMotion(sample([{ w: 960, h: 1080, fit: 'cover' }]), stage, timing(1));
  assert.ok(!('reason' in motion) && motion.cut);
  const editor = editorMotion(motion, stage, { rect: motion.source, scale: 1 });
  assert.ok(!('reason' in editor));
  /* a layer 960 × 1080 fits the canvas's height at its own size: the left half, at 1 */
  assert.deepEqual(editor.place, { x: -0.5, y: 0, scale: 1, rotation: 0, alpha: 1 });
  const draftMotion = { ...editor, layer: { rect: motion.source, w: 960, h: 1080, motion } };
  const plan = planNleTimeline({ stage, duration: 2, pictures: [
    { id: 'half', kind: 'video', src: 'a.mp4', path: '/p/a.mp4', at: 0, end: 2, from: 1, speed: 1, track: 0, hidden: false, styled: true, facts, draftMotion },
  ], sounds: [{ id: 'half', src: 'a.mp4', path: '/p/a.mp4', at: 0, from: 1, to: 3, speed: 1, volume: 1, enabled: true, role: 'footage', picture: 'half', track: 0, facts }] },
  { title: 'Layer', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/d/Layer/media', editable: true, audioTracks: 'source', embeddedAudio: true });
  const clip = plan.video.flatMap((t) => t.clips).find((c) => c.name === 'half');
  const file = plan.files.find((f) => f.id === clip?.fileId);
  assert.deepEqual(file?.job, { kind: 'render', clip: 'half', frames: 60, layer: { rect: { x: 480, y: 0, w: 960, h: 1080 }, w: 960, h: 1080, nw: 1920, nh: 1080 },
    audio: { path: '/p/a.mp4', from: 1, to: 3, speed: 1 } });
  assert.deepEqual(file?.video, { w: 960, h: 1080, alpha: true, still: false });
  assert.deepEqual(file?.audio, { channels: 2, sampleRate: 48000 });
  assert.deepEqual([clip?.in, clip?.out, clip?.draftMotion], [0, 60, draftMotion]);
  /* its sound: in the layer, on its clock, as a drawn clip's, and linked to it */
  const sounds = plan.audio.flatMap((t) => t.clips);
  assert.equal(sounds.length, 1);
  assert.deepEqual([sounds[0].fileId, sounds[0].in, sounds[0].out, sounds[0].linkGroup], [file?.id, 0, 60, clip?.linkGroup]);
  const { info } = jianyingDraft(plan, { name: 'Layer', folder: '/d/Layer', root: '/d' });
  const segment = info.tracks.filter((/** @type {any} */ t) => t.type === 'video').flatMap((/** @type {any} */ t) => t.segments)[0];
  assert.deepEqual(segment.clip, { alpha: 1, flip: { horizontal: false, vertical: false }, rotation: 0, scale: { x: 1, y: 1 }, transform: { x: -0.5, y: 0 } });
  assert.equal(segment.volume, 1, 'its sound plays from the layer');
  assert.deepEqual(segment.common_keyframes ?? [], [], 'no keyframes: it does not move, and its sound is level');
  assert.equal(info.tracks.filter((/** @type {any} */ t) => t.type === 'audio').flatMap((/** @type {any} */ t) => t.segments).length, 0, 'no sound beside it');
});

/* a presenter before a green screen (704 × 1248, 5 s), keyed out, its whole file shown on the right, rising in */
const take = { w: 704, h: 1248, duration: 5, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
const rect = { x: 0, y: 0, w: 704, h: 1248 };
const KEYED = JSON.stringify([{ '--of-cutout': '1' }, false, null]);
/** A keyed presenter clip: its file from `from` at `speed`, at film second `at` for `length`, its layer `w` px wide. */
const presenter = (/** @type {string} */ id, /** @type {{ at: number, length: number, from: number, speed: number, w: number, look?: string, src?: string }} */ o) => {
  const k = o.w / 704;
  const motion = { affines: [[k, 0, 0, k, 1400, 100]], alphas: [1], source: rect, cut: false, nw: 704, nh: 1248 };
  const draftMotion = { place: { x: 0.6, y: 0, scale: 0.6, rotation: 0, alpha: 1 },
    keys: [{ property: /** @type {const} */ ('KFTypePositionY'), points: /** @type {[number, number][]} */ ([[0, -1], [12, 0]]) }],
    layer: { rect, w: o.w, h: Math.round((1248 * k) / 2) * 2, motion, look: o.look ?? KEYED } };
  const src = o.src ?? 'take.mp4';
  return /** @type {import('./nle.mjs').NlePicture} */ ({ id, kind: 'video', src, path: `/p/${src}`, at: o.at, end: o.at + o.length, from: o.from, speed: o.speed,
    track: 0, hidden: false, styled: true, facts: take, draftMotion });
};

test('a keyed take used again at other speeds: one layer of the part of its file they play, at its own speed, each clip playing it from its own point at its own, keyframes on its clock', () => {
  /* the take's first 2 s at half speed, then 1 s–3 s at its own, then 2 s–4 s at twice: 0–4 s in all, 120 frames at
     30 fps, fewer than their 120 + 60 + 30; the second shown largest. One alike in all but its look, and one of
     a part of the file none of the others plays, are layers of their own */
  const pictures = [
    presenter('slow', { at: 0, length: 4, from: 0, speed: 0.5, w: 352 }),
    presenter('level', { at: 4, length: 2, from: 1, speed: 1, w: 470 }),
    presenter('quick', { at: 6, length: 1, from: 2, speed: 2, w: 352 }),
    presenter('lit', { at: 7, length: 1, from: 1, speed: 1, w: 352, look: JSON.stringify([{ '--of-cutout': '1' }, true, null]) }),
    presenter('tail', { at: 8, length: 0.5, from: 4.5, speed: 1, w: 352 }),
  ];
  const plan = planNleTimeline({ stage, duration: 8.5, pictures, sounds: [
    { id: 'slow', src: 'take.mp4', path: '/p/take.mp4', at: 0, from: 0, to: 2, speed: 0.5, volume: 1, enabled: true, role: 'footage', picture: 'slow', track: 0, facts: take },
    { id: 'level', src: 'take.mp4', path: '/p/take.mp4', at: 4, from: 1, to: 3, speed: 1, volume: 0.5, enabled: true, role: 'footage', picture: 'level', track: 0, facts: take },
  ] }, { title: 'Takes', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/d/Takes/media', editable: true, audioTracks: 'source', embeddedAudio: true });
  const clips = new Map(plan.video.flatMap((t) => t.clips).map((c) => [c.name, c]));
  const fileOf = (/** @type {string} */ name) => plan.files.find((f) => f.id === clips.get(name)?.fileId);
  const layer = fileOf('slow');
  assert.ok(layer && fileOf('level') === layer && fileOf('quick') === layer, 'the three play one file');
  assert.deepEqual(layer.job, { kind: 'render', clip: 'slow', frames: 120, layer: { rect, w: 470, h: 834, nw: 704, nh: 1248 }, time: [0, 4],
    audio: { path: '/p/take.mp4', from: 0, to: 4, speed: 1 } });
  assert.deepEqual([layer.durationFrames, layer.video, layer.audio], [120, { w: 470, h: 834, alpha: true, still: false }, { channels: 2, sampleRate: 48000 }]);
  /* each from its own point in the layer, at its own speed, as long on the timeline as on the film */
  const where = (/** @type {string} */ name) => { const c = clips.get(name); return [c?.start, c?.end, c?.in, c?.out, c?.speed ?? 1, c?.draftMotion?.layer?.w, c?.draftMotion?.layer?.h]; };
  assert.deepEqual(where('slow'), [0, 120, 0, 60, 0.5, 470, 834]);
  assert.deepEqual(where('level'), [120, 180, 30, 90, 1, 470, 834]);
  assert.deepEqual(where('quick'), [180, 210, 60, 120, 2, 470, 834]);
  for (const name of ['lit', 'tail']) {
    const own = fileOf(name);
    assert.ok(own && own !== layer && own.job.kind === 'render' && !own.job.time, `${name}: a layer of its own, drawn as the film plays it`);
    assert.deepEqual([clips.get(name)?.in, clips.get(name)?.speed], [0, undefined]);
  }
  /* the sound recorded with each in the layer, on its clock, linked to it */
  const sounds = new Map(plan.audio.flatMap((t) => t.clips).map((c) => [c.name, c]));
  for (const name of ['slow', 'level']) {
    const s = sounds.get(name), c = clips.get(name);
    assert.deepEqual([s?.fileId, s?.start, s?.end, s?.in, s?.out, s?.speed, s?.linkGroup], [layer.id, c?.start, c?.end, c?.in, c?.out, c?.speed, c?.linkGroup], name);
  }
  const { info } = jianyingDraft(plan, { name: 'Takes', folder: '/d/Takes', root: '/d' });
  const material = info.materials.videos.find((/** @type {any} */ m) => m.material_name === 'slow.mov');
  const segments = info.tracks.filter((/** @type {any} */ t) => t.type === 'video').flatMap((/** @type {any} */ t) => t.segments).filter((/** @type {any} */ s) => s.material_id === material.id);
  assert.equal(segments.length, 3, 'three segments of one material');
  const bySpeed = new Map(segments.map((/** @type {any} */ s) => [s.speed, s]));
  /* 剪映 reads keyframes on the file's clock: from where the clip starts in its file, at its speed (12 frames at 30 fps) */
  for (const [speed, start, keys, volume] of /** @type {[number, number, number[], number][]} */ ([
    [0.5, 0, [0, 200_000], 1], [1, 1_000_000, [1_000_000, 1_400_000], 0.5], [2, 2_000_000, [2_000_000, 2_800_000], 0]])) {
    const s = bySpeed.get(speed);
    assert.equal(s.source_timerange.start, start, `at ${speed}×: where it starts in the layer`);
    assert.deepEqual(s.common_keyframes.find((/** @type {any} */ k) => k.property_type === 'KFTypePositionY').keyframe_list.map((/** @type {any} */ p) => p.time_offset), keys, `at ${speed}×`);
    assert.equal(s.volume, volume, `at ${speed}×: its own sound's level, none where it has none`);
  }
  assert.equal(info.tracks.filter((/** @type {any} */ t) => t.type === 'audio').flatMap((/** @type {any} */ t) => t.segments).length, 0, 'no sound beside them');
});

test('clips of a take sped past the part they play, or of another take: layers of their own', () => {
  /* both play the take's first 4 s at 4×: one layer of it would be 120 frames, theirs 30 each */
  const fast = planNleTimeline({ stage, duration: 2, pictures: [
    presenter('a', { at: 0, length: 1, from: 0, speed: 4, w: 352 }),
    presenter('b', { at: 1, length: 1, from: 0, speed: 4, w: 352 }),
  ], sounds: [] }, { title: 'Fast', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/d/Fast/media', editable: true, audioTracks: 'source', embeddedAudio: true });
  const files = fast.video.flatMap((t) => t.clips).map((c) => fast.files.find((f) => f.id === c.fileId));
  assert.equal(new Set(files).size, 2);
  assert.ok(files.every((f) => f?.job.kind === 'render' && !f.job.time && f.job.frames === 30));
  const two = planNleTimeline({ stage, duration: 2, pictures: [
    presenter('a', { at: 0, length: 1, from: 0, speed: 1, w: 352 }),
    presenter('b', { at: 1, length: 1, from: 0, speed: 1, w: 352, src: 'other.mp4' }),
  ], sounds: [] }, { title: 'Two', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/d/Two/media', editable: true, audioTracks: 'source', embeddedAudio: true });
  assert.equal(new Set(two.video.flatMap((t) => t.clips).map((c) => c.fileId)).size, 2);
});
