import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportEstimateBytes, exportFilmPixels, exportFramedDims, exportGifDims, exportGifEstimateBytes, exportPreset, exportPresetsFor, presetFps, rangeMarks, sizeTargetBitrate, sizeTargetLeast, targetAudioBps, targetEstimateBytes, TARGET_MBPS } from './export-spec.ts';
import { filmFrameBox } from './film-frame.ts';

const stage = { w: 1920, h: 1080 };
const within = ([low, high]: [number, number], actual: number, what: string) => {
  assert.ok(low <= actual && actual <= high, `${what}: about ${(low / 1e6).toFixed(2)}–${(high / 1e6).toFixed(2)} MB, made ${(actual / 1e6).toFixed(2)} MB`);
};
const video = (frame: '16:9' | '9:16', durationMs: number, audio: boolean) => {
  const size = exportFramedDims(stage, frame, 'contain', 1080);
  return exportEstimateBytes({ codec: 'h264', size, filmPixels: exportFilmPixels(stage, frame, 'contain', size), fps: 30, quality: 'high', durationMs, audio });
};
const gif = (durationMs: number) => exportGifEstimateBytes({ size: exportGifDims(filmFrameBox(stage, 'native'), 640), fps: 15, durationMs });

test('the sizes measured exports came to fall inside the range shown', () => {
  /* 10.5 s of titles and footage at 1920 × 1080, 30 fps, high, with sound */
  within(video('16:9', 10_500, true), 1_590_000, 'edit, 1080p');
  within(video('9:16', 10_500, true), 820_000, 'edit, TikTok');
  within(gif(10_500), 3_340_000, 'edit, GIF 640');
  within(gif(3_500), 551_000, 'edit, GIF of 1 to 4.5 s');
  /* tally: 20 s mostly of text, with its music, about 0.6 Mbps in all */
  within(video('16:9', 20_000, true), 1_500_000, 'tally, 1080p');
  /* compose's field of particles, 21 Mbps at the same settings, falls above: the case a range cannot cover */
  assert.ok(video('16:9', 16_523, true)[1] < 21e6 / 8 * 16.523);
});

test('ProRes exports measured on Windows (prores_ks) fall inside the range shown, from a title card to detailed footage', () => {
  /* 5 s at 30 fps, no sound */
  const prores = (codec: 'prores422hq' | 'prores4444', shortEdge: number) =>
    exportEstimateBytes({ codec, size: { w: Math.round(shortEdge * 16 / 9), h: shortEdge }, fps: 30, quality: 'high', durationMs: 5_000, audio: false });
  /* #227: a title card made in the app, a dark background and white words fading in */
  within(prores('prores422hq', 1080), 13_338_371, 'title card, 422 HQ 1080p');
  within(prores('prores4444', 720), 9_947_711, 'title card, 4444 720p');
  within(prores('prores4444', 1080), 17_457_502, 'title card, 4444 1080p, transparent');
  /* another title card, from 720p to 4K */
  within(prores('prores422hq', 720), 4_810_000, 'title card, 422 HQ 720p');
  within(prores('prores422hq', 2160), 27_210_000, 'title card, 422 HQ 4K');
  within(prores('prores4444', 2160), 38_410_000, 'title card, 4444 4K');
  /* motion graphics: a turning gradient, fourteen moving shapes, sliding words */
  within(prores('prores422hq', 1080), 113_490_000, 'motion graphics, 422 HQ 1080p');
  within(prores('prores4444', 720), 87_930_000, 'motion graphics, 4444 720p');
  within(prores('prores4444', 1080), 172_010_000, 'motion graphics, 4444 1080p');
  /* a fractal zoom, every frame full of detail */
  within(prores('prores422hq', 1080), 135_670_000, 'detailed footage, 422 HQ 1080p');
});

