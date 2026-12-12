/**
 * The cover design's right column, as the export center's inspector: what is picked on the cover changed here, and
 * with nothing picked the whole of it (its size, its picture, how the picture looks, its template). A line of words
 * picked has the edit's own text inspector (cover/CoverDesigner gives it). Its foot: Cancel and Set as cover.
 */
import React from 'react';
import { ChevronDown, ChevronLeft, Crop, Download, Loader2, Maximize, Maximize2, Minimize, RefreshCw, Scissors, Trash2, Upload, X } from 'lucide-react';
import { useLanguage, useT } from 'openfilm/studio/react';
import { ColorSwatch, Popover, POPOVER_CHROME } from 'openfilm/studio/ui';
import { COVER_COLORS } from '@openfilm/film/page';
import { Segmented } from '../Segmented';
import { CoverLookPreview, type CoverPictureView } from './CoverAi';

/**
 * The right column: its head (what is shown: the cover's size, or the layer picked with a way back to the cover; and
 * Close), what it has, and its foot.
 */
export function CoverSide({ title, caption, back, onClose, closeLabel, foot, children }: {
  title: string; caption: string;
  /** a layer is picked: back to the whole cover */
  back?: { label: string; onBack: () => void } | null;
  onClose: () => void; closeLabel: string; foot: React.ReactNode; children: React.ReactNode;
}) {
  const language = useLanguage();
  const [scrolled, setScrolled] = React.useState(false);
  /* the labels' column: as wide as the language's labels need, as the export center's */
  const labelW = language === 'zh-CN' ? 48 : language === 'ja' || language === 'ko' ? 60 : 72;
  return (
    /* the edit's inspector, as the stage knows one: a press in it keeps the layer picked (its words typed into, its
       colors picked), Tab goes between its fields and the arrows stay in them */
    <aside data-cover-side="" data-film-inspector="" className="flex w-[316px] shrink-0 flex-col border-l border-[var(--border)] bg-[var(--dialog-main)]"
      style={{ ['--label-w' as string]: `${labelW}px` }}>
      <header className={`relative z-[1] flex shrink-0 items-start gap-1.5 pb-3 pr-3.5 pt-[18px] transition-shadow ${back ? 'pl-3' : 'pl-5'} ${scrolled ? 'shadow-[0_0.5px_0_var(--border)]' : ''}`}>
        {back ? (
          <button type="button" onClick={back.onBack} aria-label={back.label} title={back.label} data-cover-back=""
            className="-mt-px flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <ChevronLeft size={17} strokeWidth={1.8} />
          </button>
        ) : null}
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[17px] font-semibold leading-[22px] tracking-[-0.015em] tabular-nums text-[var(--text)]" data-cover-side-title="">{title}</h3>
          <p className="mt-[3px] truncate text-[11.5px] leading-[15px] text-[var(--text-faint)]" title={caption}>{caption}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={closeLabel} data-cover-close=""
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <X size={15} strokeWidth={1.8} />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-3" data-cover-edit="" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}>{children}</div>
      {foot}
    </aside>
  );
}

/** A part of the right column, as the export center's sections: its name, what is done to it at its right, and what it has. */
export function Section({ title, aside, children, data }: { title: string; aside?: React.ReactNode; children: React.ReactNode; data?: string }) {
  return (
    <section data-cover-section={data} className="flex flex-col gap-2.5 border-t border-[var(--border)] py-4 first:border-t-0 first:pt-2.5">
      <div className="flex min-h-4 items-center gap-2">
        <h4 className="min-w-0 flex-1 text-[12px] font-semibold leading-4 text-[var(--text-muted)]">{title}</h4>
        {aside ? <span className="flex min-w-0 items-center gap-1">{aside}</span> : null}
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
    <label className="grid min-h-[26px] grid-cols-[var(--label-w)_minmax(0,1fr)_30px] items-center gap-x-3" onDoubleClick={() => { held.current = false; setNow(0); onPreview(0); if (value !== 0) onCommit(0); }}>
      <span className="text-[13px] leading-[1.25] text-[var(--text-muted)]">{label}</span>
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
      <span className="text-right text-[12.5px] tabular-nums text-[var(--text)]">{signed && now > 0 ? `+${now}` : now}</span>
    </label>
  );
}

