// Native HLG uses the existing validated layer plan. Keep original packet
// timestamps, image profiles, paint order, camera rotation and title clocks.
import { execFile } from 'node:child_process';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { stat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { packDisplayCube, runNativeComposite } from 'openfilm/kernel/seekable';
import { looksDir } from './browser-color.mjs';
import { placed, p010Turn } from './compose.mjs';
import { footageTick } from './direct.mjs';
import { metalParams } from './metal.mjs';
import { checkedCompositeHash } from './surface-check.mjs';
import { CompositeError, compositeFeed, cudaDelivery } from './cuda-compositor.mjs';
import { sampleRevision } from './avc-samples.mjs';
import { presentationOrder } from 'openfilm/kernel/video-index';

const probe = promisify(execFile);
const turns = {upright:0,clock:90,reversal:180,cclock:270};
const hlgKind = k => k?.primaries === 'bt2020' && k.transfer === 'arib-std-b67';
function requireLayer(condition, message) {
  if (!condition) throw new CompositeError('Main 10 composition '+message);
}

// A single hvcC description, no in-band parameter changes. Keep the base
// layer parameter sets and prefix SEI, never inject a Dolby Vision RPU.
export function hevcPrefix(b) {
  requireLayer(b.length >= 23 && b[0] === 1 && (b[21]&3) === 3, 'requires four-byte HEVC lengths');
  let i=23;
  const sets = new Set(), out = [];
  for (let a=0; a<b[22]; a++) {
    requireLayer(i+3<=b.length,'truncated hvcC');
    const type = b[i++] & 63, count = b.readUInt16BE(i);
    i+=2;
    requireLayer([32,33,34,39,40].includes(type) && count && count<=16,'unexpected HEVC configuration');
    for (let k=0;k<count;k++) {
      requireLayer(i+2<=b.length,'truncated HEVC unit length');
      const length = b.readUInt16BE(i);
      i+=2;
      requireLayer(length>=2 && length<=b.length-i && (b[i]>>1&63)===type,'bad HEVC unit');
      if (type<35) {
        requireLayer(!sets.has(type),'multiple HEVC parameter sets');
        sets.add(type);
      }
      if (type!==40) out.push(Buffer.from([0,0,0,1]),b.subarray(i,i+length));
      i+=length;
    }
  }
  requireLayer(i===b.length && sets.size===3,'incomplete HEVC configuration');
  return Buffer.concat(out);
}

async function camera(layer, signal) {
  const file = layer.file, before = await stat(file);
  const fields = 'stream=codec_name,profile,codec_tag_string,width,height,pix_fmt,color_range,color_space,color_transfer,color_primaries,'+
    'sample_aspect_ratio,field_order,start_pts,time_base,nb_frames,extradata,extradata_size:stream_tags=rotate:'+
    'stream_side_data=side_data_type,displaymatrix,rotation,dv_profile,dv_bl_signal_compatibility_id,el_present_flag:'+
    'format=start_time,format_name';
  // -show_data also formats the payload of every selected packet, even when
  // packet.data is filtered out of the JSON. Only hvcC needs the hex dump.
  const inspect = async (args, entries) => {
    const {stdout} = await probe('ffprobe',['-v','error','-select_streams','v',...args,
      '-show_entries',entries,'-of','json=compact=1','-i',file],
      {windowsHide:true,timeout:15000,maxBuffer:16*1024**2,signal});
    return parseFfprobeJson(stdout);
  };
  const {streams,format} = await inspect(['-show_data'], fields), s = streams[0];
  const turn = turns[p010Turn(s,layer.own)];
  requireLayer(streams.length===1 && s.codec_tag_string==='hvc1' && s.profile==='Main 10' && s.color_range==='tv'
    && s.color_transfer==='arib-std-b67' && s.color_primaries==='bt2020' && s.color_space==='bt2020nc'
    && s.start_pts===0 && Number(format.start_time)===0 && format.format_name.split(',').includes('mov')
    && Number.isInteger(turn) && s.width<=4096 && s.height<=4096 && s.extradata_size<=131072,'unsupported camera');
  for (const side of s.side_data_list ?? []) {
    if (/DOVI/.test(side.side_data_type)) requireLayer(side.dv_profile===8 && side.dv_bl_signal_compatibility_id===4
      && !side.el_present_flag,'incompatible Dolby Vision layer');
  }
  const bytes = Buffer.from(s.extradata.split('\n').filter(Boolean).map(line=>line.slice(10,49).replaceAll(' ','')).join(''),'hex');
  requireLayer(bytes.length===s.extradata_size,'truncated HEVC header');
  const [n,d] = s.time_base.split('/').map(Number);
  const {packets} = await inspect(['-read_intervals','%+#65537'], 'packet=pts,dts,pos,size,flags');
  requireLayer(sampleRevision(await stat(file))===sampleRevision(before),'source changed');
  requireLayer(packets?.length && packets.length===Number(s.nb_frames) && packets.length<=65536 && n>0 && d>0,'invalid clock');
  const seen = new Set();
  let last = 0;
  const samples = packets.map((p,i)=>{
    const offset=Number(p.pos),size=Number(p.size),pts=Math.round(p.pts*1e6*n/d);
    requireLayer(Number.isSafeInteger(pts) && pts>=0 && !seen.has(pts) && Number.isSafeInteger(p.dts)
      && (!i || p.dts>packets[i-1].dts) && Number.isSafeInteger(offset) && offset>=last
      && Number.isSafeInteger(size) && size>5 && size<=12*1024**2 && offset+size<=before.size
      && !/[CD]/.test(p.flags),'invalid packet');
    seen.add(pts);
    last=offset+size;
    return {offset,size,pts,key:p.flags.includes('K')};
  });
  requireLayer(samples[0].key && samples[0].pts===0,'missing first sync picture');
  const order = presentationOrder(samples);
  return {file,revision:sampleRevision(before),offset:0,size:before.size,order,
    input:{kind:1,width:s.width,height:s.height,turn,packets:samples,prefix:hevcPrefix(bytes)}};
}

// Match the legacy filter graph's AVTB -> setpts -> fps=round=up.
// An output tick belongs to the last source packet already in presentation.
export function cameraStamps(track, piece, rate) {
  const {input:{packets},order} = track;
  const asked = footageTick(piece.want);
  const step = 1e6*rate.den/rate.num;
  let cursor = 0;
  return Array.from({length:piece.frames},(_,i)=>{
    while (cursor+1<order.length && Math.floor((packets[order[cursor+1]].pts-asked)/piece.layer.speed)<=Math.floor(i*step)) cursor++;
    return packets[order[cursor]].pts;
  });
}

function placement(layer,scale,hlg) {
  const {x,y,w,h,cx,cy,cw,ch}=placed(layer,scale);
  requireLayer(cw>0 && ch>0 && w>0 && h>0,'empty source geometry');
  const p=metalParams({box:[x,y,cw,ch],position:[0,0],opacity:1,scale:1,blend:'normal',
    filter:hlg ? layer.filter || 'none' : 'none',clip:'none',mask:'none'});
  p.splice(4,4,cx/w,cy/h,cw/w,ch/h);
  return p;
}

export function main10Eligible(film,hlg = false) {
  const layers=film.layers.filter(l=>l.kind!=='page');
  return film.ground==='0x000000' && layers.some(l=>l.kind==='video') && layers.every(l=>{
    const k=l.look?.kind;
    if (!k || !l.file || l.motion || l.why.length || !l.position || (!hlg && !/^[a-z0-9]+\.cube$/i.test(l.look.cube))) return false;
    if (l.kind==='video') return l.p010Turn && k.codec==='hevc' && k.depth===10 && hlgKind(k)
      && k.matrix==='bt2020nc' && k.range==='tv' && /\.(mov|mp4|m4v)$/i.test(l.file)
      && !l.packetClock && l.speed>0;
    return l.kind==='still' && /\.(jpe?g|png)$/i.test(l.file) &&
      (k.depth===16 ? hlgKind(k) : k.depth===8 && [null,'bt709'].includes(k.primaries)
        && [null,'iec61966-2-1'].includes(k.transfer));
  });
}

export function main10Session(hlg) {
  const media = new Map(), tables = new Map();
  async function rangeOf(l,signal) {
    if (l.kind==='video') return camera(l,signal);
    const {w:width,h:height}=l.own;
    return {file:l.file,revision:sampleRevision(await stat(l.file)),
      input:{width,height,turn:0,kind:l.look.kind.depth===16?3:2}};
  }
  function cube(name,signal) {
    if (!tables.has(name)) tables.set(name,readFile(join(looksDir(),name),{encoding:'utf8',signal}).then(packDisplayCube));
    return tables.get(name);
  }
  return async function encode(plan,file,{size,scale,rate,format,pictures,signal,onFrames,acceptStream,timeoutMs,seeking}) {
    const preset=cudaDelivery(size,rate,format,undefined,hlg);
    requireLayer(preset && plan.pieces.length<=32,'invalid delivery settings');
    const frames=Array.from({length:plan.frames},()=>[]);
    const pieces=[...plan.pieces].sort((a,b)=>b.layer.track-a.layer.track || a.layer.order-b.layer.order);
    const keys=hlg ? [] : [...new Set(pieces.map(p=>p.layer.look.cube))];
    requireLayer(keys.length<=16,'too many color transforms');
    // Probe a bounded set of independent files alongside the display tables.
    // A split clip shares the same checked index across chunk boundaries.
    const pending=pieces.map(p=>p.layer);
    const probeNext=async()=>{
      while (pending.length) {
        signal.throwIfAborted();
        const layer=pending.shift();
        if (!media.has(layer.file)) media.set(layer.file,rangeOf(layer,signal));
        await media.get(layer.file);
      }
    };
    const [cubes]=await Promise.all([Promise.all(keys.map(key=>cube(key,signal))),probeNext(),probeNext(),probeNext()]);
    const ranges=[];
    for (const [movie,p] of pieces.entries()) {
      signal.throwIfAborted();
      const l=p.layer;
      const track=await media.get(l.file);
      const stamps=track.input.kind===1 ? cameraStamps(track,p,rate) : Array(p.frames).fill(0);
      ranges.push({...track,input:{...track.input,stamps,cube:hlg?0:keys.indexOf(l.look.cube)}});
      const params=placement(l,scale,hlg);
      for (let f=p.first; f<p.first+p.frames; f++) frames[f].push({movie,params});
    }
    const check=async()=>{
      for (const r of ranges) requireLayer(sampleRevision(await stat(r.file))===r.revision,'source changed');
    };
    const indices=Array(plan.frames).fill(-1), cards=[];
    let bytes=0;
    for (const pic of plan.pictures) {
      // A sibling encoder may have stopped while the page is still painting.
      signal.throwIfAborted();
      let cancel;
      const stopped=new Promise(resolve=>{ cancel=resolve; signal.addEventListener('abort',cancel,{once:true}); });
      const path=await Promise.race([pictures.get(pic.state),stopped]).finally(()=>signal.removeEventListener('abort',cancel));
      signal.throwIfAborted();
      const info=await stat(path);
      requireLayer((bytes+=info.size)<=128*1024**2,'title budget exceeded');
      for (const [a,b] of pic.runs) indices.fill(cards.length,a,b);
      cards.push(await readFile(path,{signal}));
    }
    await check();
    const feed=compositeFeed({frames,ranges,cubes},cards,indices,{seeking,signal,onFrames});
    await runNativeComposite(file,{main10:true,hlg,files:ranges.map(r=>r.file),commands:feed.commands},
      {...preset,width:size.w,height:size.h,count:plan.frames,signal,onFrames:feed.onFrames,stallMs:timeoutMs});
    await check();
    acceptStream(await checkedCompositeHash(file,{size,rate,count:plan.frames,signal,hlg}));
  };
}
