// @ts-check
/**
 * ElevenLabs, as the plugin host runs a service: its `service` export (studio/server/service-programs.mjs), given a door
 * and never the key. OpenFilm's cloud runs elevenlabs.mjs itself, with its own keys.
 */
export { default as service } from './elevenlabs.mjs';
