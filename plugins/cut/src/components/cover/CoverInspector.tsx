/**
 * The cover design's right column: what is picked on the cover is changed here, and with nothing picked it is the film's
 * covers at a glance (CoverOverview: each shape a platform shows, the one made in it or "＋ Make", the main one said).
 * The picture: fill, fit, its subject cut out onto a layer of its own, its brightness and blur. The template: its words.
 * A line of words: the edit's own text inspector (cover/CoverDesigner gives it). Under all of it, "Design with AI": a line
 * for the app's chat, about the whole cover or the layer picked.
 */
import React from 'react';
import { ArrowUp, Maximize, Minimize, MoreHorizontal, Plus, Scissors, Sparkles, Trash2, X } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { COVER_SHAPES, coverThumb, shapeOf, type CoverInfo, type CoverShape } from '@openfilm/film/page';
import { MenuAt, ShapeMark } from './CoverChrome';

/** The shapes in the order the overview lists them: the film's own first, then the wide one, the feed's 3:4, the tall one, the square. */
const ORDER: readonly CoverShape['id'][] = ['landscape', 'portrait', 'vertical', 'square'];
export function overviewShapes(film: CoverShape['id']): CoverShape[] {
  return [film, ...ORDER.filter((id) => id !== film)].map((id) => COVER_SHAPES.find((s) => s.id === id)!);
}

/** A section's head: its name, and what it is about at its right. */
function Head({ title, aside }: { title: string; aside?: React.ReactNode }) {
  return (
    <div className="mb-2.5 flex min-h-[20px] items-center gap-2">
      <span className="text-[12.5px] font-semibold text-[var(--text)]">{title}</span>
      {aside ? <span className="ml-auto min-w-0 truncate text-[11.5px] tabular-nums text-[var(--text-faint)]">{aside}</span> : null}
    </div>
  );
}

/**
 * The film's covers: a row for each shape, its cover drawn small (or a dashed box), its name and where it is shown; the
 * main one says so; one not made yet has "＋ Make" (a copy of the cover open, laid out again for it); a click on one made
 * edits it; its ⋯ takes it away (when it is not the only one).
 */
