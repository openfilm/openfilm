/**
 * The person's own pictures behind Chat's home (lib/home-page `own`): kept in this browser's database, each made no
 * larger than a screen, with how light it is (what is written on it goes by that). As many as a dozen, one shown at a
 * time, or another every day.
 */
import * as React from 'react';
import type { HomeLook } from './home-page.ts';

const DATABASE = 'openfilm-chat-home', STORE = 'pictures';
/* the longer side, in px: a large screen's */
const LARGEST = 2880;
export const MOST_PHOTOS = 12;

export interface HomePhoto { id: string; url: string; /** from 0 (black) to 1 (white) */ tone: number }
interface Kept { picture: Blob; tone: number }

function store<T>(mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((done, fail) => {
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => { opening.result.createObjectStore(STORE); };
    opening.onerror = () => fail(opening.error ?? new Error('The picture could not be kept.'));
    opening.onsuccess = () => {
      const database = opening.result, work = database.transaction(STORE, mode), request = ask(work.objectStore(STORE));
      work.oncomplete = () => { database.close(); done(request.result); };
      work.onerror = work.onabort = () => { database.close(); fail(work.error ?? new Error('The picture could not be kept.')); };
    };
  });
}

/** `picture` as it is kept: no larger than a screen, and how light it is, seen small. */
async function made(picture: Blob): Promise<Kept> {
  const read = await createImageBitmap(picture);
  const by = Math.min(1, LARGEST / Math.max(read.width, read.height));
  const large = new OffscreenCanvas(Math.max(1, Math.round(read.width * by)), Math.max(1, Math.round(read.height * by)));
  large.getContext('2d')!.drawImage(read, 0, 0, large.width, large.height);
  const small = new OffscreenCanvas(24, 24), seen = small.getContext('2d')!;
  seen.drawImage(read, 0, 0, 24, 24);
  read.close();
  const { data } = seen.getImageData(0, 0, 24, 24);
  let light = 0;
  for (let i = 0; i < data.length; i += 4) light += 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
  return { picture: await large.convertToBlob({ type: 'image/webp', quality: 0.88 }), tone: light / (data.length / 4) / 255 };
}

let shown: readonly HomePhoto[] | undefined;
const listeners = new Set<() => void>();
const show = (next: readonly HomePhoto[]) => { shown = next; for (const listener of listeners) listener(); };
let reading: Promise<void> | null = null;
/* by the names they are kept under, which begin with when that was */
const read = () => {
  reading ??= Promise.all([store<IDBValidKey[]>('readonly', (pictures) => pictures.getAllKeys()), store<Kept[]>('readonly', (pictures) => pictures.getAll())])
    .then(([ids, had]) => { if (shown === undefined) show(had.flatMap(({ picture, tone }, i) => (picture instanceof Blob ? [{ id: String(ids[i]), url: URL.createObjectURL(picture), tone }] : []))); }, () => { if (shown === undefined) show([]); });
  return reading;
};

/** Keep `picture` among them, and what it is known by. Throws when it cannot be read or kept. */
export async function keepPhoto(picture: Blob): Promise<string> {
  await read();
  const next = await made(picture), id = `${Date.now().toString(36)}-${(shown?.length ?? 0).toString(36)}`;
  await store('readwrite', (pictures) => pictures.put(next, id));
  show([...(shown ?? []), { id, url: URL.createObjectURL(next.picture), tone: next.tone }]);
  return id;
}

/** Let one go. */
export async function dropPhoto(id: string): Promise<void> {
  await store('readwrite', (pictures) => pictures.delete(id));
  const gone = shown?.find((photo) => photo.id === id);
  show((shown ?? []).filter((photo) => photo !== gone));
  if (gone) URL.revokeObjectURL(gone.url);
}

/** Those kept; undefined while they are read. */
export function useHomePhotos(): readonly HomePhoto[] | undefined {
  React.useEffect(() => { void read(); }, []);
  return React.useSyncExternalStore((on) => { listeners.add(on); return () => listeners.delete(on); }, () => shown);
}

/** The one behind the home on `day`: as picked, or each in turn; null: there is none. */
export function photoOn(photos: readonly HomePhoto[] | undefined, { photo, daily }: Pick<HomeLook, 'photo' | 'daily'>, day: Date): HomePhoto | null | undefined {
  if (!photos?.length) return photos && null;
  if (daily) return photos[Math.floor((day.getTime() - day.getTimezoneOffset() * 60_000) / 86_400_000) % photos.length];
  return photos.find(({ id }) => id === photo) ?? photos[0];
}
