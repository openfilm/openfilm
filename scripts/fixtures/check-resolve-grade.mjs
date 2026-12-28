// node scripts/fixtures/check-resolve-grade.mjs <base.mp4> <graded.mp4> <new report.json>
// Three 24-frame shots in order: warm, cool, monochrome. Requires ffmpeg and ffprobe on PATH.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

assert.equal(process.argv.length, 5, 'Usage: node scripts/fixtures/check-resolve-grade.mjs <base.mp4> <graded.mp4> <new report.json>');
const [base, graded, output] = process.argv.slice(2).map(file => resolve(file));
assert.ok(!existsSync(output) && /\.json$/i.test(output), 'Choose a new JSON report path');
const width = 1920, height = 1080, fps = 24, frames = 72;
const pixels = width * height, bytes = pixels * 3;
const cuts = [24, 48];
const report = { passed: false, base, graded, width, height, fps, frames, expectedCuts: cuts, clips: [], failures: [] };
const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;

function probe(file) {
  assert.ok(statSync(file).isFile(), 'Expected a file: ' + file);
  const fields = 'stream=index,codec_type,codec_name,codec_tag_string,width,height,avg_frame_rate,duration,time_base,' +
    'pix_fmt,color_space,color_transfer,color_primaries,color_range:stream_tags=timecode:frame=media_type,pts_time,width,height';
  const metadata = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', fields, '-of', 'json', file],
    { windowsHide: true, timeout: 60000, maxBuffer: 4 << 20 }));
  const videos = metadata.streams.filter(s => s.codec_type === 'video');
  assert.ok(videos.length === 1 && metadata.streams.every(s => s.codec_type === 'video' ||
    (s.codec_type === 'data' && s.codec_tag_string === 'tmcd')), 'Expected one silent video, optionally with timecode: ' + file);
  const [video] = videos;
  assert.deepEqual([video.width, video.height, video.avg_frame_rate], [width, height, '24/1'], file);
  assert.ok(Math.abs(Number(video.duration) - frames / fps) < 0.0001, 'Expected a three-second stream: ' + file);
  const decoded = metadata.frames.filter(frame => frame.media_type === 'video');
  assert.equal(decoded.length, frames, 'Wrong frame count: ' + file);
  const pts = decoded.map(frame => Number(frame.pts_time));
  for (const [i, frame] of decoded.entries()) {
    assert.ok(frame.width === width && frame.height === height, 'Unexpected frame size at ' + i + ': ' + file);
    assert.ok(Math.abs(pts[i] - pts[0] - i / fps) < 0.00001, 'Unexpected presentation time at ' + i + ': ' + file);
  }
  return { streams: metadata.streams, pts, decoded: 0, samples: [] };
}

// Full-resolution RGB, Rec.709 luma and mean per-pixel HSV saturation.
// Chroma is max(R,G,B) - min(R,G,B) in 8-bit levels, robust to noise near black.
function measure(rgb, previous) {
  let red = 0, green = 0, blue = 0, chroma = 0, saturation = 0, difference = 0;
  for (let i = 0; i < bytes; i += 3) {
    const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    red += r;
    green += g;
    blue += b;
    const peak = Math.max(r, g, b), range = peak - Math.min(r, g, b);
    chroma += range;
    if (peak) saturation += range / peak;
    if (previous) difference += Math.abs(r - previous[i]) + Math.abs(g - previous[i + 1]) + Math.abs(b - previous[i + 2]);
  }
  return { red: red / pixels, green: green / pixels, blue: blue / pixels,
    luma: (0.2126 * red + 0.7152 * green + 0.0722 * blue) / pixels,
    saturation: saturation / pixels, chroma: chroma / pixels, jump: difference / bytes };
}

// Compare image structure across the grade on a 160x90 grid. Correlation
// tolerates a change in exposure but rejects an unrelated or blank image.
function lumaGrid(rgb) {
  const grid = new Float32Array(pixels / 144);
  let k = 0;
  for (let y = 6; y < height; y += 12) {
    for (let x = 6; x < width; x += 12) {
      const i = (y * width + x) * 3;
      grid[k++] = 0.2126 * rgb[i] + 0.7152 * rgb[i + 1] + 0.0722 * rgb[i + 2];
    }
  }
  return grid;
}

function correlation(a, b) {
  const n = a.length;
  let x = 0, y = 0, xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < n; i++) {
    x += a[i];
    y += b[i];
    xx += a[i] * a[i];
    yy += b[i] * b[i];
    xy += a[i] * b[i];
  }
  const scale = Math.sqrt((n * xx - x * x) * (n * yy - y * y));
  return scale > 0 ? (n * xy - x * y) / scale : 0;
}

