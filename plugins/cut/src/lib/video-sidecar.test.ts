import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyRangeDelivery } from './export-range.ts';
import { subtitleFile, videoSidecar } from './video-sidecar.ts';

const bilingual = {
  desktop: true, platform: 'MacIntel', visibleTracks: 2, captionCount: 450, codec: 'h264', format: 'srt', merge: false,
} as const;

test('the first visible track stays the default, and the merge option adds only the requested video flag', () => {
  for (const format of ['srt', 'vtt'] as const) {
    const options = { ...bilingual, format };
    assert.deepEqual(videoSidecar(options), { showFormat: true, showMerge: true, request: { sidecar: format } });
    const { request } = videoSidecar({ ...options, merge: true });
    assert.deepEqual(request, { sidecar: format, sidecarTracks: 'visible' });
    const ranges: [number, number][] = [[0, 5], [10, 15]];
    for (const mode of ['separate', 'merged'] as const) {
      const jobs = applyRangeDelivery([{ kind: 'video', codec: 'h264', fps: 30, audio: true, ...request }], ranges, mode);
      assert.equal(jobs.length, mode === 'separate' ? 2 : 1);
      for (const job of jobs) {
        assert.ok(job.kind === 'video');
        assert.equal(job.sidecarTracks, 'visible');
        assert.equal(job.sidecar, format);
      }
    }
  }
});

test('a stale choice never sends sidecarTracks outside Mac desktop or with fewer than two visible tracks', () => {
  for (const difference of [
    { desktop: false }, { platform: 'Win32' }, { platform: 'Linux x86_64' }, { platform: '' },
    { visibleTracks: 1 }, { visibleTracks: 0 },
  ]) {
    const settings = videoSidecar({ ...bilingual, ...difference, merge: true });
    assert.equal(settings.showMerge, false);
    assert.deepEqual(settings.request, { sidecar: 'srt' });
  }
});

test('disabling subtitle files or selecting an image sequence leaves no sidecar fields', () => {
  assert.deepEqual(videoSidecar({ ...bilingual, format: 'none', merge: true }), { showFormat: true, showMerge: false, request: {} });
  assert.deepEqual(videoSidecar({ ...bilingual, codec: 'png', merge: true }), { showFormat: false, showMerge: false, request: {} });
});

test('a missing single subtitle source keeps the format visible so a saved choice can be turned off', () => {
  const options = { ...bilingual, visibleTracks: 1, captionCount: null,
    captionSourceFailure: { source: 'edited.vtt', track: 1, reason: 'missing' as const } };
  assert.deepEqual(videoSidecar(options), { showFormat: true, showMerge: false, request: { sidecar: 'srt' } });
  assert.deepEqual(videoSidecar({ ...options, format: 'none' }), { showFormat: true, showMerge: false, request: {} });
  assert.deepEqual(videoSidecar({ ...options, codec: 'png' }), { showFormat: false, showMerge: false, request: {} });
  assert.equal(subtitleFile(options).count, null);
});

test('an empty first track does not hide other visible tracks or opt in automatically', () => {
  const empty = { ...bilingual, captionCount: 0 };
  assert.deepEqual(videoSidecar(empty), { showFormat: true, showMerge: true, request: {} });
  assert.deepEqual(videoSidecar({ ...empty, merge: true }).request, { sidecar: 'srt', sidecarTracks: 'visible' });
  assert.deepEqual(videoSidecar({ ...empty, visibleTracks: 1, merge: true }), { showFormat: false, showMerge: false, request: {} });
  assert.deepEqual(videoSidecar({ ...empty, desktop: false }), { showFormat: false, showMerge: false, request: {} });
  assert.deepEqual(videoSidecar({ ...bilingual, captionCount: null }).request, { sidecar: 'srt' });
});

test('standalone SRT and VTT merge only after an independent opt-in and never show a first-track total', () => {
  for (const format of ['srt', 'vtt'] as const) {
    const options = { ...bilingual, format };
    const first = { kind: 'subtitles', format };
    assert.deepEqual(subtitleFile(options), { showMerge: true, count: 450, request: first });
    const all = subtitleFile({ ...options, merge: true });
    assert.deepEqual(all, { showMerge: true, count: null, request: { ...first, sidecarTracks: 'visible' } });
    assert.deepEqual(videoSidecar(options).request, { sidecar: format });
    assert.deepEqual(subtitleFile(options).request, first);
    for (const mode of ['separate', 'merged'] as const) {
      const jobs = applyRangeDelivery([all.request], [[15, 30], [0, 5]], mode);
      assert.equal(jobs.length, mode === 'separate' ? 2 : 1);
      for (const job of jobs) {
        assert.ok(job.kind === 'subtitles');
        assert.equal(job.format, format);
        assert.equal(job.sidecarTracks, 'visible');
      }
    }
  }
});

test('the transcript never inherits a merge choice or hides its original caption count', () => {
  assert.deepEqual(subtitleFile({ ...bilingual, format: 'txt', merge: true }),
    { showMerge: false, count: 450, request: { kind: 'subtitles', format: 'txt' } });
});

test('standalone merging respects desktop, platform and visible track eligibility', () => {
  for (const change of [{ desktop: false }, { platform: 'Win32' }, { platform: 'Linux' }, { visibleTracks: 1 }, { visibleTracks: 0 }]) {
    assert.deepEqual(subtitleFile({ ...bilingual, ...change, merge: true }),
      { showMerge: false, count: 450, request: { kind: 'subtitles', format: 'srt' } });
  }
});

test('zero cues on the first track block the default file but do not block other visible tracks', () => {
  const empty = { ...bilingual, captionCount: 0 };
  assert.equal(subtitleFile(empty).count, 0);
  assert.equal(subtitleFile({ ...empty, merge: true }).count, null);
  assert.equal(subtitleFile({ ...empty, merge: true, visibleTracks: 1 }).count, 0);
  assert.equal(subtitleFile({ ...empty, captionCount: null }).count, null);
});

test('TXT timecodes are optional for video and standalone transcripts and do not leak to other formats', () => {
  const plain = { ...bilingual, format: 'txt', merge: true } as const;
  assert.deepEqual(videoSidecar(plain), { showFormat: true, showMerge: false, request: { sidecar: 'txt' } });
  const timed = { ...plain, timecodes: true };
  assert.deepEqual(videoSidecar(timed).request, { sidecar: 'txt', timecodes: true });
  assert.deepEqual(subtitleFile(timed).request, { kind: 'subtitles', format: 'txt', timecodes: true });
  assert.deepEqual(videoSidecar({ ...timed, format: 'vtt' }).request, { sidecar: 'vtt', sidecarTracks: 'visible' });
  assert.deepEqual(videoSidecar({ ...timed, codec: 'png' }).request, {});
  assert.deepEqual(videoSidecar({ ...timed, captionCount: 0 }).request, {});
});
