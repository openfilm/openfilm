import { gradeZh } from '../i18n/grading.zh-CN.ts';
import * as React from 'react';
import { CONTRAST_PIVOT_DEFAULT, EXTRA_CURVE_PLAIN, MONO_TINT_DEFAULT, MONO_WEIGHTS_DEFAULT, ascCdlText, channelMixerOf, contrastPivotOf, extraHueCurvesOf, monochromeOf, parseAscCdl, type Points, withChannelMixer as withMixer, withContrastPivot as withPivot, withMonochrome as withMono } from 'openfilm/color';
import type { ColorHost } from '../lib/color-files';
import type { ColorClip, ColorText, ColorWrite } from '../lib/clip-color';
import {
  cdlForClip,   extraHueWrite, extraLayerWrite,
  importCdlWrite, monochromeWrite,
} from '../lib/color-extra';
import type { InspectorPage } from '../lib/inspector-sections';
import { MIXED } from '../lib/mixed';
import { CurveEditor } from '../adjust/CurveEditor';
import { FieldRow, Note, Section, SliderField, ToggleRow, fieldStyles, type FieldApply } from './inspector-fields';
import { ExtraConsistency, ExtraDiagnostics } from './color-extra-diagnostics';

type T = (key: string) => string;
type Props = {
  clips: readonly ColorClip[];
  layers: readonly (string | null)[];
  page: InspectorPage;
  host: ColorHost;
  text: ColorText;
  ready: boolean;
  show: (write: ColorWrite | null) => void;
  write: (write: ColorWrite) => Promise<boolean>;
  revert: () => void;
  t: T;
  lang: string;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const idOf = (clip: ColorClip) => clip.id;

function common<T>(values: readonly T[]): T | typeof MIXED {
  if (!values.length) return MIXED;
  const first = values[0]!;
  return values.every((v) => same(v, first)) ? first : MIXED;
}

function ExtraCdl({ clips, text, ready, write, zh }: { clips: readonly ColorClip[]; text: ColorText; ready: boolean; write: Props['write']; zh: boolean }) {
  const input = React.useRef<HTMLInputElement | null>(null);
  const [why, setWhy] = React.useState<string | null>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  React.useEffect(() => { setWhy(null); setSaid(null); }, [clips.map((c) => c.id).join('\n')]);
  const exportCdl = () => {
    setWhy(null); setSaid(null);
    if (clips.length !== 1) { setWhy(zh ? '导出 CDL 请单选一个镜头。' : 'Select one clip to export a CDL.'); return; }
    const found = cdlForClip(clips[0]!, text);
    if (!found) { setWhy(zh ? gradeZh.cdlMissing : 'This clip has no Auto/Match CDL yet.'); return; }
    const blob = new Blob([ascCdlText(found.cdl, found.name)], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${idOf(clips[0]!).replace(/[^\w-]+/g, '-') || 'openfilm'}.cdl`;
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSaid(zh ? '已导出当前实际生效的 ASC CDL（含匹配强度）。' : 'Exported the effective ASC CDL, including match strength.');
  };
  const importCdl = async (file: File) => {
    setWhy(null); setSaid(null);
    if (file.size > 2 * 1024 * 1024) { setWhy(zh ? 'CDL 文件不能超过 2 MB。' : 'CDL must be smaller than 2 MB.'); return; }
    try {
      const cdl = parseAscCdl(await file.text());
      const ok = await write(importCdlWrite(clips, text, cdl, file.name));
      if (ok) setSaid(zh ? `已把 ${file.name} 写入 ${clips.length} 个镜头的基础校正，其他手调保留。` : `Imported ${file.name}; other manual adjustments were kept.`);
    } catch (e) { setWhy(e instanceof Error ? e.message : String(e)); }
  };
  return <div data-extra-feature="asc-cdl" className="flex flex-col gap-1.5 border-t border-[var(--border)] pt-2">
    <FieldRow label={zh ? 'ASC CDL 交换' : 'ASC CDL exchange'}>
      <div className="flex gap-1">
        <button type="button" data-extra-cdl-import="1" disabled={!ready} className={fieldStyles.button} onClick={() => input.current?.click()}>{zh ? '导入 CDL' : 'Import CDL'}</button>
        <button type="button" data-extra-cdl-export="1" disabled={!ready || clips.length !== 1} className={fieldStyles.button} onClick={exportCdl}>{zh ? '导出当前 CDL' : 'Export current CDL'}</button>
      </div>
    </FieldRow>
    <input ref={input} type="file" accept=".cdl,text/xml,application/xml" hidden onChange={(e) => {
      const file = e.currentTarget.files?.[0]; e.currentTarget.value = '';
      if (file) void importCdl(file);
    }} />
    {said ? <Note role="status" data-extra-cdl-status="1">{said}</Note> : null}
    {why ? <Note bad>{why}</Note> : null}
    <Note>{zh ? '只交换 Slope、Offset、Power 和 Saturation。导入会替换自动与匹配校正，保留其他手调。' : 'Only SOP/Saturation is exchanged. HSL, curves and LUTs are not mislabeled as CDL. Import replaces Auto/Match and keeps other manual work.'}</Note>
  </div>;
}

function ChannelMixer({ layers, text, clips, ready, show, write, revert, zh }: Omit<Props, 'host' | 'page' | 't' | 'lang'> & { zh: boolean }) {
  const values = layers.map(channelMixerOf);
  const set = (index: number, offset: boolean, apply: FieldApply) => extraLayerWrite(clips, text, (old, _clip, id) => {
    const now = channelMixerOf(old);
    const matrix = [...now.matrix], offsets = [...now.offset];
    if (offset) offsets[index] = clamp(apply(offsets[index]! * 100) / 100, -2, 2);
    else matrix[index] = clamp(apply(matrix[index]! * 100) / 100, -4, 4);
    return withMixer(old, { matrix, offset: offsets }, id);
  });
  const slider = (index: number, offset: boolean) => {
    const value = ready ? common(values.map((v) => (offset ? v.offset[index]! : v.matrix[index]!) * 100)) : undefined;
    const diagonal = !offset && index % 4 === 0;
    return <SliderField key={`${offset ? 'o' : 'm'}${index}`} label={offset ? `${['R', 'G', 'B'][index]} ${zh ? '偏移' : 'offset'}` : `${['R', 'G', 'B'][Math.floor(index / 3)]}←${['R', 'G', 'B'][index % 3]}`}
      value={value} min={-200} max={200} neutral={offset ? 0 : diagonal ? 100 : 0} step={1} unit="%" disabled={!ready}
      onPreview={(_, apply) => show(set(index, offset, apply))} onCommit={(_, apply) => { void write(set(index, offset, apply)); }} onRevert={revert} />;
  };
  return <div data-extra-feature="channel-mixer" className="flex flex-col gap-1">
    <div className="flex items-center justify-between gap-1">
      <h4 className="font-medium">{zh ? 'RGB 混色器' : 'RGB channel mixer'}</h4>
      <span className="text-[11px] text-[var(--text-muted)]">{zh ? '镜头级 · 静态' : 'Static · Clip'}</span>
    </div>
    <div data-channel-grid="">{[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => slider(i, false))}</div>
    <div className="grid gap-1 border-t border-[var(--border)] pt-2">{[0, 1, 2].map((i) => slider(i, true))}</div>
    <Note>{zh ? gradeZh.mixerHelp : 'Each row is one output. R←G mixes green into red. Double-click a slider to reset it.'}</Note>
  </div>;
}

function ContrastPivot({ layers, text, clips, ready, show, write, revert, zh }: Omit<Props, 'host' | 'page' | 't' | 'lang'> & { zh: boolean }) {
  const values = layers.map(contrastPivotOf);
  const change = (apply: FieldApply) => extraLayerWrite(clips, text, (old, _clip, id) => withPivot(old, clamp(apply(contrastPivotOf(old)), -1, 1), id));
  return <div data-extra-feature="contrast-pivot" className="border-t border-[var(--border)] pt-2">
    <SliderField label={zh ? '对比度支点' : 'Contrast pivot'} value={ready ? common(values) : undefined} min={-1} max={1} step={0.01} neutral={CONTRAST_PIVOT_DEFAULT} reset={CONTRAST_PIVOT_DEFAULT}
      format={(v) => v.toFixed(2)} disabled={!ready} onPreview={(_, apply) => show(change(apply))} onCommit={(_, apply) => { void write(change(apply)); }} onRevert={revert} />
    <Note>{zh ? '调整反差的亮度中心，默认 −0.20。对比度为 0 时，移动支点不会改变画面。' : 'Moves the center around which contrast works. Default −0.20 matches old projects; pivot has no visible effect at zero contrast.'}</Note>
  </div>;
}

function Monochrome({ layers, text, clips, ready, show, write, revert, zh }: Omit<Props, 'host' | 'page' | 't' | 'lang'> & { zh: boolean }) {
  const values = layers.map(monochromeOf);
  const enabled = values.every((v) => v.enabled);
  const change = (key: 'weights' | 'tint', index: number, apply: FieldApply) => extraLayerWrite(clips, text, (old, _clip, id) => {
    const now = monochromeOf(old);
    const next = { ...now, enabled: true, [key]: [...now[key]] };
    next[key][index] = key === 'weights' ? apply(now.weights[index]! * 100) / 100 : clamp(apply(now.tint[index]! * 100) / 100, 0, 2);
    return withMono(old, next, id);
  });
  const slider = (key: 'weights' | 'tint', index: number) => <SliderField key={`${key}${index}`}
    label={key === 'weights' ? `${['R', 'G', 'B'][index]} ${zh ? '贡献' : 'weight'}` : `${['R', 'G', 'B'][index]} ${zh ? '染色' : 'tint'}`}
    value={ready ? common(values.map((v) => v[key][index]! * 100)) : undefined} min={key === 'weights' ? -200 : 0} max={200} neutral={key === 'weights' ? Math.round(MONO_WEIGHTS_DEFAULT[index]! * 100) : 100} step={1} unit="%" disabled={!ready}
    onPreview={(_, apply) => show(change(key, index, apply))} onCommit={(_, apply) => { void write(change(key, index, apply)); }} onRevert={revert} />;
  return <div data-extra-feature="monochrome" className="flex flex-col gap-1 border-t border-[var(--border)] pt-2">
    <ToggleRow label={zh ? '自定义黑白' : 'Custom monochrome'} on={enabled} disabled={!ready} onChange={(on) => { void write(monochromeWrite(clips, text, on ? { enabled: true, weights: [...MONO_WEIGHTS_DEFAULT], tint: [...MONO_TINT_DEFAULT] } : null)); }}>
      <div className="grid gap-1">{[0, 1, 2].map((i) => slider('weights', i))}</div>
      <div className="grid gap-1">{[0, 1, 2].map((i) => slider('tint', i))}</div>
    </ToggleRow>
    <Note>{zh ? gradeZh.monochromeHelp : 'Unlike saturation −100, this changes spectral response and can tint monochrome separately. Weights are normalized to avoid exposure drift.'}</Note>
  </div>;
}

function ExtraCurves({ layers, clips, text, show, write, zh }: Omit<Props, 'host' | 'page' | 't' | 'lang'> & { zh: boolean }) {
  const values = layers.map(extraHueCurvesOf);
  const [kind, setKind] = React.useState<'satLum' | 'lumLum'>('satLum');
  const points = values[0]?.[kind] ?? EXTRA_CURVE_PLAIN[kind];
  const change = (next: Points) => extraHueWrite(clips, text, kind, next);
  return <div data-extra-feature="extra-hue-curves" className="flex flex-col gap-1.5">
    <div className="flex gap-1">
      {(['satLum', 'lumLum'] as const).map((one) => <button key={one} type="button" data-extra-curve={one} aria-pressed={kind === one}
        className="rounded bg-[var(--bg-field)] px-2 py-1 text-[10px] aria-pressed:bg-[var(--accent)] aria-pressed:text-white" onClick={() => setKind(one)}>
        {one === 'satLum' ? (zh ? gradeZh.saturationLuma : 'Saturation → luma') : (zh ? gradeZh.lumaLuma : 'Luma → luma')}
      </button>)}
    </div>
    <CurveEditor key={`${clips[0]?.id ?? 'none'}-${kind}`} kind={kind} points={points} onPreview={(next) => show(change(next))} onCommit={(next) => { void write(change(next)); }} />
    <Note>{kind === 'satLum'
      ? (zh ? gradeZh.saturationHelp : 'X is saturation; Y is luma gain. Tame vivid colors or clean up muted ones.')
      : (zh ? '只调 HSY 亮度，不做 RGB 通道混合；适合保持色彩关系时重排明暗。' : 'Adjust HSY luma without RGB channel mixing; useful for tonal shaping while retaining color relationships.')}</Note>
  </div>;
}

export function ColorExtraTools(props: Props) {
  const zh = props.lang.startsWith('zh');
  const { clips, layers, page, host, text, ready, show, write, revert } = props;
  const first = clips[0];
  if (!first) return null;
  const expectLut = /(?:^|;)\s*--of-lut\s*:/.test(first.style ?? '');
  if (page === 'curves') return <Section id="color-extra-curves" title={zh ? '扩展调色曲线' : 'Extra grading curves'}>
    <ExtraCurves layers={layers} clips={clips} text={text} ready={ready} show={show} write={write} revert={revert} zh={zh} />
    <Note>{zh ? gradeZh.staticCurves : 'These are clip-level static curves. Existing RGB/HSL curves and keyframes are retained; these two do not add keyframes.'}</Note>
  </Section>;
  if (page !== 'basic') return null;
  return <Section id="color-extra" title={zh ? '扩展调色' : 'Extra grading'}>
    <ChannelMixer layers={layers} clips={clips} text={text} ready={ready} show={show} write={write} revert={revert} zh={zh} />
    <ContrastPivot layers={layers} clips={clips} text={text} ready={ready} show={show} write={write} revert={revert} zh={zh} />
    <Monochrome layers={layers} clips={clips} text={text} ready={ready} show={show} write={write} revert={revert} zh={zh} />
    <ExtraCdl clips={clips} text={text} ready={ready} write={write} zh={zh} />
    <ExtraDiagnostics host={host} clipId={first.id} active={ready} zh={zh} expectLut={expectLut} />
    <ExtraConsistency host={host} clipIds={clips.map((c) => c.id)} active={ready} zh={zh} expectLut={expectLut} />
    <Note>{zh ? '这些校正作用于整个镜头，调整后才会写入工程。原有关键帧保留。' : 'Extra controls write nothing until used. Old projects keep their look. These are clip-level static corrections; existing keyframes remain.'}</Note>
  </Section>;
}
