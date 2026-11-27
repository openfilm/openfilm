/**
 * `openfilm/studio` as Node loads it (the package's `./studio`): the part of Studio's page interface (index.ts) that needs
 * no page, so a plugin's code that Node runs in its tests imports Studio by the same name as on the page. The page's
 * `openfilm/studio` (its import map) is index.ts, which gives all of it. Studio's server is `openfilm/server`.
 *
 *   media     a project's media fetched one at a time, as the page reads it (`mediaFetch`, `mediaImage`)
 *   names     the one rule for names and uids (`isName`, `isUid`; src/plugin-rules.mjs)
 */
export { mediaFetch, mediaImage } from '../lib/media-queue.ts';
export { isName, isUid } from '../../../../src/plugin-rules.mjs';