export function CoverOverview({ projectId, filmShape, covers, main, current, making, disabled, onOpen, onMake, onRemove }: {
  projectId: string;
  filmShape: CoverShape['id'];
  covers: readonly CoverInfo[];
  main: string | null;
  /** the cover open (its folder) */
  current: string | null;
  /** the shape a cover is being made in */
  making: CoverShape['id'] | null;
  disabled: boolean;
  onOpen: (cover: CoverInfo) => void;
  onMake: (shape: CoverShape) => void;
  onRemove: (cover: CoverInfo) => void;
}) {
  const t = useT();
  const [menu, setMenu] = React.useState<{ x: number; y: number; cover: CoverInfo } | null>(null);
  return (
    <section data-cover-overview="">
      <Head title={t('plugin.cut.covers.overviewTitle')} />
      <div role="listbox" aria-label={t('plugin.cut.covers.overviewTitle')} className="flex flex-col gap-1.5">
        {overviewShapes(filmShape).map((shape) => {
          const cover = covers.find((c) => shapeOf(c.stage).id === shape.id) ?? null;
          const on = cover != null && cover.folder === current;
          const k = 40 / Math.max(shape.w, shape.h);
          const box = { width: Math.round(shape.w * k * 1.15), height: Math.round(shape.h * k * 1.15) };
          return (
            <div key={shape.id} role="option" aria-selected={on} data-cover-shape={shape.id} data-cover-tab={cover?.folder}
              onClick={() => { if (cover && !on && !disabled) onOpen(cover); }}
              className={`group flex h-[62px] items-center gap-2.5 rounded-lg px-2 transition ${on ? 'bg-[var(--bg-selected)] shadow-[inset_0_0_0_1px_var(--accent)]' : cover ? 'cursor-pointer bg-[var(--bg-field)] hover:bg-[var(--bg-hover)]' : 'bg-transparent'}`}>
              <span className="flex h-[48px] w-[52px] shrink-0 items-center justify-center">
                {cover ? (
                  <img src={coverThumb(projectId, cover, 240)} alt="" draggable={false} className="rounded-[4px] bg-black object-cover ring-1 ring-[var(--border)]" style={box} />
                ) : (
                  <span className="flex items-center justify-center rounded-[4px] border border-dashed border-[var(--border-strong)] text-[var(--text-faint)]" style={box}><ShapeMark shape={shape} size={12} /></span>
                )}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-1.5 text-[12.5px] text-[var(--text)]">
                  <span className="tabular-nums">{shape.ratio}</span><span className="truncate">{t(`plugin.cut.covers.shape_${shape.id}`)}</span>
                </span>
                <span className="truncate text-[11px] text-[var(--text-faint)]">{t(`plugin.cut.covers.where_${shape.id}`)}</span>
              </span>
              {cover ? (
                <>
                  {cover.folder === main ? <span data-cover-main="" className="shrink-0 rounded-[4px] bg-[var(--accent-soft,rgba(255,214,10,.16))] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">{t('plugin.cut.covers.mainCover')}</span> : null}
                  {covers.length > 1 ? (
                    <button type="button" aria-label={t('plugin.cut.covers.sizeMenu')} disabled={disabled} data-cover-size-menu=""
                      onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4, cover }); }}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-faint)] opacity-0 transition hover:bg-[var(--bg-pressed)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover:opacity-100 disabled:hidden">
                      <MoreHorizontal size={14} />
                    </button>
                  ) : null}
                </>
              ) : (
                <button type="button" data-cover-make={shape.id} disabled={disabled || making != null} onClick={() => onMake(shape)}
                  className="flex h-7 shrink-0 items-center gap-1 rounded-md bg-[var(--bg-field)] px-2.5 text-[11.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50">
                  {making === shape.id ? <span className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-current border-t-transparent" aria-hidden /> : <Plus size={12} />}
                  {t('plugin.cut.covers.makeSize')}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <MenuAt at={menu} onClose={() => setMenu(null)} items={() => (menu ? [
        { id: 'remove', label: t('plugin.cut.covers.removeSize'), danger: true, onSelect: () => onRemove(menu.cover) },
      ] : [])} />
    </section>
  );
}

/** A slider whose moves are shown as they go and written once let go. */
function Slider({ label, value, min, max, onPreview, onCommit, format }: {
  label: string; value: number; min: number; max: number; onPreview: (v: number) => void; onCommit: (v: number) => void; format?: (v: number) => string;
}) {
  const [now, setNow] = React.useState(value);
  const held = React.useRef(false);
  React.useEffect(() => { if (!held.current) setNow(value); }, [value]);
  const commit = () => { if (!held.current) return; held.current = false; if (now !== value) onCommit(now); };
  return (
    <label className="grid grid-cols-[52px_minmax(0,1fr)_34px] items-center gap-2 text-[11.5px]">
      <span className="text-[var(--text-muted)]">{label}</span>
      <input type="range" min={min} max={max} step={1} value={now} aria-label={label}
        onPointerDown={() => { held.current = true; }}
        onKeyDown={() => { held.current = true; }}
        onChange={(e) => { held.current = true; const v = Number(e.target.value); setNow(v); onPreview(v); }}
        onPointerUp={commit} onKeyUp={commit} onBlur={commit}
        className="h-1 w-full cursor-pointer accent-[var(--accent)]" />
      <span className="text-right tabular-nums text-[var(--text)]">{format ? format(now) : now}</span>
    </label>
  );
}

function Tool({ icon, label, onClick, on = false, disabled = false, data }: { icon: React.ReactNode; label: string; onClick: () => void; on?: boolean; disabled?: boolean; data: string }) {
  return (
    <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick} data-cover-tool={data}
      className={`flex h-8 items-center justify-center gap-1.5 rounded-md text-[12px] transition disabled:opacity-45 ${on ? 'bg-[var(--bg-selected)] text-[var(--text)] shadow-[inset_0_0_0_1px_var(--accent)]' : 'bg-[var(--bg-field)] text-[var(--text)] hover:bg-[var(--bg-hover)]'}`}>
      {icon}{label}
    </button>
  );
}

/** The cover's picture picked: how it fills the cover, its subject cut out, its brightness and blur. */
export function CoverPicturePanel({ said, drawable, fit, busy, brightness, blur, onFill, onFit, onCutout, onLook }: {
  said: string | null;
  /** a picture with something in it (not a color) */
  drawable: boolean;
  fit: 'fill' | 'fit' | 'placed';
  busy: string | null;
  brightness: number;
  blur: number;
  onFill: () => void;
  onFit: () => void;
  onCutout: () => void;
  /** its brightness (−100…100) and blur (px), shown (`commit` false) or written */
  onLook: (look: { brightness: number; blur: number }, commit: boolean) => void;
}) {
  const t = useT();
  return (
    <section data-cover-picture-panel="">
      <Head title={t('plugin.cut.covers.picture')} aside={said} />
      <div className="grid grid-cols-3 gap-1.5">
        <Tool data="fill" icon={<Maximize size={13} />} label={t('plugin.cut.covers.fill')} on={fit === 'fill'} onClick={onFill} />
        <Tool data="fit" icon={<Minimize size={13} />} label={t('plugin.cut.covers.contain')} on={fit === 'fit'} onClick={onFit} />
        <Tool data="cutout" icon={<Scissors size={13} />} label={busy === 'cutout' ? t('plugin.cut.covers.working') : t('plugin.cut.covers.cutout')} disabled={!drawable || busy != null} onClick={onCutout} />
      </div>
      <div className="mt-4 flex flex-col gap-3">
        <Slider label={t('plugin.cut.covers.brightness')} value={brightness} min={-100} max={100}
          onPreview={(v) => onLook({ brightness: v, blur }, false)} onCommit={(v) => onLook({ brightness: v, blur }, true)} format={(v) => (v > 0 ? `+${v}` : String(v))} />
        <Slider label={t('plugin.cut.covers.blurAmount')} value={blur} min={0} max={40}
          onPreview={(v) => onLook({ brightness, blur: v }, false)} onCommit={(v) => onLook({ brightness, blur: v }, true)} />
      </div>
    </section>
  );
}

/** The template picked: its own words, by their names (Title, Subtitle…), written as each field is left. */
export function CoverLookPanel({ name, words, onSet }: { name: string; words: readonly { name: string; value: string }[]; onSet: (name: string, value: string) => void }) {
  const t = useT();
  return (
    <section data-cover-look-panel="">
      <Head title={t('plugin.cut.covers.tab_look')} aside={name} />
      {words.length ? (
        <div className="flex flex-col gap-2" data-cover-look-words="">
          {words.map((w) => <LookWord key={w.name} name={w.name} value={w.value} onSet={(v) => onSet(w.name, v)} />)}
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
    <label className="flex flex-col gap-1">
      <span className="text-[11px] text-[var(--text-faint)]">{name}</span>
      <textarea value={draft} rows={draft.length > 18 ? 2 : 1} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== value) onSet(draft); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }} data-cover-word={name}
        className="resize-none rounded-md border border-[var(--border)] bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px] leading-snug text-[var(--text)] outline-none focus:border-[var(--text-muted)]" />
    </label>
  );
}

