// Timestamp selection is independent of the export rate. Decode from the preceding
// sync sample in bitstream order, including reference pictures for reordered AVC.
import { avcSamples } from './avc-samples.mjs';

/** @typedef {Awaited<ReturnType<typeof avcSamples>>} Track */
/** @param {Track} track @param {number[]} times */
export function samplesFor(track, times) {
  const { samples, revision, ...config } = track;
  const display = samples.map((s, i) => ({ pts: s.pts, i })).sort((a, b) => a.pts - b.pts);
  let cursor = 0, start = samples.length, end = 0;
  const stamps = times.map((t, i) => {
    if (!Number.isSafeInteger(t) || t < 0 || (i && t < times[i-1])) throw new Error('bad source clock');
    while (cursor + 1 < display.length && display[cursor + 1].pts <= t) cursor++;
    const frame = display[cursor];
    if (!frame || frame.pts > t) throw new Error('missing AVC frame');
    start = Math.min(start, frame.i);
    end = Math.max(end, frame.i + 1);
    return frame.pts;
  });
  while (start > 0 && !samples[start]?.key) start--;
  if (!stamps.length || !samples[start]?.key) throw new Error('missing sync sample');
  const offset = samples[start].offset;
  const size = samples[end-1].offset + samples[end-1].size - offset;
  if (size <= 0 || size > 96 * 1024 ** 2) throw new Error('AVC window too large');
  const packets = samples.slice(start, end).map(s => ({ ...s, offset: s.offset - offset }));
  return { offset, size, revision, input: { ...config, stamps, packets } };
}

// Match the device-pixel snapping of the native compositor. Negative extents
// describe a contained video with transparent letterboxing.
export function pictureUV({ params, fit }, { width, height }) {
  const p = params.slice();
  if (fit === 'fill') p.splice(4, 4, 0, 0, 1, 1);
  else if (fit === 'contain') {
    const ratio = Math.min(p[2] / width, p[3] / height);
    for (let i = 0; i < 2; i++) {
      const box = p[2+i], extent = (i ? height : width) * ratio, size = Math.round(extent);
      if (!size) throw new Error('empty video');
      const offset = Math.round((box - extent) * p[4+i]);
      const origin = p[i] + box / 2 + (offset - box / 2) * p[8];
      p[4+i] = Math.sign(origin) * Math.round(Math.abs(origin));
      p[6+i] = -size * p[8];
    }
  } else {
    const ratio = Math.max(p[2] / width, p[3] / height);
    p[6] = p[2] / (ratio * width);
    p[7] = p[3] / (ratio * height);
    p[4] *= 1 - p[6];
    p[5] *= 1 - p[7];
  }
  return p;
}

// A shot often continues on a different layer a few cuts later. If seeking
// there would decode the same GOP again, keep its reader across the gap.
// Never reorder layers or let overlapping shots consume each other's frames.
export function decodeWindows(plan, tracks) {
  const first = [], last = [], occupied = plan.frames.map(f => f.length);
  plan.frames.forEach((frame, at) => {
    for (const { movie } of frame) {
      first[movie] ??= at;
      last[movie] = at;
    }
  });
  const windows = [], index = [], recent = new Map();
  for (const [i, { file, times }] of plan.movies.entries()) {
    const track = tracks.get(file);
    const range = samplesFor(track, times);
    const prior = recent.get(file);
    if (prior && first[i] > prior.last && first[i] - prior.last <= 96
      && times[0] >= prior.times.at(-1) && range.offset >= prior.offset && range.offset < prior.end
      && range.offset + range.size - prior.offset <= 96 * 1024 ** 2
      && occupied.slice(prior.last + 1, first[i]).every(n => n < 3)) {
      for (let f = prior.last + 1; f < first[i]; f++) occupied[f]++;
      prior.last = last[i];
      prior.end = Math.max(prior.end, range.offset + range.size);
      prior.times.push(...times);
      index.push(prior.id);
    } else {
      const id = windows.length;
      const next = { id, file, times: [...times], last: last[i], range, offset: range.offset, end: range.offset + range.size };
      recent.set(file, next);
      windows.push(next);
      index.push(id);
    }
  }
  const ranges = windows.map(({ file, times, range }) => ({
    file, ...(times.length === range.input.stamps.length ? range : samplesFor(tracks.get(file), times)),
  }));
  const frames = plan.frames.map(f => f.map(layer => {
    const movie = index[layer.movie];
    return { movie, params: pictureUV(layer, ranges[movie].input) };
  }));
  return { ranges, frames };
}

/** @param {import('./metal.mjs').MetalPlan} plan @param {AbortSignal} signal */
export async function pictureInputs(plan, signal) {
  const tracks = new Map();
  for (const { file } of plan.movies) tracks.set(file, null);
  const next = tracks.keys();
  const read = async () => {
    for (const file of next) tracks.set(file, await avcSamples(file, signal));
  };
  await Promise.all(Array.from({length: Math.min(4, tracks.size)}, read));
  return decodeWindows(plan, tracks);
}

