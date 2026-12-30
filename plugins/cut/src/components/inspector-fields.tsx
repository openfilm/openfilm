/**
 * The inspector's fields, one kind of control per kind of value, the same wherever a value shows: a number (dragged
 * by its mark, stepped by the arrow keys, typed with arithmetic and units — see lib/field-input), a slider beside a
 * number for what is judged by eye, a row of choices, a color, a menu, a switch with what it brings under it. Each has a
 * row: its name, then its controls. And the section they sit in: titled, with an action or two beside its title.
 *
 * Every number field **paints first, then writes**: while it is dragged or typed only the picture changes
 * (`onPreview`); letting go, Enter, Tab or leaving the field commits (`onCommit`); Esc gives up (`onRevert`).
 *
 * A field may stand for several things at once (several clips): it then says "Mixed" when they differ, and what is
 * typed or dragged goes to each — `apply` turns each one's own value into its new one (`+20` moves each by 20).
 */
import * as React from 'react';
import { ChevronDown, Pencil, RotateCcw, X } from 'lucide-react';

import { useT } from 'openfilm/studio/react';
import { applyFieldInput, parseFieldInput, type FieldContext } from '../lib/field-input';
import { scrubFromDrag } from '../lib/inspect-scrub';
import { MIXED, type Mixed } from '../lib/mixed';
import { metricCss, parseMetric, showMetric, stepMetric, type Metric, type MetricKind } from '../lib/type-metrics';
import { ColorPicker, MenuSelect, Popover, Tooltip } from 'openfilm/studio/ui';
import { inspectorFieldVisible } from '../lib/inspector-sections';
import { InspectorEditable, InspectorWorkspaceContext, requestInspectorSection, useSectionShown } from './InspectorWorkspace';
import styles from './inspector-fields.module.css';

/* ───────────────────────────── skin ───────────────────────────── */

/** A field: one light fill, no border; the accent ring on focus. */
export const FIELD = `group/field ${styles.field}`;
export const INPUT = styles.input!;
/** The inspector's styles, for what its sections draw themselves. */
export const fieldStyles = styles;
export const ICON = 14;

export { MIXED, type Mixed };

/** Turns a thing's own value into its new one (one value typed for all, or a change of each). */
export type FieldApply = (base: number) => number;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/* ───────────────────────────── section ───────────────────────────── */

/** Show a section (a clip menu's Mask opens the inspector there); `data-section` finds it to scroll to. */
export function openSection(id: string): void {
  requestInspectorSection(id);
}

/**
 * A section, shown on its tab and page (lib/inspector-sections): `aside` holds its actions (reset, add) beside its
 * title. `bare`: what it is, its tab or its page says; no title then.
 */
export function Section({
  id, title, aside, bare = false, children,
}: {
  /** Which section: its place in the inspector goes by it. */
  id: string;
  title: string;
  aside?: React.ReactNode;
  bare?: boolean;
  children: React.ReactNode;
}) {
  const workspace = React.useContext(InspectorWorkspaceContext);
  const register = workspace?.register;
  const remove = workspace?.remove;
  React.useLayoutEffect(() => {
    register?.(id);
    return () => remove?.(id);
  }, [id, register, remove]);
  const shown = useSectionShown(id);
  return (
    <section data-section={id} hidden={!shown} {...(bare ? { 'aria-label': title } : {})} className={styles.sec}>
      <InspectorEditable>
        {bare ? null : (
          <div className={styles.head}>
            <h4>{title}</h4>
            {aside}
          </div>
        )}
        <div className={styles.rows}>{children}</div>
      </InspectorEditable>
    </section>
  );
}

/** The small button beside a section's title or a row's name (add, remove, a lock). */
export function SectionAction({ label, onClick, children, disabled, pressed }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean; pressed?: boolean }) {
  return (
    <Tooltip label={label}>
      <button type="button" aria-label={label} onClick={onClick} disabled={disabled} className={styles.act} {...(pressed == null ? {} : { 'aria-pressed': pressed })}>
        {children}
      </button>
    </Tooltip>
  );
}

/** Puts a section back as it was: there only once something in it was changed. */
export function ResetAction({ label, show, onClick }: { label?: string; show: boolean; onClick: () => void }) {
  const t = useT();
  return show ? <SectionAction label={label ?? t('plugin.cut.inspector.resetSection')} onClick={onClick}><RotateCcw size={13} /></SectionAction> : null;
}

/* ───────────────────────────── rows ───────────────────────────── */

/**
 * A row: its name, then its controls side by side. `aux`: a small button at the end of the name (a lock, each corner its
 * own); `nav`: the property's keyframe mark, in the margin before it; `top`: the name stays at the first of several lines.
 */
export function FieldRow({ label, aux, nav, top = false, title, onNameDoubleClick, children, ...rest }: {
  label: React.ReactNode;
  aux?: React.ReactNode;
  nav?: React.ReactNode;
  top?: boolean;
  title?: string;
  onNameDoubleClick?: () => void;
  children: React.ReactNode;
} & { [data: `data-${string}`]: string | undefined }) {
  return (
    <div className={`${styles.row} ${top ? styles.top : ''}`} {...rest}>
      {nav}
      <div className={styles.name}>
        <span title={title ?? (typeof label === 'string' ? label : undefined)} onDoubleClick={onNameDoubleClick}>{label}</span>
        {aux}
      </div>
      <div className={styles.controls}>{children}</div>
    </div>
  );
}

