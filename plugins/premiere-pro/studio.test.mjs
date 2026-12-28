import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import test from 'node:test';
import { inspector } from 'openfilm/project-tools';
import { tools } from './tools.mjs';

const available = ['ffmpeg', 'ffprobe'].every(command =>
  spawnSync(command, ['-version'], { stdio: 'ignore', windowsHide: true }).status === 0);
const video = { skip: !available && 'requires ffmpeg and ffprobe', timeout: 30_000 };
async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'of-xml-')));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const source = join(dir, '源 & #1.mp4'), file = join(dir, '第一版.xml');
  const { call } = inspector({ tools, id: 'premiere-pro', report: false, paths: () => assert.fail('No editor lookup for offline XML') });
  const clip = { source, in: 1, out: 8 };
  const run = (other, signal) => call('export_timeline', { file, clips: [clip], ...other }, signal);
  return { dir, source, file, clip, run, call };
}

function movie(file, rate = '24', audio = true, sound = 3) {
  execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'testsrc2=s=128x72:r=' + rate + ':d=3',
    ...(audio ? ['-f', 'lavfi', '-i', 'sine=frequency=600:sample_rate=48000:duration=' + sound, '-ac', '2', '-c:a', 'aac'] : []),
    '-c:v', 'mpeg4', '-timecode', '01:00:00:00', file], { windowsHide: true });
}

test('export_timeline rejects unsafe paths, malformed ranges, hidden arguments, links and cancellations', async t => {
  const { dir, file, clip, run } = await fixture(t);
  for (const bad of ['relative.xml', '//server/share/test.xml', 'https://host.test/movie.xml', file + ':other.xml',
    dir + sep + '..' + sep + 'escape.xml', file + '\0.xml', file + '\n.xml', file + '.prproj']) {
    // A colon in a POSIX filename is not a Windows alternate data stream.
    if (process.platform === 'win32' || bad !== file + ':other.xml') await assert.rejects(run({ file: bad }), /path|\.xml/);
  }
  for (const bad of [[], Array(257).fill(clip), [null], [{ ...clip, in: 0.1 }], [{ ...clip, out: -1 }],
    [{ ...clip, in: 8 }], [{ ...clip, in: -1 }], [{ ...clip, out: '8' }], [{ ...clip, args: ['-i'] }],
    [{ ...clip, source: 'file:///movie.mp4' }], [{ ...clip, source: '//server/share/clip.mov' }],
    [{ ...clip, source: file }]]) await assert.rejects(run({ clips: bad }), /path|clip|MP4/i);
  await assert.rejects(run({ title: 'a\0b' }), /title/);
  await assert.rejects(run({ args: '-i' }), /Invalid/);
  await assert.rejects(run({}, AbortSignal.abort()), /abort/i);
  const target = join(dir, 'files'), alias = join(dir, 'alias');
  await mkdir(target);
  await symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(run({ file: join(alias, 'output.xml') }), /links/);
  await writeFile(join(target, 'a.mp4'), 'fake');
  await assert.rejects(run({ clips: [{ ...clip, source: join(alias, 'a.mp4') }] }), /links/);
  assert.deepEqual(await readdir(target), ['a.mp4']);
});

test('the XML reader stays usable without the film library and export fails without creating a file', async t => {
  const { dir, file, call, run } = await fixture(t);
  const prior = process.env.OPENFILM_PLUGINS;
  process.env.OPENFILM_PLUGINS = dir;
  try {
    await assert.rejects(run(), /film library/);
    assert.deepEqual(await readdir(dir), []);
    await writeFile(file, '<xmeml><sequence><rate><timebase>24</timebase></rate><media/></sequence></xmeml>');
    assert.equal((await call('inspect_project', { file })).sequences[0].rate.fps, 24);
  } finally {
    if (prior === undefined) delete process.env.OPENFILM_PLUGINS;
    else process.env.OPENFILM_PLUGINS = prior;
  }
});

test('source-linked CAB XML retains frame boundaries, media, stereo pairs and source timecode', video, async t => {
  const { source, file, call, run } = await fixture(t);
  movie(source);
  const original = await readFile(source);
  const title = '示例 </name> & "CAB"';
  const clips = [[51, 69], [3, 21], [27, 45]].map(([start, end]) => ({ source, in: start, out: end }));
  const result = await run({ title, clips });
  assert.deepEqual([result.durationFrames, result.clips, result.audioClips, result.sources], [54, 3, 3, 1]);
  const { sequences: [seq], media } = await call('inspect_project', { file });
  assert.deepEqual([seq.name, seq.rate.fps, seq.durationFrames, seq.width, seq.height], [title, 24, 54, 128, 72]);
  assert.equal(media.length, 1);
  assert.equal(media[0].path, source);
  assert.equal(media[0].timecode.string, '01:00:00:00');
  assert.equal((await call('check_media', { file })).available, 1);
  assert.deepEqual(seq.tracks.map(track => track.id), ['V1', 'A1', 'A2']);
  for (const track of seq.tracks) {
    assert.deepEqual(track.clips.map(c => [c.start, c.end, c.in, c.out]), [[0, 18, 51, 69], [18, 36, 3, 21], [36, 54, 27, 45]]);
    assert.ok(track.clips.every(c => c.fileId === media[0].id));
  }
  const xml = await readFile(file, 'utf8');
  assert.equal(xml.match(/<linkclipref>/g)?.length, 27);
  assert.match(xml, /<samplerate>48000<\/samplerate>/);
  await assert.rejects(run(), { code: 'EEXIST' });
  assert.equal(await readFile(file, 'utf8'), xml);
  assert.deepEqual(await readFile(source), original);
});

test('silent NTSC footage keeps exact frame intervals, rejecting out of bounds and mixed clocks', video, async t => {
  const { dir, file, source, clip, call, run } = await fixture(t);
  const other = join(dir, '二.mov');
  movie(source, '24000/1001', false);
  movie(other, '24', false);
  await assert.rejects(run({ clips: [{ ...clip, out: 73 }] }), /exceeds/);
  await assert.rejects(run({ clips: [clip, { ...clip, source: other }] }), /same frame rate/);
  const result = await run({ clips: [{ ...clip, in: 71, out: 72 }, { ...clip, in: 0, out: 71 }] });
  assert.equal(result.audioClips, 0);
  const { sequences: [seq] } = await call('inspect_project', { file });
  assert.deepEqual([seq.rate.numerator, seq.rate.denominator, seq.durationFrames, seq.tracks.length], [24000, 1001, 72, 1]);
  assert.deepEqual(seq.tracks[0].clips.map(c => [c.start, c.end, c.in, c.out]), [[0, 1, 71, 72], [1, 72, 0, 71]]);
});

test('sound that ends within the last frame is ordinary footage, and sound that ends earlier is named', video, async t => {
  const { dir, source, clip, run } = await fixture(t);
  movie(source, '24', true, 2.98);
  assert.deepEqual([(await run({ clips: [{ ...clip, in: 0, out: 72 }] })).audioClips], [1]);
  const early = join(dir, 'early.mov');
  movie(early, '24', true, 2);
  await assert.rejects(run({ file: join(dir, 'early.xml'), clips: [{ ...clip, source: early, in: 0, out: 72 }] }), /exceeds the sound .* ends at 2\.\d+ seconds/);
  assert.equal((await run({ file: join(dir, 'early.xml'), clips: [{ ...clip, source: early, in: 0, out: 48 }] })).audioClips, 1);
});
