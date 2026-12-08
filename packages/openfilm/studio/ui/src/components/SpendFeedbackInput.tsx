import type { HostAsk } from '../lib/host';

export function SpendFeedbackInput({ wording, value, onChange }: {
  wording: NonNullable<HostAsk['feedback']>;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      type="text"
      aria-label={wording.label}
      placeholder={wording.placeholder}
      value={value}
      maxLength={1000}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') event.stopPropagation(); }}
      className="mt-3 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-2.5 py-2 text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--border-strong)]"
    />
  );
}