test('ProRes 4444 by prores_ks goes past its rate on detailed footage, inside the range shown for it; the Mac\'s engine keeps the rate as the top', () => {
  const prores4444 = (shortEdge: number, durationMs: number, proresKs: boolean) =>
    exportEstimateBytes({ codec: 'prores4444', size: { w: Math.round(shortEdge * 16 / 9), h: shortEdge }, fps: 30, quality: 'high', durationMs, audio: false, proresKs });
  /* a fractal zoom made at 1080p, 5 s */
  within(prores4444(720, 5_000, true), 142_595_069, 'detailed footage, 4444 720p');
  within(prores4444(1080, 5_000, true), 269_098_972, 'detailed footage, 4444 1080p');
  /* made at 4K, 2 s */
  within(prores4444(720, 2_000, true), 56_319_425, 'detailed footage from 4K, 4444 720p');
  within(prores4444(1080, 2_000, true), 106_056_338, 'detailed footage from 4K, 4444 1080p');
  within(prores4444(2160, 2_000, true), 288_519_823, 'detailed footage from 4K, 4444 4K');
  /* a title card still inside, at the same bottom */
  within(prores4444(720, 5_000, true), 9_947_711, 'title card, 4444 720p');
  const rate = 330e6 / 8;
  const [k0, k1] = prores4444(1080, 1_000, true);
  assert.ok(Math.abs(k0 / rate - 0.04) < 0.001 && Math.abs(k1 / rate - 1.6) < 0.01, `prores_ks ${k0}–${k1}`);
  const [c0, c1] = prores4444(1080, 1_000, false);
  assert.ok(Math.abs(c0 / rate - 0.04) < 0.001 && Math.abs(c1 / rate - 1.1) < 0.01, `the Mac's engine ${c0}–${c1}`);
});

test('bars cost nothing; half the length is half the size; a CRF range is 16× wide, ProRes from a twenty-fifth of its rate to its rate', () => {
  const size = exportFramedDims(stage, '9:16', 'contain', 1080);
  assert.deepEqual(size, { w: 1080, h: 1920 });
  assert.ok(Math.abs(exportFilmPixels(stage, '9:16', 'contain', size) / (1080 * 607.5) - 1) < 0.01, 'the film, 1080 × 607.5, between bars');
  assert.equal(exportFilmPixels(stage, '9:16', 'cover', size), 1080 * 1920);
  const [low, high] = video('16:9', 10_000, false);
  const half = video('16:9', 5_000, false);
  assert.ok(Math.abs(half[0] * 2 - low) <= 2 && Math.abs(half[1] * 2 - high) <= 2);
  assert.ok(Math.abs(high / low - 16) < 0.01, "a CRF picture: 0.25× to 4× of a typical film");
  const [p0, p1] = exportEstimateBytes({ codec: 'prores422hq', size: stage, fps: 30, quality: 'high', durationMs: 1_000, audio: false });
  assert.ok(Math.abs(p0 / 27.5e6 - 0.04) < 0.001 && Math.abs(p1 / 27.5e6 - 1.1) < 0.01, `${p0}–${p1}`);
});

test('a part of the film starts where clips start and ends where clips end, each named by those clips', () => {
  const scenes = [
    { startMs: 0, durMs: 4000, label: 'product' },
    { startMs: 1000, durMs: 2000, label: 'badge' },
    { startMs: 4000, durMs: 4000, label: 'outro' },
    { startMs: 4200, durMs: 3700, label: 'title' },
    { startMs: 9000, durMs: 0, label: 'empty' },
  ];
  const { starts, ends } = rangeMarks(scenes, 8000);
  assert.deepEqual(starts, [{ ms: 0, title: 'product' }, { ms: 1000, title: 'badge' }, { ms: 4000, title: 'outro, title' }]);
  /* badge ends at 3 s, not where the next clip starts; title (7.9 s) and outro (8 s) end together, at the film's end */
  assert.deepEqual(ends, [{ ms: 3000, title: 'badge' }, { ms: 4000, title: 'product' }, { ms: 8000, title: 'title, outro' }]);
  /* a gap: the clip before it ends where it ends; nothing at 0 or at the end still gives the film's own */
  assert.deepEqual(rangeMarks([{ startMs: 1000, durMs: 1000, label: 'a' }], 5000), {
    starts: [{ ms: 0, title: '' }, { ms: 1000, title: 'a' }],
    ends: [{ ms: 2000, title: 'a' }, { ms: 5000, title: '' }],
  });
  assert.deepEqual(rangeMarks([], 3000), { starts: [{ ms: 0, title: '' }], ends: [{ ms: 3000, title: '' }] });
});

