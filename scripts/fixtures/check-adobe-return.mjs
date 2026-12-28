// node scripts/fixtures/check-adobe-return.mjs <render> <new folder> [--order ABC|CAB] [--before <previous render>] [--require-audio]
// The three 1 s shots are a full-length Sync.mp4 render, optionally with Adobe overlays.
// OpenFilm reorders them, exports H.264 and a linked Premiere XML. Never starts an Adobe app.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import sax from '../../packages/openfilm/src/project-xml.mjs';
import { hash, studio } from '../check-cut-bridge.mjs';
import { compare, mae, picture, sound } from './cut-media.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  before: { type: 'string' }, order: { type: 'string', default: 'ABC' }, 'require-audio': { type: 'boolean' },
} });
assert.equal(positionals.length, 2, 'Expected a 3 s render and a new OpenFilm project folder');
const order = values.order;
assert.ok(['ABC', 'CAB'].includes(order), '--order describes the input, ABC or CAB');
const output = order === 'ABC' ? 'CAB' : 'ABC';
const input = realpathSync.native(positionals[0]), root = resolve(positionals[1]);
const before = values.before && realpathSync.native(values.before);
const report = { input, sha256: hash(input), root, order, output, comparison: '480x270 RGB, area resampling', passed: false };
const fps = 24;
// Each row is [timeline in, timeline out, source in, source out], ends exclusive.
const spans = [...output].map((id, i) => [i * fps, (i + 1) * fps, order.indexOf(id) * fps, (order.indexOf(id) + 1) * fps]);

function inspect(file, ids) {
  const { images, info } = picture(file);
  const video = info.streams.find(s => s.codec_type === 'video');
  const audio = info.streams.filter(s => s.codec_type === 'audio');
  assert.deepEqual([video.width, video.height, info.fps, info.count, info.cuts], [1920, 1080, 24, 72, [24, 48]], file);
  assert.ok(audio.length <= 1, 'Expected one soundtrack or a silent movie');
  if (values['require-audio']) assert.equal(audio.length, 1, 'Missing soundtrack');
  const markers = [...ids].map((id, i) => ({ id, hz: { A: 440, B: 660, C: 880 }[id], time: i + 0.2 }));
  const track = audio.length ? sound(file, markers, 10) : null;
  if (track) {
    track.maxErrorMs = Math.max(...track.channels.flatMap(c => c.pulses.map(p => p.errorMs)));
    if (track.stream.duration != null) {
      const padding = 1024 / Number(track.stream.sample_rate);
      assert.ok(Math.abs(Number(track.stream.duration) - 3) <= padding, 'Unexpected soundtrack duration');
    }
  }
  return { images, info: { ...info, audio: track }, codec: video.codec_name };
}

// Check the Premiere interchange document, including the two separate stereo channels.
function checkXml(file, asset, channels) {
  const parser = sax.parser(true, { strictEntities: true });
  const stack = [], tracks = [], links = [], sizes = [];
  let text = '', duration, timebase, fileId;
  parser.onopentag = ({ name, attributes }) => {
    if (!stack.length) assert.equal(name, 'xmeml');
    if (name === 'track') tracks.push({ type: stack.at(-1), clips: [] });
    if (name === 'clipitem') tracks.at(-1).clips.push({ id: attributes.id, refs: [] });
    if (name === 'file') {
      fileId ??= attributes.id;
      assert.ok(fileId && attributes.id === fileId, 'Clips must reference the same imported render');
      tracks.at(-1).clips.at(-1).file = attributes.id;
    }
    const mediaType = stack.at(-1) === 'format' ? stack.at(-2) : stack.at(-1);
    if (name === 'samplecharacteristics' && mediaType === 'video') sizes.push({});
    stack.push(name);
    text = '';
  };
  parser.ontext = data => { text += data; };
  parser.onclosetag = name => {
    stack.pop();
    const parent = stack.at(-1), clip = tracks.at(-1)?.clips.at(-1);
    if (parent === 'sequence' && name === 'duration') duration = Number(text);
    if (parent === 'rate' && name === 'timebase') {
      if (stack.at(-2) === 'sequence') timebase = Number(text);
      assert.equal(Number(text), fps);
    }
    if (parent === 'rate' && name === 'ntsc') assert.equal(text.trim(), 'FALSE');
    if (parent === 'samplecharacteristics' && ['width', 'height'].includes(name)) sizes.at(-1)[name] = Number(text);
    if (name === 'pathurl') links.push(realpathSync.native(fileURLToPath(text.trim())));
    if (parent === 'clipitem' && ['start', 'end', 'in', 'out'].includes(name)) clip[name] = Number(text);
    if (parent === 'clipitem' && name === 'enabled') clip.enabled = text.trim();
    if (parent === 'sourcetrack' && name === 'trackindex') clip.channel = Number(text);
    if (parent === 'link' && name === 'linkclipref') clip.refs.push(text.trim());
  };
  parser.write(readFileSync(file, 'utf8')).close();
  assert.deepEqual([timebase, duration], [fps, 72]);
  assert.deepEqual(sizes, Array(2).fill({ width: 1920, height: 1080 }));
  assert.deepEqual(links, [realpathSync.native(asset)]);
  assert.deepEqual(tracks.map(t => t.type), ['video', ...Array(channels).fill('audio')]);
  assert.equal(new Set(tracks.flatMap(t => t.clips.map(c => c.id))).size, tracks.length * 3);
  for (const [i, track] of tracks.entries()) {
    assert.deepEqual(track.clips.map(c => [c.start, c.end, c.in, c.out]), spans);
    for (const [j, clip] of track.clips.entries()) {
      assert.ok(clip.id && clip.file && clip.enabled === 'TRUE');
      if (i) assert.equal(clip.channel, i);
      if (channels) assert.deepEqual(clip.refs, tracks.map(t => t.clips[j].id));
    }
  }
  return { file, timebase, duration, links, tracks };
}

