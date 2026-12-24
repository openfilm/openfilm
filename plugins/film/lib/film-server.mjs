// @ts-check
/**
 * The film library's server pieces that draw with a browser (its server/ modules),
 * for the film library's server code (plugins/film/server.mjs), which runs in Studio's process where the browser is
 * there anyway. film-core.mjs, which a command reads too, loads no browser, so they are not in it.
 *
 *   its poster         drawn ahead as a project opens, so its card in the projects list has a picture
 *                      (plugins/film/server/pageframes.mjs warmFilmPoster)
 *   its covers         each a film of one frame under covers/: listed, made from a moment of the film, a picture, a
 *                      color, a look or another cover, given another, made the film's own, put back, discarded, drawn as
 *                      pictures (plugins/film/server/covers.mjs)
 */
export { warmFilmPoster } from '../server/pageframes.mjs';
/* what it serves of the projects on their origin beside their files (plugins/film/server/film-pages.mjs): the module of its
   page source, the film library's `pages` */
export const FILM_PAGES = new URL('../server/film-pages.mjs', import.meta.url).href;
/* its subtitles (the film's lines, their look, put in another language, written down from what is said), its caption
   tracks (each a WebVTT file) and the page under a dip to white: routes of their own, answered as they were */
export { captionRoutes, writeSubtitleStyle } from '../server/captions.mjs';
export { captionTrackRoutes } from '../server/caption-tracks.mjs';
export { transitionPageRoutes } from '../server/transition-pages.mjs';
/* renders of the stretches the preview played late (plugins/film/server/preview-cache.mjs) */
export { cancelPreviews, clearPreviews, ensurePreviews, knownLate, pausePreviews, retryPreviews } from '../server/preview-cache.mjs';
export { FILM_PAGE, PageFactsError, PageFrameError, closePageFrames, compoundSound, filmFirstFrame, filmPoster, pageFacts, pageFrame } from '../server/pageframes.mjs';
/* its exports (plugins/film/server/exports.mjs): the queue, what this machine can encode, the project's sizes */
export { ExportError, createExports, draftApps, exportCapabilities, projectSizes } from '../server/exports.mjs';
/* the film shared with the Community: what each part of it holds, and sharing it (studio/server/community-share.mjs) */
export { currentRender, exportedVideos, filmShareable, prepareFilmPlayback, putRender, renderClash, renderLength, sameAsListed, sharedFilmOf, startFilmEdit, startFilmShare } from '../server/community-film.mjs';
/* how loud its sound is as mixed, and a compound clip's sound as one wave (studio/server/derived.mjs) */
export { mixLoudness, mixedWaveform, probe } from 'openfilm/kernel/server/derived';
/* the film's clips in Saved: saved with what they need, their @keyframes fitted as they are taken, a clip of another
   project brought in with the files it needs (studio/server/saved-clips.mjs) */
export { SavedError } from 'openfilm/kernel/server/saved';
export { bringClip, clipFiles, fitTaken, saveClip, saveGroup } from '../server/saved-clips.mjs';
/* a film begun from a template of the library, the person's pictures in its places (plugins/film/server/template-film.mjs) */
export { beginTemplateFilm } from '../server/template-film.mjs';
/* a page clip's look as the person changed it (plugins/film/server/film.mjs) */
export { filmStageOf, pageClipLook } from '../server/film.mjs';
export { compoundFolder, nestedFilmSrc } from '../server/compound.mjs';
export {
  CoverFilmError, clearMainCover, coverFolder, coverFrame, coverLook, coverLooks, coverPeek, coverPicture, discardCover, drawCover, drawCovers, healCover, listCovers, mainCover, mainCoverPicture, madeCoverPictures,
  makeCover, restoreCover, setMainCover, sharpenCovers, warmCovers,
} from '../server/covers.mjs';
