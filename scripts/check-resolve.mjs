// Windows integration test. Start Resolve Studio at the project manager with no project open.
// Creates and keeps a new QA project in the current library. Never closes an existing project.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { createConnectors } from '../apps/desktop/src/connectors.mjs';
import { osEnvironment } from '../apps/desktop/src/environment.mjs';
import { runConnectorCommand } from '../packages/openfilm/src/connector-cli.mjs';

const { values, positionals } = parseArgs({
  options: { stress: { type: 'boolean' }, blank: { type: 'boolean' } }, allowPositionals: true,
});
assert.equal(positionals.length, 3, 'Usage: node scripts/check-resolve.mjs A.mp4 B.mp4 C.mp4 [--blank] [--stress]');
const exec = promisify(execFile);
const repo = resolve(import.meta.dirname, '..');
const id = 'davinci-resolve';
const name = 'OpenFilm_QA_' + randomUUID().slice(0, 8);
const home = join(repo, '.dev', 'connector-qa', 'resolve', name);
const assets = join(home, 'assets');
const py = JSON.stringify;
const pathForScript = path => py(path.replaceAll('\\', '/'));
const load = path => JSON.parse(readFileSync(path, 'utf8'));
console.log('Resolve QA', home);
mkdirSync(resolve(home, '..'), { recursive: true });
mkdirSync(home);
mkdirSync(assets);
const paths = positionals.map((file, i) => {
  const src = realpathSync.native(file);
  assert.match(src, /\.mp4$/i);
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,avg_frame_rate,nb_frames', '-of', 'json', src], { windowsHide: true }));
  const { width, height, avg_frame_rate, nb_frames } = info.streams[0];
  assert.ok(width === 1920 && height === 1080 && avg_frame_rate === '24/1' && Number(nb_frames) >= 48,
    'Use three different moving, coloured 1080p 24 fps MP4s of at least 48 frames');
  const target = join(home, 'Input' + (i + 1) + '.mp4');
  copyFileSync(src, target);
  return target.replaceAll('\\', '/');
});

process.env.OPENFILM_PLUGINS = join(repo, 'plugins');
const { listConnectors } = await import('../packages/openfilm/src/connector-list.mjs');
const def = listConnectors({ home, mine: home }).find(d => d.id === id);
assert.ok(def);
const env = { ...osEnvironment(), PATH: process.env.PATH, OPENFILM_HOME: home };
const allowed = new Set(['get_resolve_status', 'describe_timeline', 'describe_grade', 'run_script']);
const host = createConnectors({
  dataDir: home, env: () => env, defs: () => [def],
  seal: s => Buffer.from(s), unseal: b => b.toString(),
  openExternal: () => { throw Error('Unexpected external request'); },
  confirmLocal: async q => q.id === id && !q.installs && !q.setup,
  confirm: async q => allowed.has(q.tool) ? 'once' : 'no',
});

