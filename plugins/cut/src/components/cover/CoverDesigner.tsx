/**
 * The cover design: one large window over the edit (as 剪映's), the film paused under it. Three parts: on its left
 * only what is put on the cover (templates, text, stickers: cover/CoverAdd); in the middle the cover, picked and moved
 * and its words typed on it as on the edit's picture, and under it the one row its picture is changed in (the film as a
 * strip whose white frame is dragged to a moment, a picture of this computer, a color, one made with AI); on its right
 * what is picked, changed (cover/CoverInspector), and with nothing picked the film's covers at a glance: each shape a
 * platform shows, made only when its "＋ Make" is pressed, the main one said. "Design with AI" at the foot of that
 * column hands the cover (or the layer picked) to the app's agent. Its top bar switches to the platforms' preview;
 * its foot: Cancel (asked first when something changed; Esc too), Set as cover.
 *
 * A cover is a film of one frame (plugins/film/server/covers.mjs), edited here with the edit's own parts: its film
 * (editor/use-film) on the cover's own project, drawn by the edit's Preview and picked by its FilmStageSelect.
 *
 * Quick from the first moment: the picture the edit was showing is there at once (`film.instant`), the strip's
 * pictures are the film's own clips' (the edit's thumbnails' source, not the whole film drawn again), a moment being
 * dragged to shows on the cover under its words (the strip's picture, then the film there as the frames' page draws it),
 * and nothing of it is drawn on the server again for each change.
 */
import React from 'react';
import { useLanguage, useLibraryIndex, useT } from 'openfilm/studio/react';
import { useFilm } from '../../editor/use-film';
import {
  compactScale, COVER_SHAPES, coverPeekUrl, coversApi, coverThumb, filmApi, filmDocLoc, frameMoment, isCoverLook, isCoverPicture, isLibrarySticker,
  isTextClip, libraryLookPage, parseFilmDocLoc, Preview, shapeOf, withRootVars, withWords,
  type CoverInfo, type CoverList, type CoverLook, type CoverShape, type FilmDoc, type FilmInfo, type FilmOverride, type PreviewHandle, type StageElement,
} from '@openfilm/film/page';
import { type Clip, type Film, type Op, type ProjectFilm } from '@openfilm/film/page';
import { FilmStageSelect, type FilmStageControl, type LayerGeometry, type StageClipEdit } from '../FilmStageSelect';
import { ConfirmDialog, LargeDialog } from 'openfilm/studio/ui';
import { coverClock, CoverCanvasBar, CoverFooter, CoverPictureRow, CoverStrip, CoverTopBar, type CoverLayer, type CoverScrub } from './CoverChrome';
import { COVER_BACKGROUND_LEAD, COVER_PICTURE_LEAD, COVER_REDRAW_LEAD, CoverAiPanel, CoverLookPreview, madePath, readLooksAhead, type CoverMakeAsk } from './CoverAi';
import { CoverAiDesign, CoverLayerPanel, CoverLookPanel, CoverOverview, CoverPicturePanel } from './CoverInspector';
import { CoverAdd, type CoverPictureView, type CoverTab, type CoverWords } from './CoverAdd';
import { CoverPlatform, CoverPlatformOverlay, PLATFORMS, type CoverPlatformId } from './CoverPlatform';
import { TextInspector } from '../TextInspector';
import type { PropsHost } from '../PropertiesSection';
import { hugText } from '../../lib/text-box';
import { propsOf, propValue, withPropValue } from '../../lib/component-props';
import { layerTarget, pageClipOf } from '../../lib/stage-layers';
import { nextOverrides, type OverrideGeometry } from '../../lib/film-overrides';
import {
  appHost as studioHost, BUILT_IN, builtInItem, libraryBox, makeMedia, nameOf, pageUrl, project, TEXT_COMPONENT, type LibraryItem,
} from 'openfilm/studio';

/** A cover of the film, opened here: its folder and the project it is edited as. */
type Open = { folder: string; id: string };
type Stage = { w: number; h: number };

/** How the design says what happened (the edit's toast). */
export type CoverSay = { show: (message: string) => void; showError: (message: string) => void };

/** What the edit gives the design of its film. */
export interface CoverFilm {
  /** how long it is (ms) */
  ms: number;
  /** the playhead: a new cover's picture is the film there */
  atMs: number;
  stage: Stage;
  /** the film's picture at a moment, from its clip there (the edit's thumbnails' source), `w` px wide; null where none */
  pictureAt: (ms: number, w: number) => string | null;
  /** where the main track's shots start (ms) */
  shots: readonly number[];
  /** what the cover shows at once, while it is made or read: the picture the edit's viewer was showing, or the cover's own */
  instant: string | null;
}

/** The ways to start a design with AI, by what is picked. */
const AI_TIPS: Record<'none' | CoverLayer['kind'], readonly string[]> = {
  none: ['tip_frame', 'tip_xhs'], words: ['tip_font', 'tip_stroke'], look: ['tip_short', 'tip_colors'], picture: ['tip_background', 'tip_sharper'],
  subject: ['tip_background'], sticker: [], other: [],
};

