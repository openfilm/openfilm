/**
 * `openfilm/film`: the film library's page side (plugins/film), what a workbench that shows or changes a film builds on
 * instead of making its own. The edit, Screening, Motion and Color use the same; a plugin of anyone's that requires the
 * film library imports it by this name (the page's import map), as it imports `openfilm/studio`.
 *
 * Its model (model.ts) needs no page: the film read and written, its time, how its clips look, its picture, its
 * subtitles, its timeline and the edits planned on it, export settings, its things as the chat names them, how two
 * films differ. Node and a worker get that alone by the same name (the package's `./film`). Here it adds what draws and
 * plays the film (Preview, a frame of it drawn as it plays; Player, its clock and sound; the player's controls and its
 * settings) and what asks Studio for it (export jobs, covers, the film's subtitles made from its speech).
 *
 * Reading and writing film.html are `openfilm/studio`'s `project(id).film` (`read`, `write`).
 */
import { api, type Film as FilmOfApi, type MotionBlur as FilmMotionBlur, type Op as FilmOp, type Project as FilmProject, type ProjectSettings as FilmProjectSettings } from '@/api';
import { pluginApi } from '@/lib/plugin-api';
export * from './model';

/* played */
export * from '@/editor/player';
export * from '@/editor/Preview';
export { useSettledProblem } from '@/editor/use-settled-problem';
export * from '@/lib/preview-prefs';
/* the player's controls, as the edit's and Screening's: play and pause, the sound's level, full screen, speed */
export { FullscreenButton, mediaButton, SpeedFace } from '@/components/player-controls/MediaButtons';
export {
  Icon, PATH_PAUSE, PATH_PLAY, PlayerControlsBar, VolumeControl, type PlayerControlsBarProps,
} from '@/components/player-controls/controls-bar';

/* asked of Studio: export jobs, covers, the film's subtitles */
export * from '@/lib/export-jobs';
export * from '@/lib/covers';
export * from '@/lib/subtitles';
/* Studio's subtitles answer; a subtitle track as film.html declares it is FilmCaptionTrack */
export type { FilmCaptions } from '@/lib/subtitles';

/*
 * The film's routes in Studio, as a workbench that changes a film asks them (each takes the project's id first): the
 * film read (`film`) and changed by ops (`edit`), one started where there is none (`startFilm`); a page clip's file
 * read and written (`readPage`, `writePage`); a part of the film kept as a film of its own and opened (`writePartFilm`,
 * `readPartFilm`, `openPartFilm`); a clip brought from another project (`bringClip`); sound measured (`loudness`,
 * `mixLoudness`); files the film names that are gone (`missingMedia`); its cover (`setCover`); its markers; a still made
 * from a clip (`freezeFrame`); its settings (frame rate, tracks' names and heights, motion blur).
 */
/* the film library's own routes (plugins/film/server.mjs, under `/api/plugins/film/`) */
const film = pluginApi('film');
const p = (id: string) => `projects/${encodeURIComponent(id)}`;
export const filmApi = {
  film: api.film,
  /** the film changed by ops from the revision `base` (`undo`: the edit puts back an earlier one: Studio keeps the
      person's edits over an agent's writes until then) */
  edit: (id: string, base: string | null, ops: FilmOp[], undo = false) =>
    film.post<{ text: string; rev: string; value: FilmOfApi; doc: FilmOfApi; rebased: boolean }>(`${p(id)}/edit`, { base, ops, ...(undo ? { undo: true } : {}) }),
  /** the film started as it is, empty, in a project with no film yet: film.html written (nothing done to one with a film) */
  startFilm: (id: string) => film.post<{ rev: string }>(`${p(id)}/film`),
  readPage: api.readPage, writePage: api.writePage,
  /** a compound clip's film written in a folder of its own under parts/: that folder */
  writePartFilm: (id: string, name: string, part: FilmOfApi) => film.post<{ folder: string }>(`${p(id)}/films`, { name, film: part }),
  /** a compound clip's film, as it says */
  readPartFilm: (id: string, folder: string) => film.get<{ film: FilmOfApi }>(`${p(id)}/films?folder=${encodeURIComponent(folder)}`),
  /** a compound clip's film opened to edit: a project of its own, served from this one's folder */
  openPartFilm: (id: string, folder: string) => film.post<{ project: FilmProject }>(`${p(id)}/films/open`, { folder }),
  bringClip: api.bringClip, loudness: api.loudness, mixLoudness: api.mixLoudness,
  missingMedia: api.missingMedia, setCover: api.setCover,
  /** its markers (`.film/markers.json`, the edit's lib/markers): the whole list, read and written */
  markers: (id: string) => film.get<{ markers: unknown }>(`${p(id)}/markers`).then((r) => r.markers),
  putMarkers: (id: string, markers: unknown[]) => film.put<{ markers: unknown }>(`${p(id)}/markers`, { markers }).then((r) => r.markers),
  freezeFrame: api.freezeFrame,
  /** the editor's settings of the film (`.film/settings.json`): its frame rate, its tracks' names and heights, motion blur */
  settings: (id: string) => film.get<{ settings: FilmProjectSettings }>(`${p(id)}/settings`).then((r) => r.settings),
  /** change some of them (null takes one away); answers them all as kept */
  patchSettings: (id: string, patch: { fps?: number | null; trackNames?: FilmProjectSettings['trackNames'] | null; trackHeights?: FilmProjectSettings['trackHeights'] | null; motionBlur?: FilmMotionBlur | null }) =>
    film.patch<{ settings: FilmProjectSettings }>(`${p(id)}/settings`, patch).then((r) => r.settings),
};
/* what they answer with and are asked: the film as Studio reads it, its clips and ops, a project's settings */
export type { Clip, Film, MotionBlur, Op, ProjectFilm, ProjectSettings, PropValue, SavedGroupClip } from '@/api';


/*
 * The library's things on the timeline (lib/library): the cuts a thing goes on and a track cut for it (`cutsOf`,
 * `cutTrack`, `onCut`), a clip that is one of them (`isLibraryClip`, `isTextClip`, `isLibrarySticker`,
 * `isLibraryEffect`, `isFilterLayer`, `fromLibrary`), its box on the picture (`libraryBox`), a group of them placed
 * (`placedGroup`), a look of it written into a clip's style (`withLibraryLook`), a component's variables (`withRootVars`).
 */
export {
  cutTrack, cutsOf, fromLibrary, isFilterLayer, isLibraryClip, isLibraryEffect, isLibrarySticker, isTextClip, libraryBox, onCut, placedGroup,
  withLook as withLibraryLook, withRootVars,
} from '@/lib/library';
/*
 * The library drawer's film panes, which the edit fills: the film's captions (`CaptionsPane`: made from speech,
 * translated, styled) and their looks (`CaptionPresets`), its covers (`CoversPane`), a transition shown on a picture, a
 * text style's sample.
 */
export { CaptionsPane, type CaptionsActions, type CaptionsMake, type CaptionsSource } from '@/components/library/CaptionsPane';
export { CaptionPresets, SavedLookTiles, captionLookVars, useSavedLooks } from '@/components/CaptionPresets';
export { CoversPane, type CoversActions } from '@/components/library/CoversPane';
export { TransitionOnPicture } from '@/components/library/OnPicture';
export { TextStyleSample } from '@/components/library/TextStyleSample';
