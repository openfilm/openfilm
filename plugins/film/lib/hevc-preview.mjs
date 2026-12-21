// Original HEVC -> hardware decoder -> native video track. Keep the film's
// ordinary player for playback, audio, unsupported effects and exact exports.
// Retain at most two transient references per moving source. No pixel readback,
// rendered proxies, GOP cache or canvas color conversion.
import {
  commonSamples,
  feedPackets,
  playback,
  playbackPlan,
  seekScheduler,
} from "./hevc-preview-playback.mjs";
import { textureReceiver } from "./hevc-preview-native.mjs";
import { surfacePool } from "./hevc-preview-surfaces.mjs";
import { followVideo } from "./video-effects.mjs";

export { commonSamples };

const lanes = new WeakMap();
let eligible = 0;
const live = new Set();
const busy = new Set();
export const seekingNative = () => busy.size > 0;
const {
  beginMotion,
  captureReference,
  clearReference,
  noteIndex,
  previewStats: surfaceStats,
} = surfacePool({ packetFor, validPicture, present });
const textures = textureReceiver({ packetFor, validPicture, captureReference });
const transferStats = {
  direct: 0,
  assembled: 0,
  verified: 0,
  preemptions: 0,
  heldTicks: 0,
  interruptibleGroups: 0,
  swaps: 0,
};
export const previewStats = () => ({
  ...surfaceStats(),
  ...transferStats,
  ...textures.stats,
});
const MAX_LANES = 6;
const MAX_SPAN = 12 * 1024 * 1024;
let style;
function check(ok) {
  if (!ok) throw new Error("HEVC preview surface unavailable");
}

