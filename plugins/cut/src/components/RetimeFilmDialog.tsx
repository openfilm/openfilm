import React from 'react';
import { createPortal } from 'react-dom';
import { useT } from 'openfilm/studio/react';
import { formatTimecode } from '@openfilm/film/page';
import { Card, CardActions, CardButton } from 'openfilm/studio/ui';

/** The factors offered a click away: a little and a lot slower, a little and a lot faster. */
const PRESETS = [0.5, 0.8, 0.9, 1.1, 1.25, 1.5, 2] as const;

/** A factor as typed: `1.1`, `1.1x`, `1.1×` or `110%`; null when it is not one. */
export function factorOf(text: string): number | null {
  const s = text.trim().replace(',', '.');
  const percent = /^(\d+(?:\.\d+)?|\.\d+)\s*%$/.exec(s);
  if (percent) return Number(percent[1]) / 100;
  const times = /^(\d+(?:\.\d+)?|\.\d+)\s*[x×]?$/i.exec(s);
  return times ? Number(times[1]) : null;
}

/**
 * Change film speed (GitHub #477; ⌘R with nothing selected, the film's panel, the timeline's menus): every track of
 * the film faster or slower by one factor, as a compound clip of all of it sped up would be, picture and sound kept
 * in sync (lib/clip-retime planRetime). It says how long the film is now and will be before anything is written, and
 * what stays (locked tracks); one undo step. Enter applies, Esc backs out.
 */
export function RetimeFilmDialog({
  open, lengthMs, lengthAt, range, lockedTracks, pages, onApply, onCancel,
}: {
  open: boolean;
  /** How long the film is now (ms). */
  lengthMs: number;
  /** How long it will be at a factor (ms). */
  lengthAt: (factor: number) => number;
  /** The factors every clip's speed can follow (0.1× to 100× each). */
  range: { min: number; max: number };
  /** Locked tracks: they stay as they are. */
  lockedTracks: number;
  /** Page clips (titles, motion graphics, compound clips): no speed, so only their length follows. */
  pages: number;
  /** Retimes the film; what comes back says why not. */
  onApply: (factor: number) => Promise<string | null>;
  onCancel: () => void;
}) {
  const t = useT();
  const [text, setText] = React.useState('1');
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (!open) return undefined;
    setText('1');
    setFailed(null);
    setBusy(false);
    window.setTimeout(() => inputRef.current?.select(), 0);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);
  if (!open || typeof document === 'undefined') return null;

  const factor = factorOf(text);
  const inReach = factor != null && factor > 0 && factor >= range.min - 1e-9 && factor <= range.max + 1e-9;
  const changes = inReach && Math.abs(factor - 1) > 1e-9;
  const apply = () => {
    if (!changes || busy) return;
    setBusy(true);
    setFailed(null);
    void onApply(factor).then((why) => {
      setBusy(false);
      if (why) setFailed(why);
    });
  };
  const narrowed = range.min > 0.1 + 1e-9 || range.max < 100 - 1e-9;

  return createPortal(
    <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]" onClick={onCancel}>
      <div className="w-full max-w-[400px]" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('plugin.cut.retime.title')} data-retime-dialog="">
        <Card title={t('plugin.cut.retime.title')} onClose={onCancel}>
          <div className="mt-2 flex flex-col gap-3">
            <p className="text-[11.5px] leading-[17px] text-[var(--text-muted)]">{t('plugin.cut.retime.body')}</p>
            <label className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
              <span className="w-12 shrink-0">{t('plugin.cut.retime.speed')}</span>
              <span className="flex h-7 w-24 items-center rounded-md bg-[var(--bg-field)] px-2 ring-1 ring-inset ring-[var(--border)] focus-within:ring-[var(--accent)]">
                <input
                  ref={inputRef}
                  value={text}
                  onChange={(e) => { setText(e.target.value); setFailed(null); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } }}
                  inputMode="decimal"
                  aria-label={t('plugin.cut.retime.speed')}
                  className="w-full min-w-0 bg-transparent text-[12.5px] tabular-nums text-[var(--text)] outline-none"
                />
                <span className="text-[11px] text-[var(--text-faint)]">×</span>
              </span>
            </label>
            <div className="flex flex-wrap gap-1 pl-14">
              {PRESETS.map((p) => (
                <button key={p} type="button" data-retime-preset={p}
                  disabled={p < range.min - 1e-9 || p > range.max + 1e-9}
                  onClick={() => { setText(String(p)); setFailed(null); }}
                  className={`h-6 rounded-md px-2 text-[11px] tabular-nums transition disabled:opacity-40 ${factor === p ? 'bg-[var(--bg-selected)] text-[var(--text)]' : 'bg-[var(--bg-field)] text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                  {p}×
                </button>
              ))}
            </div>
            {/* how long the film is now, and will be: said before anything is written */}
            <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]" data-retime-length="">
              <span className="w-12 shrink-0">{t('plugin.cut.retime.length')}</span>
              <span className="tabular-nums text-[var(--text)]">
                {formatTimecode(lengthMs)}
                {changes ? <> → <span className="font-medium">{formatTimecode(lengthAt(factor))}</span></> : null}
              </span>
            </div>
            {factor != null && factor > 0 && !inReach ? (
              <p className="text-[11px] leading-[16px] text-[var(--err)]">
                {t('plugin.cut.retime.outOfReach').replace('{min}', String(range.min)).replace('{max}', String(range.max))}
              </p>
            ) : narrowed && changes ? (
              <p className="text-[11px] leading-[16px] text-[var(--text-faint)]">
                {t('plugin.cut.retime.reach').replace('{min}', String(range.min)).replace('{max}', String(range.max))}
              </p>
            ) : null}
            {pages ? (
              <p className="text-[11px] leading-[16px] text-[var(--text-faint)]">{t('plugin.cut.retime.pages').replace('{n}', String(pages))}</p>
            ) : null}
            {lockedTracks ? (
              <p className="text-[11px] leading-[16px] text-[var(--text-faint)]">{t('plugin.cut.retime.locked').replace('{n}', String(lockedTracks))}</p>
            ) : null}
            {failed ? <p className="text-[11px] leading-[16px] text-[var(--err)]">{failed}</p> : null}
          </div>
          <CardActions>
            <CardButton weight="quiet" onClick={onCancel}>{t('plugin.cut.confirm.cancel')}</CardButton>
            <CardButton weight="primary" disabled={!changes || busy} onClick={apply}>{t('plugin.cut.retime.apply')}</CardButton>
          </CardActions>
        </Card>
      </div>
    </div>,
    document.body,
  );
}
