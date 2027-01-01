import type { Material } from '../i18n/materials';
import { isSoundFile } from '../../../../src/media-kind.mjs';

type Matches = (name: string) => boolean;
const audio = { fits: isSoundFile, says: 'MP3, WAV, M4A' };
const page = { fits: (name: string) => /\.html?$/i.test(name), says: '.html' };

/** What a file of each kind may be; none: there is no file of it to bring in. */
export const BRINGS: Readonly<Partial<Record<Material, { fits: Matches; says: string }>>> = {
  music: audio, sound: audio,
  sticker: { fits: name => /\.(png|webp|gif|avif|svg)$/i.test(name), says: 'PNG, WebP' },
  filter: { fits: name => /\.cube$/i.test(name), says: '.cube' },
  template: page, effect: page, transition: page,
};

/** Each click has its own picker, even after a cancellation or a second selection of the same file. */
export async function chooseMaterialFiles(folder: boolean, input = document.createElement('input')): Promise<File[] | 'no-dialog' | null> {
  input.type = 'file';
  input.multiple = true;
  if (folder) {
    if (!('webkitdirectory' in input)) return 'no-dialog';
    input.webkitdirectory = true;
  }
  return new Promise((resolve, reject) => {
    input.onchange = () => {
      const files = Array.from(input.files ?? []);
      input.value = '';
      resolve(files);
    };
    input.oncancel = () => resolve(null);
    input.onerror = () => reject(new Error('picker'));
    if (input.showPicker) input.showPicker();
    else input.click();
  });
}

/** Directory selections include all descendants. Ignore hidden files and macOS metadata, even when named like audio. */
export function materialFiles(files: readonly File[], fits: Matches) {
  const good: File[] = [];
  const left: string[] = [];
  for (const file of files) {
    if (file.webkitRelativePath?.split(/[\\/]/).some((part, i) => (i > 0 && part.startsWith('.')) || part === '__MACOSX')) continue;
    if (fits(file.name)) good.push(file);
    else left.push(file.name);
  }
  return { good, left };
}