export function packetFor(index, time) {
  const { order, packets } = index;
  let lo = 0,
    hi = order.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (packets[order[mid]].pts <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo ? order[lo - 1] : -1;
}

// Decode order and presentation order diverge around open GOPs. The index
// already assigns leading pictures to the preceding random-access point.
export function references(index, i) {
  const { packets } = index,
    target = packets[i];
  if (target.seek?.length) return target.seek;
  const list = [];
  for (let j = target.start; j < i; j++) {
    const p = packets[j];
    if (p.pts >= packets[target.start].pts && !p.discardable) list.push(j);
  }
  list.push(i);
  return list;
}

export function indexPreview(c, signal) {
  if (
    typeof VideoDecoder !== "function" ||
    typeof MediaStreamTrackGenerator !== "function" ||
    typeof VideoFrame !== "function" ||
    !c.el.requestVideoFrameCallback ||
    !c.el.muted ||
    (navigator.deviceMemory && navigator.deviceMemory < 8) ||
    c.gradedSrc ||
    c.el.videoWidth * c.el.videoHeight < 3840 * 2160
  )
    return;
  const src = c.el.currentSrc;
  if (!src || lanes.has(c)) return;
  const url = new URL(src);
  if (url.origin !== location.origin || !/\.(mov|mp4|m4v)$/i.test(url.pathname))
    return;
  try {
    const frame = new VideoFrame(c.el);
    try {
      if (
        frame.colorSpace.primaries !== "bt2020" ||
        frame.colorSpace.transfer !== "hlg"
      )
        return;
    } finally {
      frame.close();
    }
  } catch {
    return;
  }
  const path = new URL("__film/hevc-index", location.href);
  path.searchParams.set("of", url.pathname);
  const lane = { c, src, signal, path };
  lanes.set(c, lane);
  signal.addEventListener(
    "abort",
    () => {
      release(lane);
      c.el.removeAttribute("data-film-hlg");
      lanes.delete(c);
    },
    { once: true }
  );
  lane.ready = Promise.all([
    fetch(path, { signal, cache: "no-store" }).then((r) =>
      r.ok ? r.json() : null
    ),
    fetch(src, { method: "HEAD", signal, cache: "no-store" }).then((r) =>
      r.headers.get("x-openfilm-media-id")
    ),
  ])
    .then(([index, identity]) => {
      if (!index || signal.aborted || identity !== index.identity) return false;
      if (!style) {
        style = document.head.appendChild(document.createElement("style"));
        style.textContent =
          "video[data-film-stream-source]{visibility:hidden!important}" +
          "@media (dynamic-range:high){video[data-film-hlg]{dynamic-range-limit:no-limit}}";
      }
      c.el.setAttribute("data-film-hlg", "");
      lane.index = index;
      // Start the Windows device and transforms when an eligible group
      // becomes visible. No packets are read and no shared slots allocated
      // by this probe. The host expires the idle worker after 1.8 seconds.
      if (index.width === 3840 && index.height === 2160 && index.selective) {
        if (++eligible === 3 && !document.hidden) textures.connect();
        signal.addEventListener("abort", () => eligible--, { once: true });
      }
      noteIndex(index.engine);
      return true;
    })
    .catch(() => false)
    .then((ok) => {
      if (!ok) lane.failed = true;
      return ok;
    });
}

export function previewSurface(c) {
  const lane = lanes.get(c);
  return lane?.visible ? lane.video : c.el;
}

// Known inclusive start of the last picture before an exclusive trim.
// Narrow or ambiguous packets retain the conservative seek guard.
export function lastPicture(c, edge) {
  const lane = lanes.get(c);
  if (!lane?.index || lane.failed || lane.src !== c.el.currentSrc) return null;
  const i = packetFor(lane.index, Math.floor(edge * 1e6) - 1);
  if (i < 0) return null;
  const t = lane.index.packets[i].pts / 1e6;
  return edge - t >= 0.018 && edge - t < 0.05 ? t : null;
}

function restore(lane) {
  if (!lane.parked || lane.signal.aborted) return;
  const v = lane.c.el;
  lane.parked = false;
  v.preload = "auto";
  v.src = lane.src;
}

function stopDecoder(lane) {
  clearReference(lane);
  clearTimeout(lane.idle);
  lane.playing?.close();
  lane.playing = null;
  lane.cueAbort?.abort();
  lane.cueAbort = null;
  if (lane.decoder && lane.decoder.state !== "closed") lane.decoder.close();
  lane.decoder = null;
  lane.prefix = null;
  if (lane.back) {
    lane.back.cancel?.();
    if (lane.back.video) disposeTrack(lane.back);
    lane.back = null;
  }
  lane.native = false;
  lane.interrupted = false;
}

function release(lane) {
  lane.busy?.abort();
  lane.busy = null;
  stopDecoder(lane);
  restore(lane);
  live.delete(lane);
  lane.visible = false;
  lane.c.el.removeAttribute("data-film-stream-source");
  lane.cancel?.();
  lane.pending?.close();
  lane.pending = null;
  if (lane.video) disposeTrack(lane);
  lane.shown = null;
  lane.cue = null;
  lane.resuming = false;
}

export function leavePreview(c) {
  const lane = lanes.get(c);
  if (lane && (lane.busy || live.has(lane))) release(lane);
}

// On the first playback tick position the original player behind the held
// HDR surface. A paused MediaStream may be flattened by Chromium to BGRA.
// Stop writing instead, until the player's own first picture is ready.
export function resumePlayer(c, want) {
  const lane = lanes.get(c);
  if (lane?.busy) {
    lane.busy.abort();
    lane.busy = null;
    if (!lane.visible) release(lane);
  }
  if (!lane?.visible) return true;
  const v = c.el;
  if (!lane.resuming) {
    stopDecoder(lane);
    lane.resuming = true;
    restore(lane);
    if (lane.cue == null || Math.abs(lane.cue - want) > 0.08)
      v.currentTime = want;
  }
  if (!v.error && (v.seeking || v.readyState < 2)) return false;
  release(lane);
  return true;
}

function openDecoder(lane) {
  if (lane.decoder?.state === "configured") return;
  const { index } = lane;
  const decoder = (lane.decoder ??= new VideoDecoder({
    output(frame) {
      if (lane.decoder === decoder && lane.playing)
        return lane.playing.output(frame);
      if (lane.decoder === decoder && captureReference(lane, frame)) return;
      if (
        lane.decoder !== decoder ||
        frame.timestamp !== lane.wanted ||
        lane.pending
      )
        frame.close();
      else lane.pending = frame;
    },
    error() {
      if (lane.decoder !== decoder) return;
      if (lane.playing) lane.playing.close();
      else lane.failed = true;
    },
  }));
  decoder.configure({
    codec: index.codec,
    codedWidth: index.width,
    codedHeight: index.height,
    hardwareAcceleration: "prefer-hardware",
    optimizeForLatency: true,
    rotation: index.rotation,
    description: Uint8Array.from(atob(index.description), (c) =>
      c.charCodeAt(0)
    ),
  });
}

function disposeTrack(lane) {
  lane.track.stop();
  lane.writer.abort().catch(() => {});
  lane.video.srcObject = null;
  lane.video.remove();
  lane.video = null;
}
function openTrack(lane, owner = lane) {
  // Do not write until the stream has a sink. Waiting for play() instead
  // would deadlock because playback needs the first submitted frame.
  if (lane.video) return;
  check(live.has(owner) || live.size < MAX_LANES);
  const video = document.createElement("video");
  const track = new MediaStreamTrackGenerator({ kind: "video" });
  try {
    lane.writer = track.writable.getWriter();
  } catch (error) {
    track.stop();
    throw error;
  }
  live.add(owner);
  lane.video = video;
  lane.track = track;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute("data-film-hlg", "");
  video.style.pointerEvents = "none";
  video.style.visibility = "hidden";
  lane.loaded = new Promise((resolve) =>
    video.addEventListener("loadstart", resolve, { once: true })
  );
  video.srcObject = new MediaStream([track]);
  void video.play().catch(() => {
    if (owner.video === video || owner.back?.video === video)
      owner.failed = true;
  });
}

// Keep only the start of one compressed request while the pointer moves.
// No decoded frame, previous GOP or guessed target is retained. A different
// request can only use consecutive samples of the identical dependency list.
const START_BYTES = 2 * 1024 ** 2;
const START_COUNT = 8;

async function request(lane, signal, i, list, first, end, skip) {
  const { index, src } = lane;
  let packed = false,
    r;
  if (index.selective && index.packets[i].seek) {
    const url = new URL("hevc-packets", lane.path);
    url.searchParams.set("of", lane.path.searchParams.get("of"));
    url.searchParams.set("identity", index.identity);
    url.searchParams.set("frame", String(i));
    if (skip) url.searchParams.set("skip", String(skip));
    r = await fetch(url, { signal, cache: "no-store" });
    packed = r.status === 200;
  }
  if (!packed) {
    check(end - first.offset <= MAX_SPAN);
    r = await fetch(src, {
      headers: { Range: "bytes=" + first.offset + "-" + (end - 1) },
      cache: "no-store",
      signal,
    });
    check(
      r.status === 206 &&
        r.headers.get("x-openfilm-media-id") === index.identity &&
        r.headers.get("content-range") ===
          "bytes " + first.offset + "-" + (end - 1) + "/" + index.bytes
    );
  }
  const expected = packed
    ? list.reduce((n, j) => n + index.packets[j].size, 0)
    : end - first.offset;
  check(
    expected <= MAX_SPAN && Number(r.headers.get("content-length")) === expected
  );
  return { r, packed, expected };
}

async function parkPlayer(lane, signal, current) {
  if (!lane.visible) {
    await lane.loaded;
    check(!signal.aborted && !lane.signal.aborted);
    lane.pending = new VideoFrame(lane.c.el);
    await present(lane);
  }
  check(!signal.aborted && !lane.signal.aborted);
  if (current()) check(showPreview(lane.c, true));
}

async function decode(lane, time, signal, park, current, moving, submit) {
  check((await lane.ready) && !lane.failed && !signal.aborted);
  if (!current()) return;
  const { index, src } = lane,
    i = packetFor(index, time);
  check(
    i >= 0 &&
      (lane.parked || src === lane.c.el.currentSrc || src === lane.c.el.src)
  );
  const p = index.packets[i];
  if (lane.visible && lane.shown === p.pts) {
    // A superseded flush may have been reset even though the next cut
    // wants the still on screen. Keep that lane ready to resume playback.
    if (lane.decoder?.state === "unconfigured") openDecoder(lane);
    return;
  }
  const list = references(index, i);
  const first = index.packets[list[0]],
    end = p.offset + p.size;
  check(first.key && list.length <= 120 && end > first.offset);
  // A previous batch may already have decoded exactly this dependency.
  // Revalidate against the live source before using it. The host still
  // checks the entire dependency budget and rereads the target bytes.
  if (lane.pending) {
    check(
      moving &&
        lane.visible &&
        lane.parked &&
        p.seek &&
        validPicture(lane.pending, index, p.pts)
    );
    const { r, expected } = await request(
      lane,
      signal,
      i,
      [i],
      p,
      end,
      list.length - 1
    );
    const reader = r.body.getReader();
    let length = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.byteLength;
        check(length <= expected && !signal.aborted);
      }
      check(length === expected && !signal.aborted && !lane.signal.aborted);
      transferStats.verified += length;
    } finally {
      reader.releaseLock();
    }
    return;
  }
  openTrack(lane);
  // Start the transfer immediately, but never allocate the second 4K
  // reference pool until the original picture has reached the stream.
  const handoff =
    park && !lane.parked && (lane.visible || lane.c.el.readyState >= 2);
  const prefix = lane.prefix;
  lane.prefix = null;
  const skip =
    prefix && lane.parked && p.seek ? commonSamples(prefix.ids, list) : 0;
  const chunks = skip ? prefix.chunks.slice(0, skip) : [];
  const held = chunks.reduce((n, chunk) => n + chunk.byteLength, 0);
  const tail = skip ? list.slice(skip) : list;
  const start = index.packets[tail[0]];
  const [response] = await Promise.all([
    request(lane, signal, i, tail, start, end, skip),
    handoff && parkPlayer(lane, signal, current),
  ]);
  await submit(async () => {
    check(!lane.signal.aborted);
    if (!current()) {
      await response.r.body.cancel();
      return;
    }
    openDecoder(lane);
    lane.feeding = signal;
    try {
      await feedSeek(
        lane,
        p,
        tail,
        start,
        response,
        chunks,
        held,
        moving,
        signal
      );
    } finally {
      if (lane.feeding === signal) lane.feeding = null;
    }
  });
  await lane.loaded;
  if (
    moving &&
    response.packed &&
    current() &&
    !signal.aborted &&
    chunks.length
  )
    lane.prefix = { ids: list.slice(0, chunks.length), chunks };
}

