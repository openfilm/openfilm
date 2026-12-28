// Local editor sessions use a per-launch directory and atomic files, with no network listener.
// A session survives an idle restart of the MCP process.
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { constants, copyFile, link, lstat, mkdir, mkdtemp, readFile, readdir, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { nodeProgram } from './node-program.mjs';
import { localPath, readText } from './project-tools.mjs';

const exec = promisify(execFile);
const token = () => randomBytes(16).toString('hex');
const directory = session => join(tmpdir(), 'openfilm-studio-' + session);
export async function exists(path) {
  try { await lstat(path); return true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
}

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function receive(file, pid, signal, limit) {
  const until = Date.now() + limit;
  do {
    signal.throwIfAborted();
    if (await exists(file)) return JSON.parse(await readText(file));
    if (!alive(pid)) throw new Error('Editor exited. Check the editor log, project scripts and required plugins.');
    await delay(150, undefined, { signal });
  } while (Date.now() < until);
  throw new Error('Editor response timed out. Check the window and project log before retrying. A started task may still be running.');
}

// An OS-owned name prevents two independent MCP processes racing between the
// process check and the editor launch. No stale lockfile survives a dead server.
export async function withProjectLock(project, work) {
  const key = createHash('sha256').update(project.toLowerCase()).digest('hex');
  const name = process.platform === 'win32' ? '\\\\.\\pipe\\openfilm-studio-' + key : join(tmpdir(), 'of-' + key.slice(0, 24));
  const lock = createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => {
    lock.once('error', e => reject(e.code === 'EADDRINUSE' ? new Error('Another operation is using this project.') : e));
    lock.listen(name, resolve);
  });
  try { return await work(); } finally { await new Promise(resolve => lock.close(resolve)); }
}

/**
 * Start an editor that stays the person's: ending OpenFilm's own programs never ends it (start-apart.mjs says how).
 * Gives its process id.
 */
export async function startApart(app, args, { cwd = dirname(app), env = {} } = {}) {
  const node = nodeProgram({ ...process.env, ...env });
  const starter = spawn(node.command, [node.file(join(import.meta.dirname, 'start-apart.mjs')), cwd, app, ...args], {
    env: node.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false,
  });
  let said = '', why = '';
  try {
    return await new Promise((resolve, reject) => {
      starter.once('error', reject);
      starter.stdout.on('data', data => { said += data; if (said.endsWith('\n')) resolve(Number(said)); });
      starter.stderr.on('data', data => { why += data; });
      starter.once('close', () => reject(new Error('Could not start ' + basename(app) + '. ' + why.slice(-500))));
    });
  } finally { starter.stdout?.destroy(); starter.stderr?.destroy(); starter.unref(); }
}

/**
 * Is an editor open on this project, or on one that cannot be told? Windows only. `names`: its programs; `option`:
 * what its command line has when it names a project. No command line leaves PowerShell and no project data is interpolated.
 */
export async function editorOpen({ names, option }, project, signal) {
  if (process.platform !== 'win32') return false;
  const ps = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const check = [
    "$ErrorActionPreference='Stop'",
    'foreach ($p in Get-CimInstance Win32_Process -Filter "' + names.map(name => "Name='" + name + "'").join(' OR ') + '") {',
    'if (!$p.CommandLine -or $p.CommandLine -notmatch "(?i)' + option + '" -or $p.CommandLine.Contains("~") -or',
    '    $p.CommandLine.IndexOf([IO.Path]::GetFileName($env:OF_PROJECT), [StringComparison]::OrdinalIgnoreCase) -ge 0) { "busy"; break }',
    '}',
  ].join('\n');
  const { stdout } = await exec(ps, ['-NoProfile', '-NonInteractive', '-Command', check], {
    windowsHide: true, timeout: 15000, signal, env: { ...process.env, OF_PROJECT: project },
  });
  return stdout.includes('busy');
}

export async function openSession({ project, app, args, cwd, env = {}, signal }) {
  const session = token(), dir = directory(session);
  signal.throwIfAborted();
  await mkdir(dir, { mode: 0o700 });
  const pid = await startApart(app, args, { cwd, env: { ...env, OPENFILM_SESSION_DIR: dir } }).catch(async error => {
    await rmdir(dir).catch(() => {});
    throw error;
  });
  const ready = await receive(join(dir, 'ready.json'), pid, signal, 200000).catch(async error => {
    if (alive(pid)) throw new Error(error.message + ' Check editor PID ' + pid +
      '. If the editor starts, the OpenFilm session is ' + session + '.');
    await rmdir(dir).catch(() => {});
    throw error;
  });
  if (ready.pid !== pid || ready.session !== session || relative(project, localPath(ready.project))) {
    throw new Error('Unexpected editor session. Check the project in the editor.');
  }
  return { ...ready, source: 'editor' };
}

export async function checkSession(session, project) {
  if (!/^[a-f0-9]{32}$/.test(session)) throw new Error('Invalid editor session.');
  const dir = directory(session);
  const ready = join(dir, 'ready.json');
  if (!await exists(ready)) throw new Error('Editor session unavailable. Open the editor or run the editor script again.');
  const info = JSON.parse(await readText(ready));
  if (session !== info.session || relative(project, localPath(info.project)) || !alive(info.pid)) {
    throw new Error('Stale editor session or wrong project.');
  }
  return info;
}

// Ask the editor to end a render, and give it the time one frame may take.
async function cancelled(dir, job) {
  const mark = join(dir, job + '.cancel');
  await writeFile(mark, '');
  for (const until = Date.now() + 10000; Date.now() < until; await delay(100)) {
    if (!await exists(join(dir, 'working.json'))) {
      await rm(mark, { force: true });
      return true;
    }
  }
  return false;
}

/**
 * One request to an open editor. `stops`: this editor looks for `<job>.cancel` beside the request as it renders and
 * ends the render when it finds it.
 */
export async function sessionRequest(session, request, signal, { stops = false } = {}) {
  if (!/^[a-f0-9]{32}$/.test(request.job_id)) throw new Error('Invalid editor job id.');
  const dir = directory(session);
  const info = await checkSession(session, request.project);
  const pending = join(dir, 'request.json');
  const input = join(dir, request.job_id + '.tmp');
  const result = join(dir, request.job_id + '.json');
  if (await exists(join(dir, 'working.json'))) throw new Error('The editor is busy. Wait for the current operation.');
  await writeFile(input, JSON.stringify({ ...request, deadline: Date.now() / 1000 + 225 }), { flag: 'wx' });
  let submitted = false;
  try {
    signal.throwIfAborted();
    // Publish atomically without replacing another queued command.
    await link(input, pending);
    submitted = true;
    const report = await receive(result, info.pid, signal, 230000);
    if (report.pid !== info.pid) throw new Error('Unexpected editor process.');
    if (report.closed && info.launched) {
      const end = Date.now() + 30000;
      while (alive(info.pid) && Date.now() < end) await delay(200, undefined, { signal });
      if (alive(info.pid)) throw new Error('The session ended but the editor has not quit. Check for unsaved changes.');
    }
    return report;
  } catch (error) {
    if (submitted && request.action === 'render_shot' && alive(info.pid) && !await exists(result)) {
      const working = await readFile(join(dir, 'working.json'), 'utf8').catch(() => '');
      if (working.includes(request.job_id)) {
        if (stops && signal.aborted && await cancelled(dir, request.job_id)) throw error;
        throw Object.assign(new Error(error.message + ' the editor may still be rendering. Frames retained at ' + request.output_dir),
          { keepFrames: true });
      }
    }
    throw error;
  } finally {
    // Cancel only this request if the editor has not claimed it yet.
    if ((await readFile(pending, 'utf8').catch(() => '')) === (await readFile(input, 'utf8'))) {
      await unlink(pending).catch(() => {});
    }
    await unlink(input).catch(() => {});
    await unlink(result).catch(() => {});
    if (request.action === 'close_editor') await rmdir(dir).catch(() => {});
  }
}

// Never search a movie or editor project as the working directory for an executable.
async function binary(name) {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir) || /^[\\/]{2}/.test(dir)) continue;
    const file = join(dir, name + (process.platform === 'win32' ? '.exe' : ''));
    if (await exists(file)) return file;
  }
  throw new Error('Missing ' + name + '. Start the OpenFilm desktop runtime or add FFmpeg and FFprobe to PATH.');
}

