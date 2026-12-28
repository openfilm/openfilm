/**
 * A name in the Library changed where it is read, as a conversation's is: on the card, the tile or the row whose menu it
 * was asked from. What it is called at the head of its page and in the properties column can be written in at any time:
 * asked for there, that is taken in hand.
 *
 * Whoever shows a name asks `useNaming` whether it is being written there, and draws `NameField` in its place.
 */
import * as React from 'react';
import { lookup, useT } from '@/i18n';
import { useLibraryPlace, type Place } from '@/lib/library-place';
import { sayError } from '@/lib/library-undo';
import { stemOf } from '@/lib/name-in-place';
import { InlineName } from '../InlineName';
import { cell } from './cell';
import css from './naming.module.css';
import { toldOf } from './words';

export interface Naming {
  /** where it is written: the card or row itself, or, where that is another element meanwhile, what it says it is in `data-names` */
  of: Element | string | null;
  value: string;
  most?: number;
  /** only what stands before its ending is picked as it opens (a file is renamed, not made another kind) */
  stem?: boolean;
  /** what is wrong with a name; null: nothing */
  check?: (name: string) => string | null;
  /** how it will read, when that is not as it was typed */
  reads?: (name: string) => string;
  /** what it throws is said, in its own words when they are ours (words.ts Told) */
  run: (name: string) => Promise<unknown> | unknown;
  /** called something else it is another one: its row is drawn anew when the library was read again */
  anew?: boolean;
}
/** `said`: it was written, and is on its way. */
interface Now extends Naming { said?: string }
const namingCell = cell<Now | null>(null);

export function nameHere(naming: Naming): void {
  const field = naming.of instanceof Element ? naming.of.querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-name-field]') : null;
  if (!field) { namingCell.set(naming); return; }
  field.focus();
  field.setSelectionRange(0, naming.stem ? stemOf(field.value) : field.value.length);
}

const shown = ({ of }: Naming) => (typeof of === 'string' ? document.querySelector(`[data-names="${CSS.escape(of)}"]`) !== null : Boolean(of?.isConnected));
/** The new name stands there at once, and not the old one again until the library has it. */
async function keep(naming: Naming, name: string, place: Place): Promise<void> {
  const said: Now = { ...naming, said: naming.reads?.(name) ?? name };
  namingCell.set(said, place);
  try {
    await naming.run(name);
    for (let i = 0; naming.anew && i < 40 && shown(naming); i += 1) await new Promise((done) => { setTimeout(done, 50); });
  } catch (error) { sayError(toldOf(error, lookup('libraryPage.failed'))); }
  if (namingCell.get(place) === said) namingCell.set(null, place);
}

/** Whether the name shown there is being written, and how it reads now. */
export function useNaming(of: string | React.RefObject<Element | null>, name: string): { naming: Naming | null; name: string } {
  const now = namingCell.part((one) => (one && one.of === (typeof of === 'string' ? of : of.current) ? one : null));
  return now?.said === undefined ? { naming: now, name } : { naming: null, name: name === now.value ? now.said : name };
}

/** The card itself, for one that is already watched through a ref of its own (useNearViewport). */
export function useCard<T extends Element>(watch: React.RefCallback<T>): [React.RefObject<T | null>, React.RefCallback<T>] {
  const card = React.useRef<T>(null);
  return [card, React.useCallback((node: T | null) => { card.current = node; watch(node); }, [watch])];
}

/** `wide`: as wide as its row; else as what is typed. */
export function NameField({ naming, wide, className }: { naming: Naming; wide?: boolean; className?: string | undefined }) {
  const place = useLibraryPlace();
  return <NameBox value={naming.value} most={naming.most} stem={naming.stem} check={naming.check} wide={wide} className={className}
    onDone={(name) => void keep(naming, name, place)} onCancel={() => { if (namingCell.get(place) === naming) namingCell.set(null, place); }} />;
}
export function NameBox({ value, most = 60, stem, check, wide, className = '', onDone, onCancel }: {
  value: string; most?: number | undefined; stem?: boolean | undefined; check?: Naming['check']; wide?: boolean | undefined; className?: string | undefined; onDone: (name: string) => void; onCancel: () => void;
}) {
  const t = useT();
  return <span className={`${css.box} ${className}`} data-wide={wide || undefined}>
    <InlineName floats className={css.field ?? ''} value={value} label={t('libraryPage.rename')} maxLength={most} {...(stem ? { stem } : {})} {...(check ? { check } : {})} onDone={onDone} onCancel={onCancel} />
  </span>;
}
