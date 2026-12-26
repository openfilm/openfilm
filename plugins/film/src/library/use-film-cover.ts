/**
 * The film's covers where it is played (lib/covers, plugins/film/server/covers.mjs): the tile that opens the cover design
 * (CoverTile), and what the design (Cut's CoverDesigner) is lent of the player there. Cut and Screening use the same one.
 *
 * The design picks a moment on the player itself, lifted over the cover meanwhile: the element it is in goes into the
 * page's top layer at that place (`live`, as full screen lifts it: nothing loads again), cut to the cover's shape.
 */
import React from 'react';
import { appHost, onProjectCoverChange } from 'openfilm/studio';
import { useT } from 'openfilm/studio/base';
import type { ContextMenuEntry } from 'openfilm/studio/ui';
import { coversApi, coverThumb, shapeOf, type CoverList } from '../lib/covers.ts';
import type { PreviewHandle } from '../player/Preview.tsx';
import type { FilmCoverTile } from './CoverTile.tsx';

/** Where the player is shown over the cover while a moment is picked: its box on screen, and what of it is seen. */
export type CoverLivePlace = { left: number; top: number; width: number; height: number; clip: string };

/** The film's own player, as the design uses it. */
export interface CoverPlayer {
  /** the film at a moment, quickly (a drag) */
  show: (seconds: number) => void;
  /** the film at a moment, drawn exactly */
  exact: (seconds: number) => Promise<void>;
  /** back at the playhead */
  back: () => void;
  /** lifted over the cover at that place (null: back in its own) */
  place: (place: CoverLivePlace | null) => void;
  /** the largest it may be lifted to while the design is open (null: none): loaded for that, so a lift loads nothing again */
  serve: (box: { w: number; h: number } | null) => void;
  /** a part of the window as it is on screen (the app's), as a data URL at the screen's pixels, lossless (it is the
      cover's picture until the design is set), with the part of the page it is of (`rect` at the window's whole
      pixels); null where it cannot be taken */
  capture: ((rect: { x: number; y: number; width: number; height: number }) => Promise<{ still: string; rect: { x: number; y: number; width: number; height: number } } | null>) | null;
}

/** What the design is given of the film. */
export interface CoverFilm {
  /** how long it is (ms) */
  ms: number;
  /** the playhead: a new cover's picture is the film there */
  atMs: number;
  stage: { w: number; h: number };
  /** the film's picture at a moment (ms), `w` px wide, standing for `stepMs` of it: the strip's, else its clip's own */
  frameAt: (ms: number, w: number, stepMs?: number) => string | null;
  /** where the main track's shots start (ms) */
  shots: readonly number[];
  /** what the cover shows at once, while it is made or read: the picture the viewer was showing, or the cover's own */
  instant: string | null;
  player: CoverPlayer;
}

export interface FilmCoverBench {
  projectId: string;
  stage: { w: number; h: number } | undefined;
  preview: React.RefObject<PreviewHandle | null>;
  /** the element the picture is in, lifted over the cover; and the place it is lifted out of */
  lifted: React.RefObject<HTMLElement | null>;
  veiled: () => Element | null | undefined;
  /** the film at a moment without moving the playhead (ms); null: back at the playhead */
  skim: (ms: number | null) => void;
  /** a moment kept inside the film (s): its end shows its last frame */
  within: (seconds: number) => number;
  /** the playhead, s */
  head: () => number;
  pause: () => void;
  say: { show: (message: string) => void; showError: (message: string) => void };
}

