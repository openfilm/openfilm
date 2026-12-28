// node scripts/check-cut-bridge.mjs <Sync.mp4> <new project folder> [--desktop]
// By default both drafts stay in exports. --desktop publishes a new test draft to each editor's local library.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
export const run = (program, args) => execFileSync(program, ['-v', 'error', ...args],
  { windowsHide: true, timeout: 60000, maxBuffer: 128 << 20 });

export async function studio(root, libraries = {}) {
  mkdirSync(dirname(root), { recursive: true });
  mkdirSync(root);
  mkdirSync(join(root, '.openfilm'));
  const work = mkdtempSync(join(root, '.openfilm', 'check-'));
  for (const key of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE', 'SKILLS', 'OFFICIAL_SKILLS']) {
    process.env['OPENFILM_' + key] = join(work, key.toLowerCase());
  }
  delete process.env.OPENFILM_APP_LOGS;
  for (const key of ['TMP', 'TEMP', 'TMPDIR']) process.env[key] = join(work, 'tmp');
  mkdirSync(process.env.TMP);
  const { openProject } = await import('../packages/openfilm/studio/server/projects.mjs');
  const { bringIn } = await import('../packages/openfilm/studio/server/files.mjs');
  const { readProjectFilm, editProjectFilm } = await import('../plugins/film/server/film.mjs');
  const { createExports } = await import('../plugins/film/server/exports.mjs');
  const service = createExports({ drafts: id => libraries[id] ?? null });
  const project = await openProject(root);
  const folder = join(root, 'exports');
  mkdirSync(folder);
  return {
    folder, import: files => bringIn(root, 'assets', files, 'copy'),
    edit: async ops => editProjectFilm(root, (await readProjectFilm(root)).rev, ops),
    async reopen() {
      const loaded = await openProject(root, { create: false });
      assert.equal(loaded.id, project.id);
      return (await readProjectFilm(root)).value;
    },
    async deliver(ask) {
      const loaded = await openProject(root, { create: false });
      const { id } = service.start(loaded, ask, { folder });
      for (const until = Date.now() + 180000; Date.now() < until; await delay(100)) {
        const job = service.list(loaded.id).find(j => j.id === id);
        if (['done', 'failed', 'cancelled'].includes(job.status)) {
          assert.equal(job.status, 'done', job.error || 'OpenFilm export failed');
          return job.out;
        }
      }
      throw new Error('OpenFilm export timed out');
    },
    close: () => service.stopAll(),
  };
}

const spans = [[0, 51, 69], [18, 3, 21], [36, 27, 45]];

