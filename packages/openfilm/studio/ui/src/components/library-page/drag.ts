/**
 * The Library's things in the hand: onto a row of the left column (put in that film, starred, moved to that folder:
 * LeftDrops.tsx), or out into the film and the chat as from the chat's own library. `heldCell` is what is being dragged,
 * for the places that take several of them: a drag's data says one thing, and is hidden until it is let go.
 *
 * What follows the pointer is small and hangs below it: the row it is over stays in sight.
 */
import type * as React from 'react';
import { currentLanguage } from '@/i18n';
import { libraryDragItem, sampleWords, TEXT_COMPONENT } from '@/lib/library';
import { carryLocalMedia } from '@/lib/local-media';
import { dragPicture, dragSaid, setResourceDragData, type ResourceDragItem } from '@/lib/resource-drag';
import { cell } from './cell';
import type { Desk } from './desk';
import { bareName, isHeard, type Thing, type ThingOf } from './things';
import { wordsCell } from './tried';

export const heldCell = cell<{ things: readonly Thing[]; desk: Desk } | null>(null, true);
/** Said of what no film takes as it is (a voice, someone, a free photo not here yet): the left column takes it. */
const THING_TYPE = 'application/x-openfilm-thing';

/** A file a timeline takes behind another: not a document, nor what was kept as clips of its own. */
const runs = (thing: Thing): thing is ThingOf<'file'> => thing.kind === 'file' && thing.file.kind !== 'other' && !thing.file.bundle;

/** `things` go in the order they were picked in, whichever of them is held. */
export function dragThings(event: React.DragEvent<HTMLElement>, things: readonly Thing[], desk: Desk): void {
  const element = (event.target as Element).closest<HTMLElement>('[data-thing]');
  /* a drag's data is read by its first: of several, one that can lead them */
  const first = things.find(runs) ?? things[0];
  if (!first || !element) return;
  const held = things.find((thing) => thing.key === element.dataset.thing) ?? first;
  const carried = first.kind === 'item' ? libraryDragItem(first.item, first.name) : null;
  /* words say in the film what their tile says here: what was typed over them, else its own */
  const typed = wordsCell.get().text.trim();
  const made = first.kind === 'item' && first.item.kind === 'page' && first.item.id !== TEXT_COMPONENT;
  const item = carried && first.kind === 'item' && first.item.cat === 'text' ? { ...carried, words: typed || (made ? '' : sampleWords(currentLanguage())) } : carried;
  if (first.kind === 'file') {
    const files = [first, ...(runs(first) ? things.filter((thing): thing is ThingOf<'file'> => thing.kind === 'file' && thing !== first) : [])]
      .map(({ file }): ResourceDragItem => ({ ...file, saved: file.path }));
    setResourceDragData(event.dataTransfer, files[0]!, files);
  }
  else if (item) setResourceDragData(event.dataTransfer, item);
  else event.dataTransfer.setData(THING_TYPE, first.key);
  const own = things.flatMap((thing) => (thing.kind === 'file' ? [thing.file.path] : []));
  if (own.length) carryLocalMedia(event.dataTransfer, own);
  const said = desk.beside?.said;
  if (said) dragSaid(event.dataTransfer, () => said(things));
  dragPicture({ currentTarget: element, dataTransfer: event.dataTransfer, clientX: event.clientX, clientY: event.clientY }, small(element, held, things.length));
  event.dataTransfer.effectAllowed = 'copyMove';
  heldCell.set({ things, desk });
  const end = () => { heldCell.set(null); window.removeEventListener('dragend', end, true); window.removeEventListener('drop', end); };
  window.addEventListener('dragend', end, true);
  window.addEventListener('drop', end);
}

/** The longest side of a picture in the hand. */
const MOST = 80;
/** Its picture, small; its name, with its little cover, where it is heard or is all words. */
function small(element: HTMLElement, thing: Thing, count: number): HTMLElement {
  const seen = [...element.querySelectorAll<HTMLImageElement | HTMLVideoElement | HTMLCanvasElement>('img, video, canvas')].flatMap((one) => {
    const { width, height } = one.getBoundingClientRect();
    const [w, h] = one instanceof HTMLImageElement ? [one.naturalWidth, one.naturalHeight] : one instanceof HTMLVideoElement ? [one.videoWidth, one.videoHeight] : [one.width, one.height];
    return width && height && w && h && getComputedStyle(one).visibility !== 'hidden' ? [{ one, width, height, w, h }] : [];
  }).sort((a, b) => b.width * b.height - a.width * a.height);
  const large = isHeard(thing) ? undefined : seen.find(({ width }) => width >= 56);
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;left:14px;top:10px;font-size:13px;font-weight:500;line-height:20px;';
  const draw = ({ one, width, height, w, h }: (typeof seen)[number], most: number, radius: number) => {
    const k = Math.min(1, most / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * k * 2);
    canvas.height = Math.round(height * k * 2);
    canvas.style.cssText = `display:block;flex:none;width:${width * k}px;height:${height * k}px;border-radius:${radius}px;`;
    /* as it is seen in its tile: filling it, or whole within it */
    const fit = (getComputedStyle(one).objectFit === 'contain' ? Math.min : Math.max)(canvas.width / w, canvas.height / h);
    try { canvas.getContext('2d')?.drawImage(one, (canvas.width - w * fit) / 2, (canvas.height - h * fit) / 2, w * fit, h * fit); } catch { /* an empty one */ }
    return canvas;
  };
  if (large) {
    const picture = draw(large, MOST, 8);
    /* a sticker has no ground of its own, and wants no shadow round nothing */
    if (thing.kind !== 'item' || thing.item.cat !== 'sticker') picture.style.boxShadow = '0 6px 20px rgba(0,0,0,.35)';
    box.append(picture);
  } else {
    const card = document.createElement('div');
    card.style.cssText = 'display:flex;align-items:center;gap:8px;max-width:240px;padding:6px 12px 6px 6px;border-radius:8px;background:var(--bg-overlay);color:var(--text);box-shadow:var(--shadow-lg);white-space:nowrap;';
    const cover = seen.find(({ one, width, height }) => one instanceof HTMLImageElement && Math.abs(width - height) < 4);
    if (cover) card.append(draw(cover, 28, 6)); else card.style.paddingLeft = '12px';
    const name = document.createElement('span');
    name.textContent = thing.kind === 'file' ? bareName(thing.name) : thing.name;
    name.style.cssText = 'overflow:hidden;text-overflow:ellipsis;';
    card.append(name);
    box.append(card);
  }
  if (count > 1) {
    const badge = document.createElement('div');
    badge.textContent = String(count);
    badge.style.cssText = 'position:absolute;top:-8px;right:-8px;min-width:20px;padding:0 6px;border-radius:10px;background:var(--accent);color:var(--on-accent);font-size:12px;font-weight:600;line-height:20px;text-align:center;';
    box.append(badge);
  }
  return box;
}
