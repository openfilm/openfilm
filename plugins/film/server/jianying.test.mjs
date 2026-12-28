import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { nleRate, planNleTimeline } from './nle.mjs';
import { draftFile, draftsRoot, jianyingDraft } from './jianying.mjs';

const facts = { w: 960, h: 540, duration: 10, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
const sound = { duration: 20, hasVideo: false, hasAudio: true, channels: 2, sampleRate: 48000 };

/** A film: a page over footage placed small, its own sound, music fading in on a muted track's neighbour, a still. */
const plan = (/** @type {Partial<{ musicOn: boolean, shotFade: [number, number], editable: boolean, bedLevels: [number, number][], shotLevels: [number, number][] }>} */ o = {}) => planNleTimeline({
  stage: { w: 1920, h: 1080 }, duration: 6,
  pictures: [
    { id: 'title', kind: 'page', src: 'title.html', path: '/p/title.html', at: 0, end: 2, from: 0, speed: 1, track: 0, hidden: false, facts: null },
    { id: 'shot', kind: 'video', src: 'a.mp4', path: '/p/a.mp4', at: 1, end: 5, from: 2, speed: 1, track: 1, hidden: false, box: { x: 480, y: 0, w: 960 }, facts },
    { id: 'still', kind: 'still', src: 'b.png', path: '/p/b.png', at: 5, end: 6, from: 0, speed: 1, track: 1, hidden: true, facts: { w: 1920, h: 1080 } },
  ],
  sounds: [
    { id: 'shot', src: 'a.mp4', path: '/p/a.mp4', at: 1, from: 2, to: 6, speed: 1, volume: 0.5, enabled: true, role: 'footage', picture: 'shot', facts, ...(o.shotFade ? { fade: o.shotFade } : {}), ...(o.shotLevels ? { levels: o.shotLevels } : {}) },
    { id: 'bed', src: 'assets/audio/music/bed.wav', path: '/p/bed.wav', at: 0, from: 0, to: 6, speed: 1, volume: 0.8, enabled: o.musicOn ?? true, role: 'music', facts: sound, fade: [1, 0], ...(o.bedLevels ? { levels: o.bedLevels } : {}) },
  ],
}, { title: 'Film', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/drafts/Film/media', editable: o.editable });

test('a 剪映 draft: microseconds edge by edge, the plan\'s tracks, bottom first, as 剪映 stacks them', () => {
  const { info, meta } = jianyingDraft(plan(), { name: 'Film', folder: '/drafts/Film', root: '/drafts', now: 1_700_000_000_000 });
  assert.deepEqual(info.canvas_config, { width: 1920, height: 1080, ratio: 'original' });
  assert.equal(info.fps, 30);
  assert.equal(info.duration, 6_000_000);
  assert.deepEqual(info.tracks.map((t) => t.type), ['video', 'video', 'audio']);
  /* the film's second track is under its first: 剪映's first video track is the bottom one */
  const [bottom, top] = info.tracks;
  assert.deepEqual(bottom.segments.map((s) => s.target_timerange), [{ start: 1_000_000, duration: 4_000_000 }, { start: 5_000_000, duration: 1_000_000 }]);
  assert.deepEqual(top.segments[0].target_timerange, { start: 0, duration: 2_000_000 });
  /* footage from its second 2 */
  assert.deepEqual(bottom.segments[0].source_timerange, { start: 2_000_000, duration: 4_000_000 });
  assert.equal(meta.draft_name, 'Film');
  assert.equal(meta.draft_fold_path, '/drafts/Film');
  assert.equal(meta.draft_root_path, '/drafts');
  assert.equal(meta.draft_id, info.id);
  assert.equal(meta.tm_duration, 6_000_000);
});

test('a draft is one file, named as the app on this computer saves it', () => {
  /* the app saves its edits over that one and leaves another as exported: 剪映 on Windows brought a draft back from
     a plain draft_info.json beside its own draft_content.json after a restart, its cutout and new name gone */
  assert.equal(draftFile('win32'), 'draft_content.json');
  assert.equal(draftFile('darwin'), 'draft_info.json');
  assert.equal(draftFile(), process.platform === 'win32' ? 'draft_content.json' : 'draft_info.json');
});

test('draft footage and its sound preserve the subframe source trim at the first target frame', () => {
  const rate = nleRate(29.97), at = 29.75 / rate.fps, end = at + 8 / rate.fps;
  const from = 1.012345;
  for (const speed of [0.5, 1, 2]) {
    const video = { id: 'shot', kind: 'video', path: '/p/shot.mp4', src: 'shot.mp4', facts, hidden: false, at, end, from, speed, track: 0 };
    const audio = { id: 'recording', picture: 'shot', path: video.path, src: video.src, facts, enabled: true, role: 'footage',
      track: 0, at, from, to: from + (end - at) * speed, speed, volume: 0.5, levels: [[0, 1], [end - at, 0.25]] };
    const music = { ...audio, id: 'music', picture: undefined, role: 'music', track: 1, path: '/p/bed.wav', src: 'bed.wav', facts: sound };
    const film = { stage: { w: 960, h: 540 }, duration: end, pictures: [video], sounds: [audio, music] };
    for (const media of ['copy', 'link']) {
      const options = { title: 'Trim', fps: 29.97, audio: 'clips', audioTracks: 'source', media, mediaDir: '/out/media' };
      const timeline = planNleTimeline(film, { ...options, editable: true });
      timeline.video[0].clips[0].draftMotion = { place: { x: 0, y: 0, scale: 1, rotation: 0, alpha: 1 },
        keys: [{ property: 'KFTypePositionX', points: [[0, 0], [8, 0.5]] }] };
      const start = Math.round((from + 0.25 / rate.fps * speed) * 1e6);
      const target = { start: 1001000, duration: 266933 };
      for (const app of ['jianying', 'capcut']) {
        const { info } = jianyingDraft(timeline, { app, name: 'Trim', root: '/out', folder: '/out/Trim' });
        assert.deepEqual(info.tracks.map((t) => t.type), ['video', 'audio'], 'original recording stays with its video');
        for (const t of info.tracks) {
          const [segment] = t.segments;
          assert.deepEqual(segment.target_timerange, target);
          assert.deepEqual(segment.source_timerange, { start, duration: Math.round(target.duration * speed) });
          const keys = segment.common_keyframes.find((k) => k.property_type === 'KFTypeVolume').keyframe_list;
          assert.equal(keys[0].time_offset, start, 'the key at the in point is on the same source clock');
          assert.equal(keys.at(-1).time_offset, start + Math.round(target.duration * speed));
          if (t.type === 'video') {
            const motion = segment.common_keyframes.find((k) => k.property_type === 'KFTypePositionX').keyframe_list;
            assert.deepEqual(motion.map((k) => k.time_offset), [start, start + Math.round(target.duration * speed)]);
          }
        }
      }
      const interchange = planNleTimeline(film, { ...options, footage: 'source' });
      assert.ok([...interchange.video, ...interchange.audio].flatMap((t) => t.clips).every((c) => !c.draftSourceRange));
    }
  }
});

test('a subframe audio slip stays on its own draft track', () => {
  const picture = { id: 'shot', kind: 'video', path: '/p/shot.mp4', src: 'shot.mp4', facts, hidden: false,
    at: 0.025, end: 1.025, from: 1.003, speed: 1, track: 0 };
  const take = { ...picture, id: 'recording', picture: 'shot', enabled: true, role: 'footage', volume: 1, from: 1.004, to: 2.004 };
  const timeline = planNleTimeline({ stage: { w: 960, h: 540 }, duration: picture.end, pictures: [picture], sounds: [take] },
    { title: 'Slip', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/out/media', editable: true, audioTracks: 'source' });
  const { info } = jianyingDraft(timeline, { name: 'Slip', root: '/out', folder: '/out/Slip' });
  assert.deepEqual(info.tracks.map((t) => t.type), ['video', 'audio']);
  const [video, audio] = info.tracks.map((t) => t.segments[0]);
  assert.equal(video.volume, 0);
  assert.equal(audio.volume, 1);
  assert.equal(audio.source_timerange.start - video.source_timerange.start, 1000);
});

test('draft source trims stay within the file, and rendered or converted media keep their own clock', () => {
  const picture = { id: 'take', kind: 'video', path: '/p/take.mp4', src: 'take.mp4', facts: { ...facts, duration: 10.011111 },
    at: 0.0265, end: 0.0265 + 0.059111, from: 9.952, speed: 1, track: 0, hidden: false };
  const make = (change) => planNleTimeline({ stage: { w: 960, h: 540 }, duration: 2, pictures: [{ ...picture, ...change }], sounds: [] },
    { title: 'Edges', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/out/media', editable: true, footage: 'auto' });
  const rangeOf = (p) => jianyingDraft(p, { name: 'Edges', root: '/out', folder: '/out/Edges' }).info.tracks[0].segments[0].source_timerange;
  const tail = rangeOf(make({}));
  assert.equal(tail.start, 9958833);
  assert.equal(tail.start + tail.duration, 10011111, 'the last source microsecond stays inside measured media');
  assert.equal(rangeOf(make({ at: 0.001, end: 1.001, from: 0.008 })).start, 8000, 'rounding the target down cannot expose footage before the trim');
  for (const change of [{ reverse: true, to: 10.011111 }, { faded: true }, { kind: 'still', src: 'poster.jpg', path: '/p/poster.jpg' },
    { src: 'take.webm', path: '/p/take.webm' }]) {
    const p = make(change), clip = p.video[0].clips[0];
    assert.equal(clip.draftSourceRange, undefined);
    assert.equal(rangeOf(p).start, Math.round(clip.in * 1e6 / 30));
  }
});

test('placement: fitted in the canvas, then the plan\'s scale; moved in half-canvas units, y upward', () => {
  const { info } = jianyingDraft(plan(), { name: 'Film', folder: '/d/Film', root: '/d' });
  const shot = info.tracks[0].segments[0];
  /* 960 × 540 at its own size is half of a 1920 × 1080 canvas it would fill: scale 0.5; its middle a quarter up */
  assert.deepEqual(shot.clip.scale, { x: 0.5, y: 0.5 });
  assert.deepEqual(shot.clip.transform, { x: 0, y: 0.5 });
  /* the page fills the canvas as it is */
  assert.deepEqual(info.tracks[1].segments[0].clip.scale, { x: 1, y: 1 });
  const still = info.tracks[0].segments[1];
  assert.equal(still.visible, false, 'a hidden track\'s clip comes hidden');
  const photo = info.materials.videos.find((m) => m.id === still.material_id);
  assert.equal(photo.type, 'photo');
  assert.deepEqual(still.source_timerange, { start: 0, duration: 1_000_000 });
});

test('footage plays its own sound at its level; other sounds are audio clips with 剪映\'s fades', () => {
  const { info } = jianyingDraft(plan(), { name: 'Film', folder: '/d/Film', root: '/d' });
  const shot = info.tracks[0].segments[0];
  assert.equal(shot.volume, 0.5);
  const audio = info.tracks.filter((t) => t.type === 'audio');
  assert.equal(audio.length, 1, 'the footage\'s sound is not a second clip');
  const bed = audio[0].segments[0];
  assert.equal(bed.volume, 0.8);
  const fade = info.materials.audio_fades.find((f) => bed.extra_material_refs.includes(f.id));
  assert.equal(fade.fade_in_duration, 1_000_000);
  assert.equal(fade.fade_out_duration, 0);
  for (const s of info.tracks.flatMap((t) => t.segments)) {
    assert.ok(s.extra_material_refs.some((id) => info.materials.speeds.some((m) => m.id === id)), 'each clip has its speed');
  }
  /* each file one material */
  assert.equal(new Set(info.materials.videos.map((m) => m.path)).size, info.materials.videos.length);
  const silent = jianyingDraft(plan({ musicOn: false }), { name: 'Film', folder: '/d/Film', root: '/d' });
  assert.equal(silent.info.tracks.find((t) => t.type === 'audio').segments[0].volume, 0, 'a sound not heard comes silent');
});

test('footage sound with fades stays on its video segment in either draft app', () => {
  const timeline = plan({ shotFade: [0.2, 0.5], editable: true });
  for (const app of ['jianying', 'capcut']) {
    const { info } = jianyingDraft(timeline, { app, name: 'Film', folder: '/d/Film', root: '/d' });
    const shot = info.tracks[0].segments[0];
    assert.equal(shot.volume, 0.5);
    assert.equal(info.tracks.filter((t) => t.type === 'audio').length, 1, 'only the separate music stays on an audio track');
    const fade = info.materials.audio_fades.find((f) => shot.extra_material_refs.includes(f.id));
    assert.equal(fade?.fade_in_duration, 200_000);
    assert.equal(fade?.fade_out_duration, 500_000);
  }
});

test('a linked sound on a different source remains audible on its own track', () => {
  const timeline = plan({ editable: true });
  const own = timeline.audio[0].clips[0];
  const file = timeline.files.find((f) => f.id === own.fileId);
  timeline.files.push({ ...file, id: 'external-sound', path: '/p/extracted.wav', video: undefined, job: { kind: 'link', from: '/p/extracted.wav' } });
  own.fileId = 'external-sound';
  const { info } = jianyingDraft(timeline, { name: 'Film', folder: '/d/Film', root: '/d' });
  assert.equal(info.tracks[0].segments[0].volume, 0, 'the video must not play a different sound');
  assert.equal(info.tracks.find((t) => t.name === 'Footage').segments[0].volume, 0.5, 'the external sound is retained');
});

test('subtitles: the app\'s own subtitle track over all, one subtitle a cue, white with a dark edge, low in the picture', () => {
  const { info } = jianyingDraft(plan(), { name: 'Film', folder: '/d/Film', root: '/d', now: 1, cues: [{ text: '你好 world', startMs: 500, durMs: 1500 }, { text: ' ', startMs: 2000, durMs: 500 }] });
  const text = info.tracks.find((t) => t.type === 'text' && t.flag === 1);
  assert.equal(text.attribute, 0);
  assert.ok(info.tracks.filter((t) => t.type === 'video').every((t) =>
    t.segments.every((s) => s.render_index < text.segments[0].render_index)));
  /* as the app keeps the subtitles it recognizes: a subtitle track, its lines of one subtitle task, in their language */
  assert.equal(text.flag, 1);
  const [line] = info.materials.texts;
  assert.equal(line.type, 'subtitle');
  assert.equal(line.recognize_text, '你好 world');
  assert.equal(line.language, 'zh-CN');
  assert.deepEqual(info.config.subtitle_taskinfo.map((t) => [t.id, t.type, t.language]), [[line.recognize_task_id, 10, 'zh-CN']]);
  assert.equal(text.segments.length, 1, 'an empty cue is left out');
  assert.deepEqual(text.segments[0].target_timerange, { start: 500_000, duration: 1_500_000 });
  assert.equal(text.segments[0].clip.transform.y, -0.8);
  const content = JSON.parse(info.materials.texts[0].content);
  assert.equal(content.text, '你好 world');
  assert.deepEqual(content.styles[0].range, [0, 8]);
  assert.deepEqual(content.styles[0].strokes[0].content.solid.color, [0, 0, 0]);
});

test('the drafts folders: 剪映\'s and CapCut\'s, on a Mac and on Windows, when they are there', () => {
  const mac = (app) => join('/mac-home', 'Movies', app, 'User Data', 'Projects', 'com.lveditor.draft');
  assert.equal(draftsRoot('jianying', { platform: 'darwin', home: '/mac-home', exists: (p) => p === mac('JianyingPro') }), mac('JianyingPro'));
  assert.equal(draftsRoot('capcut', { platform: 'darwin', home: '/mac-home', exists: (p) => p === mac('CapCut') }), mac('CapCut'));
  assert.equal(draftsRoot('capcut', { platform: 'darwin', home: '/mac-home', exists: (p) => p === mac('JianyingPro') }), null);
  const win = join('D:\\local-app-data', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft');
  assert.equal(draftsRoot('jianying', { platform: 'win32', home: 'D:\\win-home', localAppData: 'D:\\local-app-data', exists: (p) => p === win }), win);
  assert.equal(draftsRoot('jianying', { platform: 'linux', home: '/linux-home', exists: () => true }), null);
  /* moved in the app's Settings › Drafts location: that folder, the default one no longer looked in */
  const settings = join('/mac-home', 'Movies', 'JianyingPro', 'User Data', 'Config', 'globalSetting');
  const read = (p) => { if (p !== settings) throw new Error('ENOENT'); return 'currentCachePath=/x\r\ncurrentCustomDraftPath=/Volumes/Work/剪映草稿\r\nother=1\r\n'; };
  assert.equal(draftsRoot('jianying', { platform: 'darwin', home: '/mac-home', read, exists: (p) => p === '/Volumes/Work/剪映草稿' || p === mac('JianyingPro') }), '/Volumes/Work/剪映草稿');
  /* a folder it names that is gone (a drive not plugged in): the default one, if it is there */
  assert.equal(draftsRoot('jianying', { platform: 'darwin', home: '/mac-home', read, exists: (p) => p === mac('JianyingPro') }), mac('JianyingPro'));
});

test('custom drafts folders: Qt quotes and escapes are decoded for both apps on Mac and Windows', async (t) => {
  const cases = [
    { name: 'quoted punctuation', value: '"/drafts/Film, cut; take=2"', path: '/drafts/Film, cut; take=2' },
    { name: 'escaped backslashes', value: String.raw`D:\\Film Cuts\\Drafts`, path: String.raw`D:\Film Cuts\Drafts` },
    { name: 'escaped Unicode', value: String.raw`/drafts/\x8349\x7a3f\xd83c\xdfac`, path: '/drafts/草稿🎬' },
    { name: 'escaped quotes', value: String.raw`"/drafts/Film \"One\""`, path: '/drafts/Film "One"' },
  ];
  for (const app of ['jianying', 'capcut']) {
    for (const platform of ['darwin', 'win32']) {
      for (const { name, value, path } of cases) {
        await t.test(`${app} on ${platform}: ${name}`, () => {
          const got = draftsRoot(app, {
            platform, home: '/draft-home', localAppData: '/local-app-data',
            read: () => `[General]\ncurrentCustomDraftPath=${value}\n`,
            exists: (p) => p === path || p.endsWith('com.lveditor.draft'),
          });
          assert.equal(got, path, 'the custom folder takes precedence over the default');
        });
      }
    }
  }
});

test('custom drafts folders: read the General section, allowing whitespace and CRLF', () => {
  const read = () => '\ufeff[Other]\r\ncurrentCustomDraftPath=/wrong\r\n[General]\r\n; currentCustomDraftPath=/comment\r\n  currentCustomDraftPath = "/drafts/Film Cuts"  \r\n[Later]\r\ncurrentCustomDraftPath=/later\r\n';
  assert.equal(draftsRoot('jianying', { platform: 'darwin', home: '/draft-home', read, exists: () => true }), '/drafts/Film Cuts');
  assert.equal(draftsRoot('capcut', {
    platform: 'darwin', home: '/draft-home', read: () => '[Other]\ncurrentCustomDraftPath=/wrong\n',
    exists: () => true,
  }), join('/draft-home', 'Movies', 'CapCut', 'User Data', 'Projects', 'com.lveditor.draft'));
});

test('custom drafts folders: empty or missing decoded paths fall back to an existing default', () => {
  const fallback = join('/draft-home', 'Movies', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft');
  for (const value of ['', '""', '"/disconnected/Drafts"']) {
    const where = { platform: 'darwin', home: '/draft-home', read: () => `[General]\ncurrentCustomDraftPath=${value}\n` };
    assert.equal(draftsRoot('jianying', { ...where, exists: (p) => p === fallback }), fallback);
    assert.equal(draftsRoot('jianying', { ...where, exists: () => false }), null);
  }
});

test('the last General draft path wins when settings contain duplicate keys', () => {
  const prefix = '[General]\ncurrentCustomDraftPath=/previous\n[Other]\ncurrentCustomDraftPath=/wrong\n[General]\n';
  const where = { platform: 'darwin', home: '/profile', exists: () => true };
  assert.equal(draftsRoot('jianying', { ...where, read: () => prefix + 'currentCustomDraftPath="/new, location"\n' }), '/new, location');
  assert.equal(draftsRoot('jianying', { ...where, read: () => prefix + 'currentCustomDraftPath=\n' }),
    join('/profile', 'Movies', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft'));
});

test('Mac draft discovery follows directory symlinks and skips ordinary files and dangling symlinks', { skip: process.platform !== 'darwin' }, t => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-draft-location-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const fallback = join(home, 'Movies', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft');
  mkdirSync(fallback, { recursive: true });
  const file = join(home, 'old draft location');
  writeFileSync(file, 'preserve me');
  const link = join(home, 'linked drafts'), missing = join(home, 'disconnected');
  symlinkSync(fallback, link);
  symlinkSync(join(home, 'missing volume'), missing);
  const chosen = path => draftsRoot('jianying', { home, read: () => `[General]\ncurrentCustomDraftPath=${path}\n` });
  assert.equal(chosen(link), link);
  assert.equal(chosen(file), fallback);
  assert.equal(chosen(missing), fallback);
});

test('Windows drafts use a directory when a file replaces the configured location', t => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-drafts-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const taken = join(home, '原草稿位置').replaceAll('\\', '/');
  writeFileSync(taken, 'unrelated file');
  for (const [app, folder] of [['jianying', 'JianyingPro'], ['capcut', 'CapCut']]) {
    const where = { platform: 'win32', home, localAppData: home, read: () => 'currentCustomDraftPath=' + taken };
    const fallback = join(home, folder, 'User Data', 'Projects', 'com.lveditor.draft');
    assert.equal(draftsRoot(app, where), null);
    mkdirSync(fallback, { recursive: true });
    assert.equal(draftsRoot(app, where), fallback);
  }
});

test('a draft says which app wrote it: 剪映 or CapCut', () => {
  const jy = jianyingDraft(plan(), { name: 'Film', folder: '/d/Film', root: '/d' }).info;
  const cc = jianyingDraft(plan(), { app: 'capcut', name: 'Film', folder: '/d/Film', root: '/d' }).info;
  assert.equal(jy.platform.app_source, 'lv');
  assert.equal(cc.platform.app_source, 'cc');
  assert.deepEqual(cc.last_modified_platform, cc.platform);
});

test('each file is in the draft\'s media library, once, and each material names its entry', () => {
  const { info, meta } = jianyingDraft(plan(), { name: 'Film', folder: '/d/Film', root: '/d' });
  const library = meta.draft_materials.find((g) => g.type === 0).value;
  const files = [...info.materials.videos, ...info.materials.audios];
  assert.equal(library.length, new Set(files.map((m) => m.path)).size, 'one entry a file');
  for (const m of files) {
    const entry = library.find((e) => e.id === m.local_material_id);
    assert.ok(entry, `${m.path} is in the library`);
    assert.equal(entry.file_Path, m.path);
  }
  const kinds = Object.fromEntries(library.map((e) => [e.file_Path.split(/[\\/]/).pop(), e.metetype]));
  assert.equal(kinds['bed fade.wav'], 'music', 'the bed, its fade its own part');
  assert.equal(kinds['b.png'], 'photo');
  assert.equal(Object.values(kinds).filter((k) => k === 'video').length, 2, 'the page rendered and the footage');
  const shot = library.find((e) => e.file_Path.endsWith('a.mp4'));
  assert.deepEqual([shot.width, shot.height, shot.duration], [960, 540, 10_000_000]);
});

test('linked local videos remain identifiable by their library entry after relinking in 剪映', () => {
  const pictures = ['/p/甲/同名.mov', '/p/乙/同名.mov', '/p/photo.png'].map((path, index) => ({
    id: String(index), path, src: path, kind: index === 2 ? 'still' : 'video',
    at: index, end: index + 1, from: 0, speed: 1, track: 0, hidden: false, facts,
  }));
  const folder = '/drafts/Film';
  for (const media of ['copy', 'link']) {
    const timeline = planNleTimeline({ stage: { w: 960, h: 540 }, duration: 3, pictures, sounds: [] },
      { title: 'Film', fps: 30, audio: 'clips', media, mediaDir: join(folder, 'media') });
    for (const app of /** @type {const} */ (['jianying', 'capcut'])) {
      const { info, meta } = jianyingDraft(timeline, { name: 'Film', folder, root: '/drafts', app });
      const materials = info.materials.videos;
      const library = meta.draft_materials.find((group) => group.type === 0).value;
      assert.equal(new Set(materials.map((m) => m.local_material_id)).size, 3);
      assert.deepEqual(info.tracks[0].segments.map((s) => s.material_id), materials.map((m) => m.id));
      for (const m of materials) {
        assert.ok(library.some((e) => e.id === m.local_material_id));
        const linkedVideo = app === 'jianying' && media === 'link' && m.type === 'video';
        assert.equal(m.material_id, linkedVideo ? '' : m.id);
      }
    }
  }
});

test('subtitles in the language shown: a translation picked is its own, Latin words without one are English, none no task', () => {
  const cue = [{ text: 'Hola a todos', startMs: 0, durMs: 1000 }];
  const lang = (/** @type {any} */ o) => jianyingDraft(plan(), { name: 'Film', folder: '/d/Film', root: '/d', cues: cue, ...o }).info.config.subtitle_taskinfo[0]?.language;
  assert.equal(lang({ language: 'es' }), 'es-ES');
  assert.equal(lang({ language: 'zh-Hant' }), 'zh-TW');
  assert.equal(lang({}), 'en-US');
  assert.deepEqual(jianyingDraft(plan(), { name: 'Film', folder: '/d/Film', root: '/d' }).info.config.subtitle_taskinfo, []);
});

test('lines of words: the app\'s own text, layered among the pictures as in the film, with keyframes from the clip\'s start', () => {
  /* the film's first track (on top) is a line of words; under it the page; the footage under both */
  const texts = [
    { track: 0, start: 15, end: 45, visible: true, words: '你好\nworld',
      look: { css: { 'font-family': 'Douyin Sans', 'font-size': '108px', 'font-weight': '400', color: 'rgb(245, 168, 28)', 'letter-spacing': '0.05',
        'text-align': 'center', '-webkit-text-stroke-width': '0.04', '-webkit-text-stroke-color': 'rgb(107, 51, 0)' } },
      font: { name: 'Douyin Sans', path: '/drafts/Film/media/fonts/Douyin.ttf' },
      shadow: { alpha: 0.18, content: { solid: { color: [0.42, 0.2, 0] } }, distance: 5, diffuse: 0, angle: -90 },
      place: { x: 0, y: 0.5, scale: 0.9, rotation: -2, alpha: 0 },
      keys: [{ property: /** @type {const} */ ('KFTypeAlpha'), points: [[0, 0], [3, 1]] }] },
    { track: 0, start: 50, end: 60, visible: false, words: 'hidden', look: { css: { 'font-size': '54px' } }, shadow: null,
      place: { x: 0, y: 0, scale: 1, rotation: 0, alpha: 1 }, keys: [] },
  ];
  const plan = planNleTimeline({
    stage: { w: 1080, h: 1920 }, duration: 2,
    pictures: [
      { id: 'card', kind: 'page', src: 'card.html', path: '/p/card.html', at: 0, end: 2, from: 0, speed: 1, track: 1, hidden: false, facts: null },
      { id: 'shot', kind: 'video', src: 'a.mp4', path: '/p/a.mp4', at: 0, end: 2, from: 0, speed: 1, track: 2, hidden: false, facts: { ...facts, w: 1080, h: 1920 } },
    ],
    sounds: [],
  }, { title: 'Film', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/drafts/Film/media', editable: true });
  const { info } = jianyingDraft(plan, { name: 'Film', folder: '/drafts/Film', root: '/drafts', texts });
  assert.deepEqual(info.tracks.map((t) => t.type), ['video', 'video', 'text'], 'the footage, the page over it, the words over both');
  assert.deepEqual(info.tracks.map((t) => t.segments[0].render_index), [0, 1, 2]);
  const [shown, hidden] = info.tracks[2].segments;
  assert.deepEqual(shown.target_timerange, { start: 500_000, duration: 1_000_000 });
  assert.equal(shown.source_timerange, null);
  assert.equal(hidden.visible, false, 'a hidden line comes hidden');
  assert.deepEqual(shown.clip, { alpha: 0, flip: { horizontal: false, vertical: false }, rotation: -2, scale: { x: 0.9, y: 0.9 }, transform: { x: 0, y: 0.5 } });
  assert.deepEqual(shown.common_keyframes.map((k) => [k.property_type, k.keyframe_list.map((p) => [p.time_offset, p.values])]),
    [['KFTypeAlpha', [[0, [0]], [100_000, [1]]]]], 'microseconds from the clip\'s start');
  const material = info.materials.texts.find((m) => m.id === shown.material_id);
  assert.equal(material.type, 'text');
  assert.equal(material.check_flag, 7 | 8 | 32, 'a fill, an edge, a shadow');
  assert.equal(material.font_path, '/drafts/Film/media/fonts/Douyin.ttf');
  assert.equal(material.letter_spacing, 0.05);
  assert.deepEqual([material.fixed_width, material.fixed_height, material.inner_padding, material.sub_template_id], [-1, -1, -1, -1],
    'no box of a set size: left out, the editor reads one 0 wide and 0 high');
  const content = JSON.parse(material.content);
  assert.equal(content.text, '你好\nworld');
  const [style] = content.styles;
  assert.deepEqual(style.range, [0, 8]);
  assert.equal(style.size, 17.3, '108 px on a 1080-wide picture: a tenth of its width');
  assert.equal(style.bold, false);
  assert.deepEqual(style.font, { id: '', path: '/drafts/Film/media/fonts/Douyin.ttf' });
  assert.deepEqual(style.strokes, [{ width: 0.04, content: { render_type: 'solid', solid: { alpha: 1, color: [107 / 255, 51 / 255, 0] } } }]);
  assert.deepEqual(style.shadows, [texts[0].shadow]);
  assert.deepEqual(style.fill.content.solid, { alpha: 1, color: [245 / 255, 168 / 255, 28 / 255] });
});

test('a sound\'s volume over its time is 剪映\'s own volume keyframes, linear, on its file\'s clock; its fades stay 剪映\'s fades', () => {
  const timeline = plan({ editable: true, bedLevels: [[1, 1], [2, 0.25], [4, 0.25], [5, 1]], shotLevels: [[0, 1], [2, 0]] });
  for (const app of ['jianying', 'capcut']) {
    const { info } = jianyingDraft(timeline, { app, name: 'Film', folder: '/d/Film', root: '/d' });
    const bed = info.tracks.find((t) => t.type === 'audio').segments[0];
    assert.equal(bed.volume, 0.8, 'its own level');
    const keys = bed.common_keyframes.find((k) => k.property_type === 'KFTypeVolume');
    assert.ok(keys, `${app}: volume keyframes`);
    const at = (/** @type {number} */ us) => keys.keyframe_list.find((k) => k.time_offset === us)?.values[0];
    assert.equal(at(0), 0.8);
    assert.equal(at(1_000_000), 0.8);
    assert.equal(at(2_000_000), 0.2);
    assert.equal(at(4_000_000), 0.2);
    assert.equal(at(5_000_000), 0.8);
    assert.ok(keys.keyframe_list.every((k) => k.curveType === 'Line'));
    const fade = info.materials.audio_fades.find((f) => bed.extra_material_refs.includes(f.id));
    assert.equal(fade.fade_in_duration, 1_000_000, 'its fade in still 剪映\'s fade');
    /* footage's own sound, on its video segment: its keyframes there, on its file's clock (the shot starts 2 s in) */
    const shot = info.tracks[0].segments[0];
    const own = shot.common_keyframes.find((k) => k.property_type === 'KFTypeVolume');
    assert.equal(shot.source_timerange.start, 2_000_000);
    assert.equal(own.keyframe_list.find((k) => k.time_offset === 2_000_000)?.values[0], 0.5, 'where the shot starts in its file');
    assert.equal(own.keyframe_list.at(-1).values[0], 0, 'silent from 2 s into it on');
  }
  const plain = jianyingDraft(plan({ editable: true }), { name: 'Film', folder: '/d/Film', root: '/d' }).info;
  assert.ok(plain.tracks.flatMap((t) => t.segments).every((s) => !s.common_keyframes.some((k) => k.property_type === 'KFTypeVolume')), 'none without points');
});

test('剪映 reads a clip\'s keyframes on its file\'s clock: from the file\'s first frame, at the clip\'s speed', () => {
  /* measured in 剪映 11.9.3 (2026-12-04): a sound 1 s into its file faded by keyframes written from the clip's start
     stayed level (they fell before it); written on the file's clock, it faded across the clip, as did pictures moved
     so at 1×, 2× and 0.5× */
  const rate = nleRate(30);
  const file = { id: 'tone', name: 'tone.wav', path: '/d/Film/media/tone.wav', job: /** @type {const} */ ({ kind: 'copy', from: '/p/tone.wav' }),
    durationFrames: 180, audio: { channels: 2, sampleRate: 48_000 } };
  const clip = (/** @type {string} */ id, /** @type {number} */ start, /** @type {number} */ from, /** @type {number} */ speed) => ({
    id, name: id, fileId: 'tone', start, end: start + 30, in: from, out: from + 30 * speed, enabled: true, ...(speed !== 1 ? { speed } : {}),
    volumeKeys: [{ when: 0, value: 0 }, { when: 15, value: 0.5 }, { when: 30, value: 1 }] });
  const { info } = jianyingDraft({ name: 'Film', rate, width: 1920, height: 1080, durationFrames: 90, video: [], files: [file],
    audio: [{ name: 'Sound', enabled: true, clips: [clip('level', 0, 30, 1), clip('fast', 30, 30, 2), clip('slow', 60, 30, 0.5)] }] },
  { name: 'Film', folder: '/d/Film', root: '/d' });
  const times = info.tracks[0].segments.map((/** @type {any} */ s) => [s.source_timerange.start,
    s.common_keyframes.find((/** @type {any} */ k) => k.property_type === 'KFTypeVolume').keyframe_list.map((/** @type {any} */ k) => k.time_offset)]);
  assert.deepEqual(times, [
    [1_000_000, [1_000_000, 1_500_000, 2_000_000]],
    [1_000_000, [1_000_000, 2_000_000, 3_000_000]],
    [1_000_000, [1_000_000, 1_250_000, 1_500_000]],
  ]);
});

test('the sound as clips or as stems: each sound where it is, the footage\'s in its video; or one mixed file of each kind from start to end, the videos silent', () => {
  const vo = { duration: 2, hasVideo: false, hasAudio: true, channels: 1, sampleRate: 48000 };
  const film = { stage: { w: 1920, h: 1080 }, duration: 6,
    pictures: [{ id: 'shot', kind: 'video', src: 'a.mp4', path: '/p/a.mp4', at: 0, end: 4, from: 2, speed: 1, track: 0, hidden: false, facts }],
    sounds: [
      { id: 'shot', src: 'a.mp4', path: '/p/a.mp4', at: 0, from: 2, to: 6, speed: 1, volume: 0.5, enabled: true, role: 'footage', picture: 'shot', track: 0, facts },
      { id: 'vo', src: 'vo.wav', path: '/p/vo.wav', at: 1, from: 0, to: 2, speed: 1, volume: 1, enabled: true, role: 'voice', track: 1, facts: vo },
      { id: 'bed', src: 'assets/audio/music/bed.wav', path: '/p/bed.wav', at: 0, from: 0, to: 6, speed: 1, volume: 0.8, enabled: true, role: 'music', track: 2, facts: sound },
    ] };
  /* as exports.mjs plans a draft's timeline */
  const draft = (/** @type {'clips' | 'stems'} */ audio) => {
    const { info } = jianyingDraft(planNleTimeline(film, { title: 'Film', fps: 30, audio, media: 'copy', mediaDir: '/drafts/Film/media',
      stems: ['voice', 'music', 'footage'], audioTracks: 'source', editable: true, embeddedAudio: true, footage: 'auto' }), { name: 'Film', folder: '/drafts/Film', root: '/drafts' });
    const file = new Map([...info.materials.videos, ...info.materials.audios].map((m) => [m.id, m.path.split('/').pop()]));
    return info.tracks.map((t) => [t.type, t.name, t.segments.map((s) => [file.get(s.material_id), s.volume, s.target_timerange.start / 1e6, s.target_timerange.duration / 1e6])]);
  };
  assert.deepEqual(draft('clips'), [
    ['video', 'Track 1', [['a.mp4', 0.5, 0, 4]]],
    ['audio', 'A2', [['vo.wav', 1, 1, 2]]],
    ['audio', 'A3', [['bed.wav', 0.8, 0, 6]]],
  ]);
  assert.deepEqual(draft('stems'), [
    ['video', 'Track 1', [['a.mp4', 0, 0, 4]]],
    ['audio', 'Footage', [['Film - footage.wav', 1, 0, 6]]],
    ['audio', 'Voice', [['Film - voice.wav', 1, 0, 6]]],
    ['audio', 'Music', [['Film - music.wav', 1, 0, 6]]],
  ]);
});
