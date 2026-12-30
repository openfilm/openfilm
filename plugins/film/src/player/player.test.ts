import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { limiterHistory } from 'openfilm/kernel/sound-engine';
import { Player, anchorTime, asMade, bufferTime, decodePlan, decodes, EASE_STEP, LONG_SOUND, easedLead, fadeSteps, fileTime, joinAt, JUMP, nextSoundFetch, playbackParts, soundClockMoves, soundKey, soundsDue, stretchRate } from './player.ts';
import { clipLevels, levelAt, mediaPlays, type VolumeEase, type VolumePoint } from '../../lib/film-doc.mjs';

test('a sound\'s fades as ramps: where it is now, then each corner after it', () => {
  /* 4 s long, 1 s in, 2 s out */
  assert.deepEqual(fadeSteps(0, 4, [1, 2]), [[0, 0], [1, 1], [2, 1], [4, 0]]);
  assert.deepEqual(fadeSteps(0.5, 4, [1, 2]), [[0.5, 0.5], [1, 1], [2, 1], [4, 0]]);
  /* played from inside the fade out */
  assert.deepEqual(fadeSteps(3, 4, [1, 2]), [[3, 0.5], [4, 0]]);
  assert.deepEqual(fadeSteps(1, 4, undefined), [[1, 1]]);
  /* only a fade out: full until it starts */
  assert.deepEqual(fadeSteps(0, 2, [0, 0.5]), [[0, 1], [1.5, 1], [2, 0]]);
});

test('a sound\'s volume over its time as ramps: each point, steps between two (the line bends), times its fades', () => {
  const levels: [number, number][] = [[1, 1], [2, 0.125]];
  const steps = fadeSteps(0, 4, undefined, levels);
  assert.deepEqual(steps[0], [0, 1], 'before its first point: its level');
  assert.ok(steps.some(([u, g]) => u === 1 && g === 1), 'at the first point');
  assert.ok(steps.some(([u, g]) => u === 2 && g === 0.125), 'at the second');
  assert.deepEqual(steps.at(-1), [4, 0.125], 'held after the last, to its end');
  /* between the two, many steps, each on the line */
  const between = steps.filter(([u]) => u > 1 && u < 2);
  assert.ok(between.length >= 30, `${between.length} steps between`);
  for (const [u, g] of between) assert.ok(Math.abs(g - (1 - (u - 1) / 2) ** 3) < 1e-12, `${u}: ${g}`);
  /* straight between steps, it is under a hundredth of a dB off the line anywhere */
  for (let i = 1; i < steps.length; i++) {
    const [u0, g0] = steps[i - 1]!, [u1, g1] = steps[i]!;
    const mid = (u0 + u1) / 2, want = mid <= 1 ? 1 : mid >= 2 ? 0.125 : (1 - (mid - 1) / 2) ** 3;
    assert.ok(Math.abs(20 * Math.log10((g0 + g1) / 2 / want)) < 0.01, `between ${u0} and ${u1}`);
  }
  /* its fades on top; started late, from where it is */
  const faded = fadeSteps(1.5, 4, [0, 1], levels);
  assert.equal(faded[0]![0], 1.5);
  assert.ok(Math.abs(faded[0]![1] - 0.75 ** 3) < 1e-12);
  assert.deepEqual(faded.find(([u]) => u === 3), [3, 0.125], 'the fade out starts at its level');
  assert.deepEqual(faded.at(-1), [4, 0]);
});

test('a volume point\'s curve as the preview hears it: steps on the curve, straight between them within a twentieth of a dB', () => {
  for (const ease of ['ease-in', 'ease-out', 'ease-in-out'] as const) {
    const levels: [number, number, VolumeEase?][] = [[1, 1, ease], [2, 0.125]];
    const steps = fadeSteps(0, 4, undefined, levels);
    for (const [u, g] of steps) assert.ok(Math.abs(g - levelAt(levels, u)) < 1e-12, `${ease} at ${u}`);
    for (let i = 1; i < steps.length; i++) {
      const [u0, g0] = steps[i - 1]!, [u1, g1] = steps[i]!;
      const want = levelAt(levels, (u0 + u1) / 2);
      assert.ok(Math.abs(20 * Math.log10((g0 + g1) / 2 / want)) < 0.05, `${ease} between ${u0} and ${u1}`);
    }
  }
});

test('the film plays on a line: held at its second until its moment comes, then on at its rate', () => {
  const a = { t: 10, at: 1000, rate: 1 };
  assert.equal(anchorTime(a, 900), 10, 'before the sound is heard the picture waits where it starts');
  assert.equal(anchorTime(a, 1000), 10);
  assert.equal(anchorTime(a, 1500), 10.5);
  assert.equal(anchorTime({ ...a, rate: 2 }, 1500), 11);
});

