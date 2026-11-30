/**
 * The cover design: one large window over the edit, the film paused under it. Across its top the film's covers, one
 * tab a shape (made only when its "+" is pressed), and the platforms' preview. On its left a rail of what is put on the
 * cover and a panel of it (templates, text, stickers, the picture: cover/CoverAdd); in the middle the cover on its
 * workspace, picked and moved and its words typed on it as on the edit's picture, what is done to what is picked over
 * it, the layers and undo under it, and below it the film as 放映's bar (cover/CoverStrip); on its right Edit (what is
 * picked, or the whole cover) and Design with AI (cover/CoverInspector, cover/CoverAiDesign). Its foot: Cancel (asked
 * first once something changed; Esc too), Set as cover.
 *
 * A cover is a film of one frame (plugins/film/server/covers.mjs), edited here with the edit's own parts: its film
 * (editor/use-film) on the cover's own project, drawn by the edit's Preview and picked by its FilmStageSelect.
 *
 * Quick because nothing is drawn again that the edit has: the picture the edit was showing is there at once
 * (`film.instant`); the strip's pictures are the timeline's (the clips' own where it has none); a moment being picked is
 * shown by the edit's own player, lifted over the cover (`film.player`) with the template over it, and taken as it shows
 * it (a quick picture, `frame-<ms>-q.jpg`), the film drawn again sharp at the cover's size only once the design is set.
 * And nothing waits on what is being done: each step is done once the one before it is, shown where it is done (a
 * spinner on its card), the rest of the design there to use meanwhile; a moment picked stays on the cover as the player
 * shows it while it is written.
 */
import React from 'react';
import { useLanguage, useLibraryIndex, useT } from 'openfilm/studio/react';
import { useFilm } from '../../editor/use-film';
import {
  compactScale, COVER_SHAPES, coversApi, coverThumb, filmApi, filmDocLoc, frameMoment, isCoverLook, isCoverPicture, isLibrarySticker, isQuickFrame,
  isTextClip, libraryLookPage, parseFilmDocLoc, Preview, shapeOf, withRootVars, withWords,
  type CoverInfo, type CoverList, type CoverLook, type CoverShape, type FilmDoc, type FilmInfo, type FilmOverride, type PreviewHandle, type StageElement,
} from '@openfilm/film/page';
import { type Clip, type Film, type Op, type ProjectFilm } from '@openfilm/film/page';
import { FilmStageSelect, type FilmStageControl, type LayerGeometry, type StageClipEdit } from '../FilmStageSelect';
import { ConfirmDialog, LargeDialog, Toast, useToast } from 'openfilm/studio/ui';
import { coverClock, CoverActionBar, CoverCanvasTools, CoverFooter, CoverTopBar, type CoverLayer } from './CoverChrome';
import { CoverStrip } from './CoverStrip';
import { COVER_BACKGROUND_LEAD, COVER_PICTURE_LEAD, COVER_REDRAW_LEAD, CoverLookPreview, lookDefault, lookText, madePath, readLooksAhead, type CoverMakeAsk, type CoverPictureView } from './CoverAi';
import { CoverAdd, type CoverPictureActions, type CoverTab, type CoverWords } from './CoverAdd';
import { CoverLayerPanel, CoverLayersSection, CoverLookSection, CoverPictureSection, CoverSide, Section, type CoverSideTab, type PictureLook } from './CoverInspector';
import { CoverAiDesign, type CoverDesign } from './CoverAiDesign';
import { CoverCropBar, CoverCropOverlay, fillBox, type CropBox } from './CoverCrop';
import { CoverPlatform, PLATFORMS, type CoverDevice, type CoverPlatformId } from './CoverPlatform';
import { TextInspector } from '../TextInspector';
import type { PropsHost } from '../PropertiesSection';
import { hugText } from '../../lib/text-box';
import { propsOf, propValue, withPropValue } from '../../lib/component-props';
import { layerTarget, pageClipOf } from '../../lib/stage-layers';
import { nextOverrides, type OverrideGeometry } from '../../lib/film-overrides';
import {
  BUILT_IN, builtInItem, libraryBox, makeMedia, nameOf, pageUrl, project, TEXT_COMPONENT, type LibraryItem,
} from 'openfilm/studio';

/** A cover of the film, opened here: its folder and the project it is edited as. */
type Open = { folder: string; id: string };
type Stage = { w: number; h: number };
type Rect = { left: number; top: number; width: number; height: number };

/** How the design says what happened: its own toast, in its window (the edit's is under the windows over it). */
export type CoverSay = { show: (message: string) => void; showError: (message: string) => void };

/** Where the edit's player is shown over the cover while a moment is picked: its box on screen, and what of it is seen. */
export type CoverLivePlace = Rect & { clip: string };

/** The edit's own player, as the design uses it (components/ProjectView). */
export interface CoverPlayer {
  /** the film at a moment, quickly (a drag) */
  show: (seconds: number) => void;
  /** the film at a moment, drawn exactly */
  exact: (seconds: number) => Promise<void>;
  /** back at the edit's playhead */
  back: () => void;
  /** lifted over the cover at that place (null: back in the edit) */
  place: (place: CoverLivePlace | null) => void;
  /** a part of the window as it is on screen (the app's), a JPEG as a data URL; null where it cannot be taken */
  capture: ((rect: { x: number; y: number; width: number; height: number }) => Promise<string | null>) | null;
}

/** What the edit gives the design of its film. */
export interface CoverFilm {
  /** how long it is (ms) */
  ms: number;
  /** the playhead: a new cover's picture is the film there */
  atMs: number;
  stage: Stage;
  /** the film's picture at a moment (ms), `w` px wide, standing for `stepMs` of it: the timeline's, else its clip's own */
  frameAt: (ms: number, w: number, stepMs?: number) => string | null;
  /** where the main track's shots start (ms) */
  shots: readonly number[];
  /** what the cover shows at once, while it is made or read: the picture the edit's viewer was showing, or the cover's own */
  instant: string | null;
  player: CoverPlayer;
}

