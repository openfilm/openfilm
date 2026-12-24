import { test } from 'node:test';
import assert from 'node:assert/strict';
import child from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beginHeadlessInstallation } from 'openfilm/browser';
import { createExports, exportCapabilities } from './exports.mjs';

test('Windows retries a busy NVENC job on another device, leaves NVENC available and respects the CPU choice',
  { skip: process.platform !== 'win32', timeout: 15000 }, async t => {
    const home = mkdtempSync(join(tmpdir(), 'film-win-hardware-'));
    const previous = process.env.OPENFILM_HOME;
    process.env.OPENFILM_HOME = home;
    t.after(() => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      if (previous == null) delete process.env.OPENFILM_HOME;
      else process.env.OPENFILM_HOME = previous;
      rmSync(home, { recursive: true, force: true, maxRetries: 3 });
    });
    const folder = join(home, 'output');
    mkdirSync(folder);
    const project = { id: 'device', name: 'test', path: home };
    writeFileSync(join(home, 'film.html'), '<meta name="viewport" content="width=640, height=360"><section></section>');
    const original = child.execFile, spawn = child.spawn;
    const probes = [], attempts = [], starts = [];
    const probed = Promise.withResolvers();
    // Leave the queue, IPC result handling, temporary files and publication intact.
    t.mock.method(child, 'execFile', (command, args, options, done) => {
      if (command !== 'ffmpeg') return original(command, args, options, done);
      if (args.includes('-encoders')) {
        const names = ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf',
          'libx265', 'hevc_nvenc', 'hevc_qsv', 'hevc_amf', 'hevc_mf'];
        queueMicrotask(() => done(null, names.map(name => ' V..... ' + name).join('\n')));
      } else {
        const name = args[args.indexOf('-c:v') + 1];
        probes.push(name);
        probed.resolve();
        const failure = name === 'h264_qsv' ? new Error('Error creating a MFX session: -9')
          : name === 'hevc_nvenc' ? new Error('Cannot load nvcuda.dll') : null;
        queueMicrotask(() => done(failure, '', ''));
      }
      return new EventEmitter();
    });
    let failures = [], unavailable = false;
    t.mock.method(child, 'spawn', (command, args, options) => {
      if (!args[0]?.endsWith('render-worker.mjs')) return spawn(command, args, options);
      starts.push(probes.length);
      const worker = new EventEmitter();
      worker.connected = true;
      if (unavailable) {
        unavailable = false;
        queueMicrotask(() => {
          worker.connected = false;
          worker.exitCode = -2;
          worker.emit('error', new Error('spawn failed'));
          worker.emit('close', -2);
        });
        return worker;
      }
      worker.send = ({ opts }) => queueMicrotask(() => {
        assert.ok(!('prepared' in opts));
        const video = opts.format.video;
        attempts.push(video[video.indexOf('-c:v') + 1]);
        const error = failures.shift();
        if (error) worker.emit('message', { type: 'failed', ...(typeof error === 'string' ? { error } : error) });
        else {
          writeFileSync(opts.out, 'complete');
          worker.emit('message', { type: 'done', result: {} });
        }
        worker.emit('close', error ? 1 : 0);
      });
      return worker;
    });
    syncBuiltinESMExports();
    const submit = (hardware = true) => new Promise(resolve => {
      const queue = createExports({ onChange: j => { if (j.finishedAt) resolve(j); } });
      queue.start(project, { kind: 'video', codec: 'h264', quality: 'high', hardware }, { folder });
    });
    const busy = 'ffmpeg: OpenEncodeSessionEx failed: out of memory (10)';
    failures = [busy];
    const ready = beginHeadlessInstallation();
    const submitted = submit();
    try {
      await probed.promise;
      assert.deepEqual(starts, [0], 'the renderer and encoder start while Chromium is still loading');
      assert.deepEqual(attempts, [], 'no job was sent before the shell was ready');
    } finally { ready(null); }
    const first = await submitted;
    assert.equal(first.status, 'done', first.error);
    assert.equal(first.encoder, 'h264_amf');
    assert.equal(readFileSync(first.out, 'utf8'), 'complete');
    assert.deepEqual(probes, ['h264_nvenc', 'h264_qsv', 'h264_amf']);
    assert.deepEqual(starts.splice(0), [0, 3], 'load during probing and start a fresh worker on retry');
    assert.deepEqual(attempts.splice(0), ['h264_nvenc', 'h264_amf']);
    unavailable = true;
    assert.equal((await submit()).encoder, 'h264_nvenc');
    assert.equal(starts.splice(0).length, 2, 'an unavailable idle worker leaves the regular launch available');
    assert.equal((await submit(false)).encoder, 'libx264');
    assert.equal(starts.splice(0).length, 1);
    assert.deepEqual(attempts.splice(0), ['h264_nvenc', 'libx264']);
    failures = [busy, 'ffmpeg: secondary encoder failed'];
    assert.equal((await submit()).encoder, 'libx264');
    assert.deepEqual(attempts.splice(0), ['h264_nvenc', 'h264_amf', 'libx264']);
    failures = [{ error: 'ffmpeg: Error submitting packet to decoder', code: 'FOOTAGE_DECODE' }];
    const damaged = await submit();
    assert.equal(damaged.status, 'failed');
    assert.match(damaged.error, /submitting packet to decoder/);
    assert.deepEqual(attempts.splice(0), ['h264_nvenc']);
    failures = ['ffmpeg: No space left on device'];
    assert.equal((await submit()).diskFull, true);
    assert.deepEqual(attempts, ['h264_nvenc']);
    if (process.arch === 'x64') {
      const exists = fs.existsSync;
      t.mock.method(fs, 'existsSync', file => String(file).endsWith('openfilm-grade.exe') || exists(file));
      syncBuiltinESMExports();
      const caps = await exportCapabilities();
      assert.equal(caps.hevc, true, 'standard HEVC still has the software encoder');
      assert.equal(caps.hevcHlg, false);
      assert.deepEqual(probes.filter(name => name.startsWith('hevc_')), ['hevc_nvenc']);
    }
  });

