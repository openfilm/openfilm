/**
 * The parts every section of Settings is made of. A page is titled groups of rows on one sheet: a row its title and
 * what it does on the left, its control on the right, a hairline to the next, and room (never a box) between two
 * groups. Controls are quiet until pointed at: a choice of two or three is a segmented control, on/off a switch, a
 * longer list a select. Outside Settings' window (the Community's pages) they are a size larger.
 */
import React from 'react';
import { useCompactDialog } from '../LargeDialog';
import css from './settings.module.css';

/** A list whose children are rows, a hairline between them; `settingsOpen`: a row of it that opens something. */
export const settingsRows = `${css.rows} flex flex-col`;
export const settingsOpen = css.open;

/** A section's body: an optional note, then its groups. */
export function SettingsPage({ note, children }: { note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-col">
      {note ? <p className="mb-8 max-w-[620px] text-[13px] leading-relaxed text-[var(--text-muted)]">{note}</p> : null}
      {children}
    </div>
  );
}

/** A titled group of rows, `action` across from its title, `footnote` under it; `plain`: what it holds is no list of rows. */
export function SettingsGroup({ title, action, footnote, plain = false, children }: { title?: React.ReactNode; action?: React.ReactNode; footnote?: React.ReactNode; plain?: boolean; children: React.ReactNode }) {
  const compact = useCompactDialog();
  if (!compact) return (
    <section className="mb-10 last:mb-0">
      {title ? <h3 className="mb-1 text-[17px] font-semibold tracking-[-0.01em] text-[var(--text)]">{title}</h3> : null}
      <div className="flex flex-col divide-y divide-[var(--border)]">{children}</div>
      {footnote ? <p className="pt-2 text-[13.5px] leading-relaxed text-[var(--text-faint)]">{footnote}</p> : null}
    </section>
  );
  return (
    <section className="mb-11 last:mb-0">
      {title || action ? (
        <div className="mb-1.5 flex min-h-5 items-center justify-between gap-3">
          <h3 className="text-[14px] font-medium leading-5 text-[var(--text)]">{title}</h3>
          {action ? <div className="-my-1.5 flex shrink-0 items-center">{action}</div> : null}
        </div>
      ) : null}
      {plain ? children : <div className={settingsRows}>{children}</div>}
      {footnote ? <p className="pt-3 text-[12px] leading-relaxed text-[var(--text-faint)]">{footnote}</p> : null}
    </section>
  );
}

/** What opens under a row stands in line with its words (past its mark, when it has one). */
export const underMark = 'pl-[38px]';

/** One row: a mark, a title (with a badge beside it), what it does, its control; `children` open under it. */
export function SettingsItem({ mark, title, badge, description, control, children }: {
  mark?: React.ReactNode;
  title: React.ReactNode;
  badge?: React.ReactNode;
  description?: React.ReactNode;
  control?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const compact = useCompactDialog();
  return (
    <div className={compact ? 'py-3' : 'py-4'}>
      <div className="flex min-h-8 items-center gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          {mark ? <span className={compact ? css.tile : 'flex w-6 shrink-0 items-center justify-center text-[var(--text-muted)]'}>{mark}</span> : null}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className={`${compact ? 'text-[13.5px]' : 'text-[14px] font-medium'} leading-[1.45] text-[var(--text)]`}>{title}</span>
              {badge}
            </div>
            {description ? <div className="mt-0.5 text-[12.5px] leading-[1.55] text-[var(--text-muted)]">{description}</div> : null}
          </div>
        </div>
        {control ? <div className="flex shrink-0 items-center gap-2">{control}</div> : null}
      </div>
      {children ? <div className="pt-2.5 empty:hidden has-[>div:empty:only-child]:hidden">{children}</div> : null}
    </div>
  );
}

/** "Connected", with a green dot and whatever tells which connection it is. */
export function SettingsStatus({ tone = 'ok', children }: { tone?: 'ok' | 'muted'; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]">
      <span className={`h-1.5 w-1.5 rounded-full ${tone === 'ok' ? 'bg-[var(--ok)]' : 'bg-[var(--text-faint)]'}`} aria-hidden />
      {children}
    </span>
  );
}

