/**
 * Creator Studio can prepare one of the user's exports or a video they picked. The renderer cannot grant access
 * by sending a path. Keep grants outside projects and check file identity again after a restart or a decode.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { iconSize } from './browser-policy.mjs';
import { creatorPages } from 'openfilm/kernel/social-profiles';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { createVariants } from './social-variants.mjs';

const run = promisify(execFile);
const formats = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi'];
// Some upload and dashboard pages share a host with arbitrary posts and redirects.
// Allow only the fixed entry points rendered by Studio.
const externalPages = new Set(Object.values(creatorPages).flatMap(({ homeUrl, uploadPath, managementUrl }) =>
  [homeUrl, homeUrl + uploadPath, managementUrl]));
// Only self-contained video containers, including when someone gave a playlist a movie extension.
const input = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi'];
const hash = value => createHash('sha256').update(value).digest('hex');
const videoPath = file => typeof file === 'string' && file.length < 32768 && !file.includes('\0') && isAbsolute(file)
  && formats.includes(extname(file).slice(1).toLowerCase());

async function identity(file, expected) {
  const s = await lstat(file, { bigint: true });
  if (!s.isFile() || !s.size) return null;
  const fields = [s.dev, s.ino, s.birthtimeNs, s.mtimeNs, s.size].map(String);
  // The receipt's name already scopes approval to this exact path. Expose a
  // path-free identity including change time, even if an edit restored mtime.
  const stamp = hash(JSON.stringify([...fields, String(s.ctimeNs)]));
  // Existing private receipts included the path and did not record ctime.
  if (expected && expected !== stamp && expected !== hash(JSON.stringify([file, ...fields]))) return null;
  return { bytes: Number(s.size), modified: Number(s.mtimeNs) / 1e6, stamp };
}

// The private grant still checks the actual file identity. Keep the same
// fingerprint on recent drafts so re-granting a path cannot retarget a post.
// Legacy drafts had size and mtime only.
export function matchesVideo(source, info) {
  return !!info && videoPath(source?.path) && Number.isSafeInteger(source.bytes) && source.bytes > 0 &&
    Number.isFinite(source.modified) && source.bytes === info.bytes && source.modified === info.modified &&
    (!Object.hasOwn(source, 'stamp') || (typeof source.stamp === 'string' && !!source.stamp && source.stamp === info.stamp));
}

function displayedSize(stream) {
  const [num, den] = (stream.sample_aspect_ratio ?? '').split(':').map(Number);
  const w = num > 0 && den > 0 ? Math.round(stream.width * num / den) : stream.width;
  const h = stream.height;
  if (![w, h].every(x => Number.isSafeInteger(x) && x > 0)) return null;
  const angle = stream.side_data_list?.find(data => Number.isFinite(data.rotation))?.rotation ?? Number(stream.tags?.rotate ?? 0);
  return Math.abs(angle % 180) === 90 ? { width: h, height: w } : { width: w, height: h };
}

export function createSocialMedia({ dataDir, studioApi, env }) {
  const folder = join(dataDir, 'social-video-grants');
  const receipt = file => join(folder, hash(file));

  async function grant(file, job) {
    if (!videoPath(file)) return null;
    const info = await identity(file);
    if (!info) return null;
    // A receipt can outlive the export. Multiple outputs may include subtitles, so their combined size is not the video's.
    if (job && (info.modified > job.finishedAt + 2000 || (job.outputs.length === 1 && job.bytes != null && info.bytes !== job.bytes))) return null;
    await mkdir(folder, { mode: 0o700, recursive: true });
    await writeFile(receipt(file), info.stamp, { mode: 0o600 });
    return file;
  }

  async function allowed(file) {
    if (!videoPath(file)) return null;
    const stamp = await readFile(receipt(file), 'utf8').catch(() => null);
    if (!stamp) return null;
    return identity(file, stamp).catch(() => null);
  }

  async function exportsOf(projectId) {
    if (typeof projectId !== 'string' || !/^[\w-]{6,40}$/.test(projectId)) return [];
    const { exports } = await studioApi(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/exports?view=history`);
    return exports.filter(job => job.project === projectId && job.status === 'done' && job.kind === 'video' && !job.ask?.clip
      && typeof job.id === 'string' && Number.isSafeInteger(job.finishedAt) && videoPath(job.outputs?.[0]));
  }
  const source = job => ({ projectId: job.project, jobId: job.id, path: job.outputs[0], name: job.name, finishedAt: job.finishedAt });

  async function decode(file, bin, args, signal) {
    const info = await allowed(file);
    if (!info) return null;
    const { stdout } = await run(bin, ['-v', 'error', ...args], {
      env, signal, encoding: 'buffer', windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024,
    });
    return (await allowed(file))?.stamp === info.stamp ? { stdout, info } : null;
  }

  async function probe(file, signal) {
    const result = await decode(file, 'ffprobe', [
      ...input, '-select_streams', 'V:0', '-show_entries',
      'stream=codec_type,codec_name,width,height,sample_aspect_ratio,duration,avg_frame_rate:stream_tags=rotate:stream_side_data=rotation:format=duration',
      '-of', 'json', '-i', file,
    ], signal);
    if (!result) return null;
    const { streams, format } = parseFfprobeJson(result.stdout);
    const video = streams?.[0];
    const duration = Number(video?.duration) || Number(format?.duration);
    if (video?.codec_type !== 'video' || !Number.isFinite(duration) || duration <= 0) return null;
    const size = displayedSize(video);
    if (!size) return null;
    const [num, den] = (video.avg_frame_rate ?? '').split('/').map(Number);
    const last = Math.max(0, duration - (num > 0 && den > 0 ? den / num : 1 / 24) - 0.001);
    return { metadata: { ...result.info, ...size, codec: video.codec_name, duration }, last };
  }

  const image = (file, seconds) => decode(file, 'ffmpeg', [
    '-nostdin', '-ss', String(seconds), ...input, '-i', file, '-map', '0:V:0', '-an', '-sn', '-dn', '-frames:v', '1',
    // A browser treats the JPEG as square pixels. Fit the displayed aspect,
    // including anamorphic sources, inside the same 1920-pixel bounds.
    '-vf', "scale=w='max(1,round(min(1920,min(ih,1920)*dar)))':h='max(1,round(min(min(ih,1920),1920/dar)))',setsar=1",
    '-q:v', '3', '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-f', 'image2pipe', 'pipe:1',
  ]);

  return {
    allowed,
    variants: createVariants({ dataDir, env, input, allowed, grant, probe, matchesVideo,
      revoke: file => rm(receipt(file), { force: true }) }),
    picked: file => grant(file).catch(() => null),
    async recent(projectId) {
      const jobs = await exportsOf(projectId);
      return jobs.sort((a, b) => b.finishedAt - a.finishedAt).map(source);
    },
    async authorizeExport(asked) {
      const jobs = await exportsOf(asked?.projectId);
      const job = jobs.find(j => j.id === asked.jobId && j.outputs[0] === asked.path && j.finishedAt === asked.finishedAt);
      return job && await grant(job.outputs[0], job) ? source(job) : null;
    },
    async inspect(file) {
      return (await probe(file))?.metadata ?? null;
    },
    async frame(file, seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) return null;
      let result = await image(file, seconds);
      // The last frame of a 12 fps film starts earlier than the end of a 30 fps scrubber.
      if (result && !result.stdout.length) {
        const end = await probe(file);
        if (end && seconds > end.last && seconds <= end.metadata.duration) result = await image(file, end.last);
      }
      return result?.stdout.length ? 'data:image/jpeg;base64,' + result.stdout.toString('base64') : null;
    },
  };
}

/** The JPEG supplied by coverJPEG (Cover.tsx), bounded before decoding. Buffer's own base64 parser tolerates junk. */
export function coverOf(url, nativeImage) {
  const prefix = 'data:image/jpeg;base64,';
  if (typeof url !== 'string' || url.length > 440_000 || !url.startsWith(prefix)) return null;
  const encoded = url.slice(prefix.length);
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 12 || bytes.toString('base64') !== encoded || bytes.readUIntBE(0, 3) !== 0xffd8ff
    || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return null;
  const side = iconSize(bytes);
  if (!side || side > 1600) return null;
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  if (!width || !height || Math.max(width, height) !== side) return null;
  const icon = side > 64 ? image.resize(width > height ? { width: 64 } : { height: 64 }) : image;
  return { bytes, icon };
}