test('the sound\'s lead over the page\'s clock is eased in a little at a time, taken at once when far off or new', () => {
  assert.equal(easedLead(null, 3.25), 3.25, 'the first one is taken as it is');
  assert.equal(easedLead(3.25, 3.2502), 3.2502, 'within a step: taken');
  assert.equal(easedLead(3.25, 3.26), 3.25 + EASE_STEP, 'further: one step toward it');
  assert.equal(easedLead(3.25, 3.24), 3.25 - EASE_STEP);
  assert.equal(easedLead(3.25, 3.25 + JUMP + 0.01), 3.25 + JUMP + 0.01, 'far off: another device, taken at once');
});

test('the next fetch follows the nearest use of each sound across edits and seeks, keeping ties in queue order', () => {
  const clip = (at: number, stream: number) => ({ src: 'rec.mp4', stream, at, from: 0, to: 2, volume: 1, speed: 1 });
  const sounds = [clip(0, 1), clip(10, 1), clip(20, 1), clip(12, 2), clip(12, 3)];
  const queued = [{ src: 'removed.mp4' }, { src: 'rec.mp4#track=3' }, { src: 'rec.mp4#track=2' }, { src: 'rec.mp4' }];
  assert.equal(nextSoundFetch(sounds, queued, 11), 3, 'the middle use is playing');
  assert.equal(nextSoundFetch(sounds, queued, 12), 1, 'both tracks start now, track 3 was queued first');
  assert.equal(nextSoundFetch(sounds, queued, 14), 3, 'an upcoming use comes before a past one');
  assert.equal(nextSoundFetch(sounds.slice(0, 2), queued, 24), 3, 'a past use comes before a removed sound');
  assert.equal(nextSoundFetch([], queued, 0), 0, 'only removed sounds remain');
  assert.equal(nextSoundFetch(sounds, [], 0), -1);
});

test('choosing among a thousand waiting fetches reads each clip once', () => {
  let reads = 0;
  const queued = Array.from({ length: 1000 }, (_, i) => ({ src: `${i}.mp4` }));
  const sounds = queued.map(({ src }, at) => ({ get src() { reads++; return src; }, at, from: 0, to: 1, volume: 1, speed: 1 }));
  assert.equal(nextSoundFetch(sounds, queued, 720.5), 720);
  assert.equal(reads, sounds.length);
});

test('edits keep a shared recording, drop removed audio and never fetch obsolete queued sounds', async (t) => {
  const player = new Player();
  const requests: string[] = [];
  const waiting: Array<() => void> = [];
  const sample = new Float32Array([0.5, -0.5]);
  let reads = 0;
  player['decoder'] = {
    decodeAudioData: () => new Promise((resolve) => waiting.push(() => resolve({
      sampleRate: 2, length: sample.length, numberOfChannels: 1,
      copyFromChannel(out: Float32Array, _channel: number, offset: number) { reads++; out.set(sample.subarray(offset)); },
    }))),
  } as unknown as BaseAudioContext;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(new URL(url).pathname);
    return new Response(new Uint8Array([1]), { headers: { 'x-sound-length': '1' } });
  });
  const origin = 'https://film.test';
  const sounds = ['a', 'a', 'b', 'c', 'discard', 'also-discard'].map((src, at) => ({ src, at, from: 0, to: 1, volume: 1, speed: 1 }));
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  player.load(origin, sounds, 8);
  await tick();
  assert.deepEqual(requests, ['/a', '/b', '/c'], 'three slots shared by fetching and decoding');
  const shared = player['buffers'].get('a');
  player.load(origin, sounds.slice(1, 4), 8);
  waiting.splice(0).forEach((resolve) => resolve());
  await tick();
  assert.equal(player['buffers'].get('a'), shared);
  assert.deepEqual(requests, ['/a', '/b', '/c']);
  assert.equal(player['files'].waiting.length, 0);
  assert.equal(player['warmMix'](7, 2), null);
  assert.equal(reads, 0);
  assert.deepEqual(player['warmMix'](2, 2), limiterHistory(sample.slice(), sample.slice(), 0, 2));
  assert.equal(reads, 1, 'only the overlapping source is read');
  player.load(origin, [], 8);
  assert.equal(player['buffers'].size, 0);
});

