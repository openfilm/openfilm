import { gradeZh } from '../i18n/grading.zh-CN.ts';
import * as React from 'react';
import {
  channelSoloPixels, compareDiagnosticMetrics, diagnosticMetrics, differencePixels,
} from 'openfilm/color';
import type { ColorHost } from '../lib/color-files';
import { framePixels, type FrameSample } from '../lib/match-frame';
import { Note, fieldStyles } from './inspector-fields';

type Pair = { original: FrameSample; final: FrameSample; originalPixels: Uint8Array; finalPixels: Uint8Array };

/** Sample both ends of the same playhead; a seek invalidates an in-flight reply. */
function useFramePair(host: ColorHost, clipId: string | undefined, active: boolean, withOriginal = true, expectLut = false) {
  const { sampleFrame, playhead } = host;
  const [pair, setPair] = React.useState<Pair | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const request = React.useRef(0);
  const refresh = React.useCallback(async () => {
    if (!active || !clipId || !sampleFrame) return;
    const seq = ++request.current;
    setLoading(true);
    try {
      const final = await sampleFrame(clipId, 256, 'final');
      const original = withOriginal ? await sampleFrame(clipId, 256, 'original') : final;
      if (seq !== request.current) return;
      if (!final || !original || final.clipId !== clipId || original.clipId !== clipId || final.purpose !== 'final' || (withOriginal && original.purpose !== 'original')) throw new Error('frame unavailable');
      // A graded video can briefly expose its source while the live LUT is rebuilt. That is not a zero-difference final frame.
      if (expectLut && final.source === 'video-element' && !final.processing.copy) throw new Error('grade pending');
      const next = { original, final, originalPixels: framePixels(original), finalPixels: framePixels(final) };
      if (withOriginal && (original.width !== final.width || original.height !== final.height)) throw new Error('frame dimensions differ');
      setPair(next); setFailed(false);
    } catch {
      if (seq === request.current) { setPair(null); setFailed(true); }
    } finally { if (seq === request.current) setLoading(false); }
  }, [active, clipId, sampleFrame, withOriginal, expectLut]);
  React.useEffect(() => {
    setPair(null); setFailed(false); setLoading(false);
    if (!active || !clipId || !sampleFrame) return;
    let timer: number | undefined;
    let anchor = playhead?.clock.line?.()?.at;
    const seek = () => {
      const next = playhead?.clock.line?.()?.at;
      if (next != null && next === anchor) return;
      anchor = next; request.current++; setPair(null); setFailed(false);
      window.clearTimeout(timer); timer = window.setTimeout(refresh, 120);
    };
    const unsubscribe = playhead?.store.subscribe(seek);
    void refresh();
    const interval = window.setInterval(refresh, 1800);
    return () => { request.current++; unsubscribe?.(); window.clearTimeout(timer); window.clearInterval(interval); };
  }, [active, clipId, playhead, projectKey(host.projectId), refresh, sampleFrame]);
  return { pair, loading, failed, refresh };
}

// Kept as a function so the hook dependency above remains a primitive.
function projectKey(id: string) { return id; }

function PixelsCanvas({ pixels, width, height, label }: { pixels: Uint8Array; width: number; height: number; label: string }) {
  const ref = React.useRef<HTMLCanvasElement | null>(null);
  React.useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  }, [pixels, width, height]);
  return <canvas ref={ref} aria-label={label} className="block h-auto w-full rounded-[5px] border border-[var(--border)] bg-black" />;
}

export function ExtraDiagnostics({ host, clipId, active, zh, expectLut = false }: { host: ColorHost; clipId?: string; active: boolean; zh: boolean; expectLut?: boolean }) {
  const [mode, setMode] = React.useState<'off' | 'difference' | 'red' | 'green' | 'blue'>('off');
  const { pair, loading, failed, refresh } = useFramePair(host, clipId, active && mode !== 'off', true, expectLut);
  const shown = React.useMemo(() => {
    if (!pair || mode === 'off') return null;
    if (mode === 'difference') return { ...differencePixels(pair.originalPixels, pair.finalPixels, pair.final.width, pair.final.height), width: pair.final.width, height: pair.final.height };
    return { pixels: channelSoloPixels(pair.finalPixels, pair.final.width, pair.final.height, mode), width: pair.final.width, height: pair.final.height };
  }, [pair, mode]);
  const labels = { off: zh ? '关闭' : 'Off', difference: zh ? '差异热图' : 'Difference', red: zh ? 'R 独看' : 'R solo', green: zh ? 'G 独看' : 'G solo', blue: zh ? 'B 独看' : 'B solo' } as const;
  return <div data-extra-diagnostics="1" className="flex flex-col gap-1.5 border-t border-[var(--border)] pt-2">
    <div className="flex flex-wrap items-center gap-1">
      {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => <button key={key} type="button" data-extra-view={key} aria-pressed={mode === key}
        className="rounded bg-[var(--bg-field)] px-1.5 py-1 text-[10px] aria-pressed:bg-[var(--accent)] aria-pressed:text-white" onClick={() => setMode(key)}>{labels[key]}</button>)}
      <button type="button" data-extra-refresh="1" disabled={loading || mode === 'off'} onClick={() => void refresh()} className={`${fieldStyles.button} ml-auto`}>{zh ? '刷新' : 'Refresh'}</button>
    </div>
    {shown ? <PixelsCanvas pixels={shown.pixels} width={shown.width} height={shown.height} label={labels[mode]} /> : null}
    {mode === 'difference' && shown && 'meanChannelDifference' in shown ? <p data-extra-diff-metrics="1" className="text-[10px] text-[var(--text-muted)]">
      {zh ? '平均通道差' : 'Mean channel Δ'} {shown.meanChannelDifference} · {zh ? '最大' : 'Max'} {shown.maxChannelDifference} · {zh ? '变化像素' : 'Changed'} {shown.changedPct}%
    </p> : null}
    {loading ? <Note>{zh ? gradeZh.readingFrames : 'Reading original and final frames…'}</Note> : null}
    {failed ? <Note bad>{zh ? '当前帧不可读，请把播放头停在镜头内再刷新。' : 'The current frame is unavailable. Move the playhead onto the clip and refresh.'}</Note> : null}
    <Note>{zh ? gradeZh.diagnostics : 'Read-only preview diagnostics; nothing is written to CTF or export. R/G/B solo is gray.'}</Note>
  </div>;
}

