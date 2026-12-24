/**
 * The cover design: one large window over the edit, the film paused under it, in three columns each as tall as it
 * (River, 2026-12-09: "left, middle and right"). On its left what is put on the cover (templates, text, stickers, the
 * picture: cover/CoverAdd); in the middle, over the cover, the film's covers by their size (cover/CoverSize), Export,
 * Design with AI (a menu: the person's agent in the chat, or Canvas's picture cards) and the platforms' preview, the
 * cover on its workspace, picked and moved and its words typed on it as on the edit's picture, what is done to what is
 * picked over it, and below it the film as Screening's bar with undo and redo (cover/CoverStrip); on its right what is picked, or the whole cover
 * (cover/CoverInspector), and at its foot Cancel (asked first once something changed; Esc too) and Set as cover.
 *
 * A cover is a film of one frame (plugins/film/server/covers.mjs), edited here with the edit's own parts: its film
 * (editor/use-film) on the cover's own project, drawn by the edit's Preview and picked by its FilmStageSelect.
 *
 * Quick because nothing is drawn again that the edit has: the picture the edit was showing is there at once
 * (`film.instant`); the strip's pictures are the timeline's (the clips' own where it has none); a moment being picked is
 * shown by the edit's own player, lifted over the cover (`film.player`) with the template over it, and taken as it shows
 * it (a quick picture, `frame-<ms>-q.jpg`, kept at the screen's pixels so the cover draws it as the player did), the film
 * drawn again sharp at the cover's size only once the design is set.
 * And nothing waits on what is being done: each step is done once the one before it is, shown where it is done (a
 * spinner on its card), the rest of the design there to use meanwhile; a moment picked stays on the cover as the player
 * shows it while it is written.
 */
import React from 'react';
import { Loader2 } from 'lucide-react';
import { useLanguage, useLibraryAdded, useLibraryIndex, useT } from 'openfilm/studio/react';
import { useFilm } from '../../editor/use-film';
import {
  compactScale, coversApi, coverThumb, filmApi, filmDocLoc, frameMoment, isCoverLook, isCoverPicture, isLibrarySticker, isQuickFrame,
  isTextClip, libraryLookPage, parseFilmDocLoc, Preview, restagedBoxes, shapeOf, withLook, withRootVars, withWords, coverSizeText, filmCoverSize,
  type CoverInfo, type CoverList, type CoverLook, type FilmDoc, type FilmInfo, type FilmOverride, type PreviewHandle, type StageElement,
} from '@openfilm/film/page';
import { type Clip, type Film, type Op, type ProjectFilm } from '@openfilm/film/page';
import { FilmStageSelect, type FilmStageControl, type LayerGeometry, type StageClipEdit } from '../FilmStageSelect';
import { ConfirmDialog, LargeDialog, Toast, useToast } from 'openfilm/studio/ui';
import { CoverActionBar, CoverAiMenu, CoverFooter, CoverModeSwitch, type CoverLayer } from './CoverChrome';
import { CoverSizeField, CoverSizes, sizeKey, useSizeHint } from './CoverSize';
import { CoverStrip } from './CoverStrip';
import { CoverLookPreview, lookDefault, lookText, lookWordDefault, madePath, readLookPage, readLooksAhead, type CoverPictureView } from './CoverAi';
import { CoverAdd, type CoverTab, type CoverWords } from './CoverAdd';
import { CoverLayerPanel, CoverLookSection, CoverMoreSection, CoverPictureSection, CoverSide, Section, type CoverReplace, type PictureLook } from './CoverInspector';
import { CoverLarge } from './CoverLarge';
import { boxOfCrop, CoverCropView, cropOfBox, fillBox, keptCrop, type CropRect } from './CoverCrop';
import { CoverPlatform, PLATFORMS, type CoverDevice, type CoverPlatformId } from './CoverPlatform';
import { TextInspector } from '../TextInspector';
import workspace from '../InspectorWorkspace.module.css';
import type { PropsHost } from '../PropertiesSection';
import { hugText } from '../../lib/text-box';
import { propsOf, propValue, withPropValue } from '../../lib/component-props';
import { layerTarget, pageClipOf } from '../../lib/stage-layers';
import { drawnAsCover, fittedCover, LIFT_PAST, liftedPast } from '../../lib/cover-lift';
import { nextOverrides, type OverrideGeometry } from '../../lib/film-overrides';
import {
  addTo, appHost, BUILT_IN, builtInItem, chat, inLibrary, libraryBox, makeMedia, nameOf, open as openLink, pageUrl, project, TEXT_COMPONENT, type LibraryItem,
} from 'openfilm/studio';

