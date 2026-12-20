// Timestamp selection is independent of the export rate. Decode from the preceding
// sync sample in bitstream order, including reference pictures for reordered AVC.
import { avcSamples } from './avc-samples.mjs';
import { presentationOrder } from 'openfilm/kernel/video-index';

/** @typedef {Awaited<ReturnType<typeof avcSamples>> & { display?: Uint32Array }} Track */

// One render shares the metadata read at admission across its windows and
// workers. Each payload request still checks the revision of the open file
// before serving any bytes. Retain neither media data nor open file handles.
export function createWindowsIndex(load = avcSamples) {
  const ready = new Map(), pending = new Map();
  const descriptionLimit = 2 * 1024 ** 2;
  let samples = 0, descriptions = 0;
  async function read(file, signal) {
    const track = await load(file, signal);
    signal?.throwIfAborted();
    const indexed = { ...track, display: presentationOrder(track.samples) };
    if (indexed.description.length > descriptionLimit) return indexed;
    ready.set(file, indexed);
    samples += indexed.samples.length;
    descriptions += indexed.description.length;
    // Bound tiny clips, long recordings and outsize avcC headers separately.
    while (ready.size > 32 || samples > 240_000 || descriptions > descriptionLimit) {
      const [oldest, old] = ready.entries().next().value;
      ready.delete(oldest);
      samples -= old.samples.length;
      descriptions -= old.description.length;
    }
    return indexed;
  }
  return {
    /** @param {string} file @param {AbortSignal} [signal] @returns {Promise<Track>} */
    async get(file, signal) {
      signal?.throwIfAborted();
      const cached = ready.get(file);
      if (cached) {
        ready.delete(file);
        ready.set(file, cached);
        return cached;
      }
      if (!pending.has(file)) pending.set(file, read(file, signal).finally(() => pending.delete(file)));
      const track = await pending.get(file);
      signal?.throwIfAborted();
      return track;
    },
  };
}

/** @param {Track} track @param {number[]} times @param {number} [maxBytes] */
export function samplesFor(track, times, maxBytes = 96 * 1024 ** 2) {
  const { samples, revision, display = presentationOrder(samples), ...config } = track;
  let cursor = 0, start = samples.length, end = 0;
  // Seek once for a late cut, then advance monotonically on its source clock.
  let high = display.length;
  while (cursor + 1 < high) {
    const mid = (cursor + high) >>> 1;
    if (samples[display[mid]].pts <= times[0]) cursor = mid;
    else high = mid;
  }
  const stamps = times.map((t, i) => {
    if (!Number.isSafeInteger(t) || t < 0 || (i && t < times[i-1])) throw new Error('bad source clock');
    while (cursor + 1 < display.length && samples[display[cursor + 1]].pts <= t) cursor++;
    const index = display[cursor], frame = samples[index];
    if (!frame || frame.pts > t) throw new Error('missing AVC frame');
    start = Math.min(start, index);
    end = Math.max(end, index + 1);
    return frame.pts;
  });
  while (start > 0 && !samples[start]?.key) start--;
  if (!stamps.length || !samples[start]?.key) throw new Error('missing sync sample');
  const offset = samples[start].offset;
  const size = samples[end-1].offset + samples[end-1].size - offset;
  if (size <= 0 || size > maxBytes) throw new Error('AVC window too large');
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
export function decodeWindows(plan, tracks, maxBytes = 96 * 1024 ** 2) {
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
    const range = samplesFor(track, times, maxBytes);
    const prior = recent.get(file);
    if (prior && first[i] > prior.last && first[i] - prior.last <= 96
      && times[0] >= prior.times.at(-1) && range.offset >= prior.offset && range.offset < prior.end
      && range.offset + range.size - prior.offset <= maxBytes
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
    file, ...(times.length === range.input.stamps.length ? range : samplesFor(tracks.get(file), times, maxBytes)),
  }));
  const frames = plan.frames.map(f => f.map(layer => {
    const movie = index[layer.movie];
    return { movie, params: pictureUV(layer, ranges[movie].input) };
  }));
  return { ranges, frames };
}

/** @param {import('./metal.mjs').MetalPlan} plan @param {AbortSignal} signal
 * @param {ReturnType<typeof createWindowsIndex>} [windowsIndex] */
export async function pictureInputs(plan, signal, windowsIndex = createWindowsIndex(), maxBytes) {
  const tracks = new Map();
  for (const { file } of plan.movies) tracks.set(file, null);
  const next = tracks.keys();
  const read = async () => {
    for (const file of next) tracks.set(file, await windowsIndex.get(file, signal));
  };
  await Promise.all(Array.from({length: Math.min(4, tracks.size)}, read));
  return decodeWindows(plan, tracks, maxBytes);
}