const BUTTON = {
  default: 'font-medium bg-[var(--bg-field)] text-[var(--text)] hover:bg-[var(--bg-pressed)]',
  /* a hairline round its words */
  outline: 'shadow-[inset_0_0_0_1px_var(--border)] text-[var(--text)] hover:bg-[var(--bg-hover)]',
  primary: 'font-medium bg-[var(--primary)] text-[var(--on-primary)] hover:bg-[var(--primary-hover)]',
  quiet: 'font-normal text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]',
};
/** In Settings' window its buttons are its rows' size and light; elsewhere, the fields' beside them. */
const useButtonLook = (variant: ButtonProps['variant'] = 'default') => {
  const compact = useCompactDialog();
  return `${compact ? 'h-[30px] px-3 text-[13px]' : 'h-9 px-3.5 text-[14px]'} ${BUTTON[compact && variant === 'default' ? 'outline' : variant]}`;
};

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'quiet' };

export function SettingsButton({ variant, className = '', ...props }: ButtonProps) {
  const look = useButtonLook(variant);
  return (
    <button type="button" {...props}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] ${look} transition disabled:pointer-events-none disabled:opacity-50 ${className}`} />
  );
}

/** A link that looks like a button (an install page, a key page). */
export function SettingsLinkButton({ className = '', ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  const look = useButtonLook();
  return (
    <a target="_blank" rel="noreferrer" {...props}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] ${look} transition ${className}`} />
  );
}

/** A choice at a row's end, in Settings' window: what is chosen and that there are others, no box round it until pointed at. */
export const settingsPick = (open: boolean) =>
  `-mr-2 flex h-8 min-w-0 max-w-[280px] items-center gap-2 rounded-[8px] px-2 text-[13px] text-[var(--text)] transition disabled:opacity-60 ${open ? 'bg-[var(--bg-field)]' : 'hover:bg-[var(--bg-field)]'}`;

/** On or off. */
export function SettingsSwitch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  /* Settings' window is black, white and grey throughout; elsewhere a switch has the app's color */
  const plain = useCompactDialog();
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} title={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={`relative ${plain ? 'h-[18px] w-[30px]' : 'h-[22px] w-[38px]'} shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? plain ? 'bg-[var(--text)]' : 'bg-[var(--switch-on)]' : 'bg-[var(--bg-pressed)]'}`}>
      <span className={`absolute top-[2px] rounded-full transition-all ${plain
        ? `h-[14px] w-[14px] ${checked ? 'left-[14px] bg-[var(--settings-page)]' : 'left-[2px] bg-white'}`
        : `h-[18px] w-[18px] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.28)] ${checked ? 'left-[18px]' : 'left-[2px]'}`}`} />
    </button>
  );
}

/** One of two or three, all in view: the chosen one raised out of a quiet track; in Settings' window, on a quiet ground, no track. */
export function SettingsSegmented<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; icon?: React.ReactNode }>;
  onChange: (value: T) => void;
}) {
  const plain = useCompactDialog();
  return (
    <div role="radiogroup" aria-label={label} className={`inline-flex shrink-0 gap-0.5 ${plain ? '' : 'rounded-[9px] bg-[var(--bg-field)] p-[3px]'}`}>
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button key={option.value} type="button" role="radio" aria-checked={on} onClick={() => { if (!on) onChange(option.value); }}
            className={`inline-flex h-[26px] items-center gap-1.5 whitespace-nowrap rounded-[6px] text-[13px] transition ${plain ? 'px-2.5' : 'px-3'} ${
              on ? plain ? 'bg-[var(--bg-field)] text-[var(--text)]' : 'bg-[var(--segment-on)] font-medium text-[var(--text)] shadow-[0_1px_2px_rgba(0,0,0,0.16)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}>
            {option.icon ? <span className="flex shrink-0">{option.icon}</span> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** A text field. */
export const SettingsField = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function SettingsField({ className = '', ...props }, ref) {
  return (
    <input ref={ref} {...props}
      className={`h-9 w-full min-w-0 rounded-[8px] border border-[var(--border)] bg-transparent px-3 text-[13.5px] text-[var(--text)] outline-none transition placeholder:text-[var(--text-faint)] hover:border-[var(--border-strong)] focus:border-[var(--text-muted)] ${className}`} />
  );
});

/** A form that opened under a row. */
export function SettingsInset({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-2.5 rounded-[10px] border border-[var(--border)] p-4">{children}</div>;
}

export const settingsLink = 'inline-flex items-center gap-1 text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text)] hover:underline';
export const settingsError = 'text-[12.5px] leading-relaxed text-[var(--err)]';
