/**
 * `@openfilm/film/page`: the film library's page side (plugins/film/src), what a workbench that shows or changes a film
 * builds on instead of making its own. Cut, Screening, Motion and Color use the same; a plugin of anyone's that requires
 * the film library imports it by this name (the page's import map), as it imports `openfilm/studio`. It reaches the
 * editor only by `openfilm/studio/base` (and types of `openfilm/studio`), and the editor reaches it only by this name.
 *
 * Its model (model.ts) needs no page: the film read and written, its time, how its clips look, its picture, its
 * subtitles, its timeline and the edits planned on it, export settings, its things as the chat names them, how two
 * films differ. Node and a worker get that alone by the same name (the package's `./film`). Here it adds what draws and
 * plays the film (Preview, a frame of it drawn as it plays; Player, its clock and sound; the player's controls and its
 * settings) and what asks Studio for it (export jobs, covers, the film's subtitles made from its speech).
 *
 * Reading and writing film.html are `openfilm/studio`'s `project(id).film` (`read`, `write`).
 */
import { keepsakeScope, offerKeepsakes, watchKeepsakeScope } from 'openfilm/studio';
import { privateScreening } from './lib/festival-screening.ts';
import { listenForKeepsakes } from './lib/keepsake-live.ts';
export { filmProgress, receipt as filmReceipt, finishedJobs } from './lib/keepsake-live.ts';
import React from 'react';
import { pluginApi, projectCalls } from 'openfilm/studio/base';
import { addPluginWords, lookup, projectEvents, provideParts, type Parts, type ProjectRecord as FilmProject } from 'openfilm/studio';
import type { Film as FilmOfApi, MotionBlur as FilmMotionBlur, Op as FilmOp, ProjectFilm, ProjectSettings as FilmProjectSettings } from './lib/records.ts';
import { VersionPreview } from './history/VersionPreview.tsx';
import { CaptionsPane, type CaptionsActions, type CaptionsSource } from './library/CaptionsPane.tsx';
import { CoversPane, type CoversActions, type CoversLine } from './library/CoversPane.tsx';
import { TextStyleSample } from './library/TextStyleSample.tsx';
import { TransitionOnPicture } from './library/OnPicture.tsx';
import { FilmDeveloperSettings, FilmSettings } from './player/settings-rows.tsx';
import { gradeFilter, type Grade } from './lib/grade.ts';
import { FILM } from './lib/film-links.ts';
import { readLastSubtitleStyle } from './lib/subtitles.ts';
import { filmThumb } from './lib/covers.ts';

/* the film library's own words (i18n/), said as `plugin.film.…` */
listenForKeepsakes({ scope: keepsakeScope, offer: offerKeepsakes, watch: watchKeepsakeScope });
addPluginWords('film', import.meta.glob('../i18n/*.json', { eager: true, import: 'default' }));
export * from './model';
export { localLimits, localSteps, localValue, pickedHue, readLocalColor } from '../lib/local-color.mjs';

/* played */
export * from './player/player';
export * from './player/Preview';
export { useFilmProblem, useSettledProblem } from './player/use-settled-problem';
export * from './lib/preview-prefs';
export { changesPicture, colorFiles, isCoverPath } from './lib/picture-files';
export { useAgentWorking } from './lib/agent-working';
/* the film being changed: as the server last wrote it, with the person's edits, drawn before it is shown, and their steps */
export { emptyFilm, PRESENT_WITHIN_MS, useFilm, type FilmState, type Step } from './lib/use-film';
/* the project's timelines, as every editor of its page has them */
export { numberedTimeline, timelineLabel, useFilmTimelines, type FilmTimelines } from './lib/film-timelines';
/* its sound heard at the loudness it is exported at */
export { useDeliveryLoudness } from './lib/use-delivery-loudness';
/* its picture drawn again as the folder changes, and when the shell asks */
export { useFilmFiles, useReloadPicture } from './lib/use-film-picture';
/* the pictures of its clips along a strip, as they load */
export { useLoadedThumbs } from './lib/use-loaded-thumbs';
export { useThumbStrips } from './lib/use-thumb-strips';
export { stillHasSmallCopy, stillThumbUrl, useStillThumbs } from './lib/still-thumbs';
/* the player's controls, as the edit's and Screening's: play and pause, the sound's level, full screen, speed */
export { FullscreenButton, mediaButton, SpeedFace } from './controls/MediaButtons';
export {
  Icon, PATH_PAUSE, PATH_PLAY, PlayerControlsBar, VolumeControl, type PlayerControlsBarProps,
} from './controls/controls-bar';
export { FilmFullscreenBar, useFullscreenKeys } from './controls/FilmFullscreenBar';

