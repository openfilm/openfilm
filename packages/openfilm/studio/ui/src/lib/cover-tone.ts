/**
 * The ground a cover stands on: the colour along its left edge, which the Community's banner (library/CommunityHome
 * `Hero`) carries on under its words, so the words and the cover are one poster. It had been the cover blurred over
 * dark blue, and most covers came out grey (River, 2026-12-22: why is the banner's left side so grey and dull).
 *
 * Read from the cover's look (16 pixels wide, lib/film-pages PictureLook), which comes with the list, before any
 * picture does; a skill's cover has no look, so its picture is read, made as small.
 */
import * as React from 'react';
import type { PictureLook } from './film-pages.ts';

/** `ground`: a CSS colour; `light`: words on it are dark. */
export interface CoverTone { ground: string; light: boolean }

type Lab = [l: number, a: number, b: number];

const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/* sRGB (0 to 255) in OKLab, where a distance is about as far as it looks */
function labOf(red: number, green: number, blue: number): Lab {
  const [r, g, b] = [linear(red / 255), linear(green / 255), linear(blue / 255)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/* how near two colours are to be one ground with its light and shade */
const ALIKE = 0.09;
/* from here up a ground is a light one, kept as it is, but no darker than quiet words read on */
const LIGHT = 0.72;
const READS = 0.8;
/* below this a colour is a grey */
const PLAIN = 0.012;

/**
 * A light ground stays the cover's own. Any other is taken down until white words read on it, and its colour, which
 * goes flat in the dark, brought up a little.
 */
function toneOf([l, a, b]: Lab): CoverTone {
  const chroma = Math.hypot(a, b);
  const light = l > LIGHT;
  const plain = chroma < PLAIN;
  const depth = light ? Math.max(l, READS) : Math.max(0.16, Math.min(l, plain ? 0.19 : 0.28));
  const colour = light || plain ? chroma : Math.min(chroma * 1.6, 0.075);
  const hue = (Math.atan2(b, a) * 180) / Math.PI;
  return { ground: `oklch(${depth.toFixed(3)} ${colour.toFixed(3)} ${((hue + 360) % 360).toFixed(1)})`, light };
}

/**
 * The tone of a picture's pixels (RGBA, row by row): of its left quarter, the largest group of colours that are one
 * ground, so a face or lettering that reaches the edge does not muddy it. None: no pixels.
 */
export function toneOfPixels(data: ArrayLike<number>, width: number): CoverTone | null {
  const edge = Math.max(1, Math.round(width / 4));
  const left: Lab[] = [];
  for (let i = 0; i * 4 + 3 < data.length; i += 1) if (i % width < edge) left.push(labOf(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!));
  let ground: Lab[] = [];
  for (const [l, a, b] of left) {
    const alike = left.filter((p) => Math.hypot(p[0] - l, p[1] - a, p[2] - b) < ALIKE);
    if (alike.length > ground.length) ground = alike;
  }
  if (!ground.length) return null;
  const mean = (at: 0 | 1 | 2) => ground.reduce((sum, p) => sum + p[at], 0) / ground.length;
  return toneOf([mean(0), mean(1), mean(2)]);
}

/** The tone of one colour (`#rrggbb`), a cover's as a whole: near its edge's, and known at once. */
export function toneOfColor(hex: string): CoverTone | null {
  const said = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return said ? toneOf(labOf(parseInt(said[1]!, 16), parseInt(said[2]!, 16), parseInt(said[3]!, 16))) : null;
}

/** A cover as a list has it: its look, else where its picture is (one Studio serves: another's cannot be read). */
export interface Cover { look?: PictureLook | undefined; src?: string | null | undefined }

/* how wide a picture is read: a look's own width */
const WIDE = 16;

/* the tones read in this run, by the picture they were read from (null: it could not be) */
const read = new Map<string, CoverTone | null>();

async function readTone(from: string): Promise<void> {
  if (read.has(from)) return;
  let tone: CoverTone | null = null;
  try {
    const picture = new Image();
    picture.src = from;
    await picture.decode();
    const canvas = document.createElement('canvas');
    canvas.width = WIDE;
    canvas.height = Math.max(1, Math.round((WIDE * picture.naturalHeight) / picture.naturalWidth));
    const at = canvas.getContext('2d', { willReadFrequently: true });
    if (at) {
      at.imageSmoothingQuality = 'high';
      at.drawImage(picture, 0, 0, canvas.width, canvas.height);
      tone = toneOfPixels(at.getImageData(0, 0, canvas.width, canvas.height).data, WIDE);
    }
  } catch { /* not a picture this page may read: the cover's one colour serves, or none */ }
  read.set(from, tone);
}

/**
 * The tones of some covers, in their order. All are read at once, so a banner that turns to the next has it ready;
 * until then, and where a picture cannot be read, each is its look's one colour (null: it has no look).
 */
export function useCoverTones(covers: readonly Cover[]): Array<CoverTone | null> {
  const [, drawn] = React.useReducer((n: number) => n + 1, 0);
  const pictures = covers.map(({ look, src }) => look?.lqip ?? src ?? '');
  const asked = pictures.join('\n');
  React.useEffect(() => {
    const unread = asked.split('\n').filter((from) => from && !read.has(from));
    if (!unread.length) return undefined;
    let live = true;
    void Promise.all(unread.map(readTone)).then(() => { if (live) drawn(); });
    return () => { live = false; };
  }, [asked]);
  return covers.map(({ look }, i) => read.get(pictures[i]!) ?? (look ? toneOfColor(look.color) : null));
}
