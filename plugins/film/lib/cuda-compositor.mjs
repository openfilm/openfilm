// The film never supplies native code or file offsets. Use only the checked
// AVC index and the same computed CSS/clock plan as the WebGPU compositor.
import { stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { mp4ChipDelivery, FRAMES_709 } from 'openfilm/kernel/encoders';
import { gradeDevice, runNativeComposite } from 'openfilm/kernel/seekable';
import { sampleRevision } from './avc-samples.mjs';
import { pictureInputs } from './windows-pictures.mjs';
import { checkedCompositeHash } from './surface-check.mjs';

export class CompositeError extends Error {}

export function cudaDelivery({w,h}, {num,den,fps}, format, device = gradeDevice('h264_nvenc'), hlg = false) {
  const pixels = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,' + FRAMES_709;
  if (device !== 'cuda' || !format.ceiling || !Number.isInteger(num) || ![1,1001].includes(den)
    || fps !== num/den || fps < 1 || fps > 120 || w*h > 4096*2304
    || ![w,h].every(n => Number.isInteger(n) && n >= 64 && n <= 4096 && n%2 === 0)
    || (format.pix !== pixels && format.pix !== 'scale='+w+':'+h+':flags=lanczos,setsar=1,'+pixels)) return null;
  const bits = format.ceiling.bits/2.5, gop = Math.round(2*fps);
  if (!(bits >= 2e6 && bits <= 120e6)) return null;
  const same = (a,b) => a.length === b?.length && a.every((v,i) => v === b[i]);
  for (const quality of ['high','standard']) {
    const pair = mp4ChipDelivery(hlg && format.video.includes('hevc_nvenc') ? 'hevc_nvenc' : 'h264_nvenc', bits, { gop, quality });
    if (same(pair.video,format.video) && same(pair.ceiling.video,format.ceiling.video))
      return { num, den, bits, gop, quality: quality === 'high' ? 1 : 2 };
  }
  return null;
}

function requirePlan(ok) {
  if (!ok) throw new CompositeError('Unsupported CUDA layer plan');
}

// Prefix the first closed IDR with the single SPS/PPS pair checked by avcSamples.
function annexB(description) {
  const avcc = Buffer.from(description, 'base64');
  const end = 8 + avcc.readUInt16BE(6);
  const stop = end+3 + avcc.readUInt16BE(end+1);
  requirePlan(avcc[4] === 255 && avcc[5] === 225 && avcc[end] === 1 && stop <= avcc.length);
  const start = Buffer.from([0,0,0,1]);
  return Buffer.concat([start, avcc.subarray(8,end), start, avcc.subarray(end+3,stop)]);
}

function words(...values) {
  const b = Buffer.alloc(values.length*4);
  values.forEach((v,i) => b.writeInt32LE(v,i*4));
  return b;
}

// v1 is little endian. Each access unit has a 64-bit absolute offset and
// a 32-bit byte count and 1-based presentation rank. No fps approximation.
export function* compositeCommands({ranges,frames,cubes}, cards, indices, markFrames = false) {
  requirePlan(ranges.length && ranges.length <= 32 && frames.length && frames.length <= 4096);
  if (cubes) {
    yield words(cubes.length);
    yield* cubes;
  }
  const last = ranges.map(() => -1);
  frames.forEach((layers,i) => {
    requirePlan(layers.length <= 3 && new Set(layers.map(l => l.movie)).size === layers.length);
    for (const {movie} of layers) last[movie] = i;
  });
  const streams = [];
  for (const [m,{input,offset,size}] of ranges.entries()) {
    const {width,height,packets,description,stamps} = input;
    const meta = cubes ? words(input.kind,input.turn,input.cube) : Buffer.alloc(0);
    requirePlan(last[m] >= 0);
    if (cubes && input.kind >= 2) {
      streams.push({ids:stamps,at:0});
      yield Buffer.concat([words(width,height,0,0,last[m]),meta]);
      continue;
    }
    requirePlan((cubes ? input.kind === 1 : input.limited709) && packets[0]?.key && packets.length <= 65536);
    const prefix = cubes ? input.prefix : annexB(description);
    const table = Buffer.alloc(packets.length*16);
    const lookup = new Map(packets.map(p => p.pts).sort((a,b) => a-b).map((pts,i) => [pts,i+1]));
    requirePlan(lookup.size === packets.length);
    packets.forEach((packet,i) => {
      const pos = offset + packet.offset;
      requirePlan(Number.isSafeInteger(pos) && packet.offset >= 0 && packet.size > 4
        && packet.size <= 12*1024**2 && packet.offset+packet.size <= size);
      table.writeBigUInt64LE(BigInt(pos),i*16);
      table.writeUInt32LE(packet.size,i*16+8);
      table.writeUInt32LE(lookup.get(packet.pts),i*16+12);
    });
    streams.push({ids:stamps.map(pts => lookup.get(pts)), at:0});
    yield Buffer.concat([words(width,height,packets.length,prefix.length,last[m]),meta,prefix,table]);
  }
  let resident = -1;
  for (const [i,layers] of frames.entries()) {
    if (markFrames) yield i;
    const card = indices[i];
    requirePlan(Number.isInteger(card) && card >= -1 && card < cards.length);
    yield words(layers.length,card);
    if (card >= 0 && card !== resident) {
      resident = card;
      const png = Buffer.isBuffer(cards[card]) ? cards[card] : Buffer.from(cards[card],'base64');
      requirePlan(png.length >= 45 && png.length <= 48*1024**2);
      yield words(png.length);
      yield png;
    }
    for (const {movie,params} of layers) {
      const stream = streams[movie], stamp = stream.ids[stream.at++];
      requirePlan((stamp || (stamp === 0 && ranges[movie].input.kind >= 2)) && params.length === 56 && params.every(Number.isFinite));
      const row = Buffer.alloc(232);
      row.writeUInt32LE(movie);
      row.writeUInt32LE(stamp,4);
      params.forEach((v,k) => row.writeFloatLE(v,8+k*4));
      yield row;
    }
  }
  requirePlan(streams.every(s => s.at === s.ids.length));
}

// Only Studio has a live viewer. Its command pipe can otherwise hold hundreds of frames
// before a seek arrives. Keep the helper's eight encoder slots plus one progress batch
// (eight frames, windows.cpp) supplied. Never block an output pipe holding an NVENC lock.
export function compositeFeed(input, cards, indices, { seeking, signal, onFrames }) {
  if (!seeking) return { commands: compositeCommands(input, cards, indices), onFrames };
  let written = 0, wake, responsive = true;
  async function* feed() {
    for (const item of compositeCommands(input, cards, indices, true)) {
      if (typeof item !== 'number') { yield item; continue; }
      signal?.throwIfAborted();
      if (responsive && item - written >= 16) {
        await new Promise(resolve => {
          const resume = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', resume);
            wake = undefined;
            resolve();
          };
          // A driver can buffer more work before reporting progress. Release the
          // window on that segment and leave stall detection to runGrade.
          const timer = setTimeout(() => { responsive = false; resume(); }, 750);
          wake = resume;
          signal?.addEventListener('abort', resume, { once: true });
        });
        signal?.throwIfAborted();
      }
      // Slow seeks share NVDEC with the preview. Keep feeding even during a continuous drag.
      if (responsive && seeking()) await delay(1000 / 24, undefined, { signal });
    }
  }
  return { commands: feed(), onFrames(n) { written = n; wake?.(); onFrames?.(n); } };
}

