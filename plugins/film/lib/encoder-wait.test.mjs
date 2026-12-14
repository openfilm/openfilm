import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encoderWait } from './encoder-wait.mjs';

test('an encoder operation that never settles fails with the hardware fallback error', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const wait = encoderWait(new Promise(() => {}), { timeoutMs: 60_000 });
  const failure = assert.rejects(wait, error => error.code === 'ENCODER_STALLED' && /^ffmpeg: encoder stopped responding for 60 s$/.test(error.message));
  t.mock.timers.tick(60_000);
  await failure;
});

test('successful writes and encoder failures clear their deadlines', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(await encoderWait(Promise.resolve(7)), 7);
  const error = new Error('ffmpeg: driver failed');
  await assert.rejects(encoderWait(Promise.reject(error)), e => e === error);
  t.mock.timers.tick(120_000);
});

test('cancellation interrupts a blocked write or final encoder flush immediately', async () => {
  const stop = new AbortController();
  const wait = encoderWait(new Promise(() => {}), { signal: stop.signal });
  const failure = assert.rejects(wait, /cancelled/);
  stop.abort();
  await failure;
  await assert.rejects(encoderWait(Promise.resolve(), { signal: stop.signal }), /cancelled/);
});

test('an encoder still writing frames out is waited for however long it takes; one that stops is not', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const alive = { at: 0 };
  let failed = null, done = false;
  const flushed = encoderWait(new Promise(() => {}), { timeoutMs: 60_000, alive }).then(() => { done = true; }, (e) => { failed = e; });
  /* a frame out every 10 s for three minutes: x264 at master quality flushing a 4K part of a film in grain */
  for (let s = 10; s <= 180; s += 10) { t.mock.timers.tick(10_000); alive.at = Date.now(); await Promise.resolve(); }
  assert.equal(failed, null, 'working: not stopped');
  assert.equal(done, false);
  t.mock.timers.tick(59_000);
  await Promise.resolve();
  assert.equal(failed, null);
  t.mock.timers.tick(1_000);
  await flushed;
  assert.equal(failed?.code, 'ENCODER_STALLED', 'a minute without a frame: stopped');
});

test('only two consecutive stalls of the same VideoToolbox graph reach the encoder fallback', async () => {
  const { graphFailure, RepeatedEncoderStall } = await import('./encoder-wait.mjs');
  const timeout = () => Object.assign(new Error('ffmpeg: encoder stopped responding for 60 s'), { code: 'ENCODER_STALLED' });
  const first = timeout(), second = timeout(), decoder = new Error('invalid input stream');
  const hardware = ['-c:v', 'h264_videotoolbox'];
  assert.equal(graphFailure(null, first, hardware), first);
  assert.equal(graphFailure(first, decoder, hardware), decoder);
  assert.equal(graphFailure(decoder, second, hardware), second);
  assert.equal(graphFailure(first, second, ['-c:v', 'libx264']), second);
  const exhausted = graphFailure(first, second, hardware);
  assert.ok(exhausted instanceof RepeatedEncoderStall);
  assert.equal(exhausted.code, 'ENCODER_STALLED');
  assert.equal(exhausted.cause, second);
});

test('Windows graph fallback distinguishes NVENC exhaustion, repeated hardware stalls and decoder failure', async () => {
  const { graphFailure, RepeatedEncoderStall } = await import('./encoder-wait.mjs');
  const stall = () => Object.assign(new Error('ffmpeg: encoder stopped responding'), { code: 'ENCODER_STALLED' });
  const busy = new Error('ffmpeg: OpenEncodeSessionEx failed: out of memory (10)');
  const bad = new Error('ffmpeg: decoder unavailable');
  for (const encoder of ['h264_nvenc', 'hevc_qsv', 'h264_amf']) {
    const video = ['-c:v', encoder];
    assert.equal(graphFailure(stall(), bad, video, 'win32'), bad);
    assert.ok(graphFailure(stall(), stall(), video, 'win32') instanceof RepeatedEncoderStall);
    if (encoder.endsWith('_nvenc')) assert.throws(() => graphFailure(null, busy, video, 'win32'), e => e === busy);
    else assert.equal(graphFailure(null, busy, video, 'win32'), busy);
  }
  const next = stall();
  assert.equal(graphFailure(stall(), next, ['-c:v', 'libx264'], 'win32'), next);
  assert.equal(graphFailure(stall(), next, ['-c:v', 'h264_nvenc'], 'linux'), next);
});

