import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_VIDEO_EXPORT,
  legacySocialVideo,
  nleSourceFpsOf,
  patchVideoExport,
  readVideoExport,
  videoExportElsewhere,
  videoExportFps,
  videoExportPreset,
} from './video-export-preset.ts';

test('default video follows the current frame and project rate, while platform presets fill editable video settings', () => {
  assert.deepEqual(videoExportPreset('default', 60), DEFAULT_VIDEO_EXPORT);
  const vertical = videoExportPreset('douyin', 60);
  assert.deepEqual(
    [vertical.preset, vertical.frame, vertical.shortEdge, vertical.fps, vertical.codec, vertical.audio, vertical.burn],
    ['douyin', '9:16', 1080, 30, 'h264', true, true]
  );
  assert.equal(videoExportPreset('youtube-4k', 23.976).fps, 23.976);
  assert.equal(videoExportPreset('youtube-4k', 60).shortEdge, 2160);
  assert.equal(videoExportPreset('bilibili', 60).burn, false);
  assert.deepEqual(videoExportPreset('unknown', 60), DEFAULT_VIDEO_EXPORT);
});

test('manual edits become custom, and selecting Default restores the default bundle', () => {
  const platform = videoExportPreset('douyin', 60);
  assert.equal(patchVideoExport(platform, { shortEdge: 1080 }), platform, 'choosing the current value is not an edit');
  const custom = patchVideoExport(platform, { codec: 'hevc', shortEdge: 720 });
  assert.deepEqual(
    [custom.preset, custom.frame, custom.codec, custom.shortEdge, custom.fps],
    ['custom', '9:16', 'hevc', 720, 30]
  );
  assert.deepEqual(patchVideoExport(custom, videoExportPreset('default', 60)), DEFAULT_VIDEO_EXPORT);
});

test('previous video and social settings migrate without discarding the chosen encoding, quality or subtitle behavior', () => {
  assert.deepEqual(readVideoExport(), DEFAULT_VIDEO_EXPORT);
  const previous = readVideoExport({ codec: 'hevc', shortEdge: 720, audio: false });
  assert.deepEqual(
    [previous.preset, previous.codec, previous.shortEdge, previous.audio],
    ['custom', 'hevc', 720, true]
  );
  assert.equal(readVideoExport(videoExportPreset('youtube', 30)).preset, 'youtube');
  const social = legacySocialVideo('douyin', 'master', 'off', 60);
  assert.deepEqual(
    [social.preset, social.frame, social.fps, social.quality, social.burn],
    ['custom', '9:16', 30, 'master', false]
  );
  assert.equal(legacySocialVideo('douyin', 'high', 'auto', 60).preset, 'douyin');
});

test('a film is delivered as mixed until the person picks a loudness', () => {
  assert.equal(DEFAULT_VIDEO_EXPORT.loudness, null);
  /* the -14 every export kept as its default before 0.5.0: not a choice */
  const before = readVideoExport({ loudness: -14 });
  assert.deepEqual([before.loudness, before.preset], [null, 'default']);
  assert.equal(readVideoExport({ loudness: -23, loudnessChosen: true }).loudness, -23);
  const picked = patchVideoExport(DEFAULT_VIDEO_EXPORT, { loudness: -16, loudnessChosen: true });
  assert.equal(readVideoExport(picked).loudness, -16);
  assert.equal(readVideoExport(patchVideoExport(picked, { loudness: null })).loudness, null);
});

test('a target is a setting of its own: off by default, kept from an older save without one, and a preset picked clears it', () => {
  assert.equal(DEFAULT_VIDEO_EXPORT.target, null);
  const old = readVideoExport({ preset: 'custom', quality: 'master' });
  assert.deepEqual([old.quality, old.target, old.targetMbps, old.targetMB], ['master', null, 8, 50]);
  const sized = patchVideoExport(DEFAULT_VIDEO_EXPORT, { target: 'size', targetMB: 25 });
  assert.deepEqual([sized.preset, sized.target, sized.targetMB], ['custom', 'size', 25]);
  assert.equal(readVideoExport(sized).target, 'size');
  assert.equal(videoExportPreset('douyin', 30).target, null);
});

test('named platform rates follow the current project, and so does an edited one unless its rate is not the project\'s', () => {
  const saved = videoExportPreset('douyin', 25);
  assert.equal(videoExportFps(saved, 24), 24);
  assert.equal(videoExportFps(saved, 29.97), 29.97);
  assert.equal(videoExportFps(saved, 60), 30);
  assert.equal(videoExportFps(DEFAULT_VIDEO_EXPORT, 23.976), 23.976);
  const changeSound = patchVideoExport(saved, { audio: false }, 24);
  assert.equal(changeSound.preset, 'custom');
  assert.equal(changeSound.fps, 'source');
  assert.equal(videoExportFps(changeSound, 25), 25);
  assert.equal(patchVideoExport(saved, { audio: false }, 60).fps, 30, 'the platform takes no more');
  assert.equal(videoExportFps(patchVideoExport(saved, { fps: 60 }, 24), 25), 60);
  assert.equal(patchVideoExport(saved, { fps: 25 }, 24).preset, 'custom');
});

test('a rate picked in one project is not the next one\'s', () => {
  const thirty = patchVideoExport(DEFAULT_VIDEO_EXPORT, { fps: 30 }, 25);
  assert.equal(videoExportFps(thirty, 25), 30);
  assert.deepEqual(videoExportElsewhere(thirty), DEFAULT_VIDEO_EXPORT);
  const hevc = videoExportElsewhere(patchVideoExport(thirty, { codec: 'hevc' }, 25));
  assert.deepEqual([hevc.preset, hevc.codec, hevc.fps], ['custom', 'hevc', 'source'], 'the rest is kept');
  const platform = videoExportPreset('douyin', 60);
  assert.equal(videoExportElsewhere(platform), platform);
});

test('NLE source rate picks the nearest supported rate within 0.05 fps instead of snapping 30 to 29.97 or 24 to 23.976', () => {
  assert.equal(nleSourceFpsOf(30), 30);
  assert.equal(nleSourceFpsOf(29.99), 30);
  assert.equal(nleSourceFpsOf(30.04), 30);
  assert.equal(nleSourceFpsOf(30.06), null);
  assert.equal(nleSourceFpsOf(30000 / 1001), 29.97);
  assert.equal(nleSourceFpsOf(29.97), 29.97);
  assert.equal(nleSourceFpsOf(29.96), 29.97);
  assert.equal(nleSourceFpsOf(24), 24);
  assert.equal(nleSourceFpsOf(24.04), 24);
  assert.equal(nleSourceFpsOf(24000 / 1001), 23.976);
  assert.equal(nleSourceFpsOf(23.976), 23.976);
  assert.equal(nleSourceFpsOf(60), 60);
  assert.equal(nleSourceFpsOf(60000 / 1001), 59.94);
  assert.equal(nleSourceFpsOf(25), 25);
  assert.equal(nleSourceFpsOf(50), 50);
  assert.equal(nleSourceFpsOf(15), null);
  assert.equal(nleSourceFpsOf(48), null);
  assert.equal(nleSourceFpsOf(120), null);
  assert.equal(nleSourceFpsOf(null), null);
});
