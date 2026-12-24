/**
 * Local delivery copies of an already exported or picked movie. Opening its project
 * and exporting again could silently include subsequent edits. Only the desktop
 * chooses the destination, dimensions, FFmpeg options and cache identity.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const sizes = new Map([
  ['16:9', [1920, 1080]], ['9:16', [1080, 1920]], ['4:5', [1080, 1350]],
  ['3:4', [1080, 1440]], ['1:1', [1080, 1080]],
]);
const MiB = 1024 * 1024;
const uuid = id => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);

// Match the editor's full-picture and centered-crop modes. Use the displayed
// size (including display rotation and sample aspect), then output square pixels.
function filter({ width, height }, w, h, fill) {
  const cover = fill === 'cover';
  const factor = (cover ? Math.max : Math.min)(w / width, h / height);
  const even = x => Math.max(2, Math.round(x * factor / 2) * 2);
  const x = even(width), y = even(height);
  if (x > 8192 || y > 8192) return null;
  const fit = cover ? 'crop=' + w + ':' + h : 'pad=' + w + ':' + h + ':(ow-iw)/2:(oh-ih)/2:color=black';
  return 'scale=' + x + ':' + y + ':flags=lanczos,' + fit + ',setsar=1';
}

async function space(dir) {
  const disk = await statfs(dir);
  return disk.bavail * disk.bsize;
}

async function encode(env, args, dir, timeout, signal) {
  signal.throwIfAborted();
  const child = spawn('ffmpeg', args, { env, windowsHide: true, stdio: 'ignore' });
  const cancel = () => { if (child.exitCode === null) child.kill('SIGKILL'); };
  signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, timeout);
  const monitor = setInterval(() => {
    void space(dir).then(free => { if (free < 256 * MiB) cancel(); }, cancel);
  }, 2000);
  try {
    // Wait for file handles to be released even when cancelled on Windows.
    return await new Promise(resolve => {
      child.once('error', () => resolve(false));
      child.once('close', code => resolve(code === 0 && !signal.aborted));
    });
  } finally {
    clearInterval(monitor);
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

export function createVariants({ dataDir, env, input, allowed, grant, revoke, matchesVideo, probe }) {
  const root = join(dataDir, 'social-video-variants');
  async function render({ source, frame, fill }, signal) {
    const info = await allowed(source?.path);
    if (!matchesVideo(source, info)) return null;
    const original = async () => !signal.aborted && (await allowed(source.path))?.stamp === info.stamp;
    const [w, h] = sizes.get(frame);
    const key = createHash('sha256').update(JSON.stringify([1, info.stamp, w, h, fill])).digest('hex');
    const name = 'video-' + w + 'x' + h + '-' + fill + '-' + key.slice(0, 8) + '.mp4';
    const group = join(root, key);
    await mkdir(root, { mode: 0o700, recursive: true });
    if (!(await lstat(root)).isDirectory()) return null;
    await mkdir(group, { mode: 0o700, recursive: true });
    if (!(await lstat(group)).isDirectory()) return null;
    // Never overwrite a previously delivered file, even when the user edited it
    // or re-selected it in the file picker. Build a new copy in that case.
    for (const item of await readdir(group, { withFileTypes: true })) {
      if (!item.isDirectory() || !/^copy-[A-Za-z0-9]{6}$/.test(item.name)) continue;
      const dir = join(group, item.name);
      const path = join(dir, name);
      const mark = await readFile(join(dir, 'ready'), 'utf8').catch(() => null);
      if (!mark || (await allowed(path))?.stamp !== mark) continue;
      const meta = (await probe(path, signal))?.metadata;
      if (meta?.stamp === mark && await original()) return { path, name, ...meta };
    }
    const movie = (await probe(source.path, signal))?.metadata;
    if (movie?.stamp !== info.stamp) return null;
    const vf = filter(movie, w, h, fill);
    // Account for the peak video bitrate, audio, container and finalization.
    // A duration mismatch or file-size stop cannot produce a valid delivery.
    const maxBytes = Math.ceil(movie.duration * 2_000_000) + 32 * MiB;
    if (!vf || !Number.isSafeInteger(maxBytes) || await space(group) < maxBytes + 512 * MiB) return null;
    const dir = await mkdtemp(join(group, 'copy-'));
    const temp = join(dir, 'building.tmp');
    const path = join(dir, name);
    let complete = false;
    try {
      if (!await original()) return null;
      const args = ['-v', 'error', '-nostdin', '-n', '-xerror', '-filter_threads', '2', ...input, '-i', source.path,
        '-map', '0:V:0', '-map', '0:a:0?', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1',
        '-vf', vf, '-c:v', 'libx264', '-threads:v', '4', '-preset', 'fast', '-crf', '18',
        '-pix_fmt', 'yuv420p', '-maxrate', '12M', '-bufsize', '24M', '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
        '-fs', String(maxBytes), '-movflags', '+faststart', '-f', 'mp4', temp];
      const timeout = Math.min(6 * 3600_000, Math.ceil(movie.duration * 10_000) + 120_000);
      if (!await encode(env, args, group, timeout, signal) || !await original()) return null;
      const file = await lstat(temp);
      if (!file.isFile() || !file.size || file.size >= maxBytes - MiB) return null;
      await chmod(temp, 0o600);
      await rename(temp, path);
      if (!await grant(path)) return null;
      const result = (await probe(path, signal))?.metadata;
      if (result?.width !== w || result.height !== h || result.codec !== 'h264' ||
          Math.abs(result.duration - movie.duration) > 0.25 || !await original()) return null;
      await writeFile(join(dir, 'ready'), result.stamp, { flag: 'wx', mode: 0o600 });
      if (signal.aborted) return null;
      complete = true;
      return { path, name, ...result };
    } finally {
      if (!complete) {
        await revoke(path).catch(() => {});
        await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
      }
    }
  }

  // Serialize within this desktop. A second request for the same bytes and
  // framing sees the first one's verified cache entry, without a second encode.
  const pending = new Map();
  let running = false;
  async function drain() {
    if (running) return;
    running = true;
    try {
      for (const job of pending.values()) {
        job.started = true;
        const result = await render(job.request, job.controller.signal).catch(() => null);
        job.finish(result);
      }
    } finally { running = false; }
  }
  return {
    derive(request, sender) {
      const id = request?.requestId;
      if (!uuid(id) || pending.has(id) || pending.size >= 8 || sender.isDestroyed() ||
          !sizes.has(request.frame) || !['contain', 'cover'].includes(request.fill)) return null;
      const { promise, resolve } = Promise.withResolvers();
      const controller = new AbortController();
      const job = {
        request, sender, controller, started: false,
        cancel() {
          controller.abort();
          if (!job.started) job.finish(null);
        },
        finish(value) {
          pending.delete(id);
          sender.removeListener('destroyed', job.cancel);
          sender.removeListener('did-navigate', job.cancel);
          resolve(controller.signal.aborted ? null : value);
        },
      };
      sender.once('destroyed', job.cancel);
      sender.once('did-navigate', job.cancel);
      pending.set(id, job);
      void drain();
      return promise;
    },
    cancel(id, sender) {
      const job = pending.get(id);
      if (job?.sender === sender) job.cancel();
    },
    stop() { for (const job of pending.values()) job.cancel(); },
  };
}
