// @ts-check
import { execFile } from 'node:child_process';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { aborted, promisify } from 'node:util';
import { eachLimited } from 'openfilm/kernel/server/clone';
import { workGate } from './work-gate.mjs';

const probeFile = promisify(execFile);
const clockSlot = workGate(2);

/** Only offer an additional linked-media launcher for a complete, verified 30p movie.
 * Its last repeated exposure must still fall on the same source frame at the fractional project rate.
 * @param {ReturnType<import('./otio.mjs').otioDocument>} document @param {AbortSignal} signal */
export async function linkedBlenderClock(document, signal) {
  return completeMovieClock(document, signal);
}

/** A whole movie and its audio can use the same verified clock in both linked and portable packages.
 * @param {ReturnType<import('./otio.mjs').otioDocument>} document @param {AbortSignal} signal @param {string} [staging] */
async function completeMovieClock(document, signal, staging) {
  const fps = document.metadata.openfilm.fps;
  if (![24_000 / 1_001, 24, 25, 50, 60_000 / 1_001, 60].includes(fps)) return;
  const tracks = document.tracks.children;
  const [video, audio] = tracks;
  if (tracks.length !== 2 || video.kind !== 'Video' || audio.kind !== 'Audio'
      || video.children.length !== 1 || audio.children.length !== 1 || !video.enabled || !audio.enabled) return;
  const [picture, sound] = [video.children[0], audio.children[0]];
  if (!('media_references' in picture) || !('media_references' in sound)) return;
  const name = picture.media_references.MAIN.target_url;
  const frames = picture.source_range.duration.value;
  if (staging !== undefined ? !/^media\/[^/\\]+\.mp4$/i.test(name) : !isAbsolute(name) || !/\.mp4$/i.test(name)) return;
  if (!Number.isSafeInteger(frames) || frames < 2 || frames > 240
      || document.tracks.source_range.duration.value !== Math.round(frames * fps / 30) || !picture.metadata.openfilm.link_group
      || picture.metadata.openfilm.link_group !== sound.metadata.openfilm.link_group) return;
  for (const clip of [picture, sound]) {
    const ref = clip.media_references.MAIN;
    if (ref.target_url !== name || clip.effects.length || !clip.enabled) return;
    for (const range of [ref.available_range, clip.source_range]) {
      if (range.start_time.value !== 0 || range.duration.value !== frames
          || range.start_time.rate !== 30 || range.duration.rate !== 30) return;
    }
  }
  const budget = AbortSignal.any([signal, AbortSignal.timeout(1500)]);
  try {
    const release = await clockSlot(budget);
    // Keep the shared permit until any pending file-system operation has actually exited.
    const pending = movieClock(staging === undefined ? name : join(staging, name), frames, budget).finally(release);
    const proof = await Promise.race([pending, aborted(budget, pending)]);
    budget.throwIfAborted();
    return proof;
  } catch {
    signal.throwIfAborted();
    return;
  }
}

/** Blender 5.3's OTIO importer resolves plain media paths against its process directory.
 * Start a separate Blender on the package, so opening it never replaces a user's active scene. */
export const OPEN_IN_BLENDER = 'Open in Blender.command';

/** @param {string} title @param {string} program Our static Blender import code. */
export function openInBlenderCommand(title, program) {
  const document = "'" + (title + '.otio').replaceAll("'", "'\\''") + "'";
  return `#!/bin/sh
set -eu
CDPATH= cd -P -- "$(dirname -- "$0")"
program=$(/bin/cat <<'OPENFILM_BLENDER_PYTHON'
${program}
OPENFILM_BLENDER_PYTHON
)
for blender in "/Applications/Blender.app/Contents/MacOS/Blender" "$HOME/Applications/Blender.app/Contents/MacOS/Blender" "$(command -v blender || true)"; do
  if [ -x "$blender" ]; then
    exec "$blender" --factory-startup --disable-autoexec --python-exit-code 1 --python-expr "$program" -- ${document}
  fi
done
echo 'Install Blender with native OpenTimelineIO import in Applications, then open this file again.' >&2
exit 1
`;
}

/** Stamp only a short, copied 30 fps movie with a physically verified uniform presentation clock.
 * Blender can then reproduce non-integer source cuts without guessing from an average stream rate.
 * @param {ReturnType<import('./otio.mjs').otioDocument>} document @param {string} staging @param {AbortSignal} signal */
