/**
 * A color picked on the picture, for a layer of a clip's color to work on that one alone (openfilm's color/key.mjs):
 * between the screen's `#rrggbb` and the layer's own space, where its key is kept. A video's picture comes to its layers
 * as light, through the ordinary input; a still's as the screen shows it (color/page-grade.mjs).
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import { OUTPUT, SDR_INPUT, compile, intoWorking, outOfWorking, parseColorTransform } from 'openfilm/color';

type Rgb = [number, number, number];
type Step = (r: number, g: number, b: number, out: number[] | Float64Array) => void;
/** The files OpenFilm brings for ordinary video, by path (color-files.ts STANDARD). */
type Standard = Readonly<Record<string, string>>;
const steps = new Map<string, Step>();
/** One of them, ready to run. */
function run(standard: Standard, path: string): Step {
  const had = steps.get(path) ?? compile(parseColorTransform(standard[path]!, path)) as Step;
  steps.set(path, had);
  return had;
}
const fine = (n: number) => Math.round(n * 1e5) / 1e5;

/** The color `hex` as a layer has it; null: not a color. */
export function layerColor(hex: string, still: boolean, standard: Standard): Rgb | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return null;
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16) / 255) as Rgb, out: Rgb = [0, 0, 0];
  if (still) intoWorking(r, g, b, out); else run(standard, SDR_INPUT)(r, g, b, out);
  return out.map(fine) as Rgb;
}

/** A layer's color as the screen shows it. */
export function screenColor(color: readonly number[], still: boolean, standard: Standard): string {
  let at = Float64Array.from(color);
  if (still) outOfWorking(at);
  else { const out = new Float64Array(3); run(standard, OUTPUT)(color[0]!, color[1]!, color[2]!, out); at = out; }
  return `#${[...at].map((v) => Math.round(255 * Math.min(1, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
}