test('a frame comes out in its own shape: 16:9 around a 2:1 film is 1920 × 1080, not its rounded pixels\' 1918', () => {
  const wide = { w: 2160, h: 1080 };
  assert.deepEqual(filmFrameBox(wide, '16:9'), { ...filmFrameBox(wide, '16:9'), w: 2160, h: 1216 });
  assert.deepEqual(exportFramedDims(wide, '16:9', 'contain', 1080), { w: 1920, h: 1080 });
  assert.deepEqual(exportFramedDims(wide, '16:9', 'contain', 2160), { w: 3840, h: 2160 });
  assert.deepEqual(exportFramedDims(wide, '9:16', 'cover', 1080), { w: 1080, h: 1920 });
  assert.deepEqual(exportFramedDims(wide, '4:5', 'contain', 1080), { w: 1080, h: 1350 });
  assert.deepEqual(exportGifDims(filmFrameBox(wide, '16:9'), 640), { w: 640, h: 360 });
});

test('platforms: China\'s first in Chinese, none of them in any other language', () => {
  const zh = exportPresetsFor('zh-CN').map((p) => p.id);
  assert.deepEqual(zh.slice(0, 5), ['bilibili', 'douyin', 'kuaishou', 'channels', 'xiaohongshu']);
  assert.ok(zh.includes('youtube') && zh.includes('tiktok'), 'the others still offered in Chinese');
  for (const language of ['en', 'ja', 'ko', 'es']) {
    assert.ok(!exportPresetsFor(language).some((p) => p.china), language);
  }
  const xhs = exportPresetsFor('zh-CN').find((p) => p.id === 'xiaohongshu');
  assert.deepEqual(exportFramedDims({ w: 1920, h: 1080 }, xhs.frame, 'contain', xhs.shortEdge), { w: 1080, h: 1440 });
});

test('a platform gets the film\'s own frames a second, up to the most it shows', () => {
  const bilibili = exportPreset('bilibili')!;
  const douyin = exportPreset('douyin')!;
  assert.equal(presetFps(bilibili, 30), 30, 'a 30 fps film is not drawn at 60');
  assert.equal(presetFps(bilibili, 60), 60);
  assert.equal(presetFps(bilibili, 23.976), 23.976);
  assert.equal(presetFps(douyin, 60), 30, 'up to what the platform shows');
  assert.equal(presetFps(douyin, 0), 30, 'no rate known: the platform\'s');
});

test('a file size becomes a bitrate that leaves room for the sound and the encoder, and the size shown is under it', () => {
  /* 12 s under 8 MB with AAC: 4.86 Mb/s for the picture (measured at 6.92 MB) */
  const h264 = sizeTargetBitrate('h264', 8e6, 12_000, targetAudioBps('h264'));
  assert.equal(Math.round(h264 / 1e4) / 100, 4.86);
  assert.ok(targetEstimateBytes(h264, 12_000, targetAudioBps('h264')) < 8e6);
  /* VP9 holds no peaks: asked less (measured: 5 MB came to 4.85) */
  assert.ok(sizeTargetBitrate('vp9', 5e6, 12_000, targetAudioBps('vp9')) < sizeTargetBitrate('h264', 5e6, 12_000, targetAudioBps('vp9')));
  /* a silent film gives the sound's share to the picture */
  assert.ok(sizeTargetBitrate('h264', 8e6, 12_000, 0) > h264);
  /* too small for its length: nothing left, and the least it can ask is where the lowest bitrate begins */
  assert.equal(sizeTargetBitrate('h264', 100_000, 60_000, targetAudioBps('h264')), 0);
  const least = sizeTargetLeast('h264', 60_000, targetAudioBps('h264'));
  assert.ok(sizeTargetBitrate('h264', least, 60_000, targetAudioBps('h264')) >= TARGET_MBPS[0] * 1e6 - 1);
  assert.ok(sizeTargetBitrate('h264', least * 0.98, 60_000, targetAudioBps('h264')) < TARGET_MBPS[0] * 1e6);
  assert.equal(sizeTargetBitrate('h264', 8e6, 0, 0), 0);
});

