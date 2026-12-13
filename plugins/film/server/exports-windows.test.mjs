import { test } from 'node:test';
import assert from 'node:assert/strict';
import child from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createExports } from './exports.mjs';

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
    const probes = [], attempts = [];
    // Leave the queue, IPC result handling, temporary files and publication intact.
    t.mock.method(child, 'execFile', (command, args, options, done) => {
      if (command !== 'ffmpeg') return original(command, args, options, done);
      if (args.includes('-encoders')) {
        const names = ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf'];
        queueMicrotask(() => done(null, names.map(name => ' V..... ' + name).join('\n')));
      } else {
        const name = args[args.indexOf('-c:v') + 1];
        probes.push(name);
        queueMicrotask(() => done(name === 'h264_qsv' ? new Error('Error creating a MFX session: -9') : null, '', ''));
      }
      return new EventEmitter();
    });
    let failures = [];
    t.mock.method(child, 'spawn', (command, args, options) => {
      if (!args[0]?.endsWith('render-worker.mjs')) return spawn(command, args, options);
      const worker = new EventEmitter();
      worker.send = ({ opts }) => queueMicrotask(() => {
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
    const first = await submit();
    assert.equal(first.status, 'done', first.error);
    assert.equal(first.encoder, 'h264_amf');
    assert.equal(readFileSync(first.out, 'utf8'), 'complete');
    assert.deepEqual(probes, ['h264_nvenc', 'h264_qsv', 'h264_amf']);
    assert.deepEqual(attempts.splice(0), ['h264_nvenc', 'h264_amf']);
    assert.equal((await submit()).encoder, 'h264_nvenc');
    assert.equal((await submit(false)).encoder, 'libx264');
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
  });
