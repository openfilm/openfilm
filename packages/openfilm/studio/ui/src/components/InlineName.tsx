/**
 * A name edited where it is shown: Enter keeps it, and so does a press anywhere else; Esc or leaving it empty does not.
 * `check` says what is wrong with a name (one already in use): it is written under the field, Enter does not take it,
 * and going on elsewhere leaves the old name. `floats`: there it lies over what is below, where the row has no room for
 * another line. `stem`: a file's ending is not picked as it opens.
 */
import * as React from 'react';
import { stemOf, useNameInPlace } from '@/lib/name-in-place';
import styles from './InlineName.module.css';

export function InlineName({ value, label, className = '', maxLength, stem = false, floats = false, check, onDone, onCancel }: {
  value: string;
  label: string;
  className?: string;
  maxLength?: number;
  stem?: boolean;
  floats?: boolean;
  check?: (name: string) => string | null;
  onDone: (name: string) => void;
  onCancel: () => void;
}) {
  const field = React.useRef<HTMLInputElement>(null);
  const [draft, setDraft] = React.useState(value);
  const done = React.useRef(false);
  const saysWrong = React.useId();
  const next = draft.trim();
  const changed = Boolean(next) && next !== value;
  const wrong = changed ? check?.(next) ?? null : null;
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    if (keep && changed && !wrong) onDone(next); else onCancel();
  };
  useNameInPlace(field, () => finish(true));
  React.useLayoutEffect(() => { field.current?.focus(); field.current?.setSelectionRange(0, stem ? stemOf(value) : value.length); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    <input ref={field} className={`of-rename ${styles.field} ${className}`} value={draft} aria-label={label} maxLength={maxLength} data-name-in-place=""
      aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? saysWrong : undefined}
      onChange={event => setDraft(event.target.value)} onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') { event.preventDefault(); if (!wrong) finish(true); }
        if (event.key === 'Escape') { event.preventDefault(); finish(false); }
      }} />
    {wrong ? <span id={saysWrong} role="alert" className={floats ? styles.floats : styles.wrong}>{wrong}</span> : null}
  </>;
}
