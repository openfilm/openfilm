import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { alignedAvc, avcReader } from './avc-preview.mjs';

test('an incoming AVC batch can finish before its surfaces replace the previous cut', () => {
  const busy = new AbortController();
  const cameras = Array.from({ length: 3 }, () => ({
    avc: true, reader: {}, busy, visible: false, parked: false,
    c: { at: 1, pictureEnd: 5, row: {}, el: { muted: true }, span: { from: 2, to: 6, speed: 1 } },
  }));
  assert.equal(alignedAvc(cameras), true);
  assert.equal(alignedAvc(cameras.slice(1)), false);
  const [first, ...rest] = cameras;
  for (const patch of [{ busy: new AbortController() }, { reader: null }, { avc: false }, { failed: true }])
    assert.equal(alignedAvc([{ ...first, ...patch }, ...rest]), false);
  for (const patch of [{ pictureEnd: 4 }, { at: 0 }, { row: { reverse: true } }, { el: { muted: false } }])
    assert.equal(alignedAvc([{ ...first, c: { ...first.c, ...patch } }, ...rest]), false);
  for (const patch of [{ speed: 2 }, { clock: {} }, { from: 3 }, { to: 4 }]) {
    const c = { ...first.c, span: { ...first.c.span, ...patch } };
    assert.equal(alignedAvc([{ ...first, c }, ...rest]), false);
  }
});

const nal = type => [0, 0, 0, 1, type];

// Exercise the real byte window, access-unit selection and surface ownership
// without requiring WebCodecs in Node. Each decoder can finish in any order.
function scene(t, { length = 32, output = 'immediate', samples = {}, pts = {}, spacing = 0, resettable = true } = {}) {
  const bytes = [], decoders = [], frames = [], sent = [];
  const packets = Array.from({ length }, (_, i) => {
    const key = i % 16 === 0;
    const unit = samples[i] ?? nal(key ? 0x65 : 0x41);
    // Sparse interleaving exercises byte budgets without allocating the gaps.
    const offset = spacing ? i * spacing : bytes.length;
    bytes.push(...unit);
    return { start: i - i % 16, key, pts: pts[i] ?? i * 33333, offset, size: unit.length };
  });
  const lane = {
    src: 'http://localhost/video.mp4?of-load=one', signal: new AbortController().signal,
    index: { codec: 'avc1.640033', width: 3840, height: 2160, description: 'AQID',
      identity: 'original', bytes: packets.at(-1).offset + packets.at(-1).size, packets,
      order: packets.map((_, i) => i).sort((i,j) => packets[i].pts - packets[j].pts) },
  };
  const state = { lane, reads: 0, ranges: [], checks: 0, same: true, valid: true, decoders, frames, sent, packets };
  class Decoder {
    state = 'unconfigured';
    resets = 0;
    decodeQueueSize = 0;
    constructor(callbacks) {
      this.callbacks = callbacks;
      if (!resettable) this.reset = undefined;
      decoders.push(this);
    }
    configure(config) {
      assert.notEqual(this.state, 'closed');
      this.state = 'configured';
      this.config = config;
    }
    reset() {
      assert.notEqual(this.state, 'closed');
      this.resets++;
      this.state = 'unconfigured';
      this.decodeQueueSize = 0;
    }
    close() { this.state = 'closed'; }
    emit(timestamp) {
      const frame = { timestamp, close() { this.closed = true; }, clone() { return { timestamp }; } };
      frames.push(frame);
      this.callbacks.output(frame);
      return frame;
    }
    decode(chunk) {
      assert.equal(this.state, 'configured');
      sent.push(chunk);
      if (output === 'immediate') this.emit(chunk.timestamp);
      if (output === 'queued') this.decodeQueueSize++;
    }
    async flush() {}
  }
  const globals = { VideoDecoder: Decoder, EncodedVideoChunk: class { constructor(values) { Object.assign(this, values); } } };
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
  }
  t.mock.method(globalThis, 'fetch', async (src, { headers }) => {
    assert.equal(src, lane.src);
    state.reads++;
    if (state.delay) await state.delay;
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(headers.Range);
    state.ranges.push(+start);
    const body = spacing ? nal(packets[+start / spacing].key ? 0x65 : 0x41) : bytes.slice(+start, +end + 1);
    return new Response(Uint8Array.from(body), {
      status: 206, headers: { 'content-range': 'bytes ' + start + '-' + end + '/' + lane.index.bytes,
        'content-length': String(end - start + 1), 'x-openfilm-media-id': state.same ? 'original' : 'changed' },
    });
  });
  const reader = avcReader(lane, (f, index, goal) => state.valid && index === lane.index && f.timestamp === goal,
    async () => { state.checks++; if (!state.same) throw Error('source replaced'); });
  t.after(reader.close);
  return { state, remember: reader.remember, close: reader.close, approaching: reader.approaching, continuation: reader.continuation, consume: reader.consume,
    seek: (id, signal = new AbortController().signal, lifetime) => reader.seek(id, signal, lifetime) };
}