async function check(session) {
  const cli = join(repo, 'packages/openfilm/bin/openfilm.mjs');
  async function call(tool, args = {}) {
    const { stdout } = await exec(process.execPath, [cli, id, tool, '--json', py(args)], {
      env: session, windowsHide: true, cwd: home, timeout: 120_000, maxBuffer: 1 << 20,
    });
    return JSON.parse(stdout);
  }
  const status = await call('get_resolve_status');
  assert.ok(status.running, 'Start Resolve Studio and enable local external scripting');
  const run = async script => (await call('run_script', { script })).result;
  await assert.rejects(run("assert False, 'OpenFilm expected rejection'"), e =>
    e.code === 1 && /OpenFilm expected rejection/.test(e.stdout + e.stderr));
  assert.deepEqual(await run("result={'error':'data only'}"), { error: 'data only' });

  const uid = await run(`pm=resolve.GetProjectManager()
current=pm.GetCurrentProject()
if current is not None:
    assert ${values.blank ? 'True' : 'False'}, 'Start a fresh instance with an empty untitled project and pass --blank'
    assert current.GetName()=='Untitled Project' and current.GetName() not in pm.GetProjectListInCurrentFolder()
    assert current.GetTimelineCount()==0 and not current.IsRenderingInProgress() and not current.GetRenderJobList()
    root=current.GetMediaPool().GetRootFolder()
    assert not root.GetClipList() and not root.GetSubFolderList()
p=pm.CreateProject(${py(name)})
assert p and p.GetName()==${py(name)}
result=p.GetUniqueId()`);
  assert.ok(uid);
  const guard = `pm=resolve.GetProjectManager()
p=pm.GetCurrentProject()
assert p and p.GetName()==${py(name)} and p.GetUniqueId()==${py(uid)}
m=p.GetMediaPool()
t=p.GetCurrentTimeline()
`;
  const script = code => run(guard + code);
  const page = async key => {
    await script(`resolve.OpenPage(${py(key)})`);
    for (let i = 0; i < 15; i++) {
      if (await script('result=resolve.GetCurrentPage()') === key) return;
      await delay(400);
    }
    throw Error('Resolve did not reach the ' + key + ' page. Check for modal dialogs.');
  };
  await page('edit');
  await script(`for k,v in [('timelineFrameRate','24'),('timelineResolutionWidth','1920'),('timelineResolutionHeight','1080')]:
    if float(p.GetSetting(k))!=float(v):
        assert p.SetSetting(k,v)
clips=m.ImportMedia(${py(paths)})
assert len(clips)==3
a,b,c=sorted(clips,key=lambda i:i.GetName())
first=m.CreateEmptyTimeline('01 - Assembly')
assert first
assert len(m.AppendToTimeline([{'mediaPoolItem':i,'mediaType':1,'startFrame':0,'endFrame':24} for i in [a,c,b]]))==3
cut=first.DuplicateTimeline('02 - Picture Lock')
assert cut
if p.GetCurrentTimeline().GetName()!=cut.GetName():
    p.SetCurrentTimeline(cut)
assert p.GetCurrentTimeline().GetName()==cut.GetName()
assert cut.DeleteClips(cut.GetItemListInTrack('video',1)[1:],True)
assert len(m.AppendToTimeline([{'mediaPoolItem':i,'mediaType':1,'startFrame':start,'endFrame':start+24} for i,start in [(b,24),(c,0)]]))==2
assert pm.SaveProject()
result=True`);
  const timeline = await call('describe_timeline');
  assert.deepEqual([timeline.name, timeline.duration, timeline.fps], ['02 - Picture Lock', 72, 24]);
  assert.deepEqual(timeline.tracks.find(t => t.track === 'V1').items.map(i => [i.name, i.src, i.rec]), [
    ['Input1.mp4', [0, 24], [0, 24]], ['Input2.mp4', [24, 48], [24, 48]], ['Input3.mp4', [0, 24], [48, 72]],
  ]);
  console.log('Verified edit', timeline.name);
  const jobs = [];
  async function render(take, audio = false) {
    await page('deliver');
    const job = await script(`assert not p.IsRenderingInProgress()
assert t.GetName()==${py(audio ? '04 - Sync' : '02 - Picture Lock')}
if p.GetCurrentRenderMode()!=1:
    assert p.SetCurrentRenderMode(1)
codec='H264_NVIDIA' if 'H264_NVIDIA' in p.GetRenderCodecs('mp4').values() else 'H264'
assert p.SetCurrentRenderFormatAndCodec('mp4',codec)
settings={'SelectAllFrames':True,'TargetDir':${pathForScript(assets)},'CustomName':${py(take)},'ExportVideo':True,'ExportAudio':${audio ? 'True' : 'False'}}
if settings['ExportAudio']:
    settings.update({'AudioCodec':'aac','AudioSampleRate':48000})
assert p.SetRenderSettings(settings)
job=p.AddRenderJob()
assert job and p.StartRendering([job],False)
result=job`);
    assert.ok(job);
    const until = Date.now() + 180_000;
    while (Date.now() < until) {
      await delay(600);
      const state = await script(`result=p.GetRenderJobStatus(${py(job)})`);
      if (state.JobStatus === 'Complete') {
        jobs.push({ take, job, state });
        console.log('Rendered', take);
        return join(assets, take + '.mp4');
      }
      assert.doesNotMatch(state.JobStatus, /fail|cancel|error/i);
    }
    throw Error('Render timed out. Inspect job ' + job + ' in Resolve.');
  }

  const base = await render('Base');
  await page('color');
  await script(`assert t.GetName()=='02 - Picture Lock'
items=t.GetItemListInTrack('video',1)
assert len(items)==3
grades=[('Warm','1.25 1.00 0.73',1.12),('Cool','0.72 1.0 1.30',1.1),('Mono','1 1 1',0.0)]
for item,(label,slope,sat) in zip(items,grades):
    assert item.SetCDL({'NodeIndex':1,'Slope':slope,'Offset':'0 0 0','Power':'1 1 1','Saturation':sat})
    assert item.GetNodeGraph().SetNodeLabel(1,label)
assert pm.SaveProject()
result=True`);
  const grade = await call('describe_grade', { timecode: '01:00:02:12' });
  assert.equal(grade.nodes[0].label, 'Mono');
  assert.equal(grade.nodes[0].cdl.Saturation, 0);
  const graded = await render('Graded');
  async function fixture(test, ...args) {
    const { stdout } = await exec(process.execPath, [join(import.meta.dirname, 'fixtures', 'check-resolve-' + test + '.mjs'), ...args],
      { windowsHide: true, timeout: 300_000 });
    console.log(stdout.trim());
  }
  await fixture('grade', base, graded, join(home, 'grade.json'));
  const back = join(home, 'Return');
  await fixture('edit', graded, back);
  const report = load(join(back, 'report.json'));
  assert.ok(report.passed);
  const { xml } = report.runs.find(s => s.label === 'CAB');
  await page('edit');
  const links = await script(`u=m.ImportTimelineFromFile(${pathForScript(xml)},{'timelineName':'03 - OpenFilm Return','importSourceClips':True})
assert u
assert pm.SaveProject()
result=[[i.GetStart()-u.GetStartFrame(),i.GetSourceStartFrame(),i.GetSourceEndFrame(),i.GetMediaPoolItem().GetClipProperty('File Path')] for i in u.GetItemListInTrack('video',1)]`);
  assert.deepEqual(links.map(([start, a, b]) => [start, a, b]), [[0, 51, 69], [18, 3, 21], [36, 27, 45]]);
  for (const link of links) assert.equal(realpathSync.native(link[3]), realpathSync.native(join(back, 'assets', 'Graded.mp4')));
  console.log('Verified imported XML and media links');

  const wav = join(home, 'Sync.wav');
  await exec('ffmpeg', ['-n', '-v', 'error', '-f', 'lavfi', '-i', `aevalsrc=0.2*sin(2*PI*(440+220*floor(t))*t)*between(mod(t\\,1)\\,0.2\\,0.4):s=48000:d=3`,
    '-ac', '2', '-c:a', 'pcm_s24le', wav], { windowsHide: true });
  await script(`src=p.GetTimelineByIndex(2)
assert src.GetName()=='02 - Picture Lock'
p.SetCurrentTimeline(src)
assert p.GetCurrentTimeline().GetName()==src.GetName()
added=m.ImportMedia([${pathForScript(wav)}])
assert len(added)==1
u=src.DuplicateTimeline('04 - Sync')
assert u and p.GetCurrentTimeline().GetName()=='04 - Sync'
a=m.AppendToTimeline([{'mediaPoolItem':added[0],'mediaType':2,'trackIndex':1,'recordFrame':u.GetStartFrame()}])
assert len(a)==1 and a[0].GetDuration()==72 and a[0].GetStart()==u.GetStartFrame()
assert pm.SaveProject()
result=True`);
  const sync = await render('Sync', true);
  await fixture('audio', sync, join(home, 'ReturnAudio'));
  await script(`assert not p.IsRenderingInProgress() and pm.SaveProject()
assert pm.ExportProject(p.GetName(),${pathForScript(join(home, 'Resolve-Sync.drp'))},True)
result=True`);
  const stats = [];
  if (values.stress) {
    for (const [parallel, count] of [[1, 40], [4, 240], [8, 720]]) {
      const times = [];
      for (let i = 0; i < count; i += parallel) await Promise.all(Array.from({ length: parallel }, async (_, k) => {
        const n = i + k;
        const start = performance.now();
        const lines = [];
        const [tool, args] = n % 7 === 0 ? ['get_resolve_status', {}] : ['run_script', {
          script: guard + `result=[${n},t.GetName(),len(t.GetItemListInTrack('video',1))]`,
        }];
        const code = await runConnectorCommand([id, tool, '--json', py(args)], 'openfilm',
          { env: session, cwd: home, out: line => lines.push(line) });
        assert.equal(code, 0, lines.join(' ').slice(-250));
        const response = JSON.parse(lines.join('\n'));
        if (tool === 'get_resolve_status') assert.ok(response.running);
        else assert.deepEqual(response.result, [n, '04 - Sync', 3]);
        times.push(performance.now() - start);
      }));
      times.sort((a, b) => a - b);
      stats.push({ parallel, count, p95: Math.round(times[Math.ceil(count * 0.95) - 1]), max: Math.round(times.at(-1)) });
      console.log(stats.at(-1));
    }
  }
  writeFileSync(join(home, 'results.json'), JSON.stringify({ name, uid, status, jobs, links, stats }, null, 2), { flag: 'wx' });
}

try {
  const attempt = await host.connect(id);
  assert.ok(attempt.ok, attempt.error);
  const doors = await host.forSession([{ name: id, plugin: id, type: 'stdio' }]);
  assert.equal(doors.length, 1);
  await check({ ...env, OPENFILM_CONNECTORS: py(doors) });
} finally {
  await host.close();
}