test('H.264 quality estimates allow the VideoToolbox delivery budget for a detailed picture', () => {
  const ask = { codec: 'h264', size: stage, fps: 24, quality: 'high', durationMs: 4000, audio: true } as const;
  const original = exportEstimateBytes(ask);
  const onMac = exportEstimateBytes({ ...ask, h264VideoToolbox: true });
  within(onMac, 3_669_047, 'F01 direct footage');
  within(onMac, 6_340_969, 'F10 footage and webpage');
  assert.equal(original[0], onMac[0]);
  assert.ok(original[1] < 3_669_047);
  for (const options of [{ ...ask, codec: 'hevc' } as const, { ...ask, quality: 'master' } as const]) {
    assert.deepEqual(exportEstimateBytes({ ...options, h264VideoToolbox: true }), exportEstimateBytes(options));
  }
});

test('account-specific duration applies to X and the Shorts category keeps its own threshold', () => {
  const scoped = exportPresetsFor('zh-CN').filter(p => p.durationLimitScope);
  assert.deepEqual(scoped.map(p => [p.id, p.maxDurationSec]), [['x', 140]]);
  assert.equal(exportPreset('shorts')?.maxDurationSec, 180);
  assert.equal(exportPreset('shorts')?.durationLimitScope, undefined);
});

test('only a preset with a documented per-file web upload size warns about that size', () => {
  assert.deepEqual(exportPresetsFor('zh-CN').filter(p => p.standardWebUploadMaxMB).map(p => [p.id, p.standardWebUploadMaxMB]), [['x', 512]]);
});

test('Mac high AAC reserves 256 kb/s only at the upper end of the quality estimate', () => {
  const video = { codec: 'h264', quality: 'high', size: stage, durationMs: 3_600_000, fps: 30, audio: true } as const;
  for (const h264VideoToolbox of [false, true]) {
    const spec = { ...video, h264VideoToolbox };
    const [low, high] = exportEstimateBytes(spec);
    assert.deepEqual(exportEstimateBytes({ ...spec, macHighAac: true }), [low, high + 28_800_000]);
  }
  for (const patch of [{ codec: 'hevc' }, { codec: 'vp9' }, { quality: 'standard' }, { quality: 'master' }, { audio: false }] as const) {
    const spec = { ...video, ...patch };
    assert.deepEqual(exportEstimateBytes({ ...spec, macHighAac: true }), exportEstimateBytes(spec));
  }
  assert.equal(targetAudioBps('h264'), 192_000);
  assert.equal(targetEstimateBytes(4_000_000, 1000, targetAudioBps('h264')), 524_000);
});

test('a wall of screens is exported at its own size, lying or standing, as exports.mjs makes it (#723)', () => {
  assert.deepEqual(exportFramedDims({ w: 10800, h: 1080 }, 'native', 'contain', 1080), { w: 10800, h: 1080 });
  assert.deepEqual(exportFramedDims({ w: 10800, h: 1080 }, 'native', 'contain', 2160), { w: 10800, h: 1080 });
  assert.deepEqual(exportFramedDims({ w: 1080, h: 10800 }, 'native', 'contain', 1080), { w: 1080, h: 10800 });
  assert.deepEqual(exportFramedDims(stage, '8:1', 'contain', 1080), { w: 8640, h: 1080 });
  /* a film no wider than 4096 is not made bigger past it: 21:9 at 4K stays 4096 wide */
  assert.deepEqual(exportFramedDims({ w: 2520, h: 1080 }, 'native', 'contain', 2160), { w: 4096, h: 1756 });
});
