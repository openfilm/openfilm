import * as React from 'react';
import { ArrowDown, ArrowUp, Blend, Eye, EyeOff, Plus, Trash2, X } from 'lucide-react';
import { ADJUST_RANGE } from 'openfilm/color';
import { COLOR_STEP_KEYS, type ColorLayer, type ColorLayerStep, type ColorStepKey } from '@openfilm/film/film-doc';
import { COLOR_FILTER_ADJUST_LABELS, cfPick, colorFilterIsZh, dragColorLayer, type ColorDrag, type TimedColors } from '../lib/color-filter-pills';
import { OVERLAY_TRACK_H } from '../lib/track-heights';
import { SelectField, SliderField } from './inspector-fields';
import styles from './color-controls.module.css';

const tool = 'grid size-6 shrink-0 place-items-center rounded hover:bg-[var(--bg-hover)] disabled:opacity-30';
const sec = (ms: number) => `${Number((ms / 1000).toFixed(3))}s`;
const period = (layer: ColorLayer) => `${sec(layer.startMs)} – ${sec(layer.endMs)}`;
const name = (colors: TimedColors, layer: ColorLayer) => `${cfPick('调色层', 'Grade')} ${colors.layers.findIndex(l => l.id === layer.id) + 1}`;

export function ColorLayerHead({ colors, height, disabled }: { colors: TimedColors; height: number; disabled: boolean }) {
  const title = cfPick('添加调色层', 'Add color layer');
  return (
    <button type="button" data-color-filter-ui="" data-add-color-layer="" className="flex w-full items-center gap-1 rounded-l px-1.5 text-[11px] text-[var(--text)] hover:brightness-125 disabled:opacity-40"
      style={{ height, background: 'color-mix(in srgb, var(--clip-filter, #584a9e) 35%, var(--tl-head))' }}
      title={title} aria-label={title} disabled={disabled} onPointerDown={e => e.stopPropagation()} onClick={colors.add}>
      <Blend size={13} className="shrink-0" /><span className="truncate">{cfPick('调色层', 'Grade')}</span><Plus size={14} className="ml-auto shrink-0" />
    </button>
  );
}

type Drag = { pointer: number; x: number; edge: ColorDrag; from: ColorLayer; draft?: ColorLayer };
export function ColorLayerStrip({ colors, pxPerMs, duration, fps }: { colors: TimedColors; pxPerMs: number; duration: number; fps: number }) {
  const drag = React.useRef<Drag | null>(null);
  const [draft, setDraft] = React.useState<ColorLayer | null>(null);
  const finish = (commit: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setDraft(null);
    if (!d.draft) return;
    if (commit && (d.draft.startMs !== d.from.startMs || d.draft.endMs !== d.from.endMs)) void colors.save(d.from, d.draft);
    else colors.preview(null);
  };
  React.useEffect(() => () => { if (drag.current?.draft) colors.preview(null); }, [colors.preview]);
  return <>
    {colors.rows.map((row, index) => row.map(layer => {
      const l = draft?.id === layer.id ? draft : layer;
      const selected = colors.selected === l.id;
      const title = `${name(colors, l)} · ${l.steps.length} ${cfPick('步', 'steps')} · ${period(l)}`;
      return (
        <div key={l.id} data-color-filter-ui="" data-color-layer={l.id} data-start-ms={l.startMs} data-end-ms={l.endMs}
          role="button" tabIndex={0} title={title} aria-label={title} aria-pressed={selected}
          className="absolute flex touch-none select-none items-center overflow-hidden rounded-[4px] text-[11px] font-medium text-white outline-none focus-visible:ring-1 focus-visible:ring-white"
          style={{ left: l.startMs * pxPerMs, width: Math.max(1, (l.endMs - l.startMs) * pxPerMs), height: OVERLAY_TRACK_H - 4,
            bottom: index * OVERLAY_TRACK_H + 2, cursor: draft?.id === l.id ? 'grabbing' : 'grab', zIndex: draft?.id === l.id ? 3 : 1,
            background: 'var(--clip-filter, #584a9e)', boxShadow: selected ? 'inset 0 0 0 1.5px white' : 'inset 0 0 0 1px #ffffff30' }}
          onPointerDown={e => {
            e.stopPropagation();
            if (e.button !== 0 || drag.current) return;
            const edge = (e.target as HTMLElement).closest<HTMLElement>('[data-color-edge]')?.dataset.colorEdge as ColorDrag | undefined;
            drag.current = { pointer: e.pointerId, x: e.clientX, edge: edge ?? 'move', from: layer };
            e.currentTarget.setPointerCapture(e.pointerId);
            colors.select(layer.id);
          }}
          onPointerMove={e => {
            const d = drag.current;
            if (!d || d.pointer !== e.pointerId || (!d.draft && Math.abs(e.clientX - d.x) < 2)) return;
            const next = dragColorLayer(d.from, d.edge, (e.clientX - d.x) / pxPerMs, duration, fps);
            if (next.startMs === d.draft?.startMs && next.endMs === d.draft?.endMs) return;
            d.draft = next;
            setDraft(next);
            colors.preview(next);
          }}
          onPointerUp={e => { if (drag.current?.pointer === e.pointerId) finish(true); }}
          onPointerCancel={() => finish(false)} onLostPointerCapture={() => finish(false)}
          onClick={e => e.stopPropagation()} onContextMenu={e => { e.stopPropagation(); e.preventDefault(); }}
          onKeyDown={e => {
            if (e.key === 'Escape') finish(false);
            else if (e.key === 'Enter' || e.key === ' ') colors.select(l.id);
            else return;
            e.preventDefault(); e.stopPropagation();
          }}>
          <span data-color-edge="start" className="grid h-full w-[9px] max-w-[30%] shrink-0 cursor-ew-resize place-items-center hover:bg-white/20"><i className="h-3 w-0.5 rounded bg-white/65" /></span>
          <span className="flex min-w-0 flex-1 items-center gap-1.5 px-1"><Blend size={12} className="shrink-0" /><span className="truncate">{title}</span></span>
          <span data-color-edge="end" className="grid h-full w-[9px] max-w-[30%] shrink-0 cursor-ew-resize place-items-center hover:bg-white/20"><i className="h-3 w-0.5 rounded bg-white/65" /></span>
        </div>
      );
    }))}
  </>;
}