// Runs on a blank, private loopback origin. No film script, file paths or
// user-supplied JavaScript run in this page. Only bounded packet ranges enter it.
export async function drawPictures({ inputs, frames, overlays, indices, batchSize }) {
  async function reader(index) {
    const { stamps, packets, codec, description, width, height } = inputs[index];
    const wanted = new Set(stamps);
    const response = await fetch('source/' + index);
    if (!response.ok) throw new Error('source read failed');
    const bytes = await response.arrayBuffer();
    const pictures = new Map();
    let error, wake, done = false, next = 0, cursor = 0;
    const notify = () => { wake?.(); wake = null; };
    const fail = e => { error = e; notify(); };
    const decoder = new VideoDecoder({
      error: fail,
      output(frame) {
        if (frame.displayWidth !== width || frame.displayHeight !== height) {
          frame.close();
          fail(new Error('unexpected decoded geometry'));
        } else if (!wanted.has(frame.timestamp)) frame.close();
        else { pictures.set(frame.timestamp, frame); notify(); }
      },
    });
    decoder.configure({ codec, codedWidth: width, codedHeight: height,
      description: Uint8Array.from(atob(description), c => c.charCodeAt(0)) });
    // A non-reference slice cannot influence any later picture. In-band
    // parameter sets could override the geometry or colour we checked in avcC.
    const view = new DataView(bytes);
    function discardable(offset, size) {
      const end = offset + size;
      let discard = true;
      while (offset < end) {
        if (offset + 5 > end) throw new Error('truncated AVC packet');
        const header = view.getUint8(offset + 4);
        if ([7, 8].includes(header & 31)) throw new Error('in-band AVC configuration');
        if (header !== 1) discard = false;
        const n = view.getUint32(offset);
        if (!n) throw new Error('empty AVC unit');
        offset += 4 + n;
      }
      if (offset !== end) throw new Error('invalid AVC unit size');
      return discard;
    }
    // Keep enough packets for B frames. Never queue a complete 4K clip or
    // let decoded pictures outrun the encoder without bound.
    function pump() {
      if (decoder.state !== 'configured' || error || next === packets.length) return;
      try {
        while (next < packets.length && decoder.decodeQueueSize < 6 && pictures.size < 4) {
          const { key, pts, offset, size } = packets[next++];
          if (discardable(offset, size) && !key && !wanted.has(pts)) continue;
          decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta',
            timestamp: pts, data: new Uint8Array(bytes, offset, size) }));
        }
        if (next === packets.length) decoder.flush().then(() => { done = true; notify(); }, fail);
      } catch (e) { fail(e); }
    }
    decoder.ondequeue = pump;
    pump();
    return {
      async current() {
        const stamp = stamps[cursor];
        while (!error && !done && !pictures.has(stamp)) await new Promise(resolve => { wake = resolve; });
        if (error) throw error;
        const frame = pictures.get(stamp);
        if (!frame) throw new Error('decoder missed requested PTS');
        return frame;
      },
      advance() {
        const stamp = stamps[cursor++];
        if (stamps[cursor] !== stamp) {
          pictures.get(stamp).close();
          pictures.delete(stamp);
        }
        if (cursor === stamps.length) {
          decoder.close();
          for (const frame of pictures.values()) frame.close();
          return true;
        }
        pump();
        return false;
      },
    };
  }
  const active = new Map();
  let ahead = 0;
  function prepare(i) {
    if (!active.has(i)) {
      const opening = reader(i);
      opening.catch(() => {});
      active.set(i, opening);
    }
    return active.get(i);
  }
  while (ahead < Math.min(inputs.length, 2)) prepare(ahead++);
  globalThis.ink.splice(0, globalThis.ink.length, ...overlays);
  const draw = globalThis.draw;
  let sending, previous, scaled = 0;
  const batch = [];
  async function deliver(i, pending) {
    batch.push(await pending);
    if (batch.length < batchSize && i + 1 < frames.length) return;
    await sending;
    // Joining Blobs retains the immutable readbacks, without a JS pixel
    // copy. Only one POST, one bounded batch and two GPU buffers in flight.
    const first = i + 1 - batch.length;
    const body = batch.length === 1 ? batch[0] : new Blob(batch);
    batch.length = 0;
    sending = fetch('frame/' + first, { method: 'POST', body }).then(r => {
      if (!r.ok) throw new Error('frame write failed');
    });
    sending.catch(() => {});
  }
  for (let i = 0; i < frames.length; i++) {
    const layers = frames[i];
    const current = layers.map(l => {
      ahead = Math.max(ahead, l.movie + 1);
      return prepare(l.movie);
    });
    while (ahead < inputs.length && active.size < 3) prepare(ahead++);
    const readers = await Promise.all(current);
    const pictures = await Promise.all(readers.map(r => r.current()));
    const { pixels, scaled: single } = await draw(layers, pictures, indices[i], true, true);
    if (single) scaled++;
    readers.forEach((r, j) => { if (r.advance()) active.delete(layers[j].movie); });
    if (previous) await deliver(i - 1, previous);
    previous = pixels;
  }
  if (previous) await deliver(frames.length - 1, previous);
  await sending;
  return scaled;
}
