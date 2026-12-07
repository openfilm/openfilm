// @ts-check
/**
 * What draws a film, for a plugin that looks at or renders one (its own look, a 3D stage's frames), as the film
 * library gives it (index.mjs `drawing()`, loaded when asked: the browser comes with it).
 *
 *   open(target, o)            a film or a page opened in the browser films are drawn in, to draw its frames (shared.mjs)
 *   serve(root, o)             a folder served as the film's host serves it, its pages given the film's clock (host.mjs)
 *   FilmPage, FrameError       a film's page as the host drives it, and what it throws when a frame cannot be drawn
 *   render(args, opts)         a film rendered to a video, as `openfilm film render` renders one (render.mjs)
 *   lookProject(words), lookArgs(args, o), runLook(look, o)   a plugin's look run as the convention says
 *                              (`openfilm <plugin> look …`, plugin-look.mjs): the project it works on, what was asked,
 *                              its findings printed
 *   parseTarget(words)         a film and its moments, as `look` reads its words
 */
export { open, parseTarget } from './shared.mjs';
export { FilmPage, FrameError, serve } from './host.mjs';
export { render } from './render.mjs';
export { lookArgs, lookProject, runLook } from './plugin-look.mjs';

/** @typedef {import('./plugin-look.mjs').LookArgs} LookArgs   what a plugin's look was asked */
