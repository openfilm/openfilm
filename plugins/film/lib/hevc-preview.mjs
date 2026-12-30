// Original HEVC -> hardware decoder -> native video track. Keep the film's
// ordinary player for playback, audio, unsupported effects and exact exports.
// Retain at most two transient references per moving source. No pixel readback,
// rendered proxies, GOP cache or canvas color conversion.
import {
  commonSamples,
  feedPackets,
  playback,
  playbackPlan,
  PLAYBACK_WINDOW,
  seekPage,
  seekScheduler,
} from "./hevc-preview-playback.mjs";
import { textureReceiver } from "./hevc-preview-native.mjs";
import { displayPosition } from "./hevc-preview-near.mjs";
import { motionClock } from "./hevc-preview-motion.mjs";
import { canRejoin, stagePreview } from "./hevc-preview-stage.mjs";
import {
  linger,
  lingers,
  passed,
  pending,
  present,
  surfacePool,
  unlinger,
} from "./hevc-preview-surfaces.mjs";
import { followVideo } from "./video-effects.mjs";
import { alignedAvc, avcReader, avcStats } from "./avc-preview.mjs";

export { commonSamples, linger, lingers, passed, pending, unlinger };

const lanes = new WeakMap();
let candidates = 0;
const live = new Set();
const busy = new Set();
export const seekingNative = () => busy.size > 0;
// A cut can still be showing the outgoing cameras when Play arrives.
// Only the incoming seek can supply the first frame. Let it finish under
// its existing deadline. Recheck the visible group before actual playback.
export function prioritizePlayback() {
  const pending = [...live].filter(lane => lane.busy);
  if (alignedAvc(pending)) return;
  for (const lane of pending) if (lane.avc) lane.busy?.abort();
}
const {
  beginMotion,
  captureReference,
  clearReference,
  noteIndex,
  previewStats: surfaceStats,
} = surfacePool({ packetFor, validPicture, present });
const textures = textureReceiver({ packetFor, validPicture, captureReference });
export const pointerClock = motionClock(undefined, (time, direction) =>
  composition.reverse(time, direction)
);
const composition = stagePreview({
  pointerClock,
  textures,
  packetFor,
  present,
  openTrack,
  disposeTrack,
  cuePlayer,
  warmPlayer,
  parkSource,
  activate(lane) {
    stopDecoder(lane);
    if (lane.video) disposeTrack(lane);
    live.add(lane);
    lane.visible = true;
    lane.native = true;
    conceal(lane);
    parkSource(lane);
  },
  deactivate(lane) {
    clearTimeout(lane.idle);
    live.delete(lane);
    lane.visible = false;
  },
  leave: keep,
  lift,
  enter,
  verify: (lane, _packet, signal) => unchanged(lane, signal),
});
// The clip's own element shows nothing from here until it is released, and
// what was kept over it has gone: a clip that lets others show through it would
// show its player's last picture too.
function conceal(lane) {
  lane.concealed = true;
  if (!lane.c.el.hasAttribute("data-film-stream-source"))
    lane.c.el.setAttribute("data-film-stream-source", "");
}
function reveal(lane) {
  if (lane.c && !lane.concealed && !kept.has(lane))
    lane.c.el.removeAttribute("data-film-stream-source");
}
function parkSource(lane) {
  if (lane.parked) return;
  const v = lane.c.el;
  lane.cue = null;
  lane.parked = true;
  v.preload = "none";
  v.removeAttribute("src");
  v.load();
}
const transferStats = {
  direct: 0,
  assembled: 0,
  verified: 0,
  preemptions: 0,
  heldTicks: 0,
  sceneWarmHits: 0,
  interruptibleGroups: 0,
  swaps: 0,
};
export const previewStats = () => ({
  ...avcStats,
  ...surfaceStats(),
  ...transferStats,
  ...textures.stats,
  ...composition.stats,
});
const MAX_LANES = 6;
const MAX_SPAN = 12 * 1024 * 1024;
let style;
function check(ok) {
  if (!ok) throw new Error("HEVC preview surface unavailable");
}

