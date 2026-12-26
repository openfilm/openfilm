// @ts-check
import { library } from 'openfilm/plugin-command';
import { HttpError, inside, readable } from 'openfilm/plugin-server';
import { analyzeRecording } from './server.mjs';
import { planMix } from './server/mix.mjs';
import { recording } from './server/repair.mjs';

/** @typedef {{project:string|null}} Context */
/** @typedef {import('./server/repair.mjs').Settings} Settings */
const files = { HttpError, inside, readable };
const noProject = { ok: false, usage: true, lines: ['Run this in the project folder.'] };
const failure = (/** @type {unknown} */ e) => ({ ok: false, lines: [e instanceof Error ? e.message : String(e)] });
const db = (/** @type {number|null} */ value) => value == null ? 'unavailable' : value.toFixed(1) + ' dBFS';

/** @param {{src:string, stream?:number, from?:number, to?:number}} input @param {Context} context */
export async function analyze(input, { project }) {
  if (!project) return noProject;
  try {
    const { peaks, ranges, ...levels } = await analyzeRecording(files, project, input, AbortSignal.timeout(310_000));
    const { src, stream, from, to, method, activeDb, peakDb, noiseDb } = levels;
    // Keep long recordings out of the agent's context. It can measure a smaller time span for detail.
    const shown = ranges.slice(0, 32).map(([a, b]) => [Number(a.toFixed(3)), Number(b.toFixed(3))]);
    const lines = [
      `${src} · stream ${stream} · ${from}–${to} s`,
      `Active RMS ${db(activeDb)} · Peak ${db(peakDb)} · Estimated noise floor ${db(noiseDb)}`,
      `${method === 'transcript' ? 'Speech' : 'Audible activity'} (source seconds)  ${shown.map(r => r.join('–')).join(', ') || 'none'}`,
    ];
    if (ranges.length > shown.length) lines.push(`Showing ${shown.length} of ${ranges.length} ranges. Measure a shorter interval for more detail.`);
    return { ok: true, lines, data: { ...levels, ranges: shown, rangeCount: ranges.length } };
  } catch (e) { return failure(e); }
}

/** @param {string} id @param {Settings | null} settings @param {Context} context */
async function change(id, settings, { project }) {
  if (!project) return noProject;
  let value = null;
  try {
    const film = /** @type {typeof import('@openfilm/film')} */ (await library('film'));
    const current = await film.readProjectFilm(project);
    if (!current.value) throw new Error(current.problems.join('\n'));
    const track = current.value.tracks.find(t => t.clips.some(c => c.id === id));
    const clip = track?.clips.find(c => c.id === id);
    const link = `${film.FILM_FILE}#${id}`;
    if (!clip) throw new Error(`No clip with ID ${id} in ${film.FILM_FILE}.`);
    if (track?.locked) throw new Error(`${link} is on a locked track.`);
    if (!['sound', 'video'].includes(film.kindOf(clip) ?? '')) throw new Error(`${link} needs to be an audio or video clip.`);
    if (settings) {
      const stream = clip.stream ?? 1;
      const take = await recording(files, project, { src: clip.src, stream, settings, signal: AbortSignal.timeout(29 * 60_000) });
      const saved = await take.render();
      value = { src: saved.src, source: clip.src, stream, settings };
    } else if (!film.audioRepairOf(clip)) {
      return { ok: true, lines: [`${link} already uses the original recording.`], data: { clip: id, link, audioRepair: null, rev: current.rev } };
    }

    // Apply against the revision we read before rendering. Never overwrite a concurrent change to this clip.
    const done = await film.editProjectFilm(project, current.rev, [
      { op: 'props', edits: [{ clip: id, prop: 'audioRepair', value }] },
    ]);
    const lines = [value ? `${link} now uses ${value.src}.` : `${link} now uses the original recording.`];
    return { ok: true, lines, data: { clip: id, link, audioRepair: value, rev: done.rev } };
  } catch (e) {
    const result = failure(e);
    if (value) result.lines.push(`The rendered recording remains at ${value.src}.`);
    return result;
  }
}

/** @param {{clip:string} & Partial<Settings>} input @param {Context} context */
export function repair({ clip, denoise = 80, wind = 0, room = 0, declip = 50 }, context) {
  return change(clip, { denoise, wind, room, declip }, context);
}

/** @param {{clip:string}} input @param {Context} context */
export function restore({ clip }, context) {
  return change(clip, null, context);
}

/** @param {{target?:number, duck?:number}} input @param {Context} context */
export async function mix({ target = -16, duck }, { project }) {
  if (!project) return noProject;
  try {
    const film = /** @type {typeof import('@openfilm/film')} */ (await library('film'));
    const current = await film.readProjectFilm(project);
    if (!current.value) throw new Error(current.problems.join('\n'));
    const { rows, edits, skipped, spoken } = await planMix(film, project, current.value, (src) => readable(project, src), { target, duck });
    const left = skipped.map((one) => `Could not be read: ${one}`);
    if (!spoken) return { ok: true, lines: ['Nobody speaks in this film: nothing changed.', ...left], data: { clips: rows, changed: 0, rev: current.rev } };
    const rev = edits.length ? (await film.editProjectFilm(project, current.rev, [{ op: 'props', edits }])).rev : current.rev;
    const lines = rows.map((row) => [
      `${film.FILM_FILE}#${row.clip}`, row.is,
      row.locked ? 'locked, left as it was' : row.lufs === null ? 'silent' : row.keyed ? 'keeps its volume over time' : `volume ${row.from} → ${row.volume}${row.short ? ` (as loud as it goes, still under ${target} LUFS)` : ''}`,
      ...(row.duck ? [`${row.duck} dB lower while someone speaks`] : []),
    ].join(' · '));
    return { ok: true, lines: [...lines, ...left, edits.length ? 'Written as one step of the film\'s history.' : 'Already so: nothing changed.'], data: { clips: rows, changed: new Set(edits.map((e) => e.clip)).size, rev } };
  } catch (e) { return failure(e); }
}
