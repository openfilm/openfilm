import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { holdsQuality, mp4ChipDelivery, FRAMES_709 } from 'openfilm/kernel/encoders';
import { gradeDevice } from 'openfilm/kernel/seekable';
import { filmHtml } from './film-doc.mjs';
import { exactRate } from './rate.mjs';
import { render } from './render.mjs';
import { CompositeError, compositeCommands, compositeFeed, cudaDelivery } from './cuda-compositor.mjs';

const size = { w:640, h:360 };
const fps = exactRate(30);
const format = { ...mp4ChipDelivery('h264_nvenc',2e6,{gop:60,quality:'high'}),
  pix:'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,'+FRAMES_709 };

test('CUDA composition preserves the complete quality pair and delivery raster', () => {
  const plan = (f = format, rate = fps) => cudaDelivery(size,rate,f,'cuda');
  assert.deepEqual(plan(),{num:30,den:1,bits:2e6,gop:60,quality:1});
  assert.equal(plan(format,exactRate(29.97)).den,1001);
  assert.equal(plan(format,exactRate(30.25)),null);
  assert.equal(plan({...format,pix:'format=yuv420p'}),null);
  assert.equal(plan({...format,video:[...format.video,'-bf','0']}),null);
  assert.equal(plan({...format,ceiling:undefined}),null);
  assert.equal(cudaDelivery({w:4096,h:4096},fps,format,'cuda'),null);
  assert.equal(cudaDelivery(size,fps,format,null),null);
});

test('the native command stream retains B-frame order, repeated samples, 64-bit offsets and changed titles only', () => {
  const input = { limited709:true, width:640, height:360, stamps:[0,10,10,20],
    description:Buffer.from([1,100,0,31,255,225,0,2,103,1,1,0,2,104,1]).toString('base64'),
    packets:[0,20,10].map((pts,i) => ({offset:i*12,size:10,pts,key:i===0})) };
  const range = {input,offset:2**34,size:34};
  const layer = {movie:0,params:Array(56).fill(1)};
  const frames = input.stamps.map(()=>[layer]);
  const card = Buffer.alloc(52).toString('base64');
  const commands = () => [...compositeCommands({ranges:[range],frames},[card],[0,-1,0,0])];
  const [index,...rows] = commands();
  assert.equal(index.readBigUInt64LE(32),2n**34n);
  assert.deepEqual([0,1,2].map(i => index.readUInt32LE(44+i*16)),[1,3,2]);
  assert.deepEqual(rows.filter(b=>b.length===232).map(b=>b.readUInt32LE(4)),[1,2,2,3]);
  assert.equal(rows.filter(b=>b.length===52).length,1);
  input.limited709 = false;
  assert.throws(commands,CompositeError);
  input.limited709 = true;
  range.size = 33;
  assert.throws(commands,CompositeError);
  range.size = 34;
  frames[0].push(layer);
  assert.throws(commands,CompositeError);
});

const feeding = (options = {}) => {
  const frames = Array.from({ length: 25 }, () => [{ movie: 0, params: Array(56).fill(1) }]);
  const input = { limited709:true, width:640, height:360, stamps:Array(frames.length).fill(0),
    description:Buffer.from([1,100,0,31,255,225,0,2,103,1,1,0,2,104,1]).toString('base64'),
    packets:[{offset:0,size:10,pts:0,key:true}] };
  return compositeFeed({ ranges:[{ input, offset:0, size:10 }], frames }, [], Array(frames.length).fill(-1), options);
};

test('Studio seek scheduling leaves the command bytes intact, including with no progress reports', async () => {
  const direct = feeding();
  assert.equal(direct.commands[Symbol.asyncIterator], undefined);
  const before = [...direct.commands];
  const held = feeding({ seeking: () => false });
  assert.deepEqual(await Array.fromAsync(held.commands), before);
  let waiting = true;
  const seen = [];
  const busy = feeding({ seeking: () => waiting, onFrames: n => seen.push(n) });
  const after = [];
  for await (const data of busy.commands) {
    after.push(data);
    if (after.length === 5) waiting = false;
    if (after.length === 25) busy.onFrames(1);
    if (after.length === 33) busy.onFrames(8);
    if (after.length === 49) busy.onFrames(16);
  }
  assert.deepEqual(seen, [1,8,16]);
  assert.deepEqual(after, before);
});

