import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createExports } from './exports.mjs';
import { draftFile } from './jianying.mjs';
import { filmHtml } from '../lib/film-doc.mjs';
import { parseFilmSubtitleStyle } from './film-subtitle.mjs';

/* An editing project of several of a project's timelines, exported for real: the main one, a copy of it (its title
   drawn once for both), a tall one, and a timeline the main one plays as a clip (a nested sequence in the XML and a
   compound clip in FCPXML, drawn with its sound in a draft). */

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 300_000 };
const CUES = [{ startMs: 0, durMs: 900, text: 'Hello there' }];
const subtitles = async () => ({ cues: CUES, style: { ...parseFilmSubtitleStyle(null), on: false } });

let scratch, root;
const timelines = () => [
  { id: 'main', path: root, folder: '', name: 'Main' },
  { id: 'intro', path: join(root, 'timelines', 'Intro'), folder: 'timelines/Intro', name: 'Intro' },
  { id: 'copy', path: join(root, 'timelines', 'Copy'), folder: 'timelines/Copy', name: 'Copy' },
  { id: 'tall', path: join(root, 'timelines', 'Tall'), folder: 'timelines/Tall', name: 'Tall' },
];
const until = (exports, id) => new Promise((resolve) => {
  const tick = () => {
    const job = exports.list('main').find((j) => j.id === id);
    if (['done', 'failed', 'cancelled'].includes(job?.status)) resolve(job); else setTimeout(tick, 50);
  };
  tick();
});
/** Every chosen timeline but the one only played, in one export. */
async function exportAll(ask, drafts = null, opts = {}) {
  const exports = createExports({ captions: subtitles, drafts: () => drafts, ...opts });
  const [job] = exports.startAll({ id: 'main', name: 'Main', path: root }, { jobs: [{ ...ask, timelines: ['main', 'copy', 'tall'] }] },
    { timelines: timelines(), name: 'Whole' });
  const done = await until(exports, job.id);
  assert.equal(done.status, 'done', done.error);
  return done;
}

before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'of-export-timelines-'));
  process.env.OPENFILM_EXPORTS = join(scratch, 'Exports');
  process.env.OPENFILM_HOME = join(scratch, 'home');
  root = join(scratch, 'Whole');
  for (const at of ['', 'timelines/Intro', 'timelines/Copy', 'timelines/Tall']) {
    mkdirSync(join(root, at, '.openfilm'), { recursive: true });
    writeFileSync(join(root, at, '.openfilm', 'id'), `${at || 'main'}\n`);
  }
  mkdirSync(join(root, 'assets'), { recursive: true });
  if (hasFfmpeg) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
      '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'assets', 'shot.mp4')]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1', join(root, 'assets', 'tone.wav')]);
  }
  writeFileSync(join(root, 'title.html'), `<!doctype html><body style="margin:0"><div id="t" style="position:absolute;top:40px;font:40px sans-serif;color:#fff">Hi</div>
<script>window.film={duration:1,width:320,height:180,frame(t){document.getElementById('t').style.left=(t*100)+'px'}}</script></body>`);
  const film = (at, stage, tracks) => writeFileSync(join(root, at, 'film.html'), filmHtml({ stage, tracks }));
  const wide = { w: 320, h: 180 };
  film('', wide, [
    { clips: [{ src: 'assets/shot.mp4', id: 'shot', time: [0, 1] }, { src: 'timelines/Intro/film.html', id: 'intro', at: 1, time: [0, 1] }] },
    { clips: [{ src: 'title.html', id: 'title', at: 0.5, time: [0, 1] }] },
  ]);
  film('timelines/Intro', wide, [
    { clips: [{ src: '../../assets/shot.mp4', id: 'inner', time: [1, 2] }] },
    { clips: [{ src: '../../assets/tone.wav', id: 'tone', time: [0, 1] }] },
  ]);
  film('timelines/Copy', wide, [
    { clips: [{ src: '../../assets/shot.mp4', id: 'shot', time: [0, 1] }] },
    { clips: [{ src: '../../title.html', id: 'title', at: 0.2, time: [0, 1] }] },
  ]);
  film('timelines/Tall', { w: 180, h: 320 }, [
    { clips: [{ src: '../../assets/shot.mp4', id: 'shot', time: [0.5, 2] }] },
  ]);
});