export function CoverDesigner({ projectId, filmTitle, film, toast, onClose }: {
  /** the film the covers are of */
  projectId: string;
  filmTitle: string;
  film: CoverFilm;
  toast: CoverSay;
  onClose: () => void;
}) {
  const t = useT();
  const [list, setList] = React.useState<CoverList | null>(null);
  const [open, setOpen] = React.useState<Open | null>(null);
  /* the shape a cover is being made in (the first as the design opens, or "＋ Make") */
  const [making, setMaking] = React.useState<CoverShape['id'] | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const busyRef = React.useRef<string | null>(null);
  const [platform, setPlatform] = React.useState(false);
  const [tab, setTab] = React.useState<CoverTab>('look');
  const [line, setLine] = React.useState('');
  /* the covers taken away in this design (each one's ⋯): gone once it is set, back when it is cancelled */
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
  const failed = React.useCallback((e: unknown) => toast.showError(t('plugin.cut.covers.failed').replace('{error}', e instanceof Error ? e.message : String(e))), [t, toast]);
  const reload = React.useCallback(() => coversApi.list(projectId).then(setList, () => {}), [projectId]);
  /* one thing at a time: false when another is still being done */
  const running = React.useRef<Promise<unknown>>(Promise.resolve());
  const job = React.useCallback((what: string, run: () => Promise<unknown>) => {
    if (busyRef.current) return false;
    busyRef.current = what;
    setBusy(what);
    running.current = run().catch(failed).finally(() => { if (busyRef.current === what) { busyRef.current = null; setBusy(null); } });
    return true;
  }, [failed]);
  /* Cancel and Set as cover: once what is being done now is done, nothing else after them */
  const finish = (run: () => Promise<unknown>) => {
    if (busyRef.current === 'finish') return;
    const before = running.current;
    busyRef.current = 'finish';
    setBusy('finish');
    void before.then(run).catch(failed).finally(() => { if (busyRef.current === 'finish') { busyRef.current = null; setBusy(null); } });
  };
  const openFolder = React.useCallback(async (folder: string) => {
    const { project: opened } = await coversApi.open(projectId, folder);
    setOpen({ folder, id: opened.id });
  }, [projectId]);
  /* opened: the film's main cover, else its first, else one made in the film's own shape with the film at the playhead */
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
      const { folder } = await coversApi.make(projectId, { name: filmShape.id, stage: { w: filmShape.w, h: filmShape.h }, ...(film.ms > 0 ? { at } : {}) });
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
  const cancel = () => { if (busyRef.current === 'finish') return; if (dirty.current) setAsking(true); else discard(); };
  const done = () => finish(async () => {
    if (!open) return;
    await editor.current?.settled();
    await coversApi.main(projectId, open.folder);
    for (const folder of removed) await coversApi.discard(projectId, folder).catch(() => {}); // eslint-disable-line no-await-in-loop
    design.current.clear();
    onClose();
  });
  const pickCover = (cover: CoverInfo) => { void openFolder(cover.folder).catch(failed); };
  /* "＋ Make": a copy of the cover open, laid out again in this shape (its moment drawn again at its size) */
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
  return (
    <LargeDialog label={t('plugin.cut.covers.designTitle')} onClose={cancel} closeLabel={t('plugin.cut.covers.cancel')}
      onEscape={() => editor.current?.escape() ?? false}>
      <div data-cover-design="" className="flex min-h-0 flex-1 flex-col">
        <CoverTopBar platform={platform} onPlatform={setPlatform} disabled={!open} />
        {open ? (
          <CoverEditor key={open.id} projectId={projectId} filmTitle={filmTitle} film={film} open={open} list={list} covers={covers} cover={shownCover}
            busy={busy} job={job} platform={platform} tab={tab} onTab={setTab} line={line} onLine={setLine} making={making}
            design={design.current} reload={reload} failed={failed} toast={toast} changed={changed} editorRef={editor}
            onPickCover={pickCover} onMakeShape={makeShape} onRemoveCover={removeCover}
            placeholder={open.folder === firstOpened.current ? film.instant : shownCover && design.current.get(shownCover.folder) !== null ? coverThumb(projectId, shownCover, 240) : null} />
        ) : (
          <CoverMaking projectId={projectId} film={film} list={list} shape={COVER_SHAPES.find((s) => s.id === (making ?? filmShape.id))!} tab={tab} onTab={setTab} line={line} onLine={setLine} />
        )}
        <CoverFooter busy={busy === 'finish'} ready={open != null} onCancel={cancel} onDone={done} />
      </div>
      <ConfirmDialog open={asking} danger title={t('plugin.cut.covers.discardTitle')} confirmLabel={t('plugin.cut.covers.discardGo')} cancelLabel={t('plugin.cut.covers.keepEditing')}
        initialFocus="cancel" onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); discard(); }} />
    </LargeDialog>
  );
}