test('Windows releases an idle video worker on installer failure or cancellation without dispatching project data',
  { skip: process.platform !== 'win32', timeout: 10000 }, async t => {
    const home = mkdtempSync(join(tmpdir(), 'film-win-install-'));
    const previous = process.env.OPENFILM_HOME;
    process.env.OPENFILM_HOME = home;
    t.after(() => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      if (previous == null) delete process.env.OPENFILM_HOME;
      else process.env.OPENFILM_HOME = previous;
      rmSync(home, { recursive: true, force: true, maxRetries: 3 });
    });
    const project = { id: 'gate', name: 'test', path: home };
    const folder = join(home, 'output');
    mkdirSync(folder);
    writeFileSync(join(home, 'film.html'), '<meta name="viewport" content="width=640, height=360"><section></section>');
    const original = child.execFile, spawn = child.spawn;
    t.mock.method(child, 'execFile', (command, args, options, done) => {
      if (command !== 'ffmpeg') return original(command, args, options, done);
      queueMicrotask(() => done(null, ' V..... libx264', ''));
      return new EventEmitter();
    });
    let started;
    const killed = [];
    t.mock.method(child, 'spawn', (command, args, options) => {
      if (!args[0]?.endsWith('render-worker.mjs')) return spawn(command, args, options);
      const worker = Object.assign(new EventEmitter(), {
        connected: true,
        send: () => assert.fail('a waiting worker was sent the film'),
        kill(signal) { killed.push(signal); worker.emit('close', null, signal); },
      });
      started.resolve();
      return worker;
    });
    syncBuiltinESMExports();
    for (const cancel of [false, true]) {
      const finish = beginHeadlessInstallation();
      try {
        started = Promise.withResolvers();
        const ended = Promise.withResolvers();
        const queue = createExports({ onChange: job => { if (job.finishedAt) ended.resolve(job); } });
        const job = queue.start(project, { kind: 'video', codec: 'hevc' }, { folder });
        await started.promise;
        if (cancel) queue.cancel(job.id);
        else finish('installer unavailable');
        const result = await ended.promise;
        assert.equal(result.status, cancel ? 'cancelled' : 'failed');
        if (!cancel) assert.match(result.error, /Chromium: installer unavailable/);
        assert.deepEqual(result.outputs, []);
        assert.deepEqual(killed.splice(0), ['SIGKILL']);
      } finally { finish(null); }
    }
    for (const ask of [{ hardware: false }, { burnSubtitles: true }, { quality: 'master' }, { codec: 'vp9' }]) {
      const finish = beginHeadlessInstallation();
      try {
        const ended = Promise.withResolvers();
        const queue = createExports({
          waitForFfmpeg: async () => { setImmediate(() => finish('installer unavailable')); },
          onChange: job => { if (job.finishedAt) ended.resolve(job); },
        });
        queue.start(project, { kind: 'video', ...ask }, { folder });
        const result = await ended.promise;
        assert.equal(result.status, 'failed');
        assert.match(result.error, /Chromium: installer unavailable/);
        assert.deepEqual(killed, [], 'no speculative worker for ' + JSON.stringify(ask));
      } finally { finish(null); }
    }
  });
