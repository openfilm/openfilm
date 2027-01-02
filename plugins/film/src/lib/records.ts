/**
 * The film as Studio answers it to a page: its clips, tracks and stage (`Film`, as film.html reads), the project read
 * with its film (`ProjectFilm`: the editor's project read, `ProjectRead`, with what the film library adds as it opens
 * it), its editor settings, and the ops a change of it is written as (`Op`, as plugins/film/server/ops.mjs applies
 * them). Types alone.
 */
import type { ColorLayer } from '../../lib/film-doc.mjs';
import type { ProjectRead } from 'openfilm/studio';

export type Clip = { src: string; id: string; at?: number; time?: [number] | [number, number]; disabled?: true; reverse?: true;
  box?: { x: number; y: number; w?: number; h?: number; r?: number }; volume?: number; speed?: number; overrides?: unknown[];
  /** seconds of its file and the speed at each, its `speed` the average (lib/clip-clock) */
  speedCurve?: [number, number][];
  /** a page that sets no size of its own: the px it is laid out at (the stage's without it) */
  size?: { w: number; h: number };
  /** a video's sound alone (an <audio> of its file) */
  sound?: true;
  /** a sound: which of its file's sounds it plays, from 1 (film.html's #track=); the first without one */
  stream?: number;
  /** its look: class names for the film's styles, and its own CSS */
  class?: string; style?: string; attrs?: Record<string, string> };
/** A caption track's `<track>` (SPEC §1 Captions): its WebVTT file on the film's time, its language and name. */
export type TrackCaptions = { src: string; kind: 'captions' | 'subtitles'; srclang?: string; label?: string };
export type Track = { clips: Clip[]; locked?: boolean; hidden?: boolean; muted?: boolean; attrs?: Record<string, string>; captions?: TrackCaptions };
/** `keyframes`: the film's @keyframes by name (its clips' own, Studio's: plugins/film/lib/clip-motion.mjs). */
export type Film = { colorLayers?: ColorLayer[]; stage?: { w: number; h: number }; tracks: Track[]; keyframes?: Record<string, string> };
/** `value`: film.html as read, every clip named (a clip with no id takes its file's name, as the server and preview do). */
/** `filmMissing`: the folder is there but film.html is not (read as an empty film; see FolderEvent `film-missing`). */
/** `outer`: a compound clip's film or a cover is in that project (plugins/film/server/parts.mjs, covers.mjs), `folder` its own folder's name, `kind` which. */
export type ProjectFilm = ProjectRead & {
  /** Duration in seconds from an earlier draw of the same film, when available. */
  project: ProjectRead['project'] & { duration?: number };
  text: string; rev: string; value: Film | null; doc: Film | null; problems: string[]; filmMissing?: boolean; lastGood?: { rev: string; savedAt: number } | null;
  outer?: { id: string; name: string; folder: string; kind?: 'cover' | 'part' | 'timeline' };
};
/** A project's editor settings (plugins/film/server/project-settings.mjs). */
export type MotionBlur = { enabled: boolean; samples: number; shutter: number };
export type ProjectSettings = { fps?: number; trackNames?: { name: string; index: number; clips: string[] }[]; trackHeights?: { height: number; index: number; clips: string[] }[]; motionBlur?: MotionBlur };
export type Op =
  | { op: 'set'; clip: string; field: string; value?: unknown }
  | { op: 'move'; clip: string; at: number; track?: number; newTrack?: number; newTrackAttrs?: Track['attrs'] }
  | { op: 'insert'; clip?: Partial<Clip> & { src: string }; from?: string; at?: number; after?: string; track?: number | { insert: number; hidden?: boolean; muted?: boolean }; newTrack?: number; newTrackAttrs?: Track['attrs']; link?: string | null }
  | { op: 'remove'; clip: string }
  | { op: 'split'; clip: string; at: number; time: [number, number]; restTime: [number, number] }
  | { op: 'split'; clip: string; left: Record<string, PropValue>; right: Record<string, PropValue>; rightId?: string; frameCut?: number }
  | { op: 'track'; track: number; field: 'locked' | 'hidden' | 'muted'; value: boolean }
  | { op: 'track-layout'; at: number; from: string[][]; to: string[][] }
  | { op: 'reorder'; from: number; to: number; clip?: string; below?: string; above?: string }
  /** a caption track put in at track `at`, known by its WebVTT file (SPEC §1 Captions); `uncaptions` takes one out */
  | { op: 'captions'; at: number; captions: { src: string; kind?: 'captions' | 'subtitles'; srclang?: string; label?: string } }
  | { op: 'uncaptions'; src: string }
  | { op: 'props'; edits: PropEdit[] }
  | { op: 'color-layer'; id: string; from: ColorLayer | null; to: ColorLayer | null; index?: number }
  | { op: 'stage'; w: number; h: number }
  | { op: 'fields'; clip: string; fields: Record<string, unknown> }
  | { op: 'keyframes'; set: Record<string, string | null> };

/** A value a clip's property takes (null removes it). */
export type PropValue = number | string | boolean | readonly number[] | readonly (readonly number[])[] | Record<string, unknown> | null;
/** One property of one clip, by the clip's id (see plugins/film/server/ops.mjs). */
export type PropEdit = { clip: string; prop: string; value: PropValue };