/** Any other layer picked (a sticker, the subject cut out): its name, and taking it away. */
export function CoverLayerPanel({ title, name, onRemove }: { title: string; name: string; onRemove: () => void }) {
  const t = useT();
  return (
    <section data-cover-layer-panel="">
      <Head title={title} aside={name} />
      <button type="button" onClick={onRemove} data-cover-remove-layer=""
        className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-[var(--bg-field)] text-[12px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--err)]">
        <Trash2 size={13} />{t('plugin.cut.covers.removeLayer')}
      </button>
    </section>
  );
}

/**
 * "Design with AI", at the foot of the right column: a line for the app's chat about this cover (the layer picked, said
 * and taken off with its ×, narrows it to that layer), a few to start from, sent with ↑ or Enter.
 */
export function CoverAiDesign({ picked, suggestions, onSend }: { picked: string | null; suggestions: readonly string[]; onSend: (words: string, layer: string | null) => void }) {
  const t = useT();
  const [words, setWords] = React.useState('');
  const [narrow, setNarrow] = React.useState(true);
  React.useEffect(() => setNarrow(true), [picked]);
  const layer = narrow ? picked : null;
  const send = () => { const w = words.trim(); if (!w) return; onSend(w, layer); setWords(''); };
  return (
    <div data-cover-ai-design="" className="shrink-0 border-t border-[var(--border)] p-3">
      <div className="mb-2 flex min-h-[22px] items-center gap-2">
        <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--text)]"><Sparkles size={13} className="text-[var(--accent)]" />{t('plugin.cut.covers.aiDesign')}</span>
        {layer ? (
          <span className="ml-auto flex min-w-0 items-center gap-1 rounded-[5px] bg-[var(--bg-field)] py-0.5 pl-1.5 pr-0.5 text-[11px] text-[var(--text-muted)]">
            <span className="truncate">{t('plugin.cut.covers.aiPicked').replace('{name}', layer)}</span>
            <button type="button" aria-label={t('plugin.cut.covers.close')} onClick={() => setNarrow(false)} className="flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><X size={11} /></button>
          </span>
        ) : null}
      </div>
      <div className="rounded-lg bg-[var(--bg-field)] ring-1 ring-transparent focus-within:ring-[var(--accent)]">
        <textarea value={words} onChange={(e) => setWords(e.target.value)} rows={2} data-cover-ai-words=""
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
          placeholder={t(layer ? 'plugin.cut.covers.aiDesignLayerHint' : 'plugin.cut.covers.aiDesignHint')}
          className="block w-full resize-none bg-transparent px-2.5 pt-2 text-[12.5px] leading-snug text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]" />
        <div className="flex items-center gap-1 px-1.5 pb-1.5">
          <div className="flex min-w-0 flex-1 flex-wrap gap-1">
            {suggestions.map((s) => (
              <button key={s} type="button" onClick={() => setWords((w) => (w.trim() ? `${w.trim()}${t('plugin.cut.covers.listJoin')}${s}` : s))}
                className="h-6 truncate rounded-[5px] bg-[var(--bg-raised)] px-2 text-[11px] text-[var(--text-muted)] ring-1 ring-[var(--border)] transition hover:text-[var(--text)]">{s}</button>
            ))}
          </div>
          <button type="button" aria-label={t('plugin.cut.covers.aiSend')} disabled={!words.trim()} onClick={send} data-cover-ai-send=""
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--accent)] text-black transition hover:brightness-110 disabled:bg-[var(--bg-pressed)] disabled:text-[var(--text-faint)]">
            <ArrowUp size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
