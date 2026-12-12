import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { hevcMasterDepth, softwareHevc10ForJob } from './exports.mjs';

test('the delivered HEVC master uses the probed pixel format and cancels a stalled metadata reader', { timeout: 10000, skip: process.platform === 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'of-hevc-master-probe-'));
  const program = join(root, 'ffprobe');
  const path = process.env.PATH;
  const ready = join(root, 'ready');
  try {
    await writeFile(program, '#!' + process.execPath + '\n' +
      "const fs = require('node:fs'); const name = process.argv.at(-1);\n" +
      "if (!process.argv.includes('v:0') || !process.argv.includes('stream=codec_name,pix_fmt')) process.exit(1);\n" +
      "if (name === 'fail') process.exit(1);\n" +
      "if (name === 'stall') { fs.writeFileSync(" + JSON.stringify(ready) + ", String(process.pid)); setInterval(() => {}, 1000); }\n" +
      "else console.log(JSON.stringify({streams: [{codec_name: 'hevc', profile: 'Main 10', pix_fmt: name}]}));\n");
    await chmod(program, 0o755);
    process.env.PATH = root + ':' + path;
    for (const [format, expected] of [['yuv420p', 8], ['yuv420p10le', 10], ['yuv444p12le', 12], ['unknown', null], ['fail', null]]) {
      assert.equal(await hevcMasterDepth(format, new AbortController().signal), expected);
    }
    const stop = new AbortController();
    const reading = hevcMasterDepth('stall', stop.signal);
    let pid;
    for (let i = 0; i < 120 && !pid; i++) {
      pid = await readFile(ready, 'utf8').then(Number, () => 0);
      if (!pid) await wait(10);
    }
    assert.ok(pid);
    stop.abort();
    await assert.rejects(reading, { name: 'AbortError' });
    for (let i = 0; i < 120; i++) {
      try { process.kill(pid, 0); } catch { break; }
      await wait(10);
    }
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  } finally {
    if (path == null) delete process.env.PATH;
    else process.env.PATH = path;
    await rm(root, { recursive: true, force: true });
  }
});

test('cancelling a job releases its wait on the initial software probe while a second job retains the result', { timeout: 7000, skip: process.platform !== 'darwin' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'of-hevc-capability-'));
  const ready = join(root, 'ready'), release = join(root, 'release'), program = join(root, 'ffmpeg');
  const path = process.env.PATH;
  try {
    await writeFile(program, '#!' + process.execPath + '\n' +
      "const fs = require('node:fs'); fs.appendFileSync(" + JSON.stringify(ready) + ", 'probe\\n');\n" +
      "const timer = setInterval(() => { if (fs.existsSync(" + JSON.stringify(release) + ")) { clearInterval(timer); console.log('Supported pixel formats: yuv420p10le'); } }, 20);\n");
    await chmod(program, 0o755);
    process.env.PATH = root + ':' + path;
    const first = new AbortController(), second = new AbortController(), have = new Set(['hevc_videotoolbox', 'libx265']);
    const stopped = softwareHevc10ForJob(have, first.signal), retained = softwareHevc10ForJob(have, second.signal);
    for (let i = 0; i < 120 && !await readFile(ready).then(() => true, () => false); i++) await wait(10);
    assert.equal(await readFile(ready, 'utf8'), 'probe\n');
    first.abort();
    await assert.rejects(stopped, { name: 'AbortError' });
    await writeFile(release, '');
    assert.equal(await retained, false);
    assert.equal(await readFile(ready, 'utf8'), 'probe\n');
  } finally {
    await writeFile(release, '');
    if (path == null) delete process.env.PATH; else process.env.PATH = path;
    await rm(root, { recursive: true, force: true });
  }
});
