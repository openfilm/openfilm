import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { filmHtml } from '../lib/film-doc.mjs';
import { createExports } from './exports.mjs';
import { JIANYING_DRAFT_PATH, draftFile } from './jianying.mjs';

// Exercise the real VTT reader as well as the draft writer. Background, shadow,
// cue positioning and inline markup each used to trigger a full caption movie.
const vtt = `WEBVTT

STYLE
::cue { font-size: 16px; color: #ff8000; background: #222; text-shadow: 0 2px 3px #000; }
::cue(#second) { font-weight: 700; }

first
00:00:00.081 --> 00:00:00.717 line:25% position:40% size:70% align:center
${'안녕하세요'}

second
00:00:00.717 --> 00:00:01.104
${'<b>두 번째</b> 자막'}

third
00:00:01.227 --> 00:00:01.581
${'마지막 문장'}
`;
const lines = ['안녕하세요', '두 번째 자막', '마지막 문장'];
const options = { skip: false, timeout: 90_000 };
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { options.skip = 'no ffmpeg'; }

let scratch, original, root;
const saved = new Map();
before(async () => {
  if (options.skip) return;
  scratch = await mkdtemp(join(tmpdir(), 'of-draft-subtitles-'));
  for (const name of ['OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_EXPORTS']) {
    saved.set(name, process.env[name]);
    process.env[name] = join(scratch, name);
  }
  root = join(scratch, 'Film');
  await mkdir(join(root, 'assets'), { recursive: true });
  for (const app of ['jianying', 'capcut']) await mkdir(join(scratch, app));
  original = join(root, 'assets', 'take 01.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', original]);
  await writeFile(join(root, '한국어.vtt'), vtt);
  await writeFile(join(root, 'hidden.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHidden translation\n');
  await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [], captions: { src: '한국어.vtt', srclang: 'ko' } },
    { clips: [], hidden: true, captions: { src: 'hidden.vtt' } },
    { clips: [{ id: 'take', src: 'assets/take 01.mp4', time: [0, 2] }] },
  ] }));
});
after(async () => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

async function deliver(path, name, format, options) {
  const done = await new Promise((resolve) => {
    const queue = createExports({
      drafts: (app) => join(scratch, app),
      onChange: (job) => { if (['done', 'failed', 'cancelled'].includes(job.status)) resolve(job); },
    });
    queue.start({ id: 'film', name, path }, { kind: 'nle', format, fps: 25, ...options });
  });
  assert.equal(done.status, 'done', done.error);
  const folder = dirname(done.out);
  assert.equal(await realpath(dirname(folder)), await realpath(join(scratch, format)));
  const read = async (file) => JSON.parse(await readFile(join(folder, file), 'utf8'));
  const info = await read(draftFile());
  assert.deepEqual((await readdir(folder)).filter((n) => /^draft_(info|content)\.json$/.test(n)), [draftFile()], 'no copy for the app to leave behind');
  const files = await readdir(folder, { recursive: true });
  assert.deepEqual(files.filter((f) => /\.mov$/i.test(f)), []);
  assert.equal(done.framesTotal, 0, 'styled subtitles need no browser frames');
  return { info, folder, files };
}

async function exportDraft(format, media, local = false) {
  const name = `${format} ${media}${local ? ' SRT' : ''}`;
  const { info, folder, files } = await deliver(root, name, format,
    { media, footage: 'source', ...(local ? { draftCaptions: 'srt' } : {}) });
  assert.equal(info.duration, 2_000_000);
  assert.equal(info.materials.videos.length, 1, 'only the underlying footage, no caption layer');
  const path = info.materials.videos[0].path.replace(JIANYING_DRAFT_PATH, folder);
  if (media === 'link') {
    assert.equal(await realpath(path), await realpath(original));
    assert.deepEqual(files.filter((f) => /\.mp4$/i.test(f)), []);
  } else {
    assert.equal(await realpath(dirname(path)), await realpath(join(folder, 'media')));
    assert.deepEqual(await readFile(path), await readFile(original));
  }
  return { info, folder, srts: files.filter((f) => /\.srt$/i.test(f)) };
}

for (const app of ['jianying', 'capcut']) for (const media of ['copy', 'link']) {
  test(`${app} ${media}: styled Korean VTT exports as visible, individually editable subtitles`, options, async () => {
    const { info, srts } = await exportDraft(app, media);
    assert.deepEqual(srts, []);
    const tracks = info.tracks.filter((track) => track.type === 'text');
    assert.equal(tracks.length, 1);
    const [track] = tracks;
    assert.equal(track.flag, 1);
    assert.equal(track.attribute, 0);
    assert.doesNotMatch(track.name, /backup/i);
    assert.deepEqual(track.segments.map((s) => s.target_timerange), [
      { start: 120_000, duration: 600_000 },
      { start: 720_000, duration: 400_000 },
      { start: 1_240_000, duration: 360_000 },
    ], 'the first visible frame is 120 ms because the cue starts just after the 80 ms frame');
    assert.equal(info.config.subtitle_taskinfo.length, 1);
    const [task] = info.config.subtitle_taskinfo;
    assert.equal(task.language, 'ko-KR');
    assert.equal(info.materials.texts.length, lines.length);
    assert.equal(new Set(track.segments.map((s) => s.material_id)).size, lines.length);
    for (const [i, segment] of track.segments.entries()) {
      assert.equal(segment.visible, true);
      assert.equal(segment.clip.alpha, 1);
      const { x, y } = segment.clip.transform;
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 1 && Math.abs(y) <= 1);
      const cue = info.materials.texts.find((m) => m.id === segment.material_id);
      assert.equal(cue.type, 'subtitle');
      assert.equal(cue.global_alpha, 1);
      assert.equal(cue.recognize_task_id, task.id);
      assert.equal(cue.recognize_text, lines[i]);
      const content = JSON.parse(cue.content);
      assert.equal(content.text, lines[i]);
      assert.deepEqual(content.styles[0].range, [0, [...lines[i]].length]);
      assert.deepEqual(content.styles[0].fill.content.solid, { alpha: 1, color: [1, 128 / 255, 0] });
      if (i === 1) assert.equal(content.styles[0].bold, true);
    }
  });
}

