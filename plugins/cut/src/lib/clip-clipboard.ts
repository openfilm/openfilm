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
import { clipIdFor, declarations, mapClipSources, srcInto, srcOutOf, withDeclarations, type Clip, type ClipboardTracks, type Op, type OutsideStep, type TimelineClipboardItem } from '@openfilm/film/page';
import type { KeptCue } from '@openfilm/film/page';
import { chainOf, isImportedLut, lutParts, ownIn, withChain } from 'openfilm/color';
import { fixedLayers, recorded } from './match-path.mjs';
import type { ColorFile } from './clip-color.ts';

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
  /** Read at copy time, even if the source is later cut, edited or closed. */
  colors?: Promise<ReadonlyMap<string, string> | string>;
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

/** A query is not part of a file's name; a literal # is. */
const filePath = (url: string) => url.split('?')[0]!;
const importedLut = (url: string) => isImportedLut(url.replace(/#/g, '%23'));

/** Only the effective chain names files, plus the originals that keep mixed LUTs editable. */
export function copyColors(clips: Iterable<Clip>, read: (path: string) => Promise<{ text: string }>): CopiedClips['colors'] {
  const urls = new Set<string>();
  for (const clip of clips) for (const url of chainOf(clip.style)) {
    urls.add(url);
    if (importedLut(url)) urls.add(lutParts(filePath(url)).file);
  }
  if (!urls.size) return;
  return Promise.all([...urls].map(async url => {
    const path = filePath(url);
    if (!/\.(ctf|clf|cube)$/i.test(path)) throw new Error(`Unsupported color file: ${url}`);
    return [url, (await read(path)).text] as const;
  })).then(rows => new Map(rows), (e: unknown) => e instanceof Error ? e.message : String(e));
}

type MovedColors = { id: string; paths: ReadonlyMap<string, string> };
export type ColorCopy = { url: string; path: string };

/** Reserve the same ids as insert, in insertion order. Keep transform basenames (input/output/filter roles),
 * imported LUTs under looks/luts, and private files directly under looks. Every write is create-only. */
export function movedColors(clip: Clip, used: Set<string>, files: ColorCopy[]): MovedColors {
  const id = clipIdFor(clip.src, used);
  used.add(id);
  const paths = new Map<string, string>();
  for (const url of new Set(chainOf(clip.style))) {
    const source = filePath(url);
    const name = source.split('/').pop()!;
    const key = crypto.randomUUID();
    const role = /^(shot|match)-.*\.ctf$/i.exec(name)?.[1]?.toLowerCase();
    const lut = importedLut(url) ? lutParts(source) : null;
    const path = role ? `looks/${role}-${key}.ctf` : lut ? `looks/luts/${key}-${name}` : `looks/paste-${key}/${name}`;
    paths.set(url, path);
    files.push({ url, path });
    if (lut && lut.file !== source) {
      const original = lut.file.split('/').pop()!;
      files.push({ url: lut.file, path: `looks/luts/${key}-${original}` });
    }
  }
  return { id, paths };
}

/** Nothing is written until every referenced file is available. The file journal owns retries and rollback. */
export async function pasteWithColors(
  snapshot: CopiedClips['colors'], files: ColorCopy[],
  write: (files: ColorFile[]) => Promise<Required<OutsideStep> | string>,
  captions: () => Promise<OutsideStep | null | string>,
  edit: (step: OutsideStep) => Promise<string | null>,
): Promise<string | null> {
  const source = await snapshot;
  if (typeof source === 'string') return source;
  const writes: ColorFile[] = [];
  for (const { url, path } of files) {
    const text = source?.get(url);
    if (text == null) return `Missing color file: ${url}`;
    writes.push({ path, text, createOnly: true });
  }
  const colors = await write(writes);
  if (typeof colors === 'string') return colors;
  const cues = await captions();
  if (typeof cues === 'string') return colors.rollback(cues);
  const replay = async (direction: 'undo' | 'redo') => {
    const why = await colors[direction]();
    if (why || !cues) return why;
    const failed = await cues[direction]();
    return failed ? colors.rollback(failed, direction === 'undo' ? 'redo' : 'undo') : null;
  };
  const step = !cues ? colors : {
    retryOnFailure: true, undo: () => replay('undo'), redo: () => replay('redo'),
    rollback: async (why: string, direction: 'undo' | 'redo' = 'undo') => {
      const failed = await cues[direction]();
      return colors.rollback(failed ? `${why}\n${failed}` : why, direction);
    },
  };
  const failed = await edit(step);
  return failed ? step.rollback(failed) : null;
}

/** Media may refer back to the source folder. Grades require a complete local copy before insertion. */
export function clipMoved(clip: Clip, from: string, to: string, colors?: MovedColors): Clip {
  if (from === to) return clip;
  const moved = typeof clip.src === 'string' ? mapClipSources(clip, src => srcInto(srcOutOf(src, from), to)) : { ...clip };
  if (colors) moved.id = colors.id;
  const chain = chainOf(clip.style);
  if (!chain.length && !/--of-(shot|match)-file/.test(clip.style ?? '')) return moved;
  const local = chain.map(url => {
    const path = colors?.paths.get(url);
    if (!path) throw new Error(`Missing color file: ${url}`);
    return path;
  });
  const style = declarations(clip.style ?? '').filter(([p]) => p !== '--of-shot-file' && p !== '--of-match-file')
    .map(([p, v]) => `${p}: ${v}`).join('; ');
  const owner = (url?: string | null) => {
    const path = url && colors?.paths.get(url);
    return path ? `${encodeURIComponent(moved.id)} ${encodeURIComponent(path)}` : null;
  };
  moved.style = withDeclarations(withChain(style, local) ?? '', {
    '--of-shot-file': owner(recorded(clip, 'shot', true) ?? ownIn(chain, clip.id)),
    '--of-match-file': owner(fixedLayers(clip)[0]),
  }) || undefined;
  return moved;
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
