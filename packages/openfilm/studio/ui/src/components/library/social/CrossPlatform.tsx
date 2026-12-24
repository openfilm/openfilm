import * as React from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Download, FileSpreadsheet, Link2 } from 'lucide-react';
import { useLanguage, type Language } from '@/i18n';
import { analyticsWords } from '@/i18n/social-analytics';
import { crossWords } from '@/i18n/social-cross-platform';
import { socialWords } from '@/i18n/social';
import { applyBatch, comparisons, csvTemplate, portfolio, previewBatch, type BatchPreview, type BatchRow } from './crossReadings';
import { metricsFor, type Metric, type PlatformReport, type Scope } from './metrics';
import { platformLabel, type Account, type Draft } from './model';
import { maxFileBytes, readReport } from './report';
import { Channel } from './Channel';
import styles from './CrossPlatform.module.css';

interface Props {
  draft: Draft;
  reports: PlatformReport[];
  onSelect: (accountId: string) => void;
  onSave: (next: Draft) => Promise<boolean>;
  saving: boolean;
}

const date = (stamp: string) => stamp.replace('T', ' ');
const name = (account: Account, lang: Language) => [platformLabel(account.platform, lang), account.label].filter(Boolean).join(' · ');
const scope = (row: Scope, lang: Language) => [analyticsWords[lang][row.period], analyticsWords[lang][row.traffic]].join(' · ');
const label = (key: Metric, lang: Language, account?: Account) =>
  key === 'views' && account?.platform === 'xiaohongshu' ? analyticsWords[lang].redNote.views : analyticsWords[lang][key];

function number(value: number, lang: Language) {
  return value.toLocaleString(lang, { maximumFractionDigits: 8 });
}

function delta(value: number, key: Metric, lang: Language) {
  const w = analyticsWords[lang];
  const rounded = Number(value.toFixed(8));
  if (!rounded) return w.unchanged;
  return (rounded > 0 ? '+' : '') + number(rounded, lang) + (key === 'completion' ? ' ' + w.points : '');
}

function Pages({ start, total, size, move }: { start: number; total: number; size: number; move: (start: number) => void }) {
  const w = analyticsWords[useLanguage()];
  return total > size ? <span className={styles.pages}>
    <button type="button" disabled={!start} aria-label={w.previous} onClick={() => move(start - size)}><ChevronLeft size={15} /></button>
    {start + 1}–{Math.min(start + size, total)} / {total}
    <button type="button" disabled={start + size >= total} aria-label={w.next} onClick={() => move(start + size)}><ChevronRight size={15} /></button>
  </span> : null;
}

export function CrossPlatform(props: Props) {
  const { draft, reports, onSelect, saving } = props;
  const lang = useLanguage();
  const w = analyticsWords[lang], c = crossWords[lang];
  const [metric, setMetric] = React.useState<Metric>('views');
  const [open, setOpen] = React.useState(false);
  const [saved, setSaved] = React.useState(0);
  const rows = React.useMemo(() => comparisons(draft, reports), [draft, reports]);
  if (!rows.length) return null;
  const available = metricsFor('bilibili').filter(key => rows.some(row => row.point?.values[key] !== undefined));
  const key = available.includes(metric) ? metric : available[0] ?? 'views';
  const count = rows.filter(row => row.point).length;
  return <section className={styles.panel} data-social-cross-platform="">
    <header className={styles.head}>
      <h3>{c.summary} <small>{c.available} {count}/{rows.length}</small></h3>
      <div className={styles.tools}>
        {available.length > 1 && <select data-social-cross-metric="" aria-label={c.metric} value={key}
          onChange={e => setMetric(e.target.value as Metric)}>
          {available.map(k => <option key={k} value={k}>{label(k, lang)}</option>)}
        </select>}
        <button type="button" className={styles.action} data-social-batch-open="" aria-expanded={open}
          disabled={saving} onClick={() => { setSaved(0); setOpen(!open); }}>
          <FileSpreadsheet size={15} aria-hidden />{c.batch}
        </button>
      </div>
    </header>
    <div className={styles.grid}>
      {rows.map(({ target: { account }, point, shared }) => {
        const value = point?.values[key], before = point?.before?.[key];
        return <button type="button" key={account.id} className={styles.tile} data-social-cross-target={account.id}
          onClick={() => onSelect(account.id)}>
          <span className={styles.name}><Channel platform={account.platform} /><bdi>{name(account, lang)}</bdi><ChevronRight size={15} aria-hidden /></span>
          {point ? <>
            <span className={styles.figure}>
              <b>{value === undefined ? '—' : number(value, lang)}</b>
              {value === undefined ? c.absent : label(key, lang, account)}
            </span>
            {before !== undefined && value !== undefined && point.previous &&
              <span className={styles.change}><strong data-up={value > before}>{delta(value - before, key, lang)}</strong>
                {w.compare} {date(point.previous)}</span>}
            <span className={styles.time}>{point.sources.includes('studio') ? w.observed : w.asOf} {date(point.latest.asOf)}</span>
            <span>{scope(point.latest, lang)}</span>
          </> : <span className={styles.pending}>{c.pending}</span>}
          {shared && <span className={styles.link}><Link2 size={13} aria-hidden />{c.shared}</span>}
        </button>;
      })}
    </div>
    {count > 0 && <p>{c.comparison}</p>}
    {saved > 0 && <p role="status">{c.imported} · {saved}</p>}
    {open && <Batch key={draft.id} {...props} done={n => { setOpen(false); setSaved(n); }} />}
  </section>;
}

