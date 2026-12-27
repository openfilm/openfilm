/**
 * What a person puts behind Chat's home themself (lib/home-page `own`): pictures and films, kept in this browser's
 * database. A picture is made no larger than a screen; a film stays as it is. With each go a small one, to pick it by, and
 * how light it is (what is written on it goes by that). Only the selected background plays at full size.
 */
import * as React from 'react';
import type { HomeLook } from './home-page.ts';

const DATABASE = 'openfilm-chat-home', STORE = 'pictures';
/* the longer side, in px: a large screen's, and that of one on a card */
const LARGEST = 2880, SMALL = 360;
/* a film's most bytes */
export const LARGEST_FILM = 300 * 1024 * 1024;
export const MOST_PHOTOS = 48;
/** What is offered to be picked. */
export const PICKED = 'image/*,.heic,.heif,video/mp4,video/webm,video/quicktime';

export interface HomePhoto { id: string; url: string; /** small, to be picked by */ small: string; /** from 0 (black) to 1 (white) */ tone: number; /** it moves */ film: boolean }
interface Kept { picture: Blob; small?: Blob; tone: number; film?: boolean }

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

/* what a picture or a film's frame looks like, small, and how light it is */
async function seenOf(from: CanvasImageSource, width: number, height: number): Promise<{ small: Blob; tone: number }> {
  const by = Math.min(1, SMALL / Math.max(width, height)), small = new OffscreenCanvas(Math.max(1, Math.round(width * by)), Math.max(1, Math.round(height * by)));
  small.getContext('2d')!.drawImage(from, 0, 0, small.width, small.height);
  const tiny = new OffscreenCanvas(24, 24), pen = tiny.getContext('2d')!;
  pen.drawImage(from, 0, 0, 24, 24);
  const { data } = pen.getImageData(0, 0, 24, 24);
  let light = 0;
  for (let i = 0; i < data.length; i += 4) light += 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
  return { small: await small.convertToBlob({ type: 'image/webp', quality: 0.8 }), tone: light / (data.length / 4) / 255 };
}

/** `picture` as it is kept: no larger than a screen. One that moves is kept as it is. */
async function made(picture: Blob): Promise<Kept> {
  const read = await createImageBitmap(picture);
  try {
    const by = Math.min(1, LARGEST / Math.max(read.width, read.height)), seen = await seenOf(read, read.width, read.height);
    if (picture.type === 'image/gif') return { picture, ...seen };
    const large = new OffscreenCanvas(Math.max(1, Math.round(read.width * by)), Math.max(1, Math.round(read.height * by)));
    large.getContext('2d')!.drawImage(read, 0, 0, large.width, large.height);
    return { picture: await large.convertToBlob({ type: 'image/webp', quality: 0.88 }), ...seen };
  } finally { read.close(); }
}

/* a film, once a frame near its beginning was seen: one that cannot be played here never is */
async function filmed(picture: Blob): Promise<Kept> {
  const film = document.createElement('video'), url = URL.createObjectURL(picture);
  try {
    await new Promise<void>((done, fail) => {
      const late = setTimeout(() => fail(new Error('The film could not be read.')), 20_000);
      Object.assign(film, { muted: true, preload: 'auto', src: url });
      film.onseeked = () => { clearTimeout(late); done(); };
      film.onerror = () => { clearTimeout(late); fail(new Error('The film could not be read.')); };
      film.onloadeddata = () => { film.currentTime = Math.min(0.5, (film.duration || 0) / 4); };
    });
    if (!film.videoWidth) throw new Error('There is no picture in it.');
    return { picture, film: true, ...await seenOf(film, film.videoWidth, film.videoHeight) };
  } finally { film.removeAttribute('src'); film.load(); URL.revokeObjectURL(url); }
}

let shown: readonly HomePhoto[] | undefined;
const listeners = new Set<() => void>();
const show = (next: readonly HomePhoto[]) => { shown = next; for (const listener of listeners) listener(); };
let reading: Promise<void> | null = null;
const shownAs = (id: string, { picture, small, tone, film = false }: Kept): HomePhoto => { const url = URL.createObjectURL(picture); return { id, url, small: small ? URL.createObjectURL(small) : url, tone, film }; };
/* by the names they are kept under, which begin with when that was */
const read = () => {
  reading ??= Promise.all([store<IDBValidKey[]>('readonly', (pictures) => pictures.getAllKeys()), store<Kept[]>('readonly', (pictures) => pictures.getAll())])
    .then(([ids, had]) => { if (shown === undefined) show(had.flatMap((one, i) => (one.picture instanceof Blob ? [shownAs(String(ids[i]), one)] : []))); }, () => { if (shown === undefined) show([]); });
  return reading;
};

/** Keep `picture` among them, and what it is known by. `drawn`: another way to a picture this page cannot read (a HEIC photo). Throws when it cannot be read or kept. */
export async function keepPhoto(picture: Blob, drawn?: () => Promise<Blob | null>): Promise<string> {
  await read();
  if ((shown?.length ?? 0) >= MOST_PHOTOS) throw new DOMException('Too many backgrounds', 'QuotaExceededError');
  const film = picture.type.startsWith('video/');
  if (film && picture.size > LARGEST_FILM) throw new Error('The film is too large.');
  const next = film ? await filmed(picture) : await made(picture).catch(async (error: unknown) => { const other = await drawn?.(); if (!other) throw error; return made(other); });
  /* Measure the resized file and its thumbnail. Estimates may be unavailable; the transaction still checks quota. */
  const space = await navigator.storage?.estimate?.().catch(() => undefined);
  if (space?.quota != null && space.usage != null && next.picture.size + (next.small?.size ?? 0) > space.quota - space.usage) {
    throw new DOMException('Insufficient storage for this background', 'QuotaExceededError');
  }
  const id = `${Date.now().toString(36)}-${(shown?.length ?? 0).toString(36)}`;
  await store('readwrite', (pictures) => pictures.put(next, id));
  show([...(shown ?? []), shownAs(id, next)]);
  return id;
}

/** Let one go. */
export async function dropPhoto(id: string): Promise<void> {
  await store('readwrite', (pictures) => pictures.delete(id));
  const gone = shown?.find((photo) => photo.id === id);
  show((shown ?? []).filter((photo) => photo !== gone));
  if (gone) for (const url of new Set([gone.url, gone.small])) URL.revokeObjectURL(url);
}

/** Those kept; undefined while they are read. */
export function useHomePhotos(): readonly HomePhoto[] | undefined {
  React.useEffect(() => { void read(); }, []);
  return React.useSyncExternalStore((on) => { listeners.add(on); return () => listeners.delete(on); }, () => shown);
}

/* another each time the app is opened */
const OPENED = Math.floor(Math.random() * 997);
/** Which of `many` stands there on `day`, where one takes the place of another by itself (lib/home-page `turn`); null: the one that was picked does. */
export const turned = (turn: HomeLook['turn'], many: number, day: Date, opened = OPENED): number | null => (turn === 'off' || !many ? null : (turn === 'open' ? opened : Math.floor((day.getTime() - day.getTimezoneOffset() * 60_000) / 86_400_000)) % many);
/** The one of one's own behind the home on `day`: as picked, or each in turn; null: there is none. */
export function photoOn(photos: readonly HomePhoto[] | undefined, { photo, turn }: Pick<HomeLook, 'photo' | 'turn'>, day: Date): HomePhoto | null | undefined {
  if (!photos?.length) return photos && null;
  const now = turned(turn, photos.length, day);
  return now === null ? photos.find(({ id }) => id === photo) ?? photos[0] : photos[now];
}
