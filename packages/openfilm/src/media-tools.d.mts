/* The types of media-tools.mjs (the kernel's tools for media through ffmpeg). */
/** A volume point: seconds into its sound, a level, and the curve of its stretch to the next when it is not linear. */
export type MixLevel = [number, number, ('linear' | 'ease-in' | 'ease-out' | 'ease-in-out')?];
export interface MixFade { in: number; out: number; length: number; skip: number; levels?: MixLevel[] }
/** A part of a file and the speed curve its sound is laid over: what a clip whose speed changes is mixed from; with `preservesPitch: false`, its pitch goes with its speed. */
export interface CurvedPart { from: number; to: number; speed: number; curve: readonly (readonly [number, number])[]; reverse?: boolean; preservesPitch?: false }
/** The sound of a part of a file whose speed changes, as the mix has it, written as a WAV as long as its clip. */
export declare function curvedSound(c: CurvedPart & { file: string; stream?: number }, out: string, signal?: AbortSignal): Promise<void>;
export interface MixClip { file: string; stream?: number; at: number; from: number; to?: number; volume: number; speed?: number; reverse?: boolean; preservesPitch?: false; bent?: CurvedPart; fade?: MixFade; channels?: number; chain?: import('./sound-engine.mjs').Step[]; skip?: number; joined?: readonly [number, number] }
export declare function audioClips(root: string, entry: string, clips: Array<{ src: string; stream?: number; at?: number; from?: number; to?: number; volume?: number; speed?: number; curve?: readonly (readonly [number, number])[]; reverse?: boolean; preservesPitch?: false; fade?: readonly [number, number]; levels?: readonly (readonly [number, number, string?])[]; chain?: import('./sound-engine.mjs').Step[]; joined?: readonly [number, number] }> | undefined, from?: number): MixClip[];
export declare function soundIndex(stream: number | undefined): number;
export declare function fadeFilter(fade: MixFade | undefined): string;
export declare function levelsExpression(levels: readonly (readonly [number, number, string?])[] | undefined, u: string): string;
export declare function levelOf(levels: readonly (readonly [number, number, string?])[] | undefined, u: number): number;
export declare function audioDirection(clip: { from: number; to?: number; reverse?: boolean }, sourceOrigin?: number, sampleClock?: boolean): string;
export declare function clipTempo(clip: Pick<MixClip, 'at' | 'from' | 'to' | 'speed' | 'preservesPitch'>, index?: number): string;
/** Played `speed` times as fast as a tape is, its pitch with it, as an ffmpeg filter. */
export declare function retuned(speed: number): string;
export declare function mix(clips: MixClip[], duration: number, file: string, codec?: string[], opts?: { limit?: boolean; signal?: AbortSignal }): Promise<void>;
export declare function mixGraph(clips: MixClip[], duration: number): { inputs: string[]; filter: string };
export declare const COMMAND_ROOM: number;
export declare function filterScriptOption(): Promise<string>;
export declare function kill(proc: import('node:child_process').ChildProcess): void;
export declare function renameWithRetry(part: string, out: string, signal?: AbortSignal, opts?: { rename?: (from: string, to: string) => void; delayMs?: number }): Promise<void>;
export declare function ffmpeg(args: string[], opts?: { input?: boolean; timeoutMs?: number; what?: string; cwd?: string; signal?: AbortSignal; onFrames?: (frames: number) => void }): { proc: import('node:child_process').ChildProcess; done: Promise<void> };
export declare function outDir(root: string, sub: string): string;
export declare function hash(buf: Buffer): string;
export declare function knowAudioChannels(files: (string | { file: string; stream?: number })[], signal?: AbortSignal): Promise<void>;
export declare function warmWindowsStorage(): Promise<void>;
/** Pass the canonical path or the file's stat.dev to account for junctions. */
export declare function windowsStorage(file: string, dev?: number): { kind: 'ssd' | 'hdd' | 'network' | 'unknown'; device: string };
export declare function checkSound<T extends { src: string }>(sound: T): T;
export declare function shown(path: string): string;
export declare const fmt: (t: number) => string;
export declare function write(stream: NodeJS.WritableStream, buf: Buffer | string): Promise<void>;
export declare function soundSources(root: string, entry: string, clips: Array<{ src: string; stream?: number; at?: number; from?: number; to?: number; volume?: number; speed?: number; curve?: readonly (readonly [number, number])[]; reverse?: boolean; preservesPitch?: false; fade?: [number, number]; levels?: (readonly [number, number, string?])[]; chain?: import('./sound-engine.mjs').Step[]; joined?: readonly [number, number] }> | undefined, from: number): MixClip[];
export declare function audioChannels(file: string, stream?: number): number;
export declare function hasAudio(file: string, stream?: number): boolean;
