/**
 * Settings → Developer's Diagnostics, for when something does not work and a person wants to say why: the report to
 * copy (short: `openfilm doctor` with the last week's problems, this browser, the desktop app's agents; lib/diagnostics),
 * the diagnostic file to export (the rest: the logs and the failed turns, zipped; server/diagnostics.mjs), and the
 * problems of the last two weeks, newest first.
 */
import React from 'react';
import { Archive, Check, ChevronDown, CircleAlert, CircleCheck, Copy, Download, FileText, Loader2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { fullReport, pageFacts } from '@/lib/diagnostics';
import { api, studioConnection, type StudioProblem } from '@/api';
import { SettingsButton, SettingsGroup, SettingsInset, SettingsSwitch } from './ui';

/** The report as text, made now: the computer's (with its problems), this browser's, and the app's agents. */
async function makeReport(signal?: AbortSignal): Promise<string> {
  const [computer, app] = await Promise.all([api.doctor(signal), studioHost?.agents?.report?.().catch(() => null) ?? null]);
  return fullReport(computer.text, pageFacts(), app);
}

/**
 * Copying the report: its state, and the report itself when the browser does not let the page copy (an agent's
 * preview pane may not), to select by hand.
 */
export function useReportCopy() {
  const [state, setState] = React.useState<'idle' | 'making' | 'copied' | 'failed'>('idle');
  const [shown, setShown] = React.useState<string | null>(null);
  const copy = () => {
    setState('making');
    setShown(null);
    const copyLocal = async () => {
      const result = await studioHost?.agents?.copyReport?.({ offline: true }).catch(() => null);
      setState(result?.ok ? 'copied' : 'failed');
    };
    if (studioHost?.agents?.copyReport && studioConnection.get() !== 'up') { void copyLocal(); return; }
    void makeReport(AbortSignal.timeout(5000))
      .then((text) => navigator.clipboard.writeText(text).then(() => setState('copied'), () => { setShown(text); setState('idle'); }))
      .catch(copyLocal);
  };
  return { state, shown, copy };
}

/** The button that copies the report, as Settings → Developer and an agent with a problem (Settings → Agents) show it. */
export function CopyReportButton({ copying, variant = 'default' }: { copying: ReturnType<typeof useReportCopy>; variant?: 'default' | 'quiet' }) {
  const t = useT();
  const { state, copy } = copying;
  return (
    <SettingsButton variant={variant} disabled={state === 'making'} onClick={copy}>
      {state === 'making' ? <Loader2 size={15} className="animate-spin" aria-hidden /> : state === 'copied' ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
      {state === 'making' ? t('settings.report.making') : state === 'copied' ? t('settings.report.copied') : t('settings.report.copy')}
    </SettingsButton>
  );
}

/** The report to select, where the page could not copy it. */
export function ReportText({ text }: { text: string }) {
  const t = useT();
  return (
    <textarea readOnly value={text} rows={12} aria-label={t('settings.report.title')} onFocus={(e) => e.currentTarget.select()}
      className="mb-2 w-full resize-y rounded-md border border-[var(--border)] bg-[var(--bg-field)] p-2 font-mono text-[11.5px] leading-snug text-[var(--text)]" />
  );
}

/** The report as a link to copy it, under an agent's problem (Settings → Agents). */
export function ReportLink() {
  const t = useT();
  const copying = useReportCopy();
  return (
    <>
      <p className="text-[13.5px] leading-relaxed text-[var(--text-muted)]">
        <button type="button" onClick={copying.copy} disabled={copying.state === 'making'} title={t('settings.report.hint')}
          className="underline underline-offset-2 hover:text-[var(--text)] disabled:opacity-60">
          {copying.state === 'making' ? t('settings.report.making') : copying.state === 'copied' ? t('settings.report.copied') : t('settings.report.copy')}
        </button>
        {copying.state === 'failed' ? ` ${t('settings.report.failed')}` : null}
      </p>
      {copying.shown ? <ReportText text={copying.shown} /> : null}
    </>
  );
}

/**
 * What an exported file holds, in words, from the names of what went in (server/diagnostics.mjs): each part once, the
 * logs and the turns counted.
 */
function fileParts(files: string[], conversations: boolean, t: (key: string) => string): string[] {
  const count = (prefix: string) => files.filter((f) => f.startsWith(prefix)).length;
  const logs = count('logs/');
  const turns = count('turns/');
  return [
    ...(files.includes('report.txt') ? [t('settings.report.partReport')] : []),
    ...(files.includes('problems.jsonl') ? [t('settings.report.partProblems')] : []),
    ...(logs ? [t('settings.report.partLogs').replace('{count}', String(logs))] : []),
    ...(turns ? [t(conversations ? 'settings.report.partTurnsWords' : 'settings.report.partTurns').replace('{count}', String(turns))] : []),
    ...(files.includes('agents/codex.txt') ? [t('settings.report.partCodex')] : []),
    ...(count('crashes/') ? [t('settings.report.partCrashes').replace('{count}', String(count('crashes/')))] : []),
  ];
}

/* what turning on "Include what was said" adds, said in full before it is on */
const ADDS = ['settings.report.adds1', 'settings.report.adds2', 'settings.report.adds3', 'settings.report.adds4', 'settings.report.adds5'];

/** How many problems show before "Show all". */
const PROBLEMS_SHOWN = 5;

export function DiagnosticsGroup() {
  const t = useT();
  const locale = useLanguage();
  const copying = useReportCopy();
  /* what was said in failed turns: off unless the person turns it on, and only after reading what it adds (`asking`) */
  const [conversations, setConversations] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const [exporting, setExporting] = React.useState<{ state: 'idle' | 'making' | 'failed' } | { state: 'done'; name: string; parts: string[] }>({ state: 'idle' });
  const [problems, setProblems] = React.useState<StudioProblem[] | null>(null);
  const [all, setAll] = React.useState(false);
  React.useEffect(() => { void api.problems().then(setProblems, () => setProblems([])); }, []);

  const exportFile = () => {
    setExporting({ state: 'making' });
    void makeReport()
      .then((report) => api.exportDiagnostics(report, conversations))
      .then((made) => setExporting({ state: 'done', name: made.path.split(/[\\/]/).pop() ?? made.path, parts: fileParts(made.files, made.conversations, t) }))
      .catch(() => setExporting({ state: 'failed' }));
  };

  const when = (iso: string) => {
    const at = new Date(iso);
    return Number.isNaN(at.getTime()) ? iso : at.toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  /* the same problem from the same place, said once with how many times and when last (they come newest first) */
  const grouped = React.useMemo(() => {
    const seen = new Map<string, { p: StudioProblem; times: number }>();
    for (const p of problems ?? []) {
      const key = `${p.agent ?? p.area}\n${p.step ?? ''}\n${p.what}`;
      const had = seen.get(key);
      if (had) had.times++; else seen.set(key, { p, times: 1 });
    }
    return [...seen.values()];
  }, [problems]);
  const shown = all ? grouped : grouped.slice(0, PROBLEMS_SHOWN);

  const exportNote = exporting.state === 'failed' ? t('settings.report.exportFailed')
    : exporting.state === 'done' ? t('settings.report.exported').replace('{name}', exporting.name) : t('settings.report.exportHint');

  return (
    <>
      <SettingsGroup title={t('settings.report.group')}>
        <div className="grid grid-cols-1 gap-3 pt-3 md:grid-cols-2">
          {/* the report: short, to paste in an issue */}
          <ToolCard icon={<FileText size={17} strokeWidth={1.7} aria-hidden />} title={t('settings.report.title')}
            note={copying.state === 'failed' ? t('settings.report.failed') : copying.shown ? t('settings.report.select') : t('settings.report.hint')}
            action={<CopyReportButton copying={copying} />} />
          {/* the file: the rest, zipped; what was said in failed turns only when the person turns it on */}
          <ToolCard icon={<Archive size={17} strokeWidth={1.7} aria-hidden />} title={t('settings.report.export')} note={exportNote}
            action={(
              <SettingsButton disabled={exporting.state === 'making' || asking} onClick={exportFile}>
                {exporting.state === 'making' ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Download size={15} aria-hidden />}
                {exporting.state === 'making' ? t('settings.report.exporting') : t('settings.report.exportButton')}
              </SettingsButton>
            )}>
            <div className="flex items-start gap-3 border-t border-[var(--border)] pt-3">
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] text-[var(--text)]">{t('settings.report.conversations')}</div>
                <div className="mt-0.5 text-[12px] leading-[1.5] text-[var(--text-faint)]">{conversations ? t('settings.report.conversationsOn') : t('settings.report.conversationsHint')}</div>
              </div>
              <SettingsSwitch checked={conversations || asking} label={t('settings.report.conversations')}
                onChange={(on) => { if (on) setAsking(true); else { setAsking(false); setConversations(false); } }} />
            </div>
          </ToolCard>
        </div>
        {copying.shown ? <div className="pt-3"><ReportText text={copying.shown} /></div> : null}
        {asking ? (
          <div className="pt-3">
            <SettingsInset>
              <p className="text-[14px] font-medium text-[var(--text)]">{t('settings.report.addsTitle')}</p>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-[13.5px] leading-relaxed text-[var(--text)]">
                {ADDS.map((key) => <li key={key}>{t(key)}</li>)}
              </ul>
              <p className="text-[13px] leading-relaxed text-[var(--text-muted)]">{t('settings.report.addsKept')}</p>
              <p className="text-[13px] leading-relaxed text-[var(--warn)]">{t('settings.report.addsWho')}</p>
              <div className="flex justify-end gap-1.5">
                <SettingsButton variant="quiet" onClick={() => setAsking(false)}>{t('settings.report.addsNo')}</SettingsButton>
                <SettingsButton onClick={() => { setAsking(false); setConversations(true); }}>{t('settings.report.addsYes')}</SettingsButton>
              </div>
            </SettingsInset>
          </div>
        ) : null}
        {exporting.state === 'done' ? (
          <div className="pt-3 text-[13px] leading-relaxed text-[var(--text-muted)]">
            <p>{t('settings.report.exportedHas')}</p>
            <ul className="list-disc pl-5">{exporting.parts.map((part) => <li key={part}>{part}</li>)}</ul>
          </div>
        ) : null}
      </SettingsGroup>

      <SettingsGroup title={t('settings.report.problems')}>
        <p className="pb-3 text-[13.5px] text-[var(--text-faint)]">{t('settings.report.problemsHint')}</p>
        {problems && !problems.length ? (
          <div className="flex items-center gap-2.5 rounded-[12px] border border-[var(--border)] px-4 py-4 text-[14px] text-[var(--text-muted)]">
            <CircleCheck size={17} className="text-[var(--ok)]" aria-hidden />{t('settings.report.noProblems')}
          </div>
        ) : shown.length ? (
          <div data-problems="" className="overflow-hidden rounded-[12px] border border-[var(--border)]">
            <ul className="divide-y divide-[var(--border)]">
              {shown.map(({ p, times }, i) => <ProblemRow key={`${p.t}:${i}`} problem={p} times={times} when={when(p.t)} />)}
            </ul>
            {grouped.length > PROBLEMS_SHOWN && !all ? (
              <button type="button" onClick={() => setAll(true)}
                className="w-full border-t border-[var(--border)] py-2.5 text-[13px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                {t('settings.report.more').replace('{count}', String(problems?.length ?? 0))}
              </button>
            ) : null}
          </div>
        ) : null}
      </SettingsGroup>
    </>
  );
}

/**
 * A problem's line as a person reads it: a service's error sent as JSON (a 522 page of Cloudflare's, an API's error
 * body) said by its title or message, what came before it kept (the status). Anything else as it is.
 */
export function problemHeadline(what: string): string {
  const at = what.indexOf('{');
  if (at < 0) return what;
  try {
    const said = JSON.parse(what.slice(at)) as Record<string, unknown> & { error?: { message?: unknown } | string };
    const words = [said.title, typeof said.error === 'object' ? said.error?.message : said.error, said.message, said.detail].find((w) => typeof w === 'string' && w.trim());
    if (typeof words === 'string') return `${what.slice(0, at).trim()} ${words.trim()}`.trim();
  } catch { /* not JSON: as it is */ }
  return what;
}

/** Past this many characters a problem's words are folded to two lines, the rest a click away. */
const FOLDED = 160;

/**
 * One problem: its headline in two lines at most, where it came from, when (and how many times). Folded, a click
 * shows the words in full, to select or copy for an issue.
 */
function ProblemRow({ problem: p, times, when }: { problem: StudioProblem; times: number; when: string }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const headline = problemHeadline(p.what);
  const folds = headline !== p.what || p.what.length > FOLDED;
  const head = (
    <>
      <CircleAlert size={15} className="mt-[3px] shrink-0 text-[var(--err)]" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className={`break-words text-[13.5px] leading-snug text-[var(--text)] ${open ? '' : 'line-clamp-2'}`}>{headline}</div>
        <div className="mt-1 truncate text-[12px] text-[var(--text-faint)]">{[p.agent ?? p.area, p.step].filter(Boolean).join(' · ')}</div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="flex items-center gap-1 text-[12.5px] tabular-nums text-[var(--text-muted)]">
          {when}
          {folds ? <ChevronDown size={14} aria-hidden className={`text-[var(--text-faint)] transition-transform ${open ? 'rotate-180' : ''}`} /> : null}
        </span>
        {times > 1 ? <span className="rounded-full bg-[var(--bg-field)] px-2 py-px text-[11.5px] tabular-nums text-[var(--text-muted)]">{t('settings.report.times').replace('{n}', String(times))}</span> : null}
      </div>
    </>
  );
  return (
    <li>
      {folds ? (
        <button type="button" aria-expanded={open} title={open ? t('settings.report.collapse') : t('settings.report.expand')} onClick={() => setOpen((o) => !o)}
          className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-[var(--bg-hover)]">{head}</button>
      ) : <div className="flex items-start gap-3 px-4 py-3">{head}</div>}
      {open ? (
        <div className="relative mx-4 mb-3 ml-[43px] rounded-[8px] bg-[var(--bg-field)]">
          <pre className="max-h-[240px] select-text overflow-auto whitespace-pre-wrap break-all p-3 pr-20 font-mono text-[11.5px] leading-relaxed text-[var(--text-muted)]">{p.what}</pre>
          <button type="button" onClick={() => void navigator.clipboard.writeText(p.what).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {})}
            className="absolute right-2 top-2 flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}{copied ? t('settings.report.copiedOne') : t('settings.report.copyOne')}
          </button>
        </div>
      ) : null}
    </li>
  );
}

/**
 * One of Diagnostics' two tools, as a card: its mark and name, what it does, its button; `children` above the button.
 * Outlined on the page's own ground, as the problems' list under it is: one kind of box on the page, no fill in a fill.
 */
function ToolCard({ icon, title, note, action, children }: { icon: React.ReactNode; title: string; note: string; action: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-[var(--border)] p-4">
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-field)] text-[var(--text-muted)]">{icon}</span>
        <span className="text-[15px] font-medium text-[var(--text)]">{title}</span>
      </div>
      <p className="text-[13px] leading-[1.6] text-[var(--text-muted)]">{note}</p>
      {children}
      <div className="mt-auto flex pt-1">{action}</div>
    </div>
  );
}
