import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { filmHtml } from '../lib/film-doc.mjs';
import { trackIdFor } from '../lib/track-cutout.mjs';
import { totalFrames } from '../lib/vision-track.mjs';
import { createExports } from './exports.mjs';
import { JIANYING_DRAFT_PATH } from './jianying.mjs';

const encoders = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout?.split(/\s+/) ?? [];
const missing = ['libx264', 'png'].find(name => !encoders.includes(name));
const ff = (args, input) => execFileSync('ffmpeg', ['-v', 'error', ...args], { input, windowsHide: true, timeout: 15_000 });

// An opaque top and bottom keep the transparent middle inside the draft's cropped layer.
async function trackedFilm(root) {
  const spec = { src: 'assets/white shot.mp4', from: 0, to: 0.25, fps: 24, keys: [{ frame: 0, box: [0, 0, 1, 1] }] };
  await mkdir(join(root, 'assets'), { recursive: true });
  await mkdir(join(root, 'cutouts'));
  const file = join(root, spec.src);
  ff(['-f', 'lavfi', '-i', `color=white:s=160x90:r=${spec.fps}:d=${spec.to}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
  const id = trackIdFor(spec, await stat(file, { bigint: true }));
  const rgba = Buffer.alloc(512 * 512 * 4, 255);
  rgba.fill(0, rgba.length / 4, rgba.length * 3 / 4);
  const png = ff(['-f', 'rawvideo', '-s', '512x512', '-pix_fmt', 'rgba', '-i', '-', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', '-'], rgba);
  const json = Buffer.from(JSON.stringify(spec)), count = totalFrames(spec);
  const header = Buffer.alloc(12 + json.length + count * 8);
  header.write('OFM1');
  header.writeUInt32LE(json.length, 4);
  header.writeUInt32LE(count, 8);
  json.copy(header, 12);
  for (let i = 0; i < count; i++) {
    header.writeUInt32LE(header.length + i * png.length, 12 + json.length + i * 8);
    header.writeUInt32LE(png.length, 16 + json.length + i * 8);
  }
  await writeFile(join(root, 'cutouts', id + '.ofmask'), Buffer.concat([header, ...Array(count).fill(png)]));
  const style = `--of-cutout: 1; --of-cutout-mode: 5; --of-cutout-track: ${id}`;
  const edit = src => writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'subject', src, time: [0, spec.to], style }] },
  ] }));
  await edit(spec.src);
  return { file, edit };
}

test('tracked cutouts render in the original film and in temporary export films',
  { skip: missing && `no FFmpeg with ${missing}`, timeout: 120_000 }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'of-draft-cutout-'));
    const env = { OPENFILM_HOME: join(dir, 'home'), OPENFILM_SHARED_HOME: join(dir, 'shared'),
      OPENFILM_LIBRARY: join(dir, 'library'), OPENFILM_EXPORTS: join(dir, 'exports'), OPENFILM_STUDIO_PORT: '0' };
    const saved = Object.keys(env).map(key => [key, process.env[key]]);
    Object.assign(process.env, env);
    t.after(async () => {
      for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    });
    const root = join(dir, 'project');
    const { file, edit } = await trackedFilm(root);
    async function exported(ask) {
      const state = await new Promise(resolve => {
        const queue = createExports({ drafts: () => null, onChange: job => {
          if (['done', 'failed', 'cancelled'].includes(job.status)) resolve(job);
        } });
        const job = queue.start({ id: 'p', name: 'Tracked', path: root }, { fps: 24, ...ask });
        t.signal.addEventListener('abort', () => queue.cancel(job.id), { once: true });
      });
      if (state.status !== 'done') throw new Error(state.error ?? state.status);
      return state.out;
    }
    function samples(file) {
      const rgba = ff(['-i', file, '-frames:v', '1', '-vf', 'scale=2:4:flags=neighbor,format=rgba', '-f', 'rawvideo', '-']);
      return { top: rgba.subarray(0, 4), middle: rgba.subarray(8, 12) };
    }
    const video = { kind: 'video', codec: 'h264', audio: false, hardware: false };
    for (const clip of [undefined, 'subject']) await t.test(clip ? 'single clip' : 'whole film', async () => {
      const { top, middle } = samples(await exported({ ...video, clip }));
      assert.ok(top[0] > 220 && middle[0] < 30, 'white subject above a black gap');
    });
    await t.test('Jianying draft', async () => {
      const path = await exported({ kind: 'nle', format: 'jianying', subtitles: false });
      const draft = JSON.parse(await readFile(path, 'utf8'));
      const [segment] = draft.tracks.find(track => track.type === 'video').segments;
      const layer = draft.materials.videos.find(m => m.id === segment.material_id);
      const { top, middle } = samples(layer.path.replace(JIANYING_DRAFT_PATH, dirname(path)));
      assert.equal(top[3], 255);
      assert.equal(middle[3], 0, 'the masked area is transparent');
    });
    await t.test('a different video with the same filename cannot reuse the mask', async () => {
      const other = 'white shot.mp4';
      await copyFile(file, join(root, other));
      await edit(other);
      await assert.rejects(exported({ ...video, clip: 'subject' }), /belongs to another video/);
    });
  });
