import assert from 'node:assert/strict';
import { run } from '../check-cut-bridge.mjs';

const bytes = 480 * 270 * 3;

function probe(file) {
  const fields = 'stream=codec_type,codec_name,width,height,avg_frame_rate,duration,channels,sample_rate,start_time,' +
    'pix_fmt,color_range,color_space,color_transfer,color_primaries:frame=media_type,pts_time';
  return JSON.parse(run('ffprobe', ['-show_entries', fields, '-of', 'json', file]));
}

export function picture(file) {
  const { streams, frames } = probe(file);
  const videos = streams.filter(s => s.codec_type === 'video');
  assert.equal(videos.length, 1);
  const [video] = videos, [n, d] = video.avg_frame_rate.split('/').map(Number);
  const fps = n / d, pts = frames.filter(f => f.media_type === 'video').map(f => Number(f.pts_time));
  assert.ok(fps >= 23 && fps <= 61 && pts.length <= 184, 'Expected a short 24–60 fps export');
  assert.equal(video.width * 9, video.height * 16, 'Expected a 16:9 export');
  pts.forEach((time, i) => assert.ok(Math.abs(time - i / fps) < 0.001, 'Unexpected video timestamp at frame ' + i));
  const raw = run('ffmpeg', ['-v', 'error', '-xerror', '-nostdin', '-i', file, '-map', '0:v:0',
    '-vf', 'scale=480:270:flags=area', '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']);
  assert.equal(raw.length, pts.length * bytes);
  const images = pts.map((_, i) => raw.subarray(i * bytes, (i + 1) * bytes));
  const jumps = images.map((frame, i) => i ? mae(frame, images[i - 1]) : 0);
  const cuts = jumps.map((change, i) => ({ change, i })).sort((a, b) => b.change - a.change)
    .slice(0, 2).map(x => x.i).sort((a, b) => a - b);
  return { images, info: { file, streams, fps, pts, count: pts.length, cuts, jumps } };
}

export function mae(a, b) {
  let total = 0;
  for (let i = 0; i < bytes; i++) total += Math.abs(a[i] - b[i]);
  return total / bytes;
}

export function compare(source, frames, expected, tolerance, sourceIds) {
  assert.equal(expected.length, frames.length);
  const errors = [], displaced = [], mismatches = [], matched = [], repeated = [];
  for (const [i, frame] of frames.entries()) {
    const intended = expected[i];
    const direct = mae(frame, source[intended]);
    let best = intended, error = direct;
    for (const offset of [-2, -1, 1, 2]) {
      if (!source[intended + offset]) continue;
      const candidate = mae(frame, source[intended + offset]);
      if (candidate < error) {
        best = intended + offset;
        error = candidate;
      }
    }
    // A rate conversion can encode two copies of one original image with
    // slightly different compression errors. Verify their common source ID.
    if (sourceIds && best !== intended && sourceIds[best] === sourceIds[intended]) {
      repeated.push({ i, intended, best, source: sourceIds[best] });
    } else if (best !== intended) displaced.push({ i, intended, best });
    if (sourceIds) error = direct;
    const wrong = sourceIds ? sourceIds[best] !== sourceIds[intended] : Math.abs(best - intended) > tolerance;
    if (wrong || error >= 10) mismatches.push(i);
    matched.push(best);
    errors.push(error);
  }
  return { expected, matched, tolerance, displaced, repeated, mismatches, errors, worstMAE: Math.max(...errors),
    aligned: frames.length - mismatches.length };
}

// Decode, never play. Use a 48 kHz analysis grid for both 44.1 and 48 kHz exports.
export function sound(file, markers, toleranceMs) {
  const { streams, frames } = probe(file);
  const tracks = streams.filter(s => s.codec_type === 'audio');
  assert.equal(tracks.length, 1, 'Supply a single soundtrack, optionally with --audio');
  const [stream] = tracks;
  assert.ok([1, 2].includes(stream.channels), 'Expected mono or stereo sound');
  const origin = Number(frames.find(f => f.media_type === 'audio')?.pts_time);
  const pcm = run('ffmpeg', ['-nostdin', '-xerror', '-i', file, '-map', '0:a:0', '-ar', '48000', '-f', 'f32le', 'pipe:1']);
  const rate = 48000, span = rate / 200, count = pcm.length / (4 * stream.channels);
  const channels = [];
  for (let c = 0; c < stream.channels; c++) {
    const data = Float32Array.from({ length: count }, (_, i) => pcm.readFloatLE((i * stream.channels + c) * 4));
    const levels = [];
    for (let i = 0; i < count; i += span) {
      let energy = 0;
      const end = Math.min(i + span, count);
      for (let j = i; j < end; j++) energy += data[j] ** 2;
      levels.push(Math.sqrt(energy / (end - i)));
    }
    const peak = Math.max(...levels);
    assert.ok(peak > 0.001, 'Missing audio markers');
    const active = [], quiet = [];
    for (const [index, rms] of levels.entries()) {
      const t = origin + index / 200;
      if (rms > peak * 0.25) {
        if (active.at(-1)?.end === index) active.at(-1).end++;
        else active.push({ start: index, end: index + 1 });
      }
      const margin = (toleranceMs + 15) / 1000;
      if (!markers.some(m => t >= m.time - margin && t < m.time + 0.2 + margin)) quiet.push(rms);
    }
    assert.equal(active.length, 3, 'Expected three isolated test signals');
    const pulses = active.map(({ start, end }, i) => {
      const { id, hz, time } = markers[i];
      const onset = origin + start / 200, offset = origin + end / 200;
      // The central 150 ms contains an integer number of cycles at 440, 660 and 880 Hz.
      const length = 7200, first = start * span + 1200;
      let re = 0, im = 0, energy = 0;
      for (let j = 0; j < length; j++) {
        const angle = 2 * Math.PI * hz * j / rate, sample = data[first + j];
        re += sample * Math.cos(angle);
        im += sample * Math.sin(angle);
        energy += sample * sample;
      }
      const purity = 2 * (re * re + im * im) / (length * energy);
      const errorMs = Math.max(Math.abs(onset - time), Math.abs(offset - time - 0.2)) * 1000;
      assert.ok(purity > 0.95, 'Missing ' + hz + ' Hz marker for ' + id);
      assert.ok(errorMs <= toleranceMs + 1e-6, id + ' audio error: ' + errorMs + ' ms');
      return { id, hz, purity, expected: time, onset, offset, errorMs };
    });
    const quietPeak = Math.max(...quiet);
    assert.ok(quietPeak < peak * 0.05, 'Unexpected sound outside the three markers');
    channels.push({ pulses, peak, quietPeak });
  }
  return { stream, origin, toleranceMs, channels };
}
