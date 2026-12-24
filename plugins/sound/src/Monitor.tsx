import * as React from 'react';
import { levelAt } from '@openfilm/film/page';
import type { CutChange } from 'openfilm/workbench/cut';
import type { Row, Range } from './lib/mix';
import type { Key } from './lib/plan';

export function Slider({ label, value, min, max, unit, step = 1, disabled, change }: {
  label: string; value: number; min: number; max: number; step?: number; unit: string;
  disabled?: boolean; change: (n: number) => void;
}) {
  return <label className="sm-slider" data-disabled={!!disabled}>
    <span>{label}<output>{value} {unit}</output></span>
    <input type="range" aria-label={label} min={min} max={max} step={step} value={value}
      disabled={disabled} onChange={e => change(e.target.valueAsNumber)}
      style={{ '--fill': (value - min) * 100 / (max - min) + '%' } as React.CSSProperties} />
  </label>;
}

export function stamp(ms: number) {
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

/** A decorative sound ribbon before the first analysis. It never stands in for measured levels. */
export function Ribbon({ busy }: { busy: boolean }) {
  return <svg viewBox="0 0 300 66" className="sm-ribbon" data-busy={busy} aria-hidden="true">
    {Array.from({ length: 19 }, (_, n) => {
      let d = '';
      for (let x = 0; x <= 300; x += 2) {
        const y = 34 + Math.sin(x / 95 + n / 12) * 3
          + Math.sin(x / 23 + n / 8) * (22 - n / 3) * Math.sin(x * Math.PI / 300)
          - Math.sin(x / 13 + n / 5) * 6 * Math.sin(x * Math.PI / 300);
        d += (x ? ' L' : 'M') + x + ' ' + y.toFixed(1);
      }
      return <path key={n} d={d} stroke={n < 10 ? 'var(--sm-voice)' : 'var(--sm-music)'} opacity={.84 - Math.abs(n - 9) / 20} />;
    })}
  </svg>;
}

function waveform(clips: Row[], edits: readonly CutChange[], [start, end]: Range, voice: boolean) {
  const samples = new Float32Array(128);
  const step = (end - start) / samples.length;
  const draft = new Map<string, { volume?: number; keys?: readonly Key[] | null }>();
  for (const edit of edits) {
    const values = draft.get(edit.clip) ?? {};
    if (edit.prop === 'volume') values.volume = Number(edit.value);
    if (edit.prop === 'volumeKeys') values.keys = edit.value as Key[] | null;
    draft.set(edit.clip, values);
  }
  for (const clip of clips) {
    const { reading, startMs, endMs } = clip;
    if (!reading?.peaks.length || clip.muted || (clip.role === 'voice') !== voice) continue;
    const change = draft.get(clip.id);
    const keys = change?.keys === undefined ? clip.keys : change.keys;
    const gain = change?.volume ?? clip.volume;
    // Use the peak across each bar, even for a short sound falling entirely between two bar centres.
    const first = Math.max(0, Math.floor((startMs - start) / step));
    const stop = Math.min(samples.length, Math.ceil((endMs - start) / step));
    const scale = reading.peaks.length / (endMs - startMs);
    for (let i = first; i < stop; i++) {
      const a = Math.max(startMs, start + i * step), b = Math.min(endMs, start + (i + 1) * step);
      const lo = clip.reverse ? endMs - b : a - startMs, hi = clip.reverse ? endMs - a : b - startMs;
      const src = (clip.inMs + (lo + hi) * .5 * clip.speed) / 1000;
      let p = 0;
      for (let j = Math.floor(lo * scale); j < Math.min(reading.peaks.length, hi * scale); j++) p = Math.max(p, reading.peaks[j]);
      samples[i] = Math.max(samples[i], p * gain * levelAt(keys, src));
    }
  }
  return Array.from(samples, (p, i) => {
    const h = Math.min(16, p ** .55 * 19);
    return 'M' + (i * 2 + 1) + ' ' + ((voice ? 20 : 61) - h).toFixed(1) + 'v' + (h * 2).toFixed(1);
  }).join('');
}

export function Monitor({ rows, edits, span, time, seek, label }: {
  rows: Row[]; edits: readonly CutChange[]; span: Range; time: number; seek: (ms: number) => void; label: string;
}) {
  const [start, end] = span;
  const paths = React.useMemo(() => [true, false]
    .filter(v => rows.some(c => !c.muted && (c.role === 'voice') === v))
    .map(v => ({ voice: v, d: waveform(rows, edits, span, v) })), [rows, edits, span]);
  const position = Math.min(end, Math.max(start, time));
  return <div className="sm-monitor">
    <svg aria-hidden viewBox="0 0 256 81" preserveAspectRatio="none">
      {paths.map(({ d, voice }) => <g key={String(voice)} stroke={voice ? 'var(--sm-voice)' : 'var(--sm-music)'}
        transform={paths.length === 1 ? 'translate(0 40) scale(1 1.7) translate(0 ' + (voice ? -20 : -61) + ')' : undefined}>
        <path d={'M0 ' + (voice ? 20 : 61) + 'h256'} strokeOpacity=".36" />
        <path d={d} strokeWidth="1.38" strokeLinecap="round" />
      </g>)}
    </svg>
    <span style={{ left: ((position - start) / Math.max(1, end - start)) * 100 + '%' }} />
    <input type="range" aria-label={label} value={Math.round(position)} min={start} max={end} step="1"
      aria-valuetext={stamp(position)} onChange={e => seek(e.target.valueAsNumber)} />
  </div>;
}
