// Incremental AVC decoding for the editor's preview surfaces.
import { PLAYBACK_WINDOW, readWindow } from "./hevc-preview-playback.mjs";
import { displayPosition } from "./hevc-preview-near.mjs";

export const avcStats = {
  avcStarts: 0, avcContinued: 0, avcHits: 0, avcPackets: 0, avcFrames: 0,
  avcFallbacks: 0, avcRedirects: 0, avcReads: 0, avcReused: 0,
  avcRolls: 0, avcNoPlan: 0, avcCueError: 0, avcPressureReleases: 0, avcRevisits: 0, avcResumed: 0, avcSuspended: 0,
};

// A group can share a clock only while every camera has the same trim.
export function alignedAvc(lanes) {
  const first = lanes[0]?.c;
  return lanes.length >= 3 && lanes.every(({ avc, c, reader, busy, failed }) =>
    avc && !failed && reader && busy === lanes[0].busy && c.el.muted &&
    !c.row.reverse && c.span.speed === 1 && !c.span.clock &&
    c.at === first.at && c.span.from === first.span.from &&
    c.span.to === first.span.to && c.pictureEnd === first.pictureEnd);
}

// A decoder retains its reference pictures until a flush. Avoid flushing between
// targets. Hold only a few neighbours for reordering and small changes of direction.
const NEIGHBOURS = 4;
// Space saved positions in wall time, independent of media frame rate.
const REVISIT_MS = 120;
const QUEUE = 5;
const PREFIX = 32 * 1024 * 1024;
class UnsupportedAVC extends Error {}

// An in-band parameter set could change the validated geometry or colour.
// Only non-reference slices can be omitted when traversing a long prefix.
function reference(view, at, size, key) {
  const end = at + size;
  let needed = false, idr = false;
  while (at + 4 < end) {
    const length = view.getUint32(at);
    const byte = view.getUint8(at + 4);
    const type = byte & 31;
    if (!length || type === 7 || type === 8) throw new UnsupportedAVC("Unexpected AVC configuration");
    if (byte !== 1) needed = true;
    if (type === 5) idr = true;
    at += 4 + length;
  }
  if (at !== end || (key && !idr)) throw new UnsupportedAVC("Invalid AVC access unit");
  return needed;
}