export function CoverDesigner({ projectId, filmTitle, film, onClose }: {
  /** the film the covers are of */
  projectId: string;
  filmTitle: string;
  film: CoverFilm;
  /** closed; once set, the covers whose quick pictures are to be drawn again sharp */
  onClose: (done?: { sharpen: string[] }) => void;
}) {
  const t = useT();
  const [list, setList] = React.useState<CoverList | null>(null);
  const [open, setOpen] = React.useState<Open | null>(null);
  /* the shape a cover is being made in (the first as the design opens, or a shape added) */
  const [making, setMaking] = React.useState<CoverShape['id'] | null>(null);
  /* what is being done now, each by its name (a template's id, 'picture', 'frame', 'make'…): shown where it is done,
     nothing else held */
  const [working, setWorking] = React.useState<readonly string[]>([]);
  /* Cancel or Set as cover pressed: done once all that is being done is */
  const [finishing, setFinishing] = React.useState(false);
  const finishingRef = React.useRef(false);
  const [platform, setPlatform] = React.useState(false);
  const [device, setDevice] = React.useState<CoverDevice>('phone');
  const [tab, setTab] = React.useState<CoverTab>('look');
  const [line, setLine] = React.useState('');
  const [side, setSide] = React.useState<CoverSideTab>('edit');
  /* the covers taken away in this design (a tab's ×): gone once it is set, back when it is cancelled */
  const [removed, setRemoved] = React.useState<readonly string[]>([]);
  const [asking, setAsking] = React.useState(false);
  /* each cover the design reached as it was when it got there (null: made here), for Cancel; and whether anything changed */
  const design = React.useRef(new Map<string, string | null>());
  const dirty = React.useRef(false);
  /* what the cover open does for the design: write what it still has, and let go of what is picked (Esc) */
  const editor = React.useRef<{ settled: () => Promise<unknown>; escape: () => boolean } | null>(null);
  /* the cover opened first, which shows at once what the edit was showing (`film.instant`) */
  const firstOpened = React.useRef<string | null>(null);
  const filmShape = shapeOf(film.stage);
  /* what went wrong, said in the design's own window: the edit's toast is drawn under the windows over the edit, so a
     subject that could not be cut out said nothing (2026-11-30, "抠出主体点了没反应") */
  const toast = useToast();
  const failed = React.useCallback((e: unknown) => toast.showError(t('plugin.cut.covers.failed').replace('{error}', e instanceof Error ? e.message : String(e))), [t, toast]);
  const reload = React.useCallback(() => coversApi.list(projectId).then(setList, () => {}), [projectId]);
  /* Each step done once the one before it is (`chain`); what takes a while (a picture made with AI, a subject cut out,
     a moment being taken) beside them (`alone`). False once the design is being finished. */
  const chain = React.useRef<Promise<unknown>>(Promise.resolve());
  const beside = React.useRef(new Set<Promise<unknown>>());
  const job = React.useCallback((what: string, run: () => Promise<unknown>, { alone = false }: { alone?: boolean } = {}) => {
    if (finishingRef.current) return false;
    setWorking((w) => [...w, what]);
    const over = () => setWorking((w) => { const i = w.indexOf(what); return i < 0 ? w : [...w.slice(0, i), ...w.slice(i + 1)]; });
    if (alone) {
      const done: Promise<unknown> = run().catch(failed).finally(() => { beside.current.delete(done); over(); });
      beside.current.add(done);
    } else chain.current = chain.current.then(run).catch(failed).finally(over);
    return true;
  }, [failed]);
  /* Cancel and Set as cover: once all that is being done is done, nothing else after them */
  const finish = (run: () => Promise<unknown>) => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    setFinishing(true);
    void Promise.all([chain.current, ...beside.current]).then(run).catch(failed).finally(() => { finishingRef.current = false; setFinishing(false); });
  };
  const openFolder = React.useCallback(async (folder: string) => {
    const { project: opened } = await coversApi.open(projectId, folder);
    setOpen({ folder, id: opened.id });
  }, [projectId]);
  /* opened: the film's main cover, else its first, else one made in the film's own shape with the film at the playhead
     (as the edit's viewer showed it, when the app took its picture: there at once) */
  React.useEffect(() => {
    let live = true;
    void (async () => {
      const got = await coversApi.list(projectId);
      if (!live) return;
      setList(got);
      const first = got.main ?? got.covers[0]?.folder;
      if (first) { firstOpened.current = first; await openFolder(first); return; }
      setMaking(filmShape.id);
      const at = Math.max(0, Math.min(film.ms - 1, film.atMs)) / 1000;
      const still = film.instant?.startsWith('data:image/') ? film.instant : undefined;
      const { folder } = await coversApi.make(projectId, { name: filmShape.id, stage: { w: filmShape.w, h: filmShape.h }, ...(film.ms > 0 ? { at, ...(still ? { still } : {}) } : {}) });
      design.current.set(folder, null);
      firstOpened.current = folder;
      if (!live) return;
      await reload();
      await openFolder(folder);
      setMaking(null);
    })().catch((e) => { failed(e); onClose(); });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const covers = (list?.covers ?? []).filter((c) => !removed.includes(c.folder));
  const changed = React.useCallback(() => { dirty.current = true; }, []);
  /* Cancel: every cover the design reached put back as it was, every one it made taken away */
  const discard = () => finish(async () => {
    for (const [folder, text] of design.current) {
      // eslint-disable-next-line no-await-in-loop
      await (text == null ? coversApi.discard(projectId, folder) : coversApi.restore(projectId, folder, text)).catch(() => {});
    }
    design.current.clear();
    onClose();
  });
  const cancel = () => { if (finishingRef.current) return; if (dirty.current) setAsking(true); else discard(); };
  const done = () => finish(async () => {
    if (!open) return;
    await editor.current?.settled();
    await coversApi.main(projectId, open.folder);
    for (const folder of removed) await coversApi.discard(projectId, folder).catch(() => {}); // eslint-disable-line no-await-in-loop
    const sharpen = [...design.current.keys()].filter((folder) => !removed.includes(folder));
    design.current.clear();
    onClose({ sharpen });
  });
  const pickCover = (cover: CoverInfo) => { void openFolder(cover.folder).catch(failed); };
  /* a "+": a copy of the cover open, laid out again in this shape (its moment drawn again at its size) */
  const makeShape = (shape: CoverShape) => {
    if (!open || making) return;
    setMaking(shape.id);
    void (async () => {
      await editor.current?.settled();
      const { folder } = await coversApi.make(projectId, { name: shape.id, stage: { w: shape.w, h: shape.h }, from: open.folder });
      design.current.set(folder, null);
      dirty.current = true;
      await reload();
      await openFolder(folder);
    })().catch(failed).finally(() => setMaking(null));
  };
  const removeCover = (cover: CoverInfo) => {
    const rest = covers.filter((c) => c.folder !== cover.folder);
    if (!rest.length) return;
    dirty.current = true;
    setRemoved((was) => [...was, cover.folder]);
    if (open?.folder === cover.folder) pickCover(rest.find((c) => c.folder === list?.main) ?? rest[0]!);
  };

  const shownCover = list?.covers.find((c) => c.folder === open?.folder) ?? null;
  const placeholder = open?.folder === firstOpened.current ? film.instant
    : shownCover && design.current.get(shownCover.folder) !== null ? coverThumb(projectId, shownCover, 240) : null;
  return (
    <LargeDialog label={t('plugin.cut.covers.designTitle')} onClose={cancel} closeLabel={t('plugin.cut.covers.cancel')}
      onEscape={() => editor.current?.escape() ?? false}>
      <div data-cover-design="" className="flex min-h-0 flex-1 flex-col">
        <CoverTopBar filmTitle={filmTitle} filmShape={filmShape.id} covers={covers} main={list?.main ?? null} current={open?.folder ?? null} making={making}
          disabled={!open || finishing} preview={platform} onPreview={setPlatform} onOpen={pickCover} onMake={makeShape} onRemove={removeCover} />
        {open ? (
          <CoverEditor key={open.id} projectId={projectId} filmTitle={filmTitle} film={film} open={open} list={list} cover={shownCover}
            working={working} finishing={finishing} job={job} platform={platform} device={device} onDevice={setDevice} tab={tab} onTab={setTab} line={line} onLine={setLine} side={side} onSide={setSide}
            design={design.current} reload={reload} failed={failed} toast={toast} changed={changed} editorRef={editor} placeholder={placeholder} />
        ) : (
          <CoverMaking film={film} list={list} shape={COVER_SHAPES.find((s) => s.id === (making ?? filmShape.id))!} tab={tab} onTab={setTab} line={line} onLine={setLine} side={side} onSide={setSide} />
        )}
        <CoverFooter busy={finishing} ready={open != null} onCancel={cancel} onDone={done} />
      </div>
      <ConfirmDialog open={asking} danger title={t('plugin.cut.covers.discardTitle')} confirmLabel={t('plugin.cut.covers.discardGo')} cancelLabel={t('plugin.cut.covers.keepEditing')}
        initialFocus="cancel" onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); discard(); }} />
      <Toast toast={toast.current} />
    </LargeDialog>
  );
}

/**
 * The middle of the design: the cover on its workspace, dark as the edit's viewer is in either theme (its own parts
 * drawn dark with it), and under the cover the film's bar (or the crop's), as wide as the cover and no narrower than
 * Screening's.
 */
function Workspace({ area, children, under, width }: { area?: React.Ref<HTMLDivElement>; children: React.ReactNode; under: React.ReactNode; width: number }) {
  return (
    <main data-theme="dark" className="relative flex min-w-0 flex-1 flex-col bg-[color-mix(in_srgb,var(--bg-viewer,#191919)_88%,#000)] text-[var(--text)]">
      <div ref={area} data-cover-area="" className="relative min-h-0 flex-1 overflow-hidden"
        style={{ backgroundImage: 'radial-gradient(rgb(255 255 255 / .06) 1px, transparent 1px)', backgroundSize: '18px 18px' }}>
        {children}
      </div>
      {under ? <div className="shrink-0 px-6 pb-2"><div className="mx-auto w-full" style={{ maxWidth: Math.max(560, width) }}>{under}</div></div> : null}
    </main>
  );
}

