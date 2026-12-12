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
  const run = spawnSync('python3', ['-I', '-c', `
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
`, fileURLToPath(new URL('./otio-blender.py', import.meta.url))], {
    encoding: 'utf8', timeout: 10000, input: JSON.stringify(cases.map(([, settings]) => settings)),
  });
  if (run.error?.code === 'ENOENT') return t.skip('Python 3 is unavailable');
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr);
  const results = JSON.parse(run.stdout);
  for (const [i, [name, , expected]] of cases.entries()) {
    await t.test(name, () => assert.equal(results[i], expected));
  }
});