/** Keep the initial layer for the complete gesture, including the server's conflict check. */
function StepControl({ layer, step, colors, amount }: { layer: ColorLayer; step: ColorLayerStep; colors: TimedColors; amount?: boolean }) {
  const range = amount ? { min: 0, max: 100, step: 1 } : ADJUST_RANGE[step.key];
  const value = amount ? Math.round((step.amount ?? 1) * 100) : step.value;
  const label = amount ? cfPick('强度', 'Strength') : cfPick('数值', 'Value');
  const [draft, setDraft] = React.useState<number | null>(null);
  const gesture = React.useRef<{ from: ColorLayer; start: number; previewed?: boolean } | null>(null);
  const begin = () => { gesture.current = { from: layer, start: value }; };
  const cancel = () => {
    if (gesture.current?.previewed) colors.preview(null);
    gesture.current = null;
    setDraft(null);
  };
  const change = (n: number, commit: boolean) => {
    const g = gesture.current ??= { from: layer, start: value };
    const next = amount ? Math.round(n) : n;
    if (commit && next === g.start) { cancel(); return; }
    const to = { ...g.from, steps: g.from.steps.map(s => s.id === step.id
      ? { ...s, ...(amount ? { amount: next / 100 } : { value: next }), editedByPerson: true } : s) };
    if (commit) {
      gesture.current = null;
      setDraft(null);
      void colors.save(g.from, to);
    } else {
      g.previewed = true;
      setDraft(next);
      colors.preview(to);
    }
  };
  React.useEffect(() => () => { if (gesture.current?.previewed) colors.preview(null); }, [colors.preview]);
  return (
    <div onPointerDownCapture={e => { if (e.button === 0 && !gesture.current?.previewed) begin(); }}
      onFocusCapture={() => { if (!gesture.current?.previewed) begin(); }}>
      <SliderField coalesceClicks label={label} value={draft ?? value} {...range} neutral={amount ? 100 : 0}
        unit={amount ? '%' : step.key === 'exposure' ? ' EV' : undefined}
        onPreview={n => change(n, false)} onCommit={n => change(n, true)} onRevert={cancel} />
    </div>
  );
}

// On reopen the popover can mount after the field's scroll effect. Reveal the checked row
// once it is in the portal, without taking focus or overriding a subsequent arrow key.
function revealSelectedStep(event: React.SyntheticEvent<HTMLDivElement>) {
  const trigger = event.currentTarget.querySelector('button[aria-expanded="false"]');
  if (!trigger) return;
  requestAnimationFrame(() => {
    if (!trigger.isConnected || trigger.ariaExpanded !== 'true' || !trigger.ariaLabel) return;
    const menu = `[data-popover-panel] [role="listbox"][aria-label="${CSS.escape(trigger.ariaLabel)}"]`;
    document.querySelector(`${menu} [aria-selected="true"][data-active]`)?.scrollIntoView({ block: 'nearest' });
  });
}

