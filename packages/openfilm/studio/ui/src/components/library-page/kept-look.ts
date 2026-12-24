/**
 * The looks for words one kept from a film (lib/saved-looks), as things of the Library among the ready-made ones. They
 * are known on this computer alone: no index lists them, a star would add nothing, and the AI is told how they look.
 */
import * as React from 'react';
import { lookup, useLanguage, type Language } from '@/i18n';
import type { LibraryItem } from '@/lib/library';
import { say } from '@/lib/library-undo';
import { dropLook, savedLooks, useSavedLooks, type SavedLook } from '@/lib/saved-looks';
import { itemThing, type Thing, type ThingOf } from './things';
import { fillIn } from './words';

/** A kept look is known by this and its own id: nothing of the library's index is called so. */
const KEPT = 'kept-look/';
const FOR_CAPTIONS = `${KEPT}captions/`;
export const isKeptLook = (thing: Thing): boolean => thing.kind === 'item' && thing.item.id.startsWith(KEPT);

/* the same look is the same thing from one drawing to the next */
const known = new Map<string, LibraryItem>();
function thingOf({ id, vars }: SavedLook, n: number, lang: Language, captions: boolean): ThingOf<'item'> {
  const name = fillIn(lookup('libraryPage.keptLook'), { n });
  const key = `${id}\0${name}\0${captions}`;
  let item = known.get(key);
  if (!item) {
    item = { id: `${captions ? FOR_CAPTIONS : KEPT}${id}`, cat: 'text', group: 'kept', kind: 'textstyle', name: { en: name }, vars, ...(captions ? { tags: ['caption'] } : {}) };
    known.set(key, item);
  }
  return itemThing(item, lang);
}
/* the first one kept is the first by name, whatever is kept after it */
const listed = (looks: readonly SavedLook[], lang: Language, captions: boolean) => looks.map((look, i) => thingOf(look, looks.length - i, lang, captions));

/** The newest first; `captions`: to be read under a picture, not looked at. */
export function useKeptLooks(captions = false): readonly ThingOf<'item'>[] {
  const lang = useLanguage();
  const [looks] = useSavedLooks();
  return React.useMemo(() => listed(looks, lang, captions), [looks, lang, captions]);
}
/** The one of that id, for whoever was only told it. */
export const keptLook = (id: string, lang: Language): ThingOf<'item'> | null => (id.startsWith(KEPT) ? listed(savedLooks(), lang, id.startsWith(FOR_CAPTIONS)).find((thing) => thing.item.id === id) ?? null : null);
/** Gone, with a way back to where it was. */
export function letLookGo(thing: ThingOf<'item'>): void {
  const back = dropLook(thing.item.id.split('/').at(-1)!);
  say(fillIn(lookup('libraryPage.roleGone'), { name: thing.name }), { undo: back });
}
