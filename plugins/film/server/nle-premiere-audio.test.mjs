import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planNleTimeline, xmemlDocument } from './nle.mjs';

const camera = {
  id: 'camera', kind: 'video', src: 'camera.mov', path: '/project/camera.mov', at: 1, end: 3, from: 2,
  speed: 1, track: 0, hidden: false, facts: {
    w: 160, h: 90, duration: 8, fps: 50, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48_000,
  },
};
const sound = (id, role, channels, at) => ({
  id, role, src: `${id}.wav`, path: `/project/${id}.wav`, at, from: 0, to: 1, speed: 1, volume: 1, enabled: true,
  facts: { duration: 1, hasAudio: true, channels, sampleRate: 48_000 },
});
const plan = (pictures, sounds) => planNleTimeline({ stage: { w: 160, h: 90 }, duration: 5, pictures, sounds },
  { title: 'Premiere audio', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media', footage: 'source' });

const read = (xml, tag) => new RegExp(`<${tag}>([^<]+)</${tag}>`).exec(xml)?.[1];
const attr = (attrs, name) => new RegExp(`\\b${name}="([^"]+)"`).exec(attrs)?.[1];
const clips = (xml) => [...xml.matchAll(/<clipitem ([^>]+)>([\s\S]*?)<\/clipitem>/g)].map(([, attrs, body]) => ({
  id: attr(attrs, 'id'),
  kind: attr(attrs, 'premiereChannelType'),
  name: read(body, 'name'),
  source: Number(read(body.match(/<sourcetrack>([\s\S]*?)<\/sourcetrack>/)?.[1] ?? '', 'trackindex')),
  file: /<file id="([^"]+)"/.exec(body)?.[1],
  frames: ['start', 'end', 'in', 'out'].map((name) => Number(read(body, name))),
  enabled: read(body, 'enabled'),
  links: [...body.matchAll(/<link>([\s\S]*?)<\/link>/g)].map(([, link]) => ({
    id: read(link, 'linkclipref'),
    media: read(link, 'mediatype'),
    track: Number(read(link, 'trackindex')),
    index: Number(read(link, 'clipindex')),
    group: read(link, 'groupindex'),
  })),
}));

const audioTracks = (xml) => [...xml.slice(xml.indexOf('<numOutputChannels>'))
  .matchAll(/<track ([^>]+)>([\s\S]*?)<\/track>/g)].map(([, attrs, body]) => ({
  type: attr(attrs, 'premiereTrackType'),
  exploded: [attr(attrs, 'currentExplodedTrackIndex'), attr(attrs, 'totalExplodedTrackCount')],
  output: Number(read(body, 'outputchannelindex')),
  clips: clips(body),
}));
const linkTo = (clip, media, track, index) => ({ id: clip.id, media, track, index, group: media === 'audio' ? '1' : undefined });

test('Premiere XML routes camera stereo to both channels and keeps each channel linked to the picture', () => {
  const take = { ...sound('sync', 'footage', 2, 1), src: camera.src, path: camera.path,
    from: 2, to: 4, picture: camera.id, facts: camera.facts };
  const mono = { ...sound('mono', 'footage', 1, 0), enabled: false };
  const timeline = plan([camera], [take, mono, sound('bed', 'music', 2, 0)]);
  const xml = xmemlDocument(timeline);
  assert.equal(attr(/<sequence ([^>]+)>/.exec(xml)?.[1] ?? '', 'explodedTracks'), 'true');
  const outputs = /<outputs>([\s\S]*?)<\/outputs>/.exec(xml)?.[1] ?? '';
  assert.deepEqual([...outputs.matchAll(/<channel>\s*<index>([12])<\/index>\s*<\/channel>/g)].map((m) => m[1]), ['1', '2']);
  assert.equal(timeline.audio.length, 2, 'the XML representation leaves the logical tracks intact');

  const tracks = audioTracks(xml);
  assert.deepEqual(tracks.map(({ type, exploded, output }) => [type, ...exploded, output]), [
    ['Stereo', '0', '2', 1], ['Stereo', '1', '2', 2], ['Stereo', '0', '2', 1], ['Stereo', '1', '2', 2],
  ]);
  assert.deepEqual(tracks.map(({ clips }) => clips.map(({ name, kind, source, enabled }) => [name, kind, source, enabled])), [
    [['mono', 'mono', 1, 'FALSE'], ['sync', 'stereo', 1, 'TRUE']],
    [['sync', 'stereo', 2, 'TRUE']],
    [['bed', 'stereo', 1, 'TRUE']],
    [['bed', 'stereo', 2, 'TRUE']],
  ]);

  const [video, monoClip, syncLeft, syncRight, bedLeft, bedRight] = clips(xml);
  const ids = [video, syncLeft, monoClip, syncRight, bedLeft, bedRight].map(({ id }) => id);
  assert.equal(new Set(ids).size, 6, 'every item has a distinct linkable ID');
  const linked = [linkTo(video, 'video', 1, 1), linkTo(syncLeft, 'audio', 1, 2), linkTo(syncRight, 'audio', 2, 1)];
  for (const clip of [video, syncLeft, syncRight]) {
    assert.deepEqual(clip.frames, [25, 75, 100, 200], 'sequence placement and native source trim stay in sync');
    assert.equal(clip.file, video.file, 'picture and both channels address the same original footage');
    assert.deepEqual(clip.links, linked);
  }
  assert.deepEqual(monoClip.links, []);
  for (const clip of [bedLeft, bedRight]) {
    assert.equal(clip.file, bedLeft.file);
    assert.deepEqual(clip.frames, [0, 25, 0, 25]);
    assert.deepEqual(clip.links, [linkTo(bedLeft, 'audio', 3, 1), linkTo(bedRight, 'audio', 4, 1)]);
  }
});