test('a subtitle-only timeline includes the last sub-frame cue for at least one frame', options, async () => {
  const path = join(scratch, 'Only subtitles');
  await mkdir(path);
  await writeFile(join(path, 'short.vtt'), 'WEBVTT\n\n00:00:00.121 --> 00:00:00.129 line:50%\n짧은 자막\n');
  await writeFile(join(path, 'film.html'), filmHtml({ stage: { w: 320, h: 180 },
    tracks: [{ clips: [], captions: { src: 'short.vtt' } }] }));
  const { info } = await deliver(path, 'Only subtitles', 'jianying', {});
  assert.deepEqual(info.materials.videos, []);
  const [segment] = info.tracks.find((track) => track.type === 'text').segments;
  assert.equal(segment.visible, true);
  assert.deepEqual(segment.target_timerange, { start: 160_000, duration: 40_000 });
  assert.equal(info.duration, 200_000);
});

test('timed words in a bottom region become one editable line per cue without a caption movie', options, async () => {
  const path = join(scratch, 'Region');
  await mkdir(path);
  await writeFile(join(path, 'words.vtt'), `WEBVTT

REGION
id:main
width:100%
lines:3
regionanchor:50%,100%
viewportanchor:50%,94%

STYLE
::cue { font: 500 4cqmin/1.45 system-ui, sans-serif; text-shadow: 0 0.05em 0.22em rgba(0,0,0,0.72); }
::cue(:past) { color: yellow; }

c1
00:00:00.689 --> 00:00:01.462 region:main align:center
${'자정'}

c2
00:00:01.462 --> 00:00:03.089 region:main align:center
${'<00:00:01.462>서울 <00:00:02.129>어느 <00:00:02.449>골목'}
`);
  await writeFile(join(path, 'film.html'), filmHtml({ stage: { w: 1080, h: 1080 },
    tracks: [{ clips: [], captions: { src: 'words.vtt', label: '字幕' } }] }));
  const { info } = await deliver(path, 'Region', 'jianying', { fps: 30 });
  assert.equal(info.tracks.length, 1);
  const [track] = info.tracks;
  assert.deepEqual([track.name, track.type, track.flag, track.attribute], ['字幕', 'text', 1, 0]);
  assert.deepEqual(track.segments.map((s) => s.target_timerange), [
    { start: 700_000, duration: 766_667 }, { start: 1_466_667, duration: 1_633_333 },
  ]);
  assert.ok(track.segments.every((s) => s.visible && s.clip.transform.y === -0.822));
  assert.deepEqual(info.materials.texts.map((m) => JSON.parse(m.content).text), ['자정', '서울 어느 골목']);
  assert.ok(info.materials.texts.every((m) => m.type === 'subtitle' && m.language === 'ko-KR'));
});

test('simultaneous Korean and Chinese subtitles remain separate and visible on a fractional frame clock', options, async () => {
  const path = join(scratch, 'Translations');
  await mkdir(path);
  const tracks = [];
  for (const [language, line] of [['ko', '안녕하세요'], ['zh', '你好']]) {
    const src = `${language}.vtt`;
    await writeFile(join(path, src), `WEBVTT\n\n00:00:00.100 --> 00:00:00.401\n${line}\n`);
    tracks.push({ clips: [], captions: { src, srclang: language } });
  }
  await writeFile(join(path, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks }));
  const { info } = await deliver(path, 'Translations', 'capcut', { fps: 29.97 });
  const captions = info.tracks.filter((track) => track.type === 'text');
  assert.equal(captions.length, 2);
  assert.deepEqual(info.materials.texts.map((m) => m.language).sort(), ['ko-KR', 'zh-CN']);
  const positions = new Set();
  for (const track of captions) {
    assert.equal(track.attribute, 0);
    assert.equal(track.segments.length, 1);
    const [segment] = track.segments;
    assert.equal(segment.visible, true);
    assert.deepEqual(segment.target_timerange, { start: 100_100, duration: 333_667 });
    positions.add(segment.clip.transform.y);
  }
  assert.equal(positions.size, 2, 'the two translations must not cover one another');
  assert.equal(info.duration, 433_767);
  const srt = await deliver(path, 'Both languages', 'jianying', { draftCaptions: 'srt' });
  const file = srt.files.find((f) => f.endsWith('.srt'));
  assert.equal(await readFile(join(srt.folder, file), 'utf8'),
    '1\n00:00:00,100 --> 00:00:00,401\n안녕하세요\n你好\n');
});

test('explicit Jianying local SRT keeps millisecond timing and adds no native or rendered subtitles', options, async () => {
  const { info, folder, srts } = await exportDraft('jianying', 'copy', true);
  assert.deepEqual(info.materials.texts, []);
  assert.deepEqual(info.config.subtitle_taskinfo, []);
  assert.ok(!info.tracks.some((track) => track.type === 'text'));
  assert.equal(srts.length, 1);
  assert.equal(await readFile(join(folder, srts[0]), 'utf8'),
    '1\n00:00:00,081 --> 00:00:00,717\n안녕하세요\n\n2\n00:00:00,717 --> 00:00:01,104\n두 번째 자막\n\n3\n00:00:01,227 --> 00:00:01,581\n마지막 문장\n');
});
