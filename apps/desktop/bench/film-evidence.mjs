#!/usr/bin/env node
/**
 * Check a finished edit and its delivery without starting the agent or rendering again.
 * node bench/film-evidence.mjs film.html movie.mp4 [--fps 24 --width 1280 --height 720]
 * With --duration 150 or --min-duration 120 --max-duration 180, compare against the brief separately.
 * Times are seconds. Track counts cover active top-level clips. Overlays and scripted pages may hide others.
 * --load-pages opens trusted dynamic pages in the offline player once to resolve their lengths.
 * Only primary streams are measured. Null loudness means below the meter gate.
 * Errors are delivery checks. Review flags can be intentional creative choices.
 */
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs, promisify } from 'node:util';
import { hasAudio } from 'openfilm/kernel/media-tools';
import { clipEnd, clipLevels, clipSpan, fileOf, kindOf, readFilmFile, readProjectSettings, srcHref } from '../../../plugins/film/lib/film-core.mjs';
import { mediaFacts } from '../../../plugins/film/lib/host.mjs';
import { loudnessOf } from '../../../plugins/film/lib/loudness.mjs';
import { open, overlapWarning } from '../../../plugins/film/lib/shared.mjs';
import { exactRate } from '../../../plugins/film/lib/rate.mjs';

const run = promisify(execFile);
const options = { timeout: 10 * 60_000, windowsHide: true };
const round = value => Math.round(value * 1000) / 1000;
const filters = {
  video: 'blackdetect=d=0.5,freezedetect=n=-60dB:d=1,scdet=t=10',
  audio: 'silencedetect=n=-50dB:d=2',
  cutWindowFrames: 2,
};
const ratio = text => { const [n, d] = text.split('/'); return Number(n) / Number(d); };
const unique = values => [...new Set(values)];
const tracks = clips => unique(clips.map(c => c.track)).length;

// A page may compute its duration in shared JS. Only load trusted projects,
// and use the player's own clock instead of guessing from source text.
async function pageLengths(root) {
  const player = await open(root, { offline: true, playable: true });
  try {
    const spans = await player.film.page.evaluate(() => window.__filmSpans());
    return new Map(spans.map(s => [s.id, s.native]));
  } finally { await player.close(); }
}

