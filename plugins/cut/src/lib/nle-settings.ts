/**
 * The export center's kept settings, apart from the dialog so they can be tested without a DOM (as film-stage-hit.ts
 * is): what was chosen last time for each destination lives in this browser (`openfilm.exportCenter.v1`) and comes back
 * next time — including after a destination is renamed, which must not quietly reset what a person chose.
 */

/** The editing-program choices the export center offers: names are not translated; formats and help stay with their
 *  editor. The name is the label of the "For" choice and of the job: an app when one app opens the format, the format
 *  itself when several do. `unit: ''` for a format named by itself (OpenTimelineIO), so it does not read as two words. */
export const NLE_APPS = {
  premiere: { name: 'Premiere Pro', format: 'xml', unit: 'XML' },
  resolve: { name: 'DaVinci Resolve', format: 'xml', unit: 'XML' },
  finalcut: { name: 'Final Cut Pro', format: 'fcpxml', unit: 'XML' },
  otio: { name: 'OpenTimelineIO', format: 'otio', unit: '' },
} as const;

/** The label of a "For" choice and of its job. */
export const nleLabel = (app: keyof typeof NLE_APPS): string => [NLE_APPS[app].name, NLE_APPS[app].unit].filter(Boolean).join(' ');

/** What was chosen for which editing program, as kept (`Settings['nle']`), before this version reads it. */
export interface SavedNle {
  app?: unknown; media?: unknown; fps?: unknown; audio?: unknown; alphaDraft?: unknown; alphaXml?: unknown;
}

/** An editing destination this version offers, or the default when the saved name is one it no longer has. */
export const savedApp = (app: unknown): 'auto' | 'draft' | keyof typeof NLE_APPS => {
  if (app === 'auto' || app === 'draft') return app;
  /* saved state from before the choice was named for the format rather than for one app that reads it */
  if (app === 'kdenlive') return 'otio';
  return Object.hasOwn(NLE_APPS, String(app)) ? app as keyof typeof NLE_APPS : 'auto';
};

/**
 * The saved `nle` choice as this version reads it: the defaults under what is still understood, and an older name for a
 * destination turned into the one that replaced it. `footage` and `subtitles`, which older versions kept here, are left
 * to the caller to drop.
 */
export function readSavedNle(saved: SavedNle): { app: 'auto' | 'draft' | keyof typeof NLE_APPS; media: 'link' | 'copy' } {
  return { app: savedApp(saved.app), media: saved.media === 'link' || saved.media === 'copy' ? saved.media : 'copy' };
}
