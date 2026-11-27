// @ts-check
/**
 * `openfilm/film-server`: the film library's server pieces that still live in Studio's folder and draw with a browser,
 * for the film library's server code (plugins/film/server.mjs), which runs in Studio's process where the browser is
 * there anyway. `openfilm/film-core`, which a command imports too, loads no browser, so they are not in it.
 *
 *   its poster         drawn ahead as a project opens, so its card in the projects list has a picture
 *                      (studio/server/pageframes.mjs warmFilmPoster)
 *   its covers         each a film of one frame under covers/: listed, made from a moment of the film, a picture, a
 *                      color, a look or another cover, given another, made the film's own, put back, discarded, drawn as
 *                      pictures (studio/server/covers.mjs)
 */
export { warmFilmPoster } from '../studio/server/pageframes.mjs';
/* its subtitles (the film's lines, their look, put in another language, written down from what is said), its caption
   tracks (each a WebVTT file) and the page under a dip to white: routes of their own, answered as they were */
export { captionRoutes, writeSubtitleStyle } from '../studio/server/captions.mjs';
export { captionTrackRoutes } from '../studio/server/caption-tracks.mjs';
export { transitionPageRoutes } from '../studio/server/transition-pages.mjs';
/* renders of the stretches the preview played late (studio/server/preview-cache.mjs) */
export { cancelPreviews, clearPreviews, ensurePreviews, knownLate, pausePreviews, retryPreviews } from '../studio/server/preview-cache.mjs';
export { FILM_PAGE, PageFrameError, closePageFrames, compoundSound, filmPoster, pageFacts, pageFrame } from '../studio/server/pageframes.mjs';
/* its exports (studio/server/exports.mjs): the queue, what this machine can encode, the project's sizes */
export { ExportError, createExports, draftApps, exportCapabilities, projectSizes, renderDefaults } from '../studio/server/exports.mjs';
/* the film shared with the Community: what each part of it holds, and sharing it (studio/server/community-share.mjs) */
export { filmShareable, startFilmShare } from '../studio/server/community-film.mjs';
/* how loud its sound is as mixed, and a compound clip's sound as one wave (studio/server/derived.mjs) */
export { mixLoudness, mixedWaveform } from '../studio/server/derived.mjs';
/* the film's clips in Saved: saved with what they need, their @keyframes fitted as they are taken, a clip of another
   project brought in with the files it needs (studio/server/saved-clips.mjs) */
export { SavedError } from '../studio/server/saved.mjs';
export { bringClip, clipFiles, fitTaken, saveClip, saveGroup } from '../studio/server/saved-clips.mjs';
/* a page clip's look as the person changed it (studio/server/film.mjs) */
export { pageClipLook } from '../studio/server/film.mjs';
export { compoundFolder } from '../studio/server/compound.mjs';
export {
  CoverFilmError, coverFolder, coverFrame, coverLook, coverLooks, coverPicture, discardCover, drawCovers, listCovers, mainCover, madeCoverPictures,
  makeCover, restoreCover, setMainCover,
} from '../studio/server/covers.mjs';