test('cancel a Studio seek delay or a full native input window without waiting for the GPU', async () => {
  for (const waiting of [false, true]) {
    const stop = new AbortController();
    const { commands } = feeding({ seeking: () => waiting, signal: stop.signal });
    const amount = waiting ? 1 : 1 + 16 * 2;
    for (let n = 0; n < amount; n++) assert.equal((await commands.next()).done, false);
    const pending = commands.next();
    stop.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal((await commands.next()).done, true);
  }
});

const required = process.env.OPENFILM_REQUIRE_CUDA_COMPOSITE === '1';
test('NVDEC + CUDA + NVENC matches a WebGPU multi-track edit with cuts, B pictures, CSS animation and translucent ink',
  {timeout:120000}, async t => {
    const supported = gradeDevice('h264_nvenc') === 'cuda' && spawnSync('ffmpeg',['-version']).status === 0
      && await holdsQuality('h264_nvenc',size);
    if (!supported && !required) return t.skip('requires the Windows NVIDIA helper');
    assert.ok(supported);
    const dir = mkdtempSync(join(tmpdir(),'of-cuda-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const ff = (...args) => execFileSync('ffmpeg',['-v','error',...args],{windowsHide:true});
    const make = (src,filter) => ff('-f','lavfi','-i','testsrc2=s=640x360:d=4:r=24','-vf',filter+','+FRAMES_709,
      '-pix_fmt','yuv420p','-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709',
      '-color_range','tv','-c:v','libx264','-bf','3','-g','24',join(dir,src));
    make('a.mp4','hflip');
    make('b.mp4','vflip');
    writeFileSync(join(dir,'title.html'),'<style>body{margin:0}div{width:160px;height:85px;background:#ff0080aa;animation:enter .5s both}@keyframes enter{from{opacity:0}to{opacity:1}}</style>'
      +'<div></div><script>window.film={width:640,height:360,duration:3,frame(){}}</script>');
    const timeline = filmHtml({stage:size,tracks:[
      {clips:[{id:'title',src:'title.html',time:[0,3]}]},
      {clips:[{id:'top',src:'a.mp4',at:.25,time:[.75,3.25],style:'opacity:.6;mix-blend-mode:screen;clip-path:circle(128px at 50% 50%);filter:sepia(.2) hue-rotate(8deg)'}]},
      {clips:[{id:'first',src:'b.mp4',time:[0,1.5],style:'filter:saturate(.8) brightness(.9)'},
        {id:'second',src:'b.mp4',at:1.5,time:[2,3.5],style:'filter:contrast(1.15)'}]},
    ]});
    writeFileSync(join(dir,'film.html'),timeline);
    const run = (name,cudaComposite,rate=30) => render([dir],{out:join(dir,name+'.mp4'),fps:rate,workers:1,silent:true,
      timeline,cudaComposite,onProgress(){}});
    const ref = await run('reference',false);
    assert.equal(ref.drawing?.webgpuFrames,90);
    const result = await run('native',true);
    assert.equal(result.drawing?.cudaCompositeFrames,90);
    assert.ok(!result.drawing.cudaCompositeFallbacks);
    const stats = spawnSync('ffmpeg',['-hide_banner','-i',ref.out,'-i',result.out,'-filter_complex',
      '[0:v]settb=1/30000[a];[1:v]settb=1/30000[b];[a][b]ssim','-f','null','-'],{encoding:'utf8',windowsHide:true});
    assert.equal(stats.status,0);
    assert.ok(Number(/All:([\d.]+)/.exec(stats.stderr)?.[1])>.99,stats.stderr.slice(-480));
    const ntsc = await run('ntsc',true,29.97);
    assert.equal(ntsc.drawing?.cudaCompositeFrames,90);
  });