export function packetFor(index, time) {
  const at = displayPosition(index, time);
  return at < 0 ? -1 : index.order[at];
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

// A picture stored after a key frame and shown before it needs the group
// before. Chromium opens a file at that key frame all the same, and a player
// sought to such a picture shows the key frame in its place.
export function leading(index, i) {
  if (i < 0 || index.avc) return false;
  for (let j = i - 1, from = references(index, i)[0]; j > from; j--)
    if (index.packets[j].key) return true;
  return false;
}

/** The reading of a clip's index, as long as playerMisses cannot tell. */
export function indexing(c) {
  const lane = lanes.get(c);
  return lane && !lane.avc && !lane.index && !lane.failed ? lane.ready : undefined;
}

/** Whether a clip's own player is what shows, on a picture it cannot show. */
export function playerMisses(c, want, nudge) {
  const lane = lanes.get(c);
  if (!lane?.index || lane.failed || lane.visible) return false;
  const i = packetFor(lane.index, Math.round((want + nudge) * 1e6));
  return leading(lane.index, i);
}

/** Whether pictures can be decoded here, beside a clip's own player. */
export const decodesPreviews = () =>
  typeof VideoDecoder === "function" &&
  typeof MediaStreamTrackGenerator === "function" &&
  typeof VideoFrame === "function" &&
  !(navigator.deviceMemory && navigator.deviceMemory < 8);

export function indexPreview(c, signal) {
  if (
    signal.aborted ||
    !decodesPreviews() ||
    !c.el.requestVideoFrameCallback ||
    !c.el.muted ||
    c.gradedSrc ||
    c.el.videoWidth * c.el.videoHeight < 3840 * 2160
  )
    return;
  const src = c.el.currentSrc;
  if (!src || lanes.has(c)) return;
  const url = new URL(src);
  if (url.origin !== location.origin || !/\.(mov|mp4|m4v)$/i.test(url.pathname))
    return;
  let avc = false;
  try {
    const frame = new VideoFrame(c.el);
    try {
      avc = !!window.filmHost?.reuseWakeFrame && !!window.filmHost?.studioPreview &&
        /\.mp4$/i.test(url.pathname) && validAvc(frame) && !c.el.__filmFrom;
      if (!avc && (
        frame.colorSpace.primaries !== "bt2020" ||
        frame.colorSpace.transfer !== "hlg"
      ))
        return;
    } finally {
      frame.close();
    }
  } catch {
    return;
  }
  const path = new URL(avc ? "__film/avc-index" : "__film/hevc-index", location.href);
  path.searchParams.set("of", url.pathname);
  const lane = { c, src, signal, path, avc };
  lanes.set(c, lane);
  // Probe only the device while indexing the third UHD HLG source.
  // The host allocates no shared slots and reads no packets here. Every
  // track still needs its verified index and live identity before decode.
  const candidate = !avc && (
    (c.el.videoWidth === 3840 && c.el.videoHeight === 2160) ||
    (c.el.videoWidth === 2160 && c.el.videoHeight === 3840));
  if (candidate) {
    candidates++;
    if (candidates >= 3 && !document.hidden) textures.connect();
  }
  signal.addEventListener(
    "abort",
    () => {
      if (candidate) candidates--;
      release(lane);
      drop(lane);
      c.el.removeAttribute("data-film-hlg");
      lanes.delete(c);
    },
    { once: true }
  );
  // The player has a picture of its own again (see outdated).
  for (const type of ["loadeddata", "seeked"])
    c.el.addEventListener(type, () => (lane.outdated = false), { signal });
  lane.ready = Promise.all([
    fetch(path, { signal, cache: "no-store" }).then((r) =>
      r.ok ? r.json() : null
    ),
    fetch(src, { method: "HEAD", signal, cache: "no-store" }).then((r) =>
      r.headers.get("x-openfilm-media-id")
    ),
  ])
    .then(([index, identity]) => {
      if (!index || signal.aborted || identity !== index.identity || avc !== !!index.avc) return false;
      if (avc && (index.width !== c.el.videoWidth || index.height !== c.el.videoHeight)) return false;
      if (!style) {
        style = document.head.appendChild(document.createElement("style"));
        style.textContent =
          "video[data-film-stream-source]{visibility:hidden!important}" +
          // Mac uses the same SDR presentation as the ordinary player and export.
          (window.filmHost?.macScrub ? "" : "@media (dynamic-range:high){video[data-film-hlg]{dynamic-range-limit:no-limit}}");
      }
      if (!avc) c.el.setAttribute("data-film-hlg", "");
      lane.index = index;
      noteIndex(index.engine);
      return true;
    })
    .catch(() => false)
    .then((ok) => {
      if (!ok) lane.failed = true;
      return ok;
    });
}

export function invalidateComposite(c) {
  const lane = lanes.get(c);
  return !!lane && composition.invalidate(lane);
}
export function previewSurface(c) {
  const lane = lanes.get(c);
  return lane?.stage?.video ?? (lane?.visible ? lane.video : c.el);
}

/** Whether the file of a clip's own element is away. */
export const parked = (c) => Boolean(lanes.get(c)?.parked);

// Restoring a parked player briefly clears readyState and currentSrc.
// Its index still belongs to this load. The range and final HEAD requests
// must verify the same media revision even during that interval.
export function indexedAvc(c) {
  const lane = lanes.get(c);
  return !!(lane?.avc && lane.index && !lane.failed && !lane.signal.aborted &&
    !c.el.error && c.el.paused && c.el.muted && lane.src === c.el.src &&
    (!c.el.currentSrc || lane.src === c.el.currentSrc));
}

// At a cut an already loaded player can usually seek a few samples
// faster than starting and presenting through another decoder. Only take
// this route for a complete incoming set. The ordinary seek still has
// to land at the exact requested time before the outgoing shot is lifted.
export function shortAvcCue(c, want, nudge) {
  const lane = lanes.get(c);
  if (c.seen || !indexedAvc(c) || lane.reader || c.el.seeking || c.el.readyState < 2) return false;
  const index = lane.index;
  const id = packetFor(index, Math.round((want + nudge) * 1e6));
  return id >= 0 && id - index.packets[id].start < 2 * PLAYBACK_WINDOW;
}

/** Whether a clip's picture is one the preview is made for, wherever it is. */
export function previewable(c) {
  const lane = lanes.get(c);
  // An element without its file has no size.
  const { videoWidth: w, videoHeight: h } =
    !lane?.visible && (lane?.parked || indexedAvc(c))
      ? { videoWidth: lane.index.width, videoHeight: lane.index.height }
      : previewSurface(c);
  return w * h >= 3840 * 2160;
}

// What is on screen stays until the film is drawn whole again: the picture of
// a group that is let go, or of a camera whose seek failed, over players that
// have yet to read their files. One owner has one at a time. A file that never
// comes must not hold up the others for good.
const KEPT = 3000;
const kept = new Map();
function keep(owner, surface, under = false) {
  // One is there already: what came after it was never seen whole.
  if (kept.has(owner)) return disposeTrack(surface);
  const { video, track, writer, members = [owner] } = surface;
  surface.video = null;
  const until = setTimeout(() => {
    drop(owner);
    retire();
  }, KEPT);
  kept.set(owner, { video, track, writer, until, members });
  if (under)
    void linger([video]).then(() =>
      video.style.setProperty("z-index", 0, "important")
    );
}
function drop(owner, now = false) {
  const surface = kept.get(owner);
  if (!surface) return;
  kept.delete(owner);
  clearTimeout(surface.until);
  // The next shot has been behind it, off as its own clips may be. It has its
  // time only once: nothing is composed while a shot that went is in sight.
  const off = !surface.members.some((l) => shown(l.c) && !l.signal.aborted);
  if (off && (now || passed(surface.video))) disposeTrack(surface);
  else lift(surface);
  reveal(owner);
}
// A group takes over with its picture on the screen, below that of any group
// before it. One that is on its way out has nothing to wait for, and any is
// black where it has no camera: one that joins would be lost behind it.
function enter({ members }) {
  for (const last of lifting)
    if (last.video.hasAttribute("data-film-composite")) gone(last);
  const before = kept.get("group");
  if (!before || members.every((l) => before.members.includes(l))) return;
  kept.delete("group");
  clearTimeout(before.until);
  disposeTrack(before);
}
// The players have the picture, and are behind the surface that goes.
const lifting = new Set();
let owed = false;
function lift(surface) {
  const { video, track, writer } = surface,
    last = { video, track, writer };
  surface.video = null;
  lifting.add(last);
  void linger([video]).then(() => gone(last));
}
function gone(last) {
  if (!lifting.delete(last)) return;
  disposeTrack(last);
  if (owed) retire();
}
/** Whether a camera has nothing to show since the surface in its place went:
 * its player has yet to get a picture, and any it had is from before that. */
export function outdated(c) {
  const lane = lanes.get(c),
    v = c.el;
  return (
    !!lane?.outdated &&
    !lane.visible &&
    !v.error &&
    (v.seeking || v.readyState < 2)
  );
}
/** Whether a picture is kept over the cameras. */
export const previewKept = () => kept.size > 0;
/** Every camera is drawn, or this one: what was kept over them goes. One may
 * have lost its surface since it was, to an effect tried on it. `now`: what is
 * off goes at once, as the film plays (the next shot has its pictures on the
 * screen all the same, and is late as it is) or no video is in sight. */
export function settlePreviews(c, now) {
  if (!kept.size) return;
  for (const owner of c ? [lanes.get(c)] : [...kept.keys()])
    if (
      !owner?.c?.shown ||
      !outdated(owner.c) ||
      owner.c.el.hasAttribute?.("data-film-scrub-source")
    )
      drop(owner, now);
  retire();
}
/** A frame is drawn exactly: nothing of what was there before lies over it. */
export function clearKept() {
  if (!kept.size && !lifting.size) return;
  for (const [owner, surface] of [...kept]) {
    kept.delete(owner);
    clearTimeout(surface.until);
    disposeTrack(surface);
    reveal(owner);
  }
  for (const last of lifting) gone(last);
  retire();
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

// The stream still owns presentation. Never call cuePlayer here: a
// completed seek must not release the composite before the cut.
function warmPlayer(lane, want) {
  const v = lane.c.el;
  if (
    !lane.parked ||
    !lane.visible ||
    !lane.concealed ||
    lane.busy ||
    lane.signal.aborted ||
    !v.muted ||
    !v.paused
  )
    return false;
  try {
    restore(lane);
    v.currentTime = want;
    return true;
  } catch {
    parkSource(lane);
    return false;
  }
}

function sameCue(lane, cue, want) {
  const v = lane.c.el;
  if (
    !cue ||
    lane.parked ||
    lane.src !== v.src ||
    !v.paused ||
    v.error ||
    Math.abs(v.currentTime - cue.want) > 0.002
  )
    return false;
  const at = (t) => packetFor(lane.index, Math.round((t + cue.nudge) * 1e6));
  const goal = at(want);
  if (goal < 0 || goal !== at(cue.want)) return false;
  // An in-flight seek already has the correct destination. A completed
  // one can have landed on another picture at an open GOP boundary.
  if (v.seeking || v.readyState < 2) return true;
  try {
    const f = new VideoFrame(v);
    try {
      return validPicture(f, lane.index, lane.index.packets[goal].pts);
    } finally {
      f.close();
    }
  } catch {
    return false;
  }
}

function stopDecoder(lane) {
  lane.reader?.close();
  lane.reader = null;
  composition.stopPlanar(lane);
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

// The pointer can leave a shot in the middle of decoding its first GOP.
// Keep at most that one unfinished group while the incoming cut uses
// already-open players. No track, writer or pending presentation survives.
const interruptedReaders = new Map();
const AVC_IDLE_MS = 900;
function expireReader(lane) {
  const entry = interruptedReaders.get(lane);
  if (!entry) return;
  clearTimeout(entry.timer);
  interruptedReaders.delete(lane);
  entry.reader.close();
}
function suspendReader(lane) {
  if (lane.visible || lane.failed || lane.signal.aborted || !lane.reader?.usable()) return;
  expireReader(lane);
  interruptedReaders.set(lane, {
    reader: lane.reader, timer: setTimeout(() => expireReader(lane), AVC_IDLE_MS),
  });
  lane.reader = null;
  avcStats.avcSuspended++;
}

// `ready`: the players have the picture, those of the clips that are `on`. A
// camera of the group that has gone off has none: its place shows what it did
// until the next shot is there, and its file stays away.
function release(lane, ready = false, on = shown) {
  if (lane.signal.aborted) expireReader(lane);
  lane.previousPage = undefined;
  if (lane.stage) {
    const gone = lane.stage.members.filter((l) => !on(l.c));
    const where = !ready ? "over" : gone.length ? "under" : undefined;
    for (const member of composition.detach(where))
      if (!ready || !gone.includes(member)) release(member, ready);
    return;
  }
  giveUp(lane);
  stopDecoder(lane);
  restore(lane);
  live.delete(lane);
  if (lane.video && lane.visible && !ready) keep(lane, lane);
  else if (lane.video && lane.visible) lift(lane);
  else if (lane.video) disposeTrack(lane);
  lane.visible = false;
  lane.outdated = !ready && Boolean(lane.concealed || lane.outdated);
  lane.concealed = false;
  reveal(lane);
  lane.shown = null;
  lane.cue = null;
  lane.resuming = false;
}

const shown = (c) => c.shown !== false;

// Its seek is called off, with what was decoded of it. A write under way may
// still reach the surface, so nobody knows which picture that has now.
function giveUp(lane) {
  lane.busy?.abort();
  lane.busy = null;
  lane.cancel?.();
  lane.pending?.close();
  lane.pending = null;
}

export function leavePreview(c) {
  const lane = lanes.get(c);
  if (lane && (lane.busy || lane.concealed || live.has(lane))) {
    release(lane);
    retire();
  }
}

// An explicit exit can restore all six HTML decoders at once.
// Preserve the live DPBs during individual seeks and short pauses.
// A drag that leaves one shot asks for the cameras of the next, and a
// new helper would hold up its first picture. The host retires one that
// nothing asks for any more.
function retire() {
  owed = lifting.size > 0;
  if (!owed && !live.size && !busy.size && !kept.size && !pointerClock.current())
    textures.retire();
}

// A shot that has gone off keeps its last picture until the next one is
// drawn. It decodes no more: the cameras coming on need the decoders. A drag
// may have left a seek of it behind, which Play calls off for those that go
// on. As it ends it lets go of what is still its own.
export function holdPreview(c) {
  const lane = lanes.get(c);
  if (!lane?.visible || lane.resuming) return;
  if (lane.busy) giveUp(lane);
  if (lane.playing || lane.avc) stopDecoder(lane);
}

// On the first playback tick position the original player behind the held
// HDR surface. A paused MediaStream may be flattened by Chromium to BGRA.
// Stop writing instead, until the player's own first picture is ready.
// `on` says which clips are on at this tick: the others are not coming back.
export function resumePlayer(c, want, on = shown) {
  const lane = lanes.get(c);
  if (lane?.stage) {
    const s = lane.stage;
    if (!s.resuming) {
      const warmed = s.playing?.warmed;
      if (warmed) {
        s.playing.warmed = null;
        for (const member of warmed.keys())
          if (!on(member.c)) parkSource(member);
      }
      composition.invalidate(lane);
      s.resuming = true;
      // Keep the last complete picture until the underlying HTML players
      // have all resumed at the cut, including seeks within the first 0.5 s.
      for (const member of s.members) {
        if (!on(member.c)) continue;
        // No longer that seek's: as it ends it lets go of what is still its
        // own, and the picture has to stay.
        giveUp(member);
        stopDecoder(member);
        member.resuming = true;
        restore(member);
        // The seek given up took each camera's own time with it. They share
        // one picture, so the first one's does for all: a file opened with
        // none would show its first picture at the handover.
        const cue = warmed?.get(member);
        const shared =
          cue && member.c.span.from - member.c.at === c.span.from - c.at;
        const start =
          member === lane || shared ? want : member.c.lastWant ?? want;
        if (Number.isFinite(start)) {
          if (sameCue(member, cue, start)) transferStats.sceneWarmHits++;
          else member.c.el.currentTime = start;
        }
      }
    }
    if (
      s.members.some(
        ({ c }) =>
          on(c) && !c.el.error && (c.el.seeking || c.el.readyState < 2)
      )
    )
      return false;
    release(lane, true, on);
    return true;
  }
  if (lane?.busy) {
    giveUp(lane);
    if (!lane.visible && !lane.concealed) release(lane);
  }
  if (!lane?.visible && !lane?.concealed) return true;
  const v = c.el;
  if (!lane.resuming) {
    stopDecoder(lane);
    lane.resuming = true;
    restore(lane);
    if (lane.cue == null || (lane.avc ? lane.cue !== want : Math.abs(lane.cue - want) > 0.08))
      v.currentTime = want;
  }
  if (!v.error && (v.seeking || v.readyState < 2)) return false;
  if (lane.avc) {
    // If streaming stopped, keep the last complete shot while the original
    // players reopen. Never reveal just the fastest camera of a failed group.
    const together = [...live].filter(l => l.avc && l.visible && on(l.c) && (l.playing || l.resuming));
    if (together.some(l => !l.resuming ||
        (!l.c.el.error && (l.c.el.seeking || l.c.el.readyState < 2)))) return false;
    for (const member of together) if (member !== lane) release(member, true);
  }
  release(lane, true);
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
  unlinger([lane.video]);
  lane.track.stop();
  lane.writer.abort().catch(() => {});
  lane.video.srcObject = null;
  lane.video.remove();
  lane.video = null;
}
function openTrack(lane, owner = lane, reserve = true) {
  // Do not write until the stream has a sink. Waiting for play() instead
  // would deadlock because playback needs the first submitted frame.
  if (lane.video) return;
  // The cameras of a group share one, and decode nothing here.
  const own = [...live].filter((l) => !l.stage);
  check(live.has(owner) || own.length < MAX_LANES);
  const video = document.createElement("video");
  const track = new MediaStreamTrackGenerator({ kind: "video" });
  try {
    lane.writer = track.writable.getWriter();
  } catch (error) {
    track.stop();
    throw error;
  }
  // A speculative composite joins live only when activate() commits it.
  if (reserve) live.add(owner);
  lane.video = video;
  lane.track = track;
  video.muted = true;
  video.playsInline = true;
  if (!owner.avc) video.setAttribute("data-film-hlg", "");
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

// A picture already decoded only needs to know that its original is still
// the file it came from. The folder server answers that from stat. Reading
// the sample again would tell no more, and take one of its six packet reads
// from the native decoder, which then has to read a wider range or give up.
async function unchanged(lane, signal) {
  const r = await fetch(lane.src, { method: "HEAD", signal, cache: "no-store" });
  check(
    r.status === 200 &&
      r.headers.get("x-openfilm-media-id") === lane.index.identity &&
      !signal.aborted &&
      !lane.signal.aborted
  );
  transferStats.verified++;
}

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
  // Revalidate against the live source before using it.
  if (lane.pending) {
    check(
      moving &&
        lane.visible &&
        lane.parked &&
        p.seek &&
        validPicture(lane.pending, index, p.pts)
    );
    return unchanged(lane, signal);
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

function validAvc(f) {
  return !f.rotation && !f.flip && f.colorSpace.primaries === "bt709" &&
    f.colorSpace.transfer === "bt709" && f.colorSpace.matrix === "bt709" &&
    f.colorSpace.fullRange === false;
}

function validPicture(f, index, pts) {
  if (index.avc) return !!f && f.timestamp === pts && validAvc(f) &&
    f.displayWidth === index.width && f.displayHeight === index.height;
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

// Commit only complete multi-camera batches. Re-evaluate the CSS at the
// requested film time, including transforms, masks, blend mode and filters.
export function showPreview(c, park = false) {
  const lane = lanes.get(c);
  if (lane?.stage) return !lane.stage.invalid;
  if (!lane?.video || lane.shown == null || lane.failed) return false;
  lane.visible = true;
  conceal(lane);
  followVideo(c, lane.video);
  // Avoid retaining two complete 4K decode pools per camera. Keep only
  // the stream after handoff. Playback restores the original behind it.
  if (park || (live.size >= 3 && (!lane.avc || lane.c.el.muted))) parkSource(lane);
  return true;
}

export const needsPlayerCue = () =>
  !composition.planar &&
  [...live].some(
    (lane) => lane.visible && !lane.playing && !lane.stage?.playing
  );

// Only an explicit play cue can continue a group of parked, muted,
// forward-playing sources. A normal pause still returns the HTML players.
async function continueGroup() {
  const plans = new Map();
  const avc = alignedAvc([...live]);
  for (const lane of live) {
    const c = lane.c;
    if (
      !!lane.avc !== avc ||
      (avc && !shown(c)) ||
      !lane.visible ||
      !lane.parked ||
      lane.busy ||
      lane.resuming ||
      lane.failed ||
      !c.el.muted ||
      c.row.reverse ||
      c.span.speed !== 1 ||
      c.span.clock ||
      !Number.isFinite(c.lastWant) ||
      (!avc && !lane.native && lane.decoder?.state !== "configured")
    )
      return false;
    const end = Math.round(c.span.to * 1e6);
    const plan = avc ? lane.reader.continuation(lane.shown, end) : playbackPlan(lane.index, lane.shown, end);
    if (!plan) {
      if (avc) avcStats.avcNoPlan++;
      return false;
    }
    if (avc && plans.size) {
      const first = plans.values().next().value.visible;
      if (plan.visible.length !== first.length || plan.visible.some((pts, i) => Math.abs(pts - first[i]) > 2))
        return false;
    }
    plans.set(lane, plan);
  }
  if (!avc && textures.available() && plans.size >= 3) {
    const members = [...plans.keys()];
    for (const l of members) {
      clearTimeout(l.idle);
      clearReference(l);
    }
    if (await composition.rollPlanar(members)) {
      for (const l of members) {
        if (l.decoder && l.decoder.state !== "closed") l.decoder.close();
        l.decoder = l.prefix = null;
        if (l.back) {
          l.back.cancel?.();
          if (l.back.video) disposeTrack(l.back);
          l.back = null;
        }
        l.native = true;
      }
      return true;
    }
    if (members.some((l) => l.busy || !l.visible || l.shown == null))
      return false;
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
    if (avc) lane.reader.consume();
    sessions.set(lane, lane.playing);
  }
  if (avc) {
    // No peer may submit another frame after a stream fails or is detached.
    const signals = [...sessions.values()].map(s => s.signal);
    const stop = () => { for (const session of sessions.values()) session.close(); };
    if (signals.some(s => s.aborted)) stop();
    else AbortSignal.any(signals).addEventListener("abort", stop, { once: true });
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
    if (avc) avcStats.avcCueError++;
    for (const lane of sessions.keys()) stopDecoder(lane);
    return false;
  }
  // A play cue may be cancelled before the first clock tick.
  if (avc) avcStats.avcRolls++;
  for (const lane of sessions.keys())
    lane.idle = setTimeout(() => cuePlayer(lane, lane.c.lastWant), 1600);
  return true;
}

// Browser players advance on their own clocks. Only a group driven by
// the project clock can use a spare refresh to submit an intervening frame.
export const rollingAvc = () => live.size >= 3 &&
  [...live].every(l => l.avc && l.visible && l.playing && !l.playing.signal.aborted);

// Submit the ready video textures together, before per-layer style work.
export function rollPreviews(choose, nudge, on) {
  if (composition.active || composition.planar)
    return composition.tick(choose, nudge, on);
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
  // Keep the fallback within Studio's 1.5 s delegation timeout, including
  // a cancelled native cue and a WebCodecs retry.
  const finishBy = performance.now() + 1350;
  if (composition.planar) return composition.planar.playing.ready;
  if (composition.active) {
    const s = composition.active;
    for (const l of s.members) {
      clearTimeout(l.idle);
      l.cueAbort?.abort();
      parkSource(l);
    }
    if (await composition.cue()) return true;
    if (s !== composition.active || s.members.some((l) => l.busy)) return false;
    composition.invalidate(s.members[0]);
  } else if (live.size >= 3 && (await continueGroup())) return true;
  const waiting = [];
  for (const lane of [...live]) {
    if (
      !lane.visible ||
      (lane.avc && !shown(lane.c)) ||
      lane.busy ||
      lane.resuming ||
      !Number.isFinite(lane.c.lastWant)
    )
      continue;
    if (besideKey(lane)) continue;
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
        const deadline = setTimeout(
          finish,
          Math.min(1000, Math.max(0, finishBy - performance.now()))
        );
        signal.addEventListener("abort", finish, { once: true });
      })
    );
  }
  await Promise.all(waiting);
  return true;
}

// The player of a picture it cannot show (see leading), standing on the key
// frame after it. It is as ready to play as it will ever be.
function besideKey(lane) {
  const v = lane.c.el;
  return (
    lane.cue === lane.c.lastWant &&
    !v.seeking &&
    v.readyState >= 2 &&
    leading(lane.index, packetFor(lane.index, lane.shown))
  );
}

// Once the pointer settles, cue the original under the held frame.
// Consecutive jumps cancel the cue before any extra decoding starts. A shot
// that goes off meanwhile is asked for no time, and opens no file.
function cueLater(lane) {
  // An AVC cue decodes the entire prefix again on the hidden player. Keep
  // the reference pool through short pauses in a drag. Play cues immediately.
  lane.idle = setTimeout(() => cuePlayer(lane, lane.c.lastWant), lane.avc ? AVC_IDLE_MS : 180);
}

function cuePlayer(lane, want) {
  // A clip that has gone off is wanted nowhere.
  if (
    !lane.visible ||
    (lane.avc && !shown(lane.c)) ||
    lane.busy ||
    lane.resuming ||
    lane.signal.aborted ||
    !Number.isFinite(want)
  )
    return;
  stopDecoder(lane);
  restore(lane);
  // A group is handed back once all its players are ready, for this cue.
  lane.cued = null;
  const v = lane.c.el;
  const controller = (lane.cueAbort = new AbortController());
  const handBack = () => {
    // A shot on its way out takes its surface along: its player, shown now,
    // would stand over the next one. Should it stay after all, it is cued anew.
    if (!shown(lane.c)) return controller.abort();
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
          (lane.avc ? !validPicture(f, lane.index, f.timestamp) :
            f.rotation !== lane.index.rotation ||
            f.colorSpace.primaries !== "bt2020" ||
            f.colorSpace.transfer !== "hlg")
        ) {
          // Nothing more will come of this cue: Play need not wait for it.
          if (besideKey(lane)) controller.abort();
          return;
        }
      } finally {
        f.close();
      }
    } catch {
      return;
    }
    if (lane.stage) {
      lane.cued = lane.stage.shown;
      if (
        lane.stage.members.some(
          (l) =>
            l.cued !== lane.stage.shown ||
            l.busy ||
            !l.cueAbort ||
            l.cueAbort.signal.aborted
        )
      )
        return;
    }
    release(lane, true);
  };
  for (const event of ["seeked", "loadeddata", "canplay"])
    v.addEventListener(event, handBack, { signal: controller.signal });
  lane.cue = want;
  v.currentTime = want;
}

