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
export {
  CoverFilmError, coverFolder, coverFrame, coverLook, coverLooks, coverPicture, discardCover, drawCovers, listCovers, mainCover, madeCoverPictures,
  makeCover, restoreCover, setMainCover,
} from '../studio/server/covers.mjs';