test('redirect during the first range reads it once and never feeds the abandoned target', async t => {
  const { seek, state, approaching } = scene(t);
  const turn = new AbortController(), batch = new AbortController();
  const delay = Promise.withResolvers();
  state.delay = delay.promise;
  const old = seek(12, turn.signal, batch.signal);
  await setImmediate();
  assert.equal(approaching(6), true);
  turn.abort();
  delay.resolve();
  await assert.rejects(old, { name: 'AbortError' });
  assert.equal(state.sent.length, 0);
  assert.equal((await seek(6)).timestamp, state.packets[6].pts);
  assert.equal(state.reads, 1);
  assert.equal(state.decoders.length, 1);
  assert.equal(state.sent.length, 7);
});

test('reversing past the first keyframe before any output starts at the earlier GOP', async t => {
  const { seek, state, approaching } = scene(t);
  const turn = new AbortController(), batch = new AbortController();
  const delay = Promise.withResolvers();
  state.delay = delay.promise;
  const old = seek(25, turn.signal, batch.signal);
  await setImmediate();
  const within = approaching(19), earlier = approaching(15);
  turn.abort();
  delay.resolve();
  await assert.rejects(old, { name: 'AbortError' });
  assert.equal(state.sent.length, 0);
  assert.equal((await seek(15)).timestamp, state.packets[15].pts);
  assert.equal(within, true);
  assert.equal(earlier, false);
  assert.equal(state.decoders[0].resets, 1);
  assert.deepEqual(state.ranges, [state.packets[16].offset, state.packets[0].offset]);
  assert.equal(state.sent[0].timestamp, state.packets[0].pts);
});

test('leaving a visible shot during a second read preserves only its completed prefix', async t => {
  const { seek, state } = scene(t, { spacing: 8 * 1024 * 1024 });
  const front = await seek(1);
  const delay = Promise.withResolvers();
  state.delay = delay.promise;
  const cut = new AbortController();
  const abandoned = seek(11, cut.signal);
  await setImmediate();
  cut.abort();
  delay.resolve();
  await assert.rejects(abandoned, { name: 'AbortError' });
  assert.equal(state.sent.length, 2);
  assert.equal(front.timestamp, state.packets[1].pts);
  const returned = await seek(5);
  assert.equal(returned.timestamp, state.packets[5].pts);
  assert.equal(state.decoders.length, 1);
  assert.equal(state.sent.length, 6);
  assert.equal(state.ranges.filter(at => at === state.packets[2].offset).length, 2);
  assert.equal(state.ranges.filter(at => at === state.packets[0].offset).length, 1);
});

test('retarget an available reverse position but never an omitted or forward picture', async t => {
  const { seek, approaching, state } = scene(t, { output: 'queued', samples: { 2: nal(1) } });
  const stop = new AbortController();
  const pending = seek(12, stop.signal);
  await setImmediate();
  assert.equal(approaching(9), true);
  assert.equal(approaching(2), false);
  assert.equal(approaching(3), true); // Submitted and still in flight.
  assert.equal(approaching(-1), false);
  assert.equal(approaching(13), false);
  stop.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  const next = seek(9);
  const decoder = state.decoders[0];
  decoder.decodeQueueSize = 0;
  decoder.ondequeue();
  await setImmediate();
  decoder.emit(state.packets[9].pts);
  assert.equal((await next).timestamp, state.packets[9].pts);
  assert.equal(state.decoders.length, 1);
});

