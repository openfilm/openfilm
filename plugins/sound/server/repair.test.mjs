import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, realpathSync, utimesSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { noteWrites, tellWrites } from 'openfilm/kernel/server/atomic';
import { HttpError, inside, readJson, readable } from 'openfilm/plugin-server';
import { repairRoute } from './repair.mjs';

const rate = 48_000;
const settings = { denoise: 0, wind: 0, declip: 0, room: 0 };
const available = ['ffmpeg', 'ffprobe'].every(cmd => spawnSync(cmd, ['-version'], { windowsHide: true }).status === 0);
const media = { timeout: 30_000, skip: !available && 'no FFmpeg' };
const run = (args, input) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], {
  input, timeout: 10_000, windowsHide: true, maxBuffer: 8 << 20,
});
const floats = bytes => new Float32Array(Uint8Array.from(bytes).buffer);
const decode = value => floats(Buffer.from(value, 'base64'));
const samples = file => floats(run(['-i', file, '-f', 'f32le', '-']));
const identical = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Run the actual routes, JSON reader, project path checks, decoder and worker. Only project lookup and
 * progress delivery are local to this test, so disconnecting during a write is deterministic. */
function project(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-repair-route-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }));
  const pending = new Set();
  const src = '录音 01.wav';
  const path = join(root, src), repairs = join(root, 'assets', 'repairs');
  const call = async (preview, body, progress) => {
    const res = new EventEmitter();
    const studio = {
      HttpError, inside, readable, readJson, project: async () => ({ path: root }), log: { warn() {} },
      emit: (folder, event) => progress?.(event, res, folder),
    };
    const req = Readable.from([Buffer.from(JSON.stringify({ src, settings, ...body }))]);
    try {
      return await repairRoute(studio, pending, preview)({ params: { project: 'test' }, req, res });
    } finally {
      assert.equal(pending.size, 0);
      assert.equal(res.listenerCount('close'), 0);
    }
  };
  return {
    root, path, repairs,
    preview: body => call(true, { from: 0, to: 1, ...body }),
    render: (body, progress) => call(false, body, progress),
    record(pcm, channels = 1) {
      run(['-f', 'f32le', '-ar', String(rate), '-ac', String(channels), '-i', 'pipe:0', '-c:a', 'pcm_f32le', path],
        Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
    },
  };
}

test('repair validates the source path, stream, audition limits, controls and revision before processing', async t => {
  const p = project(t);
  for (const src of ['../outside.wav', '/outside.wav', '.openfilm/work.wav', 'https://example.org/take.mp4', 'film.html', null]) {
    await assert.rejects(p.preview({ src }), { status: 400 });
  }
  for (const body of [{ stream: 0 }, { stream: 65 }, { stream: 1.5 }, { from: -1 }, { to: 0 },
    { from: 2, to: 1 }, { to: 12.1 }, { to: '4' }, { settings: null }, { settings: { denoise: 10 } }]) {
    await assert.rejects(p.preview(body), { status: 400 });
  }
  for (const key of Object.keys(settings)) for (const value of [-1, 101, 0.5, '1']) {
    await assert.rejects(p.preview({ settings: { ...settings, [key]: value } }), { status: 400 });
  }
  await assert.rejects(p.render({ revision: 123 }), { status: 400 });
  await assert.rejects(p.preview({ ticket: 'x'.repeat(20_000) }), { status: 413 });
  await assert.rejects(p.preview({}), { status: 404 });
  assert.ok(!existsSync(p.repairs));
});

test('stereo preview seeks to exact source samples. Turning everything off preserves both channels and a short tail', media, async t => {
  const p = project(t);
  const frames = 3 * rate + 127;
  const input = Float32Array.from({ length: frames * 2 }, (_, i) => {
    const time = Math.floor(i / 2) / rate;
    return i % 2 ? 0.12 * Math.cos(2 * Math.PI * 793 * time) : 0.17 * Math.sin(2 * Math.PI * (254 + 160 * time) * time);
  });
  p.record(input, 2);
  const start = 2 * rate + 6581, end = frames - 23;
  const preview = await p.preview({ from: start / rate, to: end / rate });
  assert.equal(preview.channels, 2);
  assert.ok(identical(decode(preview.raw), input.subarray(start * 2, end * 2)), 'source range after preroll');
  const wet = decode(preview.wet);
  assert.equal(wet.length, 2 * (end - start));
  assert.ok(wet.every(Number.isFinite));
  const events = [];
  tellWrites({
    wants: () => true,
    wrote: (path, bytes) => events.push(['staged', path, bytes]),
    placed: path => events.push(['placed', path]),
  });
  t.after(() => tellWrites(null));
  t.after(noteWrites(path => events.push(['written', path])));
  const rendered = await p.render({ revision: preview.revision });
  const path = join(p.root, rendered.src);
  assert.deepEqual(events, [['staged', path, null], ['written', path], ['placed', path]],
    'journal and command see the file without loading the entire WAV back into memory');
  assert.equal(rendered.seconds, frames / rate);
  assert.ok(identical(samples(join(p.root, rendered.src)), input), 'no dropped, duplicated or swapped samples');
  assert.ok(identical(samples(p.path), input), 'non-destructive');
});

