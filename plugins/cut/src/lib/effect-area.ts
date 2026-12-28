/**
 * The part of a picture a body control works on (longer legs, slimmer, enlarged), drawn and dragged on the picture,
 * apart from the DOM so it can be tested: where the picture is in its clip's box, where the area is in it, and what a
 * drag of each part of it makes.
 *
 * An area is as film.html keeps it (`--of-body-legs-area` …, see SPEC): numbers in parts of the source picture.
 *
 *   bodyLegs   top, bottom           two lines across: each dragged by itself, both from between them
 *   bodySlim   middle x, y, w, h     a box: moved from inside; its sides widen it about its middle, which is the
 *                                    body's; its top and bottom move by themselves
 *   bodyZoom   middle x, y, radius   a circle (the radius a part of the height): moved from inside, sized at its side
 */
import type { BodyKey } from '@openfilm/film/page';
import type { StageFrame } from './stage-gesture.ts';
import { fromLocal } from './stage-mask.ts';

export type Area = readonly number[];
/** What is taken hold of. */
export type AreaPart = 'move' | 'top' | 'bottom' | 'left' | 'right';

/** What the inspector hands the stage while a body control is open: the area of the clip in hand and how to write it. */
export interface AreaSession {
  clipLoc: string;
  clipId: string;
  tool: BodyKey;
  area: Area;
  /** Shows it on the picture, nothing written. */
  preview(area: Area): void;
  /** Writes it: one change, one undo step. */
  commit(area: Area): void;
  /** Takes a preview back off. */
  cancel(): void;
}

/** Where the source picture is drawn in its clip's box, in px of it: a side below zero, it is mirrored. */
export interface PictureRect { x: number; y: number; w: number; h: number }
/** As the preview says it (stage.js pictureIn): parts of the box, and which way the picture's own axes point on the stage. */
export interface PictureIn { x: number; y: number; w: number; h: number; across: readonly [number, number]; down: readonly [number, number] }

/** The picture in a box `box` px large turned `turn` degrees; all of the box before the preview has said. */
export function pictureRect(box: { w: number; h: number }, turn: number, at: PictureIn | null): PictureRect {
  if (!at) return { x: 0, y: 0, w: box.w, h: box.h };
  const c = Math.cos((turn * Math.PI) / 180), s = Math.sin((turn * Math.PI) / 180);
  const flipX = at.across[0] * c + at.across[1] * s < 0, flipY = at.down[1] * c - at.down[0] * s < 0;
  const w = at.w * box.w, h = at.h * box.h;
  /* mirrored about the box's middle, as the element is */
  const x = flipX ? box.w - at.x * box.w : at.x * box.w, y = flipY ? box.h - at.y * box.h : at.y * box.h;
  return { x, y, w: flipX ? -w : w, h: flipY ? -h : h };
}

/** The frame of the picture itself, its clip's box being `frame` on the stage: turned as that is, its left the left as it is seen. */
export function pictureFrame(frame: StageFrame, at: PictureIn): StageFrame {
  const pic = pictureRect(frame, frame.r, at), w = Math.abs(pic.w), h = Math.abs(pic.h);
  const middle = fromLocal(frame, { x: pic.x + pic.w / 2, y: pic.y + pic.h / 2 });
  return { cx: middle.x, cy: middle.y, w, h, r: frame.r };
}

/** The area's own box in px of the clip's box (its sides the right way round), and its middle. */
export function areaRect(tool: BodyKey, area: Area, pic: PictureRect): { x: number; y: number; w: number; h: number } {
  const [a = 0, b = 0, c = 0, d = 0] = area;
  const [left, top, w, h] = tool === 'bodyLegs' ? [0, a, 1, b - a]
    : tool === 'bodySlim' ? [a - c / 2, b - d / 2, c, d]
      : [a - (c * Math.abs(pic.h)) / Math.abs(pic.w || 1), b - c, (2 * c * Math.abs(pic.h)) / Math.abs(pic.w || 1), 2 * c];
  const x = pic.x + left * pic.w, y = pic.y + top * pic.h;
  return { x: Math.min(x, x + w * pic.w), y: Math.min(y, y + h * pic.h), w: Math.abs(w * pic.w), h: Math.abs(h * pic.h) };
}

/** The smallest a side of an area is dragged to, a part of the picture. */
const LEAST = 0.04;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round = (n: number) => Math.round(n * 1000) / 1000;

/** An area with `part` of it dragged by (dx, dy) px of the clip's box, on the stage's way round. */
export function draggedArea(tool: BodyKey, area: Area, part: AreaPart, by: { x: number; y: number }, pic: PictureRect): number[] {
  const dx = by.x / (pic.w || 1), dy = by.y / (pic.h || 1);
  const [a = 0, b = 0, c = 0, d = 0] = area;
  /* the sides are named as they are seen: on a mirrored picture its left is on the right */
  const upper = (part === 'top') === pic.h >= 0;
  if (tool === 'bodyLegs') {
    if (part === 'move') { const by2 = clamp(dy, -a, 1 - b); return [round(a + by2), round(b + by2)]; }
    if (part === 'left' || part === 'right') return [...area];
    return upper ? [round(clamp(a + dy, 0, b - LEAST)), b] : [a, round(clamp(b + dy, a + LEAST, 1))];
  }
  if (part === 'move') return [round(clamp(a + dx, 0, 1)), round(clamp(b + dy, 0, 1)), ...area.slice(2)];
  /* out is out on either side, mirrored or not */
  const out = ((part === 'left' ? -1 : 1) * by.x) / Math.abs(pic.w || 1);
  if (tool === 'bodyZoom') return [a, b, round(clamp(c + (out * Math.abs(pic.w)) / Math.abs(pic.h || 1), LEAST, 1))];
  if (part === 'left' || part === 'right') return [a, b, round(clamp(c + 2 * out, LEAST, 1)), d];
  const top = upper ? clamp(b - d / 2 + dy, 0, b + d / 2 - LEAST) : b - d / 2;
  const bottom = upper ? b + d / 2 : clamp(b + d / 2 + dy, b - d / 2 + LEAST, 1);
  return [a, round((top + bottom) / 2), c, round(bottom - top)];
}

/** An area as film.html keeps it. */
export const areaCss = (area: Area): string => area.map(round).join(' ');
