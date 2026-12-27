/**
 * What narrows one's files: conditions pressed in the filter, beside those typed in the search as words. The pressed
 * ones stay as one goes from folder to folder, always there to be read over the files (FilterBand), and are done with
 * as one leaves for another kind.
 */
import * as React from 'react';
import { useLanguage } from '@/i18n';
import { useColours, type Colours } from '@/lib/library-colours';
import { conditionWord, parseSearch, toggleCondition, type Asked, type Condition, type Known } from '@/lib/library-search';
import { useSeenThings, type SeenThings } from '@/lib/library-seen';
import { useStarredSaved } from '@/lib/saved';
import { cell } from './cell';
import { queryCell } from './desk';

/** The conditions pressed, in the order they were. */
export const narrowCell = cell<readonly Condition[]>([]);
/** Whether the filter is unfolded over the files: for as long as the window is open. */
export const bandCell = cell(false);

/** What is known of one's files beside the files. */
export interface KnownNow extends Known { seen: SeenThings | null; colours: Colours | null }
/**
 * What is known of one's files beside the files. What their pictures show, and of what colour they are, is a good deal to
 * read: only once one of these `conditions` asks for it, or `all` of it is wanted.
 */
export function useKnown(conditions: readonly string[], all = false): KnownNow {
  const starred = useStarredSaved();
  const seen = useSeenThings(all || conditions.some((id) => id.startsWith('sees:')));
  const colours = useColours(all || conditions.some((id) => id.startsWith('color:')));
  return React.useMemo(() => ({ starred, seen, colours, sees: seen?.sees, colors: colours?.is }), [starred, seen, colours]);
}

/** All that is asked: what is typed, and what is pressed beside it. */
export function useAsked(): Asked {
  const lang = useLanguage();
  const query = queryCell.use();
  const pressed = narrowCell.use();
  return React.useMemo(() => {
    const typed = parseSearch(query, lang);
    return pressed.length ? { ...typed, conditions: [...new Set([...pressed, ...typed.conditions])] } : typed;
  }, [query, lang, pressed]);
}

/** Asked for, or no longer: one that was typed goes from what is typed. */
export function pressCondition(id: Condition, lang: string): void {
  const pressed = narrowCell.get();
  const query = queryCell.get();
  const typed = parseSearch(query, lang).conditions.includes(id);
  if (typed) queryCell.set(toggleCondition(query, id, lang));
  if (pressed.includes(id)) narrowCell.set(pressed.filter((one) => one !== id));
  else if (!typed) narrowCell.set([...pressed, id]);
}
/** None any longer; the words looked for stay. */
export function dropConditions(lang: string): void {
  narrowCell.set([]);
  const { conditions, words } = parseSearch(queryCell.get(), lang);
  if (conditions.length) queryCell.set(words.join(' '));
}
/** The films by their ids, as the filter last had them: one is asked for by its id and said by its name. */
export const filmNames = new Map<string, string>();
/** A condition's word for the page, what is seen in pictures by its name in the app's language. */
export const labelOf = (id: Condition, lang: string, seen: SeenThings | null): string => (id.startsWith('film:') ? filmNames.get(id.slice(5)) ?? '' : conditionWord(id, lang, seen?.word));
