import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, readFilm } from '@openfilm/film';
import type { Clip, EditModel, TimelineBlock } from '@openfilm/film/page';
import { canChangeVoice, tooLongToChange, voiceChangeArgs, voiceChangeName, voiceChangeOps, voiceChangeSeconds, voiceChangeWay } from './voice-change.ts';

const block = (b: Partial<TimelineBlock>): TimelineBlock => ({ id: 'b', title: 'Talk', startMs: 4000, endMs: 7000, kind: 'voice', lane: 'a1', role: 'audio', clipId: 'c', loc: 't1c0', src: 'assets/talk.wav', ...b } as TimelineBlock);

test('a voice can be changed in a sound clip, or a video heard with its own sound; not one played backwards, nor a silent video', () => {
  assert.equal(canChangeVoice(block({})), true);
  assert.equal(canChangeVoice(block({ kind: 'music' })), true);
  assert.equal(canChangeVoice(block({ kind: 'video', ownAudio: true })), true);
  assert.equal(canChangeVoice(block({ kind: 'video', ownAudio: true, silent: true })), false);
  assert.equal(canChangeVoice(block({ kind: 'video' })), false);
  assert.equal(canChangeVoice(block({ kind: 'mg' })), false);
  assert.equal(canChangeVoice(block({ reverse: true })), false);
  assert.equal(canChangeVoice(block({ endMs: 4100 })), false, 'too short to say anything');
  assert.equal(tooLongToChange(block({ endMs: 4000 + 21 * 60_000 })), true);
  assert.equal(tooLongToChange(block({})), false);
});

test('what get sts is asked: the part of its file the clip plays, in that file\'s seconds, and which of its sounds', () => {
  assert.deepEqual(voiceChangeArgs(block({ inMs: 1500, speed: 2 }), 'v-1', 'talk v-1 x'), { src: 'assets/talk.wav', from: '1.5', to: '7.5', voice: 'v-1', out: 'talk v-1 x' });
  assert.deepEqual(voiceChangeArgs(block({ stream: 2 }), 'v', 'o'), { src: 'assets/talk.wav', from: '0', to: '3', track: '2', voice: 'v', out: 'o' });
  assert.equal(voiceChangeSeconds(block({ inMs: 1500, speed: 2 })), 6);
});

test('the new sound\'s name: the file\'s and the voice\'s, no dot or folder, and another part or voice another name', () => {
  const name = voiceChangeName('assets/录音 2026-11-29 14.20.05.wav', 'Ada: calm/clear', 'elevenlabs|v|a|0|3');
  assert.match(name, /^录音 2026-11-29 14 20 05 Ada calm clear [0-9a-z]+$/);
  assert.notEqual(voiceChangeName('a.wav', 'Ada', 'x|1'), voiceChangeName('a.wav', 'Ada', 'x|2'));
  assert.equal(voiceChangeName('a.wav', 'Ada', 'same'), voiceChangeName('a.wav', 'Ada', 'same'));
});

test('how a voice is changed: the person\'s own key for a service that does it first, then OpenFilm\'s credits when offered', () => {
  const provider = (id: string, sts: string[], source: 'file' | null = 'file') => ({ id, source, verbs: sts.length ? ['sts'] : ['tts'], models: sts.length ? { sts: sts.map((m) => ({ id: m, name: m })) } : {} });
  const state = (...providers: ReturnType<typeof provider>[]) => ({ providers }) as never;
  assert.deepEqual(voiceChangeWay(state(provider('openfilm', ['elevenlabs/eleven_multilingual_sts_v2']), provider('elevenlabs', ['eleven_multilingual_sts_v2']))),
    { via: 'elevenlabs', model: 'eleven_multilingual_sts_v2', maker: 'elevenlabs' });
  assert.deepEqual(voiceChangeWay(state(provider('openfilm', ['elevenlabs/eleven_multilingual_sts_v2']), provider('elevenlabs', ['eleven_multilingual_sts_v2'], null))),
    { via: 'openfilm', model: 'elevenlabs/eleven_multilingual_sts_v2', maker: 'elevenlabs' });
  assert.equal(voiceChangeWay(state(provider('openfilm', []), provider('elevenlabs', ['eleven_multilingual_sts_v2'], null))), null);
  assert.equal(voiceChangeWay(null), null);
});

/* the edit applied by the server's own code, and the film read back strictly, as a host reads film.html */
const after = (film: unknown, ops: unknown[]) => readFilm(structuredClone(applyOps(film as never, ops as never))).doc as { tracks: { clips: (Clip & Record<string, unknown>)[] }[] };

test('in a sound clip: the new file from its start, as long as the part was; its place, volume, speed and link stay', () => {
  const clip = { id: 'c', src: 'rec.mp4', sound: true, stream: 2, at: 4, time: [1.5, 7.5], speed: 2, volume: 0.8, attrs: { 'data-link': 'L' } } as unknown as Clip;
  const film = { stage: { w: 640, h: 360 }, tracks: [{ clips: [clip] }] };
  const ops = voiceChangeOps([], clip, false, { src: 'assets/audio/vo/rec Ada x.wav', seconds: 6 });
  const [changed] = after(film, ops).tracks[0]!.clips;
  assert.equal(changed!.src, 'assets/audio/vo/rec Ada x.wav');
  assert.deepEqual(changed!.time, [0, 6]);
  assert.equal(changed!.sound, undefined);
  assert.equal(changed!.stream, undefined);
  assert.deepEqual([changed!.at, changed!.speed, changed!.volume, changed!.attrs?.['data-link']], [4, 2, 0.8, 'L']);
});

test('in a video: its sound taken off it, linked, and that sound the new file; the video silent', () => {
  const video = { id: 'v', src: 'talk.mp4', at: 2, time: [10, 13], volume: 0.9 } as unknown as Clip;
  const film = { stage: { w: 640, h: 360 }, tracks: [{ clips: [video] }] };
  const model: EditModel = [{ index: 0, role: 'video', clips: [{ id: 'v', startMs: 2000, endMs: 5000, inMs: 10_000, speed: 1, sourceMs: 60_000 }] }];
  const ops = voiceChangeOps(model, video, true, { src: 'assets/audio/vo/talk Ada x.wav', seconds: 3 });
  const tracks = after(film, ops).tracks;
  const [silent] = tracks[0]!.clips;
  assert.equal(silent!.volume, 0);
  const sound = tracks.flatMap((t) => t.clips).find((c) => c.src === 'assets/audio/vo/talk Ada x.wav');
  assert.ok(sound, JSON.stringify(tracks));
  assert.deepEqual([sound!.at, sound!.time, sound!.volume, sound!.sound], [2, [0, 3], 0.9, undefined]);
  assert.equal(sound!.attrs?.['data-link'], silent!.attrs?.['data-link']);
});
