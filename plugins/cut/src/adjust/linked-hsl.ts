import { hslOf, withHsl, type HslBand, type HslColor } from 'openfilm/color';
import type { Motion } from '@openfilm/film/page';
import { colorProp } from '../lib/color-keys.ts';

export type Bands = Record<HslColor, HslBand>;
export type HslField = { color: HslColor; key: keyof HslBand };

/** One delta for every band, including every stop when editing whole clips. */
export function linkedHslChange(current: readonly Bands[], selected: readonly HslColor[], key: keyof HslBand, requested: number, whole?: readonly Motion[]) {
  let delta = requested;
  let limit: HslColor | undefined;
  const bound = (color: HslColor, value: number) => {
    const room = requested > 0 ? 100 - value : -100 - value;
    if (Math.abs(room) <= Math.abs(delta)) { delta = room; limit = color; }
  };
  current.forEach((bands, i) => {
    for (const color of selected) {
      const keys = whole?.[i]?.[colorProp(`${color}-${key}`)];
      if (keys?.length) { for (const k of keys) bound(color, k.v as number); }
      else bound(color, bands[color][key]);
    }
  });
  delta = Math.round(delta * 10) / 10;
  const edit = (old: string | null, id: string) => {
    const bands = hslOf(old)!;
    return withHsl(old, Object.fromEntries(selected.map(c => [c, { [key]: bands[c][key] + delta }])), id);
  };
  return { delta, limit, edit };
}

/** A linked session can have several selections. Restore only the fields it touched,
 * including removing a stop introduced between two existing keyframes. */
export function restoreLinkedHsl(fields: readonly HslField[], bands: Bands, before: Motion, motion: Motion) {
  const patch: Partial<Record<HslColor, Partial<HslBand>>> = {};
  const next = { ...motion };
  for (const { color, key } of fields) {
    const prop = colorProp(`${color}-${key}`);
    (patch[color] ??= {})[key] = bands[color][key];
    if (before[prop]) next[prop] = before[prop];
    else delete next[prop];
  }
  return { patch, motion: next };
}