test('denoise at zero keeps the wind filter and its stereo separation. The rendered WAV follows the dry side of the AI mix', media, async t => {
  const p = project(t);
  const input = Float32Array.from({ length: rate * 2 }, (_, i) =>
    i % 2 ? 0.05 * Math.cos(2 * Math.PI * 850 * (i >> 1) / rate) : 0.2 * Math.sin(2 * Math.PI * 31 * (i >> 1) / rate));
  p.record(input, 2);
  const controls = { ...settings, wind: 100 };
  const preview = await p.preview({ settings: controls });
  const base = decode(preview.base);
  assert.equal(base.length, input.length);
  const peak = channel => base.subarray(rate).reduce((v, x, i) => i % 2 === channel ? Math.max(v, Math.abs(x)) : v, 0);
  assert.ok(peak(0) < 0.04, 'low rumble is suppressed');
  assert.ok(peak(1) > 0.045 && peak(1) < 0.055, 'the other channel retains its tone');
  const saved = await p.render({ settings: controls, revision: preview.revision });
  assert.ok(identical(samples(join(p.root, saved.src)), base));
});

test('a take shorter than one model frame is flushed once, including its final sample', media, async t => {
  const p = project(t);
  const input = Float32Array.from({ length: 173 }, (_, i) => 0.1 * Math.sin(0.05 * i));
  p.record(input);
  const controls = { ...settings, denoise: 60 };
  const preview = await p.preview({ settings: controls, to: input.length / rate });
  assert.equal(preview.channels, 1);
  assert.ok(identical(decode(preview.raw), input));
  const wet = decode(preview.wet);
  assert.equal(wet.length, input.length);
  const result = await p.render({ settings: controls, revision: preview.revision });
  const out = samples(join(p.root, result.src));
  assert.equal(out.length, input.length);
  assert.ok(out.every((v, i) => Math.abs(v - (input[i] * 0.4 + wet[i] * 0.6)) < 1e-6));
});

test('a second source stream keeps independent stereo channels through full denoising. Missing and surround streams are refused', media, async t => {
  const p = project(t);
  const src = 'channels.mkv';
  run(['-f', 'lavfi', '-i', 'sine=frequency=450:sample_rate=48000:duration=1',
    '-f', 'lavfi', '-i', 'aevalsrc=0.15*sin(2*PI*250*t)+0.05*sin(2*PI*740*t)|0:s=48000:d=1',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1:d=1',
    '-map', '0:a', '-map', '1:a', '-map', '2:a', '-c:a', 'pcm_f32le', join(p.root, src)]);
  const take = { src, stream: 2, settings: { ...settings, denoise: 100 } };
  const preview = await p.preview(take);
  assert.equal(preview.channels, 2);
  const raw = decode(preview.raw), wet = decode(preview.wet);
  assert.equal(raw.length, 2 * rate);
  assert.equal(wet.length, raw.length);
  assert.ok(wet.every((v, i) => i % 2 === 0 || Math.abs(v) < 1e-7), 'left signal does not leak into the silent right channel');
  assert.ok(wet.some((v, i) => Math.abs(v - raw[i]) > 0.005));
  const saved = await p.render({ ...take, revision: preview.revision });
  const out = samples(join(p.root, saved.src));
  assert.equal(out.length, wet.length);
  const error = out.reduce((max, v, i) => Math.max(max, Math.abs(v - wet[i])), 0);
  assert.ok(error < 1e-7, `maximum sample error ${error}`);
  await assert.rejects(p.preview({ src, stream: 3 }), { status: 415 });
  await assert.rejects(p.preview({ src, stream: 4 }), { status: 422 });
});

test('a stale recording is refused. A client disconnect during a real write leaves neither a partial file nor a finished WAV', media, async t => {
  const p = project(t);
  p.record(Float32Array.from({ length: 3 * rate }, (_, i) => 0.18 * Math.sin(2 * Math.PI * 280 * i / rate)));
  const first = await p.preview({});
  utimesSync(p.path, 1000, 1000);
  await assert.rejects(p.render({ revision: first.revision }), { status: 409 });
  assert.ok(!existsSync(p.repairs));
  const next = await p.preview({});
  let interrupted = false;
  await assert.rejects(p.render({ revision: next.revision, ticket: 'stop', settings: { ...settings, denoise: 80 } },
    (event, response, root) => {
      if (interrupted) return;
      assert.equal(root, p.root);
      assert.equal(event.ticket, 'stop');
      assert.ok(event.seconds > 0 && event.seconds < 3);
      assert.ok(readdirSync(p.repairs).some(name => name.endsWith('.part')));
      interrupted = true;
      response.emit('close');
    }), { status: 499 });
  assert.ok(interrupted);
  assert.deepEqual(readdirSync(p.repairs), []);
});
