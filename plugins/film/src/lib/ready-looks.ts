/**
 * Ready looks for words, a click each: how the letters are painted and what is behind them (PAINT_VARS), over whatever
 * font, size and spacing they have. They come with the app, for lines of words and for captions; each is only values of
 * the fields under them (lib/text-paint), so one put on is changed like any other.
 *
 * Their names are `plugin.cut.looks.<id>`. Pure: no React, no DOM.
 */
import { PAINT_VARS, TEXT_DEFAULTS } from './text-look.ts';
import { colorVars, edgeVars, glowVars, gradientVars, plateVars, shadowVars, type Edge, type Glow, type Gradient, type Plate, type Shadow } from './text-paint.ts';

export interface ReadyLook { id: string; vars: Readonly<Record<string, string>> }

/** Words with nothing on them: white, no edge, no box. */
export const NO_LOOK: Readonly<Record<string, string>> = Object.fromEntries(PAINT_VARS.map((key) => [key, TEXT_DEFAULTS[key]!]));

type Paint = { ink: string | Gradient; edge?: Omit<Edge, 'alpha'>; shadow?: Partial<Shadow>; glow?: Glow; plate?: Partial<Plate>; more?: Record<string, string> };
const painted = ({ ink, edge, shadow, glow, plate, more }: Paint): Record<string, string> => ({
  ...NO_LOOK,
  ...(typeof ink === 'string' ? colorVars(ink) : gradientVars(ink)),
  ...(edge ? edgeVars({ ...edge, alpha: 1 }) : {}),
  ...(shadow ? shadowVars({ color: '#000000', alpha: 0.4, blur: 0.1, distance: 0.05, angle: 90, ...shadow }) : {}),
  ...(glow ? glowVars(glow) : {}),
  ...(plate ? plateVars({ color: '#ffffff', alpha: 1, across: 0.42, down: 0.12, radius: 0.14, ...plate }) : {}),
  ...more,
});
/** Colors evenly along a line, from the top down (180) or across (90). */
const along = (angle: number, ...colors: string[]): Gradient => ({ angle, stops: colors.map((color, i) => ({ color, at: Math.round((i * 100) / (colors.length - 1)) })) });

const WHITE = '#ffffff', INK = '#16171b';

export const READY_LOOKS: readonly ReadyLook[] = [
  { id: 'outline', vars: painted({ ink: WHITE, edge: { width: 0.12, color: '#000000' } }) },
  { id: 'gold', vars: painted({ ink: along(180, '#fff8d6', '#ffc93d', '#e58b00'), edge: { width: 0.08, color: '#5a2d00' }, shadow: {} }) },
  { id: 'sticker', vars: painted({ ink: INK, edge: { width: 0.28, color: WHITE }, shadow: { alpha: 0.35, blur: 0.14 } }) },
  { id: 'neon-pink', vars: painted({ ink: WHITE, edge: { width: 0.05, color: '#ff5fae' }, glow: { color: '#ff2e93', range: 0.16, strength: 90 } }) },
  { id: 'label', vars: painted({ ink: INK, plate: {} }) },
  { id: 'yellow', vars: painted({ ink: '#ffe14d', edge: { width: 0.12, color: '#000000' } }) },
  { id: 'candy', vars: painted({ ink: along(90, '#ff5fa8', '#ffa94d'), edge: { width: 0.24, color: WHITE }, shadow: { color: '#7a1f4b', alpha: 0.4 } }) },
  { id: 'ice', vars: painted({ ink: along(180, WHITE, '#8fd3ff', '#3d8bff'), edge: { width: 0.08, color: '#0b2f7a' }, shadow: {} }) },
  { id: 'block', vars: painted({ ink: '#ffe14d', edge: { width: 0.07, color: INK }, more: { '--shadow': `0.03em 0.03em 0 ${INK}, 0.06em 0.06em 0 ${INK}, 0.09em 0.09em 0 ${INK}` } }) },
  { id: 'pill', vars: painted({ ink: WHITE, plate: { across: 0.6, down: 0.14, radius: 1 }, more: { '--box': 'linear-gradient(90deg, #ff5f6d 0%, #ff9f5a 100%)' } }) },
  { id: 'soft', vars: painted({ ink: WHITE, shadow: { alpha: 0.6, blur: 0.2, distance: 0.04 } }) },
  { id: 'fire', vars: painted({ ink: along(180, '#fff3b0', '#ff8a1f', '#e5261f'), edge: { width: 0.08, color: '#5c0a00' }, shadow: {} }) },
  { id: 'sunset', vars: painted({ ink: along(90, '#ff7a3d', '#ff3d81', '#8f5bff'), edge: { width: 0.24, color: WHITE } }) },
  { id: 'neon-blue', vars: painted({ ink: WHITE, edge: { width: 0.05, color: '#4fcbff' }, glow: { color: '#1e9bff', range: 0.16, strength: 90 } }) },
  { id: 'label-dark', vars: painted({ ink: WHITE, plate: { color: '#000000', alpha: 0.6 } }) },
  { id: 'label-yellow', vars: painted({ ink: INK, plate: { color: '#ffd93b' } }) },
  { id: 'pop', vars: painted({ ink: '#ff3b30', edge: { width: 0.24, color: WHITE }, shadow: { alpha: 0.35, blur: 0.14 } }) },
];

/** Which ready look words that have `vars` have now ('': nothing on them), or null: one of their own. */
export function readyLookOf(vars: Readonly<Record<string, string>>): string | null {
  const is = (look: Readonly<Record<string, string>>) => PAINT_VARS.every((key) => (vars[key] ?? TEXT_DEFAULTS[key]) === look[key]);
  return is(NO_LOOK) ? '' : READY_LOOKS.find((look) => is(look.vars))?.id ?? null;
}
