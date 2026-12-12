import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kdenliveDelivery, kdenliveCut } from './kdenlive-cut.mjs';

const rate = { timebase: 30, ntsc: true, fps: 30_000 / 1001 };
function project() {
  return { name: '临时 & 剪辑', width: 160, height: 90, rate, durationFrames: 12,
    video: [{ name: 'video', enabled: true, clips: [{ id: 'clip', fileId: 'file', enabled: true,
      linkGroup: 'footage-1', start: 0, end: 12, in: 6, out: 18 }] }], audio: [],
    files: [{ id: 'file', name: 'A & B.mov', path: '/package/media/A & B.mov', job: { kind: 'copy', from: '/source' },
      durationFrames: 60, nativeRate: rate, timecode: { value: '00:00:59;28', rate }, video: { w: 160, h: 90, alpha: false, still: false } }] };
}
test('writes the inclusive Kdenlive out point and two original media references', () => {
  const shot = kdenliveCut(project(), false);
  assert.equal(shot.start, 6);
  const { command: script, native } = kdenliveDelivery(shot, '');
  assert.equal(native, null);
  const template = JSON.parse(script.split('\n').find(s => s.startsWith('const template = ')).slice('const template = '.length));
  assert.match(template, /<entry producer="source" in="6" out="17"\/>/);
  assert.equal(template.split('media/A &amp; B.mov').length - 1, 2);
  assert.match(template, /临时 &amp; 剪辑/);
  assert.doesNotMatch(template, /\/source|\/package\//);
});
test('does not present a cut-only document for a different edit, clock, layout or source', () => {
  assert.equal(kdenliveCut(project(), true), null);
  for (const mutate of [
    p => p.audio.push({ clips: [{}] }), p => p.video[0].clips.push({}), p => p.video[0].enabled = false,
    p => p.video[0].clips[0].enabled = false, p => p.video[0].clips[0].in = 0, p => p.video[0].clips[0].motion = {},
    p => p.video[0].clips[0].speed = 2, p => p.video[0].clips[0].start = 1, p => p.files[0].audio = { channels: 2 },
    p => p.files[0].durationFrames = 10, p => p.rate = { timebase: 30, ntsc: false, fps: 30 }, p => p.files[0].nativeRate = { fps: 30 }, p => p.files[0].timecode = undefined,
    p => p.files[0].job = { kind: 'link' }, p => p.files[0].job = { kind: 'render' }, p => p.height = 160,
    p => p.files[0].video.alpha = true, p => p.files[0].video.still = true,
  ]) {
    const plan = project();
    mutate(plan);
    assert.equal(kdenliveCut(plan, false), null, String(mutate));
  }
});

test('only registered factory keys are written directly into a portable native project', () => {
  for (const [num, key] of [[30000, 'atsc_1080p_2997'], [60000, 'atsc_1080p_5994']]) {
    const shot = { ...kdenliveCut(project(), false), width: 1920, height: 1080, num };
    const delivery = kdenliveDelivery(shot, '');
    assert.ok(delivery.native.includes('name="kdenlive:docproperties.profile">' + key + '<'));
    assert.doesNotMatch(delivery.native, /LOCAL_PRESET|\/Users\//);
  }
});