async function feedSeek(
  lane,
  p,
  tail,
  start,
  { r, packed, expected },
  chunks,
  held,
  moving,
  signal
) {
  const { index, decoder } = lane;
  lane.wanted = p.pts;
  for (const chunk of chunks) decoder.decode(chunk);
  // Only complete samples enter the decoder. The group still waits for
  // exact lengths, flush and valid pictures from every source.
  await feedPackets(
    r.body.getReader(),
    { expected, packed },
    index.packets,
    tail,
    start.offset,
    signal,
    (packet, data, owned) => {
      check(lane.decoder === decoder && !signal.aborted);
      if (owned) transferStats.assembled += data.byteLength;
      else transferStats.direct += data.byteLength;
      const chunk = new EncodedVideoChunk({
        type: packet.key ? "key" : "delta",
        timestamp: packet.pts,
        data,
        ...(owned ? { transfer: [data.buffer] } : {}),
      });
      decoder.decode(chunk);
      if (
        moving &&
        chunks.length < START_COUNT &&
        (held += chunk.byteLength) <= START_BYTES
      )
        chunks.push(chunk);
    }
  );
  check(lane.decoder === decoder);
  await decoder.flush();
  check(
    !signal.aborted &&
      lane.decoder === decoder &&
      validPicture(lane.pending, index, p.pts)
  );
}

