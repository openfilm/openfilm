import * as React from 'react';
import { ChartColumn } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { socialWords } from '@/i18n/social';
import { analyticsWords } from '@/i18n/social-analytics';
import { HistoryList, ReadingSummary, StudioReader } from './Analytics';
import { postLink, type Account, type Draft } from './model';
import { biliPostId, matchingBiliExports, replacePlatformReport, type Observation, type PlatformReport } from './metrics';
import styles from './Analytics.module.css';

interface Props {
  accounts: Account[];
  drafts: Draft[];
  reports: PlatformReport[];
  revision: number;
  saving: boolean;
  onChange: (reports: PlatformReport[]) => void;
  onExport: (draft: Draft) => void;
}

/** A direct lookup is keyed by account and BV. Never manufacture an export or a submission. */
export function PlatformLookup({ accounts, drafts, reports, saving, revision, onChange, onExport }: Props) {
  const lang = useLanguage();
  const w = analyticsWords[lang];
  const s = socialWords(lang);
  const available = accounts.filter(a => a.platform === 'bilibili');
  const [accountId, setAccountId] = React.useState(available[0]?.id ?? '');
  const [input, setInput] = React.useState('');
  const [reading, setReading] = React.useState<number>();
  const account = available.find(a => a.id === accountId);
  const link = postLink('bilibili', input);
  const bvid = biliPostId(link);
  const saved = reports.find(r => r.account.id === accountId && r.bvid === bvid);
  const linked = bvid ? matchingBiliExports(drafts, accountId, bvid) : [];
  const observations = saved?.observations ?? [];
  const busy = reading !== undefined;
  const invalid = input.trim() !== '' && !bvid;
  const label = (a: Account) => [s('bilibili'), a.label].filter(Boolean).join(' · ');
  function persist(item: Account, id: string, rows: Observation[]) {
    if (saving) return;
    setReading(undefined);
    onChange(replacePlatformReport(reports, item, id, rows));
  }
  return (
    <div className={styles.stack} data-social-analytics="" data-social-lookup="">
      <section className={styles.card}>
        <header className={styles.head}>
          <h3>{w.lookup}</h3>
          {reports.length > 0 && <select data-social-lookup-recent="" className={styles.recent} aria-label={w.savedPosts}
            disabled={busy} value={saved ? reports.indexOf(saved) : ''} onChange={event => {
              const item = event.target.value ? reports[Number(event.target.value)] : undefined;
              setAccountId(item?.account.id ?? available[0]?.id ?? '');
              setInput(item?.bvid ?? '');
            }}>
            <option value="">{w.savedPosts}</option>
            {reports.map((r, index) => <option value={index} key={r.account.id + r.bvid}>{r.bvid} · {label(r.account)}</option>)}
          </select>}
        </header>
        <p>{w.lookupNote}</p>
        <form className={styles.editor} onSubmit={event => {
          event.preventDefault();
          if (!busy && !saving && account && bvid) setReading(revision);
        }}>
          <div className={styles.fields}>
            <label>{w.account}
              <select data-social-lookup-account="" value={accountId} disabled={busy}
                onChange={event => { setAccountId(event.target.value); setInput(''); }}>
                {!account && <option disabled value={accountId}>{w.removedAccount}</option>}
                {available.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}
              </select>
            </label>
            <label>{w.bvOrUrl}
              <input data-social-lookup-bv="" disabled={busy || !account} value={input} aria-invalid={invalid}
                onChange={event => setInput(event.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
            </label>
          </div>
          {invalid && <p role="alert" className={styles.warn}>{w.invalidBv}</p>}
          {!busy && <div className={styles.actions}>
            <button type="submit" className={styles.primary} data-social-lookup-read="" disabled={saving || !account || !bvid}>
              <ChartColumn size={14} aria-hidden />{w.readStudio}
            </button>
            {linked.map(draft => (
              <button type="button" key={draft.id} data-social-lookup-export={draft.id} onClick={() => onExport(draft)}>
                {w.linkedExport} · {draft.common.title || draft.source.name}
              </button>
            ))}
          </div>}
        </form>
        {busy && (reading !== revision || !account || !bvid ?
          <div className={styles.actions}><p role="status">{w.changed}</p>
            <button type="button" onClick={() => setReading(undefined)}>{w.cancel}</button></div> :
          <StudioReader target={{ account, observations, link }} saving={saving}
            onChange={rows => persist(account, bvid, [...observations, ...rows])} onCancel={() => setReading(undefined)} />)}
      </section>
      {!busy && saved && (
        <section className={styles.card} key={saved.account.id + saved.bvid} data-social-lookup-result={saved.bvid}>
          <h3>{saved.bvid} · {label(saved.account)}</h3>
          <ReadingSummary account={saved.account} observations={saved.observations} />
          <HistoryList target={saved} onChange={rows => persist(saved.account, saved.bvid, rows)} />
        </section>
      )}
    </div>
  );
}
