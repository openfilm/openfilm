import { test } from 'node:test';
import assert from 'node:assert/strict';
import child from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from './film-doc.mjs';
import { render } from './render.mjs';

test('Windows begins encoder and decoder checks for a frozen film before launching Chromium',
  { skip: process.platform !== 'win32', timeout: 10000 }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'film-start-'));
    const angle = process.env.OPENFILM_ANGLE;
    process.env.OPENFILM_ANGLE = 'swiftshader';
    t.after(() => {
      if (angle == null) delete process.env.OPENFILM_ANGLE;
      else process.env.OPENFILM_ANGLE = angle;
      t.mock.restoreAll();
      syncBuiltinESMExports();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    });
    const events = [];
    t.mock.method(chromium, 'launch', async () => {
      events.push('browser');
      throw new Error('stopped at browser launch');
    });
    t.mock.method(child, 'execFile', (exe, args, options, done) => {
      assert.equal(exe, 'ffmpeg');
      if (args.includes('-encoders')) {
        events.push('encoders');
        queueMicrotask(() => done(null, ' V..... h264_nvenc\n V..... hevc_qsv'));
      } else if (args.includes('-hwaccels')) {
        events.push('decoders');
        queueMicrotask(() => done(null, 'Hardware acceleration methods:\n'));
      } else {
        events.push([args[args.indexOf('-c:v') + 1], args[args.indexOf('-i') + 1].split(/=|:/)[2]]);
        queueMicrotask(() => done(null, '', ''));
      }
      return new EventEmitter();
    });
    syncBuiltinESMExports();
    const film = filmHtml({ stage: { w: 2560, h: 1440 }, tracks: [{ clips: [{ id: 'v', src: 'scene.mp4', time: [0, 3] }] }] });
    writeFileSync(join(dir, 'film.html'), film);
    const inspect = async options => {
      await assert.rejects(render([dir], options), /stopped at browser launch/);
      return events.splice(0);
    };
    for (const options of [{ hardware: false }, { format: {} }, { out: join(dir, 'film.mov') }]) {
      assert.deepEqual(await inspect({ ...options, compose: false }), ['browser']);
    }
    assert.deepEqual(await inspect({ hardware: false }), ['decoders', 'browser']);
    assert.deepEqual(await inspect({ scale: 2 }), ['encoders', ['hevc_qsv', '5120x2880'], 'browser']);
    assert.deepEqual(await inspect({ scale: 2 }), ['browser'], 'the same delivery reuses the validated driver');
  });
