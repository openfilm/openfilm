import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nleShared, planNleTimeline } from './nle.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';

function timeline({ at = 1.105, speed = 0.101, duration = 0.11155, paired = false, fcpxmlRetime = true } = {}) {
  const facts = { w: 640, h: 360, duration, hasVideo: true, hasAudio: paired, channels: 2, sampleRate: 48000 };
  const a = { id: 'first', src: 'short.mov', path: '/f/short.mov', at: 0, from: 0, end: 0.11155 / speed, to: 0.11155, track: 0, speed, kind: 'video', hidden: false, facts };
  const b = { ...a, id: 'next', src: 'other.mov', path: '/f/other.mov', speed: 1, at, end: at + 0.5, to: 0.5, facts: { ...facts, duration: 6 } };
  const sounds = paired ? [a, b].map(p => ({ ...p, id: p.id + '-sound', picture: p.id, volume: 1, enabled: true, role: 'footage' })) : [];
  return planNleTimeline({ pictures: [a,b], sounds, duration: b.end, stage: { w:640, h:360 } },
    { title: 'Fractional cut', fps: 60, audio: 'clips', audioTracks: 'source', media: 'copy', mediaDir: '/f/out/media', footage: 'source', fcpxmlRetime });
}

test('FCPXML keeps adjacent shots on the sequence clock at fractional slow speed', () => {
  const plan = timeline();
  assert.equal(plan.video.length, 1);
  assert.deepEqual(plan.video[0].clips.map(x => [x.start, x.end]), [[0, 66], [66, 96]]);
  const xml = fcpxmlDocument(plan);
  assert.match(xml, /<clip [^>]*name="first" [^>]*duration="66\/60s"/);
  assert.match(xml, /<clip [^>]*name="next" lane="0" offset="66\/60s"/);
  assert.doesNotMatch(xml, /<gap /);
});

test('FCPXML pairs slow sound and picture, preserves authored overlap or gap', () => {
  for (const [at, lanes, next] of [[1.105, 1, 66], [1.117, 1, 67], [1.083, 2, 65]]) {
    const plan = timeline({ at, paired: true });
    for (const tracks of [plan.video, plan.audio]) {
      assert.equal(tracks.length, lanes);
      assert.deepEqual(tracks.flatMap(t => t.clips).map(c => [c.start,c.end]), [[0,66],[next,next+30]]);
    }
    assert.equal((fcpxmlDocument(plan).match(/<timeMap /g) ?? []).length, 1);
  }
});

test('FCPXML keeps the requested span when rounding a slow source down and sufficient media remains', () => {
  const plan = timeline({ speed: 0.15, duration: 1, paired: true });
  for (const tracks of [plan.video, plan.audio]) assert.equal(tracks[0].clips[0].end, 45);
});

test('FCPXML respects a truncated media range and leaves other format plans alone', () => {
  assert.equal(timeline({ duration: 0.05 }).video[0].clips[0].end, 30);
  // Other formats also cut at round(0.11155 / 0.101 * 60), before the next shot.
  assert.equal(timeline({ fcpxmlRetime: false }).video[0].clips[0].end, 66);
});

const segment = (id, at, from, to, speed, duration, audio = false) => ({
  id, at, from, to, end: at + (to - from) / speed, speed, src: 'cut.mov', path: '/cut.mov', kind: 'video', track: 0,
  hidden: false, facts: { duration, hasVideo: true, hasAudio: audio, channels: 2, sampleRate: 48000, w: 640, h: 360 }
});
const edit = (pictures, fps) => planNleTimeline({
  stage: { w: 640, h: 360 }, duration: Math.max(...pictures.map(p => p.end)), pictures,
  sounds: pictures.filter(p => p.facts.hasAudio).map(p => ({ ...p, id: p.id + '-a', picture: p.id, volume: 1, enabled: true, role: 'footage' }))
}, { title: 'Slow clips', fps, audio: 'clips', audioTracks: 'source', media: 'copy', mediaDir: '/media', footage: 'source', fcpxmlRetime: true });

test('FCPXML slow clips preserve fractional source starts independent of discovery order', () => {
  const earlier = segment('previous',0,0.017,0.111,0.103,0.11155);
  const focus = segment('focus',1,0.017,0.099,0.103,0.11155);
  for (const shots of [[earlier,focus],[focus,earlier],[focus]]) {
    const plan = edit(shots,30);
    const shot = plan.video.flatMap(t => t.clips).find(c => c.name === 'focus');
    assert.deepEqual([shot.start,shot.end,shot.in],[30,54,0.51]);
    const xml = fcpxmlDocument(plan);
    assert.match(xml, /<video [^>]*name="focus" offset="510000\/30000000s" start="4951456\/30000000s"/);
    assert.match(xml, /<asset [^>]*duration="3346500\/30000000s"/);
  }
});

test('FCPXML carries the full slow shot at 29.97 and 30 fps', () => {
  for (const fps of [29.97,30]) {
    const plan = edit([segment('short',0,0,0.11155,0.101,0.11155)],fps);
    assert.equal(plan.video[0].clips[0].end,33);
  }
});