export async function encodeCuda(plan, file, {rate,format,rateFile,signal,windowsIndex,onFrame,timeoutMs,acceptStream,seeking}) {
  const {width,height} = plan;
  const options = cudaDelivery({w:width,h:height},rate,format);
  requirePlan(options && !rateFile);
  // The helper reads a single compressed access unit at a time. Longer
  // windows never materialize the movie or a sequence of raw frames in RAM.
  const input = await pictureInputs(plan,signal,windowsIndex,1024**3);
  const check = async () => {
    for (const r of input.ranges) {
      signal?.throwIfAborted();
      requirePlan(sampleRevision(await stat(r.file)) === r.revision);
    }
  };
  await check();
  const count = input.frames.length;
  const cards = plan.overlay ? [plan.overlay] : plan.overlays ?? [];
  const indices = plan.overlayIndices ?? Array(count).fill(plan.overlay ? 0 : -1);
  let reported = 0;
  const { commands, onFrames } = compositeFeed(input, cards, indices, { seeking, signal,
    onFrames(n) { while (reported < n) { onFrame(); reported++; } },
  });
  await runNativeComposite(file, {files:input.ranges.map(r => r.file),commands}, {
    ...options,width,height,count,signal,stallMs:timeoutMs,onFrames,
  });
  await check();
  requirePlan(reported === count);
  acceptStream(await checkedCompositeHash(file,{ size:{w:width,h:height},rate,count,signal }));
  return 0;
}
