import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nleRate, planNleTimeline } from './nle.mjs';
import { markerColorRgb, otioMarkerColor, placeMarkers, xmemlMarkerColor } from './nle-markers.mjs';
import { otioDocument } from './otio.mjs';

const facts = (fps) => ({ w: 320, h: 180, duration: 12, fps, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 });
const picture = { id: 'shot', kind: 'video', src: 'shot.mp4', path: '/p/shot.mp4', at: 1, end: 4, from: 2, speed: 1, track: 0, hidden: false, facts: facts(30) };
const sound = { id: 'voice', src: 'voice.wav', path: '/p/voice.wav', at: 0, from: 0, to: 2, speed: 1, volume: 1, enabled: true, role: 'voice', facts: facts(48000) };
const plan = (options = {}, pictures = [picture], sounds = [sound]) => planNleTimeline({ stage: { w: 320, h: 180 }, duration: 4, pictures, sounds },
  { title: 'Markers', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', ...options, ...(options.fps !== undefined ? { fps: options.fps } : {}) });

test('a marker of the film lands on the sequence clock, clamped to the timeline', () => {
  const timeline = plan();
  const placed = placeMarkers([
    { id: 'a', t: 2, color: 'blue' },
    { id: 'b', t: 99, color: 'red' },
    { id: 'c', t: 0, name: 'Start', color: 'green' },
  ], timeline);
  assert.deepEqual(placed.stack.map((m) => [m.id, m.frame]), [['a', 60], ['b', timeline.durationFrames], ['c', 0]]);
  assert.equal(placed.stack[2].name, 'Start');
  assert.equal(placed.clips.length, 0);
  assert.equal(placed.tracks.length, 0);
  assert.equal(placed.dropped, 0);
});

test("a clip marker on source-backed media is kept in that file's own frames", () => {
  for (const media of ['link', 'copy']) {
    const timeline = plan({ media });
    const clip = timeline.video[0].clips[0];
    assert.equal(timeline.files.find((f) => f.id === clip.fileId).job.kind, media);
    const placed = placeMarkers([{ id: 'm', t: 2.5, clip: 'shot', color: 'yellow' }], timeline);
    assert.deepEqual(placed.clips.map((m) => [m.clipId, m.frame, m.domain]), [[clip.id, 75, 'source']]);
    assert.ok(75 >= clip.in && 75 <= clip.out);
    assert.equal(placed.tracks.length, 0, 'inside the used range: no track fallback');
  }
});

test('a native-rate file places its clip markers on that rate', () => {
  const timeline = plan({ fps: 29.97, footage: 'source' }, [{ ...picture, facts: facts(59.94) }], []);
  const file = timeline.files.find((f) => f.video);
  assert.ok(file.nativeRate, 'the plan kept the file’s exact rate');
  /* placement counts on the plan's clock — the one the clip's in/out are counted in; two seconds of the film at 29.97
     are sixty sequence frames, which the writer turns into the file's own 120 frames at 59.94 */
  const placed = placeMarkers([{ id: 'm', t: 2, clip: 'shot', color: 'blue' }], timeline);
  assert.equal(placed.clips[0].frame, Math.round(2 * timeline.rate.fps));
});

test("a baked render places its clip markers as sequence frames from the clip's first frame", () => {
  const timeline = plan({ footage: 'render' }, [{ ...picture, styled: true }]);
  const clip = timeline.video[0].clips[0];
  assert.equal(timeline.files.find((f) => f.id === clip.fileId).job.kind, 'render');
  const placed = placeMarkers([{ id: 'm', t: 1.5, clip: 'shot', color: 'blue' }], timeline);
  assert.deepEqual([placed.clips[0].frame, placed.clips[0].domain], [45, 'sequence']);
});

test('a baked sound places markers from the source trim at the speed and direction it played', () => {
  const markers = [0.5, 1.5, 3, 4, 5.5].map(t => ({ id: String(t), t, clip: 'voice', color: 'blue' }));
  for (const reverse of [false, true]) {
    const timeline = plan({ footage: 'render' }, [], [{ ...sound, speed: 2, from: 1, to: 5, reverse }]);
    assert.ok(timeline.files[0].job.segment);
    const placed = placeMarkers(markers, timeline);
    assert.equal(placed.dropped, 2, 'only the two trimmed-away markers');
    const clip = otioDocument(timeline, { markers }).tracks.children[0].children[0];
    assert.deepEqual(clip.markers.map(m => [m.name, m.marked_range.start_time.value]),
      reverse ? [['1.5', 53], ['3', 30], ['4', 15]] : [['1.5', 8], ['3', 30], ['4', 45]]);
  }
});

test('a baked sound with a speed curve places markers along the curve', () => {
  /* The first source second takes one second, the next three together take one more. */
  const curve = [[1, 1], [2, 1], [5, 5]];
  const timeline = plan({ footage: 'auto' }, [], [{ ...sound, speed: 2, from: 1, to: 5, curve }]);
  const placed = placeMarkers([{ id: 'm', t: 2, clip: 'voice', color: 'blue' }], timeline);
  assert.deepEqual(placed.clips.map(m => [m.frame, m.domain]), [[30, 'sequence']]);
});

test('one marker lands on every instance of its clip: the drawing and the original plate under it', () => {
  const timeline = plan({ originals: true, footage: 'auto' }, [{ ...picture, box: { r: 25 } }]);
  const ids = timeline.video.flatMap((t) => t.clips.filter((c) => c.name === 'shot').map((c) => c.id));
  assert.equal(ids.length, 2, 'the drawing and the plate under it');
  /* three seconds of the file: its own frame 90 is inside the plate's used range, and sequence frame 30 from the
     clip's first is inside the drawing's — one second of the film, where both instances hold the marker */
  const placed = placeMarkers([{ id: 'm', t: 3, clip: 'shot', color: 'blue' }], timeline);
  assert.deepEqual(placed.clips.map((m) => m.clipId).sort(), ids.sort());
});

test('a marker in a trimmed-away handle goes to the track that holds the clip, at its sequence frame', () => {
  const timeline = plan({ media: 'link' });
  const clip = timeline.video[0].clips[0];
  assert.ok(clip.in > 0, 'the plan keeps handles before the cut');
  /* one second of the file, where its used range has not started yet: fifteen frames before the clip does */
  const placed = placeMarkers([{ id: 'm', t: 1, clip: 'shot', color: 'orange' }], timeline);
  assert.equal(placed.clips.length, 0);
  assert.deepEqual([placed.tracks[0].track, placed.tracks[0].frame], [0, Math.round(clip.start + (30 - clip.in))]);
});

test('a marker naming no clip of the plan is dropped and counted', () => {
  const placed = placeMarkers([{ id: 'm', t: 1, clip: 'not-here', color: 'blue' }], plan());
  assert.deepEqual([placed.clips.length, placed.tracks.length, placed.dropped], [0, 0, 1]);
});

test('both formats’ color tables agree on the six marker colors', () => {
  for (const color of Object.keys(markerColorRgb)) {
    const [red, green, blue] = markerColorRgb[/** @type {keyof typeof markerColorRgb} */ (color)];
    assert.deepEqual(xmemlMarkerColor(color), { red, green, blue, alpha: 255 });
    assert.equal(otioMarkerColor(color), color[0].toUpperCase() + color.slice(1));
  }
  assert.equal(otioMarkerColor('chartreuse'), 'Blue', 'an unknown color reads as the default');
  const [blue0, green0, blue1] = markerColorRgb.blue;
  assert.deepEqual(xmemlMarkerColor('chartreuse'), { red: blue0, green: green0, blue: blue1, alpha: 255 });
});

test('baked audio trims are checked on the film clock before either edge is rounded to a frame', () => {
  const markers = (times) => times.map(t => ({ id: String(t), t, clip: 'voice', color: 'blue' }));
  for (const fps of [23.976, 30, 59.94]) for (const reverse of [false, true]) {
    const timeline = plan({ fps, footage: 'render' }, [], [{ ...sound, speed: 10, from: 1, to: 5, reverse }]);
    // Five source milliseconds are half a film millisecond at 10×, the tolerance of a marker stored in ms.
    const placed = placeMarkers(markers([.9, .994, .995, 5.005, 5.006, 5.1]), timeline);
    assert.equal(placed.dropped, 4);
    assert.deepEqual(placed.clips.map(m => m.id), ['0.995', '5.005']);
    const end = timeline.audio[0].clips[0].out;
    assert.deepEqual(placed.clips.map(m => m.frame), reverse ? [end, 0] : [0, end]);
  }
  // Rounding the two sequence edges separately can lengthen or shorten the encoded WAV by almost a frame.
  const segment = (at, to) => plan({ footage: 'render' }, [], [{ ...sound, at, to, from: 1, speed: 2 }]);
  const longer = segment(.015, 4.01);
  assert.equal(longer.audio[0].clips[0].out, 46);
  assert.equal(placeMarkers(markers([4.03]), longer).dropped, 1, 'no marker in the added tail');
  const shorter = segment(.02, 4.052);
  assert.equal(shorter.audio[0].clips[0].out, 45);
  assert.deepEqual(placeMarkers(markers([4.05]), shorter).clips.map(m => m.frame), [45], 'keep the authored endpoint inside the WAV');
});

test('a full extracted audio stream retains its source clock and trim', () => {
  const clip = { ...sound, from: 1, to: 5, speed: 2, extracted: 'Track 2', facts: { ...sound.facts, hasVideo: false } };
  const timeline = plan({ footage: 'source' }, [], [clip]);
  const markers = [{ id: 'm', t: 1.5, clip: 'voice', color: 'blue' }];
  const audio = otioDocument(timeline, { markers }).tracks.children[0].children[0];
  assert.equal(audio.source_range.start_time.value, 30);
  assert.equal(audio.effects[0].time_scalar, 2);
  assert.equal(audio.markers[0].marked_range.start_time.value, 15);
});