function validPicture(f, index, pts) {
  return (
    f &&
    f.timestamp === pts &&
    f.rotation === index.rotation &&
    f.codedWidth === index.width &&
    f.codedHeight === index.height &&
    f.colorSpace.primaries === "bt2020" &&
    f.colorSpace.transfer === "hlg" &&
    f.colorSpace.matrix === "bt2020-ncl" &&
    f.colorSpace.fullRange === false
  );
}

async function present(lane, frame = lane.pending, optional = false) {
  const { video } = lane;
  if (!frame) return;
  const stamp = frame.timestamp;
  const visible = new Promise((resolve, reject) => {
    const note = (_now, meta) => {
      if (Math.abs(meta.mediaTime * 1e6 - stamp) <= 2) {
        lane.cancel = lane.cancelMotion = null;
        resolve(true);
      } else id = video.requestVideoFrameCallback(note);
    };
    let id = video.requestVideoFrameCallback(note);
    // The exact target wins immediately. Drain only an outstanding write,
    // never wait a refresh for an optional frame the compositor may skip.
    if (optional)
      lane.cancelMotion = () => {
        video.cancelVideoFrameCallback(id);
        lane.cancel = lane.cancelMotion = null;
        lane.shown = null;
        resolve(false);
      };
    lane.cancel = () => {
      video.cancelVideoFrameCallback(id);
      lane.cancel = lane.cancelMotion = null;
      reject(new Error("Presentation cancelled"));
    };
  });
  try {
    const [, seen] = await Promise.all([lane.writer.write(frame), visible]);
    if (!seen) return false;
  } finally {
    frame.close();
    if (lane.pending === frame) lane.pending = null;
  }
  check(video === lane.video && !lane.failed);
  lane.shown = stamp;
  return true;
}