/** Fields side by side, with no name before them (two by default). */
export function Row({ children, cols = 2 }: { children: React.ReactNode; cols?: 2 | 3 }) {
  return <div style={{ display: 'grid', gap: 8, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>{children}</div>;
}

/** A line in small gray words: what a control does not say itself. */
export function Note({ children, bad = false, className = '', ...rest }: { children: React.ReactNode; bad?: boolean } & React.HTMLAttributes<HTMLParagraphElement> & { [data: `data-${string}`]: string | undefined }) {
  return <p {...rest} className={`${styles.note} ${bad ? styles.bad : ''} ${className}`}>{children}</p>;
}

/** On or off, the whole row to click; what it brings (`children`) is under it while it is on. */
export function ToggleRow({ label, name = label, title, on, onChange, disabled, children }: {
  label: string;
  /** What it is called to a screen reader, where the row says less. */
  name?: string;
  /** Why it cannot be turned on now, said under the pointer. */
  title?: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div>
      <button type="button" role="switch" aria-label={name} aria-checked={on} title={title} disabled={disabled} onClick={() => onChange(!on)} className={styles.toggle}>
        <span>{label}</span>
        <span aria-hidden className={styles.switch}><i /></span>
      </button>
      {on && children ? <div className={styles.more}>{children}</div> : null}
    </div>
  );
}

/** Things each on or off, three a row: a picture of what it does and its name. What one brings is in its `Settings`. */
export function Switches({ label, items }: {
  label: string;
  items: { id: string; label: string; icon: React.ReactNode; on: boolean; onChange: (on: boolean) => void; disabled?: boolean; title?: string }[];
}) {
  return (
    <div role="group" aria-label={label} className={styles.switches}>
      {items.map((one) => (
        <button key={one.id} type="button" role="switch" aria-label={one.label} aria-checked={one.on} disabled={one.disabled} data-effect={one.id}
          title={one.title ?? one.label} onClick={() => one.onChange(!one.on)}>
          {one.icon}
          <span>{one.label}</span>
        </button>
      ))}
    </div>
  );
}

/** What one that is on has to set, under its name. */
export function Settings({ label, children }: { label: string; children: React.ReactNode }) {
  return <div role="group" aria-label={label} className={styles.settings}><h5>{label}</h5>{children}</div>;
}

/** The groups with an `id`, open or closed as they were left: the next clip's are the same. */
const foldsLeft = new Map<string, boolean>();

/**
 * A group that opens under its name; `note` says what is in it while it is closed (how many were changed). With an
 * `id` it stays as it was left from one clip to the next; `start`: open until it is closed.
 */
export function Fold({ id, label, note, start = false, children }: { id?: string; label: string; note?: string; start?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(() => (id ? foldsLeft.get(id) : undefined) ?? start);
  const turn = () => {
    setOpen(!open);
    if (id) foldsLeft.set(id, !open);
  };
  return (
    <div {...(id ? { 'data-fold': id } : {})}>
      <button type="button" aria-expanded={open} onClick={turn} className={styles.fold}>
        <span>{label}</span>
        {note ? <small>{note}</small> : null}
        <ChevronDown size={13} aria-hidden />
      </button>
      {open ? <div className={styles.more}>{children}</div> : null}
    </div>
  );
}

/** Pictures to choose from, `cols` a row, each `ratio` as wide as it is high. */
export function Tiles({ cols = 4, ratio, label, children, ...rest }: { cols?: number; ratio?: number; label: string; children: React.ReactNode } & { [data: `data-${string}`]: string | undefined }) {
  return <div role="group" aria-label={label} className={styles.tiles} style={{ '--n': cols, ...(ratio ? { '--ratio': ratio } : {}) } as React.CSSProperties} {...rest}>{children}</div>;
}

/** One of them: what it looks like and its name. `after`: what lies over it (rename, delete). */
export function Tile({ label, on, onPick, onHover, children, after, name, title, ...rest }: {
  label: React.ReactNode;
  on: boolean;
  onPick: () => void;
  /** The pointer comes over it, and leaves: it plays then. */
  onHover?: (over: boolean) => void;
  children: React.ReactNode;
  after?: React.ReactNode;
  /** Its name to a screen reader, where `label` is not words. */
  name?: string;
  title?: string;
} & { [data: `data-${string}`]: string | undefined }) {
  return (
    <div className={styles.tile} {...(on ? { 'data-on': '' } : {})} {...(onHover ? { onMouseEnter: () => onHover(true), onMouseLeave: () => onHover(false) } : {})} {...rest}>
      <button type="button" aria-pressed={on} onClick={onPick} {...(name ? { 'aria-label': name } : {})} title={title ?? (typeof label === 'string' ? label : undefined)}>
        <span className={styles.face}>{children}</span>
        {typeof label === 'string' ? <em>{label}</em> : null}
      </button>
      {typeof label === 'string' ? null : label}
      {after}
    </div>
  );
}

/**
 * A tile of something a person saved: two small buttons over it rename it, in place of its name, and delete it.
 * `renaming`: its name is there to be typed over from the start (it was saved just now).
 */
export function OwnTile({ name, words, renaming = false, on, onPick, onHover, onRename, onRemove, children, ...rest }: {
  name: string;
  words: { rename: string; remove: string };
  renaming?: boolean;
  on: boolean;
  onPick: () => void;
  onHover?: (over: boolean) => void;
  onRename: (name: string) => void;
  onRemove: () => void;
  children: React.ReactNode;
} & { [data: `data-${string}`]: string | undefined }) {
  const [draft, setDraft] = React.useState<string | null>(null);
  React.useEffect(() => { if (renaming) setDraft(name); }, [renaming]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = (keep: boolean) => {
    const next = draft?.trim();
    setDraft(null);
    if (keep && next && next !== name) onRename(next);
  };
  return (
    <Tile {...rest} name={name} title={name} on={on} onPick={onPick} {...(onHover ? { onHover } : {})}
      label={draft === null ? name : (
        <input type="text" aria-label={words.rename} value={draft} maxLength={40} autoFocus onFocus={(e) => e.currentTarget.select()} onChange={(e) => setDraft(e.target.value)} onBlur={() => done(true)}
          onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Enter') done(true); else if (e.key === 'Escape') { e.stopPropagation(); done(false); } }} className={`of-rename ${styles.rename}`} />
      )}
      after={(
        <div className={styles.over}>
          <button type="button" aria-label={words.rename} title={words.rename} onClick={() => setDraft(name)}><Pencil size={10} /></button>
          <button type="button" aria-label={words.remove} title={words.remove} onClick={onRemove}><X size={11} /></button>
        </div>
      )}>
      {children}
    </Tile>
  );
}

/** Shapes to choose from, each drawn in its proportions (`w` × `h`, px of a 20 px high row). */
export function Shapes({ label, value, options, onChange }: {
  label: string;
  value: string | Mixed;
  options: { value: string; label: string; w: number; h: number; dashed?: boolean }[];
  onChange: (next: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={styles.shapes} style={{ '--n': options.length } as React.CSSProperties}>
      {options.map((one) => (
        <button key={one.value} type="button" role="radio" aria-checked={one.value === value} onClick={() => onChange(one.value)} title={one.label}>
          <span><i aria-hidden className={one.dashed ? styles.dashed : ''} style={{ width: one.w, height: one.h }} /></span>
          <em>{one.label}</em>
        </button>
      ))}
    </div>
  );
}

/** Buttons that each do a thing, on one fill (align, flip). `on` marks one that stays. */
export function IconGroup({ label, items }: { label: string; items: { id: string; label: string; icon: React.ReactNode; onClick: () => void; on?: boolean; disabled?: boolean }[] }) {
  return (
    <div role="group" aria-label={label} className={styles.icons}>
      {items.map((one) => (
        <Tooltip key={one.id} label={one.label}>
          <button type="button" aria-label={one.label} disabled={one.disabled} onClick={one.onClick} {...(one.on == null ? {} : { 'aria-pressed': one.on })}>{one.icon}</button>
        </Tooltip>
      ))}
    </div>
  );
}

/** Common values, one click each. */
export function Chips({ label, items, value, onPick, min = -Infinity }: { label: string; items: { value: number; label: string }[]; value: number | null; onPick: (n: number) => void; min?: number }) {
  return (
    <div role="group" aria-label={label} className={styles.chips} style={{ '--n': items.length } as React.CSSProperties}>
      {items.map((one) => (
        <button key={one.value} type="button" aria-pressed={value != null && Math.abs(one.value - value) < 0.005} disabled={one.value < min} data-chip={one.value} onClick={() => onPick(one.value)}>{one.label}</button>
      ))}
    </div>
  );
}

/** How far something being made is (0–1), or that it is under way (no number). */
export function Progress({ label, value }: { label: string; value?: number | null }) {
  return (
    <div role="progressbar" aria-label={label} className={styles.progress} {...(value == null ? {} : { 'aria-valuenow': Math.round(value * 100), 'aria-valuemin': 0, 'aria-valuemax': 100 })}>
      <i {...(value == null ? {} : { style: { width: `${Math.max(0, Math.min(1, value)) * 100}%` } })} />
    </div>
  );
}

/* ───────────────────────────── number ───────────────────────────── */

/** The unit marks a field takes when typed, by the unit it shows. */
function unitMarks(unit: string | undefined): string[] {
  if (unit === '°') return ['°', 'deg'];
  if (unit === '×') return ['×', 'x'];
  return [];
}

/** The fields in the panel a Tab goes between, in order. */
function stepFocus(from: HTMLInputElement, back: boolean): void {
  const panel = from.closest('[data-film-inspector]');
  if (!panel) return;
  const fields = [...panel.querySelectorAll<HTMLInputElement>('input[data-insp-field]')].filter((el) => !el.matches(':disabled') && inspectorFieldVisible(el));
  const at = fields.indexOf(from);
  const next = fields[at + (back ? -1 : 1)];
  if (next) { next.focus(); next.select(); } else from.blur();
}

/**
 * A number: drag the mark on its left sideways (Shift ten times coarser, Alt ten times finer), click into it to
 * type; ↑↓ a step (Shift ×10, Alt ×0.1); Tab and Shift+Tab to the next and the one before; Enter keeps, Esc gives up.
 * Typed: `1440/2`, `+20`, `-=20`, `*2`, `50%` (of `ctx.percent`), `12f`, `2.5s` (a time field), `px` dropped; `-20`
 * is -20 where the field goes below zero (`min` under 0, or none), and 20 less where it does not (field-input.ts).
 */
export function NumField({
  label, prefix, word, value, valueAttrs, describedBy, onCommit, onPreview, onRevert, step = 1, min, max, unit, placeholder, ctx, format, bare, disabled, trailing,
}: {
  label: string;
  valueAttrs?: Record<`data-${string}`, string | undefined>;
  describedBy?: string;
  /** The mark at the left, the drag handle: a letter or a small glyph (the label's first letter by default). */
  prefix?: React.ReactNode;
  /** The whole label as the mark, for fields whose first letter says nothing (Start, Duration, In point, Speed). */
  word?: boolean;
  value: number | undefined | Mixed;
  /** `n`: the new value of a field that stands for one thing; `apply`: each thing's, for several. */
  onCommit: (n: number, apply: FieldApply) => void;
  onPreview?: (n: number, apply: FieldApply) => void;
  /**
   * Takes the preview back off the picture. Esc, an interrupted drag and an unreadable entry left behind all come
   * here — or the picture keeps a look the film does not have. Without it, the old value is previewed again.
   */
  onRevert?: () => void;
  step?: number;
  min?: number;
  max?: number;
  /** The gray unit after the number (`%`, `s`, `°`, `px`). Shown only; the value does not include it. */
  unit?: string;
  placeholder?: string;
  /** How what is typed reads (what 100% is, whether it is a time); `%` fields take their own unit anyway. */
  ctx?: FieldContext;
  /** How the value is shown (a timecode); typed back through `ctx`. */
  format?: (n: number) => string;
  /** No mark at the left (the number beside a slider): dragged by the slider instead. */
  bare?: boolean;
  disabled?: boolean;
  /** At the right end, after the unit: a menu of common values (font sizes). */
  trailing?: React.ReactNode;
}) {
  const t = useT();
  const mixed = value === MIXED;
  const num = typeof value === 'number' ? value : undefined;
  const shown = React.useCallback((n: number | undefined) => (n == null ? '' : format ? format(n) : String(round3(n))), [format]);
  const [raw, setRaw] = React.useState(shown(num));
  const [focused, setFocused] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const drag = React.useRef<{ x: number; start: number; moved: boolean } | null>(null);
  /* Whether the text was typed, or is the field's own (the value from outside, or after an arrow or a drag). */
  const typed = React.useRef(false);
  /* while typing, don't follow the value from outside — a preview's re-render would overwrite the half-typed number;
     while dragging the mark neither: the outside value is this preview measured back, and following it jitters */
  React.useEffect(() => {
    if (focused || dragging) return;
    typed.current = false;
    /* only another text is set: a `format` made anew at each render would ask for one more render each time */
    const next = shown(num);
    if (next !== raw) setRaw(next);
  }, [num, mixed, focused, dragging, shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const clamp = (n: number) => round3(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n)));
  const context: FieldContext = { negative: (min ?? -Infinity) < 0, ...(unit === '%' ? { percent: 'self' as const } : {}), ...ctx, units: unitMarks(unit) };
  /** What `text` does to a value, or null when it does not read. */
  const applyOf = (text: string): FieldApply | null => {
    const input = parseFieldInput(text, context);
    return input ? (base) => clamp(applyFieldInput(input, base)) : null;
  };
  const previewed = React.useRef(false);
  /* Where an edit started and where its preview stands. A measured value (a place, a size) follows the preview from
     outside, so a change (`+20`) is worked out from the start: from the value now, every key typed makes it again. */
  const from = React.useRef(0);
  const at = React.useRef(0);
  /* Esc gives up, and the blur that follows must not commit (it may come before the reverted value has rendered) */
  const cancelled = React.useRef(false);
  const began = () => (previewed.current ? from.current : num ?? 0);
  const stood = () => (previewed.current ? at.current : num ?? 0);
  /** What the field's text does to a value, or null when it does not read. Only typed text is a change: the field's
   *  own `-20` is the value it stands at, not "20 less". */
  const textApply = (): FieldApply | null => {
    const input = raw.trim() === '' ? null : parseFieldInput(raw, context);
    if (!input) return null;
    if (typed.current || 'set' in input) return (base) => clamp(applyFieldInput(input, base));
    const value = stood();
    return () => value;
  };
  /** The value the field stands at: what its text reads as, or else the value shown. */
  const standing = () => textApply()?.(began()) ?? stood();
  const preview = (apply: FieldApply) => {
    if (!previewed.current) from.current = num ?? 0;
    previewed.current = true;
    at.current = apply(from.current);
    onPreview?.(at.current, apply);
  };
  const revert = () => {
    typed.current = false;
    setRaw(shown(num));
    if (!previewed.current) return;
    previewed.current = false;
    if (onRevert) onRevert();
    else if (num != null) onPreview?.(num, () => num);
  };
  const finish = (apply: FieldApply) => {
    const next = apply(began());
    typed.current = false;
    setRaw(mixed ? '' : shown(next));
    /* once previewed, always commit: the preview moved the layer, so the measured value already equals the new one,
       and comparing against it would swallow the change — moved on the picture, never written */
    const wasPreviewed = previewed.current;
    previewed.current = false;
    if (mixed || next !== num || wasPreviewed) onCommit(next, apply);
  };
  const commit = () => {
    /* left as it was shown: nothing typed (a timecode shows frames, and reading it back would move a time to one) */
    if (raw === shown(num) && !previewed.current) return;
    /* A slider's asynchronous commit can arrive while its number has focus. Text nobody typed here is the old
       outside value, not an edit: follow the new value instead of writing the old one back on blur. */
    if (!typed.current && !previewed.current) {
      setRaw(mixed ? '' : shown(num));
      return;
    }
    const apply = textApply();
    if (!apply) { revert(); return; }
    finish(apply);
  };
  /* a drag or an arrow on several things: a change of each, shown as typed (`+12`, `-=12`: `-12` may be a value) and
     read as typed */
  const relText = (d: number) => (d >= 0 ? `+${round3(d)}` : `-=${round3(-d)}`);
  const scrubTo = (d: { start: number }, dx: number, mods: { shift: boolean; alt: boolean }): FieldApply => {
    if (mixed) {
      const delta = scrubFromDrag(0, dx, step, mods);
      typed.current = true;
      setRaw(relText(delta));
      return (base) => clamp(base + delta);
    }
    const next = clamp(scrubFromDrag(d.start, dx, step, mods));
    typed.current = false;
    setRaw(shown(next));
    return () => next;
  };
  /* the whole field is dragged, not only its mark: a press that does not move puts the caret in it; once it is there,
     the pointer is the text's */
  const cancelDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    revert();
  };
  React.useEffect(() => {
    if (!dragging) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !drag.current) return;
      e.preventDefault();
      e.stopPropagation();
      cancelDrag();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [dragging]);
  const scrubProps = {
    onPointerDown: (e: React.PointerEvent<HTMLSpanElement>) => {
      if (e.button !== 0 || disabled || e.currentTarget.closest('fieldset:disabled')) return;
      if (e.target === inputRef.current && document.activeElement === inputRef.current) return;
      e.preventDefault();
      if (document.activeElement instanceof HTMLInputElement && document.activeElement.hasAttribute('data-insp-field')) document.activeElement.blur();
      drag.current = { x: e.clientX, start: standing(), moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent<HTMLSpanElement>) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x;
      if (!d.moved && Math.abs(dx) < 2) return;
      d.moved = true;
      setDragging(true);
      preview(scrubTo(d, dx, { shift: e.shiftKey, alt: e.altKey }));
    },
    onPointerUp: (e: React.PointerEvent<HTMLSpanElement>) => {
      const d = drag.current;
      drag.current = null;
      setDragging(false);
      if (!d) return;
      if (!d.moved) {
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }
      finish(scrubTo(d, e.clientX - d.x, { shift: e.shiftKey, alt: e.altKey }));
    },
    onPointerCancel: cancelDrag,
    onLostPointerCapture: cancelDrag,
  };
  const mark = prefix ?? (word ? label : label.slice(0, 1));
  const shownUnit = unit && raw !== '' && !/[a-z%°×:]$/i.test(raw) ? unit : null;
  return (
    <Tooltip label={label}>
      <div className={`${styles.field} ${bare ? styles.middle : ''} ${dragging ? styles.dragged : ''} ${disabled ? styles.off : ''}`}>
        {bare ? null : (
          <span {...scrubProps} aria-hidden className={`${styles.mark} ${word ? styles.word : ''} ${disabled ? '' : styles.scrub}`}>{mark}</span>
        )}
        <span {...scrubProps} className={`${styles.value} ${disabled || focused ? '' : styles.scrub}`}>
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          data-insp-field
          aria-label={label}
          aria-describedby={describedBy}
          value={raw}
          disabled={disabled}
          placeholder={mixed ? t('plugin.cut.inspector.mixed') : placeholder}
          onChange={(e) => {
            cancelled.current = false;
            typed.current = true;
            setRaw(e.target.value);
            const apply = e.target.value.trim() === '' ? null : applyOf(e.target.value);
            /* a change of each (`+20`) shows on each as typed; a value typed for one, as typed */
            if (apply) preview(apply);
          }}
          onFocus={(e) => { cancelled.current = false; setFocused(true); e.currentTarget.select(); }}
          onBlur={() => {
            setFocused(false);
            if (cancelled.current) { cancelled.current = false; return; }
            commit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancelled.current = true;
              revert();
              requestAnimationFrame(() => inputRef.current?.blur());
            } else if (e.key === 'Tab') {
              /* the next field, not the next button: the blur commits this one */
              e.preventDefault();
              stepFocus(e.currentTarget, e.shiftKey);
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const by = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
              if (mixed) {
                const sofarInput = parseFieldInput(raw, context);
                const sofar = sofarInput && 'rel' in sofarInput && (sofarInput.rel === '+' || sofarInput.rel === '-') ? (sofarInput.rel === '+' ? sofarInput.by : -sofarInput.by) : 0;
                const delta = round3(sofar + by);
                typed.current = true;
                setRaw(relText(delta));
                preview((base) => clamp(base + delta));
                return;
              }
              const next = clamp(standing() + by);
              typed.current = false;
              setRaw(shown(next));
              preview(() => next);
            }
          }}
          className={`${styles.input} ${styles.quiet} ${disabled || focused ? '' : styles.scrub}`}
        />
        <span aria-hidden className={styles.shown} {...valueAttrs}>{raw}{shownUnit ? <i>{shownUnit}</i> : null}</span>
        </span>
        {trailing}
      </div>
    </Tooltip>
  );
}

/**
 * A type measure that is not only a number (line height, letter spacing): "Auto", a percentage, px — and for a line
 * height a bare multiple (see lib/type-metrics). Dragged by its mark and stepped by ↑↓ in its own unit; typed, the
 * picture follows as it reads; Enter or leaving keeps it, Esc gives up. For several things, what is typed goes to each.
 */
export function MetricField({
  label, prefix, kind, value, placeholder, onPreview, onCommit, onRevert,
}: {
  label: string;
  prefix: React.ReactNode;
  kind: MetricKind;
  value: Metric | undefined | Mixed;
  placeholder?: string;
  /** The value as CSS, shown on the picture only. */
  onPreview: (css: string) => void;
  onCommit: (css: string) => void;
  onRevert: () => void;
}) {
  const t = useT();
  const auto = t('plugin.cut.inspector.auto');
  const mixed = value === MIXED;
  const metric = mixed ? undefined : value;
  const shown = showMetric(metric, auto);
  const [raw, setRaw] = React.useState(shown);
  const [focused, setFocused] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const drag = React.useRef<{ x: number; start: Metric | undefined; moved: boolean } | null>(null);
  const previewed = React.useRef(false);
  const cancelled = React.useRef(false);
  React.useEffect(() => { if (!focused && !dragging) setRaw(shown); }, [shown, focused, dragging]);
  const preview = (m: Metric) => { previewed.current = true; onPreview(metricCss(kind, m)); };
  const revert = () => {
    setRaw(shown);
    if (!previewed.current) return;
    previewed.current = false;
    onRevert();
  };
  const finish = (m: Metric) => {
    setRaw(showMetric(m, auto));
    const wasPreviewed = previewed.current;
    previewed.current = false;
    if (mixed || wasPreviewed || metricCss(kind, m) !== (metric ? metricCss(kind, metric) : '')) onCommit(metricCss(kind, m));
  };
  const commit = () => {
    if (raw === shown && !previewed.current) return;
    const m = parseMetric(kind, raw, auto);
    if (!m) { revert(); return; }
    finish(m);
  };
  const typedNow = () => parseMetric(kind, raw, auto) ?? metric;
  const scrubbed = (d: { start: Metric | undefined }, dx: number, shift: boolean) => {
    const m = stepMetric(kind, d.start, Math.round(dx / 4) * (shift ? 10 : 1));
    setRaw(showMetric(m, auto));
    return m;
  };
  return (
    <Tooltip label={label}>
      <div className={`${styles.field} ${dragging ? styles.dragged : ''}`}>
        <span
          aria-hidden
          className={`${styles.mark} ${styles.scrub}`}
          onPointerDown={(e) => {
            if (e.button !== 0 || e.currentTarget.closest('fieldset:disabled')) return;
            e.preventDefault();
            drag.current = { x: e.clientX, start: typedNow(), moved: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const dx = e.clientX - d.x;
            if (!d.moved && Math.abs(dx) < 2) return;
            d.moved = true;
            setDragging(true);
            preview(scrubbed(d, dx, e.shiftKey));
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            drag.current = null;
            setDragging(false);
            if (!d) return;
            if (!d.moved) { inputRef.current?.focus(); inputRef.current?.select(); return; }
            finish(scrubbed(d, e.clientX - d.x, e.shiftKey));
          }}
          onPointerCancel={() => { drag.current = null; setDragging(false); revert(); }}
        >
          {prefix}
        </span>
        <input
          ref={inputRef}
          type="text"
          data-insp-field
          aria-label={label}
          value={raw}
          placeholder={mixed ? t('plugin.cut.inspector.mixed') : placeholder}
          onChange={(e) => {
            cancelled.current = false;
            setRaw(e.target.value);
            const m = parseMetric(kind, e.target.value, auto);
            if (m) preview(m);
          }}
          onFocus={(e) => { cancelled.current = false; setFocused(true); e.currentTarget.select(); }}
          onBlur={() => {
            setFocused(false);
            if (cancelled.current) { cancelled.current = false; return; }
            commit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancelled.current = true;
              revert();
              requestAnimationFrame(() => inputRef.current?.blur());
            } else if (e.key === 'Tab') {
              e.preventDefault();
              stepFocus(e.currentTarget, e.shiftKey);
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const m = stepMetric(kind, typedNow(), (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
              setRaw(showMetric(m, auto));
              preview(m);
            }
          }}
          className={styles.input}
        />
      </div>
    </Tooltip>
  );
}

/* ───────────────────────────── slider ───────────────────────────── */

/**
 * A value judged by eye: its name, a slider and the number. A slider whose neutral value is in its middle (brightness,
 * hue) is filled from the middle out, marked there, and holds for a moment as it is dragged past. Dragged, the picture
 * follows; let go, it is written; a double-click on it or on its name puts it back. The number beside it takes
 * everything a number field takes.
 */
export function SliderField({
  label, title, nameless = false, value, min, max, neutral = min, reset = neutral, centerNeutral = false, step = 1, unit, fieldMin, fieldMax, fieldWidth, onPreview, onCommit, onRevert, disabled, placeholder, nav, aux, format, ctx, row, limitedPreview, rangeAttrs, valueAttrs, coalesceClicks,
}: {
  label: string;
  /** What it does, said under the pointer (its name without one). */
  title?: string;
  /** Its section's title is its name already: not said again, the slider the whole width. */
  nameless?: boolean;
  value: number | undefined | Mixed;
  /** The slider's range; the number may go further (`fieldMin` / `fieldMax`). */
  min: number;
  max: number;
  /** As is: where a double-click puts it, and where its fill starts when it is in the middle (else from the left). */
  neutral?: number;
  /** Where a double-click puts it when that is not as is: what it has unless set (an animation's own length). */
  reset?: number;
  /** Give either side of neutral half the track, even for asymmetric ranges like audio gain. */
  centerNeutral?: boolean;
  step?: number;
  unit?: string;
  fieldMin?: number;
  fieldMax?: number;
  /** The number's width in px, for values longer than a percentage (`-14.4 dB`). */
  fieldWidth?: number;
  onPreview?: (n: number, apply: FieldApply) => void;
  onCommit: (n: number, apply: FieldApply) => void;
  onRevert?: () => void;
  disabled?: boolean;
  placeholder?: string;
  /** The property's keyframe mark, before its name. */
  nav?: React.ReactNode;
  /** A small button at the end of its name. */
  aux?: React.ReactNode;
  format?: (n: number) => string;
  ctx?: FieldContext;
  /** Which property's row it is (`data-key-row`). */
  row?: string;
  /** The actual position when a linked adjustment reaches a limit before the pointer does. */
  limitedPreview?: number;
  /** A double click on a step must reset it in one undo entry. Drags still commit immediately. */
  coalesceClicks?: boolean;
  /** Keep the inspector's accessibility and automation hooks on the actual controls. */
  rangeAttrs?: Record<`data-${string}`, string | undefined> & { 'aria-label'?: string; 'aria-describedby'?: string };
  valueAttrs?: Record<`data-${string}`, string | undefined>;
}) {
  const mixed = value === MIXED;
  const num = typeof value === 'number' ? value : undefined;
  const [slide, setSlide] = React.useState<number | null>(null);
  const centred = neutral > min && neutral < max;
  /* nothing to show (no filter on): the slider is empty */
  const previewed = slide == null ? null : limitedPreview ?? slide;
  const shown = Math.min(max, Math.max(min, previewed ?? num ?? (centred ? neutral : min)));
  /* arrow keys: a write per press would be a write, a repaint and an undo step each; write 400 ms after the last */
  const settleTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = React.useRef(false);
  const clickX = React.useRef<number | null>(null);
  // A preview can already be reflected in value when the pointer is released.
  const pending = React.useRef<{ start?: number; value: number } | null>(null);
  const cancelled = React.useRef(false);
  const settle = (commit = true) => {
    if (settleTimer.current) { clearTimeout(settleTimer.current); settleTimer.current = null; }
    const change = pending.current;
    pending.current = null;
    setSlide(null);
    if (!change) return;
    if (commit && (change.value !== change.start || mixed)) onCommit(change.value, () => change.value);
    else onRevert?.();
  };
  const settleLater = (delay: number) => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => settle(), delay);
  };
  const cancelPointer = () => {
    if (!held.current) return;
    held.current = false;
    cancelled.current = true;
    settle(false);
  };
  React.useEffect(() => () => { if (settleTimer.current) clearTimeout(settleTimer.current); }, []);
  const balanced = centerNeutral && centred;
  const side = (positive: boolean) => positive ? max - neutral : neutral - min;
  const position = (n: number) => (n - neutral) / side(n >= neutral);
  const pct = (n: number) => balanced ? 50 + 50 * position(n) : ((n - min) / (max - min || 1)) * 100;
  const preview = (value: number) => {
    const n = balanced ? Math.max(min, Math.min(max, round3(Math.round(value / step) * step))) : value;
    if (pending.current) pending.current.value = n;
    else pending.current = { start: num, value: n };
    setSlide(n);
    onPreview?.(n, () => n);
  };
  const from = centred ? Math.min(pct(neutral), pct(shown)) : 0;
  const to = centred ? Math.max(pct(neutral), pct(shown)) : pct(shown);
  const putBack = (event: React.MouseEvent) => {
    if (disabled || event.currentTarget.closest('fieldset:disabled')) return;
    if (pending.current) {
      pending.current.value = reset;
      settle();
    } else onCommit(reset, () => reset);
  };
  return (
    <div className={`${styles.row} ${nameless ? styles.whole : ''} ${disabled ? styles.off : ''}`} {...(row ? { 'data-key-row': row } : {})}
      data-slider-state={mixed && previewed == null ? 'mixed' : Math.abs((previewed ?? num ?? neutral) - neutral) >= step / 2 ? 'adjusted' : undefined}>
      {nav}
      {nameless ? null : <div className={styles.name}><span title={title ?? label} onDoubleClick={putBack}>{label}</span>{aux}</div>}
      <div className={styles.slide} style={fieldWidth ? { '--in-number': `${fieldWidth}px` } as React.CSSProperties : undefined}>
        <div className={`${styles.track} ${mixed && slide == null ? styles.mixed : ''}`}>
          <i className={styles.rail} />
          {mixed && slide == null ? null : <i className={styles.bar} style={{ left: `${from}%`, width: `${to - from}%` }} />}
          {centred ? <i className={styles.tick} style={{ left: `${pct(neutral)}%` }} /> : null}
          <input
            type="range"
            min={balanced ? -1 : min}
            max={balanced ? 1 : max}
            step={balanced ? 'any' : step}
            value={balanced ? position(shown) : shown}
            {...(balanced ? { 'aria-valuemin': min, 'aria-valuemax': max, 'aria-valuenow': shown, 'aria-valuetext': [shown, unit].join(' ').trim() } : {})}
            disabled={disabled}
            aria-label={label}
            {...rangeAttrs}
            onPointerDown={e => {
              if (e.button !== 0) return;
              if (settleTimer.current) { clearTimeout(settleTimer.current); settleTimer.current = null; }
              clickX.current = coalesceClicks ? e.clientX : null;
              cancelled.current = false;
              held.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onChange={(e) => {
              /* Let go, the browser says so once more, after the value is settled. It writes a number shorter than
                 React does, which React takes for a new one: taken here, the slider would stay on it. */
              if (e.nativeEvent.type === 'change' || cancelled.current) return;
              const at = Number(e.target.value);
              const n = balanced ? neutral + at * side(at >= 0) : at;
              preview(held.current && centred && Math.abs(pct(n) - pct(neutral)) < 1.2 ? neutral : n);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && (held.current || pending.current)) {
                e.preventDefault();
                e.stopPropagation();
                if (held.current) cancelPointer();
                else settle(false);
                return;
              }
              if (held.current) return;
              cancelled.current = false;
              if (!balanced) return;
              const delta = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1
                : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1
                  : e.key === 'PageUp' ? 10 : e.key === 'PageDown' ? -10 : 0;
              if (!delta) return;
              e.preventDefault();
              preview(shown + step * delta);
            }}
            onPointerMove={e => {
              if (clickX.current !== null && e.clientX !== clickX.current) clickX.current = null;
            }}
            onPointerUp={e => {
              held.current = false;
              if (pending.current && clickX.current === e.clientX) settleLater(300);
              else settle();
              clickX.current = null;
            }}
            onPointerCancel={cancelPointer}
            onLostPointerCapture={cancelPointer}
            onKeyUp={() => {
              if (held.current || !pending.current) return;
              settleLater(400);
            }}
            onBlur={() => { if (held.current) cancelPointer(); else settle(); }}
            onDoubleClick={putBack}
            className={styles.range}
          />
        </div>
        <NumField
          bare
          label={rangeAttrs?.['aria-label'] ?? label}
          describedBy={rangeAttrs?.['aria-describedby']}
          valueAttrs={valueAttrs}
          value={previewed ?? value}
          unit={unit}
          step={step}
          min={fieldMin ?? min}
          max={fieldMax ?? max}
          disabled={disabled}
          {...(placeholder ? { placeholder } : {})}
          {...(format ? { format } : {})}
          {...(ctx ? { ctx } : {})}
          onCommit={onCommit}
          {...(onPreview ? { onPreview } : {})}
          {...(onRevert ? { onRevert } : {})}
        />
      </div>
    </div>
  );
}

/* ───────────────────────────── choices ───────────────────────────── */

/** One of a few: the one chosen is raised, and slides over. */
export function Segmented({
  label, value, options, onChange,
}: {
  label: string;
  /** MIXED, or a value none of the options has: none is on. */
  value: string | Mixed;
  /**
   * `title`: its name, where the label is a picture; `hint`: more about it, said under the pointer; `changed`: what it
   * leads to was changed (a dot beside its name).
   */
  options: { value: string; label: React.ReactNode; title?: string; hint?: string; changed?: boolean }[];
  onChange: (next: string) => void;
}) {
  const at = options.findIndex((opt) => opt.value === value);
  return (
    <div role="radiogroup" aria-label={label} className={styles.seg}>
      {at < 0 ? null : <i aria-hidden className={styles.thumb} style={{ left: `calc(2px + ${at} * (100% - 4px) / ${options.length})`, width: `calc((100% - 4px) / ${options.length})` }} />}
      {options.map((opt, i) => {
        const button = (
          <button key={opt.value} type="button" role="radio" aria-checked={i === at} aria-label={opt.title} {...(opt.changed ? { 'data-changed': '' } : {})} onClick={() => { if (i !== at) onChange(opt.value); }}>
            {opt.label}
          </button>
        );
        const said = opt.title ?? opt.hint;
        return said ? <Tooltip key={opt.value} label={said} {...(opt.hint ? { wrap: true } : {})}>{button}</Tooltip> : button;
      })}
    </div>
  );
}

/** A menu of named choices, as a field. */
export function SelectField({
  label, value, options, onCommit, onPreview, onRevert, prefix,
}: {
  label: string;
  value: string | Mixed;
  options: { value: string; label: string }[];
  onCommit: (next: string) => void;
  /** Show a choice on the picture while it is hovered in the menu; `onRevert` takes it back. */
  onPreview?: (next: string) => void;
  onRevert?: () => void;
  /** A word before the menu (Blend), as the other fields have their mark. */
  prefix?: string;
}) {
  const t = useT();
  const current = value === MIXED ? '' : value;
  /* several things with different values, or a value the list does not have: shown first, as it is */
  const extra = options.some((opt) => opt.value === current) ? [] : [{ value: current, label: value === MIXED ? t('plugin.cut.inspector.mixed') : current === '' ? '—' : current }];
  return (
    <Tooltip label={label}>
      <div className={styles.menu}>
        {/* Studio's own menu, not the browser's list: that one is drawn by the system, light in a dark Studio */}
        <MenuSelect
          label={label}
          className={styles.select}
          prefix={prefix}
          value={current}
          groups={[{ choices: [...extra, ...options] }]}
          /* MenuSelect picks only a choice other than the one when it opened; while one is shown, `current` is that one */
          onPick={(next) => { if (next !== '' && (onPreview || next !== current)) onCommit(next); }}
          {...(onPreview ? { onPreview: (next: string) => { if (next !== '') onPreview(next); }, ...(onRevert ? { onRevert } : {}) } : {})}
        />
      </div>
    </Tooltip>
  );
}

/* ───────────────────────────── color ───────────────────────────── */

/** `rgb()` and `rgba()` in numbers, as hex (its alpha the last two digits when it has one); null for anything else. */
const hexOfRgb = (v: string): string | null => {
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:\s*[,/]\s*(\d*\.?\d+)(%?))?\s*\)$/i.exec(v.trim());
  if (!m) return null;
  const two = (n: number) => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, '0');
  const alpha = m[4] == null ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
  return `#${two(Number(m[1]))}${two(Number(m[2]))}${two(Number(m[3]))}${alpha < 1 ? two(alpha * 255) : ''}`;
};

/**
 * A color: swatch + hex (with its opacity after it when it has one). The swatch opens our own picker (ColorPicker);
 * the hex can be typed too (`#` optional). Gradients, `url()` and the like show as written, with a checkerboard
 * swatch — that is not one color, and the picker cannot make it.
 */
export function ColorField({
  label, value, none, onCommit, onPreview, opaque = false,
}: {
  label: string;
  value: string | Mixed;
  /** Where it has no color of its own: what it is painted with instead, by name and as CSS (else "None"). */
  none?: { name: string; paint: string } | null;
  onCommit: (next: string) => void;
  /** While picking (the picker dragged): the picture only, nothing written. */
  onPreview?: (next: string) => void;
  /** A color taken as it is (the one keyed out, a lipstick's): no opacity is offered, and none typed is kept. */
  opaque?: boolean;
}) {
  const t = useT();
  const mixed = value === MIXED;
  const own = mixed ? '' : value;
  const hexOf = (v: string) => (/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v) ? v : /^#[0-9a-fA-F]{3,4}$/.test(v)
    ? `#${v.slice(1).split('').map((c) => c + c).join('')}` : hexOfRgb(v));
  /* the hex without its alpha: the opacity shows after it, in % */
  /* no color: the field is empty, "None" in it */
  const shownOf = (v: string) => (hexOf(v) ? hexOf(v)!.slice(1, 7).toUpperCase() : v === 'transparent' ? '' : v);
  const alphaOf = (v: string) => { const h = hexOf(v); return h && h.length === 9 ? Math.round((parseInt(h.slice(7), 16) / 255) * 100) : null; };
  const [raw, setRaw] = React.useState(shownOf(own));
  const [live, setLive] = React.useState<string | null>(null);
  React.useEffect(() => { setRaw(shownOf(own)); setLive(null); }, [own]);
  const [picking, setPicking] = React.useState(false);
  const cancelled = React.useRef(false);
  const commit = () => {
    if (cancelled.current) { cancelled.current = false; return; }
    const typed = raw.trim();
    /* 3/4/6/8 hex digits; anything else is up to the browser: `red`, `rgb()` are taken, `zzz` reverts */
    let next = /^[0-9a-fA-F]{3,4}$|^[0-9a-fA-F]{6}$|^[0-9a-fA-F]{8}$/.test(typed) ? `#${typed.toLowerCase()}` : typed;
    /* typed six digits over a color with alpha: the alpha stays */
    const alpha = hexOf(own)?.slice(7) ?? '';
    if (/^#[0-9a-f]{6}$/.test(next) && alpha) next += alpha.toLowerCase();
    if (opaque && hexOf(next)) next = hexOf(next)!.slice(0, 7).toLowerCase();
    const valid = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' ? CSS.supports('color', next) : true;
    if (!next || !valid || next === own || next === hexOf(own)?.toLowerCase()) {
      setRaw(shownOf(own));
      return;
    }
    onCommit(next);
  };
  const hex = hexOf(live ?? own);
  const alpha = alphaOf(live ?? own);
  return (
    <Tooltip label={label}>
      <div className={styles.field}>
        <Popover
          open={picking}
          onOpenChange={(open) => { setPicking(open); if (!open) setLive(null); }}
          placement="auto"
          align="end"
          trigger={(
            <button type="button" aria-label={label} className={styles.ink}>
              <span
                style={hex
                  ? { background: `linear-gradient(${hex}, ${hex}), repeating-conic-gradient(#d5d5d5 0 25%, #fff 0 50%) 0 0 / 6px 6px` }
                  : none && !mixed ? { background: none.paint } : { backgroundImage: 'repeating-conic-gradient(#d5d5d5 0 25%, #fff 0 50%)', backgroundSize: '6px 6px' }}
              />
            </button>
          )}
        >
          <ColorPicker
            label={label}
            value={hexOf(own) ?? '#ffffff'}
            opaque={opaque}
            onPreview={(next) => { setLive(next); setRaw(shownOf(next)); onPreview?.(next); }}
            onCommit={(next) => { setLive(null); if (next !== hexOf(own)) onCommit(next); }}
            onClose={() => { setPicking(false); setLive(null); }}
          />
        </Popover>
        <input
          type="text"
          aria-label={label}
          value={raw}
          placeholder={mixed ? t('plugin.cut.inspector.mixed') : own === 'transparent' ? none?.name ?? t('plugin.cut.inspector.colorNone') : undefined}
          onChange={(e) => { cancelled.current = false; setRaw(e.target.value.replace(/^#/, '')); }}
          onFocus={() => { cancelled.current = false; }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === 'Escape') {
              cancelled.current = true;
              setRaw(shownOf(own));
            }
          }}
          className={styles.input}
        />
        {alpha != null && !opaque ? <span className={styles.alpha}>{alpha}%</span> : null}
      </div>
    </Tooltip>
  );
}

/* ───────────────────────────── time ───────────────────────────── */

const TIME_KEY = 'openfilm.inspector.time';
type TimeUnit = 'timecode' | 'seconds';
const timeListeners = new Set<() => void>();

function readTimeUnit(): TimeUnit {
  try { return localStorage.getItem(TIME_KEY) === 'seconds' ? 'seconds' : 'timecode'; } catch { return 'timecode'; }
}

/** How times show in the inspector: a timecode (as the player shows it) or seconds; one choice for every field. */
export function useTimeUnit(): [TimeUnit, (next: TimeUnit) => void] {
  const unit = React.useSyncExternalStore(
    (fn) => { timeListeners.add(fn); return () => { timeListeners.delete(fn); }; },
    readTimeUnit,
    () => 'timecode' as const,
  );
  return [unit, (next) => {
    try { localStorage.setItem(TIME_KEY, next); } catch { /* this session only */ }
    for (const fn of timeListeners) fn();
  }];
}

/* ───────────────────────────── glyphs ───────────────────────────── */

/* Little marks that lucide does not have: opacity (half-filled square), radius, angle, type sizes. */
export function OpacityGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden>
      <rect x="0.75" y="0.75" width="9.5" height="9.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M1.5 9.5L9.5 1.5V8.25A1.25 1.25 0 0 1 8.25 9.5Z" fill="currentColor" />
    </svg>
  );
}

export function RadiusGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden>
      <path d="M1 10V5a4 4 0 0 1 4-4h5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function RotateGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden>
      <path d="M1.5 9.5h8M1.5 9.5L7.5 2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M5.2 9.5a3.8 3.8 0 0 0-1.1-2.7" fill="none" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}

export function FontSizeGlyph() {
  return (
    <svg width="12" height="11" viewBox="0 0 12 11" aria-hidden>
      <path d="M1 3V1.5h6V3M4 1.5v8M2.8 9.5h2.4" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
      <path d="M8 6V5h3.5v1M9.75 5v4.5M9 9.5h1.5" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}

export function LineHeightGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden>
      <path d="M1 1h9M1 10h9M3.5 8L5.5 3l2 5M4.2 6.5h2.6" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function LetterSpacingGlyph() {
  return (
    <svg width="12" height="11" viewBox="0 0 12 11" aria-hidden>
      <path d="M1 1v9M11 1v9M4 8l2-5.5L8 8M4.7 6.3h2.6" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** One edge of a box, darker (crop and fade sides): `side` is the edge drawn. */
export function EdgeGlyph({ side }: { side: 'top' | 'right' | 'bottom' | 'left' }) {
  const edge = { top: 'M1.5 1.5h8', right: 'M9.5 1.5v8', bottom: 'M1.5 9.5h8', left: 'M1.5 1.5v8' }[side];
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden>
      <rect x="1.5" y="1.5" width="8" height="8" rx="1" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.4" />
      <path d={edge} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
