/**
 * A few words of one's own about something, kept as they are written: a moment after the last of them, and as one goes
 * on to something else. There is no button to press for it.
 */
import * as React from 'react';
import css from './roles.module.css';

export function KeptText({ label, value, placeholder, most = 2000, onKeep, data }: {
  label: string; value: string; placeholder: string; most?: number;
  onKeep: (next: string) => unknown;
  /** what a test finds it by */
  data?: Readonly<Record<`data-${string}`, string>>;
}) {
  const [text, setText] = React.useState(value);
  const kept = React.useRef(value);
  const now = React.useRef(text);
  now.current = text;
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  /* written elsewhere meanwhile (the canvas, an agent, another window), and not here */
  React.useEffect(() => { if (value === kept.current) return; if (now.current.trim() === kept.current) setText(value); kept.current = value; }, [value]);
  const keep = React.useCallback(() => {
    clearTimeout(timer.current);
    const next = now.current.trim();
    if (next === kept.current) return;
    kept.current = next;
    void onKeep(next);
  }, [onKeep]);
  const last = React.useRef(keep);
  last.current = keep;
  React.useEffect(() => () => last.current(), []);
  return (
    <label>
      <span className={css.label}>{label}</span>
      <textarea value={text} maxLength={most} placeholder={placeholder} {...data} onBlur={keep}
        onChange={(event) => { setText(event.target.value); clearTimeout(timer.current); timer.current = setTimeout(() => last.current(), 900); }} />
    </label>
  );
}