// Commit only complete multi-camera batches. Re-evaluate the CSS at the
// requested film time, including transforms, masks, blend mode and filters.
export function showPreview(c, park = false) {
  const lane = lanes.get(c);
  if (!lane?.video || lane.shown == null || lane.failed) return false;
  lane.visible = true;
  if (!c.el.hasAttribute("data-film-stream-source"))
    c.el.setAttribute("data-film-stream-source", "");
  followVideo(c, lane.video);
  // Avoid retaining two complete 4K decode pools per camera. Keep only
  // the stream after handoff. Playback restores the original behind it.
  if (!lane.parked && (park || live.size >= 3)) {
    lane.cue = null;
    lane.parked = true;
    c.el.preload = "none";
    c.el.removeAttribute("src");
    c.el.load();
  }
  return true;
}

export const needsPlayerCue = () =>
  [...live].some((lane) => lane.visible && !lane.playing);

// Only an explicit play cue can continue a group of parked, muted,
// forward-playing sources. A normal pause still returns the HTML players.
async function continueGroup() {
  const plans = new Map();
  for (const lane of live) {
    const c = lane.c;
    if (
      !lane.visible ||
      !lane.parked ||
      lane.busy ||
      lane.resuming ||
      lane.failed ||
      !c.el.muted ||
      c.row.reverse ||
      c.span.speed !== 1 ||
      !Number.isFinite(c.lastWant) ||
      (!lane.native && lane.decoder?.state !== "configured")
    )
      return false;
    const plan = playbackPlan(
      lane.index,
      lane.shown,
      Math.round(c.span.to * 1e6)
    );
    if (!plan) return false;
    plans.set(lane, plan);
  }
  try {
    for (const lane of plans.keys()) if (lane.native) openDecoder(lane);
  } catch {
    for (const lane of plans.keys()) stopDecoder(lane);
    return false;
  }
  const sessions = new Map();
  for (const [lane, plan] of plans) {
    clearReference(lane);
    clearTimeout(lane.idle);
    lane.playing ??= playback(lane, plan, validPicture, 2);
    sessions.set(lane, lane.playing);
  }
  let timer;
  const ok = await Promise.race([
    Promise.all([...sessions.values()].map((s) => s.ready)).then((results) =>
      results.every(Boolean)
    ),
    // Leave a full second for the original players within Studio's
    // 1.5-second stage deadline, including IPC and a scheduling margin.
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), 380);
    }),
  ]);
  clearTimeout(timer);
  // A later seek owns the surface now. Never cue over its player.
  if ([...sessions].some(([l, s]) => l.playing !== s)) {
    for (const [lane, session] of sessions) {
      if (lane.playing === session && !lane.busy)
        cuePlayer(lane, lane.c.lastWant);
    }
    return true;
  }
  if (!ok || [...sessions.values()].some((s) => s.signal.aborted)) {
    for (const lane of sessions.keys()) stopDecoder(lane);
    return false;
  }
  // A play cue may be cancelled before the first clock tick.
  for (const lane of sessions.keys())
    lane.idle = setTimeout(() => cuePlayer(lane, lane.c.lastWant), 1600);
  return true;
}

// Submit the ready video textures together, before per-layer style work.
export function rollPreviews(choose, nudge) {
  if (!live.size) return;
  const selected = new Map();
  for (const lane of live) {
    if (!lane.playing || !lane.visible) continue;
    const want = choose(lane.c);
    if (want == null) return;
    const time = Math.round((want + nudge) * 1e6);
    if (!lane.playing.canTick(time)) return;
    selected.set(lane, { want, time });
  }
  const rolling = new Set();
  if (
    selected.size >= 3 &&
    [...selected].some(([l, { time }]) => !l.playing.available(time))
  ) {
    for (const lane of selected.keys()) rolling.add(lane.c);
    transferStats.heldTicks++;
    return rolling;
  }
  for (const [lane, { want, time }] of selected) {
    clearTimeout(lane.idle);
    if (lane.playing.tick(time)) {
      lane.c.lastWant = want;
      rolling.add(lane.c);
    }
  }
  return rolling;
}

