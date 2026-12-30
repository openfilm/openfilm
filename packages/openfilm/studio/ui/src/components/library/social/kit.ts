import { strToU8, zipSync } from 'fflate';
import { coverSlots } from './coverImage.ts';
import { captionFor, copyFor, reportsUrl, sites, type Draft } from './model.ts';
import { fileName, frameOf, videoFor } from './versions.ts';
import { socialWords } from '../../../i18n/social.ts';

/** Include only fixed site links. Keep post links, local paths, IDs, metrics and the original video out of the archive. */
export function prepareKit(draft: Draft, language = 'en') {
  const s = socialWords(language);
  const files: Record<string, Uint8Array> = {};
  draft.targets.filter(t => t.selected).forEach((target, index) => {
    const copy = copyFor(draft, target);
    const { time, cover } = copy;
    const { platform } = target.account;
    const [root, upload] = sites[platform];
    const folder = (index + 1) + '-' + platform + '/';
    files[folder + 'caption.txt'] = strToU8(captionFor(platform, copy));
    files[folder + 'links.txt'] = strToU8([s(platform), '', s('next'), root + upload, '', s('siteReports'), reportsUrl(platform)].join('\n'));
    if (draft.targets.some(t => t.selected && t.video)) {
      const video = videoFor(draft, target);
      files[folder + 'video.txt'] = strToU8([fileName(video), frameOf(video), video.duration.toFixed(1) + ' s'].filter(Boolean).join('\n'));
    }
    if (target.account.label) files[folder + 'account.txt'] = strToU8(target.account.label);
    if (time) files[folder + 'planned-local-time.txt'] = strToU8(time);
    const picture = (name: string, url?: string) => {
      if (url?.startsWith('data:image/jpeg;base64,')) files[folder + name + '.jpg'] = Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0));
    };
    picture('cover', cover);
    for (const slot of coverSlots) picture('cover-' + slot.replace(':', 'x'), copy.covers?.[slot]);
  });
  return zipSync(files, { level: 0 });
}

export function downloadKit(draft: Draft, language = 'en') {
  const bytes = prepareKit(draft, language);
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'OpenFilm-' + draft.id.slice(0, 8) + '.zip';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
