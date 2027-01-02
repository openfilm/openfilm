import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nvencMain10, mp4ChipDelivery, FRAMES_709 } from 'openfilm/kernel/encoders';
import { gradeDevice } from 'openfilm/kernel/seekable';
import { cameraStamps, hevcPrefix, main10Eligible, main10Session } from './hdr-compositor.mjs';
import { cudaDelivery } from './cuda-compositor.mjs';
import { exactRate, SEEK_NUDGE_SECONDS } from './rate.mjs';
import { render } from './render.mjs';
import { checkMp4Delivery } from './surface-check.mjs';

const rate = exactRate(30);
const kind = {codec:'hevc',depth:10,transfer:'arib-std-b67',matrix:'bt2020nc',range:'tv',primaries:'bt2020'};
const size = {w:3840,h:2160};
const layer = {file:'camera.mov',track:1,order:0,kind:'video',why:[],speed:1,own:size,
  box:{x:0,y:0,...size},position:[{kind:'pct',v:.5},{kind:'pct',v:.5}],fit:'cover',
  p010Turn:'upright',look:{kind,cube:''}};
const format = {...mp4ChipDelivery('hevc_nvenc',40e6,{gop:60,quality:'high'}),
  pix:'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,'+FRAMES_709};

test('Main 10 requires HLG primaries, transfer, depth, range, matrix and matching delivery', () => {
  const eligible = (patch={},video={}) => main10Eligible({ground:'0x000000',
    layers:[{...layer,...video,look:{cube:'',kind:{...kind,...patch}}}]},true);
  assert.ok(eligible());
  for (const change of [{transfer:'smpte2084'},{depth:8},{range:'pc'},{matrix:'bt709'},{primaries:'bt709'}])
    assert.equal(eligible(change),false);
  for (const change of [{file:'a.mkv'},{speed:-1},{motion:true},{why:['alpha']},{packetClock:true}])
    assert.equal(eligible({},change),false);
  assert.equal(main10Eligible({ground:'0x000000',layers:[layer]}),false);
  assert.equal(cudaDelivery(size,rate,format,'cuda'),null);
  assert.equal(cudaDelivery(size,rate,format,'cuda',true).bits,40e6);
  assert.equal(cudaDelivery(size,rate,{...format,video:[...format.video,'-bf','2']},'cuda',true),null);
});

test('hvcC requires bounded, complete parameter sets and four-byte sample lengths', () => {
  const h=Buffer.alloc(23);
  h[0]=1; h[21]=3; h[22]=3;
  const bytes=Buffer.concat([h,...[32,33,34].map(n=>Buffer.from([n,0,1,0,2,n*2,1]))]);
  assert.equal(hevcPrefix(bytes).toString('hex'),'000000014001000000014201000000014401');
  for (let n=0;n<bytes.length;n++) assert.throws(()=>hevcPrefix(bytes.subarray(0,n)),/HEVC|hvcC/);
  for (const [i,n] of [[21,2],[22,2],[30,32],[28,0],[27,30]]) {
    const b=Buffer.from(bytes); b[i]=n;
    assert.throws(()=>hevcPrefix(b),/HEVC|hvcC/);
  }
});

test('B-frame reorder, variable timestamps and retimes use the film seek offset', () => {
  const track={order:[0,2,3,1,4],input:{packets:[0,100000,33333,68000,166667].map(pts=>({pts}))}};
  const samples=(want,speed)=>cameraStamps(track,{want,frames:6,layer:{speed}},rate);
  assert.deepEqual(samples(0,1),[0,33333,33333,100000,100000,166667]);
  // At 33 ms a 1 ms seek adjustment crosses the second picture, a 1 µs adjustment does not.
  const first = SEEK_NUDGE_SECONDS >= .000333 ? 33333 : 0;
  assert.deepEqual(samples(.033,1.375),[first,68000,100000,166667,166667,166667]);
  assert.equal(samples(.033333,1.375)[0],33333);
  assert.equal(samples(.033332,1.375)[0],33333, 'a seek one microsecond before the cut reaches it on every platform');
});

