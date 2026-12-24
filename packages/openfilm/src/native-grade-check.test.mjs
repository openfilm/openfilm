import assert from 'node:assert/strict';
import { test } from 'node:test';
import childProcess from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gradeWindow, nativeGradePlan, verifyNativeGrade } from './native-grade-check.mjs';
import { gradeFilter } from './seekable.mjs';
import { runGrade } from './native-grade.mjs';

const entries = Array.from({length: 8}, (_, n) => [1, 2, 4].map(k => +(!!(k & n))));
const cube = ['# generated', 'TITLE "OpenFilm"', 'LUT_3D_SIZE 2', 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1',
  ...entries.map(row => row.join(' ')), ''].join('\r\n');
const look = { name: 'look.cube', oneD: false };
const need = { w: 320, h: 180, fps: 24, alpha: false, matrix: 'auto', luts: [look] };

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'film native grade '));
  t.after(() => rm(folder, { force: true, recursive: true, maxRetries: 4 }));
  await writeFile(join(folder, look.name), cube);
  return folder;
}

function facts() {
  return {
    streams: [{ codec_name: 'hevc', codec_tag_string: 'hvc1', pix_fmt: 'yuv420p10le', profile: 'Main 10',
      color_range: 'tv', color_space: 'bt2020nc', color_primaries: 'bt2020', color_transfer: 'arib-std-b67',
      sample_aspect_ratio: '1:1', field_order: 'progressive', width: 320, height: 180,
      start_pts: 0, time_base: '1/24000', avg_frame_rate: '24/1', r_frame_rate: '24/1', nb_frames: '48', duration_ts: 48000 }],
    format: { format_name: 'mov,mp4', start_time: '0.000000' },
    packets: Array.from({length: 48}, (_, i) => ({ pts: 1000 * i, dts: 1000 * (i - 2), duration: 1000,
      pos: String(i * 7), size: '7', flags: i % 6 ? '___' : 'K__' })),
  };
}

function mockTools(t, probe, stats) {
  const mock = t.mock.method(childProcess, 'execFile', (tool, args, options, done) => {
    assert.ok(options.windowsHide && options.timeout > 0 && options.maxBuffer);
    if (tool === 'ffprobe') done(null, JSON.stringify(probe), '');
    else done(null, stats(), '');
  });
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  return mock;
}

test('native grade packs red-fastest float4 tables in order and declines unrepresentable LUTs', async t => {
  const folder = await fixture(t);
  const input = join(folder,'clip.mp4');
  await writeFile(input, 'first');
  const tools = mockTools(t, facts());
  const plan = (opts = {}) => nativeGradePlan(input, { ...need, hdr: 'hlg', ...opts }, folder);
  await writeFile(join(folder, 'second.cube'), cube.replace('1 0 0', '1.1 -0.5 3e-1'));
  const { tables, codec, matrix } = await plan({ luts: [look, { name: 'second.cube', oneD: false }] });
  assert.equal(codec, 'hevc10');
  assert.equal(matrix, 2020);
  assert.equal(tables.readUInt32LE(0), 2);
  assert.equal(tables.length, 268);
  assert.equal(tables.readUInt32LE(4), 2);
  assert.equal(tables.readUInt32LE(136), 2);
  for (let i = 0; i < 8; i++) {
    assert.deepEqual([0,1,2,3].map(j => tables.readFloatLE(8 + i * 16 + 4 * j)), [...entries[i], 0]);
  }
  assert.deepEqual([0,1,2,3].map(j => tables.readFloatLE(156 + 4 * j)), [1.1,-.5,.3,0].map(Math.fround));
  // The native helper gets its own copy. A later cut reuses metadata only
  // until the underlying file changes.
  tables.fill(0);
  assert.equal((await plan()).tables.readFloatLE(24), 1);
  assert.equal(tools.mock.callCount(), 1);
  await writeFile(input, 'second');
  assert.ok(await plan());
  assert.equal(tools.mock.callCount(), 2);
  for (const luts of [[], Array(5).fill(look), [{...look, oneD:true}], [{name:'../look.cube'}]]) {
    assert.equal(await plan({ luts }), null);
  }
  for (const bad of [cube.replace('3D_SIZE', '1D_SIZE'), cube.replace('SIZE 2', 'SIZE 66'),
    cube.replace('1 0 0', '1 1 Infinity'), cube.replace('1 0 0', 'NaN 1 1'), cube.replace('MAX 1', 'MAX 2'),
    cube.replace('1 0 0',''), cube + '1 1 1\n', cube + 'DOMAIN_MAX 1 1 1']) {
    await writeFile(join(folder, look.name), bad);
    assert.equal(await plan(), null);
  }
});

