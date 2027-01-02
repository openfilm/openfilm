import type { Browser, BrowserContext, Page } from 'playwright-core';
export declare const HOST_FLAG: string;
export declare const SEEK_INSIDE_FRAME: string;
export declare const FILM_CLOCK: string;
/** After HOST_FLAG, for a host that keeps a film's pages open: counts the page's WebGL contexts as `filmHost.gl`. */
export declare const GL_COUNT: string;
export declare function observeCanvas(): void;
/** Injected with the clock: a px size given to a 2D canvas context's `font` is rounded to 1/32 px, so no two sizes share a cached font. */
export declare const FONT_GRID: string;
export declare function injectFirst(html: string, tag: string): string;
export type PrepareMedia = (file: string, query: URLSearchParams | undefined, source: string, referer?: string) => Promise<void> | undefined;
export declare function serve(root: string, opts?: { port?: number; prepare?: PrepareMedia; timeline?: string; clipView?: { file: string, html: string }; renderRanges?: [number, number][]; skipMissingAudio?: boolean; pictureOnly?: boolean }): Promise<{ url: string; usedExternal(): boolean; close(): Promise<void> }>;
/** Listen on 127.0.0.1 at `port`; for port 0, never at a port browsers refuse to open. The port it listens on. */
export declare function listenLocal(server: import('node:net').Server, port?: number): Promise<number>;
export interface LaunchOptions { headed?: boolean; channel?: string | null; args?: string[]; env?: Record<string, string | undefined> }
export declare function launch(opts?: LaunchOptions): Promise<Browser>;
/** A renderer string that is not a GPU: WebGL drawn on the CPU. */
export declare const SOFTWARE_GL: RegExp;
/** Windows and Linux: open with Vulkan once, and keep it only when its renderer is a GPU and it shows videos; otherwise the GPU another way (Direct3D only with `direct`, Windows), or Chromium's default. */
export declare function vulkanFirst(renderer?: (browser: Browser) => Promise<string>, presents?: (browser: Browser) => Promise<boolean>, options?: { direct?: boolean }): ((open: (angle: string[]) => Promise<Browser>) => Promise<Browser>) & { videoNotShown(): Promise<boolean> };
/** Whether the browser shows the frame a paused video is sought to, for H.264 and HEVC (some Windows computers with Vulkan do not). */
export declare function presentsVideo(browser: Browser): Promise<boolean>;
/** Close every browser launch() opened that is still open: what waits on one fails at once instead of never answering. */
export declare function closeBrowsers(): Promise<void>;
/** With `offline`: the origins still open to a page, and optionally who answers them (a cache). */
export interface PageNetwork { allow?: readonly string[]; fetch?(url: string, headers: Record<string, string>): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> }
export declare function loadFailed(e: unknown): boolean;
export declare class FrameError extends Error {
  missingFiles: string[];
  pageReadyClip?: string;
  pageReadyReason?: 'missingScript' | 'script' | 'timeout';
  trimPastEndClip?: string;
}
export interface PageFrameFailure { clip: string; source: string; time: number }
export declare class PageFrameError extends FrameError { localVideoTimedOut: boolean; pageFrameFailure?: PageFrameFailure }
/** A film whose video frames this browser never showed, drawn again in browsers that show video another way. */
export declare class VideoNotShown extends FrameError {}
/** A page that never said which chip draws it: its browser's graphics stopped answering. `another`: browsers opened from now on draw another way. */
export declare class GraphicsStuck extends FrameError { code: 'EXPORT_GRAPHICS_STUCK'; another: boolean }
export declare class PagePlanningTimeout extends FrameError {}
export declare function watchPagePlanning<T>(page: Page, work: Promise<T>, ms?: number): Promise<T>;
/** A film's video frames were never seen: on Windows, browsers opened from now on show video another way. Whether they will. */
export declare function videoNotShown(): Promise<boolean>;
/** A page's graphics stopped answering: on Windows and Linux, browsers opened from now on draw another way. Whether they will. */
export declare function graphicsStuck(drawing?: string[]): Promise<boolean>;
/** A page's facts once ready: its length (null: it has no end), and its viewport (its own size, or 1920 × 1080 when it says none). */
/** `sized`: the page sets its own width and height (without, it is laid out at its clip's size or the stage's). */
export interface FilmMeta { duration: number | null; width: number; height: number; sized: boolean; sounds: FilmSound[] }
/** One sound of the film as the built-in timeline plays it: `src` a path on the film's origin, placed at film second `at`, its source seconds [from, to). */
/** `stream`: which of its file's sounds, from 1 (film.html's #track=); the first without one. `chain`: what it goes through before its volume and fades. */
export interface FilmSound { clip: string; role?: 'music' | 'voice' | 'sfx' | 'footage'; src: string; audioOnly?: boolean; stream?: number; at: number; from: number; to?: number; volume: number; speed: number; curve?: [number, number][]; reverse?: boolean; preservesPitch?: false; fade?: [number, number]; levels?: [number, number][]; chain?: import('./clip-audio.mjs').AudioStep[]; joined?: readonly [number, number] }
/** Opaque measurements tied to a frozen film's private server, entry and pixel ratio. */
declare const measured: unique symbol;
export interface MeasuredPages { readonly [measured]: true }
export declare function measuredPages(film: FilmPage): Promise<MeasuredPages | null>;
export interface LostWebGLEntry { clip: string | null; source: string | null; local: number | null; count: number; stillLost?: number }
export interface LostWebGLRecord { t: number; sample: number; samples: number; lost: LostWebGLEntry[] }
export declare function webglContextsOf(browser: Browser): number;
export declare class FilmPage {
  readonly scale: number;
  readonly captureCanvas: boolean;
  readonly maxGL: number;
  lostGL: LostWebGLRecord[];
  static open(browser: Browser, origin: string, entry: string, opts?: { pageObserver?: () => void; scale?: number; size?: { w: number; h: number } | null; transparent?: boolean; black?: boolean; pictureOnly?: boolean; overlayFrom?: Page | null; pageFacts?: MeasuredPages | null; readyMs?: number; offline?: boolean; network?: PageNetwork; waitMs?: number; onVideoNotShown?: () => Promise<boolean> }): Promise<FilmPage>;
  page: Page;
  /** `unseen`: how a window of the app's own browser hands its pictures over (openfilm/kernel/macos-pages). */
  context: BrowserContext & { unseen?: import('openfilm/kernel/macos-pages').Unseen };
  meta: FilmMeta;
  problems: Array<{ kind: string; message: string }>;
  externalRequests: Set<string>;
  /**
   * Draw t (SPEC §2 `frame(t, { sample, samples, preview })`): `sample` of the `samples` pictures the host averages
   * into the frame (0 of 1), `preview` for a quick look rather than the film's own picture. A frame that stops getting
   * further (`filmHost.progress()`) fails after `timeoutMs`.
   */
  seek(t: number, opts?: { timeoutMs?: number; sample?: number; samples?: number; preview?: boolean; surface?: import('playwright-core').JSHandle; captureNext?: boolean }): Promise<void>;
  capture(opts?: { format?: 'png' | 'jpeg' | 'webp'; quality?: number; width?: number }): Promise<Buffer>;
  /** The page's picture as `take` takes it, once more for what the page showed late. */
  picture<T>(take: () => Promise<T>): Promise<T>;
  /** What the page leaves unpainted from now on: clear (a capture keeps it transparent), else black. */
  ground(clear: boolean): Promise<void>;
  /** The chip that draws the page, as its driver names it; GraphicsStuck when the page cannot say in `ms` (30 s). */
  gpu(opts?: { ms?: number }): Promise<string>;
  close(): Promise<void>;
}
/** Serves one request for the files of `root` at `path`; false when the path leaves the folder. */
/** A video graded by LUT files (SPEC.md `--of-lut`) and treated (film-doc treatOf: `--of-stabilize`, `--of-denoise`…): its graded copy's key once made, `making` while it is (how far along, `progress`), null: played as it is. */
export type Grade = (file: string, luts: string[], time: [number, number] | null, treat?: import('./film-doc.mjs').Treat | null) => { key: string, from?: number } | { making: true, progress?: number } | null | Promise<{ key: string, from?: number } | { making: true, progress?: number } | null>;
export declare function folderFiles(root: string, opts?: { inject?: string; timelineInject?: string; staleRevisionPage?: string; headers?: Record<string, string>; prepare?: PrepareMedia; swap?: (file: string, query?: URLSearchParams) => string | null; grade?: Grade; noFilm?: string; everyPicture?: import('openfilm/kernel/folder-server').FolderServing['everyPicture'] }): (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, path: string, query?: URLSearchParams) => boolean;
/** A video's or sound's length (s), picture size (0 for a sound) and whether it has a sound, as ffprobe reads them; null when it cannot tell. */
export declare function mediaFacts(file: string): Promise<{ duration: number; w: number; h: number; audio?: boolean } | null>;