/** A cover of the film, opened here: its folder and the project it is edited as. */
type Open = { folder: string; id: string };
/** What the cover open does for the design: write what it still has, let go of what is picked (Esc), and say the project's folder. */
type CoverEditorHandle = { settled: () => Promise<unknown>; escape: () => boolean; root: () => string | null };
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
  /** the largest it may be lifted to while the design is open (null: none): loaded for that, so a lift loads nothing again */
  serve: (box: { w: number; h: number } | null) => void;
  /** a part of the window as it is on screen (the app's), as a data URL at the screen's pixels, lossless (it is the
      cover's picture until the design is set), with the part of the page it is of (`rect` at the window's whole
      pixels); null where it cannot be taken */
  capture: ((rect: { x: number; y: number; width: number; height: number }) => Promise<{ still: string; rect: { x: number; y: number; width: number; height: number } } | null>) | null;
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
  const [making, setMaking] = React.useState<string | null>(null);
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
  /* Design with AI, its own window over the design */
  const [exporting, setExporting] = React.useState(false);
  /* the covers taken away in this design (a tab's ×): gone once it is set, back when it is cancelled */
  const [removed, setRemoved] = React.useState<readonly string[]>([]);
  const [asking, setAsking] = React.useState(false);
  /* each cover the design reached as it was when it got there (null: made here), for Cancel; and whether anything changed */
  const design = React.useRef(new Map<string, string | null>());
  const dirty = React.useRef(false);
  /* what the cover open does for the design: write what it still has, and let go of what is picked (Esc) */
  const editor = React.useRef<CoverEditorHandle | null>(null);
  /* the cover opened first, which shows at once what the edit was showing (`film.instant`) */
  const firstOpened = React.useRef<string | null>(null);
  const filmShape = filmCoverSize(film.stage);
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
  /* opened: the film's cover, else one made in the film's own shape from its first frame (as the edit's viewer showed
     it, when the app took its picture: there at once). With no cover set, the film has none (its tile is the dashed
     Cover): designs never set (left by a design that did not end, or by a fault) are not opened again but taken to the
     recycle bin, so the design starts from the film as it does the first time (River, 2026-12-09: "the cover is empty,
     so going in should show the video's first frame") */
  React.useEffect(() => {
    let live = true;
    void (async () => {
      let got = await coversApi.list(projectId);
      if (!live) return;
      if (got.main) { setList(got); firstOpened.current = got.main; await openFolder(got.main); return; }
      if (got.covers.length) {
        for (const c of got.covers) await coversApi.discard(projectId, c.folder).catch(() => {}); // eslint-disable-line no-await-in-loop
        got = await coversApi.list(projectId);
        if (!live) return;
      }
      setList(got);
      setMaking(sizeKey(filmShape));
      /* the film's very first frame, drawn sharp at the cover's size (film.instant, the same moment drawn ahead, there
         meanwhile) */
      const { folder } = await coversApi.make(projectId, { name: sizeKey(filmShape), stage: filmShape, ...(film.ms > 0 ? { at: 0 } : {}) });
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
  /* the cover open drawn as a picture into the exports folder (shown there), the design left open */
  const exportCover = (format: 'jpg' | 'png') => {
    if (!open || exporting) return;
    setExporting(true);
    void (async () => {
      await editor.current?.settled();
      const { files } = await coversApi.draw(projectId, [open.folder], format);
      toast.show(t('plugin.cut.covers.exportedOne').replace('{file}', files[0]?.split(/[\\/]/).pop() ?? ''));
    })().catch(failed).finally(() => setExporting(false));
  };
  /* Design with AI, elsewhere: the design set as it is (as Set as cover does, its moments drawn sharp first) and left,
     the cover drawn as a picture (a PNG in assets/image) and handed to the person's agent in the chat (the words to
     start with in the message being written, the picture as its reference: River, 2026-12-09, "a screenshot, not the
     html file"), or put into Canvas as a card to work on */
  const handOff = (to: 'chat' | 'canvas') => finish(async () => {
    if (!open) return;
    const root = editor.current?.root() ?? null;
    await editor.current?.settled();
    await coversApi.main(projectId, open.folder);
    for (const folder of removed) await coversApi.discard(projectId, folder).catch(() => {}); // eslint-disable-line no-await-in-loop
    const kept = [...new Set([...design.current.keys(), open.folder])].filter((folder) => !removed.includes(folder));
    await coversApi.sharpen(projectId, kept).catch(() => {});
    design.current.clear();
    const stage = list?.covers.find((c) => c.folder === open.folder)?.stage;
    if (!root) throw new Error('the project folder is not known');
    const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
    const { files } = await coversApi.draw(projectId, [open.folder], 'png', { folder: `${root}${sep}assets${sep}image`, reveal: false });
    const file = files[0];
    if (!file) throw new Error('the cover could not be drawn');
    const path = file.slice(root.length).replace(/^[\\/]+/, '').split('\\').join('/');
    if (to === 'canvas') {
      onClose();
      /* Canvas shown (a link to its board, as it shows itself), the picture put on it as a card */
      openLink('.openfilm/canvas.json');
      addTo('canvas', [path], { show: true });
      return;
    }
    onClose();
    /* the chat shown, should it be hidden */
    appHost?.panel?.setOpen(true);
    chat.ask?.({
      text: t('plugin.cut.covers.aiChatAsk'),
      refs: [{ kind: 'file', path, fileKind: 'image', ...(stage ? { w: stage.w, h: stage.h } : {}) }],
    });
  });
  const pickCover = (cover: CoverInfo) => { void openFolder(cover.folder).catch(failed); };
  /* a "+": a copy of the cover open, laid out again in this size (its moment drawn again at it) */
  const makeSize = (size: Stage) => {
    if (!open || making) return;
    setMaking(sizeKey(size));
    void (async () => {
      await editor.current?.settled();
      const { folder } = await coversApi.make(projectId, { name: sizeKey(size), stage: size, from: open.folder });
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
  /* The design's frame is there at once, as it will be: its columns, the templates, the sizes, the inspector's head,
     the foot; only the cover and what is said of it wait, drawn as their places (River, 2026-12-09: "the basic layout
     should be there, not a black screen at first"). The design itself is made under it, unseen, and shown over it once
     the cover is drawn and the pictures around it are read, cross-fading: what is the same in both does not change,
     the cover and its inspector come in. Never a part shown and then put away (River, 2026-12-09: "opening still
     flashes; do it the way a mature product's design does") */
  const [ready, setReady] = React.useState(false);
  const [shellGone, setShellGone] = React.useState(false);
  const [slow, setSlow] = React.useState(false);
  React.useEffect(() => {
    /* a design there within a moment (its film's page kept warm, cover/CoverTile) says nothing of waiting */
    const said = window.setTimeout(() => setSlow(true), 600);
    /* whatever holds it, the design is shown after a while */
    const anyway = window.setTimeout(() => setReady(true), 12_000);
    return () => { window.clearTimeout(said); window.clearTimeout(anyway); };
  }, []);
  React.useEffect(() => {
    if (!ready) return undefined;
    const gone = window.setTimeout(() => setShellGone(true), 240);
    return () => window.clearTimeout(gone);
  }, [ready]);
  const onReady = React.useCallback(() => setReady(true), []);
  const sizesFor = (quiet: boolean) => (
    <CoverSizes covers={covers} main={list?.main ?? null} current={open?.folder ?? list?.main ?? null} making={making}
      disabled={!open || finishing} quiet={quiet} onOpen={pickCover} onMake={makeSize} onRemove={removeCover} />
  );
  const mode = (
    <>
      <CoverAiMenu disabled={!open || finishing} chat={chat.ask != null} onChat={() => handOff('chat')} onCanvas={() => handOff('canvas')} />
      <CoverModeSwitch preview={platform} disabled={finishing} onPreview={setPlatform} />
    </>
  );
  /* the size the design opens in: the main cover's, else the film's own shape's (the first cover's) */
  const firstStage = list?.covers.find((c) => c.folder === list.main)?.stage ?? filmShape;
  return (
    <LargeDialog label={t('plugin.cut.covers.designTitle')} onClose={cancel} closeLabel={t('plugin.cut.covers.cancel')} noClose rise
      onEscape={() => editor.current?.escape() ?? false}>
      <div data-cover-design="" data-cover-ready={ready ? '' : undefined} className="relative flex min-h-0 flex-1 flex-col">
        {shellGone ? null : (
          <CoverShell film={film} filmTitle={filmTitle} list={list} stage={firstStage} tab={tab} onTab={setTab} line={line} onLine={setLine}
            sizes={sizesFor(true)} mode={mode} slow={slow} onCancel={cancel} />
        )}
        {open ? (
          <div className={`absolute inset-0 flex min-h-0 flex-col transition-opacity duration-200 ease-out motion-reduce:transition-none ${ready ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
            aria-hidden={ready ? undefined : true}>
            <CoverEditor key={open.id} projectId={projectId} filmTitle={filmTitle} film={film} open={open} list={list} cover={shownCover}
              working={working} finishing={finishing} job={job} platform={platform} device={device} onDevice={setDevice} tab={tab} onTab={setTab} line={line} onLine={setLine} exporting={exporting} onExport={exportCover}
              design={design.current} reload={reload} failed={failed} toast={toast} changed={changed} editorRef={editor} placeholder={placeholder}
              sizes={sizesFor(false)} mode={mode} onCancel={cancel} onDone={done} onReady={onReady} />
          </div>
        ) : null}
      </div>
      <ConfirmDialog open={asking} danger title={t('plugin.cut.covers.discardTitle')} confirmLabel={t('plugin.cut.covers.discardGo')} cancelLabel={t('plugin.cut.covers.keepEditing')}
        initialFocus="cancel" onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); discard(); }} />
      <Toast toast={toast.current} />
    </LargeDialog>
  );
}

/**
 * The design's frame while the design is made under it: the same columns, templates, sizes, inspector head and foot
 * the design will have, the cover a place on the stage (a word in it if it takes a while) and the inspector's body a
 * few quiet rows. Only Cancel and Close are pressed in it.
 */
function CoverShell({ film, filmTitle, list, stage, tab, onTab, line, onLine, sizes, mode, slow, onCancel }: {
  film: CoverFilm; filmTitle: string; list: CoverList | null; stage: Stage;
  tab: CoverTab; onTab: (tab: CoverTab) => void; line: string; onLine: (line: string) => void;
  sizes: React.ReactNode; mode: React.ReactNode; slow: boolean; onCancel: () => void;
}) {
  const t = useT();
  const hint = useSizeHint();
  const bar = 'rounded-[5px] bg-[var(--bg-field)] dark:bg-[rgba(255,255,255,0.06)]';
  return (
    <div data-cover-shell="" className="flex min-h-0 flex-1 [&_*]:pointer-events-none [&_[data-cover-cancel]]:pointer-events-auto [&_[data-cover-close]]:pointer-events-auto">
      <CoverAdd title={t('plugin.cut.covers.designTitle')} caption={filmTitle} tab={tab} onTab={onTab} line={line} onLine={onLine}
        looks={list?.looks ?? null} lookNow={null} stage={stage} working={[]} disabled textStyles={[]} textTemplates={[]} stickers={[]} packs={[]} restyle={false}
        onLook={() => {}} onNoLook={() => {}} onWords={() => {}} onThing={() => {}} />
          <Workspace top={<>{sizes}<span className="min-w-0 flex-1" />{mode}</>}
            under={<CoverStrip lengthMs={film.ms} at={0} shots={film.shots} aspect={film.stage.w / film.stage.h} frameAt={film.frameAt} disabled={false} onPress={() => {}} onMove={() => {}} onRelease={() => {}} />}>
            <Fitted stage={stage}>
              <div className={`absolute inset-0 flex items-center justify-center ${bar} rounded-none`} data-cover-preparing="" role="status">
                {slow ? (
                  <span className="flex items-center gap-2 text-[12.5px] text-[var(--text-faint)]" style={{ animation: 'openfilm-rise 0.3s ease-out both' }}>
                    <Loader2 size={15} className="animate-spin" />{t('plugin.cut.covers.preparing')}
                  </span>
                ) : null}
              </div>
            </Fitted>
          </Workspace>
          <CoverSide title={coverSizeText(stage)} caption={hint(stage)} onClose={onCancel} closeLabel={t('plugin.cut.covers.cancel')}
            foot={<CoverFooter busy={false} ready={false} onCancel={onCancel} onDone={() => {}} />}>
            <div className="flex flex-col gap-3 pt-2.5" aria-hidden>
              <span className={`h-3 w-10 ${bar}`} />
              <span className={`h-8 w-full ${bar}`} />
              <span className={`h-7 w-full ${bar}`} />
              <span className={`mt-3 h-3 w-10 ${bar}`} />
              <div className="flex gap-3"><span className={`h-[61px] w-[108px] shrink-0 ${bar}`} /><div className="flex flex-1 flex-col gap-1.5"><span className={`h-7 w-full ${bar}`} /><span className={`h-7 w-full ${bar}`} /></div></div>
              <span className={`h-[26px] w-full ${bar}`} />
            </div>
          </CoverSide>
    </div>
  );
}

/**
 * The middle of the design, as the export center's stage: over it, at its left the film's covers by shape and at its
 * right the design or the platforms' preview; the cover on the stage's ground, and under it the film's bar (or the
 * crop's), as wide as the cover and no narrower than Screening's.
 */
function Workspace({ area, children, under, top }: { area?: React.Ref<HTMLDivElement>; children: React.ReactNode; under: React.ReactNode; top: React.ReactNode }) {
  return (
    <main className="relative flex min-w-0 flex-1 flex-col bg-[var(--stage-bg)] px-6 pb-3 pt-4 text-[var(--text)] [--stage-bg:#efeff1] dark:[--stage-bg:#151516]">
      <div className="flex h-7 shrink-0 items-center gap-2.5">{top}</div>
      <div ref={area} data-cover-area="" className="relative -mx-6 min-h-0 flex-1 overflow-hidden">
        {children}
      </div>
      {/* as wide as the middle column, not as the cover (River, 2026-12-09: "the strip spans the width, with padding at the sides") */}
      {under ? <div className="shrink-0">{under}</div> : null}
    </main>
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

/** A quick picture's style without the stretch that laid it over its cover (covers.mjs stillClip), null when nothing is left. */
const withoutQuickFit = (style: string | undefined): string | null => (style ?? '').replace(/\s*object-fit:\s*fill\s*;?/g, '').trim() || null;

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
function CoverEditor({ projectId, filmTitle, film: outer, open, list, cover, working, finishing, job, platform, device, onDevice, tab, onTab, line, onLine, exporting, onExport,
  design, reload, failed, toast, changed, editorRef, placeholder, sizes, mode, onCancel, onDone, onReady }: {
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
  /** the cover being exported, and exporting it */
  exporting: boolean;
  onExport: (format: 'jpg' | 'png') => void;
  design: Map<string, string | null>;
  reload: () => Promise<void>;
  failed: (e: unknown) => void;
  toast: CoverSay;
  changed: () => void;
  editorRef: React.MutableRefObject<CoverEditorHandle | null>;
  /** what the cover shows until it is drawn */
  placeholder: string | null;
  /** over the cover: the covers by shape, and the design or the platforms' preview (cover/CoverChrome) */
  sizes: React.ReactNode;
  mode: React.ReactNode;
  onCancel: () => void;
  onDone: () => void;
  /** all of it there: the cover drawn and the pictures around it read (the design is shown then) */
  onReady: () => void;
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
  /* the design shown once the cover is drawn and the pictures around it are read (each decoded, so none comes in
     after it is shown), or after a moment whatever has not come */
  const whole = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!drawn) return undefined;
    let live = true;
    const pictures = [...(whole.current?.querySelectorAll('img') ?? [])];
    const read = Promise.all(pictures.map((img) => img.decode().catch(() => {})));
    void Promise.race([read, new Promise((done) => { window.setTimeout(done, 1500); })]).then(() => {
      if (live) window.requestAnimationFrame(() => { if (live) onReady(); });
    });
    return () => { live = false; };
  }, [drawn, onReady]);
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
        ?? libraryName(clip.src) ?? clip.src.split('/').pop()!.replace(/\.[^.]+$/, '');
  };
  /* a thing of the library by its folder in the cover (saved/<namespace>/<its id, / as ->/…): its name, not its file's */
  const libraryItemOf = (src: string) => {
    const folder = /^saved\/[^/]+\/([^/]+)\//.exec(src)?.[1];
    return folder ? (library?.items ?? []).find((i) => i.id.replace(/\//g, '-') === folder) ?? null : null;
  };
  const libraryName = (src: string) => { const item = libraryItemOf(src); return item ? nameOf(item.name, language) : null; };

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
    /* the moment, and the edit in it: cue alone resolves at once where the cover is already at 0, its old picture
       still shown while the new one loads, and the player let go over that showed the picture before for a moment */
    const p = preview.current;
    const drawn = Promise.all([p?.cue?.(0), p?.drawnAsGiven?.()]);
    await Promise.race([drawn, new Promise((r) => { window.setTimeout(r, 1500); })]);
    await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); });
  };

  /* ── a moment of the film picked: the edit's own player lifted over the cover shows it as it is dragged, the template
     over it; let go, it is taken as the player shows it (the app's picture of it) and written while the person goes on,
     the player kept over the cover until the cover has drawn it, then back in the edit. A moment picked meanwhile is
     taken instead of the one before; nothing else waits on it. ── */
  const area = React.useRef<HTMLDivElement>(null);
  /* Fitted places the canvas on whole pixels. The player and its screenshot use that same box.
     While cropping, the player shows the whole picture in the crop area instead. */
  const canvasEl = () => (cropRef.current
    ? area.current?.querySelector<HTMLElement>('[data-cover-crop-area]')
    : area.current?.querySelector<HTMLElement>('[data-cover-canvas]')) ?? null;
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
    const at = (!cropRef.current && drawnAsCover(r, f)) || liftedPast(r, f, cropRef.current ? 0 : LIFT_PAST);
    const x = Math.max(0, r.left - at.left), y = Math.max(0, r.top - at.top);
    outer.player.place({ ...at, clip: `inset(${y}px ${Math.max(0, at.left + at.width - r.right)}px ${Math.max(0, at.top + at.height - r.bottom)}px ${x}px)` });
    const rect = { left: r.left, top: r.top, width: r.width, height: r.height };
    setLiveRect(rect);
    return rect;
  };
  const lifted = React.useRef<Rect | null>(null);
  /* Where on the cover's stage (its px) a part of the page (`c`) is, as the cover draws its stage now (the film's
     Preview, scaled, a little past the box it shows): a moment taken from there is laid there pixel for pixel (covers.mjs
     stillPlace). Laid over the whole stage, it was drawn larger than it was taken, and soft; laid where the box is, it
     moved by the part of a pixel the screen's whole pixels put it off the box. */
  const placeOn = (c: { x: number; y: number; width: number; height: number }) => {
    const s = [...(area.current?.querySelectorAll('[data-cover-canvas] iframe') ?? [])].map((f) => f.getBoundingClientRect()).find((b) => b.width > 0 && b.height > 0);
    if (!s || !(c.width > 0 && c.height > 0)) return undefined;
    const kx = s.width / stage.w, ky = s.height / stage.h;
    return { x: (c.x - s.left) / kx, y: (c.y - s.top) / ky, w: c.width / kx, h: c.height / ky };
  };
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
          /* while cropping, the whole frame (the still is only what the cover shows of it) */
          const shot = r && !cropRef.current && outer.player.capture
            ? await outer.player.capture({ x: r.left, y: r.top, width: r.width, height: r.height }).catch(() => null) // eslint-disable-line no-await-in-loop
            : null;
          if (wanted.current != null || pressing.current) continue;
          const { clip } = await coversApi.frame(projectId, here, at, shot?.still, shot ? placeOn(shot.rect) : undefined); // eslint-disable-line no-await-in-loop
          if (wanted.current != null) continue;
          await putPicture(clip, 'plugin.cut.covers.stepFrame'); // eslint-disable-line no-await-in-loop
          if (cropRef.current) await cropOn(clip.src); // eslint-disable-line no-await-in-loop
          else await drawnNow(); // eslint-disable-line no-await-in-loop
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
  /* The player loaded ahead for the largest it is lifted to here: filling the cover, or whole over the room as a crop
     shows it. Lifted larger than its load served, it was drawn soft, then loaded again and swapped in while a moment was
     being picked. */
  React.useEffect(() => {
    const el = area.current;
    if (!el) return undefined;
    const f = outer.stage;
    const fit = () => {
      /* the room the cover is drawn in (Fitted: 48 px in at the sides, 64 at top and bottom) */
      const rw = el.clientWidth - 96, rh = el.clientHeight - 128;
      if (!(rw > 0 && rh > 0)) return;
      const c = Math.min(rw / stage.w, rh / stage.h);
      const k = Math.max((stage.w * c + 2 * LIFT_PAST) / f.w, (stage.h * c + 2 * LIFT_PAST) / f.h, Math.min(rw / f.w, rh / f.h));
      outer.player.serve({ w: Math.ceil(f.w * k), h: Math.ceil(f.h * k) });
    };
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, [stage.w, stage.h, outer.stage.w, outer.stage.h]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => () => outer.player.serve(null), []); // eslint-disable-line react-hooks/exhaustive-deps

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
  const use = (path: string) => job('picture', async () => {
    const { clip } = await coversApi.picture(projectId, here, { picture: path });
    await putPicture(clip, 'plugin.cut.covers.stepPicture');
  });
  /* The cover made another size: what is on it laid out again in it, as a copy in that size is (lib/covers
     restagedBoxes), one step undone as one; the film's moment drawn again at the new size where it grew. */
  const resize = (size: Stage) => job('size', async () => {
    const now = filmRef.current;
    if (!now || (now.stage?.w === size.w && now.stage?.h === size.h)) return;
    const was = now.stage ?? stage;
    const boxes = restagedBoxes(now as never, size);
    const why = await edit([{ op: 'stage', w: size.w, h: size.h }, ...boxes.map((b) => ({ op: 'fields', clip: b.id, fields: { box: b.box } }))] as never, 'plugin.cut.covers.stepSize');
    if (why) return;
    const pic = partNow(isCoverPicture)?.clip;
    const at = frameMoment(pic?.src);
    if (pic && at != null && (size.w > was.w || size.h > was.h)) {
      await film.settled();
      const { clip } = await coversApi.frame(projectId, here, at);
      /* a quick picture was only what the cover showed, stretched over it: the whole frame goes where a moment's does */
      const quick = isQuickFrame(pic.src) ? [{ op: 'fields', clip: pic.id, fields: { box: clip.box ?? null, style: withoutQuickFit(pic.style) } }] : [];
      await edit([{ op: 'set', clip: pic.id, field: 'src', value: clip.src }, ...quick] as never, 'plugin.cut.covers.stepSize');
    }
    await film.settled();
    void reload();
  });
  /* The picture filling the cover, or shown whole in it over a color (`backdrop`). A moment picked from the strip is
     only what the cover showed of it, cut to the cover's shape, so the whole frame is drawn first: filling and showing
     whole were the same picture otherwise (River, 2026-12-09: "fill and fit look exactly the same … my video is 4:3, on a 16:9 cover"). */
  const placePicture = (how: 'fill' | 'fit', backdrop?: string) => job('fill', async () => {
    const had = partNow(isCoverPicture)?.clip;
    if (!had || /^color-/.test(had.src)) return;
    const at = isQuickFrame(had.src) ? frameMoment(had.src) : null;
    const whole = at != null ? (await coversApi.frame(projectId, here, at)).clip : null;
    const rest = (had.style ?? '').replace(/\s*object-fit:[^;]*;?/g, '').replace(/\s*background(-color)?:[^;]*;?/g, '').trim();
    const color = how === 'fit' ? backdrop ?? backdropOf(had.style) : null;
    const style = `object-fit: ${how === 'fit' ? 'contain' : 'cover'};${color ? ` background-color: ${color};` : ''}${rest ? ` ${rest}` : ''}`;
    await edit([
      ...(whole ? [{ op: 'set', clip: had.id, field: 'src', value: whole.src }] : []),
      { op: 'fields', clip: had.id, fields: { box: null, style } },
    ] as never, 'plugin.cut.covers.stepFill');
  });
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
  const [crop, setCrop] = React.useState<{ rect: CropRect; fill: CropRect; img: Stage; url: string; id: string; style: string | undefined } | null>(null);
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
    setCrop({ rect: cropOfBox(placed, stage, size), fill: cropOfBox(fill, stage, size), img: size, url, id: clip.id, style: clip.style });
  });
  const cropRef = React.useRef(crop);
  cropRef.current = crop;
  /* another moment picked while cropping: the crop goes on over its picture, the box where it was */
  const cropOn = async (src: string) => {
    const url = folderUrl(src);
    const size = url ? await imageSize(url) : null;
    if (!url || !size) return;
    const fill = cropOfBox(fillBox(stage, size.w / size.h), stage, size);
    setCrop((c) => {
      if (!c) return c;
      const k = size.w / c.img.w;
      return { ...c, url, img: size, fill, rect: keptCrop({ x: c.rect.x * k, y: c.rect.y * k, w: c.rect.w * k, h: c.rect.h * k }, size, stage) };
    });
  };
  const setCropRect = React.useCallback((rect: CropRect) => setCrop((c) => (c ? { ...c, rect } : c)), []);
  const cropDone = () => {
    const c = crop;
    if (!c) return;
    setCrop(null);
    const style = (c.style ?? '').replace(/\s*object-fit:[^;]*;?/g, '').replace(/\s*background(-color)?:[^;]*;?/g, '').trim() || null;
    const placed = boxOfCrop(c.rect, stage, c.img);
    const box = { x: Math.round(placed.x), y: Math.round(placed.y), w: Math.round(placed.w), h: Math.round(placed.h) };
    void edit([{ op: 'fields', clip: c.id, fields: { box, style } } as never], 'plugin.cut.covers.stepCrop');
  };

  const pictureView: CoverPictureView = (() => {
    const c = pictureNow?.clip;
    const url = c ? folderUrl(c.src) : null;
    if (!c || !url) return null;
    return { url, page: /\.html?$/i.test(c.src), ...(c.box?.w != null && c.box.h != null ? { box: { x: c.box.x, y: c.box.y, w: c.box.w, h: c.box.h } } : {}) };
  })();

  /* words and stickers of the library: taken into the cover, put where they read */
  const library = useLibraryIndex();
  const added = useLibraryAdded();
  /* what is in the person's library (OpenFilm's, and the Community's packs added), as the Library lists it */
  const things = (library?.items ?? []).filter((i) => inLibrary(i, added));
  const textStyles = things.filter((i) => i.cat === 'text' && i.kind === 'textstyle');
  const textTemplates = things.filter((i) => i.cat === 'text' && i.kind === 'page' && i.id !== TEXT_COMPONENT);
  const stickers = things.filter((i) => i.cat === 'sticker');
  const addThing = (item: LibraryItem | null, words?: CoverWords) => {
    /* a style of words with a line of words picked: that line in it, as the text inspector's word art puts one, not a
       second line over it (River, 2026-12-09: "templates, words and stickers are all bugs") */
    if (item?.kind === 'textstyle' && pickedKind === 'words' && wordsHost) {
      void commitWords(withLook(wordsHost.overrides() as readonly unknown[] | undefined, item.vars ?? {}));
      return;
    }
    job('add', async () => {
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
      /* a page of the library (a sticker, a text template) shown at its middle: its entrance played, its exit not begun;
         at its start one that pops in is not there yet, and the cover is that one moment (a red heart added drew nothing) */
      const settle = item && !style && (item.durationMs ?? 0) > 0 ? Math.round(item.durationMs! / 2) / 1000 : 0;
      const why = await edit([{ op: 'insert', clip: { ...taken.clip, time: [settle, settle + 1], ...(box ? { box, size: { w: box.w, h: box.h } } : {}), ...(overrides ? { overrides } : {}) }, track: { insert: 0 } } as never],
        style || !item ? 'plugin.cut.covers.stepText' : 'plugin.cut.covers.stepSticker');
      /* what was added picked, its handles on it and its inspector on the right, as an editor does */
      if (!why) { setPicked(null); setHeld([filmDocLoc(0, 0)]); }
    });
  };
  /* a page's words and colors by their names (the template's, a text template's, a sticker's), its own until changed:
     an empty field said nothing of what the cover shows */
  const slotsOf = (clip: Clip | undefined, doc: string | null) => {
    const slots = clip ? propsOf(clip) : [];
    const overrides = clip?.overrides as FilmOverride[] | undefined;
    const words = slots.filter((p) => p.type === 'text').map((p) => {
      const own = propValue(overrides, p);
      const at = p as { at?: string; n?: number };
      return { name: p.name, value: typeof own === 'string' ? own : lookWordDefault(doc, at.at, at.n) ?? '' };
    });
    const colors = slots.flatMap((p) => {
      if (p.type !== 'var' || /font|serif/i.test(p.var)) return [];
      const now = propValue(overrides, p);
      const v = typeof now === 'string' ? now : lookDefault(doc, p.var);
      return v && /^(#[0-9a-f]{3,8}|rgba?\()/i.test(v) ? [{ name: p.name, var: p.var, value: v }] : [];
    });
    const set = (prop: string, v: string) => {
      const p = slots.find((x) => x.name === prop);
      if (!clip || !p) return;
      const next = withPropValue(overrides, p, v);
      void edit([{ op: 'fields', clip: clip.id, fields: { overrides: next?.length ? next : null } } as never], 'plugin.cut.covers.stepWords');
    };
    return { slots, words, colors, set };
  };
  const lookDoc = lookOfNow ? lookText(libraryLookPage(lookOfNow)) : null;
  const lookSlots = slotsOf(lookNow?.clip, lookDoc);
  const lookWords = lookSlots.slots.filter((p) => p.type === 'text');
  const lookColors = lookSlots.colors;
  const nowWords = Object.fromEntries(lookWords.flatMap((p) => { const v = propValue(lookNow!.clip.overrides as FilmOverride[] | undefined, p); return typeof v === 'string' ? [[p.name, v]] : []; }));

  /* ── what is picked: done to over the cover, changed on the right ── */
  const pickedLoc = held[0] ?? picked?.clipLoc ?? null;
  const pickedClip = clipAt(pickedLoc);
  const pickedKind = pickedClip ? kindOf(pickedClip.clip) : null;
  const pickedName = pickedClip ? layerName(pickedClip.clip) : null;
  /* a page of the library picked (a text template, a sticker): its words and colors on the right, as a template's, read
     from its own page (a text template added could only be taken away) */
  const layerPage = pickedClip && (pickedKind === 'other' || pickedKind === 'sticker') && propsOf(pickedClip.clip).length ? folderUrl(pickedClip.clip.src) : null;
  const [, pageRead] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { if (layerPage && !lookText(layerPage)) void readLookPage(layerPage).then(() => pageRead()); }, [layerPage]);
  const layerSlots = slotsOf(layerPage ? pickedClip?.clip : undefined, layerPage ? lookText(layerPage) : null);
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
    if (e.defaultPrevented || document.querySelector('[data-cover-large]') || (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)))) return;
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
  const rootNow = React.useRef<string | null>(null);
  rootNow.current = root;
  const handle = React.useMemo((): CoverEditorHandle => ({ settled: () => settledNow.current(), escape: () => escapeNow.current(), root: () => rootNow.current }), []);
  editorRef.current = handle;
  React.useEffect(() => () => { if (editorRef.current === handle) editorRef.current = null; }, [editorRef, handle]);

  /* ── the platforms' preview: the cover as it is drawn now, in each platform's place for it (cover/CoverPlatform);
     the canvas kept as it is under it, so nothing is loaded again on the way back ── */
  React.useEffect(() => { if (platform) { unpick(); setCrop(null); } }, [platform]); // eslint-disable-line react-hooks/exhaustive-deps

  const thumbOf = (path: string) => `/api/projects/${encodeURIComponent(projectId)}/media?what=poster&path=${encodeURIComponent(path)}`;

  const frameAt = live ?? taking ?? frameMoment(pictureNow?.clip.src);
  const canCrop = pictureNow != null && !/^color-/.test(pictureNow.clip.src);
  const sizeHint = useSizeHint();
  const otherSizes = (size: Stage) => (list?.covers ?? []).some((c) => c.folder !== here && c.stage.w === size.w && c.stage.h === size.h);
  const sizeSection = (
    <Section title={t('plugin.cut.covers.sizeSection')} data="size">
      <CoverSizeField size={stage} taken={otherSizes} disabled={working.includes('size')} onSize={resize} />
    </Section>
  );
  const replace: CoverReplace = { onLocal: local, onColor: color, made: list?.made ?? [], thumbOf, onUse: use };
  /* the cover large as its export draws it, once what it has is written */
  const [large, setLarge] = React.useState(false);
  const drawLarge = async () => {
    await settledNow.current();
    return (await coversApi.still(projectId, here)).url;
  };
  const pictureSection = (
    <CoverPictureSection stage={stage} view={pictureView} crop={canCrop} working={working} disabled={!film.film} replace={replace}
      exporting={exporting} onCrop={startCrop} onLarge={() => setLarge(true)} onExport={onExport} />
  );
  const adjustSection = pictureNow && !/^color-/.test(pictureNow.clip.src) ? (
    <CoverMoreSection fit={pictureFit} backdrop={backdropOf(pictureNow.clip.style) ?? '#000000'} drawable={pictureFile() != null} working={working} look={lookOfPicture}
      onFill={() => placePicture('fill')} onFit={() => placePicture('fit')} onBackdrop={(c) => placePicture('fit', c)}
      onCutout={() => job('cutout', cutSubject, { alone: true })} onLook={setPictureLook} />
  ) : null;
  const lookSection = lookNow ? (
    <CoverLookSection name={lookName(lookIdOf(lookNow.clip.src) ?? '')}
      words={lookSlots.words} colors={lookColors} onWord={lookSlots.set} onColor={lookSlots.set} onChange={() => onTab('look')} onRemove={noLook} />
  ) : null;
  /* what the right column shows: the layer picked (its kind over its name, a way back to the whole cover), or the cover */
  const kindTitle = pickedKind === 'words' ? t('plugin.cut.covers.tab_text') : pickedKind === 'picture' ? t('plugin.cut.covers.picture')
    : pickedKind === 'look' ? t('plugin.cut.covers.tab_look') : pickedKind === 'subject' ? t('plugin.cut.covers.subject')
      : pickedKind === 'sticker' ? t('plugin.cut.covers.tab_sticker')
        : pickedClip && libraryItemOf(pickedClip.clip.src)?.cat === 'text' ? t('plugin.cut.covers.text_templates') : t('plugin.cut.covers.layer');
  const editPanel = pickedKind === 'words' && wordsHost ? (
    <div data-cover-text-panel="" className={`${workspace.skin} -mx-4`}><TextInspector key={pickedLoc} host={wordsHost} boxH={pickedClip?.clip.box?.h} motion={false} commit={commitWords} /></div>
  ) : pickedKind === 'picture' ? <>{pictureSection}{adjustSection}</>
    : pickedKind === 'look' ? lookSection
      : pickedKind && pickedName ? (
        <CoverLayerPanel title={kindTitle} name={pickedName} words={layerSlots.words} colors={layerSlots.colors} onSlot={layerSlots.set} onRemove={removePicked} />
      ) : <>{sizeSection}{pictureSection}{adjustSection}{lookSection}</>;

  return (
    <div ref={whole} className="flex min-h-0 flex-1">
      <CoverAdd title={t('plugin.cut.covers.designTitle')} caption={filmTitle}
        tab={tab} onTab={onTab} line={line} onLine={onLine} looks={list?.looks ?? null} lookNow={lookNow ? lookIdOf(lookNow.clip.src) : null}
        stage={stage} working={working} disabled={!film.film} textStyles={textStyles} textTemplates={textTemplates} stickers={stickers}
        packs={library?.packs ?? []} restyle={pickedKind === 'words'}
        onLook={applyLook} onNoLook={noLook} onWords={(kind) => addThing(null, kind)} onThing={(item) => addThing(item)} />
      <Workspace area={area} top={<>{sizes}<span className="min-w-0 flex-1" />{mode}</>} under={platform ? null : (
        <CoverStrip lengthMs={outer.ms} at={frameAt} shots={outer.shots} aspect={outer.stage.w / outer.stage.h} frameAt={outer.frameAt}
          disabled={!film.film} onPress={press} onMove={showAt} onRelease={release}
          history={{ canUndo: !!film.film && !crop && film.canUndo, canRedo: !!film.film && !crop && film.canRedo, onUndo: () => { film.undo(); changed(); }, onRedo: () => { film.redo(); changed(); } }} />
      )}>
        <Fitted stage={stage} hidden={platform || crop != null}>
          {loaded ? (
            <Preview ref={preview} folder={loaded.folder.endsWith('/') ? loaded.folder : `${loaded.folder}/`} stage={stage} fill time={() => 0} onKey={(e) => keys.current(e)}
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
          {!drawn || working.includes('picture') || working.includes('make') || working.includes('crop') ? <Working /> : null}
        </Fitted>
        {crop && !platform ? (
          <CoverCropView stage={stage} img={crop.img} url={crop.url} rect={crop.rect} onRect={setCropRect} onDone={cropDone} busy={finishing || live != null || taking != null}
            onReset={() => setCrop((c) => (c ? { ...c, rect: c.fill } : c))} onCancel={() => setCrop(null)} />
        ) : null}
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
      </Workspace>
      <CoverSide title={pickedKind ? kindTitle : coverSizeText(stage)} caption={pickedKind ? pickedName ?? '' : sizeHint(stage)}
        back={pickedKind ? { label: t('plugin.cut.covers.sideBack'), onBack: unpick } : null}
        onClose={onCancel} closeLabel={t('plugin.cut.covers.cancel')} foot={<CoverFooter busy={finishing} ready onCancel={onCancel} onDone={onDone} />}>
        {editPanel}
      </CoverSide>
      {live != null && liveRect && lookOfNow ? (
        <LiveLook rect={liveRect} stage={stage} page={libraryLookPage(lookOfNow)} slots={lookOfNow.props} words={nowWords}
          colors={Object.fromEntries(lookColors.map((c) => [c.var, c.value]))} />
      ) : null}
      {large ? <CoverLarge stage={stage} draw={drawLarge} exporting={exporting} onExport={onExport} onClose={() => setLarge(false)} /> : null}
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
 * The cover's box: as large as the room allows in the cover's own shape, whole px at one scale (so the picture in it,
 * Preview `fill`, reaches its edges). Hidden (the platforms' preview over it), it keeps its room, so nothing in it is
 * loaded again. `onWidth`: how wide it is drawn (the bar under it is as wide).
 */
function Fitted({ stage, hidden = false, onWidth, children }: {
  stage: Stage; hidden?: boolean; onWidth?: (w: number) => void; children: React.ReactNode;
}) {
  const room = React.useRef<HTMLDivElement>(null);
  const [box, setBox] = React.useState<Rect>({ left: 0, top: 0, width: 0, height: 0 });
  React.useLayoutEffect(() => {
    const el = room.current;
    if (!el) return undefined;
    const fit = () => {
      const next = fittedCover(el.getBoundingClientRect(), { w: stage.w, h: stage.h });
      if (!next.width || !next.height) return;
      setBox((had) => had.width === next.width && had.height === next.height && had.left === next.left && had.top === next.top ? had : next);
    };
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    /* The dialog can move without resizing the room, as it rises or once it reaches its maximum size. */
    const dialog = el.closest('[role="dialog"]');
    const onRise = (event: Event) => { if (event.target === dialog) fit(); };
    dialog?.addEventListener('animationend', onRise);
    window.addEventListener('resize', fit);
    return () => {
      seen.disconnect();
      dialog?.removeEventListener('animationend', onRise);
      window.removeEventListener('resize', fit);
    };
  }, [stage.w, stage.h]);
  React.useEffect(() => { if (box.width > 0) onWidth?.(box.width); }, [box.width, onWidth]);
  return (
    <div ref={room} className={`absolute inset-x-12 bottom-16 top-16 ${hidden ? 'invisible' : ''}`}>
      {/* nothing drawn past the cover's edge: a picture larger than it (a film of another shape, filling it) picked had its
          outline run on over the stage (River, 2026-12-09, the two lines past the cover) */}
      <div data-cover-canvas="" className="absolute shadow-[0_10px_34px_rgb(0_0_0/.16),0_0_0_0.5px_var(--border)] dark:shadow-[0_18px_50px_rgb(0_0_0/.5),0_0_0_0.5px_rgb(255_255_255/.08)]" style={box}>
        <div className="relative h-full w-full [clip-path:inset(0)]">{box.width > 0 ? children : null}</div>
      </div>
    </div>
  );
}

/** The color behind a picture shown whole (its `background-color`), or undefined. */
function backdropOf(style: string | undefined): string | undefined {
  return /(?:^|;)\s*background(?:-color)?:\s*([^;]+)/.exec(style ?? '')?.[1]?.trim();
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
