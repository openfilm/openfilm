import { Copy, Files, FolderOpen, Link2 } from 'lucide-react';
import type { ContextMenuEntry } from './ContextMenu';

export type ImportMode = 'copy' | 'link';

export function mediaImportError(t: (key: string) => string, error: unknown) {
  const message = error instanceof Error ? error.message : '';
  if (message.startsWith('Windows could not create a link to ')) return t('media.linkRefused');
  if (message === 'a folder cannot go inside itself') return t('media.folderInsideSelf');
  return message && message !== 'failed' ? message : t('assets.uploadFailed');
}

/** A choice labelled Copy must always make an independent copy, even on another drive. */
export function mediaImportMenu(
  t: (key: string) => string,
  destination: 'project' | 'library' | 'here',
  pick: (mode: ImportMode, folder: boolean) => void,
): ContextMenuEntry[] {
  const sources = (mode: ImportMode): ContextMenuEntry[] => [
    { id: `${mode}-files`, icon: <Files size={14} />, label: t('media.chooseFiles'), onSelect: () => pick(mode, false) },
    { id: `${mode}-folder`, icon: <FolderOpen size={14} />, label: t('media.chooseFolder'), onSelect: () => pick(mode, true) },
  ];
  return [
    {
      id: 'import-copy', icon: <Copy size={14} />, submenu: sources('copy'),
      label: t(destination === 'project' ? 'media.collect' : destination === 'library' ? 'media.copyToLibrary' : 'media.copyHere'),
      note: t('media.copyNote'),
    },
    {
      id: 'import-link', icon: <Link2 size={14} />, submenu: sources('link'),
      label: t('media.linkInPlace'), note: t('media.linkNote'),
    },
  ];
}

export function mediaPickerTitle(mode: ImportMode, folder: boolean) {
  if (mode === 'link') return folder ? 'media.pickLinkFolder' : 'media.pickLink';
  return folder ? 'media.pickCopyFolder' : 'media.pickCopy';
}
