/**
 * The segmented control of the large windows (the export center, the cover design): one of a few, all in view.
 */
import React from 'react';

/**
 * One of a few, all in view: a raised thumb slides to the chosen one (none raised: `value` null). It fills its column
 * in equal parts, or (`fit`) takes the width of its words.
 */
export type SegmentedOption<V> = {
  value: V; label: string; disabled?: boolean; title?: string;
  /** drawn before its words (a shape's outline), and after them (a mark: the main cover's star) */
  icon?: React.ReactNode; after?: React.ReactNode;
  /** its own data attributes, as tests and the parts around it find it */
  data?: Record<string, string>;
};
export function Segmented<V extends string | number>({ value, options, onChange, label, title, fit, disabled, onContextMenu, compact = false }: {
  value: V | null;
  options: readonly SegmentedOption<V>[];
  onChange: (v: V) => void;
  label: string;
  title?: string;
  fit?: boolean;
  /** all of it, for now */
  disabled?: boolean;
  onContextMenu?: (v: V, e: React.MouseEvent) => void;
  /** many in a narrow column: less room around each one's words */
  compact?: boolean;
}) {
  const track = React.useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = React.useState<{ left: number; width: number } | null>(null);
  /* the thumb slides only once it has been placed: opening the dialog does not slide it in from the left */
  const placed = React.useRef(false);
  const index = options.findIndex((o) => o.value === value);
  const words = options.map((o) => o.label).join('\n');
  React.useLayoutEffect(() => {
    const el = track.current;
    if (!el) return undefined;
    const measure = () => {
      const button = el.querySelectorAll<HTMLElement>('[data-seg]')[index];
      setThumb(button ? { left: button.offsetLeft, width: button.offsetWidth } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [index, words]);
  React.useEffect(() => { if (thumb) placed.current = true; }, [thumb]);
  return (
    <div ref={track} role="group" aria-label={label} title={title}
      className={`relative flex h-[26px] min-w-0 gap-[2px] rounded-[8px] bg-[var(--bg-field)] p-[2px] dark:bg-[rgba(255,255,255,0.065)] dark:shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.05)] ${fit ? 'w-fit shrink-0' : 'w-full'}`}>
      {thumb ? (
        <span aria-hidden className={`absolute bottom-[2px] top-[2px] rounded-[6px] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.14),0_0_0_0.5px_rgba(0,0,0,0.06)] dark:bg-[#4d4d52] dark:shadow-[0_1px_2px_rgba(0,0,0,0.35),inset_0_0.5px_0_rgba(255,255,255,0.14)] ${placed.current ? 'transition-[left,width] duration-[180ms] ease-out motion-reduce:transition-none' : ''}`}
          style={{ left: thumb.left, width: thumb.width }} />
      ) : null}
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            data-seg=""
            {...o.data}
            type="button"
            aria-pressed={on}
            disabled={disabled || o.disabled}
            title={o.title}
            onClick={() => { if (!on) onChange(o.value); }}
            onContextMenu={onContextMenu ? (e) => onContextMenu(o.value, e) : undefined}
            className={`relative z-[1] flex h-full min-w-0 items-center justify-center whitespace-nowrap rounded-[6px] ${compact ? 'px-1.5' : 'px-3'} text-[12.5px] tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${fit ? 'shrink-0' : 'flex-auto'} ${
              on ? 'font-medium text-[var(--text)]' : 'text-[var(--text-muted)] enabled:hover:text-[var(--text)]'
            }`}
          >
            {o.icon ? <span className="mr-1.5 flex shrink-0 items-center">{o.icon}</span> : null}
            <span className="truncate">{o.label}</span>
            {o.after ? <span className="ml-1 flex shrink-0 items-center">{o.after}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
