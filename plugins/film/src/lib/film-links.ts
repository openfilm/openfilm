/**
 * Links to the film (`film.html#…`, lib/links in the editor): the app's command a link stands for (`filmCommandOf`: a
 * moment sought, a stretch lit, a part of the picture shown, a clip selected), the link a command of the film's stands
 * for (`filmLinkOfCommand`, which the film library gives the editor: studio/parts `link.ofCommand`), and what the chat
 * names a link to the film by (`filmRefOfLink`).
 */
import { links, type StageBox } from 'openfilm/studio';
import type { FilmRef } from './film-references.ts';

/**
 * What the edit is asked to show of the film (a link to it opened, a reference to one of its things pressed in the
 * chat): a clip selected (by its film.html id, or its place), a moment, a stretch briefly lit, a box on the picture shown
 * at its moment, a track, a subtitle line (its span marked, the subtitle panel open on it).
 */
export type FilmCommand =
  | { type: 'select-clip'; id?: string | null; loc?: string | null; seek?: boolean }
  | { type: 'seek'; time: number }
  | { type: 'show-range'; start: number; end: number }
  | { type: 'show-box'; time: number; box: StageBox }
  | { type: 'show-track'; track: number }
  | { type: 'show-subtitle'; start: number; end: number };
import { FILM_FILE } from '../../lib/film-doc.mjs';

/** The film's own file. */
export const FILM = FILM_FILE;

const seconds = (t: number) => String(Number(t.toFixed(6)));
const timeOf = links.time;
const boxOf = links.box;
const parseLink = links.parse;

/**
 * What the edit does for a link to the film (the app's command it stands for): a moment sought, a stretch lit with the
 * playhead at its start, a clip selected (by its id, else by its place) and the playhead at its start. Null for the
 * film itself, or `#t=` that is not a time.
 */
export function filmCommandOf(fragment: string | null): FilmCommand | null {
  if (!fragment) return null;
  if (/(?:^|&)(?:t|xywh)=/.test(fragment)) {
    const time = timeOf(fragment);
    if (!time) return null;
    const box = boxOf(fragment);
    if (box) return { type: 'show-box', time: 'at' in time ? time.at : time.start, box };
    return 'at' in time ? { type: 'seek', time: time.at } : { type: 'show-range', start: time.start, end: time.end };
  }
  return { type: 'select-clip', id: fragment, loc: `${FILM}#${fragment}`, seek: true };
}

/**
 * The link a command of the film's stands for: a clip selected with the playhead taken to it, a moment, a stretch, a
 * part of the picture at a moment. Null for the others (a clip selected where the playhead is), and for what is not
 * the film's.
 */
export function filmLinkOfCommand(given: FilmCommand | { type: string }): string | null {
  const command = given as FilmCommand;
  switch (command.type) {
    case 'select-clip':
      if (!command.seek) return null;
      if (command.id) return `${FILM}#${encodeURIComponent(command.id)}`;
      return command.loc?.startsWith(`${FILM}#`) ? command.loc : null;
    case 'seek':
      return Number.isFinite(command.time) ? `${FILM}#t=${seconds(Math.max(0, command.time))}` : null;
    case 'show-range': {
      if (!Number.isFinite(command.start) || !Number.isFinite(command.end)) return null;
      const start = Math.max(0, Math.min(command.start, command.end)), end = Math.max(0, command.start, command.end);
      return end > start ? `${FILM}#t=${seconds(start)},${seconds(end)}` : `${FILM}#t=${seconds(start)}`;
    }
    case 'show-box': {
      const { time, box } = command;
      if (!Number.isFinite(time) || !box || ![box.x, box.y, box.w, box.h].every(Number.isFinite) || !(box.w > 0 && box.h > 0)) return null;
      return `${FILM}#t=${seconds(Math.max(0, time))}&xywh=${[box.x, box.y, box.w, box.h].map((v) => seconds(Math.round(v * 100) / 100)).join(',')}`;
    }
    default:
      return null;
  }
}

/**
 * The thing a link to the film names, as one of the edit's own (what the agent points back at in its reply): a part
 * of the picture at a moment, a moment, a stretch, a clip by its id (`clip`: the film's clip of that id, when it has
 * one). Null for the film itself, and for what is not a link to the film.
 */
export function filmRefOfLink(link: string, clip?: (id: string) => FilmRef | null): FilmRef | null {
  const read = parseLink(link);
  if (!read || read.path !== FILM || !read.fragment) return null;
  const time = timeOf(read.fragment);
  const box = boxOf(read.fragment);
  if (time) {
    const at = 'at' in time ? time.at : time.start;
    if (box) return { kind: 'region', time: at, box, clipIds: [], texts: [] };
    return 'at' in time ? { kind: 'time', time: at } : { kind: 'range', start: time.start, end: time.end, clipIds: [] };
  }
  if (/[=&]/.test(read.fragment)) return null;
  let id = read.fragment;
  try { id = decodeURIComponent(id); } catch { /* as written */ }
  if (!/^[^\s"'<>`]{1,120}$/.test(id)) return null;
  return clip?.(id) ?? { kind: 'clip', id, loc: null, label: id, clipKind: 'mg', src: null, start: 0, end: 0 };
}
