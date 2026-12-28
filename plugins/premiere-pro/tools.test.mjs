import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { planNleTimeline, nleRate, xmemlDocument, xmlEscape } from '@openfilm/film/nle';
import { inspector, runEditor } from 'openfilm/project-tools';
import { editorSpec, tools } from './tools.mjs';

const inspect = tools.find(t => t.name === 'inspect_project').run;
const check = tools.find(t => t.name === 'check_media').run;
const compare = tools.find(t => t.name === 'compare_edits').run;
async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'of-premiere-')));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return { dir, file: join(dir, '镜头 1.xml'), after: join(dir, '镜头 2.xml') };
}

test('Premiere standard installations use numeric version ordering and support per-user installs',
  { skip: process.platform !== 'win32' }, async t => {
    const { dir } = await fixture(t);
    for (const key of ['ProgramFiles', 'ProgramW6432', 'LOCALAPPDATA']) {
      const value = process.env[key];
      t.after(() => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
      process.env[key] = dir;
    }
    const folders = [join(dir, 'Adobe', 'Adobe Premiere Pro 10'), join(dir, 'Adobe', 'Adobe Premiere Pro 9'),
      join(dir, 'Programs', 'Adobe', 'Adobe Premiere 2026')];
    for (const folder of folders) await mkdir(folder, { recursive: true });
    const list = (await editorSpec.paths()).filter(file => file.startsWith(dir));
    assert.deepEqual(list, folders.flatMap(folder => ['Adobe Premiere Pro.exe', 'Adobe Premiere.exe'].map(name => join(folder, name))));
  });

test('Premiere accepts both editor names and refuses HashMismatch before any native command', async t => {
  const { dir } = await fixture(t);
  assert(editorSpec.matchesExecutable('Adobe Premiere Pro.exe'));
  assert(editorSpec.matchesExecutable('ADOBE PREMIERE.EXE'));
  assert(!editorSpec.matchesExecutable('Adobe Premiere.exe -run'));
  const app = join(dir, 'Adobe Premiere.exe');
  const previous = process.env.PREMIERE_PRO_EDITOR;
  t.after(() => {
    if (previous === undefined) delete process.env.PREMIERE_PRO_EDITOR;
    else process.env.PREMIERE_PRO_EDITOR = previous;
  });
  await writeFile(app, 'never executed');
  process.env.PREMIERE_PRO_EDITOR = app;
  const spec = { id: 'premiere-pro', ...editorSpec, report: false,
    tools: [{ name: 'test_launch', readOnly: false, inputSchema: { properties: {} },
      run() { assert.fail('The launch tool must not run.'); } }],
    paths() { assert.fail('The override must take precedence.'); },
    async inspectExecutable() {
      return { signature: { status: 'HashMismatch', publisher: 'Adobe Inc.' }, version: '26.5.2.5', trusted: false };
    },
  };
  const { call } = inspector(spec);
  const status = await call('editor_status');
  assert.equal(status.trusted, false);
  assert.equal(status.batch, null);
  if (process.platform === 'win32') {
    assert.equal(status.editor, app);
    assert.equal(status.version, '26.5.2.5');
    assert.equal(status.signature.status, 'HashMismatch');
    assert.equal(status.mode, 'untrusted_executable');
  }
  await assert.rejects(call('test_launch'), /HashMismatch|Cannot find/);
  await assert.rejects(runEditor(spec, app, { args: [] }, new AbortController().signal), /HashMismatch/);
});

test('offline exports retain write approval and serialization without resolving an editor', async () => {
  const exportTool = tools.find(tool => tool.name === 'export_timeline');
  assert.equal(exportTool.readOnly, false);
  assert.equal(exportTool.offline, true);
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const { call, tools: listed } = inspector({ id: 'premiere-pro', ...editorSpec, report: false,
    paths() { assert.fail('Offline exports do not require an installation.'); },
    tools: [{ name: 'test_export', readOnly: false, offline: true, inputSchema: { properties: {} },
      async run(_, ctx) {
        assert.deepEqual(Object.keys(ctx), ['signal']);
        await waiting;
        return true;
      } }],
  });
  assert.equal(listed.find(tool => tool.name === 'test_export').annotations.readOnlyHint, false);
  const first = call('test_export');
  await assert.rejects(call('test_export'), /already in progress/);
  release();
  assert(await first);
  assert(await call('test_export'));
});

// The same xmeml generator used by OpenFilm's editing-project export.
function timeline(dir, edit = 1, fps = 29.97) {
  const sources = ['中文 #1 & shot.mp4', 'é space.mp4'].map(src => ({
    src, path: join(dir, src),
    facts: { w: 640, h: 360, duration: 10, fps: 29.97, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000,
      timecode: { value: '01:00:00;00', rate: nleRate(29.97) } },
  }));
  const pictures = sources.map((source, i) => ({ ...source, id: 'cut' + i, kind: 'video', speed: 1, track: 0,
    hidden: false, at: i ? edit : 0, end: i ? 3 : edit, from: 1 }));
  const sounds = pictures.map((p, i) => ({ ...sources[i], id: 'audio' + i, at: p.at, picture: p.id, from: 1,
    to: 1 + p.end - p.at, speed: 1, volume: 1, enabled: true, role: 'footage' }));
  return planNleTimeline({ stage: { w: 640, h: 360 }, duration: 3, pictures, sounds },
    { title: '预演 & "剪辑"', fps, audio: 'clips', media: 'link', mediaDir: dir });
}

test('OpenFilm exports preserve fractional clocks, source timecode, stereo tracks and shared file IDs', async t => {
  const { dir, file } = await fixture(t);
  const xml = xmemlDocument(timeline(dir));
  await writeFile(file, xml);
  const data = await inspect({ file });
  assert.equal(data.format, 'xmeml');
  assert.equal(data.version, '4');
  assert.equal(data.name, '预演 & "剪辑"');
  const [seq] = data.sequences;
  assert.equal(seq.width, 640);
  assert.equal(seq.height, 360);
  assert.equal(seq.durationFrames, 90);
  assert.equal(seq.durationSeconds, 3.003);
  assert.deepEqual(seq.rate, { timebase: 30, ntsc: true, numerator: 30000, denominator: 1001, fps: 30000 / 1001 });
  assert.equal(seq.timecode.frame, 0);
  assert.equal(seq.timecode.displayFormat, 'NDF');
  assert.equal(data.media.length, 2);
  assert.equal(data.media[0].path, join(dir, '中文 #1 & shot.mp4'));
  assert.equal(data.media[0].timecode.string, '01:00:00;00');
  assert.equal(data.media[0].timecode.displayFormat, 'DF');
  assert.deepEqual(seq.tracks.map(track => track.id), ['V1', 'A1', 'A2']);
  for (const track of seq.tracks) {
    assert.deepEqual(track.clips.map(c => [c.start, c.end]), [[0, 30], [30, 90]]);
    assert.equal(track.clips[0].in, 30);
    assert.deepEqual(track.clips.map(c => c.fileId), data.media.map(f => f.id));
  }
  assert.equal(await readFile(file, 'utf8'), xml);
  assert.deepEqual(await readdir(dir), ['镜头 1.xml']);
});

test('media checks distinguish missing and empty references, then see a restored file without changing XML', async t => {
  const { dir, file } = await fixture(t);
  await writeFile(file, xmemlDocument(timeline(dir)));
  const { media } = await inspect({ file });
  await writeFile(media[0].path, '');
  const r = await check({ file });
  assert.deepEqual([r.total, r.missing, r.empty, r.skipped, r.available], [2, 1, 1, 0, 0]);
  assert.deepEqual(r.media.map(f => f.status), ['empty', 'missing']);
  for (const item of media) await writeFile(item.path, 'test bytes');
  assert.equal((await check({ file })).available, 2);
  await assert.rejects(check({ file }, { signal: AbortSignal.abort() }), /aborted/);
});

test('edit comparison uses exact elapsed time and keeps changed boundaries on their original clocks', async t => {
  const { dir, file, after } = await fixture(t);
  await writeFile(file, xmemlDocument(timeline(dir)));
  const same = await compare({ before: file, after: file });
  assert.equal(same.changed, false);
  await writeFile(after, xmemlDocument(timeline(dir, 1.5)));
  const diff = await compare({ before: file, after });
  assert.equal(diff.changed, true);
  assert.deepEqual(diff.sequences[0].tracks, ['V1','A1','A2'].map(id => ({ id, removed: [30], added: [45] })));
  await writeFile(after, xmemlDocument(timeline(dir, 1, 59.94)));
  const doubled = await compare({ before: file, after });
  assert.equal(doubled.changed, true, 'the sequence clock changed');
  assert.deepEqual(doubled.sequences[0].tracks, [], '30 frames at 29.97 and 60 at 59.94 are the same instant');
  await writeFile(after, xmemlDocument(timeline(dir, 1, 30)));
  const integer = await compare({ before: file, after });
  assert.deepEqual(integer.sequences[0].tracks[0], { id: 'V1', removed: [30, 90], added: [30, 90] });
});

const rate = '<rate><timebase>25</timebase><ntsc>FALSE</ntsc></rate>';
const seq = (name, contents = '') => '<sequence id="' + name + '"><name>' + name + '</name>' + rate +
  '<media><video><track>' + contents + '</track></video></media></sequence>';
const wrap = xml => '<xmeml version="5">' + xml + '</xmeml>';
const clip = (start, end, contents) => '<clipitem><start>' + start + '</start><end>' + end + '</end>' + contents + '</clipitem>';

test('nested sequences stay separate and transitions supply the adjacent -1 boundaries', async t => {
  const { file } = await fixture(t);
  const transition = '<transitionitem><start>20</start><end>30</end><alignment>center</alignment></transitionitem>';
  const body = clip(0, -1, seq('Child')) + transition + clip(-1, 50, '<sequence id="Child"/>');
  await writeFile(file, wrap('<project><name>A &amp; B</name><children>' + seq('Parent', body) + '</children></project>'));
  const data = await inspect({ file });
  assert.equal(data.name, 'A & B');
  assert.deepEqual(data.sequences.map(s => s.name), ['Parent', 'Child']);
  const [track] = data.sequences[0].tracks;
  assert.deepEqual(track.clips.map(c => [c.sequenceId, c.start, c.end]), [['Child', 0, 30], ['Child', 20, 50]]);
  assert.deepEqual(track.transitions, [{ start: 20, end: 30, alignment: 'center' }]);
  await writeFile(file, wrap(seq('bad', clip(-1, 50, ''))));
  await assert.rejects(inspect({ file }), /timing/);
});

test('skip network URLs, links, directories, malformed URLs and references with no file definition', async t => {
  const { dir, file } = await fixture(t);
  const folder = join(dir, 'media');
  await mkdir(folder);
  await symlink(folder, join(dir, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  const refs = ['https://example.invalid/a.mp4', 'file://server/share/clip.mp4', 'file:///bad%ZZ',
    pathToFileURL(join(dir, 'alias', 'file.mp4')).href, pathToFileURL(folder).href];
  const files = refs.map((url, i) => '<file id="f' + i + '"><pathurl>' + xmlEscape(url) + '</pathurl></file>');
  await writeFile(file, wrap(seq('media', clip(0, 10, '<file id="unknown"/>')) + files.join('')));
  const data = await check({ file });
  assert.equal(data.skipped, 6);
  assert.equal(data.missing, 0);
  assert.equal(data.available, 0);
});

test('reject unsupported projects, XML entities, malformed markup, deep trees and oversized files', async t => {
  const { file, dir } = await fixture(t);
  for (const name of ['inspect_project', 'check_media', 'compare_edits']) {
    assert.equal(tools.find(tool => tool.name === name)?.readOnly, true);
  }
  for (const item of ['relative.xml', '//server/share/file.xml', join(dir, 'edit.prproj'), join(dir, 'edit.fcpxml')]) {
    await assert.rejects(inspect({ file: item }));
  }
  for (const xml of [
    '<?xml version="1.0"?><fcpxml/>', '<xmeml/>', '<xmeml><sequence></xmeml>',
    '<!DOCTYPE xmeml SYSTEM "https://example.invalid/dtd">' + wrap(seq('bad')),
    '<!DOCTYPE xmeml [<!ENTITY label "demo">]>' + wrap(seq('&label;')),
    '<?xml-stylesheet href="not-used.xsl"?>' + wrap(seq('bad')),
    wrap(seq('bad') + '<m>&other;</m>'), wrap(seq('bad') + '<m>'.repeat(85) + '</m>'.repeat(85)),
    wrap(seq('bad').replace('25', 'NaN')), wrap(seq('bad')) + '\0',
  ]) {
    await writeFile(file, xml);
    await assert.rejects(inspect({ file }));
  }
  await truncate(file, 8 * 1024 * 1024 + 1);
  await assert.rejects(inspect({ file }), /at most/);
});
