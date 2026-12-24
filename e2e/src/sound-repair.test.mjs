import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const rate = 48_000;
const seconds = 4;
const frames = rate * seconds;
const available = ['ffmpeg', 'ffprobe'].every(cmd => spawnSync(cmd, ['-version'], { windowsHide: true }).status === 0);
const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], {
  input, windowsHide: true, timeout: 20_000, maxBuffer: 8 << 20,
});
const floats = bytes => new Float32Array(Uint8Array.from(bytes).buffer);
const left = file => floats(ffmpeg(['-i', file, '-map', '0:a:0', '-af', 'pan=mono|c0=c0', '-ar', String(rate), '-f', 'f32le', '-']));

/** Both ends contain room noise only. The dialogue in between gives us an alignment reference. */
function camera(file) {
  const sample = fileURLToPath(new URL('../../packages/openfilm/library/pairs/liufei-xiaolei.mp3', import.meta.url));
  const speech = floats(ffmpeg(['-i', sample, '-t', '3', '-ar', String(rate), '-ac', '1', '-f', 'f32le', '-']));
  assert.equal(speech.length, 3 * rate);
  const clear = new Float32Array(frames);
  clear.set(speech, rate / 2);
  let seed = 42;
  const noisy = clear.map((v, i) => {
    seed = seed * 16807 % 2147483647;
    return 0.58 * v + 0.025 * Math.sin(2 * Math.PI * 135 * i / rate) + 0.07 * (seed / 2147483647 - 0.5);
  });
  ffmpeg(['-f', 'f32le', '-ar', String(rate), '-ac', '1', '-i', 'pipe:0',
    '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=10:d=4', '-map', '1:v', '-map', '0:a',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', file], Buffer.from(noisy.buffer));
  return clear;
}

function rms(samples, from, to) {
  const part = samples.subarray(Math.round(from * rate), Math.round(to * rate));
  return Math.sqrt(part.reduce((sum, x) => sum + x * x, 0) / part.length);
}

/** Find the strongest correlation within ±30 ms, enough to detect a missing model-delay correction. */
function alignment(reference, output) {
  let lag = 0, score = -Infinity;
  for (let offset = -1440; offset <= 1440; offset++) {
    let xx = 0, yy = 0, xy = 0;
    for (let i = rate / 2; i < frames - rate / 2; i += 37) {
      const x = reference[i], y = output[i + offset];
      xx += x * x;
      yy += y * y;
      xy += x * y;
    }
    const corr = xy / Math.sqrt(xx * yy);
    if (corr > score) { score = corr; lag = offset; }
  }
  return { lag, score };
}

test('a camera repair heard via Studio survives a reopen and exports in sync with Sound off',
  { skip: !available && 'no FFmpeg', timeout: 120_000 }, async t => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'of-repair-export-')));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    Object.assign(process.env, {
      OPENFILM_HOME: join(dir, 'home'), OPENFILM_SHARED_HOME: join(dir, 'shared'),
      OPENFILM_LIBRARY: join(dir, 'library'), OPENFILM_EXPORTS: join(dir, 'out'),
      OPENFILM_SKILLS: join(dir, 'Skills'), OPENFILM_NO_UPDATE_CHECK: '1',
      OPENFILM_EXAMPLES_INDEX: join(dir, 'examples.json'),
    });
    writeFileSync(process.env.OPENFILM_EXAMPLES_INDEX, '{"examples":[]}');
    const { startStudio } = await import('openfilm/server');
    const { setPluginOn } = await import('openfilm/plugins');
    const { createExports } = await import('../../plugins/film/server/exports.mjs');
    const folder = join(process.env.OPENFILM_LIBRARY, 'Repair');
    mkdirSync(join(folder, 'assets'), { recursive: true });
    const src = 'assets/cam.mp4', file = join(folder, src);
    const clear = camera(file), original = readFileSync(file), cameraAudio = left(file);
    writeFileSync(join(folder, 'film.html'), `<!doctype html><html>
<head><meta name="viewport" content="width=320, height=180"></head><body>
<section><video id="cam" src="${src}#t=0,4"></video></section>
</body></html>\n`);

    const studio = await startStudio({ port: 0, openBrowser: () => {} });
    const headers = { 'x-studio-key': studio.key, 'content-type': 'application/json' };
    const api = async (path, body, status = 200) => {
      const response = await fetch(studio.origin + path, {
        method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
      });
      if (response.status !== status) assert.fail(`${path} returned ${response.status}, expected ${status}. ${(await response.text()).slice(0, 500)}`);
      return status === 200 ? response.json() : response.body?.cancel();
    };
    let project, preview;
    try {
      project = (await api('/api/projects')).projects.find(p => p.path === folder);
      assert.ok(project);
      const route = `/api/plugins/sound/projects/${project.id}`;
      const settings = { wind: 0, declip: 0, room: 0, denoise: 90 };
      const request = { src, stream: 1, settings };
      const response = await api(route + '/repair-preview', { ...request, from: 0, to: seconds });
      assert.ok(typeof response.revision === 'string' && response.revision.length > 0);
      assert.ok([1, 2].includes(response.channels));
      const decode = value => {
        const pcm = floats(Buffer.from(value, 'base64'));
        assert.equal(pcm.length, frames * response.channels);
        assert.ok(pcm.every(Number.isFinite));
        return pcm.filter((_, i) => i % response.channels === 0);
      };
      const raw = decode(response.raw), base = response.base ? decode(response.base) : raw, wet = decode(response.wet);
      preview = base.map((v, i) => v + (wet[i] - v) * (settings.denoise / 100));
      assert.ok(rms(raw.map((v, i) => v - cameraAudio[i]), 0, 4) < 0.001, 'A/B starts from the original camera track');
      for (const [a, b] of [[0.1, 0.4], [3.65, 3.95]]) {
        assert.ok(rms(raw, a, b) > 0.01, 'noise was present in the camera take');
        assert.ok(rms(preview, a, b) < 0.5 * rms(raw, a, b), 'repair reduces noise in the pause');
      }
      const { lag, score } = alignment(clear, preview);
      assert.ok(Math.abs(lag) < 12 && score > 0.8, `speech retained, lag ${lag} samples, correlation ${score}`);
      await api(route + '/repair-render', { ...request, revision: 'stale' }, 409);
      const rendered = await api(route + '/repair-render', { ...request, revision: response.revision });
      assert.match(rendered.src, /^assets\/repairs\/[^/\\]+\.wav$/);
      const repaired = left(join(folder, rendered.src));
      // AAC decoders can return the padding of the last 1024-sample packet.
      assert.ok(repaired.length >= frames && repaired.length <= cameraAudio.length, `${repaired.length} samples`);
      assert.ok(rms(preview.map((v, i) => v - repaired[i]), 0, 4) < 0.001, 'the saved WAV matches the blended preview');
      assert.deepEqual(readFileSync(file), original, 'the source video was not overwritten');

      const audioRepair = { src: rendered.src, source: src, stream: 1, settings };
      const edit = { clip: 'cam', prop: 'audioRepair', value: audioRepair };
      const saved = await api(`/api/plugins/film/projects/${project.id}/edit`, { ops: [{ op: 'props', edits: [edit] }] });
      const clip = saved.doc.tracks[0].clips[0];
      assert.equal(clip.src, src);
      assert.deepEqual(clip.overrides[0].audioRepair, audioRepair);

      // Switch back via MCP and reapply through Studio's agent actions. Both use the same clip and source clock.
      const bin = fileURLToPath(new URL('../../packages/openfilm/bin/openfilm.mjs', import.meta.url));
      const reply = JSON.parse(execFileSync(process.execPath, [bin, 'mcp'], {
        cwd: folder, windowsHide: true, timeout: 15_000, encoding: 'utf8',
        input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
          params: { name: 'sound_restore', arguments: { clip: 'cam' } } }) + '\n',
      }));
      assert.equal(reply.result?.isError, false, JSON.stringify(reply));
      assert.doesNotMatch(readFileSync(join(folder, 'film.html'), 'utf8'), /audioRepair/);
      const act = (name, input) => api(`/api/actions/sound/${name}?project=${project.id}`, { input });
      const measurement = await act('analyze', { src });
      assert.ok(measurement.ok, measurement.lines.join('\n'));
      assert.equal(measurement.data.method, 'energy');
      assert.ok(measurement.data.activeDb < 0 && measurement.data.ranges.length > 0);
      const reapplied = await act('repair', { clip: 'cam', ...settings });
      assert.ok(reapplied.ok, reapplied.lines.join('\n'));
      assert.notEqual(reapplied.data.audioRepair.src, rendered.src);
      assert.deepEqual(left(join(folder, reapplied.data.audioRepair.src)), repaired, 'the agent and the inspector produce the same samples');
      setPluginOn('sound', false);
      await api(route + '/repair-preview', { ...request, from: 0, to: seconds }, 404);
    } finally { await studio.close(); }

    // Read the saved project in a new export worker without a running Studio or repair endpoint.
    async function exportFilm(ask) {
      const done = Promise.withResolvers();
      const queue = createExports({ onChange(job) {
        if (['done', 'failed', 'cancelled'].includes(job.status)) done.resolve(job);
      } });
      try {
        queue.start({ id: project.id, name: 'Repair', path: folder }, ask);
        const job = await done.promise;
        assert.equal(job.status, 'done', job.error);
        return left(job.outputs?.[0] ?? job.out);
      } finally { await queue.stopAll(); }
    }
    const mix = await exportFilm({ kind: 'audio', format: 'wav', mix: true });
    assert.equal(mix.length, frames, 'no added latency or tail');
    assert.ok(rms(preview.map((v, i) => v - mix[i]), 0, 4) < 0.001, 'the exported mix uses only the repaired audio');
    const movie = await exportFilm({ kind: 'video', codec: 'h264', fps: 10, hardware: false });
    assert.ok(movie.length >= frames && movie.length < frames + 1024, `video has ${movie.length} decoded samples`);
    const { lag, score } = alignment(preview, movie);
    assert.ok(Math.abs(lag) < 12 && score > 0.96, `AAC matches preview, lag ${lag} samples, correlation ${score}`);
    assert.ok(rms(movie, 0.1, 0.4) < 0.5 * rms(cameraAudio, 0.1, 0.4), 'the video contains the quieter room tone');
  });