test('selected copies require exact source ticks, reject a changed clock and retain fractional origins', async t => {
  const folder = await fixture(t), file = join(folder, 'window.mp4');
  const data = facts();
  const s = data.streams[0];
  const extend = step => {
    data.packets = Array.from({length:480}, (_, i) => ({ ...data.packets[i%48], pts:i*step, dts:(i-2)*step, duration:step }));
    Object.assign(s, { nb_frames:'480', duration_ts:480*step });
  };
  extend(1000);
  await writeFile(file, 'source');
  mockTools(t, data);
  const original = { from:1, to:14 }, wanted = { from:6, to:11 };
  assert.deepEqual(await gradeWindow(file, original, wanted), wanted);
  assert.deepEqual(await gradeWindow(file, null, wanted), wanted);
  assert.equal(await gradeWindow(file, original, { from:1, to:13 }), null);
  assert.equal(await gradeWindow(file, original, { from:0, to:7 }), null);
  assert.equal(await gradeWindow(file, null, { from:24, to:27 }), null);
  Object.assign(s, { avg_frame_rate:'30000/1001', r_frame_rate:'30000/1001', time_base:'1/30000' });
  extend(1001);
  await writeFile(file, 'fractional');
  assert.deepEqual(await gradeWindow(file, original, wanted), { from:1, to:11 });
  data.packets[40].pts++;
  await writeFile(file, 'invalid clock');
  assert.equal(await gradeWindow(file, original, wanted), null);
  await assert.rejects(gradeWindow(file, original, wanted, AbortSignal.abort()), { name:'AbortError' });
});

test('CFR admission verifies packet PTS, trims, IDR entry, orientation and HDR transfer', async t => {
  const folder = await fixture(t);
  const input = join(folder, 'camera.mov');
  const data = facts();
  mockTools(t, data);
  const plan = (opts = {}) => nativeGradePlan(input, { ...need, hdr:'hlg', ...opts }, folder);
  for (const type of [19, 20, 21, 1]) {
    const packet = Buffer.alloc(48 * 7);
    packet.set([0,0,0,3,type << 1,1,128], 7 * 24);
    await writeFile(input, packet);
    const p = await plan({ range: { from:1, to:3 } });
    assert.equal(p.sourceFrames, 48);
    assert.equal(p.count, 24);
    assert.equal(p.firstFrame, 24);
    assert.equal(p.decodeFromFrame, type === 19 || type === 20 ? 24 : 0);
  }
  for (const change of [{ alpha:true }, { hdr:'pq' }, { hdr:null }, { treated:true },
    { aperture:true }, { range:{from:.01,to:2} }, { fps:30 }, { h:179 }]) assert.equal(await plan(change), null);
  const original = data.streams[0];
  const display = { side_data_type: 'Display Matrix', rotation:90,
    displaymatrix: '00: 0 -65536 0\n01: 65536 0 0\n02: 0 0 1073741824' };
  await writeFile(input, 'new input');
  for (const change of [{ color_transfer:'unknown' }, { color_primaries:'unknown' },
    { sample_aspect_ratio:'2:1' }, { color_range:'pc' }, { field_order:'tt' }, { start_pts:1 },
    { view_ids_available:'0,1' }, { tags:{alpha_mode:'1'} }, { side_data_list:[{side_data_type:'Frame Cropping'}] },
    { side_data_list:[{side_data_type:'DOVI configuration record'}] }, { pix_fmt:'yuv420p' },
    { side_data_list:[{...display,rotation:-90}] }, { r_frame_rate:'25/1' }]) {
    data.streams[0] = { ...original, ...change };
    assert.equal(await plan(), null);
  }
  data.streams[0] = { ...original, side_data_list:[display] };
  const rotated = await plan();
  assert.deepEqual([rotated.outWidth,rotated.outHeight,rotated.turn], [180,320,270]);
  await writeFile(input, 'broken packets');
  data.streams[0] = original;
  for (const changed of [{dts:1}, {pts:0}, {pts:9500}, {duration:999}, {flags:'_D_'}]) {
    data.packets[9] = { ...facts().packets[9], ...changed };
    assert.equal(await plan(), null);
  }
  // Frame-accurate selections survive the time-in-seconds round trip.
  data.packets = facts().packets;
  data.streams[0] = { ...original, r_frame_rate:'25/1', avg_frame_rate:'25/1', time_base:'1/25000' };
  const exact = await plan({ fps:25, range:{from:7/25,to:28/25} });
  assert.deepEqual([exact.firstFrame, exact.count], [7,21]);
  await assert.rejects(nativeGradePlan(input, need, folder, AbortSignal.abort()), { name:'AbortError' });
});

