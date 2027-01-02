/**
 * Live display-domain video scopes card (waveform, RGB parade, BT.709 vectorscope, RGB histogram)
 * sharing a single preview frame sample from `ColorHost.sampleFrame`.
 */
import * as React from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { SKIN_LINE_DEG, bt709BarTargets, computeScopes } from 'openfilm/color';
import type { ColorHost } from '../lib/color-files';
import { framePixels, type FrameSample } from '../lib/match-frame';

export type ScopeTab = 'grid' | 'waveform' | 'parade' | 'vector' | 'histogram';
export type ScopeKind = 'waveform' | 'parade' | 'vector' | 'histogram';

export type ScopeData = ReturnType<typeof computeScopes>;

const BAR_COLORS: Record<string, string> = {
  yellow: '#facc15',
  cyan: '#22d3ee',
  green: '#4ade80',
  magenta: '#e879f9',
  red: '#f87171',
  blue: '#60a5fa',
};

const TABS: readonly ScopeTab[] = ['grid', 'waveform', 'parade', 'vector', 'histogram'];
const MINI_KINDS: readonly { kind: ScopeKind; titleKey: string }[] = [
  { kind: 'waveform', titleKey: 'plugin.cut.scopesUi.waveTitle' },
  { kind: 'parade', titleKey: 'plugin.cut.scopesUi.paradeTitle' },
  { kind: 'vector', titleKey: 'plugin.cut.scopesUi.vecTitle' },
  { kind: 'histogram', titleKey: 'plugin.cut.scopesUi.histTitle' },
];

/** One request feeds the scopes and health readout. A seek invalidates even an in-flight reply. */
export function useScopesSample(host: ColorHost, clipId: string | undefined, active: boolean, intervalMs = 1600) {
  const { sampleFrame, projectId, playhead } = host;
  const [result, setResult] = React.useState<{
    data: ScopeData; sample: FrameSample; pixels: Uint8Array;
  } | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const request = React.useRef(0);
  const refresh = React.useCallback(async () => {
    if (!active || !clipId || !sampleFrame) return;
    const seq = ++request.current;
    setLoading(true);
    try {
      const sample = await sampleFrame(clipId, 384, 'final');
      if (seq !== request.current) return;
      if (!sample || sample.clipId !== clipId || sample.purpose !== 'final') throw new Error('No current frame');
      const pixels = framePixels(sample);
      const data = computeScopes(pixels, sample.width, sample.height, { channels: sample.channels });
      setResult({ data, sample, pixels });
      setFailed(false);
    } catch {
      if (seq !== request.current) return;
      setResult(null);
      setFailed(true);
    } finally {
      if (seq === request.current) setLoading(false);
    }
  }, [active, clipId, sampleFrame]);

  React.useLayoutEffect(() => {
    setResult(null);
    setFailed(false);
    setLoading(false);
    if (!active || !clipId || !sampleFrame) return;
    let timer: number;
    let anchor = playhead?.clock.line?.()?.at;
    const seek = () => {
      const next = playhead?.clock.line?.()?.at;
      if (next != null && next === anchor) return;
      anchor = next;
      request.current++;
      setResult(null);
      setFailed(false);
      setLoading(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 120);
    };
    const unsubscribe = playhead?.store.subscribe(seek);
    void refresh();
    const id = window.setInterval(refresh, intervalMs);
    return () => {
      request.current++;
      unsubscribe?.();
      window.clearTimeout(timer);
      window.clearInterval(id);
    };
  }, [active, clipId, intervalMs, playhead, projectId, refresh, sampleFrame]);

  return { data: result?.data ?? null, result, loading, failed, refresh };
}

/** Lightweight luma histogram (256 bins) sampled from the preview frame for the curve editor backdrop. */
export function useLumaHistogram(host: ColorHost, clipId: string | undefined, active: boolean): number[] | null {
  const { data } = useScopesSample(host, clipId, active, 2000);
  return data ? data.luma256 : null;
}

function setupCanvas(canvas: HTMLCanvasElement, cssW: number, cssH: number): CanvasRenderingContext2D | null {
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const w = Math.max(120, Math.round(cssW));
  const h = Math.max(80, Math.round(cssH));
  const pw = Math.round(w * dpr);
  const ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0f1115';
  ctx.fillRect(0, 0, w, h);
  return ctx;
}