/* asked of Studio: export jobs, covers, the film's subtitles */
export * from './lib/export-jobs';
export * from './lib/covers';
export * from './lib/subtitles';
export * from './lib/caption-tracks';
/* a line of words measured as its page draws it */
export * from './lib/text-box';
/* the thing of the library a clip is */
export * from './lib/library-clip';
/* Studio's subtitles answer; a subtitle track as film.html declares it is FilmCaptionTrack */
export type { FilmCaptions } from './lib/subtitles';

/*
 * The film's routes in Studio, as a workbench that changes a film asks them (each takes the project's id first): the
 * film read (`film`) and changed by ops (`edit`), one started where there is none (`startFilm`); a page clip's file
 * read and written (`readPage`, `writePage`); a part of the film kept as a film of its own and opened (`writePartFilm`,
 * `readPartFilm`, `openPartFilm`); a clip brought from another project (`bringClip`); sound measured (`loudness`,
 * `mixLoudness`); files the film names that are gone (`missingMedia`); its cover (`setCover`); its markers; a still made
 * from a clip (`freezeFrame`); its settings (frame rate, tracks' names and heights, motion blur).
 */
/* the film library's own routes (plugins/film/server.mjs, under `/api/plugins/film/`), and Studio's a film asks too
   (`projectCalls`): each read when called, not as the module loads, as the page loads the editor's modules and this one
   each by its name */
