import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Server } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { appleSoftwareHevc10, encoders, usesAppleSoftwareHevc10 } from 'openfilm/kernel/encoders';
import { coverAsFirstFrame } from './covers.mjs';

async function fixture(root) {
  const cover = join(root, 'covers', 'green');
  await mkdir(cover, { recursive: true });
  await writeFile(join(cover, 'film.html'), '<meta name="viewport" content="width=320,height=180"><section><iframe src="green.html#t=0,1"></iframe></section>');
  await writeFile(join(cover, 'green.html'), '<style>html,body{margin:0;background:#00ff00}</style><script>window.film={width:320,height:180,duration:1,frame(){}}</script>');
}

const streams = (file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_packets', '-show_data_hash', 'sha256',
  '-show_entries', 'stream=codec_type,pix_fmt,profile,color_range,color_space,color_primaries,color_transfer,sample_aspect_ratio,time_base:packet=codec_type,pts,duration,data_hash', '-of', 'json', file])).streams;
const packets = (file, type) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', type, '-show_packets', '-show_data_hash', 'sha256',
  '-show_entries', 'packet=pts,duration,data_hash', '-of', 'json', file])).packets;

test('a Main 10 cover replaces the first picture and preserves 30000/1001 timing, audio packets, and ten-bit output', {skip: process.platform !== 'darwin', timeout: 30000}, async (t) => {
  const have = await encoders();
  if (!await usesAppleSoftwareHevc10(have)) return t.skip('requires the Apple software HEVC Main 10 session');
  const root = await mkdtemp(join(tmpdir(), 'of-hevc-cover-'));
  try {
    await fixture(root);
    const file = join(root, 'master.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "nullsrc=s=320x180:r=30000/1001,format=yuv420p10le,geq=lum='100+56*N':cb=512:cr=512", '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=0.4',
      '-frames:v', '12', '-vf', 'format=p010le', ...appleSoftwareHevc10, '-tag:v', 'hvc1', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-c:a', 'aac', file]);
    const rgbOf = () => execFileSync('ffmpeg', ['-v','error','-i',file,'-map','0:v:0','-vf','scale=1:1:flags=area','-fps_mode','passthrough','-f','rawvideo','-pix_fmt','rgb24','-']);
    const original=rgbOf();
    const vis = packets(file, 'v:0'), sound = packets(file, 'a:0');
    const timebase = streams(file).find((s) => s.codec_type === 'video').time_base;
    await coverAsFirstFrame(root, 'covers/green', file, { w: 320, h: 180 }, 'hevc', { tenBitCover: [[...appleSoftwareHevc10]], signal: new AbortController().signal });
    const st = streams(file).find((s) => s.codec_type === 'video');
    assert.deepEqual([st.profile, st.pix_fmt, st.color_range, st.color_space, st.color_transfer, st.color_primaries], ['Main 10', 'yuv420p10le', 'tv', 'bt709', 'bt709', 'bt709']);
    assert.equal(st.time_base, timebase);
    const order = (rows) => rows.map((p) => [Number(p.pts), Number(p.duration)]).sort((a,b) => a[0]-b[0]);
    assert.deepEqual(order(packets(file, 'v:0')), order(vis));
    assert.ok(sound.length); assert.deepEqual(packets(file,'a:0'),sound);
    const rgb = rgbOf();
    assert.equal(rgb.length, 36);
    assert.ok(rgb[1] > 190 && rgb[0] < 65);
    assert.equal(new Set(Array.from({length:12},(_,i)=>original[3*i])).size,12);
    for(let i=3;i<rgb.length;i++) assert.ok(Math.abs(rgb[i]-original[i])<5,`untouched frame ${Math.floor(i/3)}`);
  } finally { await rm(root,{recursive:true,force:true}); }
});

test('cancelling or failing to write a cover retains the input and removes its partial output without retrying the destination', {skip: process.platform === 'win32', timeout:30000}, async () => {
  const root = await mkdtemp(join(tmpdir(),'of-cover-cleanup-')), originalPath=process.env.PATH;
  const file=join(root,'protected.mp4'), tool=join(root,'ffmpeg'), marker=join(root,'opened'), mode=join(root,'mode'), partial=file+'.cover.part.mp4', body=Buffer.from('original protected material');
  try {
    await fixture(root); await writeFile(file,body);
    await writeFile(tool,'#!'+process.execPath+'\n'+
      "const fs=require('node:fs'); const file=process.argv.at(-1); fs.writeFileSync(file,'partial'); fs.appendFileSync("+JSON.stringify(marker)+",String(process.pid)+'\\n');\n"+
      "if(fs.readFileSync("+JSON.stringify(mode)+",'utf8')==='full'){console.error('No space left on device');process.exit(1)} else setInterval(()=>{},1000);\n");
    await chmod(tool,0o755);process.env.PATH=root+':'+originalPath;
    const paths=[['-c:v','hevc_videotoolbox'],['-c:v','libx265']];
    await writeFile(mode,'full');
    await assert.rejects(coverAsFirstFrame(root,'covers/green',file,{w:320,h:180},'hevc',{tenBitCover:paths}),/No space left/);
    assert.equal((await readFile(marker,'utf8')).trim().split('\n').length,1);
    await rm(marker);await writeFile(mode,'stall');
    const stop=new AbortController(), request=coverAsFirstFrame(root,'covers/green',file,{w:320,h:180},'hevc',{tenBitCover:paths,signal:stop.signal});
    let pid;for(let i=0;i<400&&!pid;i++){pid=await readFile(marker,'utf8').then(Number,()=>0);if(!pid)await wait(20);}
    assert.ok(pid);stop.abort();await assert.rejects(request,{name:'AbortError'});
    assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});assert.deepEqual(await readFile(file),body);
    await assert.rejects(readFile(partial),{code:'ENOENT'});
  } finally { if(originalPath==null) delete process.env.PATH;else process.env.PATH=originalPath;await rm(root,{recursive:true,force:true}); }
});