// Studio calls this before starting the audio clock. Reuse any idle cue
// already in progress. A new seek, tab close or decoder failure must never
// leave an old play request waiting for a player which no longer exists.
export async function cuePreviews() {
  if (live.size >= 3 && (await continueGroup())) return true;
  const waiting = [];
  for (const lane of [...live]) {
    if (
      !lane.visible ||
      lane.busy ||
      lane.resuming ||
      !Number.isFinite(lane.c.lastWant)
    )
      continue;
    if (!lane.cueAbort || lane.cueAbort.signal.aborted)
      cuePlayer(lane, lane.c.lastWant);
    const signal = lane.cueAbort?.signal;
    if (!signal || signal.aborted) continue;
    waiting.push(
      new Promise((resolve) => {
        const finish = () => {
          clearTimeout(deadline);
          signal.removeEventListener("abort", finish);
          resolve();
        };
        const deadline = setTimeout(finish, 1000);
        signal.addEventListener("abort", finish, { once: true });
      })
    );
  }
  await Promise.all(waiting);
  return true;
}

function cuePlayer(lane, want) {
  if (!lane.visible || lane.busy || lane.resuming || lane.signal.aborted)
    return;
  stopDecoder(lane);
  restore(lane);
  const v = lane.c.el;
  const controller = (lane.cueAbort = new AbortController());
  const handBack = () => {
    if (
      lane.busy ||
      lane.resuming ||
      v.seeking ||
      v.readyState < 2 ||
      !lane.visible
    )
      return;
    // The ordinary player must already own the same HDR picture. Keep
    // the stream visible if it landed on an adjacent VFR packet.
    try {
      const f = new VideoFrame(v);
      try {
        if (
          Math.abs(f.timestamp - lane.shown) > 2 ||
          f.rotation !== lane.index.rotation ||
          f.colorSpace.primaries !== "bt2020" ||
          f.colorSpace.transfer !== "hlg"
        )
          return;
      } finally {
        f.close();
      }
    } catch {
      return;
    }
    release(lane);
  };
  for (const event of ["seeked", "loadeddata", "canplay"])
    v.addEventListener(event, handBack, { signal: controller.signal });
  lane.cue = want;
  v.currentTime = want;
}

// Only one set of reference pools may be in flight. A user can commit a
// point while a drag is decoding. Drain the in-flight work, skip stale
// presentation and use the same six decoders for only the newest request.
let flight, preempt;
export async function seekPreviews(
  targets,
  current,
  nudge,
  moving = false,
  share = false
) {
  while (flight) {
    if (!moving) preempt?.(targets);
    await flight;
    if (!current()) return null;
  }
  flight = runBatch(targets, current, nudge, moving, share);
  try {
    return await flight;
  } finally {
    flight = null;
  }
}