test('players share a decode but only the last owner can cancel it; versions and streams stay apart', async (t) => {
  const players = [new Player(), new Player()];
  const [a, b] = players;
  const calls: AbortSignal[] = [];
  t.mock.method(globalThis, 'fetch', (_url: string, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
    calls.push(signal);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const clip = { src: 'take.mp4', at: 0, from: 0, to: 1, volume: 1, speed: 1 };
  for (const p of players) {
    p['decoder'] = {} as BaseAudioContext;
    p.setVersions(() => 1);
    p.load('https://shared.test', [clip], 2);
  }
  await Promise.resolve();
  assert.equal(calls.length, 1);
  a!.setVersions(() => 2);
  await Promise.resolve();
  assert.deepEqual(calls.map((c) => c.aborted), [false, false]);
  b!.load('https://shared.test', [{ ...clip, stream: 2 }], 2);
  await Promise.resolve();
  assert.deepEqual(calls.map((c) => c.aborted), [true, false, false]);
  a!.load('https://shared.test', [], 2);
  b!.load('https://shared.test', [], 2);
  assert.ok(calls.every((c) => c.aborted));
});

test('an idle player lets go of pending work and refills only the latest mix on return', async (t) => {
  const p = new Player();
  p['decoder'] = {} as BaseAudioContext;
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', (url: string, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
    calls.push(new URL(url).pathname);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const clip = { src: 'old.mp3', at: 0, from: 0, to: 1, volume: 1, speed: 1 };
  p.load('https://idle.test', [clip], 2);
  await Promise.resolve();
  p.setForeground(false);
  p.load('https://idle.test', [{ ...clip, src: 'new.mp3' }], 2);
  await Promise.resolve();
  assert.equal(p['buffers'].size, 0);
  assert.deepEqual(calls, ['/old.mp3']);
  p.setForeground(true);
  await Promise.resolve();
  assert.deepEqual(calls, ['/old.mp3', '/new.mp3']);
  p.load('https://idle.test', [], 2);
});

test('idle trimming keeps the opening cue but releases distant and oversized audio', async (t) => {
  const player = new Player();
  const calls: string[] = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(new URL(url).pathname);
    return new Response(new Uint8Array([url.includes('large') ? 180 : 2]), { headers: { 'x-sound-length': '180' } });
  });
  player['decoder'] = { decodeAudioData: async (data: ArrayBuffer) => ({ length: new Uint8Array(data)[0]! * 48000, numberOfChannels: 2 }) } as unknown as BaseAudioContext;
  const sounds = ['here', 'large', 'later'].map((name, i) => ({ src: `${name}.wav`, at: i === 2 ? 12 : 0, from: 0, to: 2, speed: 1, volume: 1 }));
  player.load('https://trim.test/', sounds, 20);
  const buffers = player['buffers'];
  await Promise.all([...buffers.values()].map((v) => v.buffer));
  try {
    player.setForeground(false);
    t.mock.timers.tick(29_999);
    assert.equal(buffers.size, 3);
    t.mock.timers.tick(1);
    assert.deepEqual([...buffers.keys()], ['here.wav']);
    player.setForeground(true);
    await Promise.all([...buffers.values()].map((v) => v.buffer));
    assert.equal(buffers.size, 3);
    assert.deepEqual(calls.sort(), ['/here.wav', '/large.wav', '/large.wav', '/later.wav', '/later.wav']);
  } finally { player.load('https://trim.test/', [], 20); }
});

test('changing file versions and switching origins abort in-flight reads of the previous bytes', async (t) => {
  const player = new Player();
  player['decoder'] = {} as BaseAudioContext;
  const signals: AbortSignal[] = [];
  t.mock.method(globalThis, 'fetch', (_url: string, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
    signals.push(signal);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const sounds = [{ src: 'rec.wav', at: 0, from: 0, to: 1, volume: 1, speed: 1 }];
  player.setVersions(() => 1);
  player.load('https://first.test', sounds, 1);
  await Promise.resolve();
  player.setVersions(() => 2);
  await Promise.resolve();
  player.load('https://second.test', sounds, 1);
  await Promise.resolve();
  assert.deepEqual(signals.map((s) => s.aborted), [true, true, false]);
  player.load('https://second.test', [], 1);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.ok(signals[2]!.aborted);
  assert.equal(player['files'].free, 3);
});

test('concurrent recordings reserve PCM once, stream overflow and release reservations on edits', async (t) => {
  const player = new Player();
  const seconds = 15 * 60 + 42;
  let cancelled = 0, decodes = 0;
  player['decoder'] = { decodeAudioData: async () => {
    decodes++;
    return { length: seconds * 48000, numberOfChannels: 2 };
  } } as unknown as BaseAudioContext;
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, headers: new Headers({ 'x-sound-length': String(seconds) }),
    body: { async cancel() { cancelled++; } }, async arrayBuffer() { return new ArrayBuffer(1); },
  }));
  const sounds = ['a', 'a', 'b', 'c'].map((src, at) => ({ src, at, from: 0, to: 1, volume: 1, speed: 1 }));
  player.load('https://film.test', sounds, 5);
  const buffers = await Promise.all([...player['buffers'].values()].map((e) => e.buffer));
  assert.equal(buffers.filter((b) => b === 'stream').length, 2);
  assert.equal(decodes, 1);
  assert.equal(cancelled, 2);
  const entry = player['buffers'].get('a')!;
  assert.equal(entry.bytes, seconds * 48000 * 8);
  const other = new Player();
  other['decoder'] = player['decoder'];
  other.load('https://film.test', sounds.slice(-1), 5);
  assert.equal(await other['buffers'].get('c')!.buffer, 'stream', 'a second timeline shares the same budget');
  player.load('https://film.test', [], 5);
  assert.equal(entry.bytes, 0);
  other.load('https://film.test', sounds.slice(0, 1), 5);
  await other['buffers'].get('a')!.buffer;
  assert.equal(decodes, 2, 'the other timeline can now use the budget');
  other.load('https://film.test', [], 5);
});

