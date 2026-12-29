/** A sound's fades in the mix: `in` / `out` film seconds of ramp, `length` its film seconds, `skip` seconds cut off its start. */
export interface MixFade { in: number; out: number; length: number; skip: number }
/** `chain`: what its sound goes through before its volume and fades (src/sound-engine.mjs clipChain); `preservesPitch: false`: its pitch goes with its speed. */
/** `stream`: which of the file's sounds, from 1 (film.html's #track=); the first without one. */
export interface MixClip { file: string; role?: 'music' | 'voice' | 'sfx' | 'footage'; stream?: number; at: number; from: number; to?: number; volume: number; speed?: number; reverse?: boolean; preservesPitch?: false; bent?: import('openfilm/kernel/media-tools').CurvedPart; fade?: MixFade; channels?: number; chain?: import('openfilm/kernel/sound-engine').Step[] }
export declare function audioClips(root: string, entry: string, clips: Array<{ src: string; role?: 'music' | 'voice' | 'sfx' | 'footage'; stream?: number; at?: number; from?: number; to?: number; volume?: number; speed?: number; curve?: readonly (readonly [number, number])[]; reverse?: boolean; preservesPitch?: false; fade?: readonly [number, number]; chain?: import('openfilm/kernel/sound-engine').Step[] }> | undefined, from?: number): MixClip[];
/** ffmpeg's index of a file's `stream`th sound (from 1): 0 for the first. */
export declare function soundIndex(stream: number | undefined): number;
export declare function fadeFilter(fade: MixFade | undefined): string;
export declare function audioDirection(clip: { from: number; to?: number; reverse?: boolean }): string;
/** The sound of a part of a file whose speed changes, written as a WAV as long as its clip. */
export declare const curvedSound: typeof import('openfilm/kernel/media-tools').curvedSound;
/** `limit`: through the film's bus (src/sound-engine.mjs Bus, its peaks caught under the delivery ceiling), as a film's sound is delivered. */
export declare function mix(clips: MixClip[], duration: number, file: string, codec?: string[], opts?: { limit?: boolean; signal?: AbortSignal }): Promise<void>;
/** A mix's inputs and filter graph: a file used by several clips is one input, split. */
export declare function mixGraph(clips: MixClip[], duration: number): { inputs: string[]; filter: string };
/** How long a mix's command may be before its graph goes in a file. */
export declare const COMMAND_ROOM: number;
/** The option that reads a filter graph from a file, for this ffmpeg: `-/filter_complex` from 7 on, `-filter_complex_script` before. */
export declare function filterScriptOption(): Promise<string>;
/** A film opened in a browser to be drawn: what `look` and `render` start from. */
export interface OpenFilm {
  root: string; entry: string; dir: string; name: string;
  /** The exact text served at the project's main film URL, when frozen. */
  frozenTimeline?: string;
  shotStarts?: number[];
  film: import('./host.mjs').FilmPage;
  browser: import('playwright-core').Browser;
  site: Awaited<ReturnType<typeof import('./host.mjs').serve>>;
  close(): Promise<void>;
}
/** `playable`: the picture is wanted, so footage the browser does not decode is served as a copy it plays (the film's video clips, or these files). */
export declare function open(target: string, opts?: {
  /** Freeze a file-backed film for this render, after resolving its entry and checking access. */
  freezeTimeline?: boolean;
  review?: boolean;
  /** Called with the already validated edit before the browser launches. */
  onTimeline?: (text: string, snapshot?: { root: string, entry: string }, stage?: { w: number, h: number }) => { pageObserver?: () => void } | void;
  launch?: import('./host.mjs').LaunchOptions | ((edit?: string) => Promise<import('playwright-core').Browser>);
  pageObserver?: () => void; prepare?: import('./host.mjs').PrepareMedia; browser?: OpenFilm['browser']; root?: string; timeline?: string; renderRanges?: [number, number][]; skipMissingAudio?: boolean; pictureOnly?: boolean; playable?: boolean | string[]; signal?: AbortSignal
}): Promise<OpenFilm>;
/** The film's sound from `from` seconds on, as clips to mix: its sound clips and its videos' own sound. */
export declare function filmSound(s: OpenFilm, from: number, signal?: AbortSignal, requiredRanges?: readonly { from: number; to: number }[]): Promise<MixClip[]>;
export declare class UsageError extends Error {}
/** Stop a process at once, with its children on Windows. */
export declare function kill(proc: import('node:child_process').ChildProcess): void;
/** Rename a finished file into place, retrying brief Windows antivirus/indexer locks. */
export declare function renameWithRetry(part: string, out: string, signal?: AbortSignal, opts?: { rename?: (from: string, to: string) => void; delayMs?: number }): Promise<void>;
/** Run ffmpeg (`-nostdin`, errors only) with `args`; rejects with its error, or when it runs past `timeoutMs`. `onFrames`: the frames written so far, as it goes. */
export declare function ffmpeg(args: string[], opts?: { input?: boolean; timeoutMs?: number; what?: string; cwd?: string; signal?: AbortSignal; onFrames?: (frames: number) => void }): { proc: import('node:child_process').ChildProcess; done: Promise<void> };
/** A project's cache folder for `sub` (`.openfilm/cache/<sub>` in `root`), made if missing. */
export declare function outDir(root: string, sub: string): string;
/** The first twelve hex digits of a buffer's SHA-1. */
export declare function hash(buf: Buffer): string;

/** Where a path the film asks for (a sound's `src`, resolved from the entry as the browser would) lives on disk; throws for one outside the film's folder, or a link out of it that is not media the person linked (src/media-links.mjs). */
export declare function fileOf(root: string, entry: string, src: string): string;
/** audioChannels of each file asked beforehand, all at once, without holding the process. */
export declare function knowAudioChannels(files: (string | { file: string; stream?: number })[], signal?: AbortSignal): Promise<void>;
/** A sound as a film or a page lists it: a path, and numbers where numbers go; throws otherwise. */
export declare function checkSound<T extends { src: string }>(sound: T): T;
/** A path as the person reads it: from the current folder when it is under it (the kernel's media-tools). */
export declare function shown(path: string): string;
/** Positional arguments in any order: a time, a range, or the film; `moments` every time and range, in their order. */
export declare function rangeArgument(range: number[]): string;
export declare function parseTarget(args: string[]): { film: string; at: number | null; range: [number, number] | null; moments: Array<number | [number, number]> };

export declare function overlapWarning(spans: Array<{ track: number; id?: string; at: number; end?: number }>): string | null;