// Install by JSHandle in either the isolated WebGPU tab or the film surface.
// The latter may only request the same local video URL the timeline uses.
export function createPacketReader() {
  return async function reader({ stamps, packets, codec, description, width, height }, source) {
    const wanted = new Set(stamps);
    // Keep the decoder (and its reference pictures) alive across small
    // HTTP ranges. The render interval can be much larger than one range.
    const stop = new AbortController();
    let view, origin = 0, reading = false, ahead;
    async function readRange(i) {
      const { src, identity } = source;
      // Start decoding without first waiting for the entire GOP. After the
      // first group overlap one bounded read with the decoder's work.
      const limit = i ? 4 * 1024 ** 2 : 2 * 1024 ** 2;
      const start = packets[i].offset;
      let last = start + packets[i].size;
      if (start < 0 || last - start > 12 * 1024 ** 2) throw new Error('oversized background packet');
      while (++i < packets.length) {
        const end = packets[i].offset + packets[i].size;
        if (packets[i].offset < last) throw new Error('invalid packet order');
        if (end - start > limit) break;
        last = end;
      }
      if (last > source.size) throw new Error('invalid background range');
      const size = last - start, offset = source.offset + start, end = offset + size - 1;
      const response = await fetch(src, { mode: 'same-origin', redirect: 'error', cache: 'no-store',
        signal: stop.signal, headers: { Range: 'bytes=' + offset + '-' + end } });
      if (response.status !== 206 || response.headers.get('x-openfilm-media-id') !== identity
          || response.headers.get('content-length') !== String(size)
          || !response.headers.get('content-range')?.startsWith('bytes ' + offset + '-' + end + '/')) {
        await response.body?.cancel();
        throw new Error('background source changed');
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== size) throw new Error('incomplete background');
      stop.signal.throwIfAborted();
      return { view: new DataView(buffer), start, until: i };
    }
    function accept(range) {
      stop.signal.throwIfAborted();
      view = range.view;
      origin = range.start;
      ahead = range.until < packets.length ? readRange(range.until) : undefined;
      // Decoding may be cancelled before it reaches this range. Propagate
      // any read failure when the range is actually consumed.
      ahead?.catch(() => {});
    }
    accept(await readRange(0));
    const pictures = new Map();
    let error, wake, done = false, next = 0, cursor = 0;
    const notify = () => { wake?.(); wake = null; };
    const fail = e => { error = e; notify(); };
    const decoder = new VideoDecoder({
      error: fail,
      output(frame) {
        if (done || error) frame.close();
        else if (frame.displayWidth !== width || frame.displayHeight !== height) {
          frame.close();
          fail(new Error('unexpected decoded geometry'));
        } else if (!wanted.has(frame.timestamp) || pictures.has(frame.timestamp)) frame.close();
        else { pictures.set(frame.timestamp, frame); notify(); }
      },
    });
    try {
      decoder.configure({ codec, codedWidth: width, codedHeight: height,
        hardwareAcceleration: 'prefer-hardware',
        description: Uint8Array.from(atob(description), c => c.charCodeAt(0)) });
    } catch (e) { close(); throw e; }
    // A non-reference slice cannot influence any later picture. In-band
    // parameter sets could override the geometry or colour we checked in avcC.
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
      if (decoder.state !== 'configured' || error || done || reading || next === packets.length) return;
      try {
        while (next < packets.length && decoder.decodeQueueSize < 6 && pictures.size < 4) {
          const { key, pts, offset: at, size } = packets[next];
          const offset = at - origin;
          if (offset < 0 || offset + size > view.byteLength) {
            if (!ahead || offset < 0) throw new Error('invalid packet offset');
            reading = true;
            view = null;
            ahead.then(range => { accept(range); reading = false; pump(); }).catch(fail);
            return;
          }
          next++;
          if (discardable(offset, size) && !key && !wanted.has(pts)) continue;
          decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta',
            timestamp: pts, data: new Uint8Array(view.buffer, offset, size) }));
        }
        if (next === packets.length) decoder.flush().then(() => { done = true; notify(); }, fail);
      } catch (e) { fail(e); }
    }
    decoder.ondequeue = pump;
    pump();
    function close() {
      done = true;
      stop.abort();
      ahead = undefined;
      view = null;
      notify();
      if (decoder.state !== 'closed') decoder.close();
      for (const frame of pictures.values()) frame.close();
      pictures.clear();
    }
    return {
      close,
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
          close();
          return true;
        }
        pump();
        return false;
      },
    };
  };
}

// Runs on a blank, private loopback origin. No film script, file paths or
// user-supplied JavaScript run in this page. Only bounded packet ranges enter it.
export async function drawPictures({ inputs, frames, overlays, indices, reader }) {
  const active = new Map();
  let ahead = 0;
  function prepare(i) {
    if (!active.has(i)) {
      const opening = reader(inputs[i], inputs[i].source);
      opening.catch(() => {});
      active.set(i, opening);
    }
    return active.get(i);
  }
  while (ahead < Math.min(inputs.length, 2)) prepare(ahead++);
  globalThis.ink.splice(0, globalThis.ink.length, ...overlays);
  const draw = globalThis.draw;
  let sending, previous, first = 0, scaled = 0;
  async function deliver(first, pending) {
    const body = await pending;
    await sending;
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
    const { pixels, scaled: single } = await draw(layers, pictures, indices[i], true, true, i + 1 === frames.length);
    if (single) scaled++;
    readers.forEach((r, j) => { if (r.advance()) active.delete(layers[j].movie); });
    if (!pixels) continue;
    // Wait only for the preceding buffer to be unmapped and its POST to
    // start. FFmpeg, the next GPU batch and the next readback can overlap.
    await previous;
    previous = deliver(first, pixels);
    previous.catch(() => {});
    first = i + 1;
  }
  await previous;
  await sending;
  globalThis.ink.length = 0;
  return scaled;
}
