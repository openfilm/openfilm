import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startApart } from 'openfilm/project-studio';
import { end, localPath, readText } from 'openfilm/project-tools';
import { aerenderPath, afterFXPath, validReport } from './tools.mjs';

const path = description => ({ type: 'string', description });
const output = path('Absolute new local directory. Parent must already exist.');
const project = path('Absolute path to a trusted, unchanged OpenFilm.aep created by this connector with its adjacent report.json.');
const frame = { type: 'integer', minimum: 1, maximum: 1000000 };
const controls = {
  output,
  title: { type: 'string', minLength: 1, maxLength: 60, description: 'Single line of title text.' },
  accent: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
  mode: { type: 'string', enum: ['batch', 'editor'], description: 'Default batch runs in a separate instance. Editor targets your open After Effects session.' },
  render: { type: 'boolean', description: 'Render H.264 immediately in the AE queue. Default false.' },
  cutFrame: { ...frame, description: 'First frame of Camera B (zero-based), default half the source length.' },
  enterFrames: { ...frame, description: 'Title reveal length, default about one third of a second.' },
};
const schema = (properties, required) => ({ type: 'object', additionalProperties: false, properties, required });

export function settings({ title, mode = 'batch', accent = '#23D9BE', render = false, cutFrame, enterFrames }) {
  if (typeof title !== 'string' || !title.trim() || !title.isWellFormed() || title.length > 60 || /[\x00-\x1f\u2028\u2029]/.test(title)) {
    throw new Error('Provide one line of title text (1–60 characters).');
  }
  if (!['batch', 'editor'].includes(mode) || typeof render !== 'boolean') throw new Error('Invalid mode or render option.');
  if (typeof accent !== 'string' || !/^#[0-9a-f]{6}$/i.test(accent)) throw new Error('Use #RRGGBB for accent.');
  for (const value of [cutFrame, enterFrames]) {
    if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > frame.maximum)) throw new Error('Invalid frame number.');
  }
  return { title, editor: mode === 'editor', color: accent.slice(1).match(/../g).map(v => parseInt(v, 16) / 255), render, cutFrame, enterFrames };
}

async function destination(folder) {
  const dir = localPath(folder);
  const actual = join(localPath(await realpath(dirname(dir))), basename(dir));
  await mkdir(actual);
  return actual;
}

async function sourceVideo(file) {
  const source = localPath(await realpath(localPath(file)));
  if (!['.mov', '.mp4', '.avi'].includes(extname(source).toLowerCase()) || !(await stat(source)).isFile()) {
    throw new Error('Use a local MP4, MOV or AVI video.');
  }
  return source;
}

