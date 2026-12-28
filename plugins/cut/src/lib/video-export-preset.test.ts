import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_VIDEO_EXPORT,
  legacySocialVideo,
  patchVideoExport,
  readVideoExport,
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

test('named platform rates follow the current project, and explicit numeric choices stay editable', () => {
  const saved = videoExportPreset('douyin', 25);
  assert.equal(videoExportFps(saved, 24), 24);
  assert.equal(videoExportFps(saved, 29.97), 29.97);
  assert.equal(videoExportFps(saved, 60), 30);
  assert.equal(videoExportFps(DEFAULT_VIDEO_EXPORT, 23.976), 23.976);
  const changeSound = patchVideoExport(saved, { audio: false }, 24);
  assert.equal(changeSound.preset, 'custom');
  assert.equal(videoExportFps(changeSound, 60), 24);
  assert.equal(videoExportFps(patchVideoExport(saved, { fps: 60 }, 24), 25), 60);
  assert.equal(patchVideoExport(saved, { fps: 25 }, 24).preset, 'custom');
});

test('an unmarked saved FPS follows each project, while a manual choice belongs to its own project', () => {
  for (const raw of [{ preset: 'default', fps: 30 }, { preset: 'custom', fps: 30 }]) {
    const saved = readVideoExport(raw);
    assert.equal(videoExportFps(saved, 25, 'project-a'), 25, 'an old unmarked 30 is not a choice in this project');
    assert.equal(videoExportFps(saved, 50, 'project-b'), 50, 'another project does not inherit it either');
  }
  const manual = patchVideoExport(DEFAULT_VIDEO_EXPORT, { fps: 30 }, 25, 'project-a');
  assert.equal(videoExportFps(manual, 25, 'project-a'), 30, 'the explicit choice is used in its project');
  assert.equal(videoExportFps(manual, 50, 'project-b'), 50, 'the next project starts at its own rate');
  assert.equal(videoExportFps(manual, 25, 'project-a'), 30, 'returning to the project keeps its choice');
  const otherEdit = patchVideoExport(manual, { codec: 'hevc' }, 50, 'project-b');
  assert.equal(videoExportFps(otherEdit, 50, 'project-b'), 50, 'an unrelated edit does not make the old rate current');
  assert.equal(videoExportFps(otherEdit, 25, 'project-a'), 30);
  const chosenHere = patchVideoExport(manual, { fps: 30 }, 25, 'project-b');
  assert.equal(videoExportFps(chosenHere, 25, 'project-b'), 30, 'choosing the same number here makes it this project’s choice');
});

test('derived preset rates are project-scoped too, and invalid project rates keep the 30 fps fallback', () => {
  const saved = videoExportPreset('douyin', 60, 'project-a');
  const custom = patchVideoExport(saved, { audio: false }, 60, 'project-a');
  assert.equal(videoExportFps(custom, 60, 'project-a'), 30);
  assert.equal(videoExportFps(custom, 25, 'project-b'), 25);
  assert.equal(videoExportFps(DEFAULT_VIDEO_EXPORT, 0, 'project-a'), 30);
  assert.equal(videoExportFps(DEFAULT_VIDEO_EXPORT, Number.NaN, 'project-a'), 30);
  assert.equal(videoExportPreset('douyin', Number.NaN, 'project-a').fps, 30);
});