const film = () => pluginApi('film');
const p = (id: string) => `projects/${encodeURIComponent(id)}`;
export type CutoutKey = { frame: number; points: [number, number, 0 | 1][]; box?: [number, number, number, number] };
export type CutoutSpec = { src: string; from: number; to: number; fps: number; keys: CutoutKey[] };
export type EraseStroke = { frame: number; all?: boolean; keep: boolean; radius: number; points: [number, number][] };
export type CutoutResult = {
  token?: string; running?: boolean; error?: string; done?: number; total?: number; backend?: string;
  bytes?: number; received?: number; png?: string; id?: string; spec?: CutoutSpec;
  path?: string; phase?: 'analyze' | 'inpaint' | 'render';
};
export const filmApi = {
  cutout: (id: string, request: { action: 'start' | 'preview'; spec: CutoutSpec } |
    { action: 'erase'; id: string; spec: CutoutSpec; reference?: number; strokes?: EraseStroke[] } |
    { action: 'status' | 'cancel'; token: string } | { action: 'read'; id: string; frame?: number }) =>
    film().post<CutoutResult>(`${p(id)}/cutout`, request),
  film: (id: string, signal?: AbortSignal) => projectCalls.read(id, signal) as Promise<ProjectFilm>,
  /** the film changed by ops from the revision `base` (`undo`: the edit puts back an earlier one: Studio keeps the
      person's edits over an agent's writes until then); `view`: the revision of the film `base` named with these ops
      done, the one written unless the file had changed meanwhile (the next edit's base while that one is shown) */
  edit: (id: string, base: string | null, ops: FilmOp[], undo = false) =>
    film().post<{ text: string; rev: string; view?: string; value: FilmOfApi; doc: FilmOfApi; rebased: boolean }>(`${p(id)}/edit`, { base, ops, ...(undo ? { undo: true } : {}) }),
  /** the film started as it is, empty, in a project with no film yet: film.html written (nothing done to one with a film) */
  startFilm: (id: string) => film().post<{ rev: string }>(`${p(id)}/film`),
  /** put back the last version of this film.html that read whole (refused 404 when none is saved) */
  restoreLastGoodFilm: (id: string) => film().post<{ rev: string }>(`${p(id)}/film/restore-last-good`),
  get colorFileGroups() { return projectCalls.colorFileGroups; },
  get readPage() { return projectCalls.readPage; },
  get writePage() { return projectCalls.writePage; },
  /** a compound clip's film written in a folder of its own under parts/: that folder */
  writePartFilm: (id: string, name: string, part: FilmOfApi) => film().post<{ folder: string }>(`${p(id)}/films`, { name, film: part }),
  /** a compound clip's film, as it says */
  readPartFilm: (id: string, folder: string) => film().get<{ film: FilmOfApi }>(`${p(id)}/films?folder=${encodeURIComponent(folder)}`),
  /** a compound clip's film opened to edit: a project of its own, served from this one's folder */
  openPartFilm: (id: string, folder: string) => film().post<{ project: FilmProject }>(`${p(id)}/films/open`, { folder }),
  /** a clip of project `from` brought into this one with the files it needs (layers pasted from there): its src here */
  bringClip: (id: string, from: string, clip: Record<string, unknown> & { src: string }) =>
    film().post<{ clip: Record<string, unknown> & { src: string } }>(`${p(id)}/bring`, { from, clip }).then((r) => r.clip),
  get sceneCuts() { return projectCalls.sceneCuts; },
  get follow() { return projectCalls.follow; },
  get loudness() { return projectCalls.loudness; },
  /** how loud the film's sound is as mixed, before any loudness target or limiter: integrated LUFS (null: silent) and true peak */
  mixLoudness: (id: string, sounds: readonly unknown[], duration: number) =>
    film().post<{ lufs: number | null; peak: number | null }>(`${p(id)}/mix-loudness`, { sounds, duration }),
  get missingMedia() { return projectCalls.missingMedia; },
  /** the project's cover: a picture from this computer, a picture of the project, or the film at `ms` (the film's own route) */
  setCover: (id: string, from: { file: Blob } | { path: string } | { ms: number }) => ('ms' in from
    ? film().post<{ cover: number | null }>(`${p(id)}/cover/frame`, from).then((r) => r.cover)
    : projectCalls.setCover(id, from)),
  /** its markers (`.openfilm/markers.json`, the edit's lib/markers): the whole list, read and written; with `base`
      (the list `markers` was made from) only what changed is written, so markers another page wrote meanwhile stay */
  markers: (id: string) => film().get<{ markers: unknown }>(`${p(id)}/markers`).then((r) => r.markers),
  putMarkers: (id: string, markers: unknown[], base?: unknown[]) =>
    film().put<{ markers: unknown }>(`${p(id)}/markers`, { markers, ...(base ? { base } : {}) }).then((r) => r.markers),
  /** the markers as kept, each time any page writes them */
  markerChanges: (id: string, on: (markers: unknown) => void) => film().events(id, (data) => {
    if (typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'markers') on((data as { markers?: unknown }).markers);
  }),
  get freezeFrame() { return projectCalls.freezeFrame; },
  /** the editor's settings of the film (`.openfilm/settings.json`): its frame rate, its tracks' names and heights, motion blur */
  settings: (id: string) => film().get<{ settings: FilmProjectSettings }>(`${p(id)}/settings`).then((r) => r.settings),
  /** change some of them (null takes one away); answers them all as kept */
  patchSettings: (id: string, patch: { fps?: number | null; trackNames?: FilmProjectSettings['trackNames'] | null; trackHeights?: FilmProjectSettings['trackHeights'] | null; motionBlur?: FilmMotionBlur | null }) =>
    film().patch<{ settings: FilmProjectSettings }>(`${p(id)}/settings`, patch).then((r) => r.settings),
  /** the project's timelines (server/timelines.mjs), asked of it or of any of them: the main one first */
  timelines: (id: string) => film().get<{ timelines: FilmTimeline[] }>(`${p(id)}/timelines`).then((r) => r.timelines),
  /** a new timeline: blank (`from` null), or a copy of the one in folder `from` ('' the main one); the list, and the one made */
  newTimeline: (id: string, name: string, from: string | null) =>
    film().post<{ timelines: FilmTimeline[]; made: FilmTimeline | null }>(`${p(id)}/timelines`, { name, ...(from === null ? {} : { from }) }),
  /** Copy a timeline and its media to an independent timeline in a different project. */
  copyTimeline: (targetId: string, sourceId: string, folder: string, name: string) =>
    film().post<{ timelines: FilmTimeline[]; made: FilmTimeline | null }>(`${p(targetId)}/timelines/copy`, { sourceId, folder, name }),
  renameTimeline: (id: string, folder: string, name: string) =>
    film().patch<{ timelines: FilmTimeline[] }>(`${p(id)}/timelines`, { folder, name }).then((r) => r.timelines),
  orderTimelines: (id: string, order: string[]) => film().patch<{ timelines: FilmTimeline[] }>(`${p(id)}/timelines`, { order }).then((r) => r.timelines),
  /** to OpenFilm's recycle bin; the main one is never deleted */
  deleteTimeline: (id: string, folder: string) => film().delete<{ timelines: FilmTimeline[] }>(`${p(id)}/timelines?folder=${encodeURIComponent(folder)}`).then((r) => r.timelines),
  /** the one in `folder` made the main one: the two films swap places */
  /** `mainName`: what the main one is called while never named (the editor's "Timeline 01"), kept in its new folder */
  mainTimeline: (id: string, folder: string, mainName?: string) => film().post<{ timelines: FilmTimeline[] }>(`${p(id)}/timelines/main`, { folder, ...(mainName ? { mainName } : {}) }).then((r) => r.timelines),
};

