/**
 * A field that opens a menu of choices, drawn as Studio's own menus are (a card in the panel's colors, the chosen one
 * checked), in place of the browser's own list: that one is drawn by the system, light in a dark Studio, and with
 * the field's text color it read as if every choice were disabled. Choices may come in groups, each under a small
 * heading. The arrow keys move through them, Enter picks, Esc closes. With `onPreview`, the choice under the pointer (or
 * the keys) is shown on the picture before it is picked (a font, a blend mode); closing without a pick
 * takes it back (`onRevert`).
 */
import React from 'react';
import { Check, ChevronDown, ChevronsUpDown } from 'lucide-react';
import { Popover } from './Popover';

/**
 * `sub`: a second line under the name (what it is for); `makes`: what it comes to, quiet at the row's end (1080P …
 * 1920 × 1080); `mark`: the same drawn (a ratio's shape); `shown`: what the closed field says of it, when that is not
 * its name; `disabled`: shown, not to be picked (this computer can't).
 */
export type MenuChoice = { value: string; label: string; sub?: string; makes?: string; mark?: React.ReactNode; shown?: string; disabled?: boolean };
export type MenuGroup = { label?: string; choices: MenuChoice[] };

export function MenuSelect({
  label, value, groups, onPick, onPreview, onRevert, disabled = false, className = '', size = 'sm', prefix, detail, menuWidth = 'trigger', block = true, layer = 10000, ...triggerProps
}: {
  /** what it chooses, for screen readers (the field shows the choice) */
  label: string;
  value: string;
  groups: MenuGroup[];
  onPick: (value: string) => void;
  /** Show a choice before it is picked (hovered, or reached with the keys). */
  onPreview?: (value: string) => void;
  /** Take the shown choice back: the menu closed without a pick, or the pointer left the list. */
  onRevert?: () => void;
  disabled?: boolean;
  className?: string;
  /** `xs`: compact motion rows; `sm`: inspector fields; `md`: dialogs; `lg`: a Settings row's field (SettingsSelect's size);
   *  `field`: a popup button in a dialog's inspector (a quiet fill, no line, the up-and-down mark), its words centred
   *  as its column's segmented controls have theirs: the choice in the left half, `detail` in the right. */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'field';
  /** A word or a small icon before the choice (Blend), as the inspector's other fields have their mark. */
  prefix?: React.ReactNode;
  /** What the choice makes, quiet at the field's end (1080p … 1920 × 1080); in a `field`, centred in its right half, and
   *  left out when the two do not fit (the choice is never cut for it). */
  detail?: string;
  /** Long choices can size the open menu independently of a compact field. */
  menuWidth?: 'trigger' | 'content';
  /** Compact motion controls keep their intrinsic width; other fields fill their column. */
  block?: boolean;
  /** Menus opened inside an overlay stay above that overlay. */
  layer?: number;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'value' | 'onChange' | 'onClick' | 'onKeyDown' | 'size' | 'prefix' | 'children'>) {
  const [open, setOpen] = React.useState(false);
  const [width, setWidth] = React.useState(0);
  const [active, setActive] = React.useState(-1);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const all = React.useMemo(() => groups.flatMap((g) => g.choices), [groups]);
  const current = all.find((c) => c.value === value);
  /* a choice is shown on the picture (onPreview), not picked yet. What was chosen when the menu opened: the field
     reads what is on the picture, so while a choice is shown, `value` is that one */
  const previewing = React.useRef(false);
  const origin = React.useRef(value);
  if (!open) origin.current = value;
  const show = (choice: MenuChoice | undefined) => {
    if (!onPreview) return;
    if (choice && choice.value !== origin.current) { previewing.current = true; onPreview(choice.value); }
    else if (previewing.current) { previewing.current = false; onRevert?.(); }
  };
  /* closed without a pick: what was shown goes */
  React.useEffect(() => {
    if (!open && previewing.current) { previewing.current = false; onRevert?.(); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  /* opened: at least as wide as the field, the chosen one in view and lit for the keys */
  React.useLayoutEffect(() => {
    if (!open) return;
    setWidth(triggerRef.current?.getBoundingClientRect().width ?? 0);
    setActive(Math.max(0, all.findIndex((c) => c.value === value)));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (!open || active < 0) return;
    /* the list's own scroll only: scrollIntoView would also scroll what the field is in (a dialog's body) */
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!list || !item) return;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [open, active]);

  const pick = (choice: MenuChoice) => {
    if (choice.disabled) return;
    /* picked: the preview is the pick now (a pick of the one chosen before only takes the preview back) */
    const changed = choice.value !== origin.current;
    if (changed) previewing.current = false;
    setOpen(false);
    triggerRef.current?.focus();
    if (changed) onPick(choice.value);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(true); }
      return;
    }
    const go = (i: number) => { e.preventDefault(); setActive(i); show(all[i]); };
    if (e.key === 'ArrowDown') go(Math.min(all.length - 1, active + 1));
    else if (e.key === 'ArrowUp') go(Math.max(0, active - 1));
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
    else if ((e.key === 'Enter' || e.key === ' ') && all[active]) { e.preventDefault(); pick(all[active]); }
    else if (e.key === 'Tab') setOpen(false);
  };

  let index = -1;
  return (
    <Popover open={open && !disabled} onOpenChange={(next) => setOpen(next && !disabled)} placement="auto" clampToViewport block={block} layer={layer} trigger={(
      <button
        {...triggerProps}
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        data-value={value}
        aria-expanded={open}
        disabled={disabled}
        /* the popover keeps focus where it was on a press: the keys need it here */
        onClick={(e) => e.currentTarget.focus()}
        onKeyDown={onKeyDown}
        className={size === 'field' ? `relative flex h-[26px] min-w-0 flex-1 items-center rounded-[7px] bg-[var(--bg-field)] px-6 text-[13px] text-[var(--text)] shadow-[0_0_0_0.5px_rgba(0,0,0,0.1),0_1px_1.5px_rgba(0,0,0,0.06)] outline-none transition-colors hover:bg-[var(--bg-pressed)] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.09),0_0_0_0.5px_rgba(0,0,0,0.5),0_1px_1.5px_rgba(0,0,0,0.3)] focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--accent)_45%,transparent)] disabled:opacity-50 ${open ? 'ring-2 ring-[color-mix(in_srgb,var(--accent)_45%,transparent)]' : ''} ${className}` : `flex min-w-0 flex-1 items-center gap-1.5 border text-left text-[var(--text)] ${size === 'xs' ? 'h-[18px] rounded-[4px] border-[var(--dock-line)] bg-transparent pl-1.5 pr-1 text-[11px] hover:bg-[var(--bg-hover)]' : size === 'lg' ? 'h-10 gap-2 rounded-[8px] border-[var(--border)] bg-transparent pl-3 pr-2.5 text-[14px] hover:border-[var(--border-strong)]' : `border-[var(--border)] bg-[var(--bg-field)] ${size === 'md' ? 'h-9 rounded-lg pl-3 pr-2 text-[13px]' : 'h-7 rounded-md pl-2 pr-1.5 text-[11px]'}`} outline-none transition ${size === 'lg' ? '' : 'hover:border-[var(--text-faint)]'} focus-visible:border-[var(--accent)] disabled:opacity-50 ${open ? (size === 'lg' ? 'border-[var(--text-muted)]' : 'border-[var(--accent)]') : ''} ${className}`}
      >
        {size === 'field' ? (
          <>
            {/* two halves, each centred in its own: the choice on the left, what it makes on the right (the mark's room
                kept on both sides); a choice alone takes the whole, and what does not fit beside the choice wraps onto
                a second line, out of sight */}
            <span className="flex h-full min-w-0 flex-1 flex-wrap content-start gap-x-1 overflow-hidden leading-[26px]">
              <span className="min-w-max flex-[1_0_0] whitespace-nowrap text-center tabular-nums">
                {prefix ? <span className="mr-1.5 text-[10.5px] text-[var(--text-faint)]">{prefix}</span> : null}
                {current?.label ?? value}
              </span>
              {detail ? <span className="min-w-max flex-[1_0_0] whitespace-nowrap text-center text-[12px] tabular-nums text-[var(--text-muted)]">{detail}</span> : null}
            </span>
            <ChevronsUpDown size={12} aria-hidden className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-faint)]" />
          </>
        ) : (
          <>
            {prefix ? <span className="shrink-0 whitespace-nowrap text-[10.5px] text-[var(--text-faint)]">{prefix}</span> : null}
            <span className="min-w-0 flex-1 truncate">{current?.shown ?? current?.label ?? value}</span>
            {detail ? <span className="shrink-0 whitespace-nowrap text-[12px] tabular-nums text-[var(--text-muted)]">{detail}</span> : null}
            <ChevronDown size={size === 'lg' ? 15 : 12} aria-hidden className={`shrink-0 ${size === 'lg' ? 'text-[var(--text-muted)]' : 'text-[var(--text-faint)]'} transition-transform ${open ? 'rotate-180' : ''}`} />
          </>
        )}
      </button>
    )}>
      <div
        ref={listRef}
        data-film-inspector=""
        role="listbox"
        aria-label={label}
        onKeyDown={onKeyDown}
        onMouseLeave={() => show(undefined)}
        /* the popup menu (globals.css .of-menu) */
        className="of-menu relative overflow-y-auto"
        style={{
          width: menuWidth === 'content' ? 'max-content' : Math.max(width, 160),
          minWidth: Math.max(width, 160),
          maxWidth: 'calc(100vw - 24px)',
          maxHeight: 'min(320px, var(--popover-max-h, 320px))',
        }}
      >
        {groups.map((group, g) => (
          <div key={group.label ?? g} role="group" aria-label={group.label}>
            {g > 0 ? <div aria-hidden className="of-menu-sep" /> : null}
            {group.label ? <div className="of-menu-header">{group.label}</div> : null}
            {group.choices.map((choice) => {
              index += 1;
              const i = index;
              const chosen = choice.value === value;
              return (
                <button
                  key={choice.value}
                  type="button"
                  role="option"
                  aria-selected={chosen}
                  data-index={i}
                  data-value={choice.value}
                  onMouseEnter={() => { setActive(i); show(choice); }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(choice)}
                  data-active={i === active ? '' : undefined}
                  data-two-line={choice.sub ? '' : undefined}
                  disabled={choice.disabled}
                  className="of-menu-item"
                >
                  {choice.sub ? (
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{choice.label}</span>
                      <span className="of-menu-sub">{choice.sub}</span>
                    </span>
                  ) : <span className="min-w-0 flex-1 truncate">{choice.label}</span>}
                  {choice.makes ? <span className="of-menu-hint tabular-nums">{choice.makes}</span> : null}
                  {/* the mark's room kept, so what the choices come to is one column */}
                  {choice.mark ? <span aria-hidden className="of-menu-hint flex w-9 justify-center">{choice.mark}</span> : null}
                  {(choice.makes || choice.mark) && !chosen ? <span aria-hidden className="w-4 shrink-0" /> : null}
                  {chosen ? <Check aria-hidden /> : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </Popover>
  );
}
