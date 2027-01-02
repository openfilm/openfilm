/**
 * The picture: the film's timeline page (film.html played by plugins/film/lib/timeline.mjs, with Studio's bridge and stage) on the film's own origin,
 * scaled to fit. The editor tells it which moment to draw and what changed; it says when the moment is on screen and
 * what is under a point. The stage (plugins/film/server/stage.js) answers the picture-area
 * editing's questions (`stage`) and tells of an in-place text edit ending and of keys pressed in the picture.
 *
 * An edit is applied to the page in place (a move, a trim, a volume, a tweak, clips added or removed: a split, a
 * paste, a drop, a delete, and another stage size), what it puts on screen made ready out of sight first
 * (plugins/film/lib/timeline.mjs); only another head of the film (its styles), a page or file it uses changed on disk, or a clip that cannot load, loads the film again, in a
 * second, hidden frame that replaces the shown one once its first picture is drawn whole (its videos loaded, however
 * long that takes), and is told the edits made meanwhile. Either way the picture never goes black for an edit.
 */
import { forwardRef, useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { Film } from '../lib/records.ts';
import { useT } from 'openfilm/studio/base';
import type { ClipSpan } from '../lib/film-shape';
import type { Anchor, Sound } from './player';
import { failsQuietly, frameTransform, heldNext, learnedSpans, left, reloaded, scaleServes, shownAfter, shownOf, updateKeys, zoomedPageScale, type Frame } from './preview-frames';
import { usePreviewPrefs } from '../lib/preview-prefs';
import { chromiumBased } from 'openfilm/studio/base';
import { PictureZoom } from '../lib/viewer-zoom';
import { useSettledProblem } from './use-settled-problem';

/** How long a load replaced stays over the new one when that never says it is on screen, ms. */
const LEAVING_MAX_MS = 1000;

export type FilmInfo = {
  duration: number; width: number; height: number; sounds: Sound[]; spans: ClipSpan[];
  /** The film it is of, when it is one given by `update`; none: the film's file as it was loaded. */
  of?: Film | undefined;
};
type Revision = { rev: string; present: () => boolean };
type PreviewFrame = Frame & { rev?: string; revision?: Revision };
/** What is selected in the picture: an element of a page (named by selector and match), or a whole clip. */
export type Target = {
  clip: string; kind: 'element' | 'page' | 'video' | 'still'; quad: [number, number][];
  at?: string; n?: number; tag?: string; text?: string | null; style?: Record<string, string>;
};
export type PreviewHandle = {
  /** Show the still moment t (the film stops playing). */
  seek(t: number): void;
  /** True while an unresolved seek or a continuous drag is waiting for a picture. */
  waitingForSeek?(): boolean;
  /** Follow a drag or hover (the film stops playing), without waiting for cold chapters. */
  scrub(t: number): void;
  /** Cue a frame before starting sound, sharing a seek already made to the same moment. */
  cue?(t: number): Promise<boolean | null>;
  /**
   * Resolves once the picture shown has drawn the film as last given (`update`): true, or false when it has not within
   * a while. `cue` of the moment already drawn resolves at once, with the picture still the film before the edit.
   */
  drawnAsGiven?(): Promise<boolean>;
  /** Play on this line (the player's, on this page's clock): the film draws its own frames from it until `seek`. */
  play?(anchor: Anchor): void;
  /** Stretches rendered to play in place of the film while it plays (plugins/film/server/preview-cache.mjs); [] none. */
  renders?(list: PreviewRender[]): void;
  proxyWindows?(list: { path: string; from: number; to: number }[]): void;
  update(film: Film, head?: string): void;
  /**
   * The caption tracks' files read again (one was written) and the moment shown drawn again. `texts`: some of them drawn
   * from these instead, by their src (a look tried on them), until this is asked without.
   */
  captions?(texts?: Record<string, string>): void;
  /** A page clip going on by itself, round and round, while the film stands (a thing tried on it); null: none. */
  alone?(clip: string | null): void;
  preview(clip: string, overrides: unknown[] | null): void;
  pick(x: number, y: number): Promise<Target | null>;
  /*
   * The stage's part (optional so a handle that only forwards the calls above, such as a steady wrapper, still is one;
   * Preview's own handle has them all).
   */
  /** Ask the film's stage (an op of plugins/film/server/stage.js); null when nothing is there or it does not answer. */
  stage?<T = unknown>(op: string, args?: object): Promise<T | null>;
  /**
   * Process clip `id`'s video effects again (the inspector's Retry) in every load of the film that is up: the one shown,
   * and one loading behind the picture, which replaces it at its first picture. Asked of the one shown alone, a load
   * behind it that had failed on its own (it ran while the cause was still there) came up with the failure moments
   * after the Retry, and the Retry was lost. Resolves once the one shown has answered.
   */
  visionRetry?(id: string): Promise<void>;
  /** Hear the stage's events; returns the way to stop. */
  onStage?(listener: (e: StageEvent) => void): () => void;
  /** The frame showing the film now: its box is the picture's. */
  frame?(): HTMLIFrameElement | null;
  /** The visible frame only after a completed, paused draw at this time. Never seek for a snapshot. */
  pausedFrame?(seconds: number): HTMLIFrameElement | null;
  /** Move focus into the picture (an in-place text edit types there). */
  focus?(): void;
  /** Load the film again behind the picture (a page or a file it uses changed on disk). */
  reload?(): void;
};

/** A stretch of the film rendered into a video (film seconds [a, b)), played in its place while the film plays. */
export type PreviewRender = { a: number; b: number; src: string };
/**
 * How playing went, about once a second over `ms` (plugins/film/server/bridge.js `played`): refreshes the screen had while
 * playing, the film's frames drawn, how many refreshes got no new frame (`late`), whether a render played, and per half
 * second of film [its start, refreshes, late].
 */
export type PlayedReport = { frames: number; drawn: number; late: number; rendered: boolean; ms: number; spans: [number, number, number][]; detailSpans?: [number, number][] };

/** A line of words' box fitted to its words (stage.js fitTyped): its page's size, and where it is placed (stage px). */
export interface FittedBox { w: number; h: number; x: number; y: number }
const fittedBox = (said: unknown): FittedBox | undefined => {
  const box = said as Record<keyof FittedBox, unknown> | null | undefined;
  return box && typeof box === 'object' && [box.w, box.h, box.x, box.y].every((n) => typeof n === 'number' && Number.isFinite(n)) ? box as FittedBox : undefined;
};

/**
 * What the film's stage tells on its own: the words of an in-place text edit as they are typed, the edit ended
 * (`commit` with the new words), a key pressed while the picture had focus (not while typing in it), or another load
 * of the film is shown (its handles are new).
 */
export type StageEvent =
  /* `size`: a line of words' box as the picture fitted it to the words typed (stage.js fitTyped) */
  | { event: 'typing'; handle: number; value: string; size?: FittedBox }
  /* `hold`: what kept the other layers in place as the words were typed (style for the same override, null takes a key away) */
  /* `size`: its box once more, where its words are drawn another way than they were typed (on an arc) */
  | { event: 'text'; handle: number; commit: boolean; value?: string; before?: string; hold?: Record<string, string | null>; size?: FittedBox }
  | { event: 'key'; key: KeyboardEvent }
  | { event: 'reset' };

type Props = {
  folder: string;
  stage: { w: number; h: number };
  /** where the film is: a loaded page draws its first frame there */
  time: () => number;
  /** the film's frame rate (frames a second, 29.97 as 30000/1001): playing draws each of its frames, none between */
  fps?: number;
  onInfo(info: FilmInfo): void;
  /**
   * A key pressed while the picture had focus (key events do not cross documents), after the stage's own listeners
   * had it: `defaultPrevented` when one of them used it. The web page already kept the browser's own action for the
   * keys the editor handles (Space, arrows, Home/End, ⌘Z/⇧⌘Z, [ ], ⇧⌘H, ⇧⌘L).
   */
  onKey?(e: KeyboardEvent): void;
  /** The film could not be drawn (the message), or it is drawn again (null). */
  onError?(message: string | null): void;
  /** An agent is changing the film. Successful loads still replace the current picture as soon as they are drawn. */
  waiting?: boolean;
  /** The editor is already reporting the state of film.html over this picture. */
  filmUnavailable?: boolean;
  /** The workbench supplies the initial and subsequent disk revisions. */
  managed?: boolean;
  /** Draw this disk revision before publishing it with the timeline. */
  revision?: Revision | null;
  /** An in-place edit requires the workbench to load the newly written revision. */
  onRevisionNeeded?: () => void;
  /** How playing went, about once a second while it plays. */
  onPlayed?(report: PlayedReport): void;
  /** The clips as placed, again: a page opened for the first time said its own length and size (the rest is as it was). */
  onSpans?(spans: ClipSpan[]): void;
  /** A video this browser could not play (its src as film.html writes it): it shows nothing until it has a copy that plays. */
  onUndecoded?(src: string): void;
  /** A page that came on is shown (its first frame drawn): it is in the picture, and in the stage's tree, only now. */
  onShown?(): void;
  /**
   * Another box the picture is shown at for a while, in CSS px (the cover design lifts it over the cover, larger than
   * the viewer): the film is loaded for the larger of the two, so moving between them loads nothing again. Lifted at a
   * size its load did not serve, the picture was drawn soft, then loaded again behind and swapped in a moment later
   * (River, 2026-12-09: picking a moment, the picture "flickers, switches, then changes again").
   */
  alsoAt?: { w: number; h: number } | null;
  /**
   * The box is the picture's own: whole px, the film's shape to a px (a box fitted to it, Cut's cover). The picture
   * reaches its edges; fitted again in it (a px floored a side), it stopped a px in from them, the box's ground a line
   * along each side (River, 2026-12-11, the cover's dark edges). Off: the picture is fitted in the box, whatever its shape.
   */
  fill?: boolean;
  children?: ReactNode;
};

/** Clock readings asked of a frame as it comes up: the one answered soonest says best where its clock is. */
const CLOCK_PINGS = 5;
/** How long the viewer keeps another size before the film is loaded again for it (ms): not at each step of a drag. */
const RESCALE_MS = 600;
/** How often a load held back for a drag or a line typed in place looks whether it may be shown, ms. */
const HOLD_POLL_MS = 100;
/** A cold page can need several seconds to load its own images, fonts and videos. */
const PLAY_CUE_MS = 12_000;
// Match the bridge's drawing deadline. A lost reply must not throttle an entire export.
const SEEK_WAIT_MS = 1000;
type StillSeek = { key: number; t: number; seq: number; scrub: boolean; since: number; requested: number; drawn?: boolean; playerCue?: boolean; finish?: (ready?: boolean | null) => void };

export const Preview = forwardRef<PreviewHandle, Props>(function Preview({ folder, stage, time, fps, onInfo, onKey, onError, onPlayed, onSpans, onUndecoded, onShown, waiting = false, filmUnavailable = false, managed = false, revision, onRevisionNeeded, alsoAt, fill = false, children }, ref) {
  const t = useT();
  const origin = new URL(folder).origin;
  const [frames, setFrames] = useState<PreviewFrame[]>(managed ? [] : [{ key: 1, ready: false }]);
  const frameInfo = useRef(new Map<number, FilmInfo>());
  const elements = useRef(new Map<number, HTMLIFrameElement>());
  const seq = useRef(0);
  const picks = useRef(new Map<number, (target: Target | null) => void>());
  const asks = useRef(new Map<number, (result: unknown) => void>());
  const listeners = useRef(new Set<(e: StageEvent) => void>());
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ w: 0, h: 0, k: 1 });
  /* the viewer measured once: the film loads only then, its pages drawn for that size (see pageScale) */
  const [measured, setMeasured] = useState(false);
  /*
   * The device pixels a page draws per CSS px (its devicePixelRatio, `film-dpr` in the film's address, see
   * studio/server/pages.mjs): what the viewer shows, not the film's full size scaled down, while that switch is on;
   * null: the screen's own. A load of the film keeps the scale it was made with; another one, kept a moment, loads
   * the film again behind the picture.
   */
  const { fitPages, effects: effectMode } = usePreviewPrefs();
  /* for the zoom the picture settled at: one on the move only scales it (components/ViewerZoom) */
  const zoom = useContext(PictureZoom);
  const shownK = alsoAt && alsoAt.w > 0 && alsoAt.h > 0 ? Math.max(fit.k, Math.min(alsoAt.w / stage.w, alsoAt.h / stage.h)) : fit.k;
  const pageScale = fitPages && fit.w > 0 ? zoomedPageScale(shownK, zoom.z, zoom.drawn, window.devicePixelRatio || 1, stage) : null;
  const busyRef = useRef(zoom.busy);
  busyRef.current = zoom.busy;
  const scaleOf = useRef(new Map<number, number | null>());
  /** the version shown loaded again for a scale, and failed (failsQuietly): not made again for that scale */
  const quietFailure = useRef<{ rev?: string; scale?: number | null } | null>(null);
  const framesRef = useRef(frames);
  framesRef.current = frames;
  const shown = shownOf(frames);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  /** what failed in the frame being loaded, else in the one shown */
  const failed = (frames.find((f) => !f.ready) ?? shown)?.error ?? null;
  const failedRef = useRef(failed);
  failedRef.current = failed;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onPlayedRef = useRef(onPlayed);
  onPlayedRef.current = onPlayed;
  const onSpansRef = useRef(onSpans);
  onSpansRef.current = onSpans;
  const onUndecodedRef = useRef(onUndecoded);
  onUndecodedRef.current = onUndecoded;
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  /* the stretches rendered to play in the film's place: told to each load of the film once it is up */
  const rendered = useRef<PreviewRender[]>([]);
  /* what is tried on the film: captions in another look, a clip going on by itself; a load that comes up is told */
  const captionTexts = useRef<Record<string, string> | null>(null);
  const aloneClip = useRef<string | null>(null);
  const proxyWindows = useRef<{ path: string; from: number; to: number }[]>([]);
  useEffect(() => { onErrorRef.current?.(failed); }, [failed]);

  const post = (key: number | undefined, message: object) => {
    if (key == null) return;
    elements.current.get(key)?.contentWindow?.postMessage({ source: 'openfilm-studio', ...message }, origin);
  };
  /*
   * Playing: the line the film plays on (null while still), told to the frame shown, and to a frame that comes up
   * meanwhile once it shows. The line is on this page's clock; each frame's clock starts elsewhere (another document,
   * another process), so each is told it on its own: by how far its clock is from this one, read with a few pings and
   * taken from the one answered soonest (the time a message takes is the error, a fraction of a millisecond).
   */
  const line = useRef<Anchor | null>(null);
  const stillSeek = useRef<StillSeek | null>(null);
  const pausedPicture = useRef<{ key: number; t: number } | null>(null);
  const requestSeek = (t: number, scrub = false) => {
    const key = shownRef.current?.key;
    const had = stillSeek.current;
    const wasPlaying = line.current != null;
    line.current = null;
    /* Keep a same-position exact seek during a drag, and upgrade from a scrub when the position is committed. */
    if (!wasPlaying && had && had.key === key && had.t === t && (scrub || !had.scrub)) return had;
    pausedPicture.current = null;
    had?.finish?.();
    if (key == null) { stillSeek.current = null; return null; }
    const requested = performance.now();
    const since = had?.key === key && !had.drawn && requested - had.requested < SEEK_WAIT_MS ? had.since : requested;
    const request: StillSeek = { key, t, seq: ++seq.current, scrub, since, requested };
    stillSeek.current = request;
    post(key, { type: 'seek', t, seq: request.seq, ...(scrub ? { scrub } : {}) });
    return request;
  };
  const fpsRef = useRef(fps);
  fpsRef.current = fps;
  const clocks = useRef(new Map<number, { offset: number; rtt: number }>());
  const tellPlay = (key: number | undefined) => {
    const a = line.current;
    if (key == null || !a) return;
    const offset = clocks.current.get(key)?.offset ?? 0;
    post(key, { type: 'play', t: a.t, at: a.at + offset, rate: a.rate, fps: fpsRef.current ?? 0 });
  };
  /*
   * A frame loads film.html as the folder has it when it starts; the films given since (`update`) are kept, and a frame
   * that comes up after some is given the latest, so a load in progress never misses an edit.
   */
  const effectModeRef = useRef(effectMode); effectModeRef.current = effectMode;
  useEffect(() => { for (const key of up.current) post(key, { type: 'vision-preview', options: { mode: effectMode } }); }, [effectMode]);
  const updates = useRef(0);
  const latest = useRef<Film | null>(null);
  /* the film file's head as last told (its styles): a frame loaded with another one is loaded again */
  const latestHead = useRef<string | undefined>(undefined);
  const born = useRef(new Map<number, number>());
  /* the frames whose film said it is ready: each is told every edit from then on, the one loading behind too (it is
     shown next, and must not come up without the edits made while it drew its first picture) */
  const up = useRef(new Set<number>());
  /* one ref callback a frame keeps for its life: a new one each render would be called with null on every render,
     and drop the clock, scale and readiness measured for a frame still on screen */
  const refs = useRef(new Map<number, (el: HTMLIFrameElement | null) => void>());
  const refOf = (key: number) => {
    let ref = refs.current.get(key);
    if (!ref) {
      ref = (el) => {
        if (el) { elements.current.set(key, el); return; }
        elements.current.delete(key); up.current.delete(key); clocks.current.delete(key); scaleOf.current.delete(key); refs.current.delete(key);
        born.current.delete(key); updateSeq.current.delete(key); updateDrawn.current.delete(key); frameInfo.current.delete(key);
      };
      refs.current.set(key, ref);
    }
    return ref;
  };
  /** load the film again behind the picture (its structure changed, or the folder's film was replaced) */
  const load = (revision?: Revision) => setFrames((list) => {
    const next: PreviewFrame[] = reloaded(list);
    const frame = next[next.length - 1];
    frame.rev = revision?.rev;
    frame.revision = revision;
    born.current.set(frame.key, updates.current);
    return next;
  });
  const reload = () => { if (onRevisionNeeded) onRevisionNeeded(); else load(); };
  /** Ask load `key`'s stage (an op of plugins/film/server/stage.js): null when it is not there or does not answer. */
  const askStage = (key: number | undefined, op: string, args: object): Promise<unknown> => {
    if (key == null) return Promise.resolve(null);
    const id = ++seq.current;
    return new Promise((resolve) => {
      asks.current.set(id, resolve);
      post(key, { type: 'stage', op, ...args, seq: id });
      setTimeout(() => { if (asks.current.delete(id)) resolve(null); }, 1500);
    });
  };

  useImperativeHandle(ref, () => ({
    seek(t) { requestSeek(t); },
    waitingForSeek() {
      const seek = stillSeek.current;
      if (!seek || seek.key !== shownRef.current?.key || seek.drawn || failedRef.current) return false;
      const now = performance.now();
      return now - seek.since >= 120 && now - seek.requested < SEEK_WAIT_MS;
    },
    scrub(t) { requestSeek(t, true); },
    async cue(t) {
      const request = requestSeek(t);
      if (!request) return true;
      // An unfinished scrub may be decoding the very prefix the player
      // needs for playback. Let the exact seek go straight to its player.
      if (!request.drawn) post(request.key, { type: 'play-intent', seq: request.seq });
      const ready = request.drawn || await new Promise<boolean | null>((resolve) => {
        request.finish?.();
        const finish = (ready: boolean | null = null) => {
          clearTimeout(timer);
          request.finish = undefined;
          resolve(ready);
        };
        const timer = setTimeout(() => {
          if (stillSeek.current === request) stillSeek.current = null;
          finish(false);
        }, PLAY_CUE_MS);
        request.finish = finish;
      });
      // A decoded still is already visible while its original player can
      // still be parked. Start sound only once the handoff has settled.
      if (!ready || !request.playerCue) return ready;
      if (stillSeek.current !== request) return null;
      await askStage(request.key, 'cuePlayers', {});
      return stillSeek.current === request ? true : null;
    },
    drawnAsGiven() {
      if (drawnAsGiven()) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        const check = () => {
          if (!drawnAsGiven()) return;
          drawnWaits.current.delete(check);
          clearTimeout(timer);
          resolve(true);
        };
        const timer = setTimeout(() => { drawnWaits.current.delete(check); resolve(false); }, PLAY_CUE_MS);
        drawnWaits.current.add(check);
      });
    },
    play(anchor) {
      pausedPicture.current = null;
      const key = stillSeek.current?.drawn ? stillSeek.current.key : shownRef.current?.key;
      stillSeek.current?.finish?.();
      stillSeek.current = null;
      line.current = { ...anchor };
      tellPlay(key);
    },
    proxyWindows(list) {
      proxyWindows.current = list;
      for (const key of up.current) post(key, { type: 'proxy-windows', list });
    },
    renders(list) {
      rendered.current = list;
      for (const key of up.current) post(key, { type: 'renders', list });
    },
    update(film, head) {
      pausedPicture.current = null;
      updates.current += 1;
      latest.current = film;
      if (head != null) latestHead.current = head;
      /* a film that failed is loaded again as it is now, rather than changed in place */
      if (!shownRef.current || (managed ? shownRef.current.error : failedRef.current)) {
        reload();
        return;
      }
      for (const key of updateKeys(shownRef.current.key, up.current)) {
        if (framesRef.current.find((f) => f.key === key)?.revision) continue;
        updateSeq.current.set(key, ++seq.current);
        givenAs(seq.current, film);
        post(key, { type: 'update', film, head: latestHead.current, seq: seq.current });
      }
    },
    captions(texts) {
      pausedPicture.current = null;
      captionTexts.current = texts ?? null;
      for (const key of up.current) post(key, { type: 'captions', ...(texts ? { texts } : {}) });
    },
    alone(clip) {
      if (aloneClip.current === clip) return;
      aloneClip.current = clip;
      for (const key of up.current) post(key, { type: 'alone', clip });
    },
    preview(clip, overrides) {
      pausedPicture.current = null;
      post(shownRef.current?.key, { type: 'preview', clip, overrides });
    },
    pick(x, y) {
      const key = shownRef.current?.key;
      if (key == null) return Promise.resolve(null);
      const id = ++seq.current;
      return new Promise((resolve) => {
        picks.current.set(id, resolve);
        post(key, { type: 'pick', x, y, seq: id });
        setTimeout(() => { if (picks.current.delete(id)) resolve(null); }, 1500);
      });
    },
    stage<T>(op: string, args: object = {}): Promise<T | null> {
      return askStage(shownRef.current?.key, op, args) as Promise<T | null>;
    },
    visionRetry(id) {
      const key = shownRef.current?.key;
      for (const behind of up.current) if (behind !== key) void askStage(behind, 'visionRetry', { id });
      return askStage(key, 'visionRetry', { id }).then(() => {});
    },
    onStage(listener) {
      listeners.current.add(listener);
      return () => { listeners.current.delete(listener); };
    },
    frame: () => elements.current.get(shownRef.current?.key ?? -1) ?? null,
    pausedFrame(t) {
      const picture = pausedPicture.current;
      if (!picture || line.current || picture.key !== shownRef.current?.key || Math.abs(picture.t - t) > 1e-6) return null;
      return elements.current.get(picture.key) ?? null;
    },
    reload,
    focus() {
      const el = elements.current.get(shownRef.current?.key ?? -1);
      el?.focus();
      el?.contentWindow?.focus();
    },
  }), []);

  const tell = (e: StageEvent) => { for (const listener of [...listeners.current]) listener(e); };
  /* another load of the film is shown: what the stage named in the old one is gone */
  const shownKey = shown?.key;
  const firstShown = useRef(true);
  useEffect(() => {
    if (shownKey == null) return;
    if (firstShown.current) { firstShown.current = false; return; }
    tell({ event: 'reset' });
  }, [shownKey]);
  /* another load shown over the one it replaced: that one stays on top, told nothing more, until the new one says it
     has been put on screen (its `painted`, a refresh later), else for a second at most (a page in the background
     draws nothing) */
  const going = frames.find((f) => f.leaving)?.key;
  useEffect(() => {
    if (going == null || shownKey == null) return undefined;
    up.current.delete(going);
    post(shownKey, { type: 'shown' });
    const timer = setTimeout(() => setFrames(left), LEAVING_MAX_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [going, shownKey]);

  /**
   * Show the frame `key`, drawn at `t`: the film playing, it plays on from the line; still, the playhead may have moved
   * while it drew, and seeks went to the frame shown then.
   */
  const show = (key: number, t: number, swap: boolean, drawn = true) => {
    const frame = framesRef.current.find((f) => f.key === key);
    if (!frame) return;
    if (swap && frame.revision && frame.error) return;
    if (swap && frame.revision) {
      if (!frame.revision.present()) {
        setFrames((list) => list.filter((f) => f.key !== key));
        return;
      }
      /* It has drawn its first frame. Reveal its picture in the commit that publishes its timeline. */
      setFrames((list) => shownAfter(list, key).filter((f) => !f.leaving).map((f) => ({ ...f, rev: frame.rev, revision: undefined })));
    } else setFrames((list) => shownAfter(list, key));
    const info = managed && swap && frameInfo.current.get(key);
    if (info) onInfo(info);
    if (!swap) return;
    if (line.current) { tellPlay(key); return; }
    const request = stillSeek.current;
    const wanted = request?.t ?? time();
    if (drawn && Math.abs(wanted - t) <= 1e-6) {
      if (!request?.scrub) pausedPicture.current = { key, t };
      if (request) {
        request.key = key;
        request.drawn = true;
        request.playerCue = false;
        request.finish?.(true);
      }
      return;
    }
    const seek = ++seq.current;
    if (request) {
      request.key = key;
      request.seq = seek;
      request.drawn = undefined;
    }
    post(key, { type: 'seek', t: wanted, seq: seek, ...(request?.scrub ? { scrub: true } : {}) });
  };
  const showRef = useRef(show);
  showRef.current = show;
  /** The film each update sent said, by its seq (the last few): what a frame then says is of that film. */
  const given = useRef(new Map<number, Film>());
  const givenAs = (at: number, film: Film) => {
    given.current.set(at, film);
    if (given.current.size > 24) given.current.delete(given.current.keys().next().value!);
  };
  /** The seq of the last film update sent to each frame: a frame behind the picture is shown once it has drawn it. */
  const updateSeq = useRef(new Map<number, number>());
  /** Whether a frame behind the picture must wait (see 'seeked'): something under way, or the film it has drawn is old. */
  const mustWait = (key: number, drawn: number) => busyRef.current() || (updateSeq.current.get(key) ?? 0) > drawn;
  /* The seq of the last update each frame has drawn (bridge.js `drew`: a frame begun after the update's change), and
     those waiting for the frame shown to draw the last one sent to it (drawnAsGiven). */
  const updateDrawn = useRef(new Map<number, number>());
  const drawnWaits = useRef(new Set<() => void>());
  const drawnAsGiven = () => {
    const key = shownRef.current?.key;
    return key == null || (updateDrawn.current.get(key) ?? 0) >= (updateSeq.current.get(key) ?? 0);
  };
  const askDrawn = () => { for (const check of [...drawnWaits.current]) check(); };
  useEffect(askDrawn, [shown?.key]);
  const mustWaitRef = useRef(mustWait);
  mustWaitRef.current = mustWait;
  /*
   * A load held back (see 'seeked'): shown when it may be, let go when another load took its place. A zoom not drawn
   * for yet is waited for, and a load made for a zoom since left is replaced by one for the zoom now, not shown first.
   */
  const held = useRef<{ key: number; t: number; seq: number } | null>(null);
  const [holding, setHolding] = useState(false);
  const pageScaleRef = useRef(pageScale);
  pageScaleRef.current = pageScale;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  useEffect(() => {
    if (!holding) return undefined;
    let free = performance.now();
    const timer = setInterval(() => {
      const h = held.current;
      const busy = busyRef.current();
      const zoomPending = zoomRef.current.z !== zoomRef.current.drawn;
      if (busy || zoomPending) free = performance.now();
      const next = !h ? 'drop' : heldNext({
        there: framesRef.current.some((f) => f.key === h.key), busy, zoomPending,
        sent: updateSeq.current.get(h.key) ?? 0, drawn: h.seq, waited: performance.now() - free,
        scale: scaleOf.current.get(h.key), needed: pageScaleRef.current,
      });
      if (next === 'wait') return;
      held.current = null;
      setHolding(false);
      if (next === 'load') reload();
      else if (next === 'show' && h) showRef.current(h.key, h.t, true);
    }, HOLD_POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holding]);

  const requestedFirstRevision = useRef(false);
  /* the folder (a project) changed: start over */
  useEffect(() => {
    updates.current = 0;
    latest.current = null;
    born.current.clear();
    up.current.clear();
    requestedFirstRevision.current = false;
    setFrames(managed ? [] : [{ key: 1, ready: false }]);
    return () => { stillSeek.current?.finish?.(); stillSeek.current = null; };
  }, [folder, managed]);

  useEffect(() => {
    if (!managed) return;
    if (revision) {
      requestedFirstRevision.current = true;
      load(revision);
    } else if (!requestedFirstRevision.current) {
      /* A workbench can remount just the viewer after the project has already committed its revision. */
      requestedFirstRevision.current = true;
      onRevisionNeeded?.();
    } else {
      setFrames((list) => list.some((f) => f.revision) ? list.filter((f) => !f.revision) : list);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, managed, revision, onRevisionNeeded]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || e.data?.source !== 'openfilm-film') return;
      const key = [...elements.current].find(([, el]) => el.contentWindow === e.source)?.[0];
      if (key == null) return;
      const m = e.data;
      /* the frame going says nothing more; the one shown over it says when it is on screen */
      const frame = framesRef.current.find((f) => f.key === key);
      if (!frame || frame.leaving) return;
      if (m.type === 'painted') {
        if (key === shownRef.current?.key) requestAnimationFrame(() => setFrames(left));
        return;
      }
      if (m.type === 'revision-stale') {
        if (frame.revision) onRevisionNeeded?.();
        return;
      }
      if (m.type === 'ready') {
        frameInfo.current.set(key, m as FilmInfo);
        if (!managed) onInfo(m as FilmInfo);
        up.current.add(key);
        post(key, { type: 'vision-preview', options: { mode: effectModeRef.current } });
        if (rendered.current.length) post(key, { type: 'renders', list: rendered.current });
        if (captionTexts.current) post(key, { type: 'captions', texts: captionTexts.current });
        if (aloneClip.current) post(key, { type: 'alone', clip: aloneClip.current });
        if (proxyWindows.current.length) post(key, { type: 'proxy-windows', list: proxyWindows.current });
        /* where its clock is: first by where each clock started, then by pings */
        if (Number(m.origin) > 0) clocks.current.set(key, { offset: performance.timeOrigin - Number(m.origin), rtt: Infinity });
        for (let i = 0; i < CLOCK_PINGS; i++) setTimeout(() => post(key, { type: 'clock', ping: performance.now() }), 40 * i);
        /* the film changed here while this frame was loading: it gets the latest before its first picture */
        if (!frame.revision && (born.current.get(key) ?? 0) < updates.current && latest.current) {
          updateSeq.current.set(key, ++seq.current);
          givenAs(seq.current, latest.current);
          post(key, { type: 'update', film: latest.current, head: latestHead.current, seq: seq.current });
        }
        /* behind the picture shown: its first picture is waited for whole (its videos loaded), as it replaces that one */
        const behind = Boolean(frame.revision) || (shownRef.current != null && shownRef.current.key !== key);
        post(key, { type: 'seek', t: time(), seq: ++seq.current, behind, publish: Boolean(frame.revision) });
      } else if (m.type === 'played') {
        if (key === shownRef.current?.key) {
          onPlayedRef.current?.({
            frames: Number(m.frames), drawn: Number(m.drawn) || 0, late: Number(m.late), rendered: Boolean(m.rendered),
            ms: Number(m.ms), spans: Array.isArray(m.spans) ? m.spans : [],
            detailSpans: Array.isArray(m.detailSpans) ? m.detailSpans : [],
          });
        }
      } else if (m.type === 'clock') {
        const back = performance.now();
        const rtt = back - Number(m.ping);
        const had = clocks.current.get(key);
        if (!(rtt >= 0) || (had && had.rtt <= rtt)) return;
        clocks.current.set(key, { offset: Number(m.now) - (Number(m.ping) + rtt / 2), rtt });
        /* playing on it: told the line again, on its clock as now read */
        if (line.current && key === shownRef.current?.key) tellPlay(key);
      } else if (m.type === 'seeked' || m.type === 'seek-ready') {
        if (!m.partial && m.drawn !== false && Number(m.drew) > (updateDrawn.current.get(key) ?? 0)) {
          updateDrawn.current.set(key, Number(m.drew));
          askDrawn();
        }
        const request = stillSeek.current;
        if (request?.key === key && request.seq === Number(m.seekSeq ?? m.seq)) {
          request.drawn = m.drawn !== false;
          request.playerCue = m.playerCue === true;
          if (request.drawn && !request.scrub) pausedPicture.current = { key, t: request.t };
          if (request.drawn) request.finish?.(true);
          else if (m.terminal) {
            stillSeek.current = null;
            request.finish?.(false);
          }
        }
        if (m.type === 'seek-ready' || m.terminal) return;
        const swap = !frame.ready;
        /* a load behind the picture, ready while a drag or a line typed in place is under way, or before it has drawn
           the film as it is now: shown once it may be (the first load, with nothing shown yet, is shown at once) */
        if (swap && shownRef.current && (mustWaitRef.current(key, Number(m.seq)) || held.current?.key === key)) {
          held.current = { key, t: Number(m.t), seq: Math.max(Number(m.seq) || 0, held.current?.key === key ? held.current.seq : 0) };
          setHolding(true);
          return;
        }
        showRef.current(key, Number(m.t), swap, m.drawn !== false);
      } else if (m.type === 'updated') {
        if (m.inPlace) {
          const info: FilmInfo = { ...(m as FilmInfo), of: given.current.get(Number(m.seq)) };
          frameInfo.current.set(key, info);
          if (!managed || frame.ready) onInfo(info);
        } else if (!frame.revision) reload();
      } else if (m.type === 'sounds') {
        const info = frameInfo.current.get(key);
        if (!info || !Array.isArray(m.sounds)) return;
        const next: FilmInfo = { ...info, sounds: m.sounds as Sound[] };
        frameInfo.current.set(key, next);
        if (!managed || frame.ready) onInfo(next);
      } else if (m.type === 'spans') {
        const info = frameInfo.current.get(key);
        if (!info) return;
        const spans = Array.isArray(m.spans) ? m.spans : learnedSpans(info.spans, m.changes ?? m.span);
        if (spans === info.spans) return;
        frameInfo.current.set(key, { ...info, spans });
        if (key === shownRef.current?.key) onSpansRef.current?.(spans);
      } else if (m.type === 'undecoded') {
        if (typeof m.src === 'string' && m.src) onUndecodedRef.current?.(m.src);
      } else if (m.type === 'shown') {
        if (key === shownRef.current?.key) onShownRef.current?.();
      } else if (m.type === 'picked') {
        const resolve = picks.current.get(m.seq);
        picks.current.delete(m.seq);
        resolve?.(m.target ?? null);
      } else if (m.type === 'stage') {
        const resolve = asks.current.get(m.seq);
        asks.current.delete(m.seq);
        resolve?.(m.result ?? null);
      } else if (m.type === 'stage-event') {
        if (key !== shownRef.current?.key) return;
        if (m.event === 'key') {
          const key = new KeyboardEvent('keydown', {
            key: String(m.key), code: String(m.code), repeat: Boolean(m.repeat), metaKey: Boolean(m.metaKey),
            ctrlKey: Boolean(m.ctrlKey), shiftKey: Boolean(m.shiftKey), altKey: Boolean(m.altKey), cancelable: true,
          });
          tell({ event: 'key', key });
          onKeyRef.current?.(key);
        } else if (m.event === 'wheel') {
          /* a wheel over the film while its words are typed in (the frame has the pointer then): sent on from the
             frame, at its place on screen, for the viewer's zoom */
          const el = elements.current.get(key);
          const r = el?.getBoundingClientRect();
          if (!el || !r) return;
          el.dispatchEvent(new WheelEvent('wheel', {
            clientX: r.left + (Number(m.x) * r.width) / stage.w, clientY: r.top + (Number(m.y) * r.height) / stage.h,
            deltaX: Number(m.deltaX) || 0, deltaY: Number(m.deltaY) || 0, deltaMode: Number(m.deltaMode) || 0,
            ctrlKey: Boolean(m.ctrlKey), metaKey: Boolean(m.metaKey), shiftKey: Boolean(m.shiftKey), buttons: Number(m.buttons) || 0,
            bubbles: true, cancelable: true,
          }));
        } else if (m.event === 'typing') {
          const size = fittedBox(m.size);
          tell({ event: 'typing', handle: Number(m.handle), value: String(m.value ?? ''), ...(size ? { size } : {}) });
        } else if (m.event === 'text') {
          const size = fittedBox(m.size);
          tell({
            event: 'text', handle: Number(m.handle), commit: Boolean(m.commit),
            ...(typeof m.value === 'string' ? { value: m.value, before: String(m.before ?? '') } : {}),
            ...(m.hold && typeof m.hold === 'object' ? { hold: m.hold as Record<string, string | null> } : {}),
            ...(size ? { size } : {}),
          });
        }
      } else if (m.type === 'error') {
        /* a load of the version shown (failsQuietly) goes, and is not made again for the same scale */
        if (failsQuietly(framesRef.current, key)) {
          console.warn('film: loading the version shown again failed behind the picture:', m.message);
          quietFailure.current = { rev: frame.rev, scale: scaleOf.current.get(key) };
          setFrames((list) => list.filter((f) => f.key !== key));
          return;
        }
        setFrames((list) => list.map((f) => (f.key === key ? { ...f, error: String(m.message) } : f)));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  });

  /* the picture fits the viewer, whatever its shape */
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const size = (width: number, height: number) => {
      const k = Math.max(0.01, Math.min(width / stage.w, height / stage.h));
      setFit(fill ? { w: Math.floor(width + 0.01), h: Math.floor(height + 0.01), k } : { w: Math.floor(stage.w * k), h: Math.floor(stage.h * k), k });
    };
    /* measured now, before the first picture: the film loads once, for this size */
    if (el.clientWidth > 0 && el.clientHeight > 0) size(el.clientWidth, el.clientHeight);
    setMeasured(true);
    /* sized before the frame is painted: a pinch moves the picture's box every frame, and the film keeps up with it */
    const observer = new ResizeObserver(([entry]) => flushSync(() => size(entry.contentRect.width, entry.contentRect.height)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [stage.w, stage.h, fill]);

  /* a load keeps the scale it was made with */
  if (measured) for (const f of frames) if (!scaleOf.current.has(f.key)) scaleOf.current.set(f.key, pageScale);
  /* the viewer kept a size the load shown does not serve (larger: fullscreen, a pane widened; or far smaller), or the
     switch changed: the film loads again behind (preview-frames scaleServes); at once for a zoom that has settled (it
     waited already) */
  const shownScale = shown ? scaleOf.current.get(shown.key) : undefined;
  const drawnFor = useRef(zoom.drawn);
  const zoomSettled = drawnFor.current !== zoom.drawn;
  useEffect(() => { drawnFor.current = zoom.drawn; }, [zoom.drawn]);
  useEffect(() => {
    if (!shown || shownScale === undefined || scaleServes(shownScale, pageScale) || frames.some((f) => !f.ready)) return undefined;
    const tried = quietFailure.current;
    if (tried && tried.rev === (shown as PreviewFrame).rev && tried.scale === pageScale) return undefined;
    const timer = setTimeout(reload, zoomSettled ? 0 : RESCALE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageScale, shownScale, shown?.key, frames.length]);

  const showError = useSettledProblem(failed, waiting || filmUnavailable);
  return (
    /* `data-film-drawn`: a load of the film has drawn its picture (the app waits for it as it readies a project's page
       behind the one in front: apps/desktop main.mjs); `data-drawing` (and `aria-busy`) until then, unless it failed
       (Studio holds the timeline left on screen while the next one's picture is drawing: lib/navigate showProjectHere) */
    <div className="stage-box" ref={box} data-film-drawn={shown ? '' : undefined}
      {...(!shown && !failed && !filmUnavailable ? { 'data-drawing': '', 'aria-busy': true } : {})}>
      <div className="stage" style={{ width: fit.w, height: fit.h }}>
        {/* the frames, clipped to the picture's whole-px box; each reaches BLEED px or more past it on every side, so the edge
            of a frame (a part of a device px a browser rounds its own way, a backdrop it paints under the film) is
            never on screen as a line along the picture */}
        <div className="stage-frames">
        {(measured ? frames : []).map((f) => (
          <iframe
            key={f.key}
            ref={refOf(f.key)}
            /* `film-missing=skip`: a clip whose file is not there keeps its time and plays as nothing, the rest plays on
               (src/timeline.mjs); the timeline marks it and offers to relink it */
            src={`${folder}film.html?load=${f.key}&film-missing=skip${f.rev ? `&film-rev=${f.rev}` : ''}${scaleOf.current.get(f.key) != null ? `&film-dpr=${scaleOf.current.get(f.key)}` : ''}`}
            /* the film's videos play when the person presses play here: another origin needs this to be allowed */
            allow="autoplay"
            scrolling="no"
            title="film"
            /* the one loading is all but transparent, not hidden: the film is on another site, in a process of its own,
               and a frame hidden from there is not drawn at all, so a page that waits to draw (an image's decode()) would
               never be ready; nor quite 0, or it is not put on screen at all, and is blank for a moment when it is shown */
            data-loading={f === shown || f.leaving ? undefined : ''}
            data-leaving={f.leaving ? '' : undefined}
            style={{
              width: stage.w, height: stage.h,
              transform: frameTransform(fit, stage, fill ? window.devicePixelRatio : undefined),
              /* the one replaced: over the new one until that is on screen */
              ...(f === shown ? {} : f.leaving ? { zIndex: 1, pointerEvents: 'none' } : { opacity: 0.001, pointerEvents: 'none' }),
            }}
          />
        ))}
        </div>
        {shown && !failed && !filmUnavailable ? children : null}
        {!shown && !failed && !filmUnavailable ? <div className="cover"><span role="status" className="text-sweep">{t('plugin.film.project.previewStageMount')}</span></div> : null}
        {showError && managed && shown && !shown.error ? (
          <details className="absolute left-2 top-2 z-[3] max-w-[min(24rem,90%)] rounded-md bg-black/75 px-2.5 py-1.5 text-[11.5px] text-white/85">
            <summary className="cursor-pointer">{t('plugin.film.project.previewPrevious')}</summary>
            <p className="mt-1 max-h-32 overflow-auto break-words text-white/65">{failed}</p>
          </details>
        ) : showError ? (
          <div className="cover" role="alert">
            <div className="max-w-[420px] text-[13px] leading-relaxed text-white/70">
              <p>{t('plugin.film.project.previewFailed')}</p>
              {/* in Safari or Firefox the likely reason is the browser: films are drawn and exported in Chromium */}
              {!chromiumBased() ? <p className="mt-1.5">{t('plugin.film.project.previewBrowser')}</p> : null}
              {/* what went wrong as the film said it, for whoever wants it */}
              <details className="mt-1.5 text-[11.5px] text-white/45">
                <summary className="cursor-pointer select-none hover:text-white/70">{t('plugin.film.project.previewDetails')}</summary>
                <p className="mt-1 break-words text-left">{failed}</p>
              </details>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
});