type ConsistencyResult = ReturnType<typeof compareDiagnosticMetrics> & { reference: string; current: string };

export function ExtraConsistency({ host, clipIds, active, zh, expectLut = false }: { host: ColorHost; clipIds: readonly string[]; active: boolean; zh: boolean; expectLut?: boolean }) {
  const clipId = clipIds[0];
  const { pair, loading, failed } = useFramePair(host, clipId, active, false, expectLut);
  const others = host.others?.(clipIds) ?? [];
  const [selected, setSelected] = React.useState('match');
  const [result, setResult] = React.useState<ConsistencyResult | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [why, setWhy] = React.useState<string | null>(null);
  React.useEffect(() => { setResult(null); setWhy(null); setSelected(host.match?.reference ? 'match' : others[0]?.clip.id ?? 'match'); }, [clipIds.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  const check = async () => {
    if (!clipId || !host.sampleFrame) return;
    setBusy(true); setWhy(null); setResult(null);
    try {
      const current = await host.sampleFrame(clipId, 256, 'final');
      if (!current) throw new Error(zh ? '请把播放头停在当前镜头内。' : 'Move the playhead onto the current clip.');
      if (expectLut && current.source === 'video-element' && !current.processing.copy) throw new Error(zh ? '调色画面尚未就绪，请稍后刷新。' : 'The graded frame is not ready yet. Refresh in a moment.');
      let reference: { data: Uint8Array; width: number; height: number; name: string } | null = null;
      if (selected === 'match' && host.match?.reference) reference = host.match.reference;
      else {
        const frame = await host.sampleFrame(selected, 256, 'final');
        if (frame) reference = { data: framePixels(frame), width: frame.width, height: frame.height, name: selected };
      }
      if (!reference) throw new Error(zh ? gradeZh.referenceMissing : 'The reference frame is unavailable.');
      const a = diagnosticMetrics(reference.data, reference.width, reference.height);
      const b = diagnosticMetrics(framePixels(current), current.width, current.height);
      setResult({ ...compareDiagnosticMetrics(a, b), reference: reference.name, current: clipId });
    } catch (e) { setWhy(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const rows = result ? [
    [zh ? '平均亮度差' : 'Mean luma Δ', result.lumaMean, '%'],
    [zh ? '暗位差' : 'Low Δ', result.lumaLow, '%'],
    [zh ? '亮位差' : 'High Δ', result.lumaHigh, '%'],
    [zh ? '反差跨度差' : 'Contrast span Δ', result.contrastSpan, '%'],
    [zh ? '平均饱和差' : 'Saturation Δ', result.saturation, ''],
    [zh ? 'R−G 差' : 'R−G Δ', result.balanceRG, ''],
    [zh ? 'B−G 差' : 'B−G Δ', result.balanceBG, ''],
    [zh ? '高光裁切差' : 'Clipped Δ', result.clipped, '%'],
    [zh ? '暗部压死差' : 'Crushed Δ', result.crushed, '%'],
  ] as const : [];
  return <div data-extra-consistency="1" className="flex flex-col gap-1.5 border-t border-[var(--border)] pt-2">
    <div className="flex items-center gap-1">
      <select data-extra-reference="1" value={selected} onChange={(e) => setSelected(e.target.value)} className="min-w-0 flex-1 rounded bg-[var(--bg-field)] px-1 py-1 text-[10px]">
        {host.match?.reference ? <option value="match">{zh ? '已固定参考：' : 'Pinned: '}{host.match.reference.name}</option> : null}
        {others.map(({ clip, name }) => <option key={clip.id} value={clip.id}>{name}</option>)}
      </select>
      <button type="button" data-extra-check="1" disabled={busy || loading || !pair || (!host.match?.reference && !others.length)} onClick={() => void check()} className={fieldStyles.button}>{busy ? (zh ? '测量中…' : 'Measuring…') : (zh ? '比较' : 'Compare')}</button>
    </div>
    {result ? <div className="rounded bg-[var(--bg-field)] p-1.5 text-[10px]">
      <p className="mb-1 break-all text-[var(--text-faint)]">{result.reference} → {result.current}</p>
      {rows.map(([label, value, unit]) => <div key={label} className="flex justify-between gap-2"><span className="text-[var(--text-muted)]">{label}</span><span className="font-mono">{value > 0 ? '+' : ''}{value}{unit}</span></div>)}
      {result.review.length ? <p data-extra-review="1" className="mt-1 text-[var(--warn)]">{zh ? '建议复核：' : 'Review: '}{result.review.join(' · ')}</p> : <p className="mt-1 text-[var(--text-faint)]">{zh ? '未超过提示阈值；仍请以画面为准。' : 'No review threshold crossed; judge the picture as well.'}</p>}
    </div> : null}
    {failed || why ? <Note bad>{why ?? (zh ? '当前帧不可读。' : 'Current frame unavailable.')}</Note> : null}
    <Note>{zh ? gradeZh.compareOnly : 'Numeric comparison only; no automatic grade change. Judge content and skin tones too.'}</Note>
  </div>;
}
