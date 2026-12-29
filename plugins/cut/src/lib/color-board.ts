/**
 * The color board's numbers: which way each part of the picture is pushed (an angle, 0–360° round from red) and how
 * much (−100–100 %, below zero away from that color). They are the wheels' own (src/color/adjust: the log wheels of the
 * shadows, the midtones and the highlights, and the whole picture's, adjust/overall), said another way: what is set
 * here shows on the wheels, and the other way round.
 *
 * Pure: `node --test` runs it.
 */
import { wheelAt, wheelColor, type Wheel, type Zone } from 'openfilm/color';
import { overallOf, overallWheel } from '../adjust/overall.ts';

export type BoardZone = 'overall' | Zone;
export const BOARD_ZONES: readonly BoardZone[] = ['overall', 'shadows', 'midtones', 'highlights'];
export interface Push { angle: number; amount: number }
/** Where each puck waits while it pushes nothing: apart, so that none is under another. */
export const REST: Readonly<Record<BoardZone, Push>> = { overall: { angle: 110, amount: 0 }, shadows: { angle: 180, amount: 0 }, midtones: { angle: 215, amount: 0 }, highlights: { angle: 250, amount: 0 } };

const PLAIN: Wheel = { r: 1, g: 1, b: 1, m: 1 };
const round360 = (v: number) => ((v % 360) + 360) % 360;
/** How far apart two angles are, 0–180. */
const between = (a: number, b: number) => Math.abs(((a - b + 540) % 360 + 360) % 360 - 180);

/** A wheel as it can be kept: the whole picture's is the white balance, in whole steps and within its range. */
const kept = (zone: BoardZone, w: Wheel): Wheel => {
  if (zone !== 'overall') return w;
  const { temperature, tint } = overallOf(w);
  return { ...overallWheel(temperature, tint, 0), m: w.m };
};
/** `w` pushed so, its brightness as it was. */
export const pushed = (zone: BoardZone, w: Wheel, { angle, amount }: Push): Wheel =>
  kept(zone, wheelAt(zone === 'overall' ? { ...PLAIN, m: w.m } : w, round360(amount < 0 ? angle + 180 : angle) / 360, Math.abs(amount) / 100));

const alike = (a: Wheel, b: Wheel) => (['r', 'g', 'b'] as const).every((c) => Math.abs((a[c] - (a.r + a.g + a.b) / 3) - (b[c] - (b.r + b.g + b.b) / 3)) < 2e-3);

/**
 * A wheel's push as the board shows it. A wheel keeps no angle while it pushes nothing, and one pushed away from a color
 * is one pushed toward the other side: `was`, how the puck was last set here, is kept while it says the same.
 */
export function pushOf(zone: BoardZone, w: Wheel, was: Push = REST[zone]): Push {
  const { hue, far } = wheelColor(w), amount = Math.round(far * 100), angle = Math.round(hue * 360) % 360;
  if (amount < 1) return { angle: was.angle, amount: 0 };
  if (was.amount && alike(pushed(zone, w, was), w)) return was;
  const near = Math.max(2, 90 / amount);
  if (between(was.angle, angle) <= near) return { angle: was.angle, amount };
  if (between(was.angle + 180, angle) <= near) return { angle: was.angle, amount: -amount };
  return { angle, amount };
}