test('AVC skips only distant non-reference access units and rechecks exact cached pictures', async t => {
  const { seek, state, close } = scene(t, { samples: {
    1: nal(1), 2: [...nal(1), ...nal(0x41)], 3: nal(1), 6: nal(1),
  } });
  assert.equal((await seek(10)).timestamp, state.packets[10].pts);
  assert.deepEqual(state.sent.map(x => x.timestamp / 33333), [0, 2, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(state.sent[0].type, 'key');
  assert.deepEqual(Array.from(state.decoders[0].config.description), [1, 2, 3]);
  assert.equal(state.frames.filter(f => !f.closed).length, 5);
  assert.equal((await seek(8)).timestamp, state.packets[8].pts);
  assert.equal(state.sent.length, 9);
  assert.equal((await seek(11)).timestamp, state.packets[11].pts);
  assert.equal(state.decoders.length, 1);
  assert.equal(state.reads, 1);
  state.same = false;
  await assert.rejects(seek(11), /source replaced/);
  assert.equal(state.checks, 4);
  close();
  assert.ok(state.frames.every(f => f.closed));
});

test('AVC accepts reordered output only at the requested PTS and closes duplicates and late frames', async t => {
  const { seek, state } = scene(t, { output: 'queued', resettable: false, pts: { 1: 100000, 2: 33333, 3: 66667 } });
  const first = seek(2);
  await setImmediate();
  const decoder = state.decoders[0];
  assert.deepEqual(state.sent.map(x => x.timestamp), [0, 100000, 33333, 66667, 133332]);
  decoder.emit(0);
  decoder.emit(33333);
  assert.equal(decoder.emit(33333).closed, true);
  assert.equal((await first).timestamp, 33333);
  const later = seek(17);
  await setImmediate();
  assert.equal(decoder.state, 'closed');
  assert.equal(decoder.emit(566661).closed, true);
  assert.equal(state.sent[5].type, 'key');
  state.decoders[1].emit(state.packets[17].pts);
  assert.equal((await later).timestamp, state.packets[17].pts);
});

test('same-GOP rewinds replay only the bounded compressed prefix, releasing previous surfaces', async t => {
  const spacing = 4 * 1024 * 1024;
  const { seek, state, close } = scene(t, { spacing });
  await seek(15);
  const prior = state.frames.slice();
  assert.equal(state.reads, 16);
  assert.equal((await seek(9)).timestamp, state.packets[9].pts);
  assert.ok(prior.every(f => f.closed));
  assert.equal(state.decoders.length, 1);
  assert.equal(state.decoders[0].resets, 1);
  assert.equal(state.sent[16].type, 'key');
  // The packet starting at 32 MiB ends outside the retained prefix.
  assert.deepEqual(state.ranges.slice(16), [8 * spacing, 9 * spacing]);
  assert.equal((await seek(2)).timestamp, state.packets[2].pts);
  assert.equal(state.reads, 18);
  close();
  assert.equal(state.decoders[0].state, 'closed');
  assert.ok(state.frames.every(f => f.closed));
});

test('changing GOP discards its prefix even when the old range covered both GOPs', async t => {
  const { seek, state } = scene(t);
  for (const id of [13, 19, 4]) assert.equal((await seek(id)).timestamp, state.packets[id].pts);
  assert.deepEqual(state.ranges, [0, state.packets[16].offset, 0]);
  assert.equal(state.decoders[0].resets, 2);
});

test('a rewind using cached bytes cannot publish after a source replacement', async t => {
  const { seek, state } = scene(t);
  await seek(14);
  state.same = false;
  await assert.rejects(seek(3), /source replaced/);
  assert.equal(state.reads, 1);
  assert.equal(state.checks, 2);
  assert.ok(!state.lane.failed);
});

test('reverse retention uses exact variable timestamps within five slots, including non-reference pictures', async t => {
  const { seek, state, approaching } = scene(t, {
    samples: { 3: nal(1) }, pts: { 3: 98765, 6: 201234, 9: 294321, 12: 402345 },
  });
  for (const id of [15, 12, 9]) assert.equal((await seek(id)).timestamp, state.packets[id].pts);
  const count = state.sent.length;
  assert.equal(state.decoders[0].resets, 1);
  assert.equal(state.frames.filter(f => !f.closed).length, 5);
  assert.equal(approaching(3), true);
  for (const id of [6, 3, 0]) assert.equal((await seek(id)).timestamp, state.packets[id].pts);
  assert.equal(state.sent.length, count);
  assert.equal(state.checks, 6);
});

test('a continuation separates buffered, in-flight and unsent pictures in presentation order', async t => {
  const { seek, state, continuation, consume } = scene(t, {
    output: 'queued', pts: { 1: 100000, 2: 33333, 3: 66667 },
  });
  const pending = seek(2);
  await setImmediate();
  const decoder = state.decoders[0];
  decoder.emit(0);
  decoder.emit(33333);
  const held = decoder.emit(66667);
  const { timestamp } = await pending;
  // The clip ends before the next unsent packet. A decoder can still
  // hold these last B pictures until flush, so let the player take over.
  assert.equal(continuation(timestamp, state.packets[5].pts), null);
  const plan = continuation(timestamp, state.packets[6].pts);
  assert.equal(plan.decoder, decoder);
  assert.deepEqual(plan.visible, [66667, 100000, 133332, 166665]);
  assert.deepEqual(plan.buffered, [held]);
  assert.equal(plan.submitted, 3);
  assert.deepEqual(plan.feed, [state.packets[5]]);
  assert.equal(held.closed, undefined);
  const output = [];
  state.lane.playing = { output: f => output.push(f.timestamp) };
  consume();
  assert.ok(state.frames.every(f => f.closed));
  assert.equal(decoder.state, 'configured');
  decoder.emit(100000);
  assert.deepEqual(output, [100000]);
});

test('continuation rejects a stale PTS, invalid end, exhausted feed and unavailable decoder', async t => {
  const { seek, state, continuation, close } = scene(t);
  const { timestamp } = await seek(5);
  const end = state.packets[15].pts;
  assert.ok(continuation(timestamp, end));
  assert.equal(continuation(timestamp + 1, end), null);
  assert.equal(continuation(timestamp, Infinity), null);
  assert.equal(continuation(timestamp, state.packets[6].pts), null);
  const last = await seek(state.packets.length - 1);
  assert.equal(continuation(last.timestamp, last.timestamp + 33333), null);
  await seek(5);
  assert.ok(continuation(timestamp, end));
  state.decoders[0].reset();
  assert.equal(continuation(timestamp, end), null);
  close();
  assert.equal(continuation(timestamp, end), null);
});

test('a decoder error after the still invalidates playback continuation', async t => {
  const { seek, state, continuation } = scene(t);
  const { timestamp } = await seek(3);
  assert.ok(continuation(timestamp, 900000));
  state.decoders[0].callbacks.error(Error('driver stopped'));
  assert.equal(continuation(timestamp, 900000), null);
});

test('a seek with too much outstanding lookahead returns to the ordinary player', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { seek, continuation, state } = scene(t, { output: 'silent' });
  const pending = seek(0);
  // A delayed IDR requires extra submissions before the output callback.
  await setImmediate();
  t.mock.timers.tick(16);
  await setImmediate();
  assert.ok(state.sent.length > 6);
  state.decoders[0].emit(0);
  await pending;
  assert.equal(continuation(0, 900000), null);
});

test('a stalled output queue can reclaim neighbours without losing the requested picture', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { seek, state } = scene(t, { output: 'queued' });
  const pending = seek(4);
  await setImmediate();
  const decoder = state.decoders[0];
  const neighbour = decoder.emit(33333);
  await setImmediate();
  t.mock.timers.tick(64);
  assert.equal(neighbour.closed, true);
  const target = decoder.emit(4 * 33333);
  assert.equal((await pending).timestamp, target.timestamp);
  t.mock.timers.tick(1200);
  assert.equal(target.closed, undefined);
});

