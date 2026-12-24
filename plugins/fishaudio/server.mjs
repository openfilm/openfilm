// @ts-check
/**
 * Fish Audio, as the plugin host runs a service: its `service` export (studio/server/service-programs.mjs), given a
 * door and never the key. OpenFilm's cloud does not offer it.
 */
export { default as service } from './fishaudio.mjs';