/** While the first cover is made: the design as it will be, the picture the edit was showing on it. */
function CoverMaking({ film, list, shape, tab, onTab, line, onLine, side, onSide }: {
  film: CoverFilm; list: CoverList | null; shape: CoverShape; tab: CoverTab; onTab: (tab: CoverTab) => void; line: string; onLine: (line: string) => void;
  side: CoverSideTab; onSide: (tab: CoverSideTab) => void;
}) {
  const stage = { w: shape.w, h: shape.h };
  const [width, setWidth] = React.useState(0);
  return (
    <div className="flex min-h-0 flex-1">
      <CoverAdd tab={tab} onTab={onTab} line={line} onLine={onLine} looks={list?.looks ?? null} lookNow={null} stage={stage}
        picture={film.instant ? { url: film.instant, page: false } : null} working={[]} disabled textStyles={[]} stickers={[]} pictures={null}
        onLook={() => {}} onNoLook={() => {}} onWords={() => {}} onThing={() => {}} />
      <Workspace width={width} under={<CoverStrip lengthMs={film.ms} at={film.atMs / 1000} shots={film.shots} aspect={film.stage.w / film.stage.h} frameAt={film.frameAt} disabled onPress={() => {}} onMove={() => {}} onRelease={() => {}} />}>
        <Fitted stage={stage} onWidth={setWidth}>
          {film.instant ? <img src={film.instant} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" /> : null}
          <Working />
        </Fitted>
      </Workspace>
      <CoverSide tab={side} onTab={onSide} edit={null} ai={null} />
    </div>
  );
}

/** A small mark on the cover while what it shows is being made. */
function Working() {
  return (
    <span aria-hidden data-cover-working="" className="absolute right-3 top-3 z-[10] flex h-7 w-7 items-center justify-center rounded-full bg-black/60 backdrop-blur">
      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/90 border-t-transparent" />
    </span>
  );
}

/** The cover's film with one clip's own CSS shown as `style` (a slider being dragged). */
const withStyleShown = (value: Film, id: string, style: string): Film => ({
  ...value, tracks: value.tracks.map((tr) => ({ ...tr, clips: tr.clips.map((c) => (c.id === id ? { ...c, style } : c)) })),
});

const FILTER = /\s*filter:\s*[^;]*;?/;
/** A picture's brightness, contrast, saturation (−100…100) and blur (px), as its CSS has them. */
function pictureLook(style: string | undefined): PictureLook {
  const f = /filter:\s*([^;]*)/.exec(style ?? '')?.[1] ?? '';
  const of = (name: string) => { const m = new RegExp(`${name}\\(([\\d.]+)\\)`).exec(f); return m ? Math.round((Number(m[1]) - 1) * 100) : 0; };
  const blur = /blur\(([\d.]+)px\)/.exec(f)?.[1];
  return { brightness: of('brightness'), contrast: of('contrast'), saturation: of('saturate'), blur: blur != null ? Math.round(Number(blur)) : 0 };
}
function withPictureLook(style: string | undefined, look: PictureLook): string | null {
  const rest = (style ?? '').replace(FILTER, '').trim();
  const k = (n: number) => Math.round((1 + n / 100) * 100) / 100;
  const parts = [look.brightness ? `brightness(${k(look.brightness)})` : '', look.contrast ? `contrast(${k(look.contrast)})` : '',
    look.saturation ? `saturate(${k(look.saturation)})` : '', look.blur ? `blur(${look.blur}px)` : ''].filter(Boolean);
  const next = `${rest}${rest && !rest.endsWith(';') ? ';' : ''}${parts.length ? ` filter: ${parts.join(' ')};` : ''}`.trim();
  return next || null;
}

/** The words put on from the Text tab: how tall their box is (a part of the cover's short side), their weight, where they sit. */
const WORDS: Record<CoverWords, { fit: number; weight: string; y: number }> = {
  title: { fit: 0.26, weight: '900', y: 0.4 }, subtitle: { fit: 0.14, weight: '700', y: 0.6 }, body: { fit: 0.09, weight: '500', y: 0.7 },
};

/** The cover open in the design: its film, edited here. */
function CoverEditor({ projectId, filmTitle, film: outer, open, list, cover, working, finishing, job, platform, device, onDevice, tab, onTab, line, onLine, side, onSide,
  design, reload, failed, toast, changed, editorRef, placeholder }: {
  projectId: string;
  filmTitle: string;
  film: CoverFilm;
  open: Open;
  list: CoverList | null;
  cover: CoverInfo | null;
  /** what is being done now (cover/CoverDesigner `job`) */
  working: readonly string[];
  finishing: boolean;
  job: (what: string, run: () => Promise<unknown>, how?: { alone?: boolean }) => boolean;
  platform: boolean;
  device: CoverDevice;
  onDevice: (device: CoverDevice) => void;
  tab: CoverTab;
  onTab: (tab: CoverTab) => void;
  line: string;
  onLine: (line: string) => void;
  side: CoverSideTab;
  onSide: (tab: CoverSideTab) => void;
  design: Map<string, string | null>;
  reload: () => Promise<void>;
  failed: (e: unknown) => void;
  toast: CoverSay;
  changed: () => void;
  editorRef: React.MutableRefObject<{ settled: () => Promise<unknown>; escape: () => boolean } | null>;
  /** what the cover shows until it is drawn */
  placeholder: string | null;
}) {
  const t = useT();
  const language = useLanguage();
  const here = open.folder;
  const name = open.folder.split('/').pop()!;
  const [loaded, setLoaded] = React.useState<ProjectFilm | null>(null);
  React.useEffect(() => {
    let live = true;
    void filmApi.film(open.id).then((got) => {
      if (!live) return;
      if (!design.has(open.folder)) design.set(open.folder, got.text);
      setLoaded(got);
    }, failed);
    return () => { live = false; };
  }, [open.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const preview = React.useRef<PreviewHandle>(null);
  const stageControl = React.useRef<FilmStageControl | null>(null);
  const initial = React.useMemo(() => (loaded?.value ? { value: loaded.value, rev: loaded.rev } : null), [loaded]);
  const filmRef = React.useRef<Film | null>(null);
  const film = useFilm(open.id, initial, React.useCallback((value: Film, _kind: 'edit' | 'server', head?: string) => {
    filmRef.current = value;
    preview.current?.update(value, head);
  }, []), () => {});
  filmRef.current = film.film;
  const [info, setInfo] = React.useState<FilmInfo | null>(null);
  /* drawn once: what stood in for it goes */
  const [drawn, setDrawn] = React.useState(false);
  const [picked, setPicked] = React.useState<StageElement | null>(null);
  /* the clips in hand (a layer's row clicked, or a whole clip picked on the picture) */
  const [held, setHeld] = React.useState<readonly string[]>([]);
  const [pf, setPf] = React.useState<CoverPlatformId | null>(null);
  const stage = film.film?.stage ?? loaded?.value?.stage ?? cover?.stage ?? { w: 1920, h: 1080 };
  const shape = shapeOf(stage);
  const platformId = pf && PLATFORMS[shape.id].includes(pf) ? pf : PLATFORMS[shape.id][0]!;
  const looks = React.useMemo(() => list?.looks.items ?? [], [list]);
  React.useEffect(() => { if (looks.length) readLooksAhead(looks.map(libraryLookPage)); }, [looks]);
  /* the covers' small pictures (the top bar's) drawn again a while after the last change */
  const value = film.film;
  const first = React.useRef(true);
  React.useEffect(() => {
    if (!value) return undefined;
    if (first.current) { first.current = false; return undefined; }
    const timer = window.setTimeout(() => void reload(), 1500);
    return () => window.clearTimeout(timer);
  }, [value, reload]);
  /* the platforms' preview opened: what is still being written written, the small picture drawn as it is now */
  React.useEffect(() => { if (platform) void film.settled().then(() => reload()); }, [platform]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = React.useCallback(async (ops: Op[], label: string) => {
    stageControl.current?.flushPending();
    const why = await film.edit(ops, label);
    if (why) toast.showError(why);
    else changed();
    return why;
  }, [film, toast, changed]);

  /* ── the picture's own editing: what the stage picks and moves, written as the edit writes it ── */
  const editBlocks = React.useCallback((edits: StageClipEdit[]): Promise<string | null> => {
    const now = filmRef.current;
    const mapped = edits.map((e) => {
      const at = parseFilmDocLoc(e.loc);
      return { clip: at ? now?.tracks[at.track]?.clips[at.clip]?.id ?? null : null, prop: e.prop, value: e.value };
    });
    if (mapped.some((e) => !e.clip)) return Promise.resolve(t('plugin.cut.timeline.editFail'));
    return edit([{ op: 'props', edits: mapped as never }], 'plugin.cut.covers.stepLayer');
  }, [edit, t]);
  const editOverride = React.useCallback(async (element: StageElement, patch: OverrideGeometry | null): Promise<string | null> => {
    const riders = await stageControl.current?.riders(element, patch) ?? [];
    const doc = filmRef.current as unknown as FilmDoc | null;
    const found = doc ? pageClipOf(doc, element) : null;
    const target = layerTarget(element);
    if (!found || !target) return t('plugin.cut.timeline.editFail');
    let next = nextOverrides(found.clip.overrides, target, patch);
    for (const r of riders) next = nextOverrides(next ?? undefined, { at: r.at, ...(r.n != null ? { n: r.n } : {}) }, r.patch);
    const why = await editBlocks([{ loc: found.loc, prop: 'overrides', value: next as never }]);
    if (why) stageControl.current?.release(element);
    return why;
  }, [editBlocks, t]);
  const transformLayer = React.useCallback((element: StageElement, g: LayerGeometry) => editOverride(element, { t: g.t, s: compactScale(g.s[0], g.s[1]), r: g.r }), [editOverride]);
  const transformLayers = React.useCallback((all: ReadonlyArray<{ element: StageElement; g: LayerGeometry }>) => {
    void (async () => { for (const { element, g } of all) await transformLayer(element, g); })(); // eslint-disable-line no-await-in-loop
  }, [transformLayer]);
  const editTextInline = React.useCallback(async (element: StageElement, text: string, typed?: Record<string, string | null>) => {
    if (!element.text) return t('plugin.cut.timeline.editFail');
    const hold = typed ?? await stageControl.current?.holdStyle(element, {}, text) ?? {};
    stageControl.current?.previewText(element, text);
    const why = await editOverride(element, { text, ...(Object.keys(hold).length ? { style: hold } : {}) } as OverrideGeometry);
    if (why) stageControl.current?.previewText(element, element.text.value);
    return why;
  }, [editOverride, t]);

  /* ── the cover's parts ── */
  const clips = (film.film?.tracks ?? []).flatMap((tr, track) => tr.clips.map((clip, i) => ({ clip, track, loc: filmDocLoc(track, i) })));
  const clipAt = (loc: string | null) => clips.find((c) => c.loc === loc) ?? null;
  const pictureNow = clips.find((c) => isCoverPicture(c.clip)) ?? null;
  const lookNow = clips.find((c) => isCoverLook(c.clip)) ?? null;
  const lookIdOf = (src: string) => /^look-([^/]+)\.html$/.exec(src)?.[1] ?? null;
  const lookOfNow = lookNow ? looks.find((l) => l.id === lookIdOf(lookNow.clip.src)) ?? null : null;
  const lookName = (id: string) => nameOf(looks.find((l) => l.id === id)?.name ?? { en: id }, language);
  const kindOf = (clip: Clip): CoverLayer['kind'] => (isCoverLook(clip) ? 'look' : isCoverPicture(clip) ? 'picture' : /-subject/.test(clip.src) ? 'subject'
    : isTextClip(clip.src) ? 'words' : isLibrarySticker(clip.src) ? 'sticker' : 'other');
  const layerName = (clip: Clip) => {
    const look = lookIdOf(clip.src);
    return look ? lookName(look) : isCoverPicture(clip) ? t('plugin.cut.covers.picture') : /-subject/.test(clip.src) ? t('plugin.cut.covers.subject')
      : (clip.overrides as FilmOverride[] | undefined)?.map((o) => (o as { text?: unknown }).text).find((w): w is string => typeof w === 'string')
        ?? clip.src.split('/').pop()!.replace(/\.[^.]+$/, '');
  };
  const layers: CoverLayer[] = clips.map(({ clip, loc }) => ({ loc, kind: kindOf(clip), name: layerName(clip) }));

  /* a part of the cover as its film has it now, not as this render saw it: a step done after another reads what that
     one left */
  const partNow = (is: (c: Clip) => boolean) => {
    const tracks = filmRef.current?.tracks ?? [];
    for (let track = 0; track < tracks.length; track++) {
      const clip = tracks[track]!.clips.find(is);
      if (clip) return { clip, track };
    }
    return null;
  };
  /* a template put on the cover, with words and colors of its own (an AI's design) or the words already written kept */
  const putLook = async (id: string, given?: { words: Record<string, string>; colors: Record<string, string> }) => {
    const { clip } = await coversApi.look(projectId, here, id);
    const had = partNow(isCoverLook)?.clip;
    const after = propsOf({ attrs: clip.attrs });
    let overrides: FilmOverride[] = [];
    if (given) {
      for (const p of after) {
        const v = p.type === 'text' ? given.words[p.name] : p.type === 'var' ? given.colors[p.var] : undefined;
        if (v != null) overrides = withPropValue(overrides, p, v) ?? overrides;
      }
    } else if (had) {
      const before = propsOf(had);
      for (const p of after) {
        if (p.type !== 'text') continue;
        const same = before.find((b) => b.type === 'text' && b.name === p.name);
        const kept = same ? propValue(had.overrides as FilmOverride[] | undefined, same) : null;
        if (kept != null) overrides = withPropValue(overrides, p, kept) ?? overrides;
      }
    }
    if (!had) {
      await edit([{ op: 'insert', clip: { ...clip, ...(overrides.length ? { overrides } : {}) }, track: { insert: 0 } } as never], 'plugin.cut.covers.stepLook');
      return;
    }
    await edit([
      { op: 'set', clip: had.id, field: 'src', value: clip.src },
      { op: 'fields', clip: had.id, fields: { attrs: clip.attrs ?? null, overrides: overrides.length ? overrides : null } },
    ] as never, 'plugin.cut.covers.stepLook');
  };
  const applyLook = (look: CoverLook) => job(look.id, () => putLook(look.id));
  const applyDesign = (d: CoverDesign) => new Promise<void>((resolve) => {
    if (!job(d.look, async () => { try { await putLook(d.look, d); } finally { resolve(); } })) resolve();
  });
  const noLook = () => job('look', async () => {
    const had = partNow(isCoverLook)?.clip;
    if (had) await edit([{ op: 'remove', clip: had.id } as never], 'plugin.cut.covers.stepLook');
  });
  const putPicture = async (clip: { src: string; box?: { x: number; y: number; w: number; h: number }; style?: string }, label: string) => {
    const had = partNow(isCoverPicture)?.clip;
    /* its look (brightness, blur…) kept across a new picture */
    const filter = /filter:\s*[^;]*;?/.exec(had?.style ?? '')?.[0];
    const style = [clip.style, filter].filter(Boolean).join(' ').trim() || null;
    await edit((had
      ? [{ op: 'set', clip: had.id, field: 'src', value: clip.src }, { op: 'fields', clip: had.id, fields: { box: clip.box ?? null, style } }]
      : [{ op: 'insert', clip: { id: 'frame', time: [0, 1], ...clip }, track: { insert: filmRef.current?.tracks.length ?? 0 } }]) as never, label);
  };
  const folderUrl = (src: string) => (loaded ? new URL(src.split('#')[0]!, loaded.folder.endsWith('/') ? loaded.folder : `${loaded.folder}/`).href : null);
  /* the cover drawn with what it has now (its new picture in), or given up on after a while */
  const drawnNow = async () => {
    await Promise.race([preview.current?.cue?.(0) ?? Promise.resolve(null), new Promise((r) => { window.setTimeout(r, 1500); })]);
    await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); });
  };

  /* ── a moment of the film picked: the edit's own player lifted over the cover shows it as it is dragged, the template
     over it; let go, it is taken as the player shows it (the app's picture of it) and written while the person goes on,
     the player kept over the cover until the cover has drawn it, then back in the edit. A moment picked meanwhile is
     taken instead of the one before; nothing else waits on it. ── */
  const area = React.useRef<HTMLDivElement>(null);
  const canvasEl = () => area.current?.querySelector<HTMLElement>('[data-cover-canvas]') ?? null;
  const [live, setLive] = React.useState<number | null>(null);
  const [liveRect, setLiveRect] = React.useState<Rect | null>(null);
  /* where the player is not lifted (no place for it): the strip's own picture there, over the cover */
  const [liveStill, setLiveStill] = React.useState<string | null>(null);
  const [taking, setTaking] = React.useState<number | null>(null);
  const lift = (): Rect | null => {
    const c = canvasEl();
    if (!c) return null;
    const r = c.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return null;
    const f = outer.stage;
    const k = Math.max(r.width / f.w, r.height / f.h);
    const w = Math.ceil(f.w * k), h = Math.ceil(f.h * k);
    const left = Math.round(r.left + (r.width - w) / 2), top = Math.round(r.top + (r.height - h) / 2);
    const x = Math.max(0, r.left - left), y = Math.max(0, r.top - top);
    outer.player.place({ left, top, width: w, height: h, clip: `inset(${y}px ${Math.max(0, left + w - r.right)}px ${Math.max(0, top + h - r.bottom)}px ${x}px)` });
    const rect = { left: r.left, top: r.top, width: r.width, height: r.height };
    setLiveRect(rect);
    return rect;
  };
  const lifted = React.useRef<Rect | null>(null);
  const showAt = (s: number) => {
    setLive(s);
    outer.player.show(s);
    if (!lifted.current) setLiveStill(outer.frameAt(s * 1000, 960, 100));
  };
  const drop = () => {
    if (lifted.current) outer.player.place(null);
    outer.player.back();
    lifted.current = null;
    setLive(null);
    setLiveRect(null);
    setLiveStill(null);
  };
  /* pressed on the strip, until let go; the moment asked for last, not taken yet; whether one is being taken */
  const pressing = React.useRef(false);
  const wanted = React.useRef<number | null>(null);
  const takingNow = React.useRef(false);
  const press = (s: number) => {
    pressing.current = true;
    if (!lifted.current) lifted.current = lift();
    showAt(s);
  };
  /* nothing pressed, asked for or being taken: the player goes back */
  const settle = () => {
    if (takingNow.current || pressing.current || wanted.current != null) return;
    setTaking(null);
    drop();
  };
  const take = (s: number) => {
    wanted.current = s;
    setTaking(s);
    if (takingNow.current) return;
    takingNow.current = true;
    const started = job('frame', async () => {
      try {
        while (wanted.current != null) {
          const at = wanted.current;
          wanted.current = null;
          if (!lifted.current) lifted.current = lift();
          showAt(at);
          await outer.player.exact(at); // eslint-disable-line no-await-in-loop
          /* another moment asked for, or the strip pressed again, meanwhile: not this one */
          if (wanted.current != null || pressing.current) continue;
          const r = lifted.current;
          // eslint-disable-next-line no-await-in-loop
          const still = r && outer.player.capture ? await outer.player.capture({ x: r.left, y: r.top, width: r.width, height: r.height }).catch(() => null) : null;
          if (wanted.current != null || pressing.current) continue;
          const { clip } = await coversApi.frame(projectId, here, at, still ?? undefined); // eslint-disable-line no-await-in-loop
          if (wanted.current != null) continue;
          await putPicture(clip, 'plugin.cut.covers.stepFrame'); // eslint-disable-line no-await-in-loop
          await drawnNow(); // eslint-disable-line no-await-in-loop
        }
      } finally {
        takingNow.current = false;
        settle();
      }
    }, { alone: true });
    if (!started) { takingNow.current = false; wanted.current = null; settle(); }
  };
  const release = (s: number | null) => {
    pressing.current = false;
    if (s != null) take(s);
    else settle();
  };
  React.useEffect(() => () => { if (lifted.current) outer.player.place(null); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const local = (file: File) => job('picture', async () => {
    const picture = await coversApi.upload(projectId, file);
    const { clip } = await coversApi.picture(projectId, here, { picture });
    await putPicture(clip, 'plugin.cut.covers.stepPicture');
  });
  const color = (css: string) => job('picture', async () => {
    const { clip } = await coversApi.picture(projectId, here, { color: css });
    await putPicture(clip, 'plugin.cut.covers.stepPicture');
  });
  /** a cover's picture as the film's folder names it (what a service is given to work from); null for a color */
  const pictureFileOf = (had: { src: string } | undefined) => {
    if (!had || /^color-/.test(had.src)) return null;
    const src = had.src.split('#')[0]!;
    return src.startsWith('../../') ? src.slice(6) : `${here}/${src}`;
  };
  const pictureFile = () => pictureFileOf(pictureNow?.clip);
  const root = loaded ? loaded.project.path.replace(/[\\/]covers[\\/][^\\/]+[\\/]?$/, '') : null;
  const cutSubject = async () => {
    const had = partNow(isCoverPicture);
    const file = pictureFileOf(had?.clip);
    if (!file || !had || !root) return;
    const text = await makeMedia(root, 'cutout', { src: file, out: `cover-${name}-subject-${Date.now().toString(36)}` }, {});
    await edit([{ op: 'insert', clip: { src: `../../${madePath(text)}`, time: [0, 1], ...(had.clip.box ? { box: had.clip.box } : {}), ...(had.clip.style ? { style: had.clip.style } : {}) }, track: { insert: had.track } } as never], 'plugin.cut.covers.stepCutout');
  };
  const make = (ask: CoverMakeAsk) => job('make', async () => {
    if (!root) return;
    const ref = ask.fromPicture ? pictureFileOf(partNow(isCoverPicture)?.clip) : null;
    if (ask.keepSubject && !partNow((c) => /-subject/.test(c.src))) await cutSubject();
    const lead = ask.keepSubject ? COVER_BACKGROUND_LEAD : ref ? COVER_REDRAW_LEAD : COVER_PICTURE_LEAD;
    const text = await makeMedia(root, 'image', {
      /* a name of its own each time: every picture made is kept to go back to */
      out: `cover-${name}-picture-${Date.now().toString(36)}`, prompt: `${lead}${ask.words}`, ratio: shape.ratio, quality: 'high', ...(ref ? { ref: [ref] } : {}),
    }, {});
    await putPicture({ src: `../../${madePath(text)}`, style: 'object-fit: cover' }, 'plugin.cut.covers.stepPicture');
    void reload();
  }, { alone: true });
  const use = (path: string) => job('picture', async () => {
    const { clip } = await coversApi.picture(projectId, here, { picture: path });
    await putPicture(clip, 'plugin.cut.covers.stepPicture');
  });
  /* the picture filling the cover, or shown whole in it */
  const placePicture = (how: 'fill' | 'fit') => {
    const had = pictureNow?.clip;
    if (!had) return;
    const rest = (had.style ?? '').replace(/\s*object-fit:[^;]*;?/, '').trim();
    void edit([{ op: 'fields', clip: had.id, fields: { box: null, style: `object-fit: ${how === 'fit' ? 'contain' : 'cover'};${rest ? ` ${rest}` : ''}` } } as never], 'plugin.cut.covers.stepFill');
  };
  const pictureFit = (() => {
    const c = pictureNow?.clip;
    if (!c) return 'fill' as const;
    if (/object-fit:\s*contain/.test(c.style ?? '')) return 'fit' as const;
    const b = c.box;
    return !b || (b.w != null && b.h != null && b.x <= 0 && b.y <= 0 && b.x + b.w >= stage.w - 1 && b.y + b.h >= stage.h - 1 && Math.abs(b.x * 2 + b.w - stage.w) < 2 && Math.abs(b.y * 2 + b.h - stage.h) < 2) ? 'fill' as const : 'placed' as const;
  })();
  const lookOfPicture = pictureLook(pictureNow?.clip.style);
  const setPictureLook = (next: PictureLook, commit: boolean) => {
    const had = pictureNow?.clip;
    const now = filmRef.current;
    if (!had || !now) return;
    const style = withPictureLook(had.style, next);
    if (!commit) { preview.current?.update(withStyleShown(now, had.id, style ?? '')); return; }
    void edit([{ op: 'fields', clip: had.id, fields: { style } } as never], 'plugin.cut.covers.stepBlur');
  };

  /* ── cropping the picture: it moves and grows behind the cover (cover/CoverCrop) ── */
  const [crop, setCrop] = React.useState<{ box: CropBox; fill: CropBox; url: string; id: string; style: string | undefined } | null>(null);
  const startCrop = () => job('crop', async () => {
    let clip: { id: string; src: string; box?: Clip['box']; style?: string | undefined } | undefined = partNow(isCoverPicture)?.clip;
    if (!clip || /^color-/.test(clip.src)) return;
    /* a moment taken from the editor's player is only what the cover showed: the whole frame is drawn first */
    const at = isQuickFrame(clip.src) ? frameMoment(clip.src) : null;
    if (at != null) {
      const { clip: whole } = await coversApi.frame(projectId, here, at);
      await putPicture(whole, 'plugin.cut.covers.stepFrame');
      clip = { ...clip, src: whole.src, box: whole.box };
    }
    const url = folderUrl(clip.src);
    if (!url) return;
    const size = await imageSize(url);
    if (!size) return;
    const fill = fillBox(stage, size.w / size.h);
    const b = clip.box;
    const placed = b && b.w != null && b.h != null && !/object-fit:\s*contain/.test(clip.style ?? '') ? { x: b.x, y: b.y, w: b.w, h: b.h } : fill;
    setPicked(null);
    setHeld([]);
    setCrop({ box: placed, fill, url, id: clip.id, style: clip.style });
  });
  const cropDone = () => {
    const c = crop;
    if (!c) return;
    setCrop(null);
    const style = (c.style ?? '').replace(/\s*object-fit:[^;]*;?/, '').trim() || null;
    const box = { x: Math.round(c.box.x), y: Math.round(c.box.y), w: Math.round(c.box.w), h: Math.round(c.box.h) };
    void edit([{ op: 'fields', clip: c.id, fields: { box, style } } as never], 'plugin.cut.covers.stepCrop');
  };

  const moveLayer = (from: number, to: number) => {
    const a = clips[from]?.track, b = clips[to]?.track;
    if (a != null && b != null && a !== b) void edit([{ op: 'reorder', from: a, to: b } as never], 'plugin.cut.covers.stepLayer');
  };
  const pictureSaid = (() => {
    const src = pictureNow?.clip.src;
    const at = taking ?? frameMoment(src);
    if (at != null) return `${t('plugin.cut.covers.ofFilm')} ${coverClock(at, true)}`;
    if (!src) return t('plugin.cut.covers.noPicture');
    if (/^color-/.test(src)) return t('plugin.cut.covers.colorSaid');
    return src.split('/').pop() ?? src;
  })();
  const pictureView: CoverPictureView = (() => {
    const c = pictureNow?.clip;
    const url = c ? folderUrl(c.src) : null;
    if (!c || !url) return null;
    return { url, page: /\.html?$/i.test(c.src), ...(c.box?.w != null && c.box.h != null ? { box: { x: c.box.x, y: c.box.y, w: c.box.w, h: c.box.h } } : {}) };
  })();

  /* words and stickers of the library: taken into the cover, put where they read */
  const library = useLibraryIndex();
  const textStyles = (library?.items ?? []).filter((i) => i.cat === 'text' && i.kind === 'textstyle');
  const stickers = (library?.items ?? []).filter((i) => i.cat === 'sticker');
  const addThing = (item: LibraryItem | null, words?: CoverWords) => job('add', async () => {
    const style = item?.kind === 'textstyle' ? item : null;
    const from = item && !style ? `${BUILT_IN}/${item.id}` : `${BUILT_IN}/${TEXT_COMPONENT}`;
    const taken = await project(open.id).takeSaved(from);
    if (!('clip' in taken)) return;
    const own = builtInItem(from);
    const kind = words ? WORDS[words] : null;
    const shaped = libraryBox(style?.w ? style : own && kind ? { ...own, fit: (kind.fit * Math.min(stage.w, stage.h)) / stage.h } : own, stage);
    const said = own?.id === TEXT_COMPONENT ? t(`plugin.cut.covers.words_${words ?? 'title'}`) : undefined;
    const vars = kind ? { ...(style?.vars ?? {}), '--weight': kind.weight } : style?.vars;
    let box = shaped && own && said != null ? await hugText(pageUrl(own), shaped, stage.w, vars, said) : shaped;
    if (box && kind) box = { ...box, y: Math.round(stage.h * kind.y - box.h / 2) };
    const had = (taken.clip as { overrides?: unknown[] }).overrides;
    const overrides = said != null ? withWords(vars ? withRootVars(had, vars) : had, said) : undefined;
    await edit([{ op: 'insert', clip: { ...taken.clip, time: [0, 1], ...(box ? { box, size: { w: box.w, h: box.h } } : {}), ...(overrides ? { overrides } : {}) }, track: { insert: 0 } } as never],
      style || !item ? 'plugin.cut.covers.stepText' : 'plugin.cut.covers.stepSticker');
  });
  /* the template's own words and colors, by their names */
  const lookSlots = lookNow ? propsOf(lookNow.clip) : [];
  const lookWords = lookSlots.filter((p) => p.type === 'text');
  const lookDoc = lookOfNow ? lookText(libraryLookPage(lookOfNow)) : null;
  const lookColors = lookSlots.flatMap((p) => {
    if (p.type !== 'var' || /font|serif/i.test(p.var)) return [];
    const now = propValue(lookNow!.clip.overrides as FilmOverride[] | undefined, p);
    const v = typeof now === 'string' ? now : lookDefault(lookDoc, p.var);
    return v && /^(#[0-9a-f]{3,8}|rgba?\()/i.test(v) ? [{ name: p.name, var: p.var, value: v }] : [];
  });
  const setLookSlot = (prop: string, v: string) => {
    const had = lookNow?.clip;
    const p = lookSlots.find((x) => x.name === prop);
    if (!had || !p) return;
    const next = withPropValue(had.overrides as FilmOverride[] | undefined, p, v);
    void edit([{ op: 'fields', clip: had.id, fields: { overrides: next?.length ? next : null } } as never], 'plugin.cut.covers.stepWords');
  };
  const nowWords = Object.fromEntries(lookWords.flatMap((p) => { const v = propValue(lookNow!.clip.overrides as FilmOverride[] | undefined, p); return typeof v === 'string' ? [[p.name, v]] : []; }));

  /* ── what is picked: done to over the cover, changed on the right ── */
  const pickedLoc = held[0] ?? picked?.clipLoc ?? null;
  const pickedClip = clipAt(pickedLoc);
  const pickedKind = pickedClip ? kindOf(pickedClip.clip) : null;
  const pickedName = pickedClip ? layerName(pickedClip.clip) : null;
  const unpick = () => { setPicked(null); setHeld([]); };
  /* the picked layer taken away: a whole clip out of the cover, a layer of a page hidden in it */
  const removePicked = () => {
    const loc = held[0] ?? (picked?.kind === 'clip' ? picked.clipLoc : null);
    if (loc) {
      const id = clipAt(loc)?.clip.id;
      if (id) void edit([{ op: 'remove', clip: id } as never], 'plugin.cut.covers.stepRemove');
    } else if (picked) {
      void editOverride(picked, { style: { display: 'none' } } as OverrideGeometry);
    } else return;
    unpick();
  };
  const moveOne = (by: -1 | 1) => {
    const c = pickedClip;
    if (!c) return;
    const to = c.track + by;
    if (to < 0 || to >= (film.film?.tracks.length ?? 0)) return;
    void edit([{ op: 'reorder', from: c.track, to } as never], 'plugin.cut.covers.stepLayer');
  };
  const copyOne = () => {
    const c = pickedClip?.clip;
    if (!c || isCoverPicture(c) || isCoverLook(c)) return;
    const shift = Math.round(Math.min(stage.w, stage.h) * 0.03);
    const box = c.box ? { ...c.box, x: c.box.x + shift, y: c.box.y + shift } : undefined;
    const { id, ...rest } = c;
    void edit([{ op: 'insert', clip: { ...rest, id: `${id}-${Date.now().toString(36)}`, ...(box ? { box } : {}) }, track: { insert: pickedClip!.track } } as never], 'plugin.cut.covers.stepCopy');
  };
  /* a line of words picked: the edit's own text inspector, its looks previewed on the cover and its box kept to its words */
  const wordsHost = React.useMemo((): PropsHost | null => {
    const loc = pickedLoc;
    const id = pickedClip?.clip.id;
    if (!loc || !id || pickedKind !== 'words') return null;
    const overridesNow = () => {
      const at = parseFilmDocLoc(loc);
      return (at ? filmRef.current?.tracks[at.track]?.clips[at.clip]?.overrides : undefined) as readonly FilmOverride[] | undefined;
    };
    let pending: readonly unknown[] | null | undefined;
    let fitting = false;
    const fitPreview = (next: readonly unknown[] | null) => {
      pending = next;
      if (fitting) return;
      fitting = true;
      void (async () => {
        while (pending !== undefined) {
          const now = pending;
          pending = undefined;
          await stageControl.current?.fitText(loc, now); // eslint-disable-line no-await-in-loop
        }
        fitting = false;
      })();
    };
    const ask = <T,>(op: string, args: object) => preview.current?.stage?.<T>(op, args) ?? Promise.resolve(null);
    return {
      read: () => ask('controls', { clip: id }) as ReturnType<PropsHost['read']>,
      props: () => [],
      setProps: () => {},
      overrides: overridesNow,
      preview: (target, patch) => {
        if (target.at === ':root' && !target.n) { fitPreview(patch?.style ? withRootVars(overridesNow() as unknown[] | undefined, patch.style) : null); return; }
        void (patch ? ask('tweak', { clip: id, at: target.at, ...(target.n ? { n: target.n } : {}), patch }) : ask('release', { clip: id }));
      },
      fits: true,
      settle: () => { pending = undefined; },
      page: pickedClip?.clip.src ?? '',
      pictures: () => [],
    };
  }, [pickedLoc, pickedClip?.clip.id, pickedKind]); // eslint-disable-line react-hooks/exhaustive-deps
  const commitWords = async (next: Record<string, unknown>[]) => {
    const loc = pickedLoc;
    if (!loc) return null;
    const v = next.length ? next : null;
    const fitted = await stageControl.current?.fitText(loc, (v ?? []) as unknown[]);
    if (fitted) {
      const why = await editBlocks(fitted);
      if (why) void stageControl.current?.fitText(loc, null);
      return why;
    }
    return editBlocks([{ loc, prop: 'overrides', value: v as never }]);
  };

  /* the design's keys: ⌘Z and ⇧⌘Z on the cover, Delete on what is picked (not while typing); in a crop, Enter */
  const keys = React.useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const el = e.target as HTMLElement | null;
    if (e.defaultPrevented || (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)))) return;
    if (document.querySelector('[data-popover-panel]')) return;
    if (crop) { if (e.key === 'Enter') { e.preventDefault(); cropDone(); } return; }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) film.redo(); else film.undo(); changed(); return; }
    if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && (picked || held.length)) { e.preventDefault(); removePicked(); }
  };
  React.useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  const settledNow = React.useRef(film.settled);
  settledNow.current = film.settled;
  const escapeNow = React.useRef<() => boolean>(() => false);
  escapeNow.current = () => {
    if (crop) { setCrop(null); return true; }
    if (!picked && !held.length) return false;
    unpick();
    return true;
  };
  const handle = React.useMemo(() => ({ settled: () => settledNow.current(), escape: () => escapeNow.current() }), []);
  editorRef.current = handle;
  React.useEffect(() => () => { if (editorRef.current === handle) editorRef.current = null; }, [editorRef, handle]);

  /* ── the platforms' preview: the cover as it is drawn now, in each platform's place for it (cover/CoverPlatform);
     the canvas kept as it is under it, so nothing is loaded again on the way back ── */
  React.useEffect(() => { if (platform) { unpick(); setCrop(null); } }, [platform]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the film's shots, a moment in each, for the Picture tab */
  const shots = React.useMemo(() => {
    const starts = outer.shots.length ? outer.shots : [0];
    return starts.map((ms, i) => {
      const end = starts[i + 1] ?? outer.ms;
      const at = Math.round((ms + Math.min(end - ms, 2400) / 2) / 100) / 10;
      return { at, src: outer.frameAt(at * 1000, 320, 100) };
    }).slice(0, 40);
  }, [outer]);
  const pictureActions: CoverPictureActions = {
    shots, at: taking ?? frameMoment(pictureNow?.clip.src), onMoment: take, onLocal: local, onColor: color, onMake: make,
    ratio: shape.ratio, hasPicture: pictureFile() != null, making: working.includes('make'), made: list?.made ?? [],
    thumbOf: (path) => `/api/projects/${encodeURIComponent(projectId)}/media?what=poster&path=${encodeURIComponent(path)}`, onUse: use,
  };

  const frameAt = live ?? taking ?? frameMoment(pictureNow?.clip.src);
  /* under the cover, beside the film's bar: its shape and size, and where its picture is from when not the film */
  const sizeSaid = `${shape.ratio} ${t(`plugin.cut.covers.shape_${shape.id}`)} · ${stage.w} × ${stage.h}`;
  const said = frameAt != null ? sizeSaid : `${pictureSaid} · ${sizeSaid}`;
  const [canvasW, setCanvasW] = React.useState(0);
  const canCrop = pictureNow != null && !/^color-/.test(pictureNow.clip.src);
  const pictureSection = (
    <CoverPictureSection stage={stage} view={pictureView} said={pictureSaid} drawable={pictureFile() != null} crop={canCrop} fit={pictureFit} working={working}
      look={lookOfPicture} onCrop={startCrop} onReplace={() => onTab('picture')} onFill={() => placePicture('fill')} onFit={() => placePicture('fit')}
      onCutout={() => job('cutout', cutSubject, { alone: true })} onLook={setPictureLook} />
  );
  const lookSection = lookNow ? (
    <CoverLookSection name={lookName(lookIdOf(lookNow.clip.src) ?? '')}
      words={lookWords.map((p) => ({ name: p.name, value: String(propValue(lookNow.clip.overrides as FilmOverride[] | undefined, p) ?? '') }))}
      colors={lookColors} onWord={setLookSlot} onColor={setLookSlot} onChange={() => onTab('look')} onRemove={noLook} />
  ) : null;
  const layersSection = <CoverLayersSection layers={layers} picked={pickedLoc} onPick={(loc) => { setPicked(null); setHeld([loc]); }} onMove={moveLayer} />;
  const editPanel = pickedKind === 'words' && wordsHost ? (
    <Section title={t('plugin.cut.covers.tab_text')} data="words" aside={<span className="truncate text-[12px] text-[var(--text-muted)]">{pickedName}</span>}>
      <div data-cover-text-panel="" className="-mx-3 -my-2"><TextInspector key={pickedLoc} host={wordsHost} boxH={pickedClip?.clip.box?.h} motion={false} commit={commitWords} /></div>
    </Section>
  ) : pickedKind === 'picture' ? pictureSection
    : pickedKind === 'look' ? lookSection
      : pickedKind && pickedName ? (
        <CoverLayerPanel title={t(pickedKind === 'subject' ? 'plugin.cut.covers.subject' : pickedKind === 'sticker' ? 'plugin.cut.covers.tab_sticker' : 'plugin.cut.covers.layer')} name={pickedName} onRemove={removePicked} />
      ) : <>{pictureSection}{lookSection}{layersSection}</>;

  return (
    <div className="flex min-h-0 flex-1">
      <CoverAdd tab={tab} onTab={onTab} line={line} onLine={onLine} looks={list?.looks ?? null} lookNow={lookNow ? lookIdOf(lookNow.clip.src) : null}
        stage={stage} picture={pictureView} working={working} disabled={!film.film} textStyles={textStyles} stickers={stickers} pictures={pictureActions}
        onLook={applyLook} onNoLook={noLook} onWords={(kind) => addThing(null, kind)} onThing={(item) => addThing(item)} />
      <Workspace area={area} width={canvasW} under={platform ? null : crop ? (
        <div className="pt-2"><CoverCropBar stage={stage} box={crop.box} fill={crop.fill} onBox={(box) => setCrop((c) => (c ? { ...c, box } : c))} onCancel={() => setCrop(null)} onDone={cropDone} busy={finishing} /></div>
      ) : (
        <CoverStrip lengthMs={outer.ms} at={frameAt} shots={outer.shots} aspect={outer.stage.w / outer.stage.h} frameAt={outer.frameAt}
          disabled={!film.film} aside={said} onPress={press} onMove={showAt} onRelease={release} />
      )}>
        <Fitted stage={stage} hidden={platform} onWidth={setCanvasW}>
          {loaded ? (
            <Preview ref={preview} folder={loaded.folder.endsWith('/') ? loaded.folder : `${loaded.folder}/`} stage={stage} time={() => 0} onKey={(e) => keys.current(e)}
              onInfo={(got) => { setInfo(got); window.requestAnimationFrame(() => setDrawn(true)); }} onSpans={(spans) => setInfo((had) => (had ? { ...had, spans } : had))}>
              {film.film && !platform && !crop && live == null ? (
                <FilmStageSelect previewRef={preview} stage={stage} doc={film.film as unknown as FilmDoc} spans={info?.spans ?? []} timeMs={0}
                  onSelectElement={(el) => { setPicked(el); setHeld(el?.kind === 'clip' && el.clipLoc ? [el.clipLoc] : []); }}
                  linkedLocs={held} onSelectClips={(locs) => setHeld([...locs])} onEditClip={editBlocks} controlRef={stageControl}
                  onTransformLayer={transformLayer} onTransformLayers={transformLayers} onEditTextInline={editTextInline} />
              ) : null}
            </Preview>
          ) : null}
          {liveStill && live != null ? <img src={liveStill} alt="" draggable={false} className="pointer-events-none absolute inset-0 z-[7] h-full w-full object-cover" /> : null}
          {!drawn && placeholder ? <img src={placeholder} alt="" draggable={false} data-cover-placeholder="" className="pointer-events-none absolute inset-0 z-[7] h-full w-full object-cover" /> : null}
          {crop ? <CoverCropOverlay stage={stage} url={crop.url} box={crop.box} fill={crop.fill} onBox={(box) => setCrop((c) => (c ? { ...c, box } : c))} /> : null}
          {!drawn || working.includes('picture') || working.includes('make') || working.includes('crop') ? <Working /> : null}
        </Fitted>
        {platform ? (
          <CoverPlatform shape={shape} platform={platformId} onPlatform={setPf} device={device} onDevice={onDevice} title={filmTitle} seconds={outer.ms / 1000}
            cover={cover ? coverThumb(projectId, cover, 720) : null} />
        ) : null}
        {!platform && !crop && live == null && pickedClip ? (
          <div className="absolute left-1/2 top-4 z-[12] -translate-x-1/2">
            <CoverActionBar crop={pickedKind === 'picture' && canCrop} canUp={pickedClip.track > 0} canDown={pickedClip.track < (film.film?.tracks.length ?? 1) - 1}
              canCopy={pickedKind !== 'picture' && pickedKind !== 'look'} onCrop={startCrop} onUp={() => moveOne(-1)} onDown={() => moveOne(1)} onCopy={copyOne} onRemove={removePicked} />
          </div>
        ) : null}
        {!platform && !crop ? (
          <div className="absolute bottom-4 left-4 z-[12]">
            <CoverCanvasTools layers={layers} picked={pickedLoc} canUndo={film.canUndo} canRedo={film.canRedo} disabled={!film.film}
              onUndo={() => { film.undo(); changed(); }} onRedo={() => { film.redo(); changed(); }} onPick={(loc) => { setPicked(null); setHeld([loc]); }} onMove={moveLayer} />
          </div>
        ) : null}
      </Workspace>
      <CoverSide tab={side} onTab={onSide} edit={editPanel}
        ai={(
          <CoverAiDesign projectId={projectId} looks={looks} stage={stage} filmTitle={filmTitle} filmSeconds={outer.ms / 1000}
            cover={{ ratio: shape.ratio, name: t(`plugin.cut.covers.shape_${shape.id}`), where: t(`plugin.cut.covers.where_${shape.id}`) }}
            picture={pictureView} picturePath={pictureFile()} nowLook={lookNow ? lookIdOf(lookNow.clip.src) : null} nowWords={nowWords} onApply={applyDesign} />
        )} />
      {live != null && liveRect && lookOfNow ? (
        <LiveLook rect={liveRect} stage={stage} page={libraryLookPage(lookOfNow)} slots={lookOfNow.props} words={nowWords}
          colors={Object.fromEntries(lookColors.map((c) => [c.var, c.value]))} />
      ) : null}
    </div>
  );
}

