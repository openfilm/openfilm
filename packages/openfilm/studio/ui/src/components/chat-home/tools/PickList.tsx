/**
 * One of a list, from a button with an arrow: a language, a service. The list hangs under its button, no longer than eight
 * lines, the rest scrolled; a long one is looked through by typing.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useT } from '@/i18n';
import { found } from '@/lib/home-tools';
import bits from './bits.module.css';
import css from './PickList.module.css';

export interface PickOption { id: string; name: string; /** at its end */ hint?: string; /** found by these too */ more?: string }
const LONG = 10, GAP = 4, EDGE = 12, WIDTH = 216, HIGH = 316;

export function PickList({ id, words, label, options, value, on, onChange, find }: { /** which of the lists beside each other it is */ id?: string; words: string; label: string; options: readonly PickOption[]; value: string; /** something other than all of it is chosen */ on?: boolean; onChange: (id: string) => void; /** what stands in its empty search */ find?: string }) {
  const button = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const close = (back: boolean) => { setOpen(false); if (back) button.current?.focus({ preventScroll: true }); };
  return <>
    <button ref={button} type="button" className={`${bits.words} ${css.button}`} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${words}`} title={label} data-sift-by={id} data-chosen={on ? '' : undefined} data-on={open ? '' : undefined} onClick={() => setOpen(!open)}><span>{words}</span><ChevronDown strokeWidth={1.7} aria-hidden /></button>
    {open ? <List button={button} label={label} options={options} value={value} find={find ?? label} onPick={(id) => { close(true); if (id !== value) onChange(id); }} onClose={close} /> : null}
  </>;
}

function List({ button, label, options, value, find, onPick, onClose }: { button: React.RefObject<HTMLButtonElement | null>; label: string; options: readonly PickOption[]; value: string; find: string; onPick: (id: string) => void; onClose: (back: boolean) => void }) {
  const t = useT(), id = React.useId();
  const [asked, setAsked] = React.useState(''), words = asked.trim();
  const some = words ? found(options, words, ({ name, more }) => ({ name, more: more ?? '' })) : options;
  const [at, setAt] = React.useState(value), here = some.find((one) => one.id === at) ?? some[0];
  const root = React.useRef<HTMLDivElement>(null), list = React.useRef<HTMLDivElement>(null), input = React.useRef<HTMLInputElement>(null);
  const latest = React.useRef(onClose);
  latest.current = onClose;
  React.useLayoutEffect(() => {
    const stand = () => {
      const box = root.current, from = button.current?.getBoundingClientRect();
      if (!box || !from) return;
      const under = innerHeight - from.bottom - GAP - EDGE, over = from.top - GAP - EDGE, up = under < Math.min(HIGH, box.scrollHeight) && over > under;
      box.style.maxHeight = `${Math.min(HIGH, up ? over : under)}px`;
      box.style.left = `${Math.max(EDGE, Math.min(from.right - WIDTH, innerWidth - WIDTH - EDGE))}px`;
      box.style.top = up ? 'auto' : `${from.bottom + GAP}px`;
      box.style.bottom = up ? `${innerHeight - from.top + GAP}px` : 'auto';
    };
    stand();
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'center' });
    (input.current ?? root.current)?.focus({ preventScroll: true });
    const press = ({ target }: PointerEvent) => { if (target instanceof Node && !root.current?.contains(target) && !button.current?.contains(target)) latest.current(false); };
    const leave = () => latest.current(false);
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('resize', leave);
    return () => { window.removeEventListener('pointerdown', press, true); window.removeEventListener('resize', leave); };
  }, [button]);
  const step = (by: number) => {
    if (!some.length) return;
    setAt(some[(Math.max(0, some.findIndex((one) => one === here)) + by + some.length) % some.length]!.id);
    requestAnimationFrame(() => list.current?.querySelector('[data-here]')?.scrollIntoView({ block: 'nearest' }));
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') step(event.key === 'ArrowDown' ? 1 : -1);
    else if (event.key === 'Enter') { if (here) onPick(here.id); }
    else if (event.key === 'Escape') onClose(true);
    else if (event.key === 'Tab') onClose(true);
    else return;
    event.preventDefault();
  };
  return createPortal(
    <div ref={root} className={`of-menu ${css.list}`} style={{ width: WIDTH }} role="dialog" aria-label={label} tabIndex={-1} data-pick-list="" onKeyDown={onKeyDown}
      onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
      {options.length > LONG ? <label><Search strokeWidth={1.8} aria-hidden /><input ref={input} value={asked} placeholder={find} aria-label={find} spellCheck={false} role="combobox" aria-expanded aria-controls={id} aria-activedescendant={here ? `${id}-${here.id}` : undefined}
        onChange={({ target }) => { setAsked(target.value); setAt(''); list.current?.scrollTo({ top: 0 }); }} /></label> : null}
      <div ref={list} id={id} role="listbox" aria-label={label}>
        {some.map((one) => (
          <div key={one.id} id={`${id}-${one.id}`} role="option" aria-selected={one.id === value} data-pick={one.id || 'all'} data-here={one === here ? '' : undefined} onPointerMove={() => { if (one !== here) setAt(one.id); }} onClick={() => onPick(one.id)}>
            <span>{one.name}</span>{one.hint ? <small>{one.hint}</small> : null}{one.id === value ? <Check strokeWidth={2} aria-hidden /> : <i />}
          </div>
        ))}
        {some.length ? null : <p>{t('homeTools.notFound').replace('{q}', words)}</p>}
      </div>
    </div>,
    document.body,
  );
}
