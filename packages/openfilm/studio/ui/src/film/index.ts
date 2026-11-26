/**
 * `openfilm/film`: the film library's page side (plugins/film), what a workbench that shows or changes a film builds on
 * instead of making its own: the film played (`Preview`, a frame of it drawn as it plays, and `Player`, its clock and
 * sound), what a film's clips are (`filmClipKind`, `ClipSpan`), and its things as references for the app's chat (a
 * moment, a part of the picture, a range, a clip…, lib/own-references), and how two films differ by clip (filmDiff,
 * src/film-diff.mjs: what a merge, an undo and a version's summary go by). The edit, Screening, Motion and Color use the
 * same; a plugin of anyone's that requires the film library imports it by this name (the page's import map), as it
 * imports `openfilm/studio`.
 *
 * Reading and writing film.html are `openfilm/studio`'s `project(id).film` (`read`, `write`).
 */
export { Player } from '@/editor/player';
export { Preview, type FilmInfo, type PreviewHandle } from '@/editor/Preview';
export { filmClipKind } from '@/lib/film';
export type { ClipSpan } from '@/lib/film-shape';
export {
  clipFrameUrl, clipRef, fileRef, layerRef, markRange, momentRef, orderedRange, rangeClipIds, rangeLabel, rangeRef, regionBox, regionClipIds,
  regionRef, regionTexts, REGION_MIN_PX, stillUrl, subtitleRef, trackRef, type ClipFrameSource, type FilmRange,
} from '@/lib/studio-refs';
export { filmRefOfLink, referenceOf } from '@/lib/own-references';
/* the film's links: film.html, and the command a link to it stands for */
export { FILM, filmCommandOf } from '@/lib/links';
/* the film's player controls, as the edit's and Screening's: play and pause, the sound's level, full screen, speed */
export { FullscreenButton, mediaButton, SpeedFace } from '@/components/player-controls/MediaButtons';
export { Icon, PATH_PAUSE, PATH_PLAY, VolumeControl } from '@/components/player-controls/controls-bar';
export { PLAYBACK_SPEEDS } from '@/lib/playback-speed';
/* how two films differ, by clip, as a merge, an undo and a version's summary tell it */
export { clipsById, filmDiff } from '../../../../src/film-diff.mjs';