test('a corrupt packet in a processor read is a footage error on macOS and Windows; a hardware read may still be retried', async () => {
  const { decodeFailure, FootageDecodeError } = await import('./encoder-wait.mjs');
  const lost = () => new Error('ffmpeg: Error submitting packet to decoder: Invalid data found when processing input');
  for (const platform of ['darwin', 'win32']) {
    const failure = decodeFailure(lost(), ['-i', 'bad.mp4', 'out.mp4'], platform);
    assert.ok(failure instanceof FootageDecodeError, platform);
    assert.equal(failure.code, 'FOOTAGE_DECODE');
    const hardware = lost();
    assert.equal(decodeFailure(hardware, ['-hwaccel', 'd3d11va', '-i', 'bad.mp4', 'out.mp4'], platform), hardware);
  }
  const linux = lost();
  assert.equal(decodeFailure(linux, ['-i', 'bad.mp4', 'out.mp4'], 'linux'), linux);
});

test('Windows stops a graph on a lost packet and allows only the hardware read to be retried',
  { skip: process.platform !== 'win32' }, async t => {
    const { default: child } = await import('node:child_process');
    const { syncBuiltinESMExports } = await import('node:module');
    const { EventEmitter } = await import('node:events');
    const { encodeGraph, FootageDecodeError } = await import('./encoder-wait.mjs');
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    t.mock.method(child, 'spawn', (command, args) => {
      assert.equal(command, 'ffmpeg');
      assert.ok(args.includes('-xerror'));
      const proc = Object.assign(new EventEmitter(), { stderr: new EventEmitter() });
      queueMicrotask(() => {
        proc.stderr.emit('data', args.includes('full.mp4') ? 'No space left on device' : 'Error submitting packet to decoder: Invalid data');
        proc.emit('close', 1);
      });
      return proc;
    });
    syncBuiltinESMExports();
    for (const device of ['cuda', 'd3d11va']) {
      await assert.rejects(encodeGraph(['-hwaccel', device, '-i', 'bad.mp4', 'out.mp4'], {}), e =>
        !(e instanceof FootageDecodeError) && e.message.includes('Error submitting packet'));
    }
    await assert.rejects(encodeGraph(['-i', 'bad.mp4', 'out.mp4'], {}), e =>
      e instanceof FootageDecodeError && e.code === 'FOOTAGE_DECODE');
    await assert.rejects(encodeGraph(['-i', 'full.mp4', 'out.mp4'], {}), e =>
      !(e instanceof FootageDecodeError) && e.message.includes('No space left'));
  });

test('Windows initializes CUDA once for NVENC graphs decoded on D3D11, and only for those graphs',
  { skip: process.platform !== 'win32' }, async t => {
    const { default: child } = await import('node:child_process');
    const { syncBuiltinESMExports } = await import('node:module');
    const { EventEmitter } = await import('node:events');
    const { encodeGraph } = await import('./encoder-wait.mjs');
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    let command;
    t.mock.method(child, 'spawn', (_file, args) => {
      command = args;
      const proc = Object.assign(new EventEmitter(), { stderr: new EventEmitter() });
      queueMicrotask(() => proc.emit('close', 0));
      return proc;
    });
    syncBuiltinESMExports();
    for (const decoder of ['d3d11va', 'cuda', null]) {
      const hw = decoder ? ['-hwaccel', decoder] : [];
      for (const encoder of ['h264_nvenc', 'hevc_nvenc', 'h264_amf', 'libx264']) {
        const args = ['-threads:v', '1', ...hw, '-i', 'a.mp4', ...hw, '-i', 'b.mp4', '-c:v', encoder, 'out.mp4'];
        await encodeGraph(args, {});
        const device = decoder === 'd3d11va' && encoder.endsWith('_nvenc') ? ['-init_hw_device', 'cuda=dedicated'] : [];
        assert.deepEqual(command.slice(command.indexOf('-xerror') + 1), [...device, ...args]);
      }
    }
  });

