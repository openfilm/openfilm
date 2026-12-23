import { strToU8, zipSync } from 'fflate';
import { copyFor, type Draft } from './model.ts';

/** No paths, links, metrics or account IDs. The original video stays on disk, even for large multi-account batches. */
export function prepareKit(draft: Draft) {
  const files: Record<string, Uint8Array> = {};
  draft.targets.filter(t => t.selected).forEach((target, index) => {
    const { title, body, tags, time, cover } = copyFor(draft, target);
    const folder = (index + 1) + '-' + target.account.platform + '/';
    files[folder + 'caption.txt'] = strToU8([title, body, tags].filter(Boolean).join('\n\n'));
    if (target.account.label) files[folder + 'account.txt'] = strToU8(target.account.label);
    if (time) files[folder + 'planned-local-time.txt'] = strToU8(time);
    if (cover.startsWith('data:image/jpeg;base64,')) {
      files[folder + 'cover.jpg'] = Uint8Array.from(atob(cover.split(',')[1]), c => c.charCodeAt(0));
    }
  });
  return zipSync(files, { level: 0 });
}

export function downloadKit(draft: Draft) {
  const bytes = prepareKit(draft);
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'OpenFilm-' + draft.id.slice(0, 8) + '.zip';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