export function avcReader(lane, validPicture, unchanged) {
  const { index } = lane;
  const { packets } = index;
  const held = new Map();
  const retain = new Set();
  // Leave space for the current and reordered pictures. A few successful
  // drag positions in the same GOP can bridge a decoder rewind. They
  // share the existing surface budget and never advance its new clock.
  const trail = new Set();
  let savedAt = -Infinity;
  function remember(now) {
    if (backwards || !held.has(goal) || now - savedAt < REVISIT_MS) return;
    savedAt = now;
    trail.add(goal);
    if (trail.size >= NEIGHBOURS) trail.delete(trail.values().next().value);
  }
  let previous, lastStep, backwards;
  // Keep only the first compressed windows of this random-access range.
  const prefix = new Map();
  let origin;
  let decoder, next, block, error, wake, goal, through, skipped, omitted;
  const notify = () => wake?.();
  function release(again = false, preserve = false) {
    if (again && decoder?.state === "configured" && decoder.reset) decoder.reset();
    else {
      if (decoder && decoder.state !== "closed") decoder.close();
      decoder = null;
    }
    discardPictures(preserve && !!decoder);
    notify();
  }
  function close() {
    prefix.clear();
    release();
  }
  function start(i) {
    release(true, backwards && origin === i);
    if (origin !== i) prefix.clear();
    origin = i;
    error = null;
    next = i;
    through = -1;
    skipped = -1;
    omitted = -Infinity;
    avcStats.avcStarts++;
    const own = decoder ??= new VideoDecoder({
      output(frame) {
        if (decoder === own && lane.playing) return lane.playing.output(frame);
        if (decoder !== own) return frame.close();
        through = Math.max(through, frame.timestamp);
        if (held.has(frame.timestamp)) return frame.close();
        held.set(frame.timestamp, frame);
        if (held.size > NEIGHBOURS + 1) {
          // A forward continuation needs all the output after the goal.
          // Evict the oldest reserved neighbour before leaving a hole.
          let oldest, victim;
          for (const pts of held.keys()) {
            if (pts === goal) continue;
            oldest ??= pts;
            if (trail.has(pts) || (!backwards && pts > goal)) continue;
            victim ??= pts;
            if (!retain.has(pts)) {
              victim = pts;
              break;
            }
          }
          victim ??= oldest;
          trail.delete(victim);
          held.get(victim).close();
          held.delete(victim);
        }
        notify();
      },
      error(e) {
        if (decoder !== own) return;
        lane.playing?.close();
        error = e;
        notify();
      },
    });
    decoder.ondequeue = notify;
    decoder.configure({
      codec: index.codec, codedWidth: index.width, codedHeight: index.height,
      hardwareAcceleration: "prefer-hardware", optimizeForLatency: true,
      description: Uint8Array.from(atob(index.description), c => c.charCodeAt(0)),
    });
  }

  async function seek(id, signal, lifetime = signal) {
    const target = packets[id];
    // Reserve earlier samples in presentation order. Keep the reorder
    // window free for the decoder's lookahead on forward motion.
    const position = displayPosition(index, target.pts);
    const delta = position - previous;
    if (delta) {
      backwards = delta < 0;
      const step = Math.abs(delta);
      const stride = Math.min(lastStep || step, step);
      lastStep = step;
      retain.clear();
      for (let j = position - stride; j >= 0 && retain.size < NEIGHBOURS; j -= stride) {
        const neighbour = packets[index.order[j]];
        if (neighbour.start !== target.start) break;
        retain.add(neighbour.pts);
      }
    }
    previous = position;
    goal = target.pts;
    if (backwards) for (const pts of trail) if (pts > goal) trail.delete(pts);
    if (held.has(goal)) {
      avcStats.avcHits++;
      if (trail.has(goal) && through < goal) avcStats.avcRevisits++;
    } else if (!decoder || id < origin || next < target.start || id <= skipped || (id < next && through >= goal)) {
      // Before the first output, through is -1. No pending frame can precede
      // the keyframe where this decoder started, even after a cancelled read.
      start(target.start);
    } else avcStats.avcContinued++;
    const owner = decoder;
    const check = () => {
      signal.throwIfAborted();
      if (error || decoder !== owner || lane.signal.aborted) throw error ?? Error("Stale decoder");
    };
    // A B frame may need subsequent submissions before the decoder emits
    // the requested PTS. Bound that lookahead and the driver's input queue.
    let ahead = 2;
    signal.addEventListener("abort", notify, { once: true });
    try {
      check();
      while (!held.has(goal)) {
        if (next === packets.length) {
          await owner.flush();
          check();
          if (!held.has(goal)) throw Error("Missing AVC timestamp");
          break;
        }
        if (owner.decodeQueueSize >= QUEUE || next > id + ahead) {
          // dequeue means accepted, not displayed. Give reordered frames a
          // chance to arrive before feeding past the next likely cursor.
          let more, trim;
          await new Promise(resolve => {
            wake = resolve;
            if (next > id + ahead && ahead < 16)
              more = setTimeout(() => { ahead = Math.min(16, ahead + 4); resolve(); }, 16);
            // Some drivers have less room for retained output when the
            // front and back tracks also own frames. On a stalled queue,
            // give back optional neighbours before the batch times out.
            if (held.size) trim = setTimeout(() => {
              if (signal.aborted || decoder !== owner || held.has(goal)) return;
              avcStats.avcPressureReleases++;
              for (const frame of held.values()) frame.close();
              held.clear();
              trail.clear();
            }, 64);
          });
          clearTimeout(more);
          clearTimeout(trim);
          wake = null;
          check();
          continue;
        }
        const p = packets[next];
        if (!block || p.offset + p.size > block.end) {
          // A reverse retarget still needs this range. Finish it once under
          // the batch deadline, but never decode for an obsolete pointer.
          block = prefix.get(p.offset);
          if (block) avcStats.avcReused++;
          else {
            avcStats.avcReads++;
            const read = await readWindow(lane, packets, next, lifetime);
            if (decoder === owner && !lifetime.aborted) {
              block = { ...read, view: new DataView(read.bytes.buffer) };
              if (block.end - packets[origin].offset <= PREFIX) prefix.set(p.offset, block);
            }
          }
          check();
          if (held.has(goal)) break;
        }
        const at = p.offset - block.start;
        const needed = reference(block.view, at, p.size, p.key);
        const send = needed || next >= id - NEIGHBOURS || retain.has(p.pts);
        next++;
        if (!send) {
          skipped = next - 1;
          omitted = Math.max(omitted, p.pts);
          continue;
        }
        owner.decode(new EncodedVideoChunk({
          type: p.key ? "key" : "delta", timestamp: p.pts,
          data: block.bytes.subarray(at, at + p.size),
        }));
        avcStats.avcPackets++;
      }
      // Also guard hits on an already fetched byte range or decoded surface.
      await unchanged(lane, signal);
      check();
      const frame = held.get(goal);
      if (!validPicture(frame, index, goal)) throw new UnsupportedAVC("AVC presentation mismatch");
      avcStats.avcFrames++;
      return frame.clone();
    } catch (cause) {
      // Retry I/O and resource failures. A new file gets a new lane, but
      // another drag over the same invalid stream will not make it usable.
      if (cause instanceof UnsupportedAVC || cause?.name === "NotSupportedError") lane.failed = true;
      throw cause;
    } finally {
      signal.removeEventListener("abort", notify);
    }
  }
  // On a reverse drag the next requested picture can be closer to the
  // random-access point. Redirect only if still reachable without a reset.
  const approaching = id => !!decoder && id >= origin && packets[id].pts < goal &&
    (id >= next || (id > skipped && packets[id].pts > through) || held.has(packets[id].pts));
  // Hand the existing reference chain to the regular preview clock. Every
  // picture after the still must be queued, in flight, or yet to be fed.
  function continuation(shown, end) {
    if (!decoder || error || shown !== goal || through < shown || omitted > shown || next >= packets.length ||
        !Number.isFinite(end) || decoder.state !== "configured") return null;
    const visible = [], buffered = [];
    let submitted = 0, last = next - 1;
    for (let j = displayPosition(index, shown) + 1; j < index.order.length; j++) {
      const id = index.order[j], { pts } = packets[id];
      if (pts >= end) break;
      if (pts <= through) {
        if (!held.has(pts)) return null;
        buffered.push(held.get(pts));
      }
      if (id < next) submitted++;
      last = Math.max(last, id);
      visible.push(pts);
    }
    if (!visible.length || last < next || submitted >= PLAYBACK_WINDOW) return null;
    return { decoder, feed: packets.slice(next, last + 1), visible, submitted, buffered, validate: reference };
  }
  function discardPictures(preserve = false) {
    block = null;
    if (!preserve) trail.clear();
    for (const [pts, frame] of held) {
      if (trail.has(pts)) continue;
      frame.close();
      held.delete(pts);
    }
  }
  function consume() {
    prefix.clear();
    discardPictures();
  }
  return { seek, close, approaching, continuation, consume, remember, usable: () => !error && decoder?.state === "configured" };
}