function drawWaveform(canvas: HTMLCanvasElement, data: ScopeData | null, cssW: number, cssH: number) {
  const w = Math.max(120, Math.round(cssW));
  const h = Math.max(80, Math.round(cssH));
  const ctx = setupCanvas(canvas, w, h);
  if (!ctx) return;

  const padL = 20;
  const padR = 4;
  const padT = 6;
  const padB = 6;
  const pw = w - padL - padR;
  const ph = h - padT - padB;

  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1;
  ctx.font = '8px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const [pct, label] of [[1, '100'], [0.5, '50'], [0, '0']] as const) {
    const y = Math.round(padT + (1 - pct) * ph) + 0.5;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
    ctx.fillText(label, padL - 3, y);
  }
  ctx.strokeStyle = 'rgba(74,222,128,0.28)';
  ctx.beginPath();
  ctx.moveTo(padL, Math.round(padT) + 0.5);
  ctx.lineTo(w - padR, Math.round(padT) + 0.5);
  ctx.stroke();

  if (!data) return;
  const { cols, rows, cells } = data.waveform;
  let max = 0;
  for (let i = 0; i < cells.length; i++) if (cells[i]! > max) max = cells[i]!;
  if (max <= 0) return;
  const logMax = Math.log1p(max);
  const cw = pw / cols;
  const ch = ph / rows;
  const drawW = Math.max(1, cw + 0.35);
  const drawH = Math.max(1, ch + 0.35);
  for (let r = 0; r < rows; r++) {
    const y = padT + r * ch;
    const rowOff = r * cols;
    for (let c = 0; c < cols; c++) {
      const v = cells[rowOff + c]!;
      if (!v) continue;
      const alpha = Math.min(1, 0.15 + (Math.log1p(v) / logMax) * 0.85);
      ctx.fillStyle = `rgba(74,222,128,${alpha.toFixed(3)})`;
      ctx.fillRect(padL + c * cw, y, drawW, drawH);
    }
  }
}

function drawParade(canvas: HTMLCanvasElement, data: ScopeData | null, cssW: number, cssH: number) {
  const w = Math.max(120, Math.round(cssW));
  const h = Math.max(80, Math.round(cssH));
  const ctx = setupCanvas(canvas, w, h);
  if (!ctx) return;

  const padL = 4;
  const padR = 4;
  const padT = 6;
  const padB = 13;
  const gap = 2;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const segW = (pw - gap * 2) / 3;

  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.lineWidth = 1;
  for (const pct of [1, 0.5, 0]) {
    const y = Math.round(padT + (1 - pct) * ph) + 0.5;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
  }
  for (let k = 1; k <= 2; k++) {
    const x = Math.round(padL + segW * k + gap * (k - 0.5)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + ph);
    ctx.stroke();
  }

  const channels: readonly { label: string; color: string; rgb: string; cells: number[] | null }[] = [
    { label: 'R', color: '#f87171', rgb: '248,113,113', cells: data ? data.parade.r : null },
    { label: 'G', color: '#4ade80', rgb: '74,222,128', cells: data ? data.parade.g : null },
    { label: 'B', color: '#60a5fa', rgb: '96,165,250', cells: data ? data.parade.b : null },
  ];

  ctx.font = '8px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  for (let idx = 0; idx < 3; idx++) {
    const ch = channels[idx]!;
    const sx = padL + idx * (segW + gap);
    ctx.fillStyle = ch.color;
    ctx.fillText(ch.label, sx + segW * 0.5, h - 1);

    if (!data || !ch.cells) continue;
    const { cols, rows } = data.parade;
    let max = 0;
    for (let i = 0; i < ch.cells.length; i++) if (ch.cells[i]! > max) max = ch.cells[i]!;
    if (max <= 0) continue;
    const logMax = Math.log1p(max);
    const cw = segW / cols;
    const rh = ph / rows;
    const drawW = Math.max(1, cw + 0.3);
    const drawH = Math.max(1, rh + 0.3);
    for (let r = 0; r < rows; r++) {
      const y = padT + r * rh;
      const rowOff = r * cols;
      for (let c = 0; c < cols; c++) {
        const v = ch.cells[rowOff + c]!;
        if (!v) continue;
        const alpha = Math.min(1, 0.15 + (Math.log1p(v) / logMax) * 0.85);
        ctx.fillStyle = `rgba(${ch.rgb},${alpha.toFixed(3)})`;
        ctx.fillRect(sx + c * cw, y, drawW, drawH);
      }
    }
  }
}

