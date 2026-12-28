import { byName } from './media-folders.ts';

/**
 * Several files let go of or chosen together, by name, numbers as numbers (2 before 10): the system gives them in an
 * order of its own, the one held or picked last often first. Paths of files in one folder are put in order the same way.
 */
export const inNameOrder = <T extends string | { name: string }>(files: Iterable<T>): T[] => {
  const nameOf = (file: T) => (typeof file === 'string' ? file : file.name);
  return [...files].sort((a, b) => byName(nameOf(a), nameOf(b)));
};

/** Capture File objects during the drop event; Chromium protects the drag store afterwards. */
export function mediaDropFiles(data: Pick<DataTransfer, 'files' | 'items'>): File[] {
  const files = Array.from(data.files ?? []);
  if (files.length) return files;
  return Array.from(data.items ?? []).flatMap((item) => {
    if (item.kind !== 'file') return [];
    const file = item.getAsFile();
    return file ? [file] : [];
  });
}

/** A link, or a picture of a page, out of a browser: which of them can only be read once it is let go of (web-links.ts). */
export const isWebDrop = (data: Pick<DataTransfer, 'types'>): boolean =>
  data.types.includes('text/uri-list') && !data.types.some((type) => type.startsWith('application/x-openfilm'));

/** Internal tiles sometimes carry image files too; they must keep their move/insert behavior. */
export function isMediaFileDrop(data: Pick<DataTransfer, 'types' | 'items'>): boolean {
  if (data.types.includes('application/x-openfilm-media') || data.types.includes('application/x-openfilm-resource'))
    return false;
  return data.types.includes('Files') || Array.from(data.items ?? []).some((item) => item.kind === 'file');
}