test('a damaged video sample is terminal only when the Mac software decoder also rejects it', { skip: process.platform !== 'darwin' }, async t => {
  const { mkdtemp, writeFile, chmod, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join, delimiter } = await import('node:path');
  const { encodeGraph, FootageDecodeError } = await import('./encoder-wait.mjs');
  const folder = await mkdtemp(join(tmpdir(), 'openfilm-decode-'));
  const saved = process.env.PATH;
  t.after(async () => { process.env.PATH = saved; await rm(folder, { recursive: true, force: true }); });
  const command = join(folder, 'ffmpeg');
  await writeFile(command, [
    '#!/bin/sh',
    'case " $* " in *" -xerror "*) ;; *) exit 0;; esac',
    'case " $* " in',
    '  *" damaged.mp4 "*) echo "Error submitting packet to decoder: Invalid data found when processing input" >&2; exit 1;;',
    '  *" disk-full.mp4 "*) echo "Error writing trailer: No space left on device" >&2; exit 1;;',
    '  *) exit 0;;',
    'esac',
  ].join('\n'));
  await chmod(command, 0o755);
  process.env.PATH = folder + delimiter + saved;
  await encodeGraph(['-i', 'healthy.mp4', 'out.mp4'], {});
  await assert.rejects(encodeGraph(['-hwaccel', 'videotoolbox', '-i', 'damaged.mp4', 'out.mp4'], {}), e =>
    e instanceof Error && !(e instanceof FootageDecodeError) && e.message.includes('Error submitting packet to decoder'));
  await assert.rejects(encodeGraph(['-i', 'damaged.mp4', 'out.mp4'], {}), FootageDecodeError);
  await assert.rejects(encodeGraph(['-i', 'disk-full.mp4', 'out.mp4'], {}), e =>
    e instanceof Error && !(e instanceof FootageDecodeError) && e.message.includes('No space left'));
});

test('two consecutive stalls on the ordinary Mac HEVC graph skip another try on that encoder', async () => {
  const { graphFailure, RepeatedEncoderStall } = await import('./encoder-wait.mjs');
  const { appleSoftwareHevc10, hardwareOptions } = await import('openfilm/kernel/encoders');
  const stall = () => Object.assign(new Error('ffmpeg: encoder stopped responding for 60 s'), { code: 'ENCODER_STALLED' });
  const first = stall(), second = stall();
  const chip = 'hevc_videotoolbox';
  const high = hardwareOptions(chip, 2e6, { quality: 'high' });
  for (const video of [high, hardwareOptions(chip, 2e6, { quality: 'standard' }), hardwareOptions(chip, 2e6)]) {
    const failure = graphFailure(first, second, video, 'darwin');
    assert.ok(failure instanceof RepeatedEncoderStall);
    assert.equal(failure.code, 'ENCODER_STALLED');
    assert.equal(failure.cause, second);
    assert.match(failure.message, /^ffmpeg: /);
  }
  for (const other of [null, new Error('cancelled'), new Error('ffmpeg: corrupt packet'), new Error('ffmpeg: no space left')]) {
    assert.equal(graphFailure(other, second, high, 'darwin'), second);
    assert.equal(graphFailure(first, other, high, 'darwin'), other);
  }
  for (const video of [appleSoftwareHevc10, hardwareOptions(chip, 2e6, { quality: 'master' }),
    ...['-alpha_quality', '-require_hw', '-allow_sw', '-require_sw'].map(option => [...high, option, '1']),
    ['-c:v', 'libx265'], ['-c:v', 'hevc_nvenc'], ['-c:v', 'libvpx-vp9'], []]) {
    assert.equal(graphFailure(first, second, video, 'darwin'), second);
  }
  for (const platform of ['linux', 'win32']) assert.equal(graphFailure(first, second, high, platform), second);
});