/**
 * The template over the edit's player while a moment is picked: in the page's top layer after the player (so over it),
 * where the cover is, with no ground of its own; left out of the app's picture of the player (data-capture-hide).
 */
function LiveLook({ rect, stage, page, slots, words, colors }: {
  rect: Rect; stage: Stage; page: string; slots: CoverLook['props']; words: Record<string, string>; colors: Record<string, string>;
}) {
  const el = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const node = el.current;
    if (!node || typeof node.showPopover !== 'function') return undefined;
    node.setAttribute('popover', 'manual');
    /* after the player is lifted (its own effect runs after this one's first frame) */
    const r = requestAnimationFrame(() => requestAnimationFrame(() => { try { node.showPopover(); } catch { /* shown */ } }));
    return () => { cancelAnimationFrame(r); try { node.hidePopover(); } catch { /* not shown */ } };
  }, []);
  return (
    <div ref={el} data-capture-hide="" data-cover-live-look="" aria-hidden
      style={{ position: 'fixed', inset: 'auto', left: rect.left, top: rect.top, width: rect.width, height: rect.height, margin: 0, padding: 0, border: 0, background: 'transparent', overflow: 'hidden', pointerEvents: 'none' }}>
      <CoverLookPreview stage={stage} picture={null} look={page} slots={slots} words={words} colors={colors} clear />
    </div>
  );
}

