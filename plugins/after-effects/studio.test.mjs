import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { inspector } from 'openfilm/project-tools';
import { tools, validReport } from './tools.mjs';
import { settings, scriptText, checkMovie, previous, studioTools } from './studio.mjs';

const script = join(import.meta.dirname, 'OpenFilmInspect.jsx');
async function temp(t) {
  const path = await realpath(await mkdtemp(join(tmpdir(), 'of-ae-studio-')));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('the desktop requests authorization for all three authoring tools, with no arbitrary commands', async () => {
  const api = inspector({ id: 'after-effects', tools: [...tools, ...studioTools], script, valid: validReport });
  assert.deepEqual(api.tools.filter(t => !t.annotations.readOnlyHint).map(t => t.name),
    ['create_shot', 'edit_shot', 'render_shot']);
  await assert.rejects(api.call('create_shot', { title: 'Cut', source: 'a', output: 'b', jsx: 'x' }), /Invalid/);
  await assert.rejects(api.call('render_shot', { project: 'x', output: 'b', command: 'foo' }), /Invalid/);
});

test('validates title, accent, timing and launch mode even without a schema validator', () => {
  assert.deepEqual(settings({ title: '镜头', accent: '#00FF00' }),
    { title: '镜头', editor: false, render: false, color: [0,1,0], cutFrame: undefined, enterFrames: undefined });
  for (const invalid of [{ title: '  ' }, { title: 'one\ntwo' }, { title: 'a'.repeat(61) }, { cutFrame: -1 },
    { cutFrame: 0 }, { enterFrames: 2.3 }, { mode: '-r' }, { accent: '#bad' }, { render: 'false' }]) {
    assert.throws(() => settings({ title: 'shot', ...invalid }));
  }
});

test('literal JSX data cannot turn titles or paths into code or preprocessor directives', async () => {
  const title = '镜头 #include "$&" \\ "); app.quit(); //';
  const source = await scriptText(script, { title, source: 'C:\\镜头 1\\$&.mp4' });
  assert.doesNotMatch(source, /#include|OpenFilm job|OpenFilm studio/);
  const job = runInNewContext(source.replace('var project = app.project,', 'return job; var project = app.project,'));
  assert.deepEqual(JSON.parse(JSON.stringify(job)), { title, source: 'C:\\镜头 1\\$&.mp4' });
});

test('JSX does not edit another project or touch the editor when it cannot write its reply', async () => {
  const code = await scriptText(script, { source: 'x.mp4', saved: 'save', result: 'result', ready: 'ready', movie: 'movie' });
  for (const enabled of [false, true]) {
    let reply, invoked = false, ended = false;
    const app = { project: { file: { fsName: 'another.aep' }, dirty: true,
      importFile: () => { invoked = true; } }, beginSuppressDialogs() {}, endSuppressDialogs() { ended = true; } };
    function File(path) {
      this.exists = false;
      this.open = () => enabled;
      this.close = () => true;
      this.write = data => { if (path === 'result') reply = JSON.parse(data); };
    }
    runInNewContext(code, { app, File });
    assert.equal(invoked, false);
    assert.equal(ended, true);
    if (enabled) assert.match(reply.error, /open project/);
    else assert.equal(reply, undefined);
  }
});

test('a missing or changed project cannot be authorized with a stale report', async t => {
  const folder = await temp(t);
  const project = join(folder, 'OpenFilm.aep'), file = join(folder, 'report.json');
  const content = 'This is a mock project.';
  await writeFile(project, content);
  await assert.rejects(previous(project), /ENOENT/);
  const report = { connector: 'after-effects', source: 'editor', editorVersion: 'test', project,
    projectHash: createHash('sha256').update(content).digest('hex'), layers: [],
    composition: { name: 'OpenFilm', width: 1920, height: 1080, duration: 2, frameRate: 24, time: 0, activeCameraIndex: null } };
  await writeFile(file, JSON.stringify(report));
  assert.equal(await previous(project), project);
  await writeFile(project, 'The project was modified.');
  await assert.rejects(previous(project), /unchanged/);
});

test('incomplete movie files never count as a successful render', async t => {
  const file = join(await temp(t), 'output.mp4');
  const box = type => Buffer.concat([Buffer.from([0,0,0,12]), Buffer.from(type + 'data')]);
  const whole = Buffer.concat(['ftyp', 'moov', 'mdat'].map(box));
  for (const data of [Buffer.alloc(0), Buffer.from('failed render'), whole.subarray(0, -1), whole.subarray(0, 24)]) {
    await writeFile(file, data);
    await assert.rejects(checkMovie(file), /Incomplete/);
  }
  await writeFile(file, whole);
  assert.equal(await checkMovie(file), file);
});