test('verify the actual output color tags, key intervals, luma blocks, each SSIM plane and the alignment', async t => {
  const blocks = 'n:1 Y:0.999 U:0.999 V:0.999 All:0.999\n' +
    'lavfi.signalstats.YMAX=2\nlavfi.signalstats.YAVG=1\nlavfi.signalstats.UAVG=1\nlavfi.signalstats.VAVG=1\n';
  // Luma error in place, then against the reference moved right, left, down and up.
  const moved = (/** @type {number[]} */ errors) =>
    errors.map((e, n) => 'n:' + (n + 1) + ' mse_avg:' + e + ' mse_y:' + e + ' psnr_avg:40 psnr_y:40 \n').join('');
  const good = blocks + moved([1, 9, 9, 9, 9]);
  let stats = good;
  const data = facts();
  const stream = data.streams[0];
  Object.assign(stream, { codec_name:'h264', codec_tag_string:'avc1', profile:'High', pix_fmt:'yuv420p',
    color_space:'bt709', color_primaries:'bt709', color_transfer:'iec61966-2-1' });
  mockTools(t, data, () => stats);
  const folder = await fixture(t);
  const input = join(folder, 'in.mp4');
  await writeFile(input, 'video');
  const plan = await nativeGradePlan(input, need, folder);
  const check = (gop, signal) => verifyNativeGrade('out.mp4', input, plan, 'null', folder, signal, gop && {gop});
  assert.equal(await check(), true);
  // A flat picture cannot be placed, so it passes.
  stats = blocks + moved([1, 1, 1, 1, 1]);
  assert.equal(await check(), true);
  stats = good;
  await assert.rejects(check(24), /color/);
  for (const bad of ['', good.replace('YMAX=2', 'YMAX=24'), good.replace('UAVG=1', 'UAVG=2'),
    ...['Y','U','V','All'].map(k => good.replace(k + ':0.999', k + ':0.7')), blocks]) {
    stats = bad;
    await assert.rejects(check(), /frame/);
  }
  // Half a pixel right, then a whole pixel down.
  for (const bad of [moved([1, 1, 9, 9, 9]), moved([1, 9, 9, 0.2, 9])]) {
    stats = blocks + bad;
    await assert.rejects(check(), /out of place along/);
  }
  stats = good;
  data.packets[6].flags = '___';
  await assert.rejects(check(), /keyframe/);
  stream.color_transfer = 'bt709';
  assert.equal(await check(24), true);
  await assert.rejects(check(24, AbortSignal.abort()), { name:'AbortError' });
  await writeFile(join(folder,look.name), cube + '# changed');
  await assert.rejects(check(24), /LUT changed/);
  await writeFile(input, 'new video');
  await assert.rejects(check(24), /video changed/);
});

const media = childProcess.spawnSync('ffmpeg', ['-hide_banner','-encoders'], { windowsHide:true, encoding:'utf8' }).stdout?.includes('libx264')
  && childProcess.spawnSync('ffprobe', ['-version'], { windowsHide:true }).status === 0;