async function editOf(film, errors, loadPages) {
  const { doc, problems } = readFilmFile(readFileSync(film, 'utf8'));
  if (!doc) throw new Error(problems.join(' · '));
  const root = dirname(film);
  const clips = [], files = new Map();
  const sources = rows => unique(rows.map(c => files.get(c.id))).length;
  let lengths;
  let duration = 0;
  for (const [track, lane] of doc.tracks.entries()) {
    if (lane.hidden) continue;
    for (const clip of lane.clips) {
      const { id, src, at = 0 } = clip;
      const kind = kindOf(clip);
      const inactive = clip.disabled || (kind === 'sound' && (lane.muted || clip.volume === 0));
      try {
        let facts;
        if (!inactive || clip.time?.length !== 2) {
          const file = fileOf(root, basename(film), srcHref(src));
          if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error('missing source ' + src);
          files.set(id, realpathSync(file));
          if (kind === 'video' || kind === 'sound') {
            facts = await mediaFacts(file);
            if (clip.stream > 1 && !hasAudio(file, clip.stream)) throw new Error('missing audio stream ' + clip.stream + ' in ' + src);
            if (kind === 'video' ? !facts?.w : !facts?.audio) throw new Error('missing ' + kind + ' in ' + src);
          } else if (kind === 'page' && clip.time?.length !== 2) {
            if (!loadPages) throw new Error('Use --load-pages for pages without explicit trims in a trusted project');
            lengths ??= pageLengths(root);
            facts = { duration: (await lengths).get(id) };
          }
        }
        const span = clipSpan(clip, facts?.duration, id);
        const end = clipEnd(clip, span.length);
        duration = Math.max(duration, end);
        if (inactive || end <= at) continue;
        const audio = facts?.audio && !lane.muted && clip.volume !== 0 && !clipLevels(clip, span)?.every(([, v]) => v === 0);
        clips.push({ id, track, kind, src, at, end, from: span.from, to: span.to, ...(audio && { audio: true, stream: clip.stream ?? 1 }) });
      } catch (error) { errors.push(id + ': ' + error.message); }
    }
  }
  const conflict = overlapWarning(clips);
  if (conflict) errors.push(conflict);
  clips.sort((a, b) => a.at - b.at);
  const pictures = clips.filter(c => c.kind !== 'sound');
  const videos = pictures.filter(c => c.kind === 'video');
  const sounds = clips.filter(c => c.audio);
  // Use the reported millisecond grid so floating-point residue cannot create a zero-length gap or a false layer.
  const events = [[round(duration), 0, 0]];
  for (const c of clips) {
    const picture = Number(c.kind !== 'sound'), sound = Number(!!c.audio);
    events.push([round(c.at), picture, sound], [round(c.end), -picture, -sound]);
  }
  const gaps = [];
  let last = 0, visible = 0, layers = 0, peak = 0, mixed = 0;
  for (const [time, picture, sound] of events.sort((a, b) => a[0] - b[0])) {
    if (time > last) {
      peak = Math.max(peak, layers);
      if (layers > 1) mixed += time - last;
      if (!visible && gaps.at(-1)?.[1] === last) gaps.at(-1)[1] = time;
      else if (!visible) gaps.push([last, time]);
    }
    visible += picture;
    layers += sound;
    last = time;
  }
  const ranges = videos.map(c => JSON.stringify([files.get(c.id), c.from, c.to]));
  return { stage: doc.stage, fps: (await readProjectSettings(root)).fps, duration, sourceFiles: sources(clips),
    pictureTracks: tracks(pictures), videoClips: videos.length, videoSources: sources(videos), uniqueVideoRanges: unique(ranges).length,
    audioTracks: tracks(sounds), audioClips: sounds.length, audioSources: sources(sounds),
    embeddedAudioClips: sounds.filter(c => c.kind === 'video').length, peakAudioLayers: peak, audioOverlap: mixed, pictureGaps: gaps, clips };
}

// ffprobe frame rows and FFmpeg filter events are unbounded. Keep just the counters, events and last diagnostic.
async function scan(command, args, read) {
  const probe = command === 'ffprobe';
  const child = spawn(command, args, { ...options, stdio: ['ignore', probe ? 'pipe' : 'ignore', 'pipe'] });
  let tail = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { tail = (tail + chunk).slice(-1024); });
  createInterface({ input: probe ? child.stdout : child.stderr, crlfDelay: Infinity }).on('line', read);
  const [code, signal] = await once(child, 'close');
  if (code !== 0 || (probe && tail.trim())) throw new Error(command + ' ' + (signal || tail.trim().split('\n').at(-1) || 'exit ' + code));
}

// Compare every decoded PTS with the frame grid or the cumulative number of samples already played.
function clock(stream, rate, stats) {
  const audio = stream.codec_type === 'audio';
  const tolerance = Math.min(0.002, ratio(stream.time_base) + 0.000001);
  Object.assign(stats, { index: stream.index, codec: stream.codec_name, frames: 0, offGrid: 0, maxErrorMs: 0 });
  let units = 0;
  return row => {
    const pts = Number(row.pts_time);
    const step = audio ? Number(row.nb_samples) : 1;
    if (!stats.frames) stats.start = pts;
    const expected = units / rate;
    const delta = Math.abs(pts - expected);
    if (!Number.isFinite(delta) || !step || delta > tolerance) {
      if (!stats.offGrid) Object.assign(stats, { firstOffGrid: stats.frames, expectedPts: expected, actualPts: pts });
      stats.offGrid++;
    }
    if (Number.isFinite(delta)) stats.maxErrorMs = Math.max(stats.maxErrorMs, delta * 1000);
    stats.end = pts + (Number(row.duration_time) || step / rate);
    stats.frames++;
    units += step;
  };
}