// Keep two frames in memory. Each video yields about 448 MB of raw pixels.
async function decode(file, info) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  info.sha256 = hash.digest('hex');
  const child = spawn('ffmpeg', ['-v', 'error', '-xerror', '-nostdin', '-i', file, '-map', '0:v:0',
    '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'], timeout: 90000 });
  const done = new Promise(finish => {
    child.on('error', finish);
    child.on('close', finish);
  });
  const grids = [];
  let rgb = Buffer.allocUnsafe(bytes), previous, offset = 0;
  for await (const chunk of child.stdout) {
    let start = 0;
    while (start < chunk.length) {
      const count = Math.min(bytes - offset, chunk.length - start);
      chunk.copy(rgb, offset, start, start + count);
      offset += count;
      start += count;
      if (offset === bytes) {
        info.samples.push({ frame: info.decoded++, ...measure(rgb, previous) });
        grids.push(lumaGrid(rgb));
        [previous, rgb] = [rgb, previous ?? Buffer.allocUnsafe(bytes)];
        offset = 0;
      }
    }
  }
  assert.equal(await done, 0, 'ffmpeg failed to decode ' + file);
  assert.equal(offset, 0, 'Partial frame: ' + file);
  assert.equal(info.decoded, frames, 'Decoded frame count: ' + file);
  const ranked = [...info.samples].sort((a, b) => b.jump - a.jump);
  info.cuts = ranked.slice(0, 2).map(sample => sample.frame).sort((a, b) => a - b);
  info.largestNonCut = Math.max(...info.samples.filter(sample => !cuts.includes(sample.frame)).map(sample => sample.jump));
  if (info.cuts.some((frame, i) => frame !== cuts[i]) || ranked[1].jump <= ranked[2].jump) {
    report.failures.push('Expected two distinct hard cuts at frames 24 and 48: ' + file);
  }
  return grids;
}

function means(samples) {
  return Object.fromEntries(['red', 'green', 'blue', 'luma', 'saturation', 'chroma']
    .map(key => [key, average(samples.map(s => s[key]))]));
}

function compare(look, index) {
  const start = index * fps, end = start + fps;
  const original = report.original.samples.slice(start, end);
  const adjusted = report.adjusted.samples.slice(start, end);
  const before = means(original), after = means(adjusted);
  const redMinusBlue = adjusted.map((s, i) => (s.red - s.blue) - (original[i].red - original[i].blue));
  const shift = average(redMinusBlue);
  const clip = { look, start, endExclusive: end, before, after, redMinusBlueDelta: shift,
    minDelta: Math.min(...redMinusBlue), maxDelta: Math.max(...redMinusBlue),
    minLumaCorrelation: Math.min(...adjusted.map(s => s.lumaCorrelation)),
    lumaDelta: after.luma - before.luma, saturationDelta: after.saturation - before.saturation };
  if (look === 'monochrome') {
    // Check every frame. Reject a black render and require color in the baseline.
    clip.failedFrames = adjusted.filter((s, i) => original[i].chroma < 5 || s.luma < 5 || s.luma > 250 ||
      s.chroma > 4 || s.chroma > original[i].chroma * 0.15).map(s => s.frame);
    clip.passed = !clip.failedFrames.length && after.saturation < before.saturation * 0.2;
  } else {
    const sign = look === 'warm' ? 1 : -1;
    clip.failedFrames = adjusted.filter((s, i) => sign * redMinusBlue[i] <= 1).map(s => s.frame);
    clip.passed = !clip.failedFrames.length && sign * shift >= 2;
  }
  report.clips.push(clip);
  if (!clip.passed) report.failures.push('Failed ' + look + ' check, frames ' + start + ' through ' + (end - 1));
}

try {
  report.original = probe(base);
  report.adjusted = probe(graded);
  assert.ok(report.original.pts.every((t, i) => Math.abs(t - report.adjusted.pts[i]) < 0.00001),
    'Presentation times changed across the grade');
  const source = await decode(base, report.original);
  const result = await decode(graded, report.adjusted);
  report.structureMismatches = [];
  for (const [i, sample] of report.adjusted.samples.entries()) {
    sample.lumaCorrelation = correlation(source[i], result[i]);
    if (sample.lumaCorrelation < 0.7) report.structureMismatches.push(i);
  }
  if (report.structureMismatches.length) report.failures.push('Low image correlation between source and graded frames');
  ['warm', 'cool', 'monochrome'].forEach(compare);
  report.passed = !report.failures.length;
} catch (error) {
  report.failures.push(error.message);
} finally {
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
if (!report.passed) throw new Error(report.failures.join('\n'));
console.log('PASS: 72 matching frame times, cuts at 24 and 48, warm / cool / monochrome. Report:', output);
