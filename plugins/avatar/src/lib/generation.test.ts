import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelSpec } from 'openfilm/make';
import { avatarModel, avatarName, fitsDuration, mediaResult, readingSeconds, speechRequest, videoRequest } from './generation.ts';

const picture = 'assets/image/Our host.png';
const audio = 'assets/audio/vo/take.wav';
const portrait: ModelSpec = { needs: 'audio', refs: 1, seconds: [4, 300] };

test('preflight estimates count CJK characters and spoken words, including a mixed script', () => {
  assert.equal(readingSeconds('    '), 0);
  assert.equal(readingSeconds('今天天气很好。'), 2);
  assert.equal(readingSeconds('Welcome to our next lesson!'), 2);
  assert.equal(readingSeconds('大家好，欢迎使用 OpenFilm。'), 3);
});

test('only models that animate a picture from recorded speech qualify', () => {
  assert.equal(avatarModel(portrait), true);
  assert.equal(avatarModel({ needs: 'audio', refs: 0 }), false, 'syncing an existing clip needs video');
  assert.equal(avatarModel({ needs: 'clip', refs: 1 }), false);
  assert.equal(avatarModel({ voice: true, frames: true, refs: 1 }), false, 'a reference voice does not drive lips');
  assert.equal(avatarModel(undefined), false);
});

test('check the full recording against the selected model, including subsecond differences', () => {
  assert.equal(fitsDuration(portrait, 3999), false);
  assert.equal(fitsDuration(portrait, 4000), true);
  assert.equal(fitsDuration(portrait, 300000), true);
  assert.equal(fitsDuration(portrait, 300001), false);
  assert.equal(fitsDuration({ seconds: [2, 300] }, 3999), true);
  assert.equal(fitsDuration({ only: [2, 5] }, 3500), false);
  assert.equal(fitsDuration(portrait, undefined), true, 'an unprobed file is checked by the service');
  assert.equal(fitsDuration(portrait, 0), false);
});

test('a speech preview is a separate request and its exact recording feeds the video', () => {
  const speech = speechRequest({ text: '  Welcome back.  ', voice: ' Host ', out: 'take' });
  assert.deepEqual(speech, { verb: 'tts', args: { text: 'Welcome back.', voice: 'Host', out: 'take' } });
  const preview = mediaResult('Making speech…\n' + JSON.stringify({ src: audio, dur: 4.125, voiceId: 'Host' }), 'tts');
  assert.deepEqual(preview, { src: audio, durationMs: 4125 });
  const input = { picture, audio: preview.src, prompt: '  A slight nod. ', out: 'host' };
  const video = videoRequest(input);
  assert.deepEqual(video, {
    verb: 'video', args: { out: 'host', 'first-frame': picture, audio, prompt: 'A slight nod.' },
  });
  assert.deepEqual(videoRequest(input), video, 'retry the same take without forcing a new paid job');
  assert.deepEqual(mediaResult('{"src":"assets/video/host.mp4","hasAudio":true,"dur":4.125}', 'video'),
    { src: 'assets/video/host.mp4', durationMs: 4125 });
});

test('voice and text must be supplied unless the workflow already specifies its voice', () => {
  assert.equal(speechRequest({ text: '  ', voice: 'Host' }), null);
  assert.equal(speechRequest({ text: 'Hello' }), null);
  assert.equal(speechRequest({ text: 'Hello', voice: '  ' }), null);
  assert.deepEqual(speechRequest({ text: 'Hello', workflowAudio: true, voice: 'Host', out: 'line' }),
    { verb: 'tts', args: { text: 'Hello', out: 'line' } });
});

test('an existing recording bypasses speech generation, with a default motion prompt and unique names', () => {
  const take = videoRequest({ picture, audio, prompt: ' ' });
  assert.ok(take && take.args.prompt.trim());
  assert.match(take.args.out, /^avatar-[a-z0-9-]+$/);
  assert.notEqual(take.args.out, videoRequest({ picture, audio })?.args.out);
  assert.notEqual(avatarName(), avatarName());
  assert.equal(videoRequest({ picture: 'assets/clip.mp4', audio }), null);
  assert.equal(videoRequest({ picture, audio: picture }), null);
  assert.equal(videoRequest({ picture, audio: '' }), null);
  assert.equal(videoRequest({ picture, audio: 'assets/.hidden/voice.wav' }), null);
  assert.equal(videoRequest({ picture: '../host.png', audio }), null);
});

test('only a receipt naming a generated project asset of the expected kind can advance a take', () => {
  for (const text of ['', 'no output', 'null', '{}', '{"src":123}', '{"src":"assets/clip.mp4"}',
    '{"src":"https://example.org/audio.wav"}', '{"src":"assets/../voice.wav"}', '{"src":"voice.wav"}']) {
    assert.equal(mediaResult(text, 'tts'), null, text);
  }
  assert.equal(mediaResult(JSON.stringify({ src: audio }), 'video'), null);
  assert.deepEqual(mediaResult(JSON.stringify({ src: audio }), 'tts'), { src: audio });
});