function drawVectorscope(canvas: HTMLCanvasElement, data: ScopeData | null, cssW: number, cssH: number) {
  const w = Math.max(120, Math.round(cssW));
  const h = Math.max(80, Math.round(cssH));
  const ctx = setupCanvas(canvas, w, h);
  if (!ctx) return;

  const cx = w * 0.5;
  const cy = h * 0.5;
  const R = Math.max(24, Math.min(w, h) * 0.5 - 10);

  /* graticule circles + crosshair */
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.75, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx - R, cy);
  ctx.lineTo(cx + R, cy);
  ctx.moveTo(cx, cy - R);
  ctx.lineTo(cx, cy + R);
  ctx.stroke();

  /* 123° BT.709 skin-tone indicator line */
  const skinRad = (SKIN_LINE_DEG * Math.PI) / 180;
  const sx = cx + Math.cos(skinRad) * R;
  const sy = cy - Math.sin(skinRad) * R;
  ctx.save();
  ctx.strokeStyle = 'rgba(250,204,21,0.75)';
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(sx, sy);
  ctx.stroke();
  ctx.restore();
  ctx.font = '8px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = 'rgba(250,204,21,0.85)';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(`${SKIN_LINE_DEG}°`, Math.max(22, sx - 2), Math.max(2, sy - 1));

  /* BT.709 100% and 75% color-bar targets (already normalized by shared norm === data.vecNorm) */
  const targets = bt709BarTargets();
  for (const t of targets.t75) {
    const px = cx + t.x * R;
    const py = cy - t.y * R;
    ctx.strokeStyle = BAR_COLORS[t.name] ?? 'rgba(255,255,255,0.6)';
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1;
    ctx.strokeRect(px - 1.5, py - 1.5, 3, 3);
  }
  ctx.globalAlpha = 1;
  for (const t of targets.t100) {
    const px = cx + t.x * R;
    const py = cy - t.y * R;
    ctx.strokeStyle = BAR_COLORS[t.name] ?? '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(px - 2.5, py - 2.5, 5, 5);
  }

  /* scatter cloud from vectorscope.cells (mapped to normalized [-1, 1] by data.vecNorm) */
  if (!data) return;
  const { size, cells } = data.vectorscope;
  let max = 0;
  for (let i = 0; i < cells.length; i++) if (cells[i]! > max) max = cells[i]!;
  if (max <= 0) return;
  const logMax = Math.log1p(max);
  const denom = Math.max(1, size - 1);
  const dot = Math.max(1.2, (2 * R) / size);
  for (let r = 0; r < size; r++) {
    const ny = 1 - (r / denom) * 2;
    const py = cy - ny * R;
    const rowOff = r * size;
    for (let c = 0; c < size; c++) {
      const v = cells[rowOff + c]!;
      if (!v) continue;
      const nx = (c / denom) * 2 - 1;
      const px = cx + nx * R;
      const alpha = Math.min(1, 0.18 + (Math.log1p(v) / logMax) * 0.82);
      ctx.fillStyle = `rgba(103,232,249,${alpha.toFixed(3)})`;
      ctx.fillRect(px - dot * 0.5, py - dot * 0.5, dot, dot);
    }
  }
}