test('an obsolete decode holds its reservation until settled, and oversized multichannel PCM streams', async (t) => {
  const player = new Player();
  const finish: Array<(channels: number) => void> = [];
  player['decoder'] = {
    decodeAudioData: () => new Promise((resolve) => finish.push((channels) => resolve({
      length: 1200 * 48000, numberOfChannels: channels,
    }))),
  } as unknown as BaseAudioContext;
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array([1]), { headers: { 'x-sound-length': '1200' } }));
  const clip = [{ src: 'audio.wav', at: 0, from: 0, to: 1, volume: 1, speed: 1 }];
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  player.load('https://first.test', clip, 1);
  await tick();
  const first = player['buffers'].get('audio.wav')!;
  player.load('https://second.test', clip, 1);
  assert.equal(await player['buffers'].get('audio.wav')!.buffer, 'stream');
  assert.equal(finish.length, 1);
  finish[0]!(2);
  assert.equal(await first.buffer, 'stream');
  assert.equal(first.bytes, 0);
  player.load('https://third.test', clip, 1);
  await tick();
  finish[1]!(6);
  assert.equal(await player['buffers'].get('audio.wav')?.buffer, 'stream');
  assert.equal(player['buffers'].get('audio.wav')!.bytes, 0);
});

test('unknown lengths and oversized downloads stream without reading the response into memory', async (t) => {
  const player = new Player();
  player['decoder'] = {} as BaseAudioContext;
  let reads = 0, cancelled = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => ({
    ok: true,
    headers: new Headers(new URL(url).pathname === '/huge'
      ? { 'x-sound-length': '1200', 'content-length': String(400 * 1024 * 1024) } : {}),
    body: { async cancel() { cancelled++; } }, async arrayBuffer() { reads++; return new ArrayBuffer(1); },
  }));
  const sounds = ['unknown', 'huge'].map((src) => ({ src, at: 0, from: 0, to: 1, volume: 1, speed: 1 }));
  player.load('https://film.test', sounds, 1);
  assert.deepEqual(await Promise.all([...player['buffers'].values()].map((e) => e.buffer)), ['stream', 'stream']);
  assert.equal(reads, 0);
  assert.equal(cancelled, 2);
});

test('sounds are started a few seconds ahead of the film, each once, solo leaving the others out', () => {
  const s = (at: number, length: number, clip: string) => ({ src: `${clip}.wav`, at, from: 0, to: length, volume: 1, speed: 1, clip });
  const sounds = [s(0, 2, 'a'), s(1, 20, 'b'), s(9, 1, 'c'), s(30, 1, 'd')];
  assert.deepEqual(soundsDue(sounds, 1.5, 9.5, new Set(), null), [0, 1, 2], 'playing at 1.5, or starting before 9.5');
  assert.deepEqual(soundsDue(sounds, 1.5, 9.5, new Set([0, 2]), null), [1], 'not started twice');
  assert.deepEqual(soundsDue(sounds, 2.5, 9.5, new Set(), null), [1, 2], 'one that ended before is not');
  assert.deepEqual(soundsDue(sounds, 1.5, 9.5, new Set(), new Set(['b'])), [1], 'solo: only the clips heard');
  /* a sound of a faster clip lasts less on the film */
  assert.deepEqual(soundsDue([{ ...s(0, 4, 'e'), speed: 2 }], 2.5, 3, new Set(), null), []);
});

test('a sound heard at another speed is played by a media element at its rate, pitch kept; at 1× it is decoded', () => {
  /* its clip's speed by the viewer's */
  assert.equal(stretchRate(2, 1), 2);
  assert.equal(stretchRate(2, 0.75), 1.5);
  assert.equal(stretchRate(1, 0.25), 0.25);
  assert.equal(stretchRate(1, 1 / 3), 0.3333);
  /* at 1× (by any pair), the decoded sound plays */
  assert.equal(stretchRate(1, 1), null);
  assert.equal(stretchRate(2, 0.5), null);
  /* within what a browser plays */
  assert.equal(stretchRate(64, 2), 16);
  assert.equal(stretchRate(0.1, 0.25), 1 / 16);
});

test('a sound is heard here only at a rate a browser plays: past 16× or under 1/16×, the picture goes on alone', () => {
  /* a clip's speed by the viewer's */
  assert.equal(mediaPlays(16 * 1), true);
  assert.equal(mediaPlays(4 * 4), true);
  assert.equal(mediaPlays(0.25 * 0.25), true);
  assert.equal(mediaPlays(0.1 * 1), true);
  assert.equal(mediaPlays(100 * 1), false);
  assert.equal(mediaPlays(16 * 1.5), false);
  assert.equal(mediaPlays(0.1 * 0.25), false);
});

