/** A few of one's own pictures to see something on: of as many shoots as there are, a street, a table, a face, not all of one cup. */
import { shootsOf } from '@/lib/library-shoots';
import type { OwnFile } from '@/lib/library-wall';

export function photosOf(files: readonly OwnFile[], most: number, kinds: readonly string[] = ['image']): OwnFile[] {
  const shoots = shootsOf(files.filter((file) => kinds.includes(file.kind) && !file.link?.missing && !file.bundle && (file.w ?? 0) >= (file.h ?? 1))).map((shoot) => [...shoot.files]);
  const found: OwnFile[] = [];
  while (found.length < most && shoots.some((left) => left.length)) for (const left of shoots) { const next = left.shift(); if (next && found.length < most) found.push(next); }
  return found;
}
