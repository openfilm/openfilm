// Continue on a scrub decoder while its HTML player is parked. The
// demuxer has proved each seek list against this revision of the source.
// No frame is reused from a previous visit to the same timeline position.
export const PLAYBACK_WINDOW = 6;
const BLOCK = 2 * 1024 ** 2;
const MAX_PACKET = 12 * 1024 ** 2;

// Share admission only within one seek. All six connections can read in
// parallel, but submitting six long 4K GOPs together spikes surface demand.
// A lane yields its slot at decoder.flush(), before the group display barrier.
export function seekScheduler(signal) {
  const waiting = [];
  let available = 4;
  return async (decode) => {
    signal.throwIfAborted();
    if (available) available--;
    else await new Promise((resume) => waiting.push(resume));
    try {
      signal.throwIfAborted();
      return await decode();
    } finally {
      if (waiting.length) waiting.shift()();
      else available++;
    }
  };
}

// Keep at most one network chunk and one incomplete sample. A contiguous
// sample can go straight to EncodedVideoChunk. A split sample gets a private
// buffer suitable for transfer. Range responses may contain bytes to skip.
export async function feedPackets(
  reader,
  { expected, packed },
  packets,
  tail,
  offset,
  signal,
  emit
) {
  let block,
    received = 0,
    end = 0;
  try {
    for (const id of tail) {
      const packet = packets[id];
      const at = packed ? end : packet.offset - offset;
      if (at < end || !(packet.size > 0) || at + packet.size > expected)
        throw Error("Invalid HEVC sample");
      end = at + packet.size;
      let pos = at,
        data;
      while (pos < end) {
        if (pos >= received) {
          const { value, done } = await reader.read();
          signal.throwIfAborted();
          if (
            done ||
            !value.byteLength ||
            received + value.byteLength > expected
          )
            throw Error("Invalid HEVC response");
          block = value;
          received += value.byteLength;
          if (pos >= received) continue;
        }
        const start = block.byteLength - (received - pos);
        const n = Math.min(received, end) - pos;
        const part = block.subarray(start, start + n);
        if (n === packet.size) {
          emit(packet, part, false);
        } else {
          data ??= new Uint8Array(packet.size);
          data.set(part, pos - at);
          if (pos + n === end) emit(packet, data, true);
        }
        pos += n;
      }
    }
    if (
      end !== expected ||
      received !== expected ||
      !(await reader.read()).done
    )
      throw Error("Invalid HEVC length");
    signal.throwIfAborted();
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export function commonSamples(ids, list) {
  let n = 0;
  // The last packet must come from a fresh, revision-checked response.
  while (n < list.length - 1 && n < ids.length && list[n] === ids[n]) n++;
  return n;
}

// Keep exactly one active dependency window. A reversal can swap back
// to the last verified window without rebuilding two long ordinal arrays.
// The host and native decoder work in page-local ordinals. All renderer
// consumers (motion, references, packet requests) keep global ordinals.
export async function seekPage(lane, target, signal) {
  const index = lane.index;
  if (!index?.paged || target < 0 || index.packets[target]?.seek ||
      signal.aborted || lane.signal.aborted) return;
  const catalog = lane.catalog ?? index;
  try {
    const prior = lane.previousPage;
    if (prior?.packets[target]?.seek && lane.src && prior.identity === catalog.identity &&
        prior.bytes === catalog.bytes && prior.order === catalog.order) {
      // Check the actual load (including its proxy decision). A changed
      // camera must not make the old dependency graph current again.
      const r = await fetch(lane.src, { method: "HEAD", signal, cache: "no-store" });
      if (r.status !== 200 || r.headers.get("x-openfilm-media-id") !== catalog.identity ||
          signal.aborted || lane.signal.aborted || lane.index !== index || lane.previousPage !== prior)
        return;
      lane.previousPage = index;
      lane.index = prior;
      return;
    }
    const path = new URL(lane.path);
    path.searchParams.set("frame", String(target));
    const r = await fetch(path, { signal, cache: "no-store" });
    const page = r.ok && (await r.json());
    const first = page?.segment?.first;
    if (
      signal.aborted ||
      lane.signal.aborted ||
      lane.index !== index ||
      !page?.selective ||
      page.identity !== catalog.identity ||
      page.bytes !== catalog.bytes ||
      page.segment?.total !== catalog.packets.length ||
      !Number.isInteger(first) ||
      first < 0 ||
      page.packets.length > 4096 ||
      !page.packets[target - first]?.seek
    )
      return;
    const packets = catalog.packets.slice();
    const shared = catalog.shared.slice();
    const global = (i) => first + i;
    for (const [i, row] of page.packets.entries()) {
      const original = packets[first + i];
      if (
        original?.pts !== row.pts ||
        original.offset !== row.offset ||
        original.size !== row.size
      )
        return;
      if (!row.seek) continue;
      if (
        row.seek.at(-1) !== i ||
        global(row.seek[0]) !== original.start ||
        !row.seek.every((j, k) => Number.isInteger(j) && j >= 0 && j <= i &&
          (!k || j > row.seek[k - 1]))
      )
        return;
      packets[first + i] = { ...original, seek: row.seek.map(global) };
      shared[first + i] = page.shared[i].map(global);
    }
    // Pages outside the normal 512-frame window and its GOP margins
    // remain usable, but do not retain them for speculative returns.
    lane.previousPage = lane.src && index !== catalog && index.revisitable &&
      page.packets.length <= 1024 ? index : undefined;
    lane.catalog = catalog;
    lane.index = { ...catalog, packets, shared, selective: true, engine: page.engine,
      revisitable: page.packets.length <= 1024 };
  } catch {
    // Unsupported pages, identity changes and cancelled reads retain the
    // conservative contiguous path. Every media read rechecks the revision.
  }
}

// Build the union in decode order, starting with the *next* visible
// picture. A leading picture before a CRA may belong to the old GOP.
// A picture after the trim can still be a necessary reference.
export function playbackPlan(index, shown, end) {
  const { packets, order } = index;
  if (!index.selective || order.length > (index.paged ? 65536 : 4096) || !Number.isFinite(end))
    return null;
  const visible = [];
  const needed = new Uint8Array(packets.length);
  for (const i of order) {
    const packet = packets[i];
    if (packet.pts <= shown) continue;
    if (packet.pts >= end) break;
    if (packet.seek?.at(-1) !== i) return null;
    for (const j of packet.seek) needed[j] = 1;
    visible.push(packet.pts);
  }
  const feed = packets.filter((_, i) => needed[i]);
  return feed[0]?.key && visible.length ? { feed, visible } : null;
}

export async function readWindow(lane, feed, i, signal) {
  const start = feed[i].offset;
  let end = start + feed[i].size;
  if (end - start > MAX_PACKET) throw Error("Oversize video sample");
  for (let j = i + 1; j < feed.length; j++) {
    const next = feed[j].offset + feed[j].size;
    if (next - start > BLOCK) break;
    end = next;
  }
  const range = start + "-" + (end - 1);
  const request = () => fetch(lane.src, {
    headers: { Range: "bytes=" + range },
    cache: "no-store",
    signal,
  });
  // One transient failure of a local media read should not tear down a
  // synchronized decoder group. Replay only this idempotent range, within
  // the same cancellation scope. Never retry a revision or framing mismatch.
  let response;
  try {
    response = await request();
  } catch (error) {
    if (signal.aborted || !(error instanceof TypeError)) throw error;
  }
  if (!response || ([408, 502, 503, 504].includes(response.status) && !response.headers.has("retry-after"))) {
    await response?.body?.cancel().catch(() => {});
    signal.throwIfAborted();
    response = await request();
  }
  if (
    response.status !== 206 ||
    response.headers.get("x-openfilm-media-id") !== lane.index.identity ||
    response.headers.get("content-range") !==
      "bytes " + range + "/" + lane.index.bytes ||
    Number(response.headers.get("content-length")) !== end - start
  ) {
    void response.body?.cancel().catch(() => {});
    throw Error("Video source changed");
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== end - start) throw Error("Short video range");
  return { bytes, start, end };
}

export function playback(lane, { feed, visible, decoder = lane.decoder, submitted = 0, buffered = [], validate }, valid, startup = 1) {
  const { shown, writer } = lane;
  const end = visible.at(-1);
  const queue = [];
  const ready = Promise.withResolvers();
  const stop = new AbortController();
  const { signal } = stop;
  let block,
    loading = false,
    writing = false,
    consumed = 0,
    decoded = 0,
    cursor = 0;
  let clock = shown,
    through = shown,
    sent = shown;
  lane.prefix = null;
  let presented;
  const video = lane.video;
  const note = (_now, meta) => {
    if (signal.aborted) return;
    lane.shown = Math.round(meta.mediaTime * 1e6);
    lane.c.presented = meta.mediaTime;
    presented = video.requestVideoFrameCallback(note);
  };
  function close() {
    if (signal.aborted) return;
    stop.abort();
    if (presented !== undefined) video.cancelVideoFrameCallback(presented);
    block = null;
    for (const frame of queue.splice(0)) frame.close();
    ready.resolve(false);
  }
  // Credits cover queued *and* still-decoding pictures. The decoder also
  // holds its codec reference surfaces. Only one compressed range per lane.
  async function pump() {
    if (loading || signal.aborted || cursor >= feed.length) return;
    loading = true;
    try {
      while (cursor < feed.length && submitted - consumed < PLAYBACK_WINDOW) {
        const p = feed[cursor];
        if (!block || p.offset + p.size > block.end) {
          block = null;
          const next = await readWindow(lane, feed, cursor, signal);
          if (signal.aborted) return;
          block = next;
        }
        const at = p.offset - block.start;
        if (at < 0 || at + p.size > block.bytes.length)
          throw Error("Invalid HEVC packet");
        validate?.(new DataView(block.bytes.buffer), at, p.size, p.key);
        decoder.decode(
          new EncodedVideoChunk({
            type: p.key ? "key" : "delta",
            timestamp: p.pts,
            data: block.bytes.subarray(at, at + p.size),
          })
        );
        cursor++;
        if (p.pts > shown && p.pts <= end) submitted++;
      }
      if (cursor === feed.length) {
        block = null;
        await decoder.flush();
        if (decoded !== visible.length) close();
      }
    } catch {
      close();
    } finally {
      loading = false;
    }
  }
  function output(frame) {
    if (signal.aborted || frame.timestamp <= shown || frame.timestamp > end) {
      frame.close();
      return;
    }
    if (queue.length >= PLAYBACK_WINDOW || !valid(frame, lane.index, visible[decoded])) {
      frame.close();
      close();
      return;
    }
    queue.push(frame);
    decoded++;
    if (decoded >= Math.min(startup, visible.length)) ready.resolve(true);
    drain();
  }
  function canTick(time) {
    // A resolved write doesn't guarantee that Chromium is displaying
    // pictures. Fall back if the compositor stalls even as writes succeed.
    return !(
      signal.aborted ||
      time < clock - 2000 ||
      time - sent > 180000 ||
      (sent > lane.shown && time - lane.shown > 180000)
    );
  }
  // Decide before a single track writes. An incomplete tick is retried
  // from the next clock rather than letting one camera race ahead.
  function available(time) {
    return (
      !writing &&
      (visible[consumed] == null ||
        visible[consumed] > time ||
        (queue.length > 0 && !(visible[consumed + queue.length] <= time)))
    );
  }
  function tick(time) {
    if (!canTick(time)) return false;
    if (presented === undefined)
      presented = video.requestVideoFrameCallback(note);
    // Near a source boundary a 30 Hz refresh can alternate between
    // zero and two eligible frames. Deliver the earlier one when clocks
    // are in step and the second has only just become due. No future PTS,
    // accumulated drift, or waiting for a late decoder/writer.
    const one = visible[consumed],
      two = visible[consumed + 1];
    const period = two - one;
    const steady =
      !writing &&
      period >= 16000 &&
      period <= 42000 &&
      Math.abs(period - (one - sent)) <= 2 &&
      Math.abs(time - clock - period) <= Math.min(6000, period / 5) &&
      time >= two &&
      time - two <= Math.min(4500, period / 6);
    through = steady ? one : time;
    clock = time;
    drain();
    return true;
  }
  // A late decoder output or completed write can service the most recent
  // clock immediately. Never issue parallel writes or consume a future PTS.
  function drain() {
    if (signal.aborted || writing || presented === undefined) return;
    // Select by PTS. A refresh may cover multiple source frames.
    let frame;
    while (queue.length && queue[0].timestamp <= through) {
      frame?.close();
      frame = queue.shift();
      consumed++;
    }
    if (frame) {
      writing = true;
      // Submitted and presented clocks differ while a writer is pending.
      // Only the compositor callback may advance the visible PTS.
      sent = frame.timestamp;
      writer
        .write(frame)
        .catch(close)
        .finally(() => {
          frame.close();
          writing = false;
          drain();
        });
      void pump();
    }
  }
  for (const frame of buffered) output(frame.clone());
  void pump();
  return {
    ready: ready.promise,
    canTick,
    available,
    tick,
    output,
    close,
    signal,
  };
}
