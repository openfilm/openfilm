import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { gradeDecoder, gradeSource } from './seekable-grade.mjs';
import { gradeFilter, gradedCopies } from './seekable.mjs';

const stream = { width: 3840, height: 2160, codec_name: 'hevc', pix_fmt: 'yuv420p10le', duration: '120.0', field_order: 'progressive' };
const rgb = 'scale=in_color_matrix=auto,format=gbrp16le';
const frames = ['#tb 0: 1/24000', '#dimensions 0: 3840x2160',
  ...Array.from({ length: 8 }, (_, i) => `0, ${i * 1001}, ${i * 1001}, 1001, 49766400, ${String(i).repeat(32)}`)].join('\n');

test('master grades probe long progressive UHD sources and retain 10-bit samples before all LUTs', () => {
  assert.equal(gradeSource(stream).pixel, 'p010le');
  assert.equal(gradeSource({ ...stream, codec_name: 'h264', pix_fmt: 'yuv420p' }).pixel, 'nv12');
  assert.equal(gradeSource({ ...stream, side_data_list: [{ side_data_type: 'Mastering display metadata' }] }).pixel, 'p010le');
  for (const changed of [{ width: 1920, height: 1080 }, { codec_name: 'h264' }, { width: 3839 }, { duration: 'N/A' },
    { pix_fmt: 'yuva420p' }, { pix_fmt: 'yuv422p10le' }, { field_order: 'tt' },
    ...['Frame Cropping', 'Display Matrix', 'DOVI configuration record'].map(side_data_type => ({ side_data_list: [{ side_data_type }] }))]) {
    assert.equal(gradeSource({ ...stream, ...changed }), undefined);
  }
  const filter = gradeFilter({ matrix: 'auto', luts: [{ name: 'hdr.cube' }, { name: 'look.cube', oneD: true }] }, 'yuv420p');
  assert.ok(filter.startsWith(rgb + ',lut3d=file=hdr.cube:interp=tetrahedral,lut1d=file=look.cube,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,'));
});