test('several timelines as one XML project: a sequence each, the one played a nested sequence, media once', ffmpeg, async () => {
  const done = await exportAll({ kind: 'nle', format: 'xml', fps: 25 });
  const folder = dirname(done.out);
  assert.match(done.out, /Whole\.xml$/);
  const media = readdirSync(join(folder, 'media')).sort();
  assert.deepEqual(media.filter((n) => n.startsWith('shot')), ['shot.mp4'], 'the footage every timeline plays, once');
  assert.deepEqual(media.filter((n) => n.startsWith('title')), ['title.mov'], 'the title the main one and its copy draw alike, drawn once');
  assert.ok(media.includes('tone.wav'), 'the played timeline\'s own sound');
  assert.ok(!media.some((n) => /intro/i.test(n)), 'the played timeline is not drawn');
  const xml = readFileSync(done.out, 'utf8');
  const sequences = [...xml.matchAll(/<sequence id="(sequence-\d)"[^/>]*>\s*<name>([^<]+)<\/name>/g)].map((m) => [m[1], m[2]]);
  assert.equal(sequences.length, 4);
  const names = sequences.map(([, name]) => name);
  assert.deepEqual([...names].sort(), ['Copy', 'Intro', 'Main', 'Tall']);
  /* the project's rows: the ones asked; Intro whole inside the Main clip that plays it, as DaVinci Resolve reads one */
  const rows = [...xml.matchAll(/^ {6}<sequence id="sequence-\d"[^>]*>\s*<name>([^<]+)<\/name>[\s\S]*?^ {6}<\/sequence>/gm)];
  assert.deepEqual(rows.map((m) => m[1]), ['Main', 'Copy', 'Tall']);
  const mainRow = rows[0][0];
  const inner = mainRow.match(/<sequence id="sequence-\d"[^/>]*>\s*<name>Intro<\/name>[\s\S]*?\n( *)<\/sequence>/);
  assert.ok(inner, 'Intro written in Main');
  /* its sound heard on Main itself (Resolve drops a nested sequence's audio clips) */
  const toneFile = xml.match(/<file id="(file-\d+)">\s*(?:<[^>]+>[^<]*<\/[^>]+>\s*)*?<name>tone\.wav<\/name>/)?.[1];
  assert.ok(toneFile, 'tone.wav written');
  assert.ok(mainRow.replace(inner[0], '').includes(`<file id="${toneFile}"/>`), 'tone.wav heard on Main, outside Intro');
  assert.doesNotMatch(mainRow, /<sequence id="sequence-\d"\/>/, 'no audio clip of the nested sequence');
  assert.equal(xml.match(/<pathurl>[^<]*shot\.mp4<\/pathurl>/g)?.length, 1);
  assert.doesNotMatch(xml, /film\.html/);
  assert.match(xml, /<project>\s*<name>Whole<\/name>/);
  /* each chosen timeline's subtitles beside it, none for the one only played */
  const srts = readdirSync(folder).filter((n) => n.endsWith('.srt')).sort();
  assert.deepEqual(srts, ['Whole - Copy.srt', 'Whole - Main.srt', 'Whole - Tall.srt']);
  for (const at of ['', 'timelines/Intro', 'timelines/Copy', 'timelines/Tall']) {
    const left = join(root, at, '.openfilm', 'cache', 'export');
    assert.ok(!existsSync(left) || readdirSync(left).length === 0, `nothing left behind in ${at || 'the main one'}`);
  }
});

test('several timelines as one FCPXML event: a project each, the one played a compound clip', ffmpeg, async () => {
  const done = await exportAll({ kind: 'nle', format: 'fcpxml', fps: 25 });
  const xml = readFileSync(done.out, 'utf8');
  assert.match(xml, /<event name="Whole">/);
  assert.deepEqual([...xml.matchAll(/<project name="([^"]+)">/g)].map((m) => m[1]).sort(), ['Copy', 'Main', 'Tall']);
  const compound = xml.match(/<media id="(media-\d)" name="Intro">/);
  assert.ok(compound, 'Intro is a compound clip');
  assert.match(xml, new RegExp(`<ref-clip ref="${compound[1]}" name="intro"`));
  assert.equal(xml.match(/<asset id="[^"]+" name="shot\.mp4"/g)?.length, 1);
});

for (const format of ['xml', 'fcpxml']) {
  test(`${format}: timelines whose names give the same filename keep both subtitle files`, ffmpeg, async () => {
    const cuts = ['Cut: A', 'Cut / A'].map((name, i) => {
      const id = `cut-${i}`, folder = `timelines/${id}`, path = join(root, folder);
      mkdirSync(path, { recursive: true });
      writeFileSync(join(path, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
        { clips: [{ src: '../../assets/shot.mp4', id: 'shot', time: [0, 1] }] },
        { clips: [], captions: { kind: 'captions', src: 'words.vtt' } },
      ] }));
      writeFileSync(join(path, 'words.vtt'), `WEBVTT\n\n00:00.000 --> 00:00.900\n${name}\n`);
      return { id, folder, path, name };
    });
    const exports = createExports();
    const [job] = exports.startAll(timelines()[0], { jobs: [{ kind: 'nle', format, fps: 25, timelines: cuts.map((t) => t.id) }] },
      { timelines: [...timelines(), ...cuts], name: 'Whole' });
    const done = await until(exports, job.id);
    assert.equal(done.status, 'done', done.error);
    const read = (name) => readFileSync(join(dirname(done.out), name), 'utf8');
    assert.equal(read('Whole - Cut A.srt'), '1\n00:00:00,000 --> 00:00:00,900\nCut: A\n');
    assert.equal(read('Whole - Cut A 2.srt'), '1\n00:00:00,000 --> 00:00:00,900\nCut / A\n');
  });
}