/** The three parts of the design, side by side. */
function Columns({ left, middle, right }: { left: React.ReactNode; middle: React.ReactNode; right: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1">
      {left}
      <div className="flex min-w-0 flex-1 flex-col">{middle}</div>
      <div data-cover-side="" className="flex w-[280px] shrink-0 flex-col border-l border-[var(--border)]">{right}</div>
    </div>
  );
}

/** While the first cover is made: the design as it will be, the picture the edit was showing on it. */
function CoverMaking({ projectId, film, list, shape, tab, onTab, line, onLine }: {
  projectId: string; film: CoverFilm; list: CoverList | null; shape: CoverShape; tab: CoverTab; onTab: (tab: CoverTab) => void; line: string; onLine: (line: string) => void;
}) {
  const stage = { w: shape.w, h: shape.h };
  const noShots = React.useMemo(() => [] as number[], []);
  const sampleOf = React.useCallback((ms: number) => film.pictureAt(ms, 192), [film]);
  return (
    <Columns
      left={<CoverAdd tab={tab} onTab={onTab} line={line} onLine={onLine} looks={list?.looks ?? null} lookNow={null} stage={stage}
        picture={film.instant ? { url: film.instant, page: false } : null} busy={null} disabled textStyles={[]} stickers={[]}
        onLook={() => {}} onNoLook={() => {}} onTry={() => {}} onWords={() => {}} onThing={() => {}} />}
      middle={(
        <>
          <div className="relative min-h-0 flex-1">
            <Fitted stage={stage} place={null}>
              {film.instant ? <img src={film.instant} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" /> : null}
              <Working />
            </Fitted>
          </div>
          <CoverCanvasBar layers={[]} picked={null} said={`${shape.ratio} ${shape.w} × ${shape.h}`} canUndo={false} canRedo={false} disabled
            onUndo={() => {}} onRedo={() => {}} onPick={() => {}} onMove={() => {}} />
          <CoverPictureRow disabled colorNow={null} onLocal={() => {}} onColor={() => {}} onAi={() => {}}
            strip={<CoverStrip lengthMs={film.ms} frameAt={film.atMs / 1000} shots={film.shots.length ? film.shots : noShots} sampleOf={sampleOf} disabled onScrub={() => {}} onMoment={() => {}} />} />
        </>
      )}
      right={(
        <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
          <CoverOverview projectId={projectId} filmShape={shapeOf(film.stage).id} covers={[]} main={null} current={null} making={shape.id} disabled
            onOpen={() => {}} onMake={() => {}} onRemove={() => {}} />
        </div>
      )} />
  );
}

/** A small mark on the cover while what it shows is being made sharp. */
function Working() {
  return (
    <span aria-hidden data-cover-working="" className="absolute right-2.5 top-2.5 z-[8] flex h-6 w-6 items-center justify-center rounded-full bg-black/55">
      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/90 border-t-transparent" />
    </span>
  );
}

/** Pictures turned into data (the cover's page is on the projects' own site, which cannot read Studio's), by address. */
const DATA = new Map<string, Promise<string | null>>();
function asData(url: string): Promise<string | null> {
  let got = DATA.get(url);
  if (!got) {
    got = fetch(url).then((r) => (r.ok ? r.blob() : null)).then((blob) => (blob ? new Promise<string | null>((done) => {
      const read = new FileReader();
      read.onload = () => done(typeof read.result === 'string' ? `${read.result}#.jpg` : null);
      read.onerror = () => done(null);
      read.readAsDataURL(blob);
    }) : null), () => null);
    got.then((d) => { if (!d) DATA.delete(url); }, () => DATA.delete(url));
    DATA.set(url, got);
    if (DATA.size > 60) DATA.delete(DATA.keys().next().value!);
  }
  return got;
}

/** The cover's film with its picture shown as `src` instead (a moment being picked), filling it as a moment's picture does. */
function withPictureShown(value: Film, src: string, stage: Stage, from: Stage): Film {
  const fill = Math.max(stage.w / from.w, stage.h / from.h);
  const w = Math.round(from.w * fill), h = Math.round(from.h * fill);
  const box = { x: Math.round((stage.w - w) / 2), y: Math.round((stage.h - h) / 2), w, h };
  let found = false;
  const tracks = value.tracks.map((tr) => ({
    ...tr,
    clips: tr.clips.map((c) => {
      if (!isCoverPicture(c)) return c;
      found = true;
      const { style: _style, ...rest } = c;
      return { ...rest, src, box };
    }),
  }));
  return { ...value, tracks: found ? tracks : [...tracks, { clips: [{ id: 'frame', src, time: [0, 1], box } as Clip] }] };
}

/** The cover's film with one clip's own CSS shown as `style` (a slider being dragged). */
const withStyleShown = (value: Film, id: string, style: string): Film => ({
  ...value, tracks: value.tracks.map((tr) => ({ ...tr, clips: tr.clips.map((c) => (c.id === id ? { ...c, style } : c)) })),
});

const FILTER = /\s*filter:\s*[^;]*;?/;
/** A picture's brightness (−100…100) and blur (px), as its CSS has them. */
function pictureLook(style: string | undefined): { brightness: number; blur: number } {
  const f = /filter:\s*([^;]*)/.exec(style ?? '')?.[1] ?? '';
  const b = /brightness\(([\d.]+)\)/.exec(f)?.[1], r = /blur\(([\d.]+)px\)/.exec(f)?.[1];
  return { brightness: b != null ? Math.round((Number(b) - 1) * 100) : 0, blur: r != null ? Math.round(Number(r)) : 0 };
}
function withPictureLook(style: string | undefined, look: { brightness: number; blur: number }): string | null {
  const rest = (style ?? '').replace(FILTER, '').trim();
  const parts = [look.brightness ? `brightness(${Math.round((1 + look.brightness / 100) * 100) / 100})` : '', look.blur ? `blur(${look.blur}px)` : ''].filter(Boolean);
  const next = `${rest}${rest && !rest.endsWith(';') ? ';' : ''}${parts.length ? ` filter: ${parts.join(' ')};` : ''}`.trim();
  return next || null;
}

/** The words put on from the Text tab: how tall their box is (a part of the cover's short side), their weight, where they sit. */
const WORDS: Record<CoverWords, { fit: number; weight: string; y: number }> = {
  title: { fit: 0.26, weight: '900', y: 0.4 }, subtitle: { fit: 0.14, weight: '700', y: 0.6 }, body: { fit: 0.09, weight: '500', y: 0.7 },
};

/** The cover open in the design: its film, edited here. */
function CoverEditor({ projectId, filmTitle, film: outer, open, list, covers, cover, busy, job, platform, tab, onTab, line, onLine, making,
  design, reload, failed, toast, changed, editorRef, onPickCover, onMakeShape, onRemoveCover, placeholder }: {
  projectId: string;
  filmTitle: string;
  film: CoverFilm;
  open: Open;
  list: CoverList | null;
  /** the film's covers, less those taken away in this design */
  covers: readonly CoverInfo[];
  cover: CoverInfo | null;
  busy: string | null;
  job: (what: string, run: () => Promise<unknown>) => boolean;
  platform: boolean;
  tab: CoverTab;
  onTab: (tab: CoverTab) => void;
  line: string;
  onLine: (line: string) => void;
  making: CoverShape['id'] | null;
  design: Map<string, string | null>;
  reload: () => Promise<void>;
  failed: (e: unknown) => void;
  toast: CoverSay;
  changed: () => void;
  editorRef: React.MutableRefObject<{ settled: () => Promise<unknown>; escape: () => boolean } | null>;
  onPickCover: (cover: CoverInfo) => void;
  onMakeShape: (shape: CoverShape) => void;
  onRemoveCover: (cover: CoverInfo) => void;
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
  /* a picture shown in the cover's place for a while (a moment being picked): the cover's own once an edit comes */
  const shownRef = React.useRef(false);
  const film = useFilm(open.id, initial, React.useCallback((value: Film, _kind: 'edit' | 'server', head?: string) => {
    filmRef.current = value;
    shownRef.current = false;
    preview.current?.update(value, head);
  }, []), () => {});
  filmRef.current = film.film;
  const [info, setInfo] = React.useState<FilmInfo | null>(null);
  /* drawn once: what stood in for it goes */
  const [drawn, setDrawn] = React.useState(false);
  const [picked, setPicked] = React.useState<StageElement | null>(null);
  /* the clips in hand (a layer's row clicked, or a whole clip picked on the picture) */
  const [held, setHeld] = React.useState<readonly string[]>([]);
  const [ai, setAi] = React.useState(false);
  const [tryLook, setTryLook] = React.useState<CoverLook | null>(null);
  const [pf, setPf] = React.useState<CoverPlatformId | null>(null);
  const stage = film.film?.stage ?? loaded?.value?.stage ?? cover?.stage ?? { w: 1920, h: 1080 };
  const shape = shapeOf(stage);
  const platformId = pf && PLATFORMS[shape.id].includes(pf) ? pf : PLATFORMS[shape.id][0]!;
  const looks = list?.looks.items;
  React.useEffect(() => { if (looks) readLooksAhead(looks.map(libraryLookPage)); }, [looks]);
  /* the covers' small pictures (the overview's) drawn again a while after the last change */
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
  const lookName = (id: string) => nameOf(list?.looks.items.find((l) => l.id === id)?.name ?? { en: id }, language);
  const kindOf = (clip: Clip): CoverLayer['kind'] => (isCoverLook(clip) ? 'look' : isCoverPicture(clip) ? 'picture' : /-subject/.test(clip.src) ? 'subject'
    : isTextClip(clip.src) ? 'words' : isLibrarySticker(clip.src) ? 'sticker' : 'other');
  const layerName = (clip: Clip) => {
    const look = lookIdOf(clip.src);
    return look ? lookName(look) : isCoverPicture(clip) ? t('plugin.cut.covers.picture') : /-subject/.test(clip.src) ? t('plugin.cut.covers.subject')
      : (clip.overrides as FilmOverride[] | undefined)?.map((o) => (o as { text?: unknown }).text).find((w): w is string => typeof w === 'string')
        ?? clip.src.split('/').pop()!.replace(/\.[^.]+$/, '');
  };
  const layers: CoverLayer[] = clips.map(({ clip, loc }) => ({ loc, kind: kindOf(clip), name: layerName(clip) }));

  const applyLook = (look: CoverLook) => job(look.id, async () => {
    const { clip } = await coversApi.look(projectId, here, look.id);
    const had = lookNow?.clip;
    if (!had) { await edit([{ op: 'insert', clip, track: { insert: 0 } } as never], 'plugin.cut.covers.stepLook'); return; }
    const before = propsOf(had), after = propsOf({ attrs: clip.attrs });
    let overrides: FilmOverride[] = [];
    for (const p of after) {
      if (p.type !== 'text') continue;
      const same = before.find((b) => b.type === 'text' && b.name === p.name);
      const kept = same ? propValue(had.overrides as FilmOverride[] | undefined, same) : null;
      if (kept != null) overrides = withPropValue(overrides, p, kept) ?? overrides;
    }
    await edit([
      { op: 'set', clip: had.id, field: 'src', value: clip.src },
      { op: 'fields', clip: had.id, fields: { attrs: clip.attrs ?? null, overrides: overrides.length ? overrides : null } },
    ] as never, 'plugin.cut.covers.stepLook');
  });
  const noLook = () => { const had = lookNow?.clip; if (had) void edit([{ op: 'remove', clip: had.id } as never], 'plugin.cut.covers.stepLook'); };
  const putPicture = async (clip: { src: string; box?: { x: number; y: number; w: number; h: number }; style?: string }, label: string) => {
    const had = pictureNow?.clip;
    await edit((had
      ? [{ op: 'set', clip: had.id, field: 'src', value: clip.src }, { op: 'fields', clip: had.id, fields: { box: clip.box ?? null, style: clip.style ?? null } }]
      : [{ op: 'insert', clip: { id: 'frame', time: [0, 1], ...clip }, track: { insert: film.film?.tracks.length ?? 0 } }]) as never, label);
  };
  const folderUrl = (src: string) => (loaded ? new URL(src.split('#')[0]!, loaded.folder.endsWith('/') ? loaded.folder : `${loaded.folder}/`).href : null);

  /* ── a moment of the film picked on the strip: shown on the cover under its words as it is dragged, taken once let go ── */
  const [taking, setTaking] = React.useState<number | null>(null);
  const takingRef = React.useRef<number | null>(null);
  const [scrub, setScrub] = React.useState<CoverScrub | null>(null);
  /* the picture shown in the cover's place now (data, as the cover's page reads it), and for which moment */
  const show = React.useCallback((src: string | null) => {
    const value = filmRef.current;
    const p = preview.current;
    if (!value || !p) return;
    if (src) { shownRef.current = true; p.update(withPictureShown(value, src, stage, outer.stage)); }
    else if (shownRef.current) { shownRef.current = false; p.update(value); }
  }, [stage, outer.stage]);
  const want = React.useRef(0);
  React.useEffect(() => {
    if (!scrub) return undefined;
    const asked = ++want.current;
    /* the strip's own picture at once, then the film there as the frames' page draws it once the frame rests */
    if (scrub.picture) void asData(scrub.picture).then((d) => { if (d && asked === want.current) show(d); });
    const rest = window.setTimeout(() => {
      /* as wide as the film is drawn to fill the cover (a tall cover shows the middle of a wide film) */
      const w = Math.min(1600, Math.round(960 * Math.max(1, (outer.stage.w / outer.stage.h) / (stage.w / stage.h))));
      void asData(coverPeekUrl(projectId, scrub.seconds, w)).then((d) => { if (d && asked === want.current) show(d); });
    }, 140);
    return () => window.clearTimeout(rest);
  }, [scrub, projectId, show, stage.w, stage.h, outer.stage.w, outer.stage.h]);
  const onScrub = (at: CoverScrub | null) => {
    setScrub(at);
    if (!at && takingRef.current == null) { ++want.current; show(null); }
  };
  const moment = (seconds: number) => {
    takingRef.current = seconds;
    const started = job('frame', async () => {
      setTaking(seconds);
      try {
        const { clip } = await coversApi.frame(projectId, here, seconds);
        /* the moment's own picture read before it is put in: the cover never goes blank on the way */
        const url = folderUrl(clip.src);
        if (url) await loadedImage(url);
        ++want.current;
        await putPicture(clip, 'plugin.cut.covers.stepFrame');
      } finally {
        takingRef.current = null;
        setTaking(null);
        if (shownRef.current) show(null);
      }
    });
    if (!started) { takingRef.current = null; ++want.current; show(null); }
  };
  /* the frames' page opened as the pointer first comes to the strip, so the first moment picked is quick, and kept open
     while the design is (the server lets it go a minute after it was last asked) */
  const [warm, setWarm] = React.useState(false);
  const wake = () => setWarm(true);
  React.useEffect(() => {
    if (!warm) return undefined;
    const ask = () => void coversApi.warm(projectId, stage).catch(() => {});
    ask();
    const keep = window.setInterval(ask, 45_000);
    return () => window.clearInterval(keep);
  }, [warm, projectId, stage.w, stage.h]); // eslint-disable-line react-hooks/exhaustive-deps

  const local = (file: File) => job('picture', async () => {
    const picture = await coversApi.upload(projectId, file);
    const { clip } = await coversApi.picture(projectId, here, { picture });
    await putPicture(clip, 'plugin.cut.covers.stepPicture');
  });
  const color = (css: string) => job('picture', async () => {
    const { clip } = await coversApi.picture(projectId, here, { color: css });
    await putPicture(clip, 'plugin.cut.covers.stepPicture');
  });
  /** the cover's picture as the film's folder names it (what a service is given to work from); null for a color */
  const pictureFile = () => {
    const had = pictureNow?.clip;
    if (!had || /^color-/.test(had.src)) return null;
    const src = had.src.split('#')[0]!;
    return src.startsWith('../../') ? src.slice(6) : `${here}/${src}`;
  };
  const root = loaded ? loaded.project.path.replace(/[\\/]covers[\\/][^\\/]+[\\/]?$/, '') : null;
  const cutSubject = async () => {
    const file = pictureFile();
    const had = pictureNow;
    if (!file || !had || !root) return;
    const text = await makeMedia(root, 'cutout', { src: file, out: `cover-${name}-subject-${Date.now().toString(36)}` }, {});
    await edit([{ op: 'insert', clip: { src: `../../${madePath(text)}`, time: [0, 1], ...(had.clip.box ? { box: had.clip.box } : {}), ...(had.clip.style ? { style: had.clip.style } : {}) }, track: { insert: had.track } } as never], 'plugin.cut.covers.stepCutout');
  };
  const make = (ask: CoverMakeAsk) => job('picture', async () => {
    if (!root) return;
    setAi(false);
    const ref = ask.fromPicture ? pictureFile() : null;
    if (ask.keepSubject && !clips.some((c) => /-subject/.test(c.clip.src))) await cutSubject();
    const lead = ask.keepSubject ? COVER_BACKGROUND_LEAD : ref ? COVER_REDRAW_LEAD : COVER_PICTURE_LEAD;
    const text = await makeMedia(root, 'image', {
      /* a name of its own each time: every picture made is kept to go back to */
      out: `cover-${name}-picture-${Date.now().toString(36)}`, prompt: `${lead}${ask.words}`, ratio: shape.ratio, quality: 'high', ...(ref ? { ref: [ref] } : {}),
    }, {});
    await putPicture({ src: `../../${madePath(text)}`, style: 'object-fit: cover' }, 'plugin.cut.covers.stepPicture');
    void reload();
  });
  const use = (path: string) => job('picture', async () => {
    setAi(false);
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
    return !b || (b.w != null && b.h != null && b.x <= 0 && b.y <= 0 && b.x + b.w >= stage.w && b.y + b.h >= stage.h) ? 'fill' as const : 'placed' as const;
  })();
  const lookOfPicture = pictureLook(pictureNow?.clip.style);
  const setPictureLook = (next: { brightness: number; blur: number }, commit: boolean) => {
    const had = pictureNow?.clip;
    const value = filmRef.current;
    if (!had || !value) return;
    const style = withPictureLook(had.style, next);
    if (!commit) { shownRef.current = true; preview.current?.update(withStyleShown(value, had.id, style ?? '')); return; }
    void edit([{ op: 'fields', clip: had.id, fields: { style } } as never], 'plugin.cut.covers.stepBlur');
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
  /* the template's own words, by their names (Title, Subtitle…) */
  const lookWords = lookNow ? propsOf(lookNow.clip).filter((p) => p.type === 'text') : [];
  const setLookWord = (prop: string, text: string) => {
    const had = lookNow?.clip;
    const p = lookWords.find((x) => x.name === prop);
    if (!had || !p) return;
    const next = withPropValue(had.overrides as FilmOverride[] | undefined, p, text);
    void edit([{ op: 'fields', clip: had.id, fields: { overrides: next?.length ? next : null } } as never], 'plugin.cut.covers.stepWords');
  };

  /* ── what is picked: the right column changes it ── */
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
    const value = next.length ? next : null;
    const fitted = await stageControl.current?.fitText(loc, (value ?? []) as unknown[]);
    if (fitted) {
      const why = await editBlocks(fitted);
      if (why) void stageControl.current?.fitText(loc, null);
      return why;
    }
    return editBlocks([{ loc, prop: 'overrides', value: value as never }]);
  };

  /* the design's keys: ⌘Z and ⇧⌘Z on the cover, Delete on what is picked (not while typing); Esc lets go of it */
  const keys = React.useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const el = e.target as HTMLElement | null;
    if (e.defaultPrevented || (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)))) return;
    if (document.querySelector('[data-cover-ai]') || document.querySelector('[data-popover-panel]')) return;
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
  escapeNow.current = () => { if (!picked && !held.length) return false; unpick(); return true; };
  const handle = React.useMemo(() => ({ settled: () => settledNow.current(), escape: () => escapeNow.current() }), []);
  editorRef.current = handle;
  React.useEffect(() => () => { if (editorRef.current === handle) editorRef.current = null; }, [editorRef, handle]);

  /* ── the agent asked to design the cover, or the layer picked ── */
  const agent = (words: string, layer: string | null) => {
    studioHost?.ask?.({
      text: `${t('plugin.cut.covers.agentAsk').replace('{file}', `${here}/film.html`).replace('{words}', words)}${layer ? t('plugin.cut.covers.agentAskLayer').replace('{layer}', layer) : ''}`,
      refs: [],
    });
  };

  /* ── the platforms' preview: the canvas laid over the platform's place for it ── */
  const area = React.useRef<HTMLDivElement>(null);
  const [slot, setSlot] = React.useState<HTMLElement | null>(null);
  const [place, setPlace] = React.useState<{ left: number; top: number; width: number; height: number } | null>(null);
  React.useLayoutEffect(() => {
    const a = area.current;
    if (!platform || !slot || !a) { setPlace(null); return undefined; }
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = a.getBoundingClientRect(), s = slot.getBoundingClientRect();
        setPlace((had) => {
          const next = { left: Math.round(s.left - r.left), top: Math.round(s.top - r.top), width: Math.round(s.width), height: Math.round(s.height) };
          return had && had.left === next.left && had.top === next.top && had.width === next.width && had.height === next.height ? had : next;
        });
      });
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(a);
    seen.observe(slot);
    return () => { seen.disconnect(); cancelAnimationFrame(frame); };
  }, [platform, slot, platformId]);
  React.useEffect(() => { if (platform) unpick(); }, [platform]); // eslint-disable-line react-hooks/exhaustive-deps

  const busyAny = busy != null;
  const sampleOf = React.useCallback((ms: number) => outer.pictureAt(ms, 192), [outer]);
  const frameAt = taking ?? frameMoment(pictureNow?.clip.src);
  const said = `${pictureSaid} · ${shape.ratio} ${t(`plugin.cut.covers.shape_${shape.id}`)} ${stage.w} × ${stage.h}`;
  const right = pickedKind === 'words' && wordsHost ? (
    <div data-cover-text-panel="" className="-mx-3 -mt-2">
      <TextInspector key={pickedLoc} host={wordsHost} boxH={pickedClip?.clip.box?.h} motion={false} commit={commitWords} />
    </div>
  ) : pickedKind === 'look' && lookNow ? (
    <CoverLookPanel name={lookName(lookIdOf(lookNow.clip.src) ?? '')}
      words={lookWords.map((p) => ({ name: p.name, value: String(propValue(lookNow.clip.overrides as FilmOverride[] | undefined, p) ?? '') }))}
      onSet={setLookWord} />
  ) : pickedKind === 'picture' ? (
    <CoverPicturePanel said={pictureSaid} drawable={pictureFile() != null} fit={pictureFit} busy={busy}
      brightness={lookOfPicture.brightness} blur={lookOfPicture.blur}
      onFill={() => placePicture('fill')} onFit={() => placePicture('fit')} onCutout={() => job('cutout', cutSubject)} onLook={setPictureLook} />
  ) : pickedKind && pickedName ? (
    <CoverLayerPanel title={t(pickedKind === 'subject' ? 'plugin.cut.covers.subject' : pickedKind === 'sticker' ? 'plugin.cut.covers.tab_sticker' : 'plugin.cut.covers.layer')} name={pickedName} onRemove={removePicked} />
  ) : (
    <CoverOverview projectId={projectId} filmShape={shapeOf(outer.stage).id} covers={covers} main={list?.main ?? null} current={open.folder} making={making}
      disabled={busyAny} onOpen={onPickCover} onMake={onMakeShape} onRemove={onRemoveCover} />
  );

  return (
    <>
      <Columns
        left={<CoverAdd tab={tab} onTab={onTab} line={line} onLine={onLine} looks={list?.looks ?? null} lookNow={lookNow ? lookIdOf(lookNow.clip.src) : null}
          stage={stage} picture={pictureView} busy={busy} disabled={!film.film} textStyles={textStyles} stickers={stickers}
          onLook={applyLook} onNoLook={noLook} onTry={setTryLook} onWords={(kind) => addThing(null, kind)} onThing={(item) => addThing(item)} />}
        middle={(
          <>
            <div ref={area} className="relative min-h-0 flex-1" data-cover-area="">
              {platform ? (
                <CoverPlatform shape={shape} stage={stage} platform={platformId} onPlatform={setPf} title={filmTitle} seconds={outer.ms / 1000}
                  thumb={cover ? coverThumb(projectId, cover, 336) : null} slotRef={setSlot} />
              ) : null}
              <Fitted stage={stage} place={platform ? place : null} hidden={platform && !place}>
                {loaded ? (
                  <Preview ref={preview} folder={loaded.folder.endsWith('/') ? loaded.folder : `${loaded.folder}/`} stage={stage} time={() => 0} onKey={(e) => keys.current(e)}
                    onInfo={(got) => { setInfo(got); window.requestAnimationFrame(() => setDrawn(true)); }} onSpans={(spans) => setInfo((had) => (had ? { ...had, spans } : had))}>
                    {film.film && !platform ? (
                      <FilmStageSelect previewRef={preview} stage={stage} doc={film.film as unknown as FilmDoc} spans={info?.spans ?? []} timeMs={0}
                        onSelectElement={(el) => { setPicked(el); setHeld(el?.kind === 'clip' && el.clipLoc ? [el.clipLoc] : []); }}
                        linkedLocs={held} onSelectClips={(locs) => setHeld([...locs])} onEditClip={editBlocks} controlRef={stageControl}
                        onTransformLayer={transformLayer} onTransformLayers={transformLayers} onEditTextInline={editTextInline} />
                    ) : null}
                  </Preview>
                ) : null}
                {tryLook ? <CoverLookPreview stage={stage} picture={pictureView} look={libraryLookPage(tryLook)} /> : null}
                {!drawn && placeholder ? <img src={placeholder} alt="" draggable={false} data-cover-placeholder="" className="pointer-events-none absolute inset-0 z-[7] h-full w-full object-cover" /> : null}
                {!drawn || taking != null || busy === 'picture' ? <Working /> : null}
              </Fitted>
              {platform && place ? (
                <div className="pointer-events-none absolute z-[3] overflow-hidden" style={place}>
                  <CoverPlatformOverlay platform={platformId} stage={stage} seconds={outer.ms / 1000} title={filmTitle} />
                </div>
              ) : null}
            </div>
            {platform ? null : (
              <>
                <CoverCanvasBar layers={layers} picked={pickedLoc} said={said} canUndo={film.canUndo} canRedo={film.canRedo} disabled={!film.film}
                  onUndo={() => { film.undo(); changed(); }} onRedo={() => { film.redo(); changed(); }} onPick={(loc) => { setPicked(null); setHeld([loc]); }} onMove={moveLayer} />
                <CoverPictureRow disabled={!film.film} colorNow={null} onLocal={local} onColor={color} onAi={() => setAi(true)}
                  strip={<CoverStrip lengthMs={outer.ms} frameAt={frameAt} shots={outer.shots} sampleOf={sampleOf} disabled={!film.film || busy === 'frame'}
                    onScrub={onScrub} onMoment={moment} onWake={wake} />} />
              </>
            )}
          </>
        )}
        right={(
          <>
            <div className="min-h-0 flex-1 overflow-y-auto p-3.5">{right}</div>
            {studioHost?.ask ? (
              <CoverAiDesign picked={pickedName} suggestions={AI_TIPS[pickedKind ?? 'none'].map((k) => t(`plugin.cut.covers.${k}`))} onSend={agent} />
            ) : null}
          </>
        )} />

      {ai ? (
        <CoverAiPanel ratio={shape.ratio} hasPicture={pictureFile() != null} busy={busy === 'picture'}
          made={list?.made ?? []} thumbOf={(path) => `/api/projects/${encodeURIComponent(projectId)}/media?what=poster&path=${encodeURIComponent(path)}`}
          onMake={make} onUse={use} onClose={() => setAi(false)} />
      ) : null}
    </>
  );
}

/**
 * The cover's box: as large as the room allows in the cover's own shape, or laid over `place` (the platforms' preview:
 * the same canvas, moved, so nothing is loaded again).
 */
function Fitted({ stage, place, hidden = false, children }: {
  stage: Stage; place: { left: number; top: number; width: number; height: number } | null; hidden?: boolean; children: React.ReactNode;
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
  return (
    /* while its place over the platform is measured it keeps the room it had (laid out at none, it would load again) */
    <div ref={room} className={`absolute flex items-center justify-center ${place ? 'z-[2]' : 'inset-x-8 bottom-2 top-6'} ${hidden ? 'invisible' : ''}`}
      style={place ?? undefined}>
      <div data-cover-canvas="" className="relative" style={{ width: size.w, height: size.h }}>{size.w > 0 ? children : null}</div>
    </div>
  );
}

/** An image in the browser's cache (or given up on after a while): what is drawn next shows it at once. */
function loadedImage(url: string, wait = 2000): Promise<void> {
  return new Promise((done) => {
    const img = new Image();
    const timer = window.setTimeout(done, wait);
    img.onload = img.onerror = () => { window.clearTimeout(timer); window.requestAnimationFrame(() => done()); };
    img.src = url;
  });
}