/** Only trusted Studio top frames get these operations. An embedded website has neither this preload nor that identity. */
export function registerSocialMediaIpc({ ipcMain, app, dialog, shell, nativeImage, fromPage, windowOf, ...options }) {
  const media = createSocialMedia(options);
  ipcMain.handle('desktop:social:open', async (event, url) => {
    if (!fromPage(event) || !externalPages.has(url)) throw new Error('Invalid creator page');
    await shell.openExternal(url);
  });
  const handle = (name, failure, fn) => ipcMain.handle('desktop:social:' + name, async (event, arg) => {
    if (!fromPage(event)) return failure;
    try { return await fn(arg, event); } catch { return failure; }
  });
  handle('recent', [], media.recent);
  handle('authorize-export', null, media.authorizeExport);
  handle('pick-video', null, async (_, event) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(windowOf(event), {
      properties: ['openFile'], filters: [{ name: 'MP4, MOV, M4V, WebM, MKV, AVI', extensions: formats }],
    });
    return canceled ? null : media.picked(filePaths[0]);
  });
  handle('drop-video', null, media.picked);
  handle('inspect', null, media.inspect);
  handle('derive', null, (args, event) => media.variants.derive(args, event.sender));
  handle('cancel-derive', undefined, (id, event) => media.variants.cancel(id, event.sender));
  app.once('will-quit', () => media.variants.stop());
  handle('frame', null, value => media.frame(value?.path, value?.seconds));
  // Keep the file available while the receiving browser is preparing its upload, even after the drag ends.
  const folders = new Set();
  const discard = dir => {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* the receiving app may still hold it */ }
    folders.delete(dir);
  };
  app.once('will-quit', () => { for (const dir of folders) discard(dir); });
  ipcMain.on('desktop:social:drag-cover', (event, dataURL) => {
    if (!fromPage(event) || event.sender.isDestroyed()) return;
    let dir;
    try {
      const cover = coverOf(dataURL, nativeImage);
      if (!cover) return;
      if (folders.size >= 64) discard(folders.values().next().value);
      dir = mkdtempSync(join(app.getPath('temp'), 'openfilm-cover-'));
      folders.add(dir);
      const file = join(dir, 'cover.jpg');
      writeFileSync(file, cover.bytes, { flag: 'wx', mode: 0o600 });
      event.sender.startDrag({ file, icon: cover.icon });
    } catch { if (dir) discard(dir); }
  });
  ipcMain.on('desktop:social:drag-video', async (event, source) => {
    if (!fromPage(event)) return;
    try {
      const file = typeof source === 'string' ? source : source?.path;
      const info = await media.allowed(file);
      if (!info || (typeof source !== 'string' && !matchesVideo(source, info))) return;
      const icon = await app.getFileIcon(file);
      if (!event.sender.isDestroyed() && fromPage(event) && (await media.allowed(file))?.stamp === info.stamp) {
        event.sender.startDrag({ file, icon });
      }
    } catch { /* the movie or its window went away */ }
  });
  return media;
}