test('an explicit HDR request cannot silently take the SDR fallback', async () => {
  await assert.rejects(render([],{hdr:'pq'}),/Expected --hdr hlg/);
  for (const option of [{gpuFrames:false},{cudaComposite:false},{hardware:false}]) {
    await assert.rejects(render([],{hdr:'hlg',...option}),/native Windows GPU compositor/);
  }
});

test('a cancelled native part releases an outstanding title without waiting for Chromium',
  {skip:gradeDevice('h264_nvenc')!=='cuda'&&'no NVIDIA chip here',timeout:2000}, async () => {
  const stop = new AbortController();
  const pictures = { get() {
    queueMicrotask(() => stop.abort());
    return new Promise(() => {});
  } };
  const plan = { pieces: [], frames: 1, pictures: [{state:1,runs:[[0,1]]}] };
  await assert.rejects(main10Session(true)(plan,'unused',{size,scale:1,rate,format,pictures,signal:stop.signal}),
    { name: 'AbortError' });
});

const required=process.env.OPENFILM_REQUIRE_CUDA_COMPOSITE==='1';
// The program is on every Windows computer, an NVIDIA chip is not.
const available=gradeDevice('h264_nvenc')==='cuda' && await nvencMain10()
  && spawnSync('ffmpeg',['-hide_banner','-h','encoder=libx265'],{encoding:'utf8'}).stdout?.includes('yuv420p10le');
test('two native 4K Main 10 sources retain HDR highlights and distinct halves through HEVC output',
  {skip:!required&&!available,timeout:60000},async t=>{
    const dir=mkdtempSync(join(tmpdir(),'openfilm-hlg-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const file=join(dir,'sample.mp4'), out=join(dir,'out.mp4');
    const ff=(args)=>execFileSync('ffmpeg',['-v','error',...args],{windowsHide:true});
    ff(['-f','lavfi','-i','nullsrc=size=3840x2160:rate=30,format=yuv420p10le,geq=lum=830:cb=512:cr=512',
      '-frames:v','6','-c:v','libx265','-preset','ultrafast','-x265-params','log-level=error:bframes=2:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc',
      '-tag:v','hvc1','-color_range','tv','-colorspace','bt2020nc','-color_primaries','bt2020','-color_trc','arib-std-b67',file]);
    const pieces=[0,1].map(i=>({layer:{...layer,file,track:i,filter:i?'brightness(0.5)':'none',
      box:{x:1920*i,y:0,w:1920,h:2160}},first:0,frames:6,want:0}));
    let stream;
    const card=join(dir,'overlay.png');
    ff(['-f','lavfi','-i','color=black@0:s=3840x2160,format=rgba','-frames:v','1',card]);
    await main10Session(true)({pieces,frames:6,pictures:[{state:1,runs:[[2,4]]}]},out,{size,scale:1,rate,format,
      pictures:new Map([[1,Promise.resolve(card)]]),
      signal:new AbortController().signal,acceptStream:h=>stream=h});
    assert.ok(stream);
    const mp4=join(dir,'mux.mp4');
    ff(['-i',out,'-c','copy','-tag:v','hvc1',mp4]);
    await checkMp4Delivery(mp4,{size,rate,count:6,hlg:true});
    await assert.rejects(checkMp4Delivery(mp4,{size,rate,count:5,hlg:true}),/Invalid HEVC/);
    const raw=ff(['-i',out,'-vf','scale=2:2:flags=area','-pix_fmt','yuv420p10le','-f','rawvideo','-']);
    assert.equal(raw.length,6*12);
    for (let i=0;i<6;i++) {
      assert.ok(Math.abs(raw.readUInt16LE(i*12)-830)<6);
      assert.ok(Math.abs(raw.readUInt16LE(i*12+2)-447)<6);
    }
  });
