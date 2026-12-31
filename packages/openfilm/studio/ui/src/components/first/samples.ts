/**
 * Twelve photos of ours (samples/README.md) for someone who has nothing at hand yet: they come with the app, so that
 * they are there at once and without a network. Brought in, they are files like any other, in a folder of their own.
 */
import { lookup } from '@/i18n';
import { currentSpace } from '@/lib/file-spaces';
import { savedActions } from '@/lib/saved';
import { libraryWall } from '@/lib/library-wall';
import { dropIn } from '../library-page/own-files';
import { arrived } from '../library-page/reveal';

const FILES = import.meta.glob('./samples/*.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
/** In the order they lie in the folder: a day out, from its morning to its evening. */
const NAMES = ['morning', 'latte', 'market', 'bicycle', 'picnic', 'forest', 'lake', 'sunrise', 'train', 'coast', 'lane', 'beach'] as const;
export type Sample = (typeof NAMES)[number];
export const sampleUrl = (name: Sample): string => FILES[`./samples/${name}.jpg`]!;

export function sampleFiles(names: readonly Sample[]): Promise<File[]> {
  return Promise.all(names.map(async (name) => {
    const response = await fetch(sampleUrl(name));
    if (!response.ok) throw new Error(name);
    return new File([await response.blob()], `${lookup(`firstTime.sample_${name}`)}.jpg`, { type: 'image/jpeg' });
  }));
}

/** The folder they are in, under the Library; brought in once: those there already are only shown. Null: they did not come. */
export async function bringSamples(): Promise<string | null> {
  const folder = [currentSpace().active.dir, lookup('firstTime.sampleFolder')].filter(Boolean).join('/');
  const path = `saved/${folder}`;
  const there = libraryWall().files.filter((file) => file.path.startsWith(`${path}/`));
  if (there.length) { arrived(there.map((file) => file.path)); return folder; }
  try {
    const files = await sampleFiles(NAMES);
    await savedActions.newFolder(path);
    return (await dropIn(files, [], path)).length ? folder : null;
  } catch { return null; }
}