test('an omitted packet with later display time blocks continuation', async t => {
  const { seek, state, continuation } = scene(t, { samples: { 1: nal(1) }, pts: { 1: 400000, 12: 33333 } });
  const { timestamp } = await seek(10);
  assert.equal(state.sent.some(p => p.timestamp === 400000), false);
  assert.equal(continuation(timestamp, 900000), null);
});

test('continuation refuses a missing intermediate output even with further packets available', async t => {
  const { seek, state, continuation } = scene(t, { output: 'queued' });
  const pending = seek(2);
  await setImmediate();
  const decoder = state.decoders[0];
  decoder.emit(state.packets[2].pts);
  decoder.emit(state.packets[4].pts);
  const { timestamp } = await pending;
  assert.equal(continuation(timestamp, 900000), null);
});

test('AVC limits queued inputs and a cancelled seek relinquishes its listener', async t => {
  const { seek, state } = scene(t, { output: 'queued' });
  const stop = new AbortController();
  const pending = seek(12, stop.signal);
  await setImmediate();
  assert.equal(state.sent.length, 5);
  stop.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(getEventListeners(stop.signal, 'abort').length, 0);
  assert.equal(state.checks, 0);
});

test('AVC limits lookahead when output stalls and propagates decoder failure', async t => {
  const { seek, state } = scene(t, { output: 'silent' });
  const pending = seek(2);
  await setImmediate();
  assert.ok(state.sent.length <= 19);
  state.decoders[0].callbacks.error(Error('decoder unavailable'));
  await assert.rejects(pending, /decoder unavailable/);
});

