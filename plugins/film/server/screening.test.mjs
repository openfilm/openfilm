import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../lib/film-doc.mjs';
import { createExports } from './exports.mjs';
import { screeningRoutes } from './screening.mjs';

async function fixture(t, queue, send = assert.fail, measure = undefined) {
  const path = await mkdtemp(join(tmpdir(), 'of-screening-test-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const project = { id:'local-film', name:'A local film', path, duration:300 };
  const timeline = filmHtml({ stage:{w:1920,h:1080}, tracks:[{clips:[{id:'card',src:'title.html'}]}] });
  await writeFile(join(path, 'film.html'), timeline);
  const routes = screeningRoutes(queue, async ({ listedOnly }) => {
    assert.equal(listedOnly, true);
    return [project];
  }, async owner => { assert.equal(owner, 'account'); return send; }, measure);
  const params = { project:project.id };
  return {
    project, timeline,
    list:routes['GET /festival/screening-projects'],
    post:(res, headers = {}, search = '') => routes['POST /festival/screening-share/:project']({
      params, res, req:{ headers:{'x-openfilm-account':'account', ...headers} }, url:{ search }
    }),
    progress:() => routes['GET /festival/screening-export/:project']({ params }),
  };
}

test('only a new local render can be sent, using the selected project settings and snapshot', async t => {
  const {timeline,post,progress} = await fixture(t, {
    async temporaryVideo(project, settings, revision, signal, consume, report) {
      const ask = settings(timeline);
      assert.equal(ask.shortEdge, 720);
      assert.equal(ask.codec, 'h264');
      assert.ok(ask.bitrate > 0 && ask.bitrate === ask.maxrate && (ask.bitrate + 192_000) * 300 / 8 < 4_294_967_296);
      report(0.5);
      assert.deepEqual(await progress(), {progress:0.375});
      const file = join(project.path, 'temporary.mp4');
      await writeFile(file, 'private');
      await consume(file);
    },
  }, async (id, text, file, signal, report) => {
    assert.equal(id, 'local-film');
    assert.equal(text, timeline);
    assert.ok(file.endsWith('temporary.mp4'));
    assert.deepEqual(await progress(), {progress:0.75});
    report(0.5);
    assert.deepEqual(await progress(), {progress:0.875});
    return 'private-ref';
  });
  const res = new EventEmitter();
  await assert.rejects(post(res, {'content-length':'32'}), {status:400});
  await assert.rejects(post(res, {'transfer-encoding':'chunked'}), {status:400});
  await assert.rejects(post(res, {}, '?url=external'), {status:400});
  assert.deepEqual(await post(res), {ref:'private-ref'});
  assert.deepEqual(await progress(), {progress:0});
});

test('short and unmeasured films use a bounded mobile bitrate, and the final size is checked before upload', async t => {
  const {project,post} = await fixture(t, {
    async temporaryVideo(project, settings, revision, signal, consume) {
      const ask = settings(await readFile(join(project.path, 'film.html'), 'utf8'));
      assert.equal(ask.shortEdge, 720);
      assert.equal(ask.bitrate, 2_400_000);
      assert.equal(ask.maxrate, ask.bitrate);
      const file = join(project.path, 'temporary.mp4');
      await writeFile(file, '');
      await truncate(file, 4_294_967_297);
      await consume(file);
    },
  });
  for (const duration of [undefined, 0, 45]) {
    project.duration = duration;
    await assert.rejects(post(new EventEmitter()), { status:413, extra:{code:'too_large'} });
  }
});

test('a screening at exactly 4 GiB goes to the uploader', async t => {
  const {post} = await fixture(t, {
    async temporaryVideo(project, settings, revision, signal, consume) {
      settings(await readFile(join(project.path, 'film.html'), 'utf8'));
      const file = join(project.path, 'temporary.mp4');
      await writeFile(file, '');
      await truncate(file, 4_294_967_296);
      await consume(file);
    },
  }, async () => 'private-ref');
  assert.deepEqual(await post(new EventEmitter()), {ref:'private-ref'});
});

test('a long film Studio did not know the length of is made once more to fit, then sent', async t => {
  const rates = [];
  const {project,post} = await fixture(t, {
    async temporaryVideo(project, settings, revision, signal, consume) {
      const ask = settings(await readFile(join(project.path, 'film.html'), 'utf8'));
      rates.push(ask.bitrate);
      const file = join(project.path, 'temporary.mp4');
      await writeFile(file, 'x');
      if (rates.length === 1) await truncate(file, 4_294_967_297);
      await consume(file);
    },
  }, async () => 'private-ref', async () => 18_000);
  project.duration = undefined;
  assert.deepEqual(await post(new EventEmitter()), { ref:'private-ref' });
  assert.equal(rates.length, 2);
  assert.equal(rates[0], 2_400_000);
  assert.ok(rates[1] < rates[0]);
  assert.ok((rates[1] + 192_000) * 18_000 / 8 < 4_294_967_296);
});

const tools = ['ffmpeg', 'ffprobe'].every(tool => spawnSync(tool, ['-version']).status === 0);
test('the actual screening export has its index first, mobile H.264 pixels and AAC sound', {
  skip: !tools && 'needs ffmpeg and ffprobe', timeout: 120_000,
}, async t => {
  const queue = createExports();
  t.after(() => queue.stopAll());
  let bytes, info;
  const {project,post} = await fixture(t, queue, async (id, text, file) => {
    bytes = await readFile(file);
    info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
      'stream=codec_name,width,height,pix_fmt', '-of', 'json', file], { encoding: 'utf8' }));
    return 'private-ref';
  });
  project.duration = 1;
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '1', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-c:a', 'aac', join(project.path, 'clip.mp4')]);
  await writeFile(join(project.path, 'film.html'), filmHtml({ stage:{w:1920,h:1080},
    tracks:[{ clips:[{id:'card',src:'clip.mp4'}] }] }));
  assert.deepEqual(await post(new EventEmitter()), {ref:'private-ref'});
  const index = bytes.indexOf('moov');
  assert.ok(index > 0 && index < bytes.indexOf('mdat'));
  assert.deepEqual(info.streams.find(s => s.codec_name === 'h264'),
    { codec_name:'h264', pix_fmt:'yuv420p', width:1280, height:720 });
  assert.ok(info.streams.some(s => s.codec_name === 'aac'));
});

test('disconnecting a screening cancels the private render without adding an export to the tray', async t => {
  const entered = Promise.withResolvers();
  const queue = createExports({ onChange:assert.fail, waitForFfmpeg:signal => {
    entered.resolve(signal);
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once:true }));
  } });
  t.after(() => queue.stopAll());
  const {project,post,progress} = await fixture(t, queue);
  const res = new EventEmitter();
  const rendering = post(res);
  const signal = await entered.promise;
  await assert.rejects(post(new EventEmitter()), {status:409});
  assert.deepEqual(queue.list(project.id), []);
  res.emit('close');
  await rendering;
  assert.equal(signal.aborted, true);
  assert.deepEqual(await progress(), {progress:0});
  assert.deepEqual(queue.list(project.id), []);
});

test('a linked film file is excluded, including when replaced between list and export', {skip:process.platform === 'win32'}, async t => {
  const {project,list,post} = await fixture(t, {temporaryVideo:assert.fail});
  assert.deepEqual(await list(), { projects:[{id:project.id,name:project.name}] });
  const file = join(project.path, 'film.html');
  await rm(file);
  await symlink(import.meta.filename, file);
  assert.deepEqual(await list(), { projects:[] });
  await assert.rejects(post(new EventEmitter()), {status:404});
});