export function ColorLayerInspector({ colors, layer }: { colors: TimedColors; layer: ColorLayer }) {
  const zh = colorFilterIsZh();
  const label = (key: ColorStepKey) => key === 'temperature' ? cfPick('色温（冷暖）', 'Temperature', zh) : COLOR_FILTER_ADJUST_LABELS[key]![zh ? 'zh' : 'en'];
  const save = (steps: ColorLayerStep[]) => { void colors.save(layer, { ...layer, steps }); };
  const [key, setKey] = React.useState<ColorStepKey>('exposure');
  return (
    <div data-film-inspector="" data-color-filter-ui="" data-color-fields="" data-color-layer-inspector={layer.id} className={`${styles.timed} flex h-full min-h-0 w-full flex-col text-[12px] text-[var(--text)]`}>
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] p-3"><Blend size={15} /><strong>{name(colors, layer)}</strong>
        <span className="ml-auto tabular-nums text-[var(--text-muted)]">{period(layer)}</span>
        <button type="button" className={tool} aria-label={cfPick('关闭', 'Close')} onClick={() => colors.select(null)}><X size={14} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="mb-3 flex items-center gap-2">
          <div className="min-w-0 flex-1" onClickCapture={revealSelectedStep} onKeyDownCapture={revealSelectedStep}>
            <SelectField label={cfPick('调色参数', 'Adjustment')} value={key}
              options={COLOR_STEP_KEYS.map(k => ({ value: k, label: label(k) }))}
              onCommit={next => setKey(next as ColorStepKey)} />
          </div>
          <button type="button" data-add-color-step="" className="flex items-center gap-1 rounded bg-[var(--accent-soft)] px-2 py-1.5 text-[var(--accent)] hover:brightness-125"
            onClick={() => save([...layer.steps, { id: crypto.randomUUID(), key, value: 0, origin: 'user' }])}><Plus size={13} />{cfPick('添加步骤', 'Add step')}</button>
        </div>
        {!layer.steps.length ? <p className="py-3 text-[var(--text-muted)]">{cfPick('添加调色步骤，按从上到下的顺序作用于整个区间。', 'Add steps to grade the whole range, from top to bottom.')}</p> : null}
        {layer.steps.map((step, i) => {
          const enabled = step.enabled !== false;
          const source = step.origin === 'agent' ? (step.editedByPerson ? cfPick('AI·已手调', 'AI · edited') : 'AI') : step.origin === 'user' ? cfPick('手调', 'Manual') : cfPick('来源未知', 'Unknown');
          return (
            <div key={step.id} data-color-layer-step={step.key} className="mb-2 flex flex-col gap-2 rounded-md border border-[var(--border)] bg-[var(--bg-raised)] p-2.5">
              <div className="flex items-center gap-1">
                <button type="button" className={tool} aria-label={enabled ? cfPick('停用', 'Disable') : cfPick('启用', 'Enable')} aria-pressed={enabled}
                  onClick={() => save(layer.steps.map(s => s === step ? { ...s, enabled: !enabled, editedByPerson: true } : s))}>{enabled ? <Eye size={14} /> : <EyeOff size={14} />}</button>
                <strong className="min-w-0 flex-1 truncate" style={{ opacity: enabled ? 1 : 0.5 }}>{i + 1} · {label(step.key)}</strong>
                <span title={step.agentId} data-layer-origin={step.origin} className="rounded bg-[var(--bg-field)] px-1 text-[10px] text-[var(--text-muted)]">{source}</span>
                {[-1, 1].map(dir => <button key={dir} type="button" className={tool} disabled={!layer.steps[i + dir]} aria-label={dir < 0 ? cfPick('上移', 'Move up') : cfPick('下移', 'Move down')}
                  onClick={() => { const steps = [...layer.steps]; steps.splice(i, 1); steps.splice(i + dir, 0, { ...step, editedByPerson: true }); save(steps); }}>
                  {dir < 0 ? <ArrowUp size={13} /> : <ArrowDown size={13} />}</button>)}
                <button type="button" className={tool} aria-label={cfPick('删除步骤', 'Remove step')} onClick={() => save(layer.steps.filter(s => s !== step))}><Trash2 size={13} /></button>
              </div>
              <StepControl colors={colors} layer={layer} step={step} />
              <StepControl colors={colors} layer={layer} step={step} amount />
            </div>
          );
        })}
        <button type="button" className="mt-1 flex items-center gap-1 rounded px-2 py-1.5 text-[var(--err)] hover:bg-[var(--bg-hover)]" onClick={() => void colors.save(layer, null)}>
          <Trash2 size={13} />{cfPick('删除调色层', 'Remove color layer')}
        </button>
      </div>
    </div>
  );
}