test('Metal receives the verified packet order at a late IDR, including fractional rates and B pictures',
  { skip: !media, timeout: 120000 }, async t => {
    const folder = await fixture(t);
    const input = join(folder, 'fractional.mp4');
    const fps = 30000 / 1001;
    childProcess.execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','nullsrc=s=320x180:r=30000/1001,geq=lum=40+90*X/W+N:cb=104+48*Y/H:cr=112+32*X/W',
      '-frames:v','90','-c:v','libx264','-threads','2','-g','30','-bf','2','-x264-params','b-adapt=0:scenecut=0',
      '-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
      input], { windowsHide: true });
    const plan = await nativeGradePlan(input, { ...need, fps, range:{from:37/fps,to:70/fps} }, folder);
    assert.ok(plan);
    assert.deepEqual([plan.firstFrame, plan.decodeFromFrame, plan.count], [37,30,33]);
    const packets = ignore => JSON.parse(childProcess.execFileSync('ffprobe', ['-v','error','-ignore_editlist',
      String(ignore),'-show_entries','packet=pts,dts,size','-of','json',input], { windowsHide:true })).packets;
    const movie = packets(0), raw = packets(1);
    assert.ok(raw[0].pts > 0 && movie[0].pts === 0 && movie[0].dts < 0);
    const start = plan.decodeFromFrame;
    for (let i = start; i < raw.length; i++) {
      const frame = plan.packetClock.readUInt32LE((i - start) * 8);
      assert.equal(movie[i].pts, frame * 1001);
      assert.equal(raw[i].pts - raw[0].pts, frame * 1001);
      assert.equal(plan.packetClock.readUInt32LE((i - start) * 8 + 4), Number(raw[i].size));
    }
    if (process.platform === 'darwin' && process.arch === 'arm64') {
      const { macExecutable } = await import('./macos-helpers.mjs');
      const output = join(folder, 'cut.mp4'), table = join(folder, 'tables.bin');
      await writeFile(table, plan.tables);
      await runGrade(await macExecutable('openfilm-grade'), input, output, table, plan,
        { device:'metal', gop:Math.round(fps / 4), bits:8e6 });
      assert.equal(await verifyNativeGrade(output, input, plan, gradeFilter(need, 'yuv420p'), folder), true);
    }
    // Check the real stdin transport on any OS, independently of VideoToolbox.
    const spawn = childProcess.spawn;
    const hook = t.mock.method(childProcess, 'spawn', (cmd, args, options) => {
      assert.equal(cmd, 'grade-test');
      assert.equal(args.at(-1), '30');
      return spawn(process.execPath, ['-e', 'const b=require("node:fs").readFileSync(0);' +
        'if(b.toString("base64")!==process.argv[1])process.exit(1);console.log(33)', plan.packetClock.toString('base64')], options);
    });
    syncBuiltinESMExports();
    t.after(() => { hook.mock.restore(); syncBuiltinESMExports(); });
    const run = p => runGrade('grade-test', input, 'unused', 'unused', p, { device:'metal', gop:30, bits:8e6 });
    await run(plan);
    await assert.rejects(run({ ...plan, packetClock: plan.packetClock.subarray(8) }), /packet clock/);
    assert.equal(hook.mock.callCount(), 1);
  });

