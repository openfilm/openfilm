import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { linkedBlenderClock } from './otio-blender.mjs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { setImmediate as nextTurn } from 'node:timers/promises';

test('aborting an in-flight linked movie check preserves the caller’s cancellation', async (t) => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const controller = new AbortController();
  const stat = fs.stat;
  const mocked = t.mock.method(fs, 'stat', async (path, ...args) => {
    if (path === '/example/linked.mp4') {
      entered.resolve();
      await release.promise;
    }
    return stat(path, ...args);
  });
  syncBuiltinESMExports();
  try {
    const pending = linkedBlenderClock(linkedFilm(), controller.signal)
      .then(() => 'completed', (error) => error.name);
    await entered.promise;
    controller.abort();
    const atCancel = await Promise.race([pending, nextTurn().then(() => 'still reading')]);
    assert.equal(atCancel, 'AbortError');
  } finally {
    release.resolve();
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

function linkedFilm() {
  const span = { start_time:{value:0,rate:30}, duration:{value:120,rate:30} };
  const track = (kind) => ({kind, enabled:true, children:[{
    source_range:structuredClone(span), effects:[], enabled:true, metadata:{openfilm:{link_group:'one'}},
    media_references:{MAIN:{target_url:'/example/linked.mp4',available_range:structuredClone(span)}},
  }]});
  return {metadata:{openfilm:{fps:60}},tracks:{
    children:[track('Video'),track('Audio')], source_range:{duration:{value:240}},
  }};
}

test('linked Blender timing is restricted to short full-length 30p material and preserves cancellation', async () => {
  const controller = new AbortController();
  controller.abort(new Error('stopped'));
  for (const change of [
    d => {d.metadata.openfilm.fps=30;},
    d => {d.tracks.children[0].enabled=false;},
    d => {d.tracks.children[0].children[0].effects.push('warp');},
    d => {d.tracks.children[1].children[0].source_range.start_time.value=1;},
    d => {d.tracks.children[1].children[0].media_references.MAIN.target_url='/other.mp4';},
    d => {d.tracks.children[1].children[0].metadata.openfilm.link_group='other';},
    d => {d.tracks.children[0].children[0].media_references.MAIN.target_url='media/copied.mp4';},
    d => {d.tracks.source_range.duration.value=239;},
  ]) {
    const doc=linkedFilm(); change(doc);
    assert.equal(await linkedBlenderClock(doc,controller.signal),undefined);
  }
  for (const fps of [24,24000/1001,25,50,60,60000/1001]) {
    const doc=linkedFilm(); doc.metadata.openfilm.fps=fps;
    doc.tracks.source_range.duration.value=Math.round(4*fps);
    await assert.rejects(linkedBlenderClock(doc,controller.signal),/stopped/);
  }
});

test('the Blender launcher caches only short, untrimmed 48 kHz stereo recordings', async (t) => {
  const cases = [
    ['entire recording', {}, true],
    ['eight seconds at 50 fps', { frames: 400 }, true],
    ['more than eight seconds', { frames: 401 }, false],
    ['empty recording', { frames: 0 }, false],
    ['missing sound', { channels: null }, false],
    ['mono', { channels: 'MONO' }, false],
    ['surround', { channels: 'SURROUND51' }, false],
    ['44.1 kHz', { rate: 44100 }, false],
    ['96 kHz', { rate: 96000 }, false],
    ['long source behind a short cut', { duration: 500 }, false],
    ['audio offset', { offset: 0.02 }, false],
    ['left handle trimmed', { start: 1 }, false],
    ['right handle trimmed', { end: 1 }, false],
  ];
  // Run the production predicate without importing bpy or executing the launcher.
  const args = ['-I', '-c', `
import ast
import json
from pathlib import Path
import sys
from types import SimpleNamespace

source = Path(sys.argv[1])
tree = ast.parse(source.read_text(encoding="utf-8"))
helper, = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "cache_linked_audio"]
exec(compile(ast.Module(body=[helper], type_ignores=[]), str(source), "exec"))

def enabled(frames=122, rate=48000, channels="STEREO", duration=None, offset=0, start=0, end=0):
    sound = SimpleNamespace(samplerate=rate, channels=channels, use_memory_cache=False) if channels else None
    strip = SimpleNamespace(sound=sound, frame_duration=frames if duration is None else duration,
                            frame_offset_start=start, frame_offset_end=end, sound_offset=offset)
    cache_linked_audio(strip, frames)
    return bool(sound and sound.use_memory_cache)

print(json.dumps([enabled(**settings) for settings in json.load(sys.stdin)]))
`, fileURLToPath(new URL('./otio-blender.py', import.meta.url))];
  // A Windows Store execution alias can return 9009 even with Python installed under another name.
  const windows = process.platform === 'win32';
  const input = JSON.stringify(cases.map(([, settings]) => settings));
  const invoke = (command, prefix = []) => spawnSync(command, [...prefix, ...args], { encoding: 'utf8', timeout: 10000, input, windowsHide: true });
  const missing = (result) => result.error?.code === 'ENOENT' || (windows && result.status === 9009);
  let run = invoke(windows ? 'python' : 'python3');
  if (windows && missing(run)) run = invoke('py', ['-3']);
  if (windows && missing(run)) run = invoke('python3');
  if (missing(run)) return t.skip('Python 3 is unavailable');
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr);
  const results = JSON.parse(run.stdout);
  for (const [i, [name, , expected]] of cases.entries()) {
    await t.test(name, () => assert.equal(results[i], expected));
  }
});

test('copied whole 30p clocks require a matching audio pair and a package-local media path', async () => {
  const { confirmBlenderMovieClocks } = await import('./otio-blender.mjs');
  const stop = AbortSignal.abort(new Error('cancelled before probing'));
  function copy(fps, url = 'media/clock.mp4') {
    const doc = linkedFilm();
    doc.metadata.openfilm.fps = fps;
    doc.tracks.source_range.duration.value = Math.round(fps * 4);
    for (const t of doc.tracks.children) t.children[0].media_references.MAIN.target_url = url;
    return doc;
  }
  for (const fps of [24_000/1_001, 24, 25, 50, 60_000/1_001]) {
    const doc = copy(fps);
    await assert.rejects(confirmBlenderMovieClocks(doc, '/stage', stop), /cancelled before probing/);
    assert.equal(doc.metadata.openfilm.complete_30_fps, undefined);
  }
  for (const url of ['media/../outside.mp4', '/other/movie.mp4', 'source.mov', 'media/clip.mp4/child.mp4']) {
    await confirmBlenderMovieClocks(copy(50, url), '/stage', stop);
  }
  for (const change of [
    doc => { doc.tracks.children[1].children[0].source_range.duration.value--; },
    doc => { doc.tracks.children[1].children[0].metadata.openfilm.link_group = 'other'; },
    doc => { doc.tracks.children[0].children[0].effects.push({}); },
    doc => { doc.tracks.children[0].enabled = false; },
    doc => { doc.tracks.source_range.duration.value--; },
  ]) {
    const doc = copy(50);
    change(doc);
    await confirmBlenderMovieClocks(doc, '/stage', stop);
    assert.equal(doc.metadata.openfilm.complete_30_fps, undefined);
  }
  // 30-to-60 already uses exact doubling. Avoid a second probe at this rate.
  await confirmBlenderMovieClocks(copy(60), '/stage', stop);
});

test('portable OTIO verifies the staged movie before recording a full 30p clock', async (t) => {
  for (const tool of ['ffmpeg', 'ffprobe']) {
    if (spawnSync(tool, ['-version'], { stdio: 'ignore' }).status !== 0) return t.skip(tool + ' unavailable');
  }
  const { confirmBlenderMovieClocks } = await import('./otio-blender.mjs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createHash } = await import('node:crypto');
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-portable-clock-'));
  t.after(() => fs.rm(dir, { force: true, recursive: true }));
  await fs.mkdir(join(dir, 'media'));
  const movie = join(dir, 'media', 'full clip.mp4');
  const signal = new AbortController().signal;
  function writeMovie(rate) {
    const result = spawnSync('ffmpeg', [
      '-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=64x36:rate=' + rate,
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '4', '-c:v', 'libx264', '-threads', '1',
      '-c:a', 'aac', movie,
    ], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  async function proof(rate) {
    const doc = linkedFilm();
    doc.metadata.openfilm.fps = rate;
    doc.tracks.source_range.duration.value = Math.round(rate * 4);
    for (const track of doc.tracks.children) {
      track.children[0].media_references.MAIN.target_url = 'media/full clip.mp4';
    }
    await confirmBlenderMovieClocks(doc, dir, signal);
    return doc.metadata.openfilm.complete_30_fps;
  }
  writeMovie(30);
  const bytes = await fs.readFile(movie);
  const expected = { frames: 120, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  assert.deepEqual(await proof(50), expected);
  assert.deepEqual(await proof(24_000 / 1_001), expected);
  assert.equal(await proof(60), undefined);
  // The document still reports 120 source frames after the file is replaced.
  writeMovie(24);
  assert.equal(await proof(50), undefined);
});
