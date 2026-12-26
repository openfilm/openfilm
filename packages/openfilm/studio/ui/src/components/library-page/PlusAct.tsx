/** ＋ at the corner of a card beside a film: into the film, or said to the AI (desk `beside.plus`). Elsewhere there is none. */
import { MessageCircle, Plus } from 'lucide-react';
import { useDesk } from './desk';
import css from './plus-act.module.css';
import type { Thing } from './things';

/** What it does, by its mark: ＋ puts it into the film, a word in a bubble says it to the AI. */
export const PlusMark = ({ says = false, size = 15 }: { says?: boolean | undefined; size?: number }) => (says ? <MessageCircle size={size - 1} strokeWidth={1.8} /> : <Plus size={size} strokeWidth={1.9} />);
export function PlusButton({ words, says, onPress }: { words: string; says?: boolean | undefined; onPress: () => void }) {
  return <button type="button" className={css.plus} data-act="put" aria-label={words} title={words} tabIndex={-1} onDoubleClick={(event) => event.stopPropagation()}
    onClick={(event) => { event.stopPropagation(); onPress(); }}><PlusMark says={says} /></button>;
}
export function PlusAct({ thing }: { thing: Thing }) {
  const plus = useDesk().beside?.plus(thing);
  return plus ? <PlusButton words={plus.words} says={plus.says} onPress={plus.run} /> : null;
}