// Only one set of reference pools may be in flight. A user can commit a
// point while a drag is decoding. Drain the in-flight work, skip stale
// presentation and use the same six decoders for only the newest request.
let flight, preempt, redirect;
export const redirectPreview = sourceAt => redirect?.(sourceAt);
export async function seekPreviews(
  targets,
  current,
  nudge,
  moving = false,
  share = false,
  on = undefined
) {
  while (flight) {
    // Each preemption closure rechecks its owner's live draw token.
    // A newer moving draw supersedes old work just like a final commit.
    if (current()) preempt?.(targets, moving, nudge);
    await flight;
    if (!current()) return null;
  }
  flight = runBatch(targets, current, nudge, moving, share, on);
  try {
    return await flight;
  } finally {
    flight = null;
  }
}

async function runBatch(targets, current, nudge, moving, share, on) {
  const batch = [];
  const group = composition.active;
  // Keep AVC drag decoding separate from native HLG composition and playback.
  // A release can finish on the same surfaces. A standalone seek stays on HTML.
  const avc = !group && targets.size <= 3 && [...targets.keys()].every(c => {
    const lane = lanes.get(c);
    return lane?.avc && lane.index && !lane.failed && (moving || lane.reader) &&
      (lane.parked ? lane.visible && !c.el.hasAttribute("src") : indexedAvc(c)) &&
      (!c.el.seeking || lane.visible) && c.el.paused;
  });
  const rejoin =
    moving &&
    share &&
    (group || (textures.canCompose() && canRejoin(targets, live)));
  for (const [c, want] of targets) {
    const lane = lanes.get(c);
    if (!lane || lane.failed || lane.signal.aborted) continue;
    if (lane.avc && !avc) continue;
    // One that has just come on is left to its player until its file is
    // read. The group of the others need not wait for it, nor break up.
    if (group && !lane.index) continue;
    if (lane.resuming) {
      // Stopped before its player was ready: the surface still has the last
      // picture, and is the only one that does.
      lane.resuming = false;
      if (lane.stage) lane.stage.resuming = false;
    }
    // A player that has just been playing, or is there already, keeps its own
    // picture, unless it is one that no player can show.
    const missed =
      lane.index &&
      leading(
        lane.index,
        packetFor(lane.index, Math.round((want + nudge) * 1e6))
      );
    if (missed && !c.el.paused) c.el.pause();
    if (!c.el.paused || (!lane.visible && c.el.seeking)) continue;
    if (
      !avc &&
      !missed &&
      !rejoin &&
      !lane.visible &&
      !lane.parked &&
      Math.abs(c.el.currentTime - want) < 0.04
    )
      continue;
    batch.push([lane, want]);
    if (batch.length === MAX_LANES) break;
  }
  if (!batch.length) return null;
  const whole = batch.length === targets.size;
  for (const [l, entry] of interruptedReaders) {
    if (!avc || !moving || !batch.some(([member]) => member === l) || l.reader || !entry.reader.usable()) {
      expireReader(l);
      continue;
    }
    clearTimeout(entry.timer);
    interruptedReaders.delete(l);
    l.reader = entry.reader;
    avcStats.avcResumed++;
  }
  // The old shot needs its last front surface until the cut, but not its
  // decoder, back surface or byte windows while the new cameras start.
  if (avc && on) for (const l of live) {
    if (l.avc && l.reader && !l.busy && !on.has(l.c.el)) holdPreview(l.c);
  }
  composition.stopPlanar();
  const stop = new AbortController();
  busy.add(stop);
  // A newer commit may invalidate a moving seek while a read/flush is
  // pending. Cancel only that work. The track and presentation deadline
  // remain live until any optional write has drained.
  const work = new AbortController();
  const { signal } = work;
  const submit = seekScheduler(signal);
  const deadline = setTimeout(() => {
    if (avc) avcStats.avcFallbacks++;
    stop.abort();
  }, 1200);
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
  // Not every step is raced against it: a camera let go while the native
  // decoder works would leave an unhandled rejection behind.
  cancelled.catch(() => {});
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
  let motion, cutAway = false;
  try {
    if (!avc && batch.length >= 3) {
      textures.connect();
      if (moving && !batch.some(([l]) => l.visible)) {
        // Indexes live as long as their sources. Superseding the first
        // gesture releases its turn without aborting the indexes.
        const superseded = Promise.withResolvers();
        preempt = () => {
          if (!current() && valid()) superseded.resolve();
        };
        await Promise.race([
          cancelled,
          superseded.promise,
          Promise.all([textures.probed(), ...batch.map(([l]) => l.ready)]),
        ]);
        preempt = null;
        check(valid());
        if (!current()) return null;
      }
    }
    const pages = batch.filter(([l]) => l.index?.paged);
    if (pages.length) {
      if (moving) preempt = () => {
        if (!current() && valid()) work.abort();
      };
      await Promise.race([
        cancelled,
        Promise.all(pages.map(([l, t]) =>
          seekPage(l, packetFor(l.index, Math.round((t + nudge) * 1e6)), signal)
        )),
      ]);
      preempt = null;
      check(valid());
      if (signal.aborted || !current()) return null;
    }
    // Isolated random seeks keep six P010 surfaces. Start a composition
    // for a drag or reuse the one already visible for an exact release.
    // A fresh gesture has no velocity yet. The compositor can still draw
    // its exact target and defer prediction until the next pointer sample.
    if (
      !avc && batch.length >= 3 &&
      (composition.active ||
        (whole &&
          moving &&
          textures.canCompose() &&
          !batch.some(([l]) => l.interrupted)))
    ) {
      if (moving)
        preempt = (next, nextMoving, nextNudge) => {
          if (!current() && valid() && !signal.aborted) {
            composition.reserveRelease(next, nextNudge, nextMoving);
            transferStats.preemptions++;
            work.abort();
          }
        };
      const drawn = await Promise.race([
        cancelled,
        composition.seek(
          batch,
          nudge,
          moving && whole && share,
          signal,
          () => valid() && current(),
          on
        ),
      ]);
      preempt = null;
      check(valid());
      if (signal.aborted || !current()) return null;
      if (drawn) {
        const result = new Map();
        for (const [lane, want] of batch) {
          lane.c.lastWant = want;
          lane.cued = null;
          lane.shown = lane.stage.shown;
          parkSource(lane);
          cueLater(lane);
          result.set(lane.c, want);
        }
        return result;
      }
    }
    // Each camera by itself. A group that was there shows what it did until
    // they all have a picture. It has given them none of their own.
    const grouped = composition.active;
    composition.quiet(grouped);
    for (const [lane] of batch) {
      if (lane.stage) {
        parkSource(lane);
        lane.shown = null;
      }
      if (lane.parked) openTrack(lane);
    }
    // Keep using the same decoder pool after a native cancellation.
    // Only an interrupted WebCodecs group stays on WebCodecs until idle.
    const interrupted = batch.some(([l]) => l.interrupted);
    const useNative = !avc && textures.available() && !interrupted;
    if (interrupted && batch.length >= 3) transferStats.interruptibleGroups++;
    motion = beginMotion(
      batch,
      nudge,
      !avc && moving && whole && !grouped && share,
      () => valid() && current(),
      useNative
    );
    if (!avc && moving && batch.every(([l]) => l.parked)) {
      preempt = (next) => {
        if (
          current() ||
          !valid() ||
          signal.aborted ||
          batch.some(([lane]) => !next.has(lane.c))
        )
          return;
        transferStats.preemptions++;
        if (!native) for (const [lane] of batch) lane.interrupted = true;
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
    if (avc) {
      for (const [lane] of batch) openTrack(lane);
      const packet = (lane, t) => packetFor(lane.index, Math.round((t + nudge) * 1e6));
      if (moving) {
        redirect = sourceAt => {
          if (!valid() || signal.aborted || !current()) return false;
          // The old shot must never arrive over the new cut. Keep only
          // what was on screen before the pointer crossed it.
          const times = batch.map(([l]) => sourceAt(l.c));
          if (times.includes(null)) {
            cutAway = true;
            stop.abort();
            return true;
          }
          if (!batch.every(([l], i) => l.reader?.approaching(packet(l, times[i])))) return false;
          avcStats.avcRedirects++;
          work.abort();
          return true;
        };
        preempt = next => {
          if (current() || !valid()) return;
          if (batch.some(([l]) => !next.has(l.c))) stop.abort();
          else work.abort();
        };
      }
      await Promise.race([cancelled, Promise.all(batch.map(async ([lane, t]) => {
        const id = packet(lane, t);
        check(id >= 0);
        lane.reader ??= avcReader(lane, validPicture, unchanged);
        try {
          const frame = await lane.reader.seek(id, signal, stop.signal);
          if (!valid()) return frame.close();
          lane.pending = frame;
        } catch (error) {
          if (!signal.aborted || stop.signal.aborted) throw error;
        }
      }))]);
      redirect = preempt = null;
    }
    const swap = avc ? batch.some(([l]) => l.visible) :
      batch.length >= 3 &&
      batch.every(([l]) => l.visible && l.pending && l.parked);
    if (swap) for (const [lane] of batch) openTrack((lane.back ??= {}), lane);
    const native = useNative && textures.decode(batch, nudge, signal);
    if (!avc && !(native && (await native)) && !signal.aborted)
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
    await Promise.race([cancelled, Promise.all(batch.map(([l]) => l.loaded))]);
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
        if (lane.visible) followVideo(lane.c, lane.video);
      }
      transferStats.swaps++;
    }
    if (composition.active) {
      const shown = batch.map(([l]) => l.shown);
      composition.detach("over");
      for (const [i, [lane]] of batch.entries()) {
        live.add(lane);
        lane.shown = shown[i];
      }
    }
    const prepared = new Map();
    const stamp = avc && moving ? performance.now() : null;
    for (const [lane, want] of batch) {
      if (stamp != null) lane.reader.remember(stamp);
      prepared.set(lane.c, want);
      lane.c.lastWant = want;
      cueLater(lane);
    }
    return prepared;
  } catch {
    // Transient I/O or a timeout must not permanently disable the other
    // cameras. The decoder error callback marks unsupported tracks alone.
    if (cutAway) for (const [l] of batch) if (l.busy === stop) suspendReader(l);
    if (avc && !stop.signal.aborted) avcStats.avcFallbacks++;
    stop.abort();
    for (const [lane] of batch) if (lane.busy === stop) release(lane);
    return null;
  } finally {
    redirect = null;
    preempt = null;
    motion?.close();
    clearTimeout(deadline);
    busy.delete(stop);
    for (const [lane] of batch) if (lane.busy === stop) lane.busy = null;
  }
}
