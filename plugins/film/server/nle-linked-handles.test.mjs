import test from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nlePathUrl, planNleTimeline, xmemlDocument } from './nle.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';
import { otioDocument } from './otio.mjs';
import { jianyingDraft } from './jianying.mjs';

const folder = resolve('剪辑 #1');
const path = join(folder, 'media', '镜头 #1.mp4');
const facts = { w: 1920, h: 1080, duration: 601 / 60, fps: 60, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
const shot = { id: 'take', kind: 'video', src: '镜头 #1.mp4', path, facts, track: 0, at: 1, end: 3, from: 61 / 60, speed: 1, hidden: false };
const options = { title: 'Edit', fps: 24, audio: 'clips', audioTracks: 'source', media: 'link', mediaDir: join(folder, 'media'), footage: 'auto' };
const recording = p => ({ id: p.id, src: p.src, path: p.path, facts: p.facts, at: p.at, from: p.from,
  to: p.from + (p.end - p.at) * p.speed, speed: p.speed, volume: 0.5, enabled: true, track: p.track, picture: p.id, role: 'footage' });
const plan = (pictures, overrides = {}, sounds = pictures.map(recording)) => planNleTimeline({
  stage: { w: 1920, h: 1080 }, duration: pictures.at(-1).end, pictures, sounds,
}, { ...options, ...overrides });
const draft = (timeline, app) => jianyingDraft(timeline, { name: 'Edit', root: folder, folder, app });

test('linked odd source frames survive 60 to 24 fps in XML, FCPXML and OTIO with both handles and paired sound', () => {
  for (const speed of [1, 2]) {
    const timeline = plan([{ ...shot, speed }]);
    const xml = xmemlDocument(timeline);
    assert.ok(xml.includes(`<pathurl>${nlePathUrl(path)}</pathurl>`));
    assert.equal((xml.match(/<duration>601<\/duration>/g) ?? []).length, 4, 'the file, video and stereo channels');
    const ranges = [...xml.matchAll(/<start>(\d+)<\/start>\s*<end>(\d+)<\/end>\s*<in>(\d+)<\/in>\s*<out>(\d+)<\/out>/g)];
    assert.deepEqual(ranges.map(m => m.slice(1).map(Number)), Array(3).fill([24, 72, 61, 61 + 120 * speed]));
    const fcp = fcpxmlDocument(timeline, { mediaBase: folder });
    assert.ok(fcp.includes(`src="${pathToFileURL(path).href}"`));
    assert.match(fcp, /<asset [^>]*duration="601\/60s"/);
    assert.match(fcp, /<audio [^>]*offset="61\/60s" start="61\/60s"/);
    const [, num, den] = /<video [^>]*start="(\d+)\/(\d+)s"/.exec(fcp);
    assert.equal(Number(num) * 60 * speed, 61 * Number(den));
    const markers = [{ id: 'cut', clip: shot.id, color: 'red', t: shot.from }, { id: 'next', clip: shot.id, color: 'red', t: shot.from + 1 / 60 }];
    const clips = otioDocument(timeline, { mediaBase: folder, markers }).tracks.children
      .flatMap(t => t.children.filter(c => c.OTIO_SCHEMA === 'Clip.2'));
    assert.equal(clips.length, 2);
    assert.equal(clips[0].metadata.openfilm.link_group, clips[1].metadata.openfilm.link_group);
    for (const clip of clips) {
      const ref = clip.media_references.MAIN;
      assert.equal(ref.target_url, path, 'an original under the export folder is still linked by its absolute path');
      assert.equal(ref.available_range.duration.value, 601);
      assert.equal(clip.source_range.start_time.value, 61);
      assert.equal(clip.source_range.duration.value, 120, 'the time warp acts once');
      assert.deepEqual(clip.markers.map(m => m.marked_range.start_time.value), [0, 1]);
    }
  }
});

test('linked audio fades and NTSC retime points start at the selected native frame', () => {
  const rate = 60000 / 1001;
  const p = { ...shot, facts: { ...facts, fps: rate, duration: 601 / rate }, from: 61 / rate, speed: 2 };
  const timeline = plan([p], {}, [{ ...recording(p), fade: [0.25, 0.25] }]);
  const xml = xmemlDocument(timeline);
  assert.match(xml, /<keyframe>\s*<when>61<\/when>/);
  const fcp = fcpxmlDocument(timeline);
  for (const [, d] of fcp.matchAll(/\d+\/(\d+)s"/g)) assert.ok(Number(d) <= 0x7fffffff);
  const [, n, d] = /<video [^>]*start="(\d+)\/(\d+)s"/.exec(fcp);
  assert.equal(Number(n) * 120000, Number(d) * 61 * 1001);
});

test('draft links expose the measured last microsecond and keep odd slow-motion cuts on the same track', () => {
  const first = { ...shot, at: 0, end: 3 / 24, speed: 0.5 };
  const second = { ...shot, id: 'last', at: first.end, end: first.end + 1 / 24, from: facts.duration - 1 / 24 };
  const timeline = plan([first, second], { editable: true, embeddedAudio: true });
  for (const app of ['jianying', 'capcut']) {
    const { info, meta } = draft(timeline, app);
    assert.deepEqual(info.tracks.map(t => t.type), ['video']);
    const [a, b] = info.tracks[0].segments;
    assert.equal(a.material_id, b.material_id);
    assert.equal(a.volume, 0.5);
    assert.deepEqual(a.target_timerange, { start: 0, duration: 125000 });
    assert.deepEqual(a.source_timerange, { start: 1016667, duration: 62500 });
    assert.equal(b.target_timerange.start, 125000);
    assert.equal(b.source_timerange.start + b.source_timerange.duration, 10016667);
    const [material] = info.materials.videos;
    const library = meta.draft_materials.find(g => g.type === 0).value;
    assert.deepEqual([material.path, material.duration], [path, 10016667]);
    assert.deepEqual(library.map(e => [e.file_Path, e.duration]), [[path, 10016667]]);
  }
});

test('a selected second audio stream retains its extracted WAV and never folds into the first stream', () => {
  const take = { ...recording(shot), path: join(folder, 'scratch', 'second.wav'), src: shot.src + '#track=2',
    extracted: 'second', facts: { ...facts, hasVideo: false } };
  const timeline = plan([shot], { editable: true, embeddedAudio: true }, [take]);
  const [video, audio] = timeline.files;
  assert.equal(video.job.kind, 'link');
  assert.deepEqual(audio.job, { kind: 'copy', from: take.path });
  assert.equal(timeline.audio[0].clips[0].fileId, audio.id);
  assert.ok(fcpxmlDocument(timeline).includes(`<audio ref="${audio.id}"`));
  for (const app of ['jianying', 'capcut']) {
    const { info } = draft(timeline, app);
    assert.deepEqual(info.tracks.map(t => t.type), ['video', 'audio']);
    assert.equal(info.tracks[0].segments[0].volume, 0);
    assert.equal(info.tracks[1].segments[0].volume, 0.5);
  }
});

test('equal relative names from different source directories do not alias', () => {
  const second = { ...shot, id: 'second', path: join(folder, 'other', shot.src), at: 3, end: 5 };
  const timeline = plan([shot, second]);
  assert.deepEqual(timeline.files.map(f => f.path), [shot.path, second.path]);
  assert.deepEqual(timeline.video[0].clips.map(c => c.fileId), timeline.audio[0].clips.map(c => c.fileId));
});

for (const app of ['jianying', 'capcut']) {
  const settings = { draftOriginals: true, editable: true, embeddedAudio: true, draftAudioSlices: app === 'jianying' };
  const styled = { ...shot, styled: true, speed: 2 };

  test(app + ' keeps a silent, hidden full-length original behind a styled video with embedded sound', () => {
    const timeline = plan([styled], settings);
    const rendered = timeline.files.find(f => f.job.kind === 'render');
    const original = timeline.files.find(f => f.job.kind === 'link');
    assert.deepEqual(rendered.job.audio, { path, from: styled.from, to: recording(styled).to, speed: 2 });
    assert.deepEqual(timeline.audio.flatMap(t => t.clips.map(c => c.fileId)), [rendered.id]);
    const backup = timeline.video.find(t => t.backup);
    assert.equal(backup.enabled, false);
    assert.deepEqual(backup.clips.map(c => [c.fileId, c.enabled]), [[original.id, false]]);

    const { info, meta } = draft(timeline, app);
    assert.deepEqual(info.tracks.map(t => [t.type, t.segments.length]), [['video', 1], ['video', 1]]);
    const [main, hidden] = info.tracks.map(t => t.segments[0]);
    assert.deepEqual([main.visible, main.volume, main.speed], [true, 0.5, 1]);
    assert.deepEqual([hidden.visible, hidden.volume, hidden.speed], [false, 0, 2]);
    assert.deepEqual(main.target_timerange, { start: 1000000, duration: 2000000 });
    assert.deepEqual(hidden.target_timerange, main.target_timerange);
    assert.deepEqual(main.source_timerange, { start: 0, duration: 2000000 });
    assert.deepEqual(hidden.source_timerange, { start: 1016667, duration: 4000000 });

    const material = info.materials.videos.find(v => v.id === hidden.material_id);
    assert.notEqual(main.material_id, hidden.material_id);
    assert.deepEqual([material.path, material.duration], [path, 10016667]);
    const library = meta.draft_materials.find(g => g.type === 0).value;
    assert.deepEqual(library.filter(e => e.file_Path === path).map(e => e.duration), [10016667]);
  });

  test(app + ' adds no backup track for a plain link or a styled copy', () => {
    for (const [picture, media] of [[shot, 'link'], [styled, 'copy']]) {
      const timeline = plan([picture], { ...settings, media });
      assert.equal(timeline.video.some(t => t.backup), false);
      const { info } = draft(timeline, app);
      assert.deepEqual(info.tracks.map(t => [t.type, t.segments.length]), [['video', 1]]);
      const [segment] = info.tracks[0].segments;
      assert.deepEqual([segment.visible, segment.volume], [true, 0.5]);
      if (media === 'link') {
        assert.deepEqual(info.materials.videos.map(v => [v.id, v.path]), [[segment.material_id, path]]);
        assert.deepEqual(segment.source_timerange, { start: 1016667, duration: 2000000 });
      } else {
        assert.equal(timeline.files.some(f => f.job.kind === 'link'), false);
        assert.deepEqual(segment.source_timerange, { start: 0, duration: 2000000 });
      }
    }
  });
}
