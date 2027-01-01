/** Fast local checks before copying anything. Studio probes the actual files on the review page. */
export const mediaFormats = [
  { type: 'image', ext: ['jpg', 'jpeg', 'png', 'webp'], mb: 10 },
  { type: 'video', ext: ['mp4', 'mov', 'webm'], mb: 50 },
  { type: 'audio', ext: ['mp3', 'm4a', 'wav'], mb: 20 },
] as const;
export const acceptMedia = mediaFormats.flatMap(format => format.ext.map(ext => '.' + ext)).join(',');

type Candidate = Pick<File, 'name' | 'size'> & { durationMs?: number | undefined };
export function mediaProblem(file: Candidate) {
  const ext = /^.+\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  const format = mediaFormats.find(format => format.ext.some(one => one === ext));
  if (!format) return 'format';
  if (!file.size) return 'emptyFile';
  if (file.size > format.mb * 1024 * 1024) return 'oversize';
  if (file.durationMs && (format.type === 'video' && file.durationMs > 60_000 || format.type === 'audio' && file.durationMs > 600_000)) return 'duration';
  return null;
}
export const allowedMedia = (file: Candidate) => !mediaProblem(file);

// Directory entries from a desktop drop lack the webkitRelativePath supplied by a folder picker.
// Keep the original File handle so Studio can copy it without reading the whole file into memory.
const droppedPaths = new WeakMap<Pick<File, 'webkitRelativePath'>, string>();
export const relativePath = (file: Pick<File, 'webkitRelativePath'>) => droppedPaths.get(file) ?? file.webkitRelativePath ?? '';
export type Skipped = { path: string; reason: NonNullable<ReturnType<typeof mediaProblem>> | 'folderDepth' | 'unreadable' | 'hidden' };

export async function droppedMedia(transfer: DataTransfer, destination: 'pack' | 'library' = 'pack') {
  // Copy all handles before the first await, while the drop event owns them.
  const entries = [...transfer.items].filter(item => item.kind === 'file').map(item => ({
    entry: item.webkitGetAsEntry?.(), file: item.getAsFile(),
  }));
  const files: File[] = entries.length ? [] : [...transfer.files];
  const skipped: Skipped[] = [];
  const visit = async (dir: FileSystemDirectoryEntry, path: string, depth: number) => {
    const reader = dir.createReader();
    const children: FileSystemEntry[] = [];
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
      if (!batch.length) break;
      children.push(...batch);
    }
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
      const name = path + '/' + child.name;
      try {
        if (child.name.startsWith('.') || (destination === 'library' && child.name === '__MACOSX')) skipped.push({ path: name, reason: 'hidden' });
        else if (child.isDirectory) {
          // Only a community pack uses folder names as sections. Local imports can read any depth.
          if (destination === 'pack' && (depth || child.name.length > 40)) skipped.push({ path: name, reason: 'folderDepth' });
          else await visit(child as FileSystemDirectoryEntry, name, depth + 1);
        } else {
          const file = await new Promise<File>((ok, fail) => (child as FileSystemFileEntry).file(ok, fail));
          droppedPaths.set(file, name);
          files.push(file);
        }
      } catch { skipped.push({ path: name, reason: 'unreadable' }); }
    }
  };
  for (const { entry, file } of entries) {
    if (entry?.isDirectory) {
      try { await visit(entry as FileSystemDirectoryEntry, entry.name, 0); }
      catch { skipped.push({ path: entry.name, reason: 'unreadable' }); }
    } else if (file) files.push(file);
  }
  return { files, skipped };
}

/** The root directory names the pack. Its immediate subdirectories become sections. */
export function sectionOf(file: Pick<File, 'webkitRelativePath'>): string | null {
  const path = relativePath(file).split('/');
  if (path.some(part => part.startsWith('.')) || path.length > 3) return null;
  if (path.length < 3) return '';
  const section = path[1]!;
  return section.trim() && section.length <= 40 ? section : null;
}

export function addedFiles(was: readonly File[], added: readonly File[], omitted: Skipped[] = []) {
  const key = (file: File) => [relativePath(file) || file.name, file.size, file.lastModified].join('\n');
  const list = new Map(was.map(file => [key(file), file]));
  const skipped = [...omitted];
  for (const file of added) {
    const path = relativePath(file) || file.name;
    const reason = path.split('/').some(part => part.startsWith('.')) ? 'hidden' : sectionOf(file) === null ? 'folderDepth' : mediaProblem(file);
    if (reason) skipped.push({ path, reason });
    else if (!list.has(key(file))) list.set(key(file), file);
  }
  return { files: [...list.values()], skipped };
}

/** Studio reports copy failures by basename. Keep those names unique within each request. */
export function copyBatches(files: readonly File[]) {
  const batches: { section: string; files: File[] }[] = [];
  for (const file of files) {
    const section = sectionOf(file);
    if (section === null) continue;
    const last = batches.at(-1);
    if (last && last.section === section && last.files.length < 20 && !last.files.some(f => f.name === file.name)) {
      last.files.push(file);
    } else batches.push({ section, files: [file] });
  }
  return batches;
}