test('a waiting authored cover can be cancelled while the browser is still opening the film', {skip:process.platform==='win32',timeout:15000}, async () => {
  const root=await mkdtemp(join(tmpdir(),'of-cover-pending-')), video=join(root,'unchanged.mp4');
  const oldEmit=Server.prototype.emit, ownEmit=Object.hasOwn(Server.prototype,'emit'), stop=new AbortController();
  let heard;
  const requested=new Promise((resolve)=>{heard=resolve;});
  try {
    await fixture(root);await writeFile(video,'sentinel');
    const cd=join(root,'covers','green');await writeFile(join(cd,'cover-ready.marker'),'opened');
    await writeFile(join(cd,'green.html'),'<script>window.film={duration:1,width:320,height:180,ready:fetch("cover-ready.marker").then(()=>new Promise(()=>{})),frame(){}}</script>');
    Server.prototype.emit=function(event,...args){
      if(event==='request'&&args[0]?.url?.includes('cover-ready.marker'))heard();
      return oldEmit.call(this,event,...args);
    };
    const job=coverAsFirstFrame(root,'covers/green',video,{w:320,h:180},'hevc',{signal:stop.signal});
    const checked=assert.rejects(job,{name:'AbortError'});
    await Promise.race([requested,wait(5500, undefined, {ref:false}).then(()=>{throw Error('cover did not enter its authored ready wait');})]);
    stop.abort();await Promise.race([checked,wait(2500, undefined, {ref:false}).then(()=>{throw Error('cover cancellation left the browser waiting');})]);
    assert.equal(await readFile(video,'utf8'),'sentinel');
  } finally {
    stop.abort();if(ownEmit)Server.prototype.emit=oldEmit;else delete Server.prototype.emit;
    await rm(root,{recursive:true,force:true});
  }
});
