import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { filmHtml } from '../lib/film-doc.mjs';
import { createExports } from './exports.mjs';
import { JIANYING_DRAFT_PATH } from './jianying.mjs';
import { planNleTimeline } from './nle.mjs';

const encoders = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout?.split(/\s+/) ?? [];
const missing = ['libvpx-vp9', 'libopus', 'libx264', 'aac'].find(name => !encoders.includes(name));

test('97 cuts share one complete draft conversion unless the editor or export asks for another format', () => {
  const stage = { w: 2560, h: 1440 };
  const facts = { ...stage, fps: 60, hasVideo: true, hasAudio: false, duration: 1200, alpha: false, draftH264: {} };
  const pictures = Array.from({ length: 97 }, (_, i) => ({ id: 'shot-' + i, kind: 'video', path: '/p/rec.mkv',
    src: 'rec.mkv', at: i, end: i + 1, from: i * 12, speed: 1, track: 0, hidden: false, facts }));
  const plan = (opts = {}) => planNleTimeline({ stage, duration: 97, pictures, sounds: [] },
    { title: 'Cuts', fps: 60, audio: 'clips', media: 'link', mediaDir: '/out/media', footage: 'auto', editable: true, ...opts });
  const { files, video } = plan();
  assert.equal(files.length, 1);
  assert.deepEqual([files[0].name, files[0].job.to, files[0].durationFrames], ['rec.mp4', 'h264', 72_000]);
  assert.equal(video[0].clips.length, 97);
  assert.ok(video[0].clips.every((clip, i) => clip.fileId === files[0].id && clip.in === i * 12 * 60));
  assert.equal(plan({ editable: false }).files[0].job.to, 'prores422hq');
  assert.equal(plan({ alpha: 'prores4444' }).files[0].job.to, 'prores422hq');
  assert.equal(plan({ footage: 'source' }).files[0].job.kind, 'link');
  assert.equal(plan({ footage: 'source', media: 'copy' }).files[0].job.kind, 'copy');
});

test('a Jianying draft shares one full-rate H.264 copy across cuts of the same VP9 recording',
  { skip: missing && `no FFmpeg with ${missing}`, timeout: 120_000 }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'of-draft-vp9-'));
    const env = { OPENFILM_HOME: join(dir, 'home'), OPENFILM_SHARED_HOME: join(dir, 'shared'),
      OPENFILM_LIBRARY: join(dir, 'library'), OPENFILM_EXPORTS: join(dir, 'exports'), OPENFILM_STUDIO_PORT: '0' };
    const saved = Object.keys(env).map(key => [key, process.env[key]]);
    Object.assign(process.env, env);
    t.after(async () => {
      for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    });
    const root = join(dir, 'film');
    await mkdir(root);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=60:d=3',
      '-f', 'lavfi', '-i', 'sine=d=3:sample_rate=48000', '-map', '0:v', '-map', '1:a', '-map', '1:a',
      '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-ac:a:1', '2', join(root, 'rec.webm')]);
    // Both in points fall between frames on the 30 fps timeline.
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
      { id: 'first', src: 'rec.webm', at: 0, time: [0.25, 0.75] },
      { id: 'second', src: 'rec.webm', at: 0.5, time: [2.05, 2.55] },
    ] }] }));

    const progress = [];
    const state = await new Promise(resolve => {
      const queue = createExports({ drafts: () => null, onChange: job => {
        if (job.phase === 'encoding') progress.push(job.progress);
        if (['done', 'failed', 'cancelled'].includes(job.status)) resolve(job);
      } });
      const job = queue.start({ id: 'p', name: 'VP9', path: root }, { kind: 'nle', format: 'jianying', fps: 30, subtitles: false });
      t.signal.addEventListener('abort', () => queue.cancel(job.id), { once: true });
    });
    assert.equal(state.status, 'done', state.error);
    const draft = JSON.parse(await readFile(state.out, 'utf8'));
    assert.equal(draft.materials.videos.length, 1);
    const [material] = draft.materials.videos;
    const file = material.path.replace(JIANYING_DRAFT_PATH, dirname(state.out));
    assert.deepEqual(await readdir(dirname(file)), ['rec.mp4']);
    const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
      'stream=codec_name,width,height,pix_fmt,avg_frame_rate,nb_frames,sample_rate,channels,duration', '-of', 'json', file], { encoding: 'utf8' }));
    const [video, ...audio] = streams;
    assert.deepEqual([video.codec_name, video.pix_fmt, video.width, video.height, video.avg_frame_rate, Number(video.nb_frames)],
      ['h264', 'yuv420p', 320, 180, '60/1', 180]);
    assert.deepEqual(audio.map(a => [a.codec_name, a.sample_rate, a.channels]), [['aac', '48000', 1], ['aac', '48000', 2]]);
    assert.ok(audio.every(a => Math.abs(Number(a.duration) - 3) < 0.05));
    const segments = draft.tracks.filter(track => track.type === 'video').flatMap(track => track.segments);
    assert.ok(segments.every(s => s.material_id === material.id && s.volume === 1));
    assert.deepEqual(segments.map(s => s.source_timerange), [
      { start: 250_000, duration: 500_000 }, { start: 2_050_000, duration: 500_000 },
    ]);
    assert.deepEqual(segments.map(s => s.target_timerange), [
      { start: 0, duration: 500_000 }, { start: 500_000, duration: 500_000 },
    ]);
    assert.equal(progress[0], 0.03);
    assert.ok(progress.some(n => n > progress[0] && n < progress.at(-1)), 'FFmpeg reports progress before the file closes');
    assert.ok(progress.every((n, i) => !i || n >= progress[i - 1]));
  });
