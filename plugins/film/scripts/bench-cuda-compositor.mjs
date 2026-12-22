// Run on a disposable local project. Compare the real render pipeline,
// including audio/mux. A fallback is a failed benchmark, never a fast run.
import assert from 'node:assert/strict';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { render } from '../lib/render.mjs';

const [, , project, repeats = '3', height] = process.argv;
assert.ok(project && /^[1-9]$/.test(repeats), 'Expected project, number of pairs (1–9), optional preview short side');
const root = resolve(project);
const out = mkdtempSync(join(tmpdir(), 'of-compositor-ab-'));
console.log(out);
const tool = (command, args) => execFileSync(command, args, {
  encoding: 'utf8', windowsHide: true, maxBuffer: 32*1024**2,
});
function inspect(file) {
  const {streams} = parseFfprobeJson(tool('ffprobe',['-v','error','-show_entries',
    'stream=codec_type,codec_name,width,height,nb_frames,duration,avg_frame_rate,has_b_frames,pix_fmt,color_range,color_space,color_primaries,color_transfer',
    '-of','json',file]));
  const audio = streams.some(s=>s.codec_type === 'audio')
    ? tool('ffmpeg',['-v','error','-i',file,'-map','0:a','-c','copy','-f','hash','-']).trim() : null;
  return {streams,audio};
}

const runs = [];
for (let i=0; i<Number(repeats); i++) {
  for (const native of i%2 ? [true,false] : [false,true]) {
    const name = (native ? 'cuda-' : 'webgpu-') + i;
    const file = join(out,name+'.mp4');
    const opts = {out:file,fps:30,cudaComposite:native,onProgress() {}};
    if (height) {
      const {readFilmFile} = await import('../lib/film-doc.mjs');
      const {readFileSync} = await import('node:fs');
      const {stage} = readFilmFile(readFileSync(join(root,'film.html'),'utf8')).doc;
      assert.ok(Number(height)>0);
      Object.assign(opts,{workers:1,silent:true,scale:Math.min(1,Number(height)/Math.min(stage.w,stage.h))});
    }
    const start = performance.now();
    const {drawing} = await render([root],opts);
    const ms = Math.round(performance.now()-start);
    const info = inspect(file);
    const count = Number(info.streams.find(s=>s.codec_type === 'video')?.nb_frames);
    assert.ok(count > 0);
    assert.equal(native ? drawing?.cudaCompositeFrames : drawing?.webgpuFrames,count,
      'Unexpected renderer or partial route. '+JSON.stringify(drawing));
    if (runs.length) assert.deepEqual(info,runs[0].info,'Timing, format or compressed audio changed');
    runs.push({name,ms,count,info});
    console.log(name,ms,'ms',count,'frames');
  }
}

// Both inputs have passed the packet clock and duration checks. Compare all
// presentation frames on one exact timebase. The stats files keep every outlier.
const compare = (filter,field) => {
  const args = ['-v','error','-i',join(out,'webgpu-0.mp4'),'-i',join(out,'cuda-0.mp4'),'-filter_complex',
    '[0:v]settb=1/30000[a];[1:v]settb=1/30000[b];[a][b]'+filter+'=stats_file=-','-f','null','-'];
  const raw = tool('ffmpeg',args);
  writeFileSync(join(out,filter+'.txt'),raw);
  const values = raw.trim().split(/\r?\n/).map(line => {
    const value = line.split(field+':')[1]?.split(' ')[0];
    return value === 'inf' ? Infinity : Number(value);
  });
  assert.equal(values.length,runs[0].count);
  assert.ok(values.every(v=>!Number.isNaN(v)));
  const min = Math.min(...values);
  const mean = values.reduce((a,v)=>a+(filter==='psnr'?10**(-v/10):v),0)/values.length;
  return {average:filter==='psnr'?-10*Math.log10(mean):mean, min, worstFrame:values.indexOf(min)};
};
const median = prefix => {
  const values = runs.filter(r=>r.name.startsWith(prefix)).map(r=>r.ms).sort((a,b)=>a-b);
  return (values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2;
};
const webgpu = median('webgpu'), cuda = median('cuda');
const summary = {webgpu,cuda,speedup:webgpu/cuda,ssim:compare('ssim','All'),psnr:compare('psnr','psnr_avg')};
writeFileSync(join(out,'results.json'),JSON.stringify({summary,runs},(_k,v)=>v===Infinity?'inf':v,2));
console.log(summary);