async function runBatch(targets, current, nudge, moving, share) {
  const batch = [];
  for (const [c, want] of targets) {
    const lane = lanes.get(c);
    if (
      !lane ||
      lane.failed ||
      lane.signal.aborted ||
      lane.resuming ||
      !c.el.paused ||
      (!lane.visible && c.el.seeking)
    )
      continue;
    if (!lane.visible && Math.abs(c.el.currentTime - want) < 0.04) continue;
    batch.push([lane, want]);
    if (batch.length === MAX_LANES) break;
  }
  if (!batch.length) return null;
  const stop = new AbortController();
  busy.add(stop);
  // A newer commit may invalidate a moving seek while a read/flush is
  // pending. Cancel only that work. The track and presentation deadline
  // remain live until any optional write has drained.
  const work = new AbortController();
  const { signal } = work;
  const submit = seekScheduler(signal);
  const deadline = setTimeout(() => stop.abort(), 1200);
  const valid = () =>
    !stop.signal.aborted &&
    batch.every(([l]) => l.busy === stop && !l.signal.aborted);
  const cancelled = new Promise((_, reject) =>
    stop.signal.addEventListener(
      "abort",
      () => {
        work.abort();
        reject(new Error("Seek cancelled"));
      },
      { once: true }
    )
  );
  for (const [lane] of batch) {
    if (lane.playing) {
      stopDecoder(lane);
      // A previous writer can still finish after this pause. Always
      // submit and confirm the requested still behind its final write.
      lane.shown = null;
    }
    lane.busy = stop;
    lane.c.onPresented?.(true);
    lane.c.lastWant = undefined;
    clearTimeout(lane.idle);
    lane.cueAbort?.abort();
  }
  let motion;
  try {
    if (batch.length >= 3) textures.connect();
    // A hardware MFT drain cannot be reset from the browser. Once the
    // pointer interrupts a group, stay on resettable decoders for this
    // gesture, until the next idle handoff. Avoid alternating GPU pools.
    const interrupted = batch.some(([l]) => l.interrupted);
    const useNative = textures.available() && !interrupted;
    if (interrupted && batch.length >= 3) transferStats.interruptibleGroups++;
    motion = beginMotion(
      batch,
      nudge,
      moving && batch.length === targets.size && share,
      () => valid() && current(),
      useNative
    );
    if (moving && batch.every(([l]) => l.visible && l.parked)) {
      preempt = (next) => {
        if (
          current() ||
          !valid() ||
          signal.aborted ||
          batch.some(([lane]) => !next.has(lane.c))
        )
          return;
        transferStats.preemptions++;
        for (const [lane] of batch) lane.interrupted = true;
        work.abort();
        motion.close();
        for (const [lane] of batch) {
          // The new seek always starts from a verified random-access
          // point. Reset drops pending output without destroying the track.
          if (lane.feeding === signal && lane.decoder?.state === "configured")
            lane.decoder.reset();
        }
      };
    }
    // A promoted picture can follow its reference in less than one
    // refresh. Chromium may acknowledge the new PTS while Viz still
    // paints the previous surface for a subset of the cameras. Stage
    // this group on separate tracks, then flip them in one JS task.
    const swap =
      batch.length >= 3 &&
      batch.every(([l]) => l.visible && l.pending && l.parked);
    if (swap) for (const [lane] of batch) openTrack((lane.back ??= {}), lane);
    const native = useNative && textures.decode(batch, nudge, signal);
    if (!(native && (await native)) && !signal.aborted)
      await Promise.race([
        cancelled,
        Promise.all(
          batch.map(async ([lane, t]) => {
            try {
              await decode(
                lane,
                Math.round((t + nudge) * 1e6),
                signal,
                batch.length >= 3,
                current,
                moving,
                submit
              );
            } catch (error) {
              // A reset rejects flush. Drain every cancelled read before
              // another operation can claim this decoder or its pending frame.
              if (stop.signal.aborted || !signal.aborted || lane.failed)
                throw error;
            }
          })
        ),
      ]);
    preempt = null;
    motion.close();
    if (motion.done) await Promise.race([cancelled, motion.done]);
    check(valid());
    if (signal.aborted || !current()) {
      for (const [lane] of batch) {
        clearReference(lane);
        lane.pending?.close();
        lane.pending = null;
      }
      return null;
    }
    await Promise.race([
      cancelled,
      Promise.all(
        batch.map(async ([lane]) => {
          if (!swap) return present(lane);
          const back = lane.back;
          await back.loaded;
          check(valid() && lane.back === back && !lane.failed);
          const frame = lane.pending;
          lane.pending = null;
          return present(back, frame);
        })
      ),
    ]);
    check(valid());
    if (!current()) {
      for (const [lane] of batch) clearReference(lane);
      return null;
    }
    if (swap) {
      check(batch.every(([l]) => !l.failed && l.back?.video));
      for (const [lane] of batch) {
        const back = lane.back;
        const old = {};
        for (const key of ["video", "track", "writer", "loaded", "shown"]) {
          old[key] = lane[key];
          lane[key] = back[key];
        }
        lane.back = old;
      }
      for (const [lane] of batch) {
        lane.back.video.style.visibility = "hidden";
        followVideo(lane.c, lane.video);
      }
      transferStats.swaps++;
    }
    const prepared = new Map();
    for (const [lane, want] of batch) {
      prepared.set(lane.c, want);
      lane.c.lastWant = want;
      // Once the pointer settles, cue the original under the held frame.
      // Consecutive jumps cancel the cue before any extra decoding starts.
      lane.idle = setTimeout(() => cuePlayer(lane, want), 180);
    }
    return prepared;
  } catch {
    // Transient I/O or a timeout must not permanently disable the other
    // cameras. The decoder error callback marks unsupported tracks alone.
    stop.abort();
    for (const [lane] of batch) if (lane.busy === stop) release(lane);
    return null;
  } finally {
    preempt = null;
    motion?.close();
    clearTimeout(deadline);
    busy.delete(stop);
    for (const [lane] of batch) if (lane.busy === stop) lane.busy = null;
  }
}