test('AVC refuses a missing picture after flushing the last packet', async t => {
  const { seek } = scene(t, { output: 'silent', length: 3 });
  await assert.rejects(seek(2), /Missing AVC timestamp/);
});

test('AVC refuses a different media revision before submitting its bytes', async t => {
  const { seek, state } = scene(t);
  state.same = false;
  await assert.rejects(seek(0), /source changed/);
  assert.equal(state.sent.length, 0);
  assert.ok(!state.lane.failed);
});

test('AVC never returns a frame rejected by the presentation guard', async t => {
  const { seek, state } = scene(t);
  state.valid = false;
  await assert.rejects(seek(2), /presentation mismatch/);
  assert.equal(state.lane.failed, true);
});

for (const [kind, unit] of [
  ['non-IDR sync sample', nal(0x41)], ['in-band SPS', [...nal(0x65), ...nal(0x67)]],
  ['in-band PPS', [...nal(0x68), ...nal(0x65)]], ['zero length', [0, 0, 0, 0, 0x65]],
  ['truncated NAL', [0, 0, 0, 8, 0x65]],
]) {
  test('AVC rejects ' + kind + ' before decoding', async t => {
    const { seek, state } = scene(t, { samples: { 0: unit } });
    await assert.rejects(seek(0), /AVC/);
    assert.equal(state.sent.length, 0);
    assert.equal(state.lane.failed, true);
  });
}

test('a recent exact still bridges a same-GOP reset without advancing playback or the decoder', async t => {
  const { seek, remember, state, continuation, close } = scene(t);
  await seek(3);
  remember(0);
  await seek(15);
  const d = state.decoders[0];
  const inflight = t.mock.method(d, 'decode', () => { d.decodeQueueSize++; });
  const stop = new AbortController();
  const pending = seek(9, stop.signal);
  await setImmediate();
  assert.equal(d.resets, 1);
  assert.equal(d.decodeQueueSize, 5);
  stop.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  const picture = await seek(3);
  assert.equal(picture.timestamp, state.packets[3].pts);
  assert.equal(d.resets, 1);
  assert.equal(d.decodeQueueSize, 5);
  assert.equal(continuation(picture.timestamp, 600000), null);
  inflight.mock.restore();
  d.decodeQueueSize = 0;
  for (let i = 0; i < 5; ++i) d.emit(state.packets[i].pts);
  assert.equal((await seek(11)).timestamp, state.packets[11].pts);
  assert.equal(d.resets, 1);
  assert.ok(state.frames.filter(f => !f.closed).length <= 5);
  close();
  assert.ok(state.frames.every(f => f.closed));
});

test('retained AVC positions stay bound to their source revision and random-access point', async t => {
  const { seek, remember, state } = scene(t);
  await seek(3);
  remember(0);
  await seek(14);
  const position = state.frames.find(f => f.timestamp === state.packets[3].pts);
  assert.ok(!position.closed);
  state.same = false;
  await assert.rejects(seek(3), /source replaced/);
  state.same = true;
  await seek(25);
  assert.ok(position.closed);
  const reads = state.reads;
  await seek(3);
  assert.ok(state.reads > reads);
});