function drawHistogram(canvas: HTMLCanvasElement, data: ScopeData | null, cssW: number, cssH: number) {
  const w = Math.max(120, Math.round(cssW));
  const h = Math.max(80, Math.round(cssH));
  const ctx = setupCanvas(canvas, w, h);
  if (!ctx) return;

  const padL = 4;
  const padR = 4;
  const padT = 6;
  const padB = 13;
  const pw = w - padL - padR;
  const ph = h - padT - padB;

  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.lineWidth = 1;
  for (const frac of [0.25, 0.5, 0.75]) {
    const x = Math.round(padL + pw * frac) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + ph);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(padL, padT + ph + 0.5);
  ctx.lineTo(padL + pw, padT + ph + 0.5);
  ctx.stroke();

  ctx.font = '8px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.fillText('0', padL, h - 1);
  ctx.textAlign = 'right';
  ctx.fillText('255', w - padR, h - 1);

  if (!data) return;
  let max = 1;
  for (let i = 1; i < 255; i++) {
    if (data.histR[i]! > max) max = data.histR[i]!;
    if (data.histG[i]! > max) max = data.histG[i]!;
    if (data.histB[i]! > max) max = data.histB[i]!;
  }
  const logMax = Math.log1p(max);
  const drawSeries = (bins: readonly number[], fill: string, stroke: string) => {
    ctx.beginPath();
    ctx.moveTo(padL, padT + ph);
    for (let i = 0; i < 256; i++) {
      const x = padL + (i / 255) * pw;
      const norm = Math.min(1, Math.log1p(bins[i]!) / logMax);
      const y = padT + ph - norm * ph;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(padL + pw, padT + ph);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  };

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  drawSeries(data.histR, 'rgba(255,80,80,0.42)', 'rgba(255,80,80,0.75)');
  drawSeries(data.histG, 'rgba(80,220,120,0.42)', 'rgba(80,220,120,0.75)');
  drawSeries(data.histB, 'rgba(90,150,255,0.42)', 'rgba(90,150,255,0.75)');
  ctx.restore();
}

function ScopeCanvas({
  kind,
  data,
  height,
  attrName,
  title,
}: {
  kind: ScopeKind;
  data: ScopeData | null;
  height: number;
  attrName: 'mini' | 'single';
  title?: string;
}) {
  const wrapRef = React.useRef<HTMLDivElement | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = React.useState(0);

  React.useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  React.useLayoutEffect(() => {
    const cv = canvasRef.current;
    if (!cv || width <= 0) return;
    if (kind === 'waveform') drawWaveform(cv, data, width, height);
    else if (kind === 'parade') drawParade(cv, data, width, height);
    else if (kind === 'vector') drawVectorscope(cv, data, width, height);
    else drawHistogram(cv, data, width, height);
  }, [kind, data, width, height]);

  return (
    <div
      ref={wrapRef}
      {...(attrName === 'single' ? { 'data-scope-canvas': kind } : {})}
      className="flex flex-col overflow-hidden rounded-[5px] border border-[var(--border)] bg-[#0f1115]"
    >
      {title ? (
        <div className="px-1.5 py-0.5 text-[10px] leading-[13px] text-[var(--text-muted)]">{title}</div>
      ) : null}
      <canvas
        ref={canvasRef}
        {...(attrName === 'mini' ? { 'data-scope-mini': kind } : {})}
        className="block w-full"
        style={{ height }}
      />
    </div>
  );
}

export function ColorScopesCard({
  sample,
  t,
}: {
  sample: ReturnType<typeof useScopesSample>;
  t: (key: string) => string;
}) {
  const [tab, setTab] = React.useState<ScopeTab>('grid');
  const [collapsed, setCollapsed] = React.useState(false);
  const { data, failed: err, refresh } = sample;

  return (
    <div data-color-scopes="1" className="mt-2 border-t border-[var(--border)] pt-2 flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="flex items-center gap-1 text-[11px] font-medium text-[var(--text)] hover:opacity-90"
          aria-expanded={!collapsed}
          title={t(collapsed ? 'plugin.cut.scopesUi.expand' : 'plugin.cut.scopesUi.collapse')}
        >
          {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          <span>{t('plugin.cut.scopesUi.title')}</span>
        </button>
        <div className="flex items-center gap-1">
          {!collapsed ? (
            <button
              type="button"
              data-scopes-refresh="1"
              onClick={refresh}
              title={t('plugin.cut.scopesUi.refresh')}
              aria-label={t('plugin.cut.scopesUi.refresh')}
              className="flex h-5 w-5 items-center justify-center rounded-[4px] bg-[var(--bg-field)] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
            >
              <RefreshCw size={10} />
            </button>
          ) : null}
        </div>
      </div>

      {!collapsed ? (
        <>
          <div className="flex flex-wrap items-center gap-1">
            {TABS.map((k) => {
              const on = tab === k;
              return (
                <button
                  key={k}
                  type="button"
                  data-scope-tab={k}
                  aria-pressed={on}
                  onClick={() => setTab(k)}
                  className={`rounded-[4px] px-1.5 py-0.5 text-[10px] leading-[14px] transition ${
                    on
                      ? 'bg-[var(--accent)] text-[var(--accent-fg,white)]'
                      : 'bg-[var(--bg-field)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
                  }`}
                >
                  {t(`plugin.cut.scopesUi.${k}`)}
                </button>
              );
            })}
          </div>

          {tab === 'grid' ? (
            <div className="grid grid-cols-2 gap-1.5">
              {MINI_KINDS.map((item) => (
                <ScopeCanvas
                  key={item.kind}
                  kind={item.kind}
                  data={data}
                  height={124}
                  attrName="mini"
                  title={t(item.titleKey)}
                />
              ))}
            </div>
          ) : (
            <ScopeCanvas kind={tab} data={data} height={200} attrName="single" />
          )}

          {err && !data ? (
            <p className="text-[9.5px] leading-[13px] text-[var(--text-faint)]">{t('plugin.cut.scopesUi.noSample')}</p>
          ) : null}
          <p className="text-[9.5px] leading-[13px] text-[var(--text-faint)]">{t('plugin.cut.scopesUi.scaleNote')}</p>
        </>
      ) : null}
    </div>
  );
}