export async function encode(dir, width, height, { fps, frames }, signal, commands) {
  if (!Number.isSafeInteger(frames) || frames <= 0 || frames > 1000000 ||
      ![fps?.numerator, fps?.denominator].every(v => Number.isSafeInteger(v) && v > 0)) {
    throw new Error('Invalid render length or frame rate.');
  }
  const entries = await readdir(dir, { withFileTypes: true });
  const files = new Set(entries.filter(f => f.isFile()).map(f => f.name));
  if (files.size !== frames || entries.length !== frames) throw new Error('Unexpected number of movie frames.');
  for (let i = 0; i < frames; i++) {
    if (!files.has('frame_' + String(i).padStart(4, '0') + '.png')) throw new Error('Missing movie frame ' + i);
  }
  const rate = fps.numerator + '/' + fps.denominator;
  const movie = join(dir, 'encoded.mp4');
  // A slow computer encodes a few large frames a second: a long shot is given the time its length needs.
  const options = { signal, cwd: dir, windowsHide: true, timeout: 90000 + frames * 300, maxBuffer: 1024 * 1024 };
  await exec(commands.ffmpeg, [
    '-v', 'error', '-nostdin', '-n', '-framerate', rate, '-start_number', '0', '-i', 'frame_%04d.png',
    '-an', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-color_primaries', 'bt709',
    '-colorspace', 'bt709', '-color_trc', 'bt709', '-pix_fmt', 'yuv420p', '-c:v', 'libx264',
    '-preset', 'fast', '-crf', '15', '-movflags', '+faststart', 'encoded.mp4',
  ], options);
  const { stdout } = await exec(commands.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-count_frames',
    '-show_entries', 'stream=codec_name,width,height,avg_frame_rate,nb_read_frames', '-of', 'json', 'encoded.mp4'], options);
  const video = JSON.parse(stdout).streams?.[0];
  const [n, d] = video?.avg_frame_rate?.split('/').map(Number) ?? [];
  if (video?.codec_name !== 'h264' || video.width !== width || video.height !== height ||
      !(n > 0 && d > 0) || n * fps.denominator !== d * fps.numerator || Number(video.nb_read_frames) !== frames) {
    throw new Error('Movie dimensions, frame rate or decoded frame count differs from the requested sequence.');
  }
  return movie;
}