test('several timelines as one draft: each in Timelines/, listed, one media library', ffmpeg, async () => {
  const drafts = join(scratch, 'Drafts');
  mkdirSync(drafts, { recursive: true });
  const done = await exportAll({ kind: 'nle', format: 'jianying', fps: 25 }, drafts);
  const folder = dirname(done.out);
  assert.equal(dirname(folder), drafts, 'into the drafts folder given');
  const project = JSON.parse(readFileSync(join(folder, 'Timelines', 'project.json'), 'utf8'));
  assert.deepEqual(project.timelines.map((t) => t.name), ['Main', 'Copy', 'Tall']);
  assert.equal(project.main_timeline_id, project.timelines[0].id);
  const main = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  assert.equal(main.id, project.main_timeline_id);
  assert.deepEqual(readdirSync(folder).filter((n) => /^draft_(info|content)\.json$/.test(n)), [draftFile()], 'no copy for the app to leave behind');
  const infos = project.timelines.map((t) => JSON.parse(readFileSync(join(folder, 'Timelines', t.id, 'draft_info.json'), 'utf8')));
  assert.deepEqual(infos.map((i) => [i.canvas_config.width, i.canvas_config.height]), [[320, 180], [320, 180], [180, 320]]);
  const layout = JSON.parse(readFileSync(join(folder, 'timeline_layout.json'), 'utf8'));
  assert.deepEqual(layout.dockItems[0].timelineIds, project.timelines.map((t) => t.id));
  const meta = JSON.parse(readFileSync(join(folder, 'draft_meta_info.json'), 'utf8'));
  assert.equal(meta.draft_id, project.main_timeline_id);
  const library = meta.draft_materials.find((g) => g.type === 0).value;
  const paths = library.map((e) => e.file_Path);
  assert.equal(new Set(paths).size, paths.length, 'each file once in the library');
  for (const info of infos) for (const m of [...info.materials.videos, ...info.materials.audios]) {
    assert.ok(library.some((e) => e.id === m.local_material_id), `${m.material_name ?? m.name} is in the library`);
  }
  /* a draft draws the timeline played as a clip, and keeps its sound */
  const media = readdirSync(join(folder, 'media'));
  assert.ok(media.some((n) => n.startsWith('intro')), 'the Intro clip drawn');
  assert.ok(infos[0].materials.audios.some((a) => /tone/.test(a.name)), 'its sound heard in the main one');
});

test('parallel multi-timeline probing produces the same draft structure as sequential probing', ffmpeg, async () => {
  const summarize = (folder) => {
    const project = JSON.parse(readFileSync(join(folder, 'Timelines', 'project.json'), 'utf8'));
    const infos = project.timelines.map((t) => JSON.parse(readFileSync(join(folder, 'Timelines', t.id, 'draft_info.json'), 'utf8')));
    return {
      media: readdirSync(join(folder, 'media')).sort(),
      timelines: project.timelines.map((t, i) => ({
        name: t.name,
        canvas: [infos[i].canvas_config.width, infos[i].canvas_config.height],
        duration: infos[i].duration,
        videos: infos[i].materials.videos.map((v) => ({ name: v.material_name, type: v.type, duration: v.duration, w: v.width, h: v.height })),
        audios: infos[i].materials.audios.map((a) => ({ name: a.name, duration: a.duration })),
        tracks: infos[i].tracks.map((tr) => ({
          type: tr.type,
          segments: tr.segments.map((s) => ({ target: s.target_timerange, source: s.source_timerange })),
        })),
      })),
    };
  };
  const seqDir = join(scratch, 'DraftsSeq');
  const parDir = join(scratch, 'DraftsPar');
  mkdirSync(seqDir, { recursive: true });
  mkdirSync(parDir, { recursive: true });
  const seq = await exportAll({ kind: 'nle', format: 'jianying', fps: 25 }, seqDir, { probeConcurrency: 1 });
  const updates = [];
  const par = await exportAll({ kind: 'nle', format: 'jianying', fps: 25 }, parDir, {
    probeConcurrency: 4, onChange: ({ progress, phase, phaseProgress }) => updates.push({ progress, phase, phaseProgress }),
  });
  assert.ok(updates.some((u) => u.phase === 'preparing' && u.phaseProgress > 0 && u.phaseProgress < 1));
  const values = updates.map((u) => u.progress);
  assert.deepEqual(values, [...values].sort((a, b) => a - b), 'progress never goes backwards');
  assert.deepEqual(summarize(dirname(par.out)), summarize(dirname(seq.out)));
});