/** One of a project's timelines: its folder ('' the main one, film.html), its name ('' the main one never named), the project it is opened as. */
export interface FilmTimeline { folder: string; name: string; main: boolean; id: string; nests: string[] }

/*
 * The library drawer's film panes, which Cut fills (each also the drawer's own, studio/parts `drawer.captions`,
 * `drawer.covers`): the film's captions (made from speech, translated, styled) and their looks, its covers, a
 * transition shown on a picture, a text style's sample.
 */
export { CaptionsPane, type CaptionsActions, type CaptionsMake, type CaptionsSource } from './library/CaptionsPane.tsx';
export { CoversPane, type CoversActions } from './library/CoversPane.tsx';
export { TransitionOnPicture } from './library/OnPicture.tsx';
export { TextStyleSample } from './library/TextStyleSample.tsx';
/* a thing of the Library put into a film: made ready for it (its files lent for a try, or taken) */
export { bring, NotBrought, tuneOf, type Bringing } from './library/hand-bring.ts';
/* that film held out to the Library beside it, what is tried on the picture */
export { useFilmHand, type FilmHandHere, type HandBench } from './library/use-film-hand.ts';
export { Tried } from './library/Tried.tsx';
/* one file looked at in the film's place: Cut's source viewer, and Screening's */
export { partMarked, SourcePreview, viewedFile, type SourceAction, type SourceMarks, type SourcePreviewProps, type SourceShown } from './library/SourcePreview.tsx';
/* its cover where it is played: the tile that opens the cover design, and the player lent to the design */
export { CoverTile, type FilmCoverTile } from './library/CoverTile.tsx';
export { liftedStyle, useFilmCover, type CoverFilm, type CoverLivePlace, type CoverPlayer, type FilmCoverBench } from './library/use-film-cover.ts';
export { ofTrial } from './lib/film-trying.ts';
export { VersionPreview } from './history/VersionPreview.tsx';

/** film.html as read: its text, its revision, its value (null: it does not read; `problems` say why). */
export interface FilmRead { text: string; rev: string; value: FilmOfApi | null; problems: readonly string[]; missing: boolean }

/** A project's film.html, read and written, for a plugin that changes a film without the edit open. */
export function filmOf(projectId: string): {
  read(): Promise<FilmRead>;
  /**
   * Write `ops`, made against revision `rev` (null: whichever is there). They are applied by clip id to the film as it
   * is, as the edit's are: a film that moved on meanwhile keeps what was written to it (`rebased`), and an op whose
   * clip is gone is refused (the promise rejects with why).
   */
  write(ops: readonly FilmOp[], rev: string | null): Promise<{ rev: string; value: FilmOfApi; rebased: boolean }>;
  /** Be told each time film.html changed, whoever wrote it (the person, an agent, a plugin); returns the way to stop. */
  subscribe(listener: () => void): () => void;
} {
  return {
    read: async () => {
      const read = await filmApi.film(projectId);
      return { text: read.text, rev: read.rev, value: read.value, problems: read.problems, missing: Boolean(read.filmMissing) };
    },
    write: async (ops, rev) => {
      const done = await film().post<{ rev: string; value: FilmOfApi; rebased: boolean }>(`${p(projectId)}/edit`, { base: rev, ops: [...ops] });
      return { rev: done.rev, value: done.value, rebased: done.rebased };
    },
    subscribe: (listener) => projectEvents(projectId, (event) => { if (event.type === 'followed' && !event.missing && (event.file == null || event.file === FILM)) listener(); }),
  };
}

/**
 * A project made a film of the Community (studio/parts `community.film`), by the film library's routes: what of it
 * would go, its render made (the export queue asked until it is done; a render stopped, by the queue or by its signal,
 * rejects with code `stopped`),
 * what the Community plays cut from it ahead, a moment of it drawn, and it shared.
 */