test('FCPXML keeps a six millisecond source interval lasting four frames with paired audio', () => {
  const plan = edit([segment('tiny',0,0,0.006,0.101,6,true)],60);
  for (const tracks of [plan.video,plan.audio]) assert.equal(tracks[0]?.clips[0]?.end,4);
  assert.match(fcpxmlDocument(plan), /<audio [^>]*name="tiny-a"[^>]*duration="404000\/60000000s"/);
});

const seconds = s => {
  const [a, b] = s.slice(0, -1).split('/');
  return Number(a) / Number(b ?? 1);
};
const durationOf = (xml, tag) => seconds(xml.match(new RegExp('<' + tag + ' [^>]*duration="([^"]+)"'))[1]);
const mapEnd = (xml, name) => {
  const video = xml.split('<video ref="file-1" name="' + name + '"')[1].split('</video>')[0];
  return seconds([...video.matchAll(/<timept [^>]*value="([^"]+)"/g)].at(-1)[1]);
};
const sharedPlan = (pictures, fps, shared, media = 'copy') => planNleTimeline({
  stage: { w: 640, h: 360 }, duration: Math.max(...pictures.map(p => p.end)), pictures,
  sounds: pictures.map(p => ({ ...p, id: p.id + '-a', picture: p.id, volume: 1, enabled: true, role: 'footage' }))
}, { title: 'Shared clips', fps, audio: 'clips', audioTracks: 'source', media, mediaDir: '/media', footage: 'source',
  fcpxmlRetime: true, shared });

test('FCPXML keeps the full stereo reference when the same asset also has a fractional slow cut', () => {
  const full = segment('full', 0, 0, 6, 1, 6, true);
  const slow = segment('slow', 7, 0, 0.11155, 0.101, 6, true);
  for (const fps of [23.976, 29.97, 59.94]) {
    for (const shots of [[full, slow], [slow, full]]) {
      const xml = fcpxmlDocument(edit(shots, fps));
      assert.equal((xml.match(/<asset /g) ?? []).length, 1);
      const end = durationOf(xml, 'audio [^>]*name="full-a"');
      assert.equal(end, 6.006);
      assert.ok(durationOf(xml, 'asset') >= end);
      assert.ok(Math.abs(mapEnd(xml, 'slow') - 6) < 1e-7);
    }
  }
});

test('FCPXML retains other retime maps in a mixed export, including a full sound span outside the slow path', () => {
  const slow = segment('slow', 14, 0, 0.11155, 0.101, 6, true);
  for (const speed of [2, 0.5]) {
    const full = segment('full', 0, 0, 6, speed, 6, true);
    const original = fcpxmlDocument(edit([full], 29.97));
    for (const shots of [[full, slow], [slow, full]]) {
      const xml = fcpxmlDocument(edit(shots, 29.97));
      assert.equal(mapEnd(xml, 'full'), mapEnd(original, 'full'));
      assert.ok(Math.abs(mapEnd(xml, 'slow') - 6) < 1e-7);
      assert.ok(durationOf(xml, 'asset') >= mapEnd(xml, 'full'));
    }
  }
});

test('FCPXML scopes exact source clocks to clips across timelines sharing one linked or copied asset', () => {
  const full = segment('full', 0, 0, 6, 1, 6, true);
  const slow = segment('slow', 0, 0, 0.11155, 0.101, 6, true);
  for (const media of ['link', 'copy']) for (const shots of [[full, slow], [slow, full]]) {
    const shared = nleShared();
    const [a, b] = shots.map(shot => sharedPlan([shot], 29.97, shared, media));
    for (const order of [[a, b], [b, a]]) {
      const xml = fcpxmlDocument(order.map(timeline => ({ timeline })));
      assert.equal((xml.match(/<asset /g) ?? []).length, 1);
      assert.ok(durationOf(xml, 'asset') >= durationOf(xml, 'audio [^>]*name="full-a"'));
      assert.ok(Math.abs(mapEnd(xml, 'slow') - 6) < 1e-7);
      assert.ok(Math.abs(durationOf(fcpxmlDocument(shots[0] === slow ? a : b), 'asset') - 6) < 1e-7);
    }
  }
});

test('FCPXML keeps the last sampled silent frame in range at 24 and 25 fps', () => {
  for (const [fps, frames] of [[24, 27], [25, 28]]) {
    const plan = edit([segment('short', 0, 0, 0.11155, 0.101, 0.11155)], fps);
    const xml = fcpxmlDocument(plan);
    assert.equal(plan.video[0].clips[0].end, frames);
    const limit = mapEnd(xml, 'short');
    assert.ok(Math.abs(limit - 0.11155) < 1e-7);
    assert.ok((frames - 1) * 0.101 / fps < limit);
    assert.ok(frames * 0.101 / fps > limit); // the last frame's display interval straddles EOF
  }
});
