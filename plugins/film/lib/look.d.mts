import type { LaunchOptions, PageNetwork } from './host.mjs';
export declare function look(args: string[], opts?: { count?: number; frames?: boolean; full?: boolean; review?: { total: number; fps: number; frames: number[] }; signal?: AbortSignal; loudness?: number; root?: string; offline?: boolean; network?: PageNetwork; launch?: LaunchOptions; say?: (line: string) => void }): Promise<{ ok: boolean; lines: string[]; files: string[] }>;
export declare function towards(mix: { lufs: number; peak: number }, target: number, heard?: { name: string; volume: number }[]): string;
export declare function watchLines(file: string, fps: number, from: number, to: number, how?: { decode?: string[]; alpha?: boolean }): Promise<string[]>;