/**
 * The cover's box: as large as the room allows in the cover's own shape. Hidden (the platforms' preview over it), it
 * keeps its room, so nothing in it is loaded again. `onWidth`: how wide it is drawn (the bar under it is as wide).
 */
function Fitted({ stage, hidden = false, onWidth, children }: {
  stage: Stage; hidden?: boolean; onWidth?: (w: number) => void; children: React.ReactNode;
}) {
  const room = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  React.useEffect(() => {
    const el = room.current;
    if (!el) return undefined;
    const fit = () => {
      const k = Math.min(el.clientWidth / stage.w, el.clientHeight / stage.h);
      setSize((had) => {
        const next = { w: Math.floor(stage.w * k), h: Math.floor(stage.h * k) };
        return had.w === next.w && had.h === next.h ? had : next;
      });
    };
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, [stage.w, stage.h]);
  React.useEffect(() => { if (size.w > 0) onWidth?.(size.w); }, [size.w, onWidth]);
  return (
    <div ref={room} className={`absolute inset-x-12 bottom-16 top-16 flex items-center justify-center ${hidden ? 'invisible' : ''}`}>
      <div data-cover-canvas="" className="relative shadow-[0_18px_50px_rgb(0_0_0/.5),0_0_0_1px_rgb(255_255_255/.08)]" style={{ width: size.w, height: size.h }}>{size.w > 0 ? children : null}</div>
    </div>
  );
}

/** An image's own size, once it is read (null: it could not be). */
function imageSize(url: string): Promise<{ w: number; h: number } | null> {
  return new Promise((done) => {
    const img = new Image();
    img.onload = () => done(img.naturalWidth > 0 ? { w: img.naturalWidth, h: img.naturalHeight } : null);
    img.onerror = () => done(null);
    img.src = url;
  });
}
