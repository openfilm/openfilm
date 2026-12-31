/**
 * What is asked of someone new, and the list that is ticked by doing it: what there is of them, and how what was done is
 * written down and read again. Where it is kept and who sees it is lib/first-time's.
 */

export const STEPS = ['welcome', 'agent', 'way'] as const;
export type Step = (typeof STEPS)[number];
/** What the list has one do: put something in, have a film made, mark what is to be changed, save one. */
export const DEEDS = ['put', 'make', 'ring', 'save'] as const;
export type Deed = (typeof DEEDS)[number];
/** What a line of the list points at once one is where it is done; `before`: that another line comes first. */
export const POINTS = ['put', 'make', 'send', 'ring', 'save', 'before'] as const;
export type Point = (typeof POINTS)[number];
/** Said once, by itself, beside what it is about. */
export const HINTS = ['search', 'drag', 'try'] as const;
export type Hint = (typeof HINTS)[number];

export interface FirstTime {
  /** where one is in what is asked; null: through with it, or never asked */
  step: Step | null;
  /** what was done of the list; null: it was put away, or never there */
  done: readonly Deed[] | null;
  /** the list's lines are folded away */
  shut: boolean;
  told: readonly Hint[];
  /** to be pointed at as soon as it is there, by the page in sight; `at`: since when (ms) */
  point: { what: Point; at: number } | null;
}
export const NEVER: FirstTime = Object.freeze({ step: null, done: null, shut: false, told: [], point: null });
export const BEGUN: FirstTime = Object.freeze({ ...NEVER, step: STEPS[0] });

/** The welcome's version: one gone through never comes again, so raise it only for a welcome everyone is to see anew. */
export const GUIDE = 1;
/**
 * Where one is as the page starts. `seen`: the version the app says was gone through (undefined: it keeps none, and only
 * the page's own storage tells); `isNew`: that storage holds nothing of the app, which is so too at another address.
 */
export function atStart(kept: FirstTime, isNew: boolean, seen: number | undefined): FirstTime {
  if (seen !== undefined && seen >= GUIDE) return kept.step ? { ...kept, step: null } : kept;
  if (seen) return { ...kept, step: STEPS[0] };
  return isNew && kept === NEVER ? BEGUN : kept;
}

const among = <T extends string>(list: readonly T[], value: unknown): T | null => (list.includes(value as T) ? value as T : null);
const allOf = <T extends string>(list: readonly T[], value: unknown): T[] | null => (Array.isArray(value) ? list.filter((one) => value.includes(one)) : null);
export function parseFirstTime(raw: string | null): FirstTime {
  let said: unknown;
  try { said = JSON.parse(raw ?? 'null'); } catch { return NEVER; }
  if (typeof said !== 'object' || said === null) return NEVER;
  const { step, done, shut, told, point } = said as Record<string, unknown>;
  const { what, at } = (typeof point === 'object' && point !== null ? point : {}) as Record<string, unknown>;
  const aim = among(POINTS, what);
  // Resume unfinished older guides at the nearest remaining choice.
  const resume = step === 'demo' ? 'agent' : step === 'media' ? 'way' : step;
  return { step: among(STEPS, resume), done: allOf(DEEDS, done), shut: shut === true, told: allOf(HINTS, told) ?? [], point: aim && typeof at === 'number' ? { what: aim, at } : null };
}

/** The same with one more line of the list ticked. */
export const withDeed = (now: FirstTime, deed: Deed): FirstTime => (!now.done || now.done.includes(deed) ? now : { ...now, done: DEEDS.filter((one) => one === deed || now.done!.includes(one)) });
