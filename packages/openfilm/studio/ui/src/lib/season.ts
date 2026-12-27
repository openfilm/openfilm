/**
 * The time of year Chat's home is dressed for: the snow behind it and the small scene on its composer
 * (components/chat-home NewYear), and what people make then (lib/scene-cards). By this computer's own day. season.test.ts runs it.
 */
import { within } from './scenes.ts';

export type Season = 'new-year';

/** The home and its New Year cards share the same local dates, December 1 through January 6. */
export const NEW_YEAR_DAYS = { from: 1201, to: 106 } as const;

export function seasonOf(day: Date): Season | null {
  return within(NEW_YEAR_DAYS, day) ? 'new-year' : null;
}

/** The year being welcomed stays the same on both sides of midnight on December 31. */
export function newYearOf(day: Date): number {
  return day.getFullYear() + (day.getMonth() === 11 ? 1 : 0);
}
