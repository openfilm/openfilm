/**
 * Reporting something in the Community, one comment on it, or someone in it (`user:<name>`, from their profile), from
 * where it is: why, from a short list, and in the person's own words if they like; sent with their account to the
 * Community's reviewers, who answer within a working day. In place of a letter to support, which told nobody anything back.
 * No one signed in: the sign-in window asks first (lib/sign-in-gate), this one opening once they are.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, Flag, X } from 'lucide-react';
import { useT } from '@/i18n';
import { askedToSignIn, askSignIn, requireAccount, signedInNow } from '@/lib/sign-in-gate';
import styles from './ReportDialog.module.css';

const REASONS = ['rights', 'harmful', 'impersonation', 'spam', 'broken', 'other'] as const;
type Reason = (typeof REASONS)[number];
/* someone: what their name, picture or words can be (nothing of theirs "doesn't work") */
const MAKER_REASONS: readonly Reason[] = ['impersonation', 'harmful', 'rights', 'spam', 'other'];

async function send(body: { id: string; comment?: string; reason: Reason; note?: string }): Promise<void> {
  const res = await fetch('/api/community/reports', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const said = await res.json().catch(() => ({})) as { error?: string; code?: string };
  if (!res.ok) throw Object.assign(new Error(said.error ?? `Studio answered ${res.status}`), { code: said.code ?? null });
}

/** The window: why, the person's words, Send; then that it was received. Esc or a press beside it closes it. */
export function ReportDialog({ entry, comment, onClose }: { entry: string; comment?: string | undefined; onClose: () => void }) {
  const t = useT();
  const maker = entry.startsWith('user:');
  const title = t(maker ? 'report.titleMaker' : comment ? 'report.titleComment' : 'report.title');
  const [reason, setReason] = React.useState<Reason | null>(null);
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  /* reporting is done with the account: signed in first, then this window (Not now there lets go of it) */
  const [allowed, setAllowed] = React.useState(signedInNow);
  const askedFirst = React.useRef(false);
  React.useEffect(() => {
    if (allowed || askedFirst.current) return;
    askedFirst.current = true;
    askSignIn('report', { then: () => setAllowed(true), onDismiss: onClose });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (!allowed) return undefined;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose, allowed]);
  const submit = async () => {
    if (!reason) return;
    setBusy(true); setProblem(null);
    try {
      await send({ id: entry, ...(comment ? { comment } : {}), reason, ...(note.trim() ? { note: note.trim() } : {}) });
      setSent(true);
    } catch (e) {
      /* the sign-in ran out: signed in again, it is sent */
      if (!askedToSignIn(e, 'report', () => void submit())) setProblem(t('report.failed').replace('{why}', e instanceof Error ? e.message : String(e)));
    } finally { setBusy(false); }
  };
  if (!allowed) return null;
  return createPortal(
    <div className={styles.back} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }} data-report-dialog={entry}>
      <div role="dialog" aria-modal="true" aria-label={title} className={styles.box}>
        <header>
          <h2><Flag size={16} aria-hidden />{title}</h2>
          <button type="button" className={styles.close} aria-label={t('report.cancel')} onClick={onClose}><X size={17} aria-hidden /></button>
        </header>
        {sent ? (
          <div className={styles.sent} data-report-sent="">
            <span><Check size={18} aria-hidden /></span>
            <p>{t('report.sent')}</p>
            <button type="button" className={styles.primary} onClick={onClose}>{t('report.done')}</button>
          </div>
        ) : (
          <>
            <fieldset className={styles.reasons}>
              <legend>{t('report.why')}</legend>
              {(maker ? MAKER_REASONS : REASONS).map((r) => (
                <label key={r} className={styles.reason} data-on={reason === r || undefined}>
                  <input type="radio" name="report-reason" checked={reason === r} onChange={() => setReason(r)} />
                  <span><b>{t(`report.reason_${r}`)}</b><small>{t(maker && r === 'harmful' ? 'report.reasonNoteMaker_harmful' : `report.reasonNote_${r}`)}</small></span>
                </label>
              ))}
            </fieldset>
            <label className={styles.note}>
              <span>{t('report.note')}</span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} placeholder={t('report.notePlaceholder')} />
            </label>
            {problem ? <p role="alert" className={styles.problem}>{problem}</p> : null}
            <footer>
              <span>{t('report.privacy')}</span>
              <button type="button" className={styles.quiet} onClick={onClose} disabled={busy}>{t('report.cancel')}</button>
              <button type="button" className={styles.primary} onClick={() => void submit()} disabled={!reason || busy} data-report-send="">{t('report.send')}</button>
            </footer>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** A quiet Report that opens the window for this thing (or this comment). `className`: the place's own look. */
export function ReportButton({ entry, comment, className, children }: { entry: string; comment?: string | undefined; className?: string; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => { if (requireAccount('report', () => setOpen(true))) setOpen(true); }} data-report={comment ?? entry}>{children}</button>
      {open ? <ReportDialog entry={entry} comment={comment} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
