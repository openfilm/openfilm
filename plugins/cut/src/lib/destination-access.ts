import type { ExportJob } from '@openfilm/film/page';

/**
 * The words (plugin.cut.exportTray.destinationAccess.*) for an export folder the export could not write in. A folder
 * the person may not write in is Windows' own permissions there (C:\Users is for administrators), the Files and
 * Folders settings on a Mac.
 */
export function destinationAccessKey(reason: NonNullable<ExportJob['destinationAccess']>,
  platform = typeof navigator === 'undefined' ? '' : navigator.platform): string {
  return reason === 'denied' && /^win/i.test(platform) ? 'deniedWindows' : reason;
}