function status(code: BatchRow['status'], lang: Language) {
  const c = crossWords[lang], w = analyticsWords[lang];
  switch (code) {
    case 'shared': case 'wrongAccount': case 'wrongScope': case 'wrongMetric': case 'wrongVersion': return c[code];
    default: return w[code];
  }
}

function Preview({ data, onSelect }: { data: BatchPreview; onSelect: Props['onSelect'] }) {
  const lang = useLanguage();
  const w = analyticsWords[lang], c = crossWords[lang];
  const [start, move] = React.useState(0);
  const size = 8;
  const skipped = data.rows.length - data.accepted.length;
  return <>
    <div className={styles.head}>
      <span role="status">{w.ready} {data.accepted.length} · {w.account} {data.accounts} · {w.ignored} {skipped}</span>
      <Pages start={start} total={data.rows.length} size={size} move={move} />
    </div>
    <div className={styles.scroll}>
      <table aria-label={w.preview}>
        <thead><tr><th>{w.row}</th><th>{w.account}</th><th>{w.asOf} (UTC+8)</th><th>{c.metrics}</th><th>{w.preview}</th></tr></thead>
        <tbody>
          {data.rows.slice(start, start + size).map(row => <tr key={row.index} data-social-batch-row={row.status}>
            <td>{row.index + 2}</td>
            <td>{row.target ? name(row.target.account, lang) : row.platform || '—'}</td>
            <td>{row.status === 'ready' ? <>{date(row.record.asOf)}<br />{scope(row.record, lang)}</> : row.date}</td>
            <td>{row.status === 'ready' && metricsFor(row.target.account.platform).map(key => {
              const value = row.record.values[key];
              return value === undefined ? null : <div key={key}>{label(key, lang, row.target.account)} {number(value, lang)}</div>;
            })}</td>
            <td data-result={row.status}>{row.status === 'shared' && row.target ?
              <button type="button" className={styles.jump} onClick={() => onSelect(row.target!.account.id)}>
                {c.shared}<ArrowRight size={13} aria-hidden />
              </button> : status(row.status, lang)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </>;
}

function Batch({ draft, reports, saving, onSave, onSelect, done }: Props & { done: (count: number) => void }) {
  const lang = useLanguage();
  const c = crossWords[lang], w = analyticsWords[lang], s = socialWords(lang);
  const input = React.useRef<HTMLInputElement>(null);
  const writing = React.useRef(false);
  const [file, setFile] = React.useState<BatchPreview | 'invalid' | 'columns' | 'reading'>();
  const [confirmed, confirm] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const targets = comparisons(draft, reports);
  const data = typeof file === 'object' ? file : undefined;
  const stale = data && (data.draft !== draft || data.reports !== reports);
  React.useEffect(() => {
    if (stale && input.current) input.current.value = '';
  }, [stale]);
  async function choose(selected?: File) {
    setFailed(false);
    confirm(false);
    if (!selected) { setFile(undefined); return; }
    setFile('reading');
    let text = '';
    if (selected.size <= maxFileBytes) text = await selected.text().catch(() => '');
    if (input.current?.files?.[0] !== selected) return;
    const report = readReport(text);
    setFile(report ? previewBatch(report, draft, reports, Date.now()) ?? 'columns' : 'invalid');
  }
  async function submit() {
    if (!data || saving || writing.current || !confirmed) return;
    const next = applyBatch(data, draft, reports, Date.now());
    if (!next) return;
    writing.current = true;
    setBusy(true);
    try {
      if (await onSave(next)) done(data.accepted.length);
      else setFailed(true);
    } catch { setFailed(true); }
    finally { writing.current = false; setBusy(false); }
  }
  return <div className={styles.batch}>
    {targets.some(row => row.shared) && <p>{c.sharedHint}</p>}
    {targets.some(row => !row.shared) && <>
      <div className={styles.head}>
        <b>{c.batch}</b>
        <a className={styles.action} data-social-batch-template="" download="metrics.csv"
          href={'data:text/csv;charset=utf-8,' + encodeURIComponent(csvTemplate(draft, reports))}>
          <Download size={14} aria-hidden />{c.download}
        </a>
      </div>
      <p>{c.fileHint} {c.dateHint}</p>
      <p>{c.scopeHint}</p>
      {targets.some(row => !row.shared && row.target.account.label) &&
        <details><summary>{w.account} · accountId</summary>
          {targets.filter(row => !row.shared && row.target.account.label).map(({ target: { account } }) =>
            <p key={account.id}><bdi>{name(account, lang)}</bdi> · <code>{account.id}</code></p>)}
        </details>}
      <input ref={input} type="file" data-social-batch-file="" aria-label={w.file} accept=".csv,.tsv,text/csv" disabled={saving || busy}
        onChange={e => void choose(e.target.files?.[0])} />
      {file === 'reading' && <p role="status">{c.reading}</p>}
      {file === 'invalid' && <p role="alert">{w.invalidFile}</p>}
      {file === 'columns' && <p role="alert">{c.columns}</p>}
      {failed && <p role="alert">{s('failure')}</p>}
      {stale && !busy && <p role="alert">{c.changed}</p>}
      {data && !stale && <>
        <Preview data={data} onSelect={onSelect} />
        {data.accepted.length > 0 && <div className={styles.head}>
          <label><input type="checkbox" checked={confirmed} disabled={saving || busy} data-social-batch-confirm=""
            onChange={e => confirm(e.target.checked)} />{c.confirm}</label>
          <button type="button" className={styles.save} data-social-batch-save="" onClick={() => void submit()}
            disabled={saving || busy || !confirmed}>{busy ? s('saving') : c.apply + ' · ' + data.accepted.length}</button>
        </div>}
      </>}
    </>}
  </div>;
}

export function Portfolio({ drafts, reports, onOpen }: {
  drafts: Draft[]; reports: PlatformReport[]; onOpen: (draft: Draft) => void;
}) {
  const lang = useLanguage();
  const c = crossWords[lang];
  const versions = React.useMemo(() => portfolio(drafts, reports), [drafts, reports]);
  const [page, move] = React.useState(0);
  if (!versions.length) return null;
  const start = page < versions.length ? page : 0;
  return <section className={styles.panel} data-social-portfolio="">
    <header className={styles.head}>
      <h3>{c.portfolio}</h3>
      <Pages start={start} total={versions.length} size={3} move={move} />
    </header>
    {versions.slice(start, start + 3).map(({ draft, rows, missing }) =>
      <button type="button" key={draft.id} className={styles.version} data-social-portfolio-open={draft.id} onClick={() => onOpen(draft)}>
        <span className={styles.name}>
          <bdi>{draft.common.title || draft.source.name}
            <small>{new Date(draft.source.finishedAt || draft.createdAt).toLocaleString(lang)}</small>
          </bdi>
          <span>{missing ? c.pending + ' ' + missing : c.available + ' ' + rows.length}</span>
          <ChevronRight size={15} aria-hidden />
        </span>
        <span className={styles.chips}>
          {rows.map(({ target: { account }, point }) => {
            const key = metricsFor(account.platform).find(k => point?.values[k] !== undefined);
            return <span key={account.id} title={point && [date(point.latest.asOf) + (point.latest.period === 'daily' ? '' : ' (UTC+8)'), scope(point.latest, lang)].join(' · ')}>
              <bdi>{name(account, lang)}</bdi> · {key && point
                ? label(key, lang, account) + ' ' + number(point.values[key]!, lang) + ' · ' + scope(point.latest, lang)
                : c.pending}
            </span>;
          })}
        </span>
      </button>)}
  </section>;
}