async function checkDraft(output, format, name, folder, sha256) {
  const { draftFile, JIANYING_DRAFT_PATH } = await import('../plugins/film/server/jianying.mjs');
  const dir = join(folder, name);
  assert.equal(output, join(dir, draftFile()));
  const draft = JSON.parse(readFileSync(output, 'utf8'));
  const meta = JSON.parse(readFileSync(join(dir, 'draft_meta_info.json'), 'utf8'));
  assert.equal(draft.platform.app_source, format === 'jianying' ? 'lv' : 'cc');
  assert.deepEqual([meta.draft_id, meta.draft_name, meta.draft_fold_path, meta.draft_root_path], [draft.id, name, dir, folder]);
  assert.deepEqual([draft.canvas_config.width, draft.canvas_config.height, draft.fps, draft.duration, meta.tm_duration],
    [1920, 1080, 24, 2250000, 2250000]);
  assert.deepEqual(draft.tracks.map(t => [t.type, t.attribute, t.segments.length]), [['video', 0, 3]]);
  const [video] = draft.materials.videos;
  assert.equal(draft.materials.videos.length, 1);
  const entry = meta.draft_materials.find(m => m.type === 0).value.find(v => v.id === video.local_material_id);
  const media = join(dir, 'media', video.material_name);
  assert.equal(video.path, format === 'jianying' ? JIANYING_DRAFT_PATH + '/media/' + video.material_name : media);
  assert.equal(resolve(dir, entry.file_Path), media);
  assert.equal(hash(media), sha256);
  const clips = draft.tracks[0].segments.map(s => {
    assert.deepEqual([s.material_id, s.speed, s.volume], [video.id, 1, 1]);
    const src = s.source_timerange, dst = s.target_timerange;
    assert.equal(src.duration, dst.duration);
    return [dst.start, src.start, src.start + src.duration].map(us => us * 24 / 1000000);
  });
  assert.deepEqual(clips, spans);
  return { name, id: draft.id, dir, output, media, materialPath: video.path, clips };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { desktop: { type: 'boolean' } } });
  assert.equal(positionals.length, 2, 'Usage: node scripts/check-cut-bridge.mjs <Sync.mp4> <new project folder> [--desktop]');
  const input = realpathSync.native(positionals[0]), root = resolve(positionals[1]);
  assert.ok(statSync(input).isFile() && /\.mp4$/i.test(input));
  const { streams } = JSON.parse(run('ffprobe', ['-show_streams', '-of', 'json', input]));
  const video = streams.find(s => s.codec_type === 'video'), audio = streams.find(s => s.codec_type === 'audio');
  assert.deepEqual([video.width, video.height, video.avg_frame_rate, Number(video.duration)], [1920, 1080, '24/1', 3]);
  assert.deepEqual([audio.codec_name, audio.sample_rate, audio.channels], ['aac', '48000', 2]);
  const report = { input, sha256: hash(input), root, drafts: {}, passed: false };
  const libraries = {};
  if (values.desktop) {
    assert.equal(process.platform, 'win32');
    const { draftsRoot } = await import('../plugins/film/server/jianying.mjs');
    for (const id of ['jianying', 'capcut']) {
      const dir = draftsRoot(id, { home: homedir(), localAppData: process.env.LOCALAPPDATA });
      assert.ok(dir, 'No local draft folder for ' + id);
      libraries[id] = realpathSync.native(dir);
    }
    assert.notEqual(libraries.jianying.toLowerCase(), libraries.capcut.toLowerCase(), 'Use separate editor libraries');
  }
  const app = await studio(root, libraries);
  try {
    const [src] = await app.import([input]);
    await app.edit([{ op: 'stage', w: 1920, h: 1080 }, { op: 'insert', clip: { id: 'A', src, time: [0, 3] } }]);
    await app.edit([
      { op: 'split', clip: 'A', at: 1, time: [0, 1], restTime: [1, 3], restId: 'B' },
      { op: 'split', clip: 'B', at: 2, time: [1, 2], restTime: [2, 3], restId: 'C' },
    ]);
    await app.edit([
      ...[...'ABC'].map((clip, i) => ({ op: 'set', clip, field: 'time', value: [i + 3 / 24, i + 1 - 3 / 24] })),
      ...[...'CAB'].map((clip, i) => ({ op: 'move', clip, at: i * 18 / 24 })),
    ]);
    const film = await app.reopen();
    report.clips = film.tracks[0].clips.map(c => [c.id, c.src, ...[c.at ?? 0, ...c.time].map(s => s * 24)]);
    assert.deepEqual(report.clips, spans.map((span, i) => ['CAB'[i], src, ...span]));
    const suffix = randomBytes(3).toString('hex');
    for (const [format, prefix] of [['jianying', 'JY'], ['capcut', 'CC']]) {
      const name = (values.desktop ? 'OF' : '') + prefix + suffix;
      const folder = libraries[format] ?? app.folder;
      assert.ok(!existsSync(join(folder, name)));
      const output = await app.deliver({ name, kind: 'nle', format, fps: 24, media: 'copy',
        footage: 'source', audio: 'clips', subtitles: false });
      report.drafts[format] = await checkDraft(output, format, name, folder, report.sha256);
      console.log(format, output);
    }
    assert.notEqual(report.drafts.jianying.id, report.drafts.capcut.id);
    assert.equal(hash(join(root, src)), report.sha256);
    assert.equal(hash(input), report.sha256);
    report.passed = true;
  } catch (error) {
    report.error = error.message;
    throw error;
  } finally {
    await app.close();
    writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  }
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
