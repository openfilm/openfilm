/** Where a thing goes in the film, or why it has no place there, in words. */
import type { HandNo, HandWhere } from '@/lib/film-hand';
import { clock, fillIn } from '../library-page/words';

type T = (path: string) => string;
const NO: Readonly<Record<HandNo, string>> = {
  empty: 'noEmpty', 'no-joint': 'noJoint', 'no-captions': 'noCaptions', locked: 'noLocked', short: 'noShort', 'not-here': 'noHere', 'not-now': 'noNow',
};
/** `why`: one of the film's own reasons, or a sentence of the project's, said as it is. */
export const sayWhy = (why: string, t: T): string => { const key = NO[why as HandNo]; return key ? t(`filmLibrary.${key}`) : why; };

/** It has a place, but could not be got, or the film was busy: the same again may do it. */
export const missed = (where: HandWhere): boolean => where.on === 'none' && (where.why === 'not-here' || where.why === 'not-now');

/** `dragged`: on the picture, where it can be taken to another place by hand. */
export function sayWhere(where: HandWhere, t: T, dragged = false): string {
  const say = (key: string, values: Record<string, string | number> = {}) => fillIn(t(`filmLibrary.${key}`), values);
  switch (where.on) {
    case 'film': return say('whereFilm');
    case 'captions': return say('whereCaptions');
    case 'start': return say('whereStart');
    case 'time': return say('whereTime', { at: clock(where.from) });
    case 'shot': return say(dragged ? 'whereSticker' : 'whereShot', { n: where.n });
    case 'after': return say('whereAfter', { n: where.n });
    case 'over': return say('whereOver', { n: where.n });
    case 'joint': return say('whereJoint', { n: where.n, m: where.n + 1 });
    default: return sayWhy(where.why, t);
  }
}
