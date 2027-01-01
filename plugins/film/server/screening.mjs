// @ts-check
/** Local movies for private screenings. Only send a movie made by Studio for this request. */
import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { FILM_RENDER_MAX_BYTES as LIMIT } from 'openfilm/kernel/server/community-share';
import { beginScreening, HttpError, listProjects } from 'openfilm/plugin-server';
import { FILM_FILE, readFilmFile } from '../lib/film-doc.mjs';
import { readProjectSettings } from './project-settings.mjs';

// One progressive MP4, including for an optional contest copy. Keep 720p but bound the
// download rate for short films and projects whose duration Studio has not learned yet.
const VIDEO_RATE = 2_400_000;

/** How long a rendered film is, in seconds; 0 when it cannot be told. @param {string} file @param {AbortSignal} signal */
async function lengthOf(file, signal) {
  try {
    const { stdout } = await promisify(execFile)('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file],
      { signal, timeout: 20_000, killSignal: 'SIGKILL', windowsHide: true });
    return Number(parseFfprobeJson(stdout).format?.duration) || 0;
  } catch { return 0; }
}

/** @typedef {Awaited<ReturnType<typeof listProjects>>[number]} Project */
/** @param {Project} project */
async function hasFilm(project) {
  if (project.missing) return false;
  try {
    return (await lstat(project.path)).isDirectory() && (await lstat(join(project.path, FILM_FILE))).isFile();
  } catch { return false; }
}

/**
 * Preserve the frame shape, audio, visible captions and motion blur. The known duration is
 * only a hint. As in sizeTargetBitrate, leave room for the AAC track, container and peaks.
 * @param {string} timeline @param {number | undefined} duration
 * @param {Awaited<ReturnType<typeof readProjectSettings>>} settings
 * @returns {import('./exports.mjs').VideoAsk}
 */
function screeningVideo(timeline, duration, settings) {
  const stage = readFilmFile(timeline).doc?.stage;
  const shortEdge = stage ? Math.min(stage.w, stage.h, 720) : 720;
  const bitrate = duration && duration > 0
    ? Math.max(100_000, Math.min(VIDEO_RATE, Math.floor((LIMIT * 8 * 0.995 / duration - 192_000) * 0.95)))
    : VIDEO_RATE;
  const blur = settings.motionBlur;
  return {
    kind: 'video', codec: 'h264', audio: true, shortEdge,
    bitrate, maxrate: bitrate,
    ...(blur?.enabled ? { samples: blur.samples, shutter: blur.shutter } : {}),
  };
}

/**
 * @param {Pick<ReturnType<typeof import('./exports.mjs').createExports>, 'temporaryVideo'>} queue
 * @param {typeof listProjects} [projects]
 * @param {typeof beginScreening} [begin]
 * @param {typeof lengthOf} [measure]
 * @returns {Record<string, import('openfilm/plugin-server').PluginHandler>}
 */
export function screeningRoutes(queue, projects = listProjects, begin = beginScreening, measure = lengthOf) {
  /** @type {Map<string, number>} */
  const pending = new Map();
  return {
    'GET /festival/screening-projects': async () => {
      const listed = await projects({ listedOnly: true });
      const films = await Promise.all(listed.map(hasFilm));
      return { projects: listed.filter((_, i) => films[i]).map(({ id, name }) => ({ id, name })) };
    },
    'GET /festival/screening-export/:project': async ({ params }) => ({ progress: pending.get(params.project) ?? 0 }),
    'POST /festival/screening-share/:project': async ({ params, req, res, url }) => {
      if (url.search || req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0)
        throw new HttpError(400, 'Choose a local project.', { code:'invalid_media' });
      const { project: id } = params;
      if (pending.has(id)) throw new HttpError(409, 'This project is already being exported for a screening.', { code:'export_in_progress' });
      const abort = new AbortController();
      const disconnect = () => { if (!res.writableFinished) abort.abort(); };
      res.once('close', disconnect);
      pending.set(id, 0);
      try {
        // Recheck the list at export time. Never accept a project path, destination or render options.
        const project = (await projects({ listedOnly: true })).find(p => p.id === id);
        if (!project || !await hasFilm(project)) throw new HttpError(404, 'Choose a listed project with a film.');
        const upload = await begin(req.headers['x-openfilm-account']);
        const settings = await readProjectSettings(project.path);
        let timeline = '', ref = '';
        /* the length Studio knew is from before the last edit, or none: a film that came out too large for it is made once more */
        let duration = project.duration, again = false;
        do {
          const known = duration ?? 0;
          again = false;
          await queue.temporaryVideo(project, text => {
            timeline = text;
            return screeningVideo(text, duration, settings);
          }, undefined, abort.signal, async file => {
            const rendered = await lstat(file);
            if (!rendered.isFile() || !rendered.size) throw new HttpError(422, 'No film to send.', { code:'export_failed' });
            if (rendered.size > LIMIT) {
              const length = duration === project.duration ? await measure(file, abort.signal) : 0;
              if (length <= known + 1) throw new HttpError(413, 'The film exceeds 4 GB.', { code:'too_large' });
              duration = length;
              again = true;
              return;
            }
            pending.set(id, 0.75);
            ref = await upload(id, timeline, file, abort.signal, f => pending.set(id, 0.75 + f * 0.25));
          }, fraction => pending.set(id, fraction * 0.75));
        } while (again);
        return { ref };
      } catch (error) {
        if (abort.signal.aborted) return;
        if (error instanceof HttpError) throw error;
        throw new HttpError(422, 'The screening export failed.', { code:'export_failed' });
      } finally {
        res.off('close', disconnect);
        pending.delete(id);
      }
    },
  };
}