async function digest(file) {
  const info = await stat(file);
  if (!info.isFile() || info.size < 16 || info.size > 64 << 20) throw new Error('Unexpected motion project size.');
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

export async function previous(file) {
  const input = localPath(await realpath(localPath(file)));
  if (basename(input) !== 'OpenFilm.aep') throw new Error('Only OpenFilm.aep motion projects are supported.');
  const data = JSON.parse(await readText(join(dirname(input), 'report.json')));
  if (!validReport(data) || data.project !== input || data.composition.name !== 'OpenFilm' ||
      data.projectHash !== await digest(input)) throw new Error('Expected an unchanged OpenFilm project and matching report.');
  return input;
}

// Treat all user values as literal data, even ExtendScript preprocessor characters.
// Do not let $&, backticks or dollar-prefixed text expand as replacement patterns.
export async function scriptText(script, job) {
  const [inspect, studio] = await Promise.all([readFile(script, 'utf8'), readFile(join(import.meta.dirname, 'studio.jsx'), 'utf8')]);
  const literal = JSON.stringify(job).replace(/[#\x7f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return inspect.replace('/* OpenFilm studio */ null', () => studio.replace('/* OpenFilm job */ null', () => literal));
}

export async function execute(app, args, signal, job) {
  signal.throwIfAborted();
  const editor = job?.editor;
  let child, error, finished = false;
  if (editor) await startApart(app, args);
  else {
    child = spawn(app, args, { cwd: dirname(app), windowsHide: true, shell: false, stdio: 'ignore' });
    child.on('error', err => { error = err; });
    child.on('exit', code => {
      finished = true;
      if (code !== 0) error = new Error(basename(app) + ' exited with code ' + code + '. Check activation and render settings.');
    });
  }
  // The console launcher can exit before an existing interactive editor runs
  // the JSX, or stay alive with a newly started editor. Wait for its own reply.
  const stop = AbortSignal.any([signal, AbortSignal.timeout(240000)]);
  const started = Date.now();
  try {
    for (;;) {
      if (error) throw error;
      if (editor) {
        const value = await readText(job.result).then(JSON.parse).catch(() => null);
        if (value) return;
        if (Date.now() - started > 45000 && !await stat(job.ready).catch(() => null)) {
          throw new Error('No reply from After Effects. Check script write permission, activation and modal dialogs.');
        }
      } else if (finished) return;
      if (stop.aborted) {
        // The launchers only start the real After Effects: it is ended with them.
        if (child) await end(child);
        throw new Error('After Effects cancelled or timed out. Check dialogs and script write permission.' +
          (editor ? ' The editor job may still be running.' : ''));
      }
      await delay(200);
    }
  } finally { child?.unref(); }
}

// A zero exit status and an incomplete MP4 are possible after a cancelled render.
export async function checkMovie(file) {
  const fd = await open(file, 'r');
  try {
    const { size } = await fd.stat();
    const types = new Set();
    const buf = Buffer.alloc(16);
    let at = 0;
    for (let i = 0; at < size && i < 4096; i++) {
      const { bytesRead } = await fd.read(buf, 0, 16, at);
      if (bytesRead < 8) break;
      let len = buf.readUInt32BE(0);
      if (len === 1 && bytesRead >= 16) len = Number(buf.readBigUInt64BE(8));
      if (len < 8 || len > size - at) break;
      if (len > 8) types.add(buf.toString('ascii', 4, 8));
      at += len;
    }
    if (at !== size || !['ftyp', 'moov', 'mdat'].every(t => types.has(t))) throw new Error('Incomplete H.264 movie.');
    return file;
  } finally { await fd.close(); }
}

async function author(args, ctx) {
  const job = settings(args);
  if (args.project !== undefined) job.project = await previous(args.project);
  else job.source = await sourceVideo(args.source);
  const app = await afterFXPath(ctx.app);
  const dir = await destination(args.output);
  const temp = await mkdtemp(join(tmpdir(), 'openfilm-ae-'));
  try {
    const entry = join(temp, 'shot.jsx');
    const report = join(dir, 'report.json');
    Object.assign(job, { saved: join(dir, 'OpenFilm.aep'), movie: join(dir, 'Video.mp4'),
      result: join(temp, 'result.json'), ready: join(temp, 'started') });
    await writeFile(entry, await scriptText(ctx.script, job), { flag: 'wx' });
    await execute(app, [...(job.editor ? [] : ['-m', '-noui']), '-r', entry], ctx.signal, job);
    const data = await readText(job.result).then(JSON.parse).catch(() => null);
    if (!data) throw new Error('No editor report. Check script write permission, activation and dialogs.');
    if (data.error) throw new Error(String(data.error).slice(0, 500));
    if (!validReport(data) || data.project !== job.saved || data.title !== job.title || data.rendered !== job.render ||
        data.layers.length !== 6 || (job.cutFrame && data.cutFrame !== job.cutFrame) ||
        (job.enterFrames && data.enterFrames !== job.enterFrames)) throw new Error('Unexpected composition report.');
    const video = job.render ? await checkMovie(job.movie) : null;
    data.projectHash = await digest(job.saved);
    await writeFile(report, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
    const { title, cutFrame, enterFrames, frames, composition } = data;
    return { project: job.saved, report, video, title, cutFrame, enterFrames, frames, composition };
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function render({ project, output }, ctx) {
  const input = await previous(project);
  const app = await aerenderPath(ctx.app);
  const movie = join(await destination(output), 'Video.mp4');
  await execute(app, ['-project', input, '-rqindex', '1', '-output', movie, '-sound', 'OFF'], ctx.signal);
  return { project: input, video: await checkMovie(movie) };
}

export const studioTools = [
  { name: 'create_shot', title: 'Create an animated After Effects title',
    description: 'Launch Windows AE to build a new editable motion project from a local video. Editor mode requires a blank project. Optionally render the queue.',
    inputSchema: schema({ source: path('Local MP4, MOV or AVI.'), ...controls }, ['source', 'output', 'title']), run: author },
  { name: 'edit_shot', title: 'Revise an After Effects title and camera cut',
    description: 'Open a trusted OpenFilm shot in AE, change its title, timing and accent, and save a new version. Editor mode requires an empty session or this exact clean project.',
    inputSchema: schema({ project, ...controls }, ['project', 'output', 'title']), run: author },
  { name: 'render_shot', title: 'Render an After Effects shot',
    description: 'Run the local Adobe aerender executable on a saved OpenFilm motion project. Writes a new H.264 MP4 for OpenFilm.',
    inputSchema: schema({ project, output }, ['project', 'output']), run: render },
];