/* a quiet raised button, as the export center's folder button */
const plain = 'flex h-7 items-center justify-center gap-1.5 rounded-[7px] bg-[var(--bg-field)] px-2.5 text-[12.5px] text-[var(--text)] shadow-[0_0_0_0.5px_rgba(0,0,0,0.1),0_1px_1.5px_rgba(0,0,0,0.06)] outline-none transition-colors hover:bg-[var(--bg-pressed)] focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--accent)_45%,transparent)] disabled:opacity-40 dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.09),0_0_0_0.5px_rgba(0,0,0,0.5),0_1px_1.5px_rgba(0,0,0,0.3)]';

/** How a picture looks, by its own CSS: brightness, contrast, saturation (−100…100), blur (px). */
export type PictureLook = { brightness: number; contrast: number; saturation: number; blur: number };

/** What the picture can be changed to, from Change picture's menu: a picture of this computer, a color, one made before. */
export interface CoverReplace {
  onLocal: (file: File) => void;
  onColor: (css: string) => void;
  /** pictures made for the covers before, the newest first, how each is drawn small, and one put back */
  made: readonly string[];
  thumbOf: (path: string) => string;
  onUse: (path: string) => void;
}

const pictureOf = (files: FileList | null) => [...(files ?? [])].find((f) => f.type.startsWith('image/')) ?? null;

/**
 * The cover's picture (River, 2026-12-09: export here, laid out anew, the picture opened large as it will be
 * exported): the picture drawn across the column (a click shows the cover large as its export draws it; a picture of
 * this computer dropped on it is used), and under it Change picture (a menu: this computer, a color, one made before;
 * the film's moments are the strip's) and Crop, then Export.
 */
