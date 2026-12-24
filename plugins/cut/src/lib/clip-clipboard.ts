/**
 * What was copied on the timeline (⌘C, the menus), one clipboard for the page: a project's timelines are pages kept in
 * the window together (openfilm/studio keepPages), each with its own editor, and a copy on one is pasted on another,
 * as an editor's sequences take each other's clips. Each editor kept its own before, so a paste on the timeline shown
 * next said there was nothing to paste.
 *
 * A paste on the film it was copied from finds the clips by their id there (lib/timeline-clipboard), as before. On
 * another of the project's timelines every clip is pasted as it was copied, its file named from there (a timeline's
 * film is in `timelines/<name>/`: the project's `assets/a.mp4` is `../../assets/a.mp4` in it), and the keyframes its
 * style plays come with it when that film has none of that name. A film whose place in the project is not known (a
 * compound clip's, a cover's) pastes only what was copied in it.
 */
import * as React from 'react';
import { mapClipSources, srcInto, srcOutOf, type Clip, type ClipboardTracks, type Op, type TimelineClipboardItem } from '@openfilm/film/page';
import type { KeptCue } from '@openfilm/film/page';

export type CopiedClips = {
  /** the project (timeline) the clips were copied in */
  project: string;
  /** its film's folder in the project: '' the main film, `timelines/<name>`; null where that is not known */
  folder: string | null;
  items: readonly TimelineClipboardItem[];
  /** The original rows, including any that a cut will empty and remove. */
  sourceTracks: ClipboardTracks;
  /** the clips as film.html had them then, by id */
  clips: ReadonlyMap<string, Clip>;
  /** the caption cues as their files had them then, by their clip id */
  cues: ReadonlyMap<string, KeptCue>;
  /** the film's keyframes then, by name (those the clips play go with them to another film) */
  keyframes: Readonly<Record<string, string>>;
};

let copied: CopiedClips | null = null;
const told = new Set<() => void>();

export const copiedClips = {
  get: (): CopiedClips | null => copied,
  /** What was copied last (null: emptied, layers were copied since). */
  set(next: CopiedClips | null): void {
    if (next === copied) return;
    copied = next;
    for (const listener of [...told]) listener();
  },
  subscribe(listener: () => void): () => void {
    told.add(listener);
    return () => { told.delete(listener); };
  },
};

/** What was copied, followed (React). */
export function useCopiedClips(): CopiedClips | null {
  return React.useSyncExternalStore(copiedClips.subscribe, copiedClips.get, copiedClips.get);
}

/**
 * What a paste in the film of `project` (in `folder`) takes of what was copied: all of it in its own film; in another
 * of the project's films, the clips moved to be named from there (`moved`); none where either film's place is not known.
 */
export function copiedFor(board: CopiedClips | null, project: string, folder: string | null): { board: CopiedClips; moved: boolean } | null {
  if (!board || !board.items.length) return null;
  if (board.project === project) return { board, moved: false };
  if (board.folder === null || folder === null) return null;
  return { board, moved: board.folder !== folder };
}

/** A clip copied in the film in `from`, as the film in `to` names its file. */
export function clipMoved(clip: Clip, from: string, to: string): Clip {
  if (from === to || typeof clip.src !== 'string') return clip;
  return mapClipSources(clip, src => srcInto(srcOutOf(src, from), to));
}

/**
 * The keyframes the clips play that the film pasted into does not have, as one op (none: null). Played: named in the
 * clip's style (a preset's, or the clip's own `<id>--…`).
 */
export function keyframesFor(clips: readonly Clip[], copiedKeyframes: Readonly<Record<string, string>>, has: Readonly<Record<string, string>> | undefined): Op | null {
  const set: Record<string, string> = {};
  for (const clip of clips) {
    const style = typeof clip.style === 'string' ? clip.style : '';
    if (!style) continue;
    for (const [name, body] of Object.entries(copiedKeyframes)) {
      if (has?.[name] != null || set[name] != null) continue;
      if (new RegExp(`(^|[\\s,:;])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[\\s,;])`).test(style)) set[name] = body;
    }
  }
  return Object.keys(set).length ? { op: 'keyframes', set } : null;
}