test('one hardware trial per source checks all RGB48 hashes, frame times and cost, with a bounded fallback', async t => {
  let reply = frames, cost = 'bench: utime=0.08s stime=0.03s rtime=0.20s';
  const calls = [];
  const run = t.mock.method(childProcess, 'execFile', (name, args, options, done) => {
    const hardware = args.includes('-hwaccel_output_format');
    calls.push({ name, args, options });
    if (hardware && reply instanceof Error) done(reply);
    else done(null, hardware ? reply : frames, hardware ? cost : 'bench: utime=0.30s stime=0.10s rtime=0.30s');
  });
  syncBuiltinESMExports();
  t.after(() => { run.mock.restore(); syncBuiltinESMExports(); });
  const choose = (source, device = 'cuda', range = { from: 10, to: 52 }, signal) =>
    gradeDecoder('camera.mov', source, range, 24, rgb, async () => ['-hwaccel', device], signal);
  const source = gradeSource(stream);
  assert.equal(await choose(source, 'cuda', { from: 0, to: 2 }), null);
  assert.equal(await choose(source, 'cuda', null, AbortSignal.abort()), null);
  assert.equal(await choose(gradeSource(stream), 'unsupported'), null);
  assert.equal(calls.length, 0);
  const [a, b] = await Promise.all([choose(source), choose(source)]);
  assert.equal(a, b);
  assert.deepEqual(a, { input: ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'], download: 'hwdownload,format=p010le' });
  assert.equal(calls.length, 2);
  for (const { name, args, options } of calls) {
    assert.equal(name, 'ffmpeg');
    assert.ok(options.timeout > 0 && options.timeout < 5000);
    assert.equal(args[args.indexOf('-ss') + 1], '10');
    assert.equal(args[args.indexOf('-vf') + 1], args.includes('cuda') ? a.download + ',' + rgb : rgb);
    assert.ok(args.includes('passthrough') && args.includes('demux') && args.includes('framehash'));
  }
  for (reply of [frames.replace('1/24000', '1/24001'), frames.replace('1001, 1001', '1001, 1002'),
    frames.replace('11111111', '11111112'), frames.replace(/[a-f\d]{32}/g, '0'.repeat(32)),
    frames.split('\n').slice(0, -1).join('\n'), '', new Error('timeout')]) {
    assert.equal(await choose(gradeSource(stream)), null);
  }
  reply = frames;
  for (cost of ['', 'bench: utime=0.10s stime=0.03s rtime=0.80s', 'bench: utime=0.30s stime=0.10s rtime=0.30s']) {
    assert.equal(await choose(gradeSource(stream)), null);
  }
  cost = 'bench: utime=0.16s stime=0.06s rtime=0.30s';
  assert.equal((await choose(gradeSource(stream), 'd3d11va')).input.at(-1), 'd3d11');
  assert.equal((await choose(gradeSource(stream), 'videotoolbox')).input.at(-1), 'videotoolbox_vld');
});

test('a failed master hardware decode retries the original HDR grade and never publishes the broken part', {
  skip: !['win32', 'darwin'].includes(process.platform), timeout: 5000,
}, async t => {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'of-grade-hw-'));
  const file = join(root, 'clip.mov'), lut = join(root, 'look.cube');
  fs.writeFileSync(file, 'video');
  fs.writeFileSync(lut, 'LUT_1D_SIZE 2\n0 0 0\n1 1 0.5\n');
  const reads = t.mock.method(fs, 'readFileSync');
  const memory = t.mock.method(os, 'freemem', () => 12 * 2 ** 30);
  const probes = t.mock.method(childProcess, 'execFile', (name, args, options, done) => {
    if (name === 'ffprobe') done(null, JSON.stringify({ streams: [{ ...stream, avg_frame_rate: '30/1',
      color_space: 'bt2020nc', color_transfer: 'arib-std-b67' }] }));
    else if (args.includes('-hwaccels')) done(null, 'Devices:\ncuda\nvideotoolbox\n');
    else if (args.includes('lavfi')) done(null, Buffer.from('sample'));
    else done(null, frames, 'bench: utime=0.30s stime=0.10s rtime=' + (args.includes('-hwaccel') ? '0.2s' : '0.4s'));
  });
  const attempts = [];
  const run = t.mock.method(childProcess, 'spawn', (_name, args) => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    setImmediate(() => {
      if (args.includes('md5')) {
        child.stdout.end('MD5=ok');
        child.emit('close', 0);
        return;
      }
      const hardware = args.includes('-hwaccel');
      attempts.push(args);
      fs.writeFileSync(args.at(-1), hardware ? 'broken' : 'original');
      child.stdout.end('frame=34\n');
      child.emit('close', hardware ? 1 : 0);
    });
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => {
    for (const mock of [run, probes, reads, memory]) mock.mock.restore();
    syncBuiltinESMExports();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const cut = from => ({ file, luts: [lut], range: { from, to: from + 30 } });
  const made = await gradedCopies([cut(1)], root, { fine: true });
  assert.equal(made.size, 1);
  assert.equal(fs.readFileSync([...made.values()][0], 'utf8'), 'original');
  assert.equal(attempts.length, 2);
  const [gpu, cpu] = attempts;
  const filter = args => args[args.indexOf('-vf') + 1];
  assert.equal(gpu.at(-1), cpu.at(-1));
  assert.ok(gpu.includes('-xerror') && gpu.includes('libx264') && cpu.includes('libx264') && !cpu.includes('-hwaccel'));
  assert.equal(filter(gpu), 'hwdownload,format=p010le,' + filter(cpu));
  assert.match(filter(cpu), /format=gbrp16le,lut3d=file=hdr-hlg-\w+\.cube:interp=tetrahedral,lut1d=file=lut-/);
  const low = await gradedCopies([cut(40)], root, { fine: true, commit: 3 * 2 ** 30 });
  assert.equal(low.size, 1);
  assert.equal(attempts.length, 3);
  assert.deepEqual(filter(attempts[2]), filter(cpu));
  assert.equal(probes.mock.calls.filter(c => c.arguments[1].includes('framehash')).length, 2);
  assert.equal(reads.mock.calls.filter(c => String(c.arguments[0]).endsWith('/hdr-hlg-sdr.cube')).length, 1);
});