test('where in its file a sound is at a film second', () => {
  /* a clip at 2× of the file's seconds 10–20, at film second 4 */
  const s = { src: 'a.wav', at: 4, from: 10, to: 20, volume: 1, speed: 2 };
  assert.equal(fileTime(s, 4), 10);
  assert.equal(fileTime(s, 5), 12);
  assert.equal(fileTime({ ...s, speed: 1 }, 6.5), 12.5);
});

test('a sound whose file is ready only late joins where the film is then, not where loading began; ended, not at all', () => {
  /* 4 s long from film second 2, at 2×; the line: film second 1 heard at audio time 10, the film at the viewer's 1× */
  const s = { src: 'a.wav', at: 2, from: 10, to: 18, volume: 1, speed: 2, clip: 'a' };
  const heard = { t: 1, at: 10 };
  /* due at film second 2 (audio 11), ready at audio 12.5: film second 3.5, its file 13 s in */
  assert.equal(joinAt(s, heard, 12.5, 1, 2), 3.5);
  assert.equal(fileTime(s, 3.5), 13);
  /* ready on time: from its start */
  assert.equal(joinAt(s, heard, 10.5, 1, 2), 2);
  /* the viewer at 2×: twice as far on */
  assert.equal(joinAt(s, heard, 12, 2, 2), 5);
  /* ready after it ended (film second 6) */
  assert.equal(joinAt(s, heard, 15.5, 1, 2), null);
});

test('only sounds with a known positive length up to LONG_SOUND can be decoded whole', () => {
  assert.equal(decodes(3), true);
  assert.equal(decodes(LONG_SOUND), true);
  assert.equal(decodes(LONG_SOUND + 1), false);
  assert.equal(decodes(20 * 60), true, 'a 20-minute talking head is still decoded, sample for sample in sync');
  assert.equal(decodes(13436), false, 'a 3 h 43 min recording: some 5 GB decoded');
  for (const length of [null, 0, -1, Number.NaN, Infinity]) assert.equal(decodes(length), false);
});

test('each of a file\'s sounds is fetched and kept apart (film.html\'s #track=); the first by the file\'s own name', () => {
  assert.equal(soundKey({ src: '/assets/rec.mp4' }), '/assets/rec.mp4');
  assert.equal(soundKey({ src: '/assets/rec.mp4', stream: 1 }), '/assets/rec.mp4');
  assert.equal(soundKey({ src: '/assets/rec.mp4', stream: 2 }), '/assets/rec.mp4#track=2');
  assert.notEqual(soundKey({ src: '/assets/rec.mp4', stream: 2 }), soundKey({ src: '/assets/rec.mp4', stream: 3 }));
});

test('a sound whose speed changes is played from the server’s copy of it, as long as its clip, from its start', () => {
  const s = { src: '/assets/rec.mp4', stream: 2, at: 3, from: 2, to: 6, volume: 0.5, speed: 1.6, clip: 'a', curve: [[2, 1], [4, 5], [6, 1]] as [number, number][] };
  const made = asMade(s);
  assert.deepEqual([made.at, made.from, made.to, made.speed, made.volume, made.clip, made.curve, made.reverse], [3, 0, 2.5, 1, 0.5, 'a', undefined, undefined]);
  assert.equal(made.bent, '2.000,6.000,1.6;2 1, 4 5, 6 1');
  assert.equal(asMade({ ...s, reverse: true }).bent, '2.000,6.000,1.6,r;2 1, 4 5, 6 1');
  /* its pitch gone with its speed is another copy; what goes on beside the clip is not in it */
  const tape = asMade({ ...s, preservesPitch: false, reverse: true });
  assert.deepEqual([tape.bent, tape.preservesPitch], ['2.000,6.000,1.6,r,p;2 1, 4 5, 6 1', undefined]);
  /* two curves of one recording are two sounds, and neither is the recording */
  assert.notEqual(soundKey(made), soundKey(asMade({ ...s, curve: [[2, 1], [6, 4]] })));
  assert.notEqual(soundKey(made), soundKey(s));
  /* at the film's own speed it is decoded; at another it streams, its pitch kept */
  assert.equal(decodePlan(made, 1)?.key, soundKey(made));
  assert.equal(decodePlan(made, 2), null);
  assert.equal(fileTime(made, 4), 1);
  const plain = { src: '/a.wav', at: 0, from: 0, to: 2, volume: 1, speed: 2 };
  assert.equal(asMade(plain), plain);
});

test('a sound\'s clock that stands still while the page\'s goes on has stopped (the film then plays on silent)', () => {
  assert.equal(soundClockMoves(0.25, 250), true, 'with the page');
  assert.equal(soundClockMoves(0.2, 250), true, 'a device handing out its time in blocks');
  assert.equal(soundClockMoves(0, 250), false, 'stopped: the device gives it no time');
  assert.equal(soundClockMoves(0.01, 250), false, 'a block now and then is still stopped');
});