export function useFilmCover(bench: FilmCoverBench) {
  const t = useT();
  const at = React.useRef(bench);
  at.current = bench;
  const { projectId, stage, lifted } = bench;

  /* ── lifted over the cover ── */
  const [live, setLive] = React.useState<CoverLivePlace | null>(null);
  /* the largest the design may lift the picture to: the film is loaded for it while the design is open */
  const [serve, setServe] = React.useState<{ w: number; h: number } | null>(null);
  const liveOn = live != null;
  /* Put back from over the cover, the stage goes back to the playhead (the design's `back`) only once the page has
     laid it out in the viewer again and drawn that (the commit, then two frames). The film is another site's frame,
     drawn by a process of its own: sent to the playhead as it was put back, it drew the playhead's moment while the
     window still showed it over the cover, and the cover flashed that picture (black first, at times) for up to a
     tenth of a second when the pointer was released after a click or drag. */
  const liveRef = React.useRef<CoverLivePlace | null>(null);
  const going = React.useRef<{ waiting: boolean; back: (() => void) | null }>({ waiting: false, back: null });
  const [leaving, setLeaving] = React.useState(0);
  const place = React.useCallback((to: CoverLivePlace | null) => {
    const leaves = to == null && liveRef.current != null;
    /* lifted again: a way back still waiting is not taken */
    going.current = { waiting: leaves, back: null };
    if (leaves) setLeaving((n) => n + 1);
    liveRef.current = to;
    setLive(to);
  }, []);
  React.useEffect(() => {
    if (!leaving) return undefined;
    const was = going.current;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (going.current !== was) return;
        going.current = { waiting: false, back: null };
        was.back?.();
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [leaving]);
  React.useLayoutEffect(() => {
    const el = lifted.current;
    if (!el || !liveOn || typeof el.showPopover !== 'function') return undefined;
    el.setAttribute('popover', 'manual');
    try { el.showPopover(); } catch { /* lifted already */ }
    return () => {
      try { el.hidePopover(); } catch { /* not lifted */ }
      el.removeAttribute('popover');
    };
  }, [liveOn, lifted]);

  const player = React.useMemo((): CoverPlayer => ({
    show: (seconds) => at.current.skim(seconds * 1000),
    exact: async (seconds) => {
      const p = at.current.preview.current;
      if (!p) return;
      const to = at.current.within(seconds);
      p.scrub(to);
      await p.cue?.(to);
    },
    back: () => {
      if (going.current.waiting) going.current.back = () => at.current.skim(null);
      else at.current.skim(null);
    },
    place,
    serve: setServe,
    /* lossless: the cover's picture until the design is set, drawn pixel for pixel where it was taken (`taken`) */
    capture: appHost?.capture ? async (rect) => {
      let taken = rect;
      const still = await appHost!.capture!(rect, { lossless: true, taken: (r) => { taken = r; } });
      return still ? { still, rect: taken } : null;
    } : null,
  }), [place]);

  /* ── the covers there are ── */
  const [list, setList] = React.useState<CoverList | null>(null);
  const [open, setOpen] = React.useState(false);
  const asked = React.useRef(0);
  const read = React.useCallback(() => {
    const started = ++asked.current;
    void coversApi.list(projectId).then((covers) => { if (started === asked.current) setList(covers); }, () => {});
  }, [projectId]);
  React.useEffect(() => {
    if (open) return undefined;
    read();
    return onProjectCoverChange((changed) => { if (changed === projectId) read(); });
  }, [open, projectId, read]);
  const main = list?.covers.find((c) => c.folder === list.main) ?? null;

  /* The viewer as it was when the design opened, a picture of it laid over its place until the design has closed and the
     player is back: the design lifts the player out of the viewer for each moment picked and puts it back at the
     playhead, which the viewer under the design showed as a flash each time (River, 2026-12-09: "switching the timeline,
     why does the project picture in the background keep flashing"). Taken by the app (none in a browser) */
  const [veil, setVeil] = React.useState<string | null>(null);
  const veilTurn = React.useRef(0);
  const openDesign = React.useCallback(() => {
    at.current.pause();
    const turn = ++veilTurn.current;
    const box = at.current.veiled()?.getBoundingClientRect();
    const capture = appHost?.capture;
    const still: Promise<string | null> = box && box.width > 0 && capture
      ? Promise.race([capture({ x: box.left, y: box.top, width: box.width, height: box.height }).catch(() => null), new Promise<null>((r) => { window.setTimeout(() => r(null), 250); })])
      : Promise.resolve(null);
    void still.then((url) => {
      if (turn !== veilTurn.current) return;
      setVeil(url);
      /* the design shows itself once it is all there (Cut's CoverDesigner), so nothing stands for the cover meanwhile */
      setOpen(true);
    });
  }, []);
  const failed = React.useCallback((e: unknown) => at.current.say.showError(t('plugin.film.covers.failed').replace('{error}', e instanceof Error ? e.message : String(e))), [t]);
  /* the design closed: the player back where it was, and the moments it took from it drawn again sharp, the covers read
     once that is done */
  const close = React.useCallback((done?: { sharpen?: string[]; error?: unknown }) => {
    const { skim, preview, within, head } = at.current;
    if (done?.error) failed(done.error);
    liveRef.current = null;
    going.current = { waiting: false, back: null };
    setLive(null);
    skim(null);
    setOpen(false);
    /* the viewer's picture taken away once the player shows the playhead again in its place */
    const turn = ++veilTurn.current;
    void Promise.race([preview.current?.cue?.(within(head())) ?? null, new Promise((r) => { window.setTimeout(r, 800); })])
      .then(() => { requestAnimationFrame(() => requestAnimationFrame(() => { if (turn === veilTurn.current) setVeil(null); })); });
    if (done?.sharpen?.length) void coversApi.sharpen(projectId, done.sharpen).then(() => read(), () => {});
  }, [projectId, read, failed]);

  /* the page the covers are drawn from opened as the pointer comes to the tile (kept a minute), so the design is ready
     at once when it is pressed (as a link is fetched on hover) */
  const warmed = React.useRef(0);
  const warm = React.useCallback(() => {
    if (Date.now() - warmed.current < 30_000) return;
    warmed.current = Date.now();
    const shape = shapeOf(stage ?? { w: 1920, h: 1080 });
    void coversApi.warm(projectId, { w: shape.w, h: shape.h }).catch(() => { warmed.current = 0; });
  }, [projectId, stage]);

  const tile = React.useMemo((): FilmCoverTile => {
    const folders = (list?.covers ?? []).map((c) => c.folder);
    return {
      thumb: main ? coverThumb(projectId, main, 200) : null,
      open: openDesign,
      warm,
      menu: (): ContextMenuEntry[] => [
        { id: 'open', label: main ? t('plugin.film.covers.menuOpen') : t('plugin.film.covers.tileNewTip'), onSelect: openDesign },
        ...(folders.length ? [
          { id: 'export', label: t('plugin.film.covers.menuExport'), onSelect: () => {
            void coversApi.draw(projectId, folders).then(({ files }) => at.current.say.show(t('plugin.film.covers.exported').replace('{n}', String(files.length))), failed);
          } },
          { id: 'remove-gap', separator: true as const },
          /* to the Recycle Bin: the tile is the dashed Cover again */
          { id: 'remove', label: t('plugin.film.covers.remove'), note: t('covers.removeNote'), danger: true, onSelect: () => {
            void (async () => {
              for (const folder of folders) await coversApi.discard(projectId, folder);
            })().then(() => at.current.say.show(t('plugin.film.covers.removed')), failed).finally(read);
          } },
        ] : []),
      ],
    };
  }, [main, list, projectId, t, openDesign, warm, read, failed]);

  return { list, open, live, serve, veil, player, tile, close };
}

/** How the lifted element is laid out while a moment is picked (`live`). */
export const liftedStyle = (live: CoverLivePlace): React.CSSProperties => ({
  containerType: 'size', position: 'fixed', inset: 'auto', left: live.left, top: live.top, width: live.width, height: live.height,
  margin: 0, padding: 0, border: 0, overflow: 'hidden', background: '#000', color: 'inherit', clipPath: live.clip,
});