async function framesOf(file, readers) {
  await scan('ffprobe', ['-v', 'error', '-threads', '2', '-show_entries', 'frame=stream_index,pts_time,duration_time,nb_samples', '-of', 'compact', file], line => {
    if (!line.startsWith('frame|')) return;
    const row = Object.fromEntries(line.split('|').slice(1).map(pair => pair.split('=')));
    readers.get(Number(row.stream_index))?.(row);
  });
}

async function reviewOf(file, video, audio, edit, fps) {
  const detected = [];
  const spans = { black: [], freeze: [], silence: audio ? [] : null };
  await scan('ffmpeg', ['-hide_banner', '-nostats', '-nostdin', '-xerror', '-threads', '2', '-i', file,
    '-map', '0:' + video.index, '-vf', filters.video,
    ...(audio ? ['-map', '0:' + audio.index, '-af', filters.audio] : []), '-f', 'null', '-'], line => {
    if (!/^\[(?:Parsed_)?(?:blackdetect|silencedetect|freezedetect|scdet)/.test(line)) return;
    const cut = /lavfi\.scd\.time:\s*([.0-9e+-]+)/.exec(line);
    if (cut) detected.push(Number(cut[1]));
    for (const [, kind, event, t] of line.matchAll(/(black|freeze|silence)_(start|end):\s*([.0-9e+-]+)/g)) {
      const rows = spans[kind];
      if (event === 'start') rows.push([Number(t), kind === 'silence' ? audio.end : video.end]);
      else if (rows.length) rows.at(-1)[1] = Math.min(rows.at(-1)[1], Number(t));
    }
  });
  // Only hard joins between adjacent video clips have a cut to look for. Dissolves and overlays can differ.
  const videos = edit.clips.filter(c => c.kind === 'video');
  const joins = unique(videos.map(c => c.at)).filter(t => t > 0 && videos.some(c => c.at < t && Math.abs(c.end - t) < 0.5 / fps));
  const extra = [...detected];
  const unconfirmed = joins.filter(t => {
    const i = extra.findIndex(time => Math.abs(time - t) <= filters.cutWindowFrames / fps + 1e-6);
    if (i < 0) return true;
    extra.splice(i, 1);
    return false;
  });
  return { filters, ...spans, cuts: { joins, detected, unconfirmed, extra } };
}

function checkLength(label, actual, { duration, minDuration = duration, maxDuration = duration }, tolerance, errors) {
  if (!Number.isFinite(actual)) return errors.push(label + ' duration unavailable');
  if (actual + tolerance < minDuration || actual - tolerance > maxDuration) {
    const request = duration ?? ((minDuration ?? 0) + '–' + (maxDuration ?? '∞'));
    errors.push(label + ' is ' + round(actual) + ' s, requested ' + request + ' s');
  }
}

export async function inspectFilm(filmPath, moviePath, expected = {}, { loadPages = false } = {}) {
  const errors = [];
  const report = { expected, errors };
  const file = resolve(moviePath);
  try {
    const { duration, minDuration, maxDuration } = expected;
    if (Object.values(expected).some(n => !(Number.isFinite(n) && n > 0))) throw new Error('Expected positive numeric targets');
    if ((duration && (minDuration || maxDuration)) || minDuration > maxDuration) throw new Error('Use either a duration or an ordered range');
    const edit = report.edit = await editOf(resolve(filmPath), errors, loadPages);
    const entries = 'format=duration:stream=index,codec_type,codec_name,time_base,width,height,avg_frame_rate,r_frame_rate,sample_rate,channels'
      + ':stream_disposition=attached_pic,default';
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', entries, '-of', 'json', file], options);
    const { streams, format } = JSON.parse(stdout);
    report.duration = Number(format.duration);
    const videos = streams.filter(s => s.codec_type === 'video' && !s.disposition.attached_pic);
    const sounds = streams.filter(s => s.codec_type === 'audio');
    const v = videos.find(s => s.disposition.default) ?? videos[0];
    const a = sounds.find(s => s.disposition.default) ?? sounds.sort((x, y) => y.channels - x.channels)[0];
    if (!v) throw new Error('Missing video');
    const nominal = ratio(v.r_frame_rate);
    const fps = exactRate(expected.fps ?? edit.fps ?? nominal).fps;
    if (!(fps > 0 && Number.isFinite(fps))) throw new Error('Unknown frame rate');
    const width = expected.width ?? edit.stage.w, height = expected.height ?? edit.stage.h;
    const video = report.video = { streams: videos.length, width: v.width, height: v.height, fps: ratio(v.avg_frame_rate),
      expectedFps: fps, expectedFrames: Math.round(edit.duration * fps) };
    const readers = new Map([[v.index, clock(v, fps, video)]]);
    if (a) {
      report.audio = { streams: sounds.length, channels: a.channels, sampleRate: Number(a.sample_rate) };
      readers.set(a.index, clock(a, report.audio.sampleRate, report.audio));
    } else errors.push('Missing audio');
    await framesOf(file, readers);
    for (const [name, stats] of [['video', video], ['audio', report.audio]]) {
      if (stats && !stats.frames) throw new Error('No decoded ' + name + ' frames');
      if (stats?.offGrid) {
        const actual = Number.isFinite(stats.actualPts) ? round(stats.actualPts) + ' s' : 'no timestamp';
        errors.push(name + ' frame ' + stats.firstOffGrid + ' expected at ' + round(stats.expectedPts) + ' s, got ' + actual);
      }
    }
    if (v.width !== width || v.height !== height) errors.push('Expected ' + width + '×' + height + ', got ' + v.width + '×' + v.height);
    if (!(Math.abs(nominal - fps) < 0.001)) errors.push('Expected ' + round(fps) + ' fps, got ' + round(nominal));
    if (video.frames !== video.expectedFrames) errors.push('Edit requires ' + video.expectedFrames + ' frames, decoded ' + video.frames);
    if (Math.abs(video.end - edit.duration) > 1 / fps) errors.push('Video ends ' + round(video.end - edit.duration) + ' s from the edit end');
    checkLength('Edit', edit.duration, expected, 0.5 / fps, errors);
    checkLength('Video', video.end, expected, 0.5 / fps, errors);
    // Container duration can include a final partial audio block. Allow one video frame here.
    checkLength('Container', report.duration, expected, 1 / fps, errors);
    if (a) {
      const audio = report.audio;
      audio.endMinusVideoMs = (audio.end - video.end) * 1000;
      if (Math.abs(audio.end - video.end) > 1 / fps) errors.push('Audio minus video end is ' + round(audio.endMinusVideoMs) + ' ms');
      const { lufs, peak } = await loudnessOf(file, AbortSignal.timeout(options.timeout));
      audio.lufs = Number.isFinite(lufs) ? lufs : null;
      audio.truePeakDbtp = Number.isFinite(peak) ? peak : null;
    }
    report.review = await reviewOf(file, video, report.audio, edit, fps);
    // A later edit can leave a perfectly decodable movie with the same duration but different content.
    // A copy or touch can also change the timestamp, so ask for review rather than asserting a mismatch.
    report.review.timelineNewerThanMovie = statSync(filmPath).mtimeMs > statSync(file).mtimeMs;
  } catch (error) { errors.push((error.stderr || error.message).trim().split('\n').at(-1)); }
  return JSON.parse(JSON.stringify(report, (_, v) => typeof v === 'number' ? round(v) : v));
}

if (import.meta.main) {
  const number = { type: 'string' };
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    'load-pages': { type: 'boolean' }, width: number, height: number, fps: number, duration: number, 'min-duration': number, 'max-duration': number,
  } });
  const { 'load-pages': loadPages, ...numbers } = values;
  const expected = Object.fromEntries(Object.entries(numbers).map(([k, v]) => [k.replace('-duration', 'Duration'), Number(v)]));
  if (positionals.length !== 2) {
    throw new Error('Usage: film-evidence.mjs film.html movie.mp4 [--fps 24 --width 1280 --height 720] [--duration 150 | --min-duration 120 --max-duration 180]');
  }
  const report = await inspectFilm(...positionals, expected, { loadPages });
  console.log(JSON.stringify(report));
  process.exitCode = report.errors.length ? 1 : 0;
}