test('tempo buffers follow cut boundaries, tracks and the combined speed, independent of gain and placement', () => {
  const s = { src: 'speech.mp3', at: 1, speed: 1.25, from: 4, to: 7.75, volume: 1 };
  const plan = decodePlan(s, 1)!;
  assert.equal(plan.tempo, '4.000000,7.750000,1.250000');
  assert.deepEqual(decodePlan({ ...s, volume: 0.3, at: 9 }, 1), plan);
  for (const change of [{ from: 4.01 }, { to: 7.76 }, { speed: 1.26 }, { stream: 2 }]) {
    assert.notEqual(decodePlan({ ...s, ...change }, 1)?.key, plan.key);
  }
  assert.equal(decodePlan(s, 2)?.tempo, '4.000000,7.750000,2.500000');
  assert.equal(bufferTime(s, 2, 2), 0.5);
  assert.equal(bufferTime(s, 1, 2), 1);
  assert.deepEqual(decodePlan(s, 0.8), { key: s.src }, 'the viewer cancels the edit speed');
  assert.equal(bufferTime(s, 0.8, 2), 5.25);
  assert.equal(decodePlan({ ...s, reverse: true }, 1), null);
  assert.equal(decodePlan({ ...s, to: 35 }, 1), null, 'input too long');
  assert.equal(decodePlan({ ...s, to: 25 }, 0.5), null, 'output too long');
  assert.deepEqual(decodePlan({ ...s, speed: 1, to: 65 }, 1), { key: s.src });
});

function audioClock(t: TestContext) {
  const set = (key: string, value: unknown) => {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else Reflect.deleteProperty(globalThis, key);
    });
  };
  const scheduled: number[][] = [];
  const levels: number[][] = [];
  const node = () => ({ connect: (dest: unknown) => dest, disconnect() {}, gain: {
    setValueAtTime: (...args: number[]) => levels.push(args), linearRampToValueAtTime() {}, cancelScheduledValues() {},
  } });
  let clock: Context;
  class Context extends EventTarget {
    constructor() { super(); clock = this; }
    state = 'running';
    sampleRate = 48000;
    currentTime = 5;
    createGain = node;
    createDynamicsCompressor = () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} });
    createAnalyser = node;
    createChannelSplitter = node;
    createBufferSource = () => ({ ...node(), stop() {}, start: (...args: number[]) => {
      scheduled.push(args);
      this.currentTime += 0.005; // another render quantum while scheduling
    } });
    async decodeAudioData() { return { duration: 0.4, length: 19200, numberOfChannels: 1 }; }
    async close() {}
  }
  set('window', globalThis);
  set('requestIdleCallback', () => {});
  set('AudioContext', Context);
  set('OfflineAudioContext', Context);
  const changeState = (state: string) => {
    clock.state = state;
    clock.dispatchEvent(new Event('statechange'));
  };
  return { set, scheduled, levels, changeState };
}

test('undo can reuse a just removed sound, but never another version, stream or project', async (t) => {
  const { set, scheduled } = audioClock(t);
  const reads: string[] = [];
  set('fetch', async (url: string) => {
    reads.push(url);
    return new Response(new Uint8Array([1]), { headers: { 'x-sound-length': '0.4' } });
  });
  const player = new Player();
  const clip = { src: 'take.wav', at: 0, from: 0, to: 0.4, speed: 1, volume: 1 };
  const restore = async (origin = 'https://edits.test', stream = 1) => {
    player.load(origin, [{ ...clip, stream }], 1);
    await player.cue(0);
    player.play(0);
    player.pause();
    player.load(origin, [], 1);
  };
  try {
    player.setVersions(() => 1);
    await restore();
    await restore();
    assert.equal(reads.length, 1);
    assert.equal(scheduled.length, 2);
    player.setForeground(false);
    player.setForeground(true);
    await restore();
    assert.equal(reads.length, 2, 'leaving the project clears the undo hint');
    player.setVersions(() => 2);
    await restore();
    await restore(undefined, 2);
    await restore('https://other.test', 2);
    assert.equal(reads.length, 5);
    player.setVersions(() => undefined);
    await restore();
    await restore();
    assert.equal(reads.length, 7, 'a recording with no known version is read again');
    assert.equal(scheduled.length, 8);
  } finally { player.close(); }
});