const communityFilm: Parts['community.film'] = {
  file: FILM,
  read: (projectId) => film().get(`${p(projectId)}/community`),
  repair: async (projectId, from, to) => { await film().post(`${p(projectId)}/community/repair`, { from, to }); },
  preview: (filmId, submission) => film().get<{ source: string | null }>(`community/preview?film=${encodeURIComponent(filmId)}&submission=${encodeURIComponent(submission)}`).then((r) => r.source),
  bound: (owner, name, all) => film().get<{ project: { id: string; name: string } | null }>(`community/bound?owner=${encodeURIComponent(owner)}&name=${encodeURIComponent(name)}${all ? '&all=1' : ''}`).then((r) => r.project),
  render: async (projectId, onProgress, signal) => {
    const made = await film().post<{ export?: { id: string } }>(`${p(projectId)}/community/render`);
    const id = made.export?.id;
    if (!id) throw new Error('Studio did not start the render.');
    const stopped = () => Object.assign(new Error('The render stopped.'), { code: 'stopped' });
    /* stopped by the person (its signal): the export taken off the queue, as the export queue's own cancel does, and
       its end waited for (the render it had is back by then) */
    const stop = () => { void film().delete(`${p(projectId)}/exports/${encodeURIComponent(id)}`).catch(() => {}); };
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
    try {
      for (;;) {
        await new Promise<void>((r) => {
          const wait = setTimeout(r, 800);
          signal?.addEventListener('abort', () => { clearTimeout(wait); r(); }, { once: true });
        });
        const queue = await film().get<{ exports: Array<{ id: string; status: string; progress: number; error?: string }> }>(`${p(projectId)}/exports?view=queue`);
        const job = queue.exports.find((x) => x.id === id);
        if (!job || job.status === 'cancelled') throw stopped();
        if (job.status === 'failed') throw job.error ? new Error(job.error) : stopped();
        if (job.status === 'done') return;
        if (!signal?.aborted) onProgress(job.progress ?? 0);
      }
    } finally { signal?.removeEventListener('abort', stop); }
  },
  /* an export of it made before as its render (never a video picked: River, 2026-12-10, a film's render is what
     OpenFilm exported of the project) */
  use: async (projectId, from) => { await film().post(`${p(projectId)}/community/render/use`, { export: from.export }); },
  /* a moment of it drawn as the strip a cover's moment is picked from in the editor draws it: a frame picked for its
     cover on the publish page, with or without its render */
  frame: (projectId, ms, w) => filmThumb(projectId, ms, Math.round(w)),
  same: (projectId, parts) => film().get<{ same: boolean }>(`${p(projectId)}/community/same?parts=${encodeURIComponent(parts.join(','))}`).then((r) => r.same),
  share: (projectId, request) => film().post(`${p(projectId)}/community/share`, request),
  edit: (request) => film().post('community/edit', request),
  /* its own parts: the edit, and the rest of the media (another's is called by its plugin's name) */
  label: (part) => (part === 'edit' || part === 'media'
    ? { title: lookup(`plugin.film.assetDrawer.shareFilmParts.${part}.title`), note: lookup(`plugin.film.assetDrawer.shareFilmParts.${part}.note`) }
    : undefined),
};

/**
 * The film library's page module activated (its `browser` module, ui.js, as the page opens while it is on): what it
 * fills of the editor (studio/parts): a version of the project played in its history, its groups of Settings,
 * the drawer's captions and covers panes, a text look's sample, a look's filter, a transition on a picture, the
 * subtitle look a new project starts with.
 */
export function activate({ plugin }: { plugin: string }): void {
  provideParts(plugin, {
    'history.preview': VersionPreview,
    'settings': FilmSettings,
    'settings.developer': FilmDeveloperSettings,
    'drawer.captions': ({ actions, source }) => React.createElement(CaptionsPane, { actions: actions as CaptionsActions, source: source as CaptionsSource }),
    'drawer.covers': ({ actions, category, line }) => React.createElement(CoversPane, { actions: actions as CoversActions, category, line: line as CoversLine }),
    'library.textSample': TextStyleSample as never,
    'library.lookFilter': (item) => (item.grade ? gradeFilter(item.id, item.grade as Grade) : undefined),
    'library.onPicture': TransitionOnPicture as never,
    'film.takeOff': async (projectId, clips) => {
      const film = filmOf(projectId);
      const there = new Set((await film.read()).value?.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
      const left = clips.filter((id) => there.has(id));
      if (left.length) await film.write(left.map((clip) => ({ op: 'remove' as const, clip })), null);
    },
    'project.create': () => { const subtitleStyle = readLastSubtitleStyle(); return subtitleStyle ? { subtitleStyle } : {}; },
    'festival.screening': privateScreening,
    'community.film': communityFilm,
  });
}
