// Local editor sessions use a per-launch directory and atomic files, with no network listener.
// A session survives an idle restart of the MCP process.
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { link, lstat, mkdir, mkdtemp, readFile, readdir, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { localPath, readText } from './project-tools.mjs';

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

export async function openSession({ project, app, args, cwd, env: options = {}, signal }) {
  const session = token(), dir = directory(session);
  signal.throwIfAborted();
  await mkdir(dir, { mode: 0o700 });
  const env = { ...process.env, ...options, OPENFILM_SESSION_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  let child;
  try {
    child = spawn(app, args, {
      cwd, detached: true, stdio: 'ignore', windowsHide: false, shell: false, env,
    });
    await new Promise((resolve, reject) => { child.once('error', reject); child.once('spawn', resolve); });
  } catch (error) {
    await rmdir(dir).catch(() => {});
    throw error;
  }
  child.unref();
  const ready = await receive(join(dir, 'ready.json'), child.pid, signal, 200000).catch(async error => {
    if (alive(child.pid)) throw new Error(error.message + ' Check editor PID ' + child.pid +
      '. If the editor starts, the OpenFilm session is ' + session + '.');
    await rmdir(dir).catch(() => {});
    throw error;
  });
  if (ready.pid !== child.pid || ready.session !== session || relative(project, localPath(ready.project))) {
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

export async function sessionRequest(session, request, signal) {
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

const exec = promisify(execFile);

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
  const options = { signal, cwd: dir, windowsHide: true, timeout: 90000, maxBuffer: 1024 * 1024 };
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
    await link(movie, file);
    return { ...report, output: file, asset: 'assets/' + basename(file), width, height, codec: 'h264', audio: false };
  } catch (error) {
    keepFrames = error.keepFrames === true;
    throw error;
  } finally {
    if (!keepFrames) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