test('Premiere XML writes a mono-only lane with one source channel', () => {
  const xml = xmemlDocument(plan([], [sound('dialogue', 'voice', 1, 1)]));
  const tracks = audioTracks(xml);
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].type, 'Mono');
  assert.equal(tracks[0].output, 1);
  assert.equal(tracks[0].clips.length, 1);
  const [clip] = tracks[0].clips;
  assert.equal(clip.kind, 'mono');
  assert.equal(clip.source, 1);
  assert.deepEqual(clip.frames, [25, 50, 0, 25]);
});

test('Premiere XML keeps footage drawn with its look editable: its original under the drawing, switched off, its sound linked to it', () => {
  /* a look Premiere cannot hold (a CSS filter), at twice the speed: drawn for its cut, and the footage itself under it */
  const styled = { ...camera, id: 'graded', speed: 2, styled: true };
  const ownSound = { ...sound('graded', 'footage', 2, 1), src: camera.src, path: camera.path, from: 2, to: 6, speed: 2, picture: 'graded', facts: camera.facts };
  const timeline = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 5, pictures: [styled], sounds: [ownSound] },
    { title: 'Premiere originals', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media', footage: 'auto', originals: true });
  assert.deepEqual(timeline.video.map((t) => [t.name, t.enabled]), [['Track 1 original', false], ['Track 1', true]], 'the original under the drawing, switched off');
  const [plate] = timeline.video[0].clips;
  const [drawn] = timeline.video[1].clips;
  const fileOf = (clip) => timeline.files.find((f) => f.id === clip.fileId);
  assert.equal(fileOf(drawn).job.kind, 'render');
  assert.deepEqual(fileOf(plate).job, { kind: 'copy', from: camera.path }, 'the footage as it is, never drawn again');
  assert.equal(fileOf(plate).durationFrames, 200, 'all of it: handles to trim into');
  assert.deepEqual([plate.start, plate.end, plate.in, plate.out, plate.speed, plate.enabled], [25, 75, 50, 150, 2, true], 'the same cut and speed as the film');
  assert.deepEqual([drawn.start, drawn.end], [plate.start, plate.end]);
  const [heard] = timeline.audio.flatMap((t) => t.clips);
  assert.equal(heard.fileId, plate.fileId);
  assert.ok(plate.linkGroup && heard.linkGroup === plate.linkGroup, 'its sound moves and trims with the original');
  /* in the XML: V1 the original (its own file, all of it, switched off), V2 the drawing over it */
  const video = xml => xml.slice(xml.indexOf('<video>'), xml.indexOf('</video>\n      <audio>'));
  const tracks = [...video(xmemlDocument(timeline)).matchAll(/<track>([\s\S]*?)<\/track>/g)].map(([, body]) => ({
    file: /<pathurl>[^<]*\/([^/<]+)<\/pathurl>/.exec(body)?.[1], on: /<\/clipitem>\s*<enabled>(\w+)<\/enabled>/.exec(body)?.[1] }));
  assert.deepEqual(tracks, [{ file: 'camera.mov', on: 'FALSE' }, { file: 'graded.mov', on: 'TRUE' }]);

  /* without it (a 剪映 draft, Final Cut Pro), and for footage drawn with no look of its own, as before */
  const before = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 5, pictures: [styled], sounds: [ownSound] },
    { title: 'Premiere originals', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media', footage: 'auto' });
  assert.deepEqual(before.video.map((t) => t.name), ['Track 1']);
  const plain = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 5, pictures: [{ ...camera }], sounds: [] },
    { title: 'Premiere originals', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media', footage: 'auto', originals: true });
  assert.deepEqual(plain.video.map((t) => t.name), ['Track 1'], 'footage with no look is the original already');
});
