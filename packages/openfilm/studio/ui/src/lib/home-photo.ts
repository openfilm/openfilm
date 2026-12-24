/**
 * The person's own picture behind Chat's home (lib/home-page `own`): kept in this browser's database, made no larger
 * than a screen, with how light it is (what is written on it goes by that). One at a time; another takes its place.
 */
import * as React from 'react';

const DATABASE = 'openfilm-chat-home', STORE = 'pictures', KEY = 'wall';
/* the longer side, in px: a large screen's */
const LARGEST = 2880;

export interface HomePhoto { url: string; /** from 0 (black) to 1 (white) */ tone: number }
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

let shown: HomePhoto | null | undefined;
const listeners = new Set<() => void>();
const show = (next: HomePhoto | null) => {
  if (shown) URL.revokeObjectURL(shown.url);
  shown = next;
  for (const listener of listeners) listener();
};
let reading: Promise<void> | null = null;
const read = () => { reading ??= store<Kept | undefined>('readonly', (pictures) => pictures.get(KEY)).then((had) => { if (shown === undefined) show(had ? { url: URL.createObjectURL(had.picture), tone: had.tone } : null); }, () => show(null)); };

/** Keep `picture` as the one behind the home. Throws when it cannot be read or kept. */
export async function keepPhoto(picture: Blob): Promise<void> {
  const next = await made(picture);
  await store('readwrite', (pictures) => pictures.put(next, KEY));
  show({ url: URL.createObjectURL(next.picture), tone: next.tone });
}

/** The one kept; null: none; undefined while it is read. */
export function useHomePhoto(): HomePhoto | null | undefined {
  React.useEffect(read, []);
  return React.useSyncExternalStore((on) => { listeners.add(on); return () => listeners.delete(on); }, () => shown);
}
