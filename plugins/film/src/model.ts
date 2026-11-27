/**
 * The film's model, the part of `openfilm/film` (index.ts) that needs no page: what reads, writes, times, lays out and
 * edits a film, and names its things. Node loads it as it is (the tests, by the openfilm package's `./film`, studio/ui/film.ts), and so does a
 * worker, which has no import map and bundles what it uses; the page's `openfilm/film` is index.ts, which adds what
 * draws and plays the film and what asks Studio for it.
 *
 *   the film           film.html read and written (plugins/film/lib/film-doc.mjs), its clips, tracks and stage (lib/film), what its
 *                      clips are and hold (film-shape, clip-streams), compound clips, a track's layout
 *   its time           timecode and frames, the speeds it plays at
 *   how a clip looks   its look (crop, fade, shadow, stroke, adjustments), its grade, a text's look, its motion and
 *                      effects (plugins/film/lib/clip-motion.mjs), the library's presets on it, the transitions between clips
 *   the picture        the stage's elements, the film's frame (its ratio and what fills it), the viewer's zoom
 *   subtitles          WebVTT read and written (src/captions.mjs), its cues edited, their look, the subtitle languages
 *   the timeline       the film laid out as tracks and blocks, and the edits planned on it: moved, trimmed, cut, copied
 *                      and pasted, an asset dropped in
 *   export settings    the codecs, sizes and estimates an export is asked with
 *   versions           how two films differ by clip (plugins/film/lib/film-diff.mjs: what a merge, an undo and a version's summary
 *                      go by)
 *
 * Where two of these name one thing alike, the name says whose it is: a clip's speed is SPEED_MAX (film-doc's) and the
 * player's PLAYBACK_SPEED_MAX; the timeline's zoom is ZOOM_MIN and the viewer's VIEWER_ZOOM_MIN; a clip's kind on the
 * timeline is FilmClipKind and by its source FilmSrcKind; a subtitle track as film.html declares it is
 * FilmCaptionTrack.
 *
 * What the chat names of a film (its references), the timeline's keys and the film's links are the editor's
 * (`openfilm/studio`).
 */

/* the film */
export * from '../lib/film-doc.mjs';
export * from './lib/film.ts';
export * from './lib/film-shape.ts';
export * from './lib/clip-streams.ts';
export { PARTS, compoundFolder, compoundOf, dissolvedOf, srcInto, srcOutOf } from '../server/compound.mjs';
export { plainTrack } from '../server/track-layout.mjs';
export type { FilmClipKind } from './lib/film.ts';
export type { FilmCaptions as FilmCaptionTrack } from '../lib/film-doc.mjs';

/* its time */
export * from './lib/timecode.ts';
export {
  PLAYBACK_SPEEDS, SPEED_MAX as PLAYBACK_SPEED_MAX, SPEED_MIN as PLAYBACK_SPEED_MIN, speedStep, speedText,
} from './lib/playback-speed.ts';

/* how a clip looks */
export * from './lib/clip-look.ts';
export * from './lib/grade.ts';
export * from './lib/text-look.ts';
export * from '../lib/clip-motion.mjs';
export * from './lib/clip-presets.ts';
export type { Preset, PresetSlot } from './lib/clip-presets.ts';
export * from './lib/transitions.ts';

/* the picture */
export * from './lib/stage-types.ts';
export * from './lib/film-frame.ts';
export * from './lib/viewer-zoom.ts';
export { ZOOM_MIN as VIEWER_ZOOM_MIN } from './lib/viewer-zoom.ts';

/* subtitles */
export * from 'openfilm/kernel/captions';
export * from './lib/caption-edits.ts';
export * from './lib/caption-look.ts';
export { FILM_SUBTITLE_LANGUAGES, FILM_SUBTITLE_LOOKS } from 'openfilm/kernel/server/film-subtitle';

/* the timeline */
export * from './lib/timeline-layout.ts';
export * from './lib/timeline-edit.ts';
export * from './lib/timeline-drag.ts';
export * from './lib/timeline-clipboard.ts';
export * from './lib/asset-timeline.ts';
export { ZOOM_MIN } from './lib/timeline-layout.ts';

/* export settings */
export * from './lib/export-spec.ts';

/* the film's edits as ops (plugins/film/server/ops.mjs, as the server applies them; FilmValue the film they make) */
export { EditError, applyOps } from '../server/ops.mjs';
export type { FilmValue } from '../server/ops.mjs';
/* a clip's video effects (src/vision-config.mjs): its subject cut out, a face made up, as the picture is analysed */
export * from 'openfilm/kernel/vision-config';

/* versions: how two films differ, by clip, as a merge, an undo and a version's summary tell it (unitsOf: a film's
   clips and settings each as a unit; alike: one unit the same in two) */
export { alike, clipsById, filmDiff, unitsOf } from '../lib/film-diff.mjs';