test('a slow bed cannot block a short voice. Replay and mid-word seeks schedule once on the audio clock', async (t) => {
  const { set, scheduled } = audioClock(t);
  const fetched: string[] = [], stopped: string[] = [];
  set('fetch', async (url: string, { signal }: { signal: AbortSignal }) => {
    fetched.push(url);
    if (!url.includes('sound-tempo')) {
      return new Promise((_, reject) => signal.addEventListener('abort', () => { stopped.push(url); reject(signal.reason); }));
    }
    return new Response(new Uint8Array([1]), { headers: { 'x-sound-tempo': '1', 'x-sound-length': '0.4' } });
  });
  const first = { src: 'speech.mp3', at: 0, from: 10, to: 10.5, speed: 1.25, volume: 1 };
  const sounds = [
    ...[1, 2, 3].map((i) => ({ ...first, src: 'bed' + i + '.wav', at: 2, speed: 1, from: 0, to: 40 })),
    first, { ...first, at: 0.5, from: 11, to: 11.5 }, { ...first, at: 100, src: 'later.mp3' },
  ];
  const player = new Player();
  try {
    player.load('http://localhost/', sounds, 110);
    await player.cue(0);
    assert.equal(fetched.length, 5, 'three pending files and both cuts, nothing from a distant scene');
    player.play(0);
    assert.equal(scheduled.length, 2);
    assert.deepEqual(scheduled[0], [5.03, 0, 0.4]);
    assert.equal(scheduled[1][0] - scheduled[0][0], 0.5);
    player.load('http://localhost/', structuredClone(sounds), 120);
    assert.equal(scheduled.length, 2, 'a picture-only refresh does not interrupt playback');
    player.seek(0.25);
    assert.equal(scheduled[2][1], 0.25);
    assert.ok(Math.abs(scheduled[2][2] - 0.15) < 1e-9);
    player.pause();
    player.seek(100);
    await player.cue(100);
    assert.equal(stopped.length, 3, 'seek releases all obsolete reads');
    assert.ok(fetched.at(-1)?.includes('later.mp3'));
    player.setVersions(() => 1);
    player.setVersions(() => 2);
    await player.cue(100);
    assert.ok(fetched.at(-1)?.includes('v=2'), 'a replacement recording gets a new buffer');
    assert.equal([...player['buffers'].values()].reduce((sum, { bytes }) => sum + bytes, 0), 19200 * 4, 'a seek and replacement release all earlier reservations');
    player.setRate(2);
    await player.cue(100);
    player.play(100);
    assert.ok(Math.abs(scheduled.at(-1)![2] - 0.2) < 1e-9, 'duration in playback seconds at 2×');
    const held = [...player['buffers'].values()];
    player.close();
    assert.ok(held.length > 0 && held.every(({ bytes }) => bytes === 0), 'closing gives every reservation back');
  } finally { player.close(); }
});

