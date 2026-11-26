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