/** Put the finished film at its name, never over another file. An exFAT drive has no hard links: it is copied there. */
export async function publish(movie, file) {
  try { await link(movie, file); } catch (error) {
    if (error.code === 'EEXIST') throw error;
    try { await copyFile(movie, file, constants.COPYFILE_EXCL); } catch (e) {
      if (e.code !== 'EEXIST') await unlink(file).catch(() => {});
      throw e;
    }
  }
}

export async function renderMovie({ output, width, height }, signal, render) {
  const file = localPath(output);
  const parent = dirname(file);
  if (basename(parent).toLowerCase() !== 'assets' || !/^[^\\/:*?"<>|]+\.mp4$/i.test(basename(file)) ||
      /^(?:con|nul|aux|prn|com\d|lpt\d)\./i.test(basename(file))) {
    throw new Error('Choose a new .mp4 file in the OpenFilm project’s assets folder.');
  }
  if (await exists(file)) throw new Error('Output already exists. Use a new take name.');
  const commands = { ffmpeg: await binary('ffmpeg'), ffprobe: await binary('ffprobe') };
  if (!await exists(parent)) await mkdir(parent);
  if (!(await lstat(parent)).isDirectory()) throw new Error('Use a local assets folder without links.');
  const dir = await mkdtemp(join(parent, '.openfilm-render-'));
  let keepFrames = false;
  try {
    const report = await render(dir);
    const movie = await encode(dir, width, height, report, signal, commands);
    signal.throwIfAborted();
    // Only publish a completely decoded, verified file. Never replace a previous take.
    await publish(movie, file);
    return { ...report, output: file, asset: 'assets/' + basename(file), width, height, codec: 'h264', audio: false };
  } catch (error) {
    keepFrames = error.keepFrames === true;
    throw error;
  } finally {
    if (!keepFrames) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