export function CoverPictureSection({ stage, view, crop, working, disabled, replace, exporting, onCrop, onLarge, onExport }: {
  stage: { w: number; h: number };
  view: CoverPictureView;
  /** it can be cropped (a picture, not a color) */
  crop: boolean;
  /** what is being done now ('crop'): that button waits, the rest is there to use */
  working: readonly string[];
  disabled: boolean;
  replace: CoverReplace;
  exporting: boolean;
  onCrop: () => void;
  onLarge: () => void;
  onExport: (format: 'jpg' | 'png') => void;
}) {
  const t = useT();
  const [over, setOver] = React.useState(false);
  const wide = stage.w / stage.h;
  return (
    <Section title={t('plugin.cut.covers.picture')} data="picture">
      {/* the picture alone, no frame around it and no word of where it is from (River, 2026-12-09) */}
      <button type="button" onClick={onLarge} title={t('plugin.cut.covers.largeOpen')} aria-label={t('plugin.cut.covers.largeOpen')} data-cover-picture-thumb=""
        onDragOver={(e) => { if (!disabled && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = pictureOf(e.dataTransfer.files); if (f && !disabled) replace.onLocal(f); }}
        className={`group relative mx-auto block overflow-hidden rounded-[8px] bg-black outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${over ? 'shadow-[0_0_0_2px_var(--accent)]' : 'shadow-[0_0_0_0.5px_rgba(0,0,0,0.4)]'}`}
        style={{ width: `min(100%, ${Math.round(200 * wide)}px)`, aspectRatio: `${stage.w} / ${stage.h}` }}>
        {view ? <CoverLookPreview stage={stage} picture={view} look={null} /> : null}
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition group-hover:bg-black/35 group-hover:opacity-100 group-focus-visible:bg-black/35 group-focus-visible:opacity-100">
          <span className="flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-[11.5px] font-medium text-white"><Maximize2 size={12} />{t('plugin.cut.covers.largeOpen')}</span>
        </span>
      </button>
      <div className="grid grid-cols-2 gap-1.5">
        <CoverReplaceMenu replace={replace} disabled={disabled} />
        <button type="button" className={plain} disabled={disabled || !crop || working.includes('crop')} onClick={onCrop} data-cover-tool="crop"><Crop size={13} />{t('plugin.cut.covers.crop')}</button>
      </div>
      <CoverExportMenu disabled={disabled} busy={exporting} onExport={onExport} />
    </Section>
  );
}

/* a menu of the picture section: under its button, as wide as the column */
function SectionMenu({ trigger, disabled, children, width = 268, data }: {
  trigger: (open: boolean) => React.ReactNode; disabled: boolean; children: (close: () => void) => React.ReactNode; width?: number; data: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover block open={open && !disabled} onOpenChange={(v) => setOpen(v && !disabled)} placement="bottom" layer={10070} trigger={trigger(open)}>
      <div className="rounded-[12px] p-1.5" style={{ ...POPOVER_CHROME, width }} data-cover-menu={data}>{children(() => setOpen(false))}</div>
    </Popover>
  );
}

/** Change picture: a picture of this computer, a color, or one made before for the film's covers. */
function CoverReplaceMenu({ replace, disabled }: { replace: CoverReplace; disabled: boolean }) {
  const t = useT();
  const input = React.useRef<HTMLInputElement>(null);
  return (
    <>
      <SectionMenu data="replace" disabled={disabled}
        trigger={(open) => (
          <button type="button" className={`${plain} w-full ${open ? 'bg-[var(--bg-pressed)]' : ''}`} disabled={disabled} aria-expanded={open} data-cover-tool="replace">
            <RefreshCw size={13} /><span className="truncate">{t('plugin.cut.covers.replacePicture')}</span><ChevronDown size={12} className="shrink-0 text-[var(--text-faint)]" />
          </button>
        )}>
        {(close) => (
          <>
            <button type="button" onClick={() => { close(); input.current?.click(); }} data-cover-source="local"
              className="flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left outline-none transition-colors hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-field)] text-[var(--text)] shadow-[inset_0_0_0_0.5px_var(--border)]"><Upload size={14} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-medium text-[var(--text)]">{t('plugin.cut.covers.localGo')}</span>
                <span className="block text-[11px] text-[var(--text-faint)]">{t('plugin.cut.covers.localDropHere')}</span>
              </span>
            </button>
            <div className="mx-2.5 mb-1.5 mt-2 text-[11px] font-medium text-[var(--text-faint)]">{t('plugin.cut.covers.line_color')}</div>
            <div className="grid grid-cols-7 gap-1.5 px-2.5 pb-2" data-cover-colors="">
              {COVER_COLORS.map((css) => (
                <button key={css} type="button" data-cover-color={css} title={css} onClick={() => { close(); replace.onColor(css); }}
                  className="aspect-square rounded-[6px] ring-1 ring-[var(--border)] transition hover:scale-105 hover:ring-[var(--text-faint)]" style={{ background: css }} />
              ))}
            </div>
            {replace.made.length ? (
              <>
                <div className="mx-2.5 mb-1.5 mt-1 text-[11px] font-medium text-[var(--text-faint)]">{t('plugin.cut.covers.aiMade')}</div>
                <div className="grid max-h-[148px] grid-cols-4 gap-1.5 overflow-y-auto px-2.5 pb-2" data-cover-made="">
                  {replace.made.map((p) => (
                    <button key={p} type="button" onClick={() => { close(); replace.onUse(p); }} title={p.split('/').pop()}
                      className="aspect-square overflow-hidden rounded-[6px] ring-1 ring-[var(--border)] transition hover:ring-[var(--accent)]">
                      <img src={replace.thumbOf(p)} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </>
        )}
      </SectionMenu>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = pictureOf(e.target.files); e.target.value = ''; if (f) replace.onLocal(f); }} />
    </>
  );
}

/** Export: the cover open drawn as a picture, a JPG or a PNG, into the exports folder (shown there). */
export function CoverExportMenu({ disabled, busy, onExport }: { disabled: boolean; busy: boolean; onExport: (format: 'jpg' | 'png') => void }) {
  const t = useT();
  const item = (close: () => void, format: 'jpg' | 'png', said: string) => (
    <button type="button" onClick={() => { close(); onExport(format); }} data-cover-export={format}
      className="flex w-full items-center gap-3 rounded-[8px] px-2.5 py-2 text-left outline-none transition-colors hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]">
      <span className="w-9 shrink-0 text-[12.5px] font-semibold text-[var(--text)]">{format.toUpperCase()}</span>
      <span className="min-w-0 flex-1 text-[11.5px] text-[var(--text-muted)]">{said}</span>
    </button>
  );
  return (
    <SectionMenu data="export" disabled={disabled || busy}
      trigger={(open) => (
        <button type="button" className={`${plain} w-full ${open ? 'bg-[var(--bg-pressed)]' : ''}`} disabled={disabled || busy} aria-expanded={open} data-cover-export-open="">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}{t('plugin.cut.covers.exportCover')}<ChevronDown size={12} className="text-[var(--text-faint)]" />
        </button>
      )}>
      {(close) => (
        <>
          {item(close, 'jpg', t('plugin.cut.covers.exportJpg'))}
          {item(close, 'png', t('plugin.cut.covers.exportPng'))}
        </>
      )}
    </SectionMenu>
  );
}

/** The colors offered behind a picture shown whole: black, white, a dark and a light gray. */
const BACKDROPS = ['#000000', '#ffffff', '#1f1f1f', '#d9d9d9'] as const;

/**
 * More, folded away at first (River, 2026-12-09: "a folded More, with adjust, fill, fit (a background color to pick) and cut out subject in it"):
 * the picture filling the cover or whole in it (then over a color of one's choosing), its subject cut out, and how it
 * looks. Kept open once opened.
 */
export function CoverMoreSection({ fit, backdrop, drawable, working, look, onFill, onFit, onBackdrop, onCutout, onLook }: {
  fit: 'fill' | 'fit' | 'placed';
  /** the color behind it when shown whole */
  backdrop: string;
  /** a picture with something in it (not a color) */
  drawable: boolean;
  working: readonly string[];
  look: PictureLook;
  onFill: () => void;
  onFit: () => void;
  onBackdrop: (color: string) => void;
  onCutout: () => void;
  onLook: (look: PictureLook, commit: boolean) => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(() => { try { return localStorage.getItem('openfilm.cover.more') === '1'; } catch { return false; } });
  const flip = () => setOpen((was) => { try { localStorage.setItem('openfilm.cover.more', was ? '0' : '1'); } catch { /* kept for now only */ } return !was; });
  const set = (part: Partial<PictureLook>, commit: boolean) => onLook({ ...look, ...part }, commit);
  const touched = look.brightness || look.contrast || look.saturation || look.blur;
  const swatch = (on: boolean) => `relative h-6 w-6 shrink-0 rounded-full outline-none transition ${on ? 'shadow-[0_0_0_2px_var(--bg-panel,#1c1c1c),0_0_0_3.5px_var(--accent)]' : 'shadow-[inset_0_0_0_1px_rgb(128_128_128/.45)] hover:scale-110'}`;
  const known = (BACKDROPS as readonly string[]).includes(backdrop.toLowerCase());
  return (
    <section data-cover-section="more" className="border-t border-[var(--border)]">
      <button type="button" onClick={flip} aria-expanded={open} data-cover-more=""
        className="flex w-full items-center gap-2 py-3.5 text-left text-[12px] font-semibold text-[var(--text-muted)] outline-none transition-colors hover:text-[var(--text)]">
        <span className="flex-1">{t('plugin.cut.covers.more')}</span>
        {!open ? <span className="truncate text-[11.5px] font-normal text-[var(--text-faint)]">{t('plugin.cut.covers.moreSaid')}</span> : null}
        <ChevronDown size={14} className={`shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} />
      </button>
      {open ? (
        <div className="flex flex-col gap-4 pb-4" data-cover-more-body="">
          <div className="flex flex-col gap-2.5">
            <Segmented<'fill' | 'fit'> label={t('plugin.cut.covers.placing')} value={fit === 'placed' ? null : fit} onChange={(v) => (v === 'fill' ? onFill() : onFit())}
              title={fit === 'placed' ? t('plugin.cut.covers.placedSaid') : undefined}
              options={[
                { value: 'fill', label: t('plugin.cut.covers.fill'), icon: <Maximize size={12} />, data: { 'data-cover-tool': 'fill' } },
                { value: 'fit', label: t('plugin.cut.covers.contain'), icon: <Minimize size={12} />, data: { 'data-cover-tool': 'fit' } },
              ]} />
            {fit === 'placed' ? <span className="text-[11.5px] leading-4 text-[var(--text-faint)]">{t('plugin.cut.covers.placedSaid')}</span> : null}
            {fit === 'fit' ? (
              <div className="flex items-center gap-2.5" data-cover-backdrops="">
                <span className="w-[var(--label-w)] shrink-0 text-[13px] text-[var(--text-muted)]">{t('plugin.cut.covers.backdrop')}</span>
                {BACKDROPS.map((c) => (
                  <button key={c} type="button" aria-label={c} title={c} onClick={() => onBackdrop(c)} data-cover-backdrop={c}
                    className={swatch(backdrop.toLowerCase() === c)} style={{ background: c }} />
                ))}
                {/* one's own: Studio's picker, as every color is picked (the system's own is drawn as Windows likes) */}
                <ColorSwatch label={t('plugin.cut.covers.backdropOwn')} title={t('plugin.cut.covers.backdropOwn')} data-cover-backdrop-own="" layer={10070}
                  value={/^#[0-9a-f]{6}$/i.test(backdrop) ? backdrop : '#000000'} onCommit={onBackdrop}
                  face={known ? 'conic-gradient(#f43f5e, #f59e0b, #84cc16, #06b6d4, #8b5cf6, #f43f5e)' : undefined}
                  className={`${swatch(!known)} overflow-hidden`} />
              </div>
            ) : null}
          </div>
          <button type="button" className={`${plain} h-8 w-full`} disabled={!drawable || working.includes('cutout')} onClick={onCutout} data-cover-tool="cutout">
            {working.includes('cutout') ? <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-[1.5px] border-current border-t-transparent" /> : <Scissors size={13} className="shrink-0" />}
            {t('plugin.cut.covers.cutout')}
          </button>
          <div className="flex flex-col gap-1.5" data-cover-section="adjust">
            <div className="flex min-h-5 items-center">
              <h4 className="flex-1 text-[12px] font-semibold text-[var(--text-muted)]">{t('plugin.cut.covers.adjustSection')}</h4>
              {touched ? (
                <button type="button" onClick={() => onLook({ brightness: 0, contrast: 0, saturation: 0, blur: 0 }, true)} data-cover-adjust-reset=""
                  className="shrink-0 rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--bg-hover)]">{t('plugin.cut.covers.adjustReset')}</button>
              ) : null}
            </div>
            <Slider label={t('plugin.cut.covers.brightness')} value={look.brightness} min={-100} max={100} signed onPreview={(v) => set({ brightness: v }, false)} onCommit={(v) => set({ brightness: v }, true)} />
            <Slider label={t('plugin.cut.covers.contrast')} value={look.contrast} min={-100} max={100} signed onPreview={(v) => set({ contrast: v }, false)} onCommit={(v) => set({ contrast: v }, true)} />
            <Slider label={t('plugin.cut.covers.saturation')} value={look.saturation} min={-100} max={100} signed onPreview={(v) => set({ saturation: v }, false)} onCommit={(v) => set({ saturation: v }, true)} />
            <Slider label={t('plugin.cut.covers.blurAmount')} value={look.blur} min={0} max={40} onPreview={(v) => set({ blur: v }, false)} onCommit={(v) => set({ blur: v }, true)} />
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** One of the template's words, written as it is typed and kept once the field is left. */
function LookWord({ name, value, onSet }: { name: string; value: string; onSet: (value: string) => void }) {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[12px] text-[var(--text-muted)]">{name}</span>
      <textarea value={draft} rows={draft.length > 16 ? 2 : 1} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== value) onSet(draft); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }} data-cover-word={name}
        className="resize-none rounded-[7px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[13px] leading-snug text-[var(--text)] shadow-[inset_0_0_0_0.5px_var(--border)] outline-none transition-shadow focus:shadow-[inset_0_0_0_0.5px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_32%,transparent)] dark:bg-[rgba(0,0,0,0.22)] dark:shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.15),inset_0_1px_1.5px_rgba(0,0,0,0.25)]" />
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
        <button type="button" onClick={onChange} className="shrink-0 rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--bg-hover)]" data-cover-look-change="">{t('plugin.cut.covers.replace')}</button>
        <button type="button" onClick={onRemove} aria-label={t('plugin.cut.covers.lookRemove')} title={t('plugin.cut.covers.lookRemove')} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><Trash2 size={13} /></button>
      </>
    )}>
      <SlotFields words={words} colors={colors} onWord={onWord} onColor={onColor} />
    </Section>
  );
}

/** A page's words, each a field of its own, and its colors, each a swatch: a template's, a text template's, a sticker's. */
function SlotFields({ words, colors, onWord, onColor }: {
  words: readonly { name: string; value: string }[];
  colors: readonly { name: string; value: string }[];
  onWord: (name: string, value: string) => void;
  onColor: (name: string, value: string) => void;
}) {
  return (
    <>
      {words.length ? <div className="flex flex-col gap-2.5" data-cover-look-words="">{words.map((w) => <LookWord key={w.name} name={w.name} value={w.value} onSet={(v) => onWord(w.name, v)} />)}</div> : null}
      {colors.length ? (
        <div className="flex flex-wrap gap-2" data-cover-look-colors="">
          {colors.map((c) => (
            <div key={c.name} className="flex items-center gap-2 rounded-[7px] bg-[var(--bg-field)] py-[3px] pl-[3px] pr-2.5 text-[12.5px] text-[var(--text)] shadow-[inset_0_0_0_0.5px_var(--border)]">
              <ColorSwatch label={c.name} value={/^#[0-9a-f]{6}$/i.test(c.value) ? c.value : '#ffffff'} face={c.value} layer={10070}
                onCommit={(hex) => onColor(c.name, hex)} className="h-6 w-6 rounded-[6px] ring-1 ring-white/15" />
              {c.name}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** Any other layer picked (a text template, a sticker, the subject cut out): its name, its words and colors, and taking it away. */
export function CoverLayerPanel({ title, name, words = [], colors = [], onSlot, onRemove }: {
  title: string; name: string; words?: readonly { name: string; value: string }[]; colors?: readonly { name: string; value: string }[];
  onSlot?: (name: string, value: string) => void; onRemove: () => void;
}) {
  const t = useT();
  return (
    <Section title={title} data="layer" aside={<span className="truncate text-[12px] text-[var(--text-muted)]">{name}</span>}>
      {onSlot ? <SlotFields words={words} colors={colors} onWord={onSlot} onColor={onSlot} /> : null}
      <button type="button" onClick={onRemove} data-cover-remove-layer="" className={`${plain} w-full hover:text-[var(--err,#e5484d)]`}>
        <Trash2 size={13} />{t('plugin.cut.covers.removeLayer')}
      </button>
    </Section>
  );
}
