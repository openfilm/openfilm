import { test } from 'node:test';
import assert from 'node:assert/strict';
import child from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createExports, exportCapabilities } from './exports.mjs';

const apple = process.platform === 'darwin' && process.arch === 'arm64';
const strict = { kind: 'video', encoderMode: 'apple-only' };

test('invalid encoder requests fail before queueing', () => {
  const start = options => createExports().start({}, { ...strict, ...options });
  assert.throws(() => start({ encoderMode: 'gpu' }), /encoderMode/);
  assert.throws(() => start({ hardware: false }), /conflicts/);
  assert.throws(() => start({ codec: 'vp9' }), /H.264 or HEVC/);
  assert.throws(() => start({ bitrate: 3e6, maxrate: 4e6 }), /maxrate/);
  assert.throws(() => start({ cover: 'covers/first' }), /cover/);
  assert.throws(() => start({ codec: 'hevc_alpha', encoderMode: 'software' }), /alpha/);
  if (!apple) assert.throws(() => start({}), /Apple silicon/);
});

test('Apple hardware-only delivery fails closed before and during encoding', { skip: !apple, timeout: 15000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'film-apple-'));
  const previous = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    if (previous == null) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });
  const folder = join(home, 'output');
  mkdirSync(folder);
  const project = { id: 'apple', name: 'test', path: home };
  writeFileSync(join(home, 'film.html'), '<meta name="viewport" content="width=640, height=360"><section></section>');
  const original = child.execFile, spawn = child.spawn;
  const probes = [], attempts = [], workers = [], discarded = [];
  let pauseProbe, dispatches = 0;
  let unavailable = true, fault = '';
  t.mock.method(child, 'execFile', (command, args, options, done) => {
    if (command !== 'ffmpeg') return original(command, args, options, done);
    if (args.includes('-encoders')) {
      const names = ['libx264', 'libx265', 'h264_videotoolbox', 'hevc_videotoolbox'];
      queueMicrotask(() => done(null, names.map(n => ' V..... ' + n).join('\n')));
    } else {
      probes.push(args);
      const finish = () => done(unavailable ? new Error('cannot create compression session') : null, '', '');
      if (pauseProbe) pauseProbe.resolve(finish);
      else queueMicrotask(finish);
    }
    return new EventEmitter();
  });
  t.mock.method(child, 'spawn', (command, args, options) => {
    if (!args[0]?.endsWith('render-worker.mjs')) return spawn(command, args, options);
    const worker = new EventEmitter();
    assert.equal(args.length, 1, 'only the worker module is passed at launch');
    workers.push(worker);
    worker.connected = true;
    worker.kill = signal => {
      discarded.push([workers.indexOf(worker), signal]);
      worker.connected = false;
      worker.emit('close', null, signal);
    };
    worker.send = ({ opts }) => {
      dispatches++;
      queueMicrotask(() => {
        attempts.push(opts);
        const encoder = opts.format.video[1];
        if (fault === 'switch') worker.emit('message', { type: 'encoder', encoder: 'libx264' });
        worker.emit('message', { type: 'encoder', encoder });
        worker.emit('message', { type: 'kept', frames: 30 });
        writeFileSync(opts.out, 'mock');
        if (fault === 'stall') worker.emit('message', { type: 'failed', error: 'ffmpeg: stalled', code: 'ENCODER_STALLED' });
        else worker.emit('message', { type: 'done', result: { encoder: fault === 'wrong-result' ? 'libx264' : encoder } });
        worker.emit('exit', 0);
      });
    };
    return worker;
  });
  syncBuiltinESMExports();
  const submit = options => new Promise(resolve => {
    const queue = createExports({ onChange: job => { if (job.finishedAt) resolve(job); } });
    queue.start(project, { ...strict, ...options }, { folder });
  });
  assert.equal((await exportCapabilities()).appleHardwareOnly, false);
  pauseProbe = Promise.withResolvers();
  const pending = submit({ codec: 'hevc' });
  const finishFailure = await pauseProbe.promise;
  assert.equal(workers.length, 1, 'the idle worker loads before the trial returns');
  assert.equal(dispatches, 0);
  finishFailure();
  pauseProbe = undefined;
  const failed = await pending;
  assert.deepEqual(discarded, [[0, 'SIGKILL']]);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /hevc_videotoolbox unavailable/);
  assert.equal(dispatches, 0);
  unavailable = false;
  assert.equal((await exportCapabilities()).appleHardwareOnly, true);
  // A cancelled job must release its idle worker immediately, even if the probe
  // eventually succeeds. It must never dispatch the cancelled project.
  pauseProbe = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const queue = createExports({ onChange: job => { if (job.finishedAt) stopped.resolve(job); } });
  const queued = queue.start(project, strict, { folder });
  const finishCancelled = await pauseProbe.promise;
  assert.equal(workers.length, 2);
  queue.cancel(queued.id);
  assert.deepEqual(discarded.at(-1), [1, 'SIGKILL']);
  finishCancelled();
  pauseProbe = undefined;
  assert.equal((await stopped.promise).status, 'cancelled');
  assert.equal(dispatches, 0);
  fault = 'stall';
  const stalled = await submit({ codec: 'hevc', quality: 'master' });
  assert.equal(stalled.status, 'failed');
  assert.match(stalled.error, /Software fallback disabled/);
  assert.deepEqual(stalled.outputs, []);
  assert.equal(attempts.length, 1);
  assert.equal(workers.length, 3, 'the prepared worker handles the job without a second launch');
  assert.equal(discarded.length, 2, 'a dispatched worker is no longer idle');
  const master = attempts[0];
  assert.equal(master.keepsChange, undefined);
  assert.match(master.format.pix, /p010le/);
  assert.ok(master.format.video.includes('main10'));
  const beforeSameSettings = probes.length;
  fault = 'switch';
  assert.match((await submit({})).error, /did not confirm/);
  fault = 'wrong-result';
  assert.match((await submit({})).error, /did not confirm/);
  assert.equal(attempts.length, 3);
  assert.equal(probes.length, beforeSameSettings + 2, 'identical settings still require independent trials');
  fault = '';
  // Losing the idle process must not bypass a fresh trial or start a second encode.
  const before = workers.length;
  pauseProbe = Promise.withResolvers();
  const delivery = submit({ bitrate: 3e6, fps: 25 });
  const finishSuccess = await pauseProbe.promise;
  assert.equal(workers.length, before + 1);
  assert.equal(dispatches, 3);
  workers.at(-1).emit('close', 1);
  finishSuccess();
  pauseProbe = undefined;
  const target = await delivery;
  assert.equal(workers.length, before + 2);
  assert.equal(attempts.length, 4);
  assert.ok(probes.at(-1).some(arg => arg.includes('rate=25,')));
  assert.equal(target.status, 'done', target.error);
  assert.equal(target.encoder, 'h264_videotoolbox');
  assert.match(target.encoderReason, /Average bitrate/);
  const video = attempts.at(-1).format.video;
  assert.equal(video[video.indexOf('-b:v') + 1], '3000k');
  for (const flag of ['-maxrate', '-bufsize', '-q:v']) assert.ok(!video.includes(flag));
  for (const args of [...probes, ...attempts.map(a => a.format.video)]) {
    assert.match(args[args.indexOf('-c:v') + 1], /^(h264|hevc)_videotoolbox$/);
    for (const flag of ['-allow_sw', '-require_sw']) assert.equal(args[args.indexOf(flag) + 1], '0');
  }
  assert.equal((await submit({ encoderMode: 'software', hardware: true, codec: 'hevc' })).encoder, 'libx265');
  assert.equal(attempts.at(-1).hardware, false);
  assert.equal((await submit({ encoderMode: undefined, hardware: false })).encoder, 'libx264');
  const implicit = await submit({ encoderMode: undefined, bitrate: 3e6 });
  const auto = await submit({ encoderMode: 'auto', bitrate: 3e6 });
  assert.equal(auto.encoder, 'libx264');
  assert.equal(implicit.encoder, auto.encoder);
  assert.equal(implicit.encoderReason, auto.encoderReason);
  assert.match(auto.encoderReason, /constrained bitrate/);
});