test('real B-frame cuts check the requested interval, grade, alignment and straight-alpha overlay', {
  skip: !media, timeout: 30_000,
}, async t => {
  const folder = await fixture(t);
  const source = join(folder, 'camera.mp4'), out = join(folder, 'copy.mp4');
  const ffmpeg = (...args) => childProcess.execFileSync('ffmpeg', ['-v','error','-nostdin',...args], { cwd:folder, windowsHide:true });
  const tags = ['-colorspace','bt709','-color_primaries','bt709','-color_range','tv'];
  ffmpeg('-f','lavfi','-i','testsrc2=s=320x180:r=24:d=3,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    '-c:v','libx264','-threads','2','-g','24','-bf','2',
    '-x264-params','b-adapt=0:scenecut=0','-color_trc','bt709',...tags,source);
  const plan = await nativeGradePlan(source, { ...need, range:{from:1,to:2} }, folder);
  assert.ok(plan);
  assert.deepEqual([plan.firstFrame,plan.decodeFromFrame,plan.count], [24,24,24]);
  assert.equal(plan.packetClock.length, 48 * 8);
  assert.deepEqual([0,1,2,3].map(i => plan.packetClock.readUInt32LE(i * 8)), [24,27,25,26]);
  const filter = gradeFilter(need, 'yuv420p');
  ffmpeg('-ss','1','-i',source,'-frames:v','24','-vf',filter,'-c:v','libx264','-threads','2','-crf','5','-g','6','-bf','2',
    '-color_trc','iec61966-2-1',...tags,out);
  assert.equal(await verifyNativeGrade(out, source, plan, filter, folder), true);
  await assert.rejects(verifyNativeGrade(out, source, { ...plan, firstFrame:0 }, filter, folder), /frame/);
  await assert.rejects(verifyNativeGrade(out, source, plan, filter + ',negate', folder), /frame/);

  // Half a pixel off, a soft picture passes SSIM at a quarter size and the
  // 8x8 blocks. Move it in RGB, where 4:2:0 cannot round the offset away.
  const soft = join(folder, 'soft.mp4');
  ffmpeg('-f','lavfi','-i','testsrc2=s=320x180:r=24:d=3,gblur=sigma=1.5,' +
    'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    '-c:v','libx264','-threads','2','-g','24','-bf','2','-x264-params','b-adapt=0:scenecut=0','-color_trc','bt709',...tags,soft);
  const softPlan = await nativeGradePlan(soft, { ...need, range:{from:1,to:2} }, folder);
  assert.ok(softPlan);
  const rgb = 'scale=out_color_matrix=bt709:out_range=tv';
  const half = 'scale=iw*2:ih*2:flags=neighbor,pad=iw+1:ih:1:0,crop=iw-1:ih:0:0,fillborders=left=1:mode=smear,' +
    'scale=iw/2:ih/2:flags=area,';
  for (const [name, move] of [['in-place.mp4', ''], ['moved.mp4', half]]) {
    ffmpeg('-ss','1','-i',soft,'-frames:v','24','-vf',filter.replace(rgb, move + rgb),'-c:v','libx264','-threads','2',
      '-crf','5','-g','6','-bf','2','-color_trc','iec61966-2-1',...tags,name);
  }
  assert.equal(await verifyNativeGrade(join(folder, 'in-place.mp4'), soft, softPlan, filter, folder), true);
  await assert.rejects(verifyNativeGrade(join(folder, 'moved.mp4'), soft, softPlan, filter, folder),
    /out of place along x: .* 0\.[45]\d px/);

  // A transparent strip, a half-transparent strip and an opaque title.
  // Special characters in the name must never enter the filter grammar.
  const overlay = join(folder, "card [x], '标题';.rgba");
  const card = Buffer.alloc(320 * 180 * 4);
  const strip = 320 * 60 * 4;
  for (const [i, alpha] of [0, 128, 255].entries()) {
    card.fill(Buffer.from([210, 77, 102, alpha]), strip * i, strip * (i + 1));
  }
  await writeFile(overlay, card);
  const direct = join(folder, 'combined.mp4');
  ffmpeg('-ss','1','-i',source,'-f','rawvideo','-pix_fmt','rgba','-s','320x180','-framerate','24','-i',overlay,
    '-filter_complex','[0:v]' + filter + ',scale=in_color_matrix=bt709,format=rgb24[base];' +
    '[base][1:v]overlay=format=rgb:alpha=straight,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,' +
    'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709[out]',
    '-map','[out]','-frames:v','24','-c:v','libx264','-threads','2','-crf','5','-g','24','-bf','0',...tags,direct);
  const combined = path => verifyNativeGrade(direct, source, plan, filter, folder, undefined, {gop:24,overlay:path});
  assert.equal(await combined(overlay), true);
  await assert.rejects(combined(undefined), /frame/);
  await assert.rejects(combined('relative.rgba'), /absolute/);
  await writeFile(overlay, card.fill(0));
  await assert.rejects(combined(overlay), /frame/);
  await writeFile(overlay, card.subarray(1));
  await assert.rejects(combined(overlay), /RGBA overlay size/);
});