const app = await studio(root);
try {
  const source = inspect(input, order);
  report.native = source.info;
  if (before) {
    const previous = inspect(before, order);
    const delta = source.images.map((rgb, i) => mae(rgb, previous.images[i]));
    report.previous = { file: before, sha256: hash(before), info: previous.info, delta,
      changed: delta.filter(d => d > 0).length, meanMAE: delta.reduce((a, b) => a + b) / delta.length };
    assert.ok(report.previous.changed, 'Both renders decode to the same pictures');
  }
  const [src] = await app.import([input]);
  const asset = join(root, src);
  assert.equal(hash(asset), report.sha256);
  await app.edit([{ op: 'stage', w: 1920, h: 1080 }, { op: 'insert', clip: { id: order[0], src, time: [0, 3] } }]);
  await app.edit([1, 2].map(i => ({ op: 'split', clip: order[i - 1], at: i,
    time: [i - 1, i], restTime: [i, 3], restId: order[i] })));
  await app.edit([...output].map((clip, at) => ({ op: 'move', clip, at })));
  const film = await app.reopen();
  assert.deepEqual(film.stage, { w: 1920, h: 1080 });
  assert.equal(film.tracks.length, 1);
  report.clips = film.tracks[0].clips.map(c => [c.id, c.src, ...[c.at ?? 0, ...c.time].map(s => s * fps)]);
  assert.deepEqual(report.clips, spans.map(([at, , from, to], i) => [output[i], src, at, from, to]));
  const channels = source.info.audio?.stream.channels ?? 0;
  const xml = await app.deliver({ kind: 'nle', format: 'xml', fps, media: 'link', audio: 'clips', subtitles: false });
  report.xml = checkXml(xml, asset, channels);
  const video = await app.deliver({ kind: 'video', codec: 'h264', quality: 'high', shortEdge: 1080,
    fps, hardware: false, audio: channels > 0 });
  const returned = inspect(video, output);
  report.returnVideo = returned.info;
  assert.equal(returned.codec, 'h264');
  assert.equal(returned.info.audio?.stream.codec_name, channels ? 'aac' : undefined);
  if (channels) assert.deepEqual([returned.info.audio.stream.channels, returned.info.audio.stream.sample_rate], [2, '48000']);
  const expected = spans.flatMap(([, , start]) => Array.from({ length: fps }, (_, i) => start + i));
  const result = compare(source.images, returned.images, expected, 0);
  report.pictures = result;
  result.meanMAE = result.errors.reduce((a, b) => a + b) / result.errors.length;
  assert.deepEqual(result.mismatches, [], 'OpenFilm pictures differ from the expected source frames');
  assert.equal(hash(asset), report.sha256);
  assert.equal(hash(input), report.sha256);
  report.passed = true;
  console.log('PASS', order, 'to', output, result.aligned + '/72 pictures, worst RGB MAE', result.worstMAE.toFixed(3),
    channels ? 'with synchronized markers' : 'without audio', video, xml);
} catch (error) {
  report.error = error.message;
  throw error;
} finally {
  await app.close();
  writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