export async function confirmBlenderMovieClocks(document, staging, signal) {
  const fps = document.metadata.openfilm.fps;
  // Blender 5.3 imports one source frame per timeline frame even when a whole 30p clip changes rate.
  // A complete pair is disjoint from the trimmed clips scanned below. Exact double-rate needs no probe.
  if (fps !== 60) {
    const whole = await completeMovieClock(document, signal, staging);
    if (whole) {
      Object.assign(document.metadata.openfilm, { complete_30_fps: whole });
      return;
    }
  }
  if (fps !== 25 && fps !== 24_000 / 1_001) return;
  /** @type {Map<string, { frames: number, references: object[] }>} */
  const files = new Map();
  for (const track of document.tracks.children) {
    if (track.kind !== 'Video') continue;
    for (const clip of track.children) {
      if (!('media_references' in clip) || clip.effects.length || !clip.metadata.openfilm.link_group) continue;
      const ref = clip.media_references.MAIN;
      const { rate, value: frames } = ref.available_range.duration;
      const cut = clip.source_range;
      if (rate !== 30 || !Number.isInteger(frames) || frames < 2 || frames > 600
          || (cut.start_time.value === 0 && cut.duration.value === frames)) continue;
      const name = ref.target_url;
      if (isAbsolute(name) || !name.startsWith('media/') || name.split('/').includes('..')) continue;
      const entry = files.get(name);
      if (entry) entry.references.push(ref.metadata);
      else files.set(name, { frames, references: [ref.metadata] });
    }
  }
  if (!files.size) return;

  // Spend at most one optional preparation window for the whole project. On expiry all of
  // its references retain the ordinary OTIO layout regardless of their traversal order.
  const budget = AbortSignal.any([signal, AbortSignal.timeout(1500)]);
  const proofs = new Map();
  try {
    const scan = eachLimited([...files], 2, async ([name, entry]) => {
      const release = await clockSlot(budget);
      try {
        const proof = await movieClock(join(staging, name), entry.frames, budget);
        if (proof) proofs.set(name, proof);
      } finally {
        release();
      }
    });
    // File-system metadata reads can stay in the kernel after abort. Late reads never touch the
    // document. Their two shared slots stay occupied until they actually return.
    await Promise.race([scan, aborted(budget, proofs)]);
    budget.throwIfAborted();
  } catch (error) {
    signal.throwIfAborted();
    if (!budget.aborted) throw error;
    return;
  }
  for (const [name, proof] of proofs) {
    for (const metadata of files.get(name)?.references ?? []) {
      Object.assign(metadata, { openfilm: { constant_30_fps: proof } });
    }
  }
}

/** @param {string} path @param {number} frames @param {AbortSignal} signal */
async function movieClock(path, frames, signal) {
  try {
    const info = await stat(path);
    signal.throwIfAborted();
    // This optional verification must not scan large media or decode the movie.
    if (!info.isFile() || info.size > 8 * 1024 * 1024) return;
    const { stdout } = await probeFile('ffprobe', ['-v', 'error', '-select_streams', 'v',
      '-show_entries', 'stream=codec_name,field_order,time_base,start_pts:packet=pts,duration', '-of', 'json', path],
      { windowsHide: true, maxBuffer: 128 * 1024, timeout: 1500, signal });
    const { streams, packets } = parseFfprobeJson(stdout);
    if (streams?.length !== 1 || packets?.length !== frames) return;
    const [v] = streams;
    if (!['h264', 'prores'].includes(v.codec_name) || v.field_order !== 'progressive' || v.start_pts !== 0) return;
    const [n, d] = String(v.time_base).split('/').map(Number);
    const step = d / (30 * n);
    if (!Number.isSafeInteger(step) || step < 1) return;
    // AVC packets can be stored out of presentation order. Every displayed PTS and its duration must agree.
    packets.sort((/** @type {{ pts: number }} */ a, /** @type {{ pts: number }} */ b) => a.pts - b.pts);
    if (!packets.every((/** @type {{pts: number, duration: number}} */ p, /** @type {number} */ i) => p.pts === i * step && p.duration === step)) return;
    const bytes = await readFile(path, { signal });
    signal.throwIfAborted();
    const after = await stat(path);
    signal.throwIfAborted();
    if (bytes.length !== info.size || after.dev !== info.dev || after.ino !== info.ino
        || after.size !== info.size || after.ctimeMs !== info.ctimeMs || after.mtimeMs !== info.mtimeMs) return;
    return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: info.size, frames };
  } catch {
    signal.throwIfAborted();
    return undefined;
  }
}
