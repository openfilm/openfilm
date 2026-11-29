/**
 * The cover design's right side: Edit and Design with AI, one at a time. Edit changes what is picked on the cover, and
 * with nothing picked the whole of it: its picture (where it is from, crop it, fill or fit, its subject cut out, its
 * brightness, contrast, color and blur), its template (its words and colors), its layers. A line of words picked has
 * the edit's own text inspector (cover/CoverDesigner gives it).
 */
import React from 'react';
import { Crop, Maximize, Minimize, RefreshCw, Scissors, Sparkles, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { CoverLookPreview, type CoverPictureView } from './CoverAi';
import { CoverLayerList, type CoverLayer } from './CoverChrome';

export type CoverSideTab = 'edit' | 'ai';

/** The right side: its two tabs, and the one shown. */
export function CoverSide({ tab, onTab, edit, ai }: { tab: CoverSideTab; onTab: (tab: CoverSideTab) => void; edit: React.ReactNode; ai: React.ReactNode }) {
  const t = useT();
  return (
    <aside data-cover-side="" className="flex w-[316px] shrink-0 flex-col border-l border-[var(--border)] bg-[var(--dialog-side)]">
      <div className="flex h-12 shrink-0 items-center px-3">
        <div role="tablist" aria-label={t('plugin.cut.covers.designTitle')} className="grid w-full grid-cols-2 gap-1 rounded-[10px] bg-[var(--bg-field)] p-1 ring-1 ring-[var(--border)]">
          {(['edit', 'ai'] as const).map((id) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} data-cover-side-tab={id} onClick={() => onTab(id)}
              className={`flex h-8 items-center justify-center gap-1.5 rounded-[7px] text-[12.5px] transition ${tab === id ? 'bg-[var(--bg-raised)] font-semibold text-[var(--text)] shadow-[0_1px_3px_rgb(0_0_0/.25)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
              {id === 'edit' ? <SlidersHorizontal size={13} /> : <Sparkles size={13} className={tab === id ? 'text-[var(--accent)]' : ''} />}
              {t(id === 'edit' ? 'plugin.cut.covers.sideEdit' : 'plugin.cut.covers.aiDesign')}
            </button>
          ))}
        </div>
      </div>
      {tab === 'edit' ? <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-1 [scrollbar-gutter:stable]" data-cover-edit="">{edit}</div> : ai}
    </aside>
  );
}

/** A part of the Edit tab: its name, what is done to it at its right, and what it has. */
export function Section({ title, aside, children, data }: { title: string; aside?: React.ReactNode; children: React.ReactNode; data?: string }) {
  return (
    <section data-cover-section={data} className="border-b border-[var(--border)] py-4 last:border-b-0">
      <div className="mb-3 flex min-h-[22px] items-center gap-2">
        <span className="text-[13px] font-semibold text-[var(--text)]">{title}</span>
        {aside ? <span className="ml-auto flex min-w-0 items-center gap-1">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** A slider whose moves are shown as they go and written once let go. */
function Slider({ label, value, min, max, onPreview, onCommit, signed = false }: {
  label: string; value: number; min: number; max: number; onPreview: (v: number) => void; onCommit: (v: number) => void; signed?: boolean;
}) {
  const [now, setNow] = React.useState(value);
  const held = React.useRef(false);
  React.useEffect(() => { if (!held.current) setNow(value); }, [value]);
  const commit = () => { if (!held.current) return; held.current = false; if (now !== value) onCommit(now); };
  const zero = min < 0 ? ((0 - min) / (max - min)) * 100 : 0;
  const at = ((now - min) / (max - min)) * 100;
  return (
    /* a double click puts it back as it was */
    <label className="grid grid-cols-[46px_minmax(0,1fr)_34px] items-center gap-2.5 text-[12px]" onDoubleClick={() => { held.current = false; setNow(0); onPreview(0); if (value !== 0) onCommit(0); }}>
      <span className="text-[var(--text-muted)]">{label}</span>
      <span className="relative flex h-5 items-center">
        <span className="absolute inset-x-0 h-[3px] rounded-full bg-[var(--bg-pressed)]" />
        <span className="absolute h-[3px] rounded-full bg-[var(--accent)]" style={{ left: `${Math.min(zero, at)}%`, width: `${Math.abs(at - zero)}%` }} />
        <input type="range" min={min} max={max} step={1} value={now} aria-label={label}
          onPointerDown={() => { held.current = true; }}
          onKeyDown={() => { held.current = true; }}
          onChange={(e) => { held.current = true; const v = Number(e.target.value); setNow(v); onPreview(v); }}
          onPointerUp={commit} onKeyUp={commit} onBlur={commit}
          className="relative h-5 w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-runnable-track]:h-5 [&::-webkit-slider-runnable-track]:bg-transparent [&::-webkit-slider-thumb]:mt-[3px] [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_0_0_1px_rgb(0_0_0/.25),0_1px_4px_rgb(0_0_0/.45)]" />
      </span>
      <span className="text-right tabular-nums text-[var(--text)]">{signed && now > 0 ? `+${now}` : now}</span>
    </label>
  );
}

const button = 'flex h-8 items-center justify-center gap-1.5 rounded-[8px] text-[12px] transition disabled:opacity-40';
const plain = `${button} bg-[var(--bg-field)] text-[var(--text)] ring-1 ring-[var(--border)] hover:bg-[var(--bg-hover)]`;
const lit = `${button} bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--accent)] ring-1 ring-[var(--accent)]`;

/** How a picture looks, by its own CSS: brightness, contrast, saturation (−100…100), blur (px). */
export type PictureLook = { brightness: number; contrast: number; saturation: number; blur: number };

/** The cover's picture: drawn small, where it is from; crop it, put another, fill or fit, its subject cut out, how it looks. */
export function CoverPictureSection({ stage, view, said, drawable, crop, fit, working, look, onCrop, onReplace, onFill, onFit, onCutout, onLook }: {
  stage: { w: number; h: number };
  view: CoverPictureView;
  said: string;
  /** a picture with something in it (not a color) */
  drawable: boolean;
  /** it can be cropped (a picture, not a color) */
  crop: boolean;
  fit: 'fill' | 'fit' | 'placed';
  /** what is being done now ('crop', 'cutout'): that button waits, the rest is there to use */
  working: readonly string[];
  look: PictureLook;
  onCrop: () => void;
  onReplace: () => void;
  onFill: () => void;
  onFit: () => void;
  onCutout: () => void;
  /** how it looks, shown (`commit` false) or written */
  onLook: (look: PictureLook, commit: boolean) => void;
}) {
  const t = useT();
  const set = (part: Partial<PictureLook>, commit: boolean) => onLook({ ...look, ...part }, commit);
  return (
    <Section title={t('plugin.cut.covers.picture')} data="picture">
      <div className="flex gap-3">
        <span className="relative block w-[84px] shrink-0 overflow-hidden rounded-[8px] bg-black ring-1 ring-[var(--border)]" style={{ aspectRatio: `${stage.w} / ${stage.h}`, maxHeight: 112 }}>
          {view ? <CoverLookPreview stage={stage} picture={view} look={null} /> : null}
        </span>
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
          <span className="truncate text-[12px] tabular-nums text-[var(--text-muted)]">{said}</span>
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" className={plain} disabled={!crop || working.includes('crop')} onClick={onCrop} data-cover-tool="crop"><Crop size={13} />{t('plugin.cut.covers.crop')}</button>
            <button type="button" className={plain} onClick={onReplace} data-cover-tool="replace"><RefreshCw size={13} />{t('plugin.cut.covers.replace')}</button>
          </div>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        <button type="button" className={fit === 'fill' ? lit : plain} onClick={onFill} data-cover-tool="fill"><Maximize size={13} />{t('plugin.cut.covers.fill')}</button>
        <button type="button" className={fit === 'fit' ? lit : plain} onClick={onFit} data-cover-tool="fit"><Minimize size={13} />{t('plugin.cut.covers.contain')}</button>
        <button type="button" className={plain} disabled={!drawable || working.includes('cutout')} onClick={onCutout} data-cover-tool="cutout">
          {working.includes('cutout') ? <span className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-current border-t-transparent" /> : <Scissors size={13} />}{t('plugin.cut.covers.cutout')}
        </button>
      </div>
      <div className="mt-4 flex flex-col gap-2.5">
        <Slider label={t('plugin.cut.covers.brightness')} value={look.brightness} min={-100} max={100} signed onPreview={(v) => set({ brightness: v }, false)} onCommit={(v) => set({ brightness: v }, true)} />
        <Slider label={t('plugin.cut.covers.contrast')} value={look.contrast} min={-100} max={100} signed onPreview={(v) => set({ contrast: v }, false)} onCommit={(v) => set({ contrast: v }, true)} />
        <Slider label={t('plugin.cut.covers.saturation')} value={look.saturation} min={-100} max={100} signed onPreview={(v) => set({ saturation: v }, false)} onCommit={(v) => set({ saturation: v }, true)} />
        <Slider label={t('plugin.cut.covers.blurAmount')} value={look.blur} min={0} max={40} onPreview={(v) => set({ blur: v }, false)} onCommit={(v) => set({ blur: v }, true)} />
      </div>
    </Section>
  );
}

/** One of the template's words, written as it is typed and kept once the field is left. */
function LookWord({ name, value, onSet }: { name: string; value: string; onSet: (value: string) => void }) {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11.5px] text-[var(--text-faint)]">{name}</span>
      <textarea value={draft} rows={draft.length > 16 ? 2 : 1} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== value) onSet(draft); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }} data-cover-word={name}
        className="resize-none rounded-[8px] bg-[var(--bg-field)] px-3 py-2 text-[13px] leading-snug text-[var(--text)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--accent)]" />
    </label>
  );
}

/** The template on the cover: its name (another one, or none), its words, its colors. */
export function CoverLookSection({ name, words, colors, onWord, onColor, onChange, onRemove }: {
  name: string;
  words: readonly { name: string; value: string }[];
  colors: readonly { name: string; value: string }[];
  onWord: (name: string, value: string) => void;
  onColor: (name: string, value: string) => void;
  onChange: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  return (
    <Section title={t('plugin.cut.covers.tab_look')} data="look" aside={(
      <>
        <span className="min-w-0 truncate text-[12px] text-[var(--text-muted)]">{name}</span>
        <button type="button" onClick={onChange} className="shrink-0 rounded-[6px] px-1.5 py-0.5 text-[12px] text-[var(--accent)] hover:bg-[var(--bg-hover)]" data-cover-look-change="">{t('plugin.cut.covers.replace')}</button>
        <button type="button" onClick={onRemove} aria-label={t('plugin.cut.covers.lookRemove')} title={t('plugin.cut.covers.lookRemove')} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><Trash2 size={13} /></button>
      </>
    )}>
      {words.length ? <div className="flex flex-col gap-2.5" data-cover-look-words="">{words.map((w) => <LookWord key={w.name} name={w.name} value={w.value} onSet={(v) => onWord(w.name, v)} />)}</div> : null}
      {colors.length ? (
        <div className="mt-3.5 flex flex-wrap gap-2" data-cover-look-colors="">
          {colors.map((c) => (
            <label key={c.name} className="flex items-center gap-2 rounded-[8px] bg-[var(--bg-field)] py-1 pl-1 pr-2.5 text-[12px] text-[var(--text)] ring-1 ring-[var(--border)]">
              <span className="relative h-6 w-6 overflow-hidden rounded-[6px] ring-1 ring-white/15" style={{ background: c.value }}>
                <input type="color" value={/^#[0-9a-f]{6}$/i.test(c.value) ? c.value : '#ffffff'} aria-label={c.name}
                  onChange={(e) => onColor(c.name, e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
              </span>
              {c.name}
            </label>
          ))}
        </div>
      ) : null}
    </Section>
  );
}

/** The cover's layers, top first. */
export function CoverLayersSection({ layers, picked, onPick, onMove }: { layers: readonly CoverLayer[]; picked: string | null; onPick: (loc: string) => void; onMove: (from: number, to: number) => void }) {
  const t = useT();
  return (
    <Section title={t('plugin.cut.covers.layers')} data="layers" aside={<span className="text-[12px] tabular-nums text-[var(--text-faint)]">{layers.length}</span>}>
      <CoverLayerList layers={layers} picked={picked} onPick={onPick} onMove={onMove} />
    </Section>
  );
}

/** Any other layer picked (a sticker, the subject cut out): its name, and taking it away. */
export function CoverLayerPanel({ title, name, onRemove }: { title: string; name: string; onRemove: () => void }) {
  const t = useT();
  return (
    <Section title={title} data="layer" aside={<span className="truncate text-[12px] text-[var(--text-muted)]">{name}</span>}>
      <button type="button" onClick={onRemove} data-cover-remove-layer="" className={`${plain} w-full hover:text-[var(--err,#e5484d)]`}>
        <Trash2 size={13} />{t('plugin.cut.covers.removeLayer')}
      </button>
    </Section>
  );
}