test('a future sentence is scheduled on decode without polling, even across a superseding seek', async (t) => {
  const { set, scheduled } = audioClock(t);
  const loading = Promise.withResolvers<Response>();
  set('fetch', () => loading.promise);
  const clip = { src: 'vo.mp3', at: 6, speed: 1.1, from: 2, to: 2.44, volume: 1 };
  const player = new Player();
  try {
    player.load('http://localhost/', [clip], 20);
    player.play(0);
    player.seek(3);
    assert.deepEqual(scheduled, []);
    loading.resolve(new Response(new Uint8Array([1]), { headers: { 'x-sound-tempo': '1', 'x-sound-length': '0.4' } }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(scheduled.length, 1, 'the superseded play does not double the voice');
    assert.ok(Math.abs(scheduled[0][0] - 8.03) < 1e-9, 'already on the audio clock before the next check');
    assert.equal(scheduled[0][1], 0);
    assert.ok(Math.abs(scheduled[0][2] - 0.4) < 1e-9);
  } finally { player.close(); }
});

test('a busy server is retried once before falling back to a timer for a short cut', async (t) => {
  const { set, scheduled } = audioClock(t);
  let attempts = 0;
  set('fetch', async () => ++attempts === 1
    ? new Response(null, { status: 429 })
    : new Response(new Uint8Array([1]), { headers: { 'x-sound-tempo': '1', 'x-sound-length': '0.4' } }));
  const player = new Player();
  try {
    player.load('http://localhost/', [{ src: 'vo.mp3', at: 0, speed: 1.25, from: 0, to: 0.5, volume: 1 }], 1);
    await player.cue(0);
    player.play();
    assert.equal(attempts, 2);
    assert.deepEqual(scheduled, [[5.03, 0, 0.4]]);
  } finally { player.close(); }
});

test('long WAV beds keep their original fade and schedule adjacent windows without a gap', async (t) => {
  const { set, scheduled, levels } = audioClock(t);
  const fetched: string[] = [];
  set('fetch', async (url: string) => {
    fetched.push(new URL(url).searchParams.get('sound-tempo')!);
    return new Response(new Uint8Array([1]), { headers: { 'x-sound-tempo': '1', 'x-sound-length': '0.4' } });
  });
  const bed = { clip: 'city', src: 'city.WAV', at: 5, from: 2.5, to: 288.5, speed: 1, volume: 0.8, fade: [4, 5] as [number, number] };
  const parts = playbackParts(bed, 1);
  assert.equal(parts.length, 24);
  assert.equal(parts.at(-1)!.to, bed.to);
  assert.equal(bufferTime(parts[1], 1, 18), 1);
  assert.equal(fileTime(parts[1], 18), 15.5, 'a fallback stream uses the original file clock');
  for (const change of [{ reverse: true as const }, { speed: 1.1 }, { src: 'city.mp3' }, { to: LONG_SOUND + 1 }]) {
    assert.equal(playbackParts({ ...bed, ...change }, 1).length, 1);
  }
  assert.equal(playbackParts(bed, 2).length, 1);
  const player = new Player();
  try {
    player.load('http://localhost/', [bed], 300);
    player.seek(16.5);
    await player.cue(16.5);
    player.play();
    assert.deepEqual(scheduled, [[5.03, 11.5, 0.5], [5.53, 0, 12]]);
    assert.deepEqual(levels, [[0.8, 5.03], [0.8, 5.53]], 'no new fade across windows');
    player.previewAudio(new Map([['city', { volume: 0.3 }]]));
    assert.deepEqual(levels.slice(-2), [[0.3, 5.03], [0.3, 5.53]], 'a draft follows the original fade across adjacent windows');
    player.previewAudio(null);
    assert.deepEqual(levels.slice(-2), [[0.8, 5.03], [0.8, 5.53]]);
    assert.equal(scheduled.length, 2, 'audition and undo keep both scheduled sources');
    assert.ok(fetched.includes('14.500000,26.500000,1.000000'));
    assert.equal(fetched.length, 3, 'only the current and nearby parts decoded');
  } finally { player.close(); }
});

test('an interrupted device rejoins on the current film clock once, and never after pause', async (t) => {
  const { set, scheduled, changeState } = audioClock(t);
  set('fetch', async () => new Response(new Uint8Array([1]), { headers: { 'x-sound-length': '0.4' } }));
  const player = new Player();
  try {
    player.load('http://localhost/', [{ src: 'voice.mp3', at: 0, from: 5, to: 15, volume: 1, speed: 1 }], 10);
    await player.cue(0);
    player.play();
    changeState('interrupted');
    changeState('running');
    changeState('running');
    assert.equal(scheduled.length, 2);
    assert.ok(scheduled[1][1] > scheduled[0][1], 'the resumed sound follows the moving picture');
    changeState('suspended');
    player.pause();
    changeState('running');
    assert.equal(scheduled.length, 2);
  } finally { player.close(); }
});

test('listening to a draft keeps the clock, sources, source-time curves and the original film', () => {
  const player = new Player();
  const events: [string, number, number?][][] = [];
  const ctx = {
    currentTime: 3,
    createBufferSource: () => ({ connect: (node: AudioNode) => node, start() {}, stop() {} }),
    createGain() {
      const log: (typeof events)[number] = [];
      events.push(log);
      return {
        connect() {},
        gain: {
          value: 1,
          cancelScheduledValues: (t: number) => log.push(['clear', t]),
          linearRampToValueAtTime: (v: number, t: number) => log.push(['ramp', v, t]),
          setValueAtTime: (v: number, t: number) => log.push(['set', v, t]),
        },
      };
    },
  };
  const buffer = {} as AudioBuffer;
  const face = { clip: 'face', src: 'talk.mp4', at: 1, volume: 1, reverse: true as const, speed: 2, from: 10, to: 18 };
  const bed = { clip: 'bed', src: 'music.wav', at: 8, volume: 0.8, speed: 1, from: 1, to: 11 };
  const original = structuredClone([face, bed]);
  const heard = { t: 2, at: 4 };
  player['ctx'] = ctx as unknown as AudioContext;
  player['heardLine'] = heard;
  player.playing = true;
  player['schedule'](buffer, face, heard);
  player['schedule'](buffer, bed, heard);
  ctx.currentTime = 5;
  const volumeKeys: VolumePoint[] = [[10, 0.1, 'ease-in'], [14, 0.3], [18, 0.2]];
  player.previewAudio(new Map([
    ['face', { volume: 1.4, volumeKeys }], ['bed', { volume: 0.25 }],
  ]));
  const levels = clipLevels({ reverse: true, overrides: [{ volume: volumeKeys }] }, face);
  assert.deepEqual(events[0]!.slice(1, 3), [['clear', 5], ['set', 1, 5]]);
  assert.equal(events[0]![3]![0], 'ramp');
  assert.ok(Math.abs(events[0]![3]![1] - 1.4 * levelAt(levels, 2.02)) < 1e-10);
  assert.equal(events[0]![3]![2], 5.02);
  assert.deepEqual(events[1]!.slice(-2), [['clear', 5], ['set', 0.25, 10]], 'a future clip keeps its start');
  /* A sound that finishes decoding while the draft is on starts at the draft level. */
  player['schedule'](buffer, bed, heard);
  assert.deepEqual(events[2], [['set', 0.25, 10]]);
  player.previewAudio(null);
  assert.deepEqual(events[0]!.slice(-2), [['set', 1, 5], ['ramp', 1, 5.02]]);
  assert.deepEqual(events[1]!.at(-1), ['set', 0.8, 10]);
  assert.equal(player['heardLine'], heard);
  assert.deepEqual([face, bed], original);
  player['stopNodes']();
  assert.equal(player['live'].length, 0);
});
