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

export const DEFAULT_NLE_MEDIA = 'link';

/** What was chosen for which editing program, as kept (`Settings['nle']`), before this version reads it. */
export interface SavedNle {
  app?: unknown; media?: unknown; mediaChosen?: unknown; fps?: unknown; audio?: unknown; alphaDraft?: unknown; alphaXml?: unknown; draftCaptions?: unknown;
}

/** An editing destination this version offers, or the default when the saved name is one it no longer has. */
export const savedApp = (app: unknown): 'auto' | 'draft' | keyof typeof NLE_APPS => {
  if (app === 'auto' || app === 'draft') return app;
  return Object.hasOwn(NLE_APPS, String(app)) ? app as keyof typeof NLE_APPS : 'auto';
};

/**
 * The saved `nle` choice as this version reads it: the defaults under what is still understood. `footage` and
 * `subtitles`, which older versions kept here, are left to the caller to drop.
 */
export function readSavedNle(saved: SavedNle): { app: 'auto' | 'draft' | keyof typeof NLE_APPS; media: 'link' | 'copy'; mediaChosen: boolean } {
  // Opening any export used to save the entire default NLE block. Migrate only that exact combination.
  // Remember explicit choices even if the other settings later return to their defaults.
  const oldDefault = saved.mediaChosen === undefined && saved.media === 'copy' && saved.app === 'auto'
    && saved.fps === 'source' && saved.audio === 'clips' && saved.alphaDraft === 'auto' && saved.alphaXml === 'prores4444'
    && saved.draftCaptions === undefined;
  const media = saved.media === 'copy' && !oldDefault ? 'copy' : DEFAULT_NLE_MEDIA;
  return { app: savedApp(saved.app), media, mediaChosen: media === 'copy' || (saved.media === 'link' && saved.mediaChosen !== false) };
}

/** OpenFilm writes absolute media paths even inside a CapCut draft. Keep other editors' instructions unchanged. */
export function capCutDraftHints(format: string | undefined, desktop: boolean, platform = typeof navigator === 'undefined' ? '' : navigator.platform) {
  if (!desktop || !/^Mac/i.test(platform) || format !== 'capcut') return null;
  return {
    detected: 'plugin.cut.exportCenter.nleHintCapCut',
    undetected: 'plugin.cut.exportCenter.nleHintCapCutNone',
    copy: 'plugin.cut.exportCenter.nleMediaCopyCapCutHint',
    refused: 'plugin.cut.exportTray.capCutDraftsRefused',
  };
}
