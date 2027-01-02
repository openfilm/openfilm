import * as React from 'react';
import { COLOR_RULES_VERSION, computeColorMetrics } from 'openfilm/color';
import type { ColorHost } from '../lib/color-files';
import { ColorScopesCard, useScopesSample } from './color-scopes-card';

interface ProvenanceEntry {
  id?: string;
  at?: string;
  source?: string;
  tool?: string;
  rulesVersion?: string;
  clipIds?: string[];
  files?: string[];
  summaryLabel?: string;
  changes?: Record<string, unknown>;
  lutSha256?: string | null;
  reason?: string | null;
  filmRevAfter?: string;
}

function fmtSigned(n: number): string {
  if (!Number.isFinite(n)) return '0.0';
  const rounded = Math.round(n * 10) / 10;
  const val = Object.is(rounded, -0) ? 0 : rounded;
  return val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1);
}

function fmtLocalTime(iso?: string, lang?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleTimeString(lang || undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return d.toTimeString().slice(0, 8);
  }
}

export function ColorReadouts({ host, clipIds, ready, t, lang }: {
  host: ColorHost;
  clipIds: readonly string[];
  ready: boolean;
  t: (key: string) => string;
  lang?: string;
}) {
  const { projectId } = host;
  const sample = useScopesSample(host, clipIds[0], ready);
  const { result, loading, failed, refresh } = sample;
  const metrics = React.useMemo(() => {
    if (!result) return null;
    const { pixels, sample: frame } = result;
    const { width, height, channels, clipId, time, currentTime, purpose, processing, source } = frame;
    return {
      ...computeColorMetrics(pixels, width, height, { channels }),
      clipId, time, sourceTime: currentTime, measurePoint: purpose, processing, source, width, height,
      rulesVersion: COLOR_RULES_VERSION,
    };
  }, [result]);
  const [view, setView] = React.useState<'metrics' | 'json'>('metrics');
  const [prov, setProv] = React.useState<ProvenanceEntry | null>(null);

  const provSeqRef = React.useRef(0);

  const readProv = React.useCallback(() => {
    const seq = ++provSeqRef.current;
    void fetch(`/api/projects/${encodeURIComponent(projectId)}/color-provenance`)
      .then((r) => (r.ok ? r.json() : { data: null }))
      .then((j) => {
        if (provSeqRef.current !== seq) return;
        setProv((j?.data?.entries?.[0] as ProvenanceEntry | undefined) ?? null);
      })
      .catch(() => {
        if (provSeqRef.current !== seq) return;
        setProv(null);
      });
  }, [projectId]);

  React.useEffect(() => {
    readProv();
    return () => { provSeqRef.current++; };
  }, [readProv]);

  React.useEffect(() => {
    let timer: number | null = null;
    const onProv = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        readProv();
      }, 400);
    };
    window.addEventListener('openfilm:colorProvenance', onProv);
    return () => {
      window.removeEventListener('openfilm:colorProvenance', onProv);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [readProv]);

  const balanceLabels = [
    t('plugin.cut.colorHealth.zoneShadows'),
    t('plugin.cut.colorHealth.zoneMidtones'),
    t('plugin.cut.colorHealth.zoneHighlights'),
  ];

  const changeText = React.useMemo(() => {
    if (!prov) return '';
    const keys = prov.changes && typeof prov.changes === 'object' ? Object.keys(prov.changes) : [];
    const parts: string[] = [];
    if (keys.length) {
      parts.push(`${t('plugin.cut.colorHealth.lastChanges')}: ${keys.slice(0, 6).join(', ')}`);
    } else if (Array.isArray(prov.files) && prov.files.length) {
      const names = prov.files.slice(0, 4).map((p) => p.split('/').pop() || p);
      parts.push(`${t('plugin.cut.colorHealth.lastChanges')}: ${names.join(', ')}`);
    }
    if (prov.lutSha256) {
      parts.push(`${t('plugin.cut.colorHealth.lutHash')} ${prov.lutSha256.slice(0, 8)}`);
    }
    return parts.join(' · ');
  }, [prov, t]);

  return (
    <>
    <div data-color-health="1" className="mt-2 border-t border-[var(--border)] pt-2 flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-1">
        <span className="truncate text-[10.5px] font-medium text-[var(--text-muted)]">
          {t('plugin.cut.colorHealth.title')}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <div className="flex items-center rounded-[5px] bg-[var(--bg-field)] p-[1px]">
            <button
              type="button"
              data-health-view="metrics"
              aria-pressed={view === 'metrics'}
              onClick={() => setView('metrics')}
              className={`rounded-[4px] px-1.5 py-0.5 text-[10px] leading-[14px] transition ${
                view === 'metrics'
                  ? 'bg-[var(--bg-hover)] text-[var(--text)] font-medium'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {t('plugin.cut.colorHealth.viewMetrics')}
            </button>
            <button
              type="button"
              data-health-view="json"
              aria-pressed={view === 'json'}
              onClick={() => setView('json')}
              className={`rounded-[4px] px-1.5 py-0.5 text-[10px] leading-[14px] transition ${
                view === 'json'
                  ? 'bg-[var(--bg-hover)] text-[var(--text)] font-medium'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {t('plugin.cut.colorHealth.viewJson')}
            </button>
          </div>
          <button
            type="button"
            data-health-action="measure"
            disabled={loading || !ready}
            onClick={() => { void refresh(); readProv(); }}
            className="rounded-[5px] bg-[var(--bg-field)] px-2 py-0.5 text-[10.5px] leading-[16px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            {t('plugin.cut.colorHealth.refresh')}
          </button>
        </div>
      </div>

      {loading ? (
        <p className="text-[10px] leading-[14px] text-[var(--text-faint)]">
          {t('plugin.cut.colorHealth.measuring')}
        </p>
      ) : null}

      {failed ? (
        <p data-health-error="1" className="text-[10.5px] text-[var(--warn)]">
          {t('plugin.cut.scopesUi.noSample')}
        </p>
      ) : null}

      {view === 'metrics' && metrics ? (
        <div className="bg-[var(--bg-field)] rounded p-2 flex flex-col gap-1 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--text-muted)]">{t('plugin.cut.colorHealth.lumaRange')}</span>
            <span data-health-luma="1" className="font-mono text-[var(--text)]">
              {metrics.luma.p0_5}% – {metrics.luma.p99_5}%
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--text-muted)]">{t('plugin.cut.colorHealth.clipCrush')}</span>
            <span data-health-clip="1" className="font-mono text-[var(--text)]">
              {t('plugin.cut.colorHealth.clipCrushFmt')
                .replace('{clip}', String(metrics.clippedPct))
                .replace('{crush}', String(metrics.crushedPct))}
            </span>
          </div>

          <div className="flex flex-col gap-0.5 pt-0.5">
            <span className="text-[var(--text-muted)]">{t('plugin.cut.colorHealth.balanceTitle')}</span>
            {([0, 1, 2] as const).map((i) => (
              <div key={i} data-health-balance={String(i)} className="flex items-center justify-between gap-2 pl-1.5 text-[10.5px]">
                <span className="text-[var(--text-faint)]">{balanceLabels[i]}</span>
                <span className="font-mono text-[var(--text)]">
                  R{fmtSigned(metrics.balanceRG[i])} B{fmtSigned(metrics.balanceBG[i])}
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[var(--text-muted)]">{t('plugin.cut.colorHealth.skinLine')}</span>
            <span data-health-skin="1" className="font-mono text-[var(--text)]">
              {metrics.skin.offsetDeg !== null
                ? `${metrics.skin.offsetDeg > 0 ? '+' : ''}${metrics.skin.offsetDeg}° (${t('plugin.cut.colorHealth.skinShare')} ${(metrics.skin.share * 100).toFixed(1)}%)`
                : `— (${t('plugin.cut.colorHealth.skinShare')} ${(metrics.skin.share * 100).toFixed(1)}%)`}
            </span>
          </div>

          <div
            className="pt-0.5 text-[10px] leading-[14px] text-[var(--text-faint)] break-words"
            title={`${metrics.clipId} · ${metrics.source}`}
            data-health-source-time={metrics.sourceTime ?? undefined}
          >
            {lang?.startsWith('zh') ? '最终画面' : 'Final picture'} · {metrics.clipId} · {metrics.time.toFixed(3)}s
            {metrics.sourceTime != null && ` · ${t('plugin.cut.colorHealth.sourceTimeLabel')} ${metrics.sourceTime.toFixed(3)}s`}
          </div>
        </div>
      ) : null}

      {view === 'json' ? (
        <pre
          data-health-json="1"
          className="max-h-[180px] overflow-auto rounded bg-[var(--bg-field)] p-1.5 text-[10px] leading-[14px] font-mono text-[var(--text)]"
        >
          {metrics ? JSON.stringify(metrics, null, 2) : 'null'}
        </pre>
      ) : null}

      <div data-color-provenance="1" className="bg-[var(--bg-field)] rounded p-2 flex flex-col gap-0.5 text-[10.5px]">
        <span className="text-[10px] font-medium text-[var(--text-muted)]">
          {t('plugin.cut.colorHealth.provenanceTitle')}
        </span>
        {prov ? (
          <>
            <div className="text-[var(--text)] break-words">
              <span data-prov-source={prov.source ?? ''}>
                {prov.source === 'agent'
                  ? t('plugin.cut.colorHealth.fromAgent')
                  : t('plugin.cut.colorHealth.fromPanel')}
              </span>
              {prov.at ? ` · ${fmtLocalTime(prov.at, lang)}` : ''}
              {` · ${t('plugin.cut.colorHealth.rulesVersion')}: ${prov.rulesVersion || metrics?.rulesVersion || ''}`}
            </div>
            {changeText ? (
              <div className="text-[10px] leading-[14px] text-[var(--text-faint)] break-words">
                {changeText}
              </div>
            ) : null}
          </>
        ) : (
          <div className="text-[10px] leading-[14px] text-[var(--text-faint)]">
            {t('plugin.cut.colorHealth.noProvenance')}
          </div>
        )}
      </div>
    </div>
    <ColorScopesCard sample={sample} t={t} />
    </>
  );
}
