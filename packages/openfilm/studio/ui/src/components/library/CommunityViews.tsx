/**
 * How the Community (components/PluginsWindow, library/PluginsPane) shows each kind of thing, each as what it is: a
 * workbench as a card with its mark large; a skill as a card with its cover (PluginsPane StoreCard);
 * a connector as a line; templates, effects, transitions and looks as moving pictures; stickers as a sheet of
 * stickers; text styles in words; sounds and music as a list to listen to. And Mine's own: the person's workbenches as
 * tiles they put in order by dragging (the order of the top right's switch and its keys), and what an agent brings of
 * its own folded into one line until opened. A page's parts share one header (Shelf, as library/Store StoreSection).
 */
import * as React from 'react';
import { backgroundCss } from '@/lib/profile-backgrounds';
import { Check, ChevronDown, ChevronRight, type LucideIcon } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { KindIcon, type FeatureKind } from '../feature-kinds';
import type { Plugin } from '@/lib/plugins';
import { libraryBox, libraryUrl, makerName, nameOf, posterUrl, previewUrl, templatePreviewUrl, TEXT_COMPONENT, type LibraryItem } from '@/lib/library';
import { AppIcon } from '../AppIcon';
import { WorkbenchMark } from '../WorkbenchMark';
import { PLAIN } from '@/lib/plain-picture';
import { usePart } from '@/studio/parts';

type Lang = ReturnType<typeof useLanguage>;

/** A small word beside a title: Beta, Coming soon. */
export const Badge = ({ children }: { children: React.ReactNode }) => (
  /* `data-badge`: a work page's title sets its badges apart from its name (WorkPage.module.css) */
  <span data-badge="" className="shrink-0 rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-[var(--text-muted)]">{children}</span>
);

/** What opens a page on a click and on Enter, its own controls left to themselves. */
export const opener = (onOpen?: () => void) => (onOpen ? {
  role: 'button' as const, tabIndex: 0, onClick: onOpen,
  onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(); },
} : {});
/** A control inside a card: a press there is its own. */
export const Own = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => (
  <span className={className} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>{children}</span>
);

/** Get, as an app store has it: a pill with the word, its accent on a quiet fill; a spinner while it works. */
export function AddButton({ label, text, onClick, busy = false, disabled = false }: { label: string; text?: string; onClick: () => void; busy?: boolean; disabled?: boolean }) {
  const t = useT();
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled || busy} onClick={onClick} data-get-button=""
      className="inline-flex h-7 min-w-[64px] items-center justify-center rounded-full bg-[var(--bg-pressed)] px-3.5 text-[13px] font-semibold text-[var(--accent)] transition hover:brightness-125 active:scale-[0.97] disabled:opacity-50">
      {busy ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : text ?? t('assetDrawer.get')}
    </button>
  );
}

/** In already, as a list's row says it: the word, quiet (Added, On). */
export const InMark = ({ label }: { label: string }) => (
  <span title={label} data-state-mark="" className="inline-flex h-7 min-w-[64px] items-center justify-center gap-1 rounded-full bg-[var(--bg-field)] px-3 text-[12.5px] font-medium text-[var(--text-muted)]"><Check size={13} aria-hidden />{label}</span>
);

/** One of the person's workbenches, as Mine's tile shows it. */
export interface BenchTileItem {
  plugin: Plugin; title: string; summary: string; badges?: React.ReactNode;
  /** its key in the top right's menu (⌥1…), when it is there */
  keyHint?: string | undefined;
  control: React.ReactNode; onOpen: () => void;
}

/**
 * The person's workbenches as tiles, in their order: dragged to another place (or moved with ⌥ and an arrow), the
 * order is kept (`onOrder`), and the top right's menu and its keys follow it. One turned off is shown faint.
 */
export function BenchGrid({ items, onOrder }: { items: readonly BenchTileItem[]; onOrder: (ids: string[]) => void }) {
  const t = useT();
  const ids = items.map((it) => it.plugin.id);
  const [dragging, setDragging] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<string[] | null>(null);
  const shown = preview ?? ids;
  const byId = new Map(items.map((it) => [it.plugin.id, it]));
  const move = (from: string, to: number) => {
    const next = shown.filter((id) => id !== from);
    next.splice(Math.max(0, Math.min(next.length, to)), 0, from);
    return next;
  };
  const done = () => {
    if (preview && preview.join('\n') !== ids.join('\n')) onOrder(preview);
    setDragging(null);
    setPreview(null);
  };
  return (
    <div className={GROUP} data-bench-grid="">
      {shown.map((id, i) => {
        const it = byId.get(id);
        if (!it) return null;
        const on = it.plugin.on;
        return (
          <div key={id} {...opener(it.onOpen)} draggable data-bench-tile={id} aria-roledescription={t('assetDrawer.benchSortable')}
            onDragStart={(e) => { setDragging(id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); }}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dragging !== id) setPreview(move(dragging, shown.indexOf(id)));
            }}
            onDrop={(e) => { e.preventDefault(); done(); }}
            onDragEnd={done}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.target === e.currentTarget) { it.onOpen(); return; }
              if (!e.altKey || e.target !== e.currentTarget) return;
              const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0;
              if (!step) return;
              e.preventDefault();
              const at = shown.indexOf(id);
              if (at + step < 0 || at + step >= shown.length) return;
              onOrder(move(id, at + step));
              requestAnimationFrame(() => (document.querySelector(`[data-bench-tile="${CSS.escape(id)}"]`) as HTMLElement | null)?.focus());
            }}
            className={`${GROUP_ROW} ${dragging === id ? 'bg-[var(--bg-hover)] opacity-70' : ''}`}>
            <span className={`shrink-0 ${on ? '' : 'opacity-45 grayscale-[.6]'}`}><WorkbenchMark plugin={it.plugin} size={36} /></span>
            <RowText first={i === 0} title={it.title} badges={it.badges} summary={it.summary} dim={!on}
              end={it.keyHint && on ? <kbd className="shrink-0 rounded-[5px] bg-[var(--bg-pressed)] px-1.5 py-0.5 font-sans text-[11px] tabular-nums text-[var(--text-muted)]">{it.keyHint}</kbd> : null}
              control={it.control} />
          </div>
        );
      })}
    </div>
  );
}

/** A group of rows, as Settings has them: rounded, on the field's grey, rows apart by hairlines. */
export const GROUP = 'overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--bg-field)]';
const GROUP_ROW = 'group flex min-h-[64px] min-w-0 cursor-pointer items-center gap-3.5 pl-4 outline-none transition-colors hover:bg-[var(--bg-hover)] focus-visible:shadow-[inset_0_0_0_1.5px_var(--accent)]';

/** A row's words and its control: its hairline over it (not the first's), from where the words start, as Settings draws it. */
function RowText({ first, title, badges, summary, dim, end, control }: {
  first: boolean; title: string; badges?: React.ReactNode; summary?: string; dim?: boolean; end?: React.ReactNode; control?: React.ReactNode;
}) {
  return (
    <div data-row-text="" className={`flex min-w-0 flex-1 items-center gap-3 self-stretch py-3 pr-4 ${first ? '' : 'border-t border-[var(--border)]'}`}>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`truncate text-[14px] font-semibold tracking-[-0.01em] ${dim ? 'text-[var(--text-muted)]' : 'text-[var(--text)]'}`}>{title}</span>
          {badges}
        </div>
        {summary ? <p className="mt-0.5 truncate text-[12.5px] text-[var(--text-muted)]">{summary}</p> : null}
      </div>
      {end}
      {control ? <Own className="flex shrink-0 items-center">{control}</Own> : null}
    </div>
  );
}

/** One row of a group: its icon, its name, a line about it, its control; a click opens its page. */
export interface GroupItem { key: string; icon: React.ReactNode; title: string; badges?: React.ReactNode; summary?: string; control?: React.ReactNode; onOpen?: () => void; dim?: boolean }

/** Rows in a group, as Settings lists things (Mine's skills, what can be updated). */
export function GroupList({ items }: { items: readonly GroupItem[] }) {
  return (
    <div className={GROUP} data-group-list="">
      {items.map((it, i) => (
        <div key={it.key} {...opener(it.onOpen)} data-store-card={it.title} className={GROUP_ROW}>
          <span className={`shrink-0 ${it.dim ? 'opacity-45 grayscale-[.6]' : ''}`}>{it.icon}</span>
          <RowText first={i === 0} title={it.title} badges={it.badges} summary={it.summary} dim={it.dim} control={it.control} />
        </div>
      ))}
    </div>
  );
}

/**
 * What an agent brings of its own (its skills, its connectors), folded into one line until opened: its name, how many
 * there are and how many are let in.
 */
export function FoldedGroup({ icon: Icon, title, count, footnote, children }: {
  icon: LucideIcon; title: React.ReactNode; count: string; footnote?: string; children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <section className={`mt-3 ${GROUP}`} data-folded-group="">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition hover:bg-[var(--bg-hover)] focus-visible:shadow-[inset_0_0_0_1.5px_var(--accent)]">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-[var(--bg-pressed)] text-[var(--text-muted)]"><Icon size={17} aria-hidden /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14.5px] text-[var(--text)]">{title}</span>
          <span className="block truncate text-[12.5px] text-[var(--text-faint)]">{count}</span>
        </span>
        {open ? <ChevronDown size={16} className="shrink-0 text-[var(--text-faint)]" /> : <ChevronRight size={16} className="shrink-0 text-[var(--text-faint)]" />}
      </button>
      {open ? (
        <div className="border-t border-[var(--border)] px-4 pb-3 pt-1">
          {children}
          {footnote ? <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--text-faint)]">{footnote}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

/** How the library's things of a kind are laid out: moving pictures, a sheet of stickers, words, or a list to hear. */
export type AssetShape = 'video' | 'sticker' | 'words' | 'sound';
export const shapeOf = (cat: string): AssetShape => (cat === 'sticker' ? 'sticker' : cat === 'text' ? 'words' : cat === 'sound' || cat === 'music' ? 'sound' : 'video');
export const ASSET_GRID: Record<Exclude<AssetShape, 'sound'>, string> = {
  video: 'grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-3 gap-y-4',
  sticker: 'grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-x-2 gap-y-3',
  words: 'grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-3 gap-y-4',
};

/** A frame's width for its height, as a kind's things are drawn: a sticker square, words 2:1, a moving picture 16:9. */
export const frameOf = (shape: AssetShape): number => (shape === 'sticker' || shape === 'sound' ? 1 : shape === 'words' ? 2 : 16 / 9);

/**
 * How a page's poster is drawn in a frame `frame` wide for its height, so that what is on it fills most of the frame. A
 * page (a sticker, a text template) is drawn in the middle of a 16:9 frame at `fit` of its height (near its foot when
 * `low`), as Studio places it (lib/library libraryBox), so its poster is mostly the empty frame around a small thing:
 * drawn as it is, a tile showed a dark picture with a speck in it. Null: the poster is the thing itself (a sticker's own
 * picture, a pack's emoji), or it is not a page's.
 */
export function framedPoster(item: LibraryItem, frame: number): React.CSSProperties | null {
  if (item.kind !== 'page' || !item.w || !item.h || !/\/poster\.jpe?g$/.test(item.poster ?? '')) return null;
  const box = libraryBox(item, { w: 1600, h: 900 });
  if (!box) return null;
  const bw = box.w / 1600, bh = box.h / 900, cy = (box.y + box.h / 2) / 900;
  /* the poster's width in the frame's widths: what is on it at most 78% as wide and 66% as tall as the frame, the poster
     still covering the whole frame */
  const scale = Math.max(1, 16 / 9 / frame, Math.min(0.78 / bw, (0.66 * 16) / (9 * bh * frame)));
  const height = scale * (9 / 16) * frame;
  const top = Math.min(0, Math.max(1 - height, 0.5 - cy * height));
  return { position: 'absolute', maxWidth: 'none', width: `${scale * 100}%`, height: `${height * 100}%`, left: `${(0.5 - scale / 2) * 100}%`, top: `${top * 100}%` };
}

/** A pack's own picture, or one of its things', filling its frame as the Community's cards draw one (Picture). */
export function CoverPicture({ src, cat }: { src: string; cat: string }) {
  return <Picture key={src} src={src} cat={cat} />;
}

/** Four of a pack's stickers as a sheet, as an icon site's packs are shown: each whole, on the field's grey. */
export function StickerSheet({ items, lang }: { items: readonly LibraryItem[]; lang: Lang }) {
  return (
    <div aria-hidden className="absolute inset-0 grid grid-cols-2 grid-rows-2 gap-px bg-[var(--border)]" data-sticker-sheet="">
      {items.slice(0, 4).map((it) => <span key={it.id} className="relative overflow-hidden bg-[var(--bg-field)]"><AssetCover item={it} lang={lang} frame={1} /></span>)}
    </div>
  );
}

/**
 * A pack's things at the head of its page, each as its kind is seen and whole in its frame: four moving pictures, texts or
 * covers in 16:9 frames (a frame the page's 16:9 stage cuts in four, so nothing of them is cut off), a sheet of twelve
 * stickers; its All under them, to its things. In place of a large first picture cut to a near square (titles cut, a
 * 320 px preview blown up) and four small ones.
 */
export function PackSheet({ items, shape, lang, all, onAll }: { items: readonly LibraryItem[]; shape: AssetShape; lang: Lang; all: string; onAll: () => void }) {
  const stickers = shape === 'sticker';
  const shown = items.slice(0, stickers ? 12 : 4);
  return (
    <div className={`absolute inset-0 grid gap-1.5 p-1.5 ${stickers ? 'grid-cols-4 grid-rows-3' : 'grid-cols-2 grid-rows-2'}`} data-pack-sheet={shape}>
      {shown.map((it) => (
        <div key={it.id} className="relative min-h-0 min-w-0 overflow-hidden rounded-[12px] bg-[var(--bg-field)]">
          <AssetCover item={it} lang={lang} frame={stickers ? 4 / 3 : 16 / 9} />
        </div>
      ))}
      <button type="button" onClick={onAll} data-pack-sheet-all=""
        className="absolute bottom-4 right-4 z-[2] inline-flex h-8 items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,#0c0c0e_70%,transparent)] px-3 text-[12.5px] font-semibold text-white backdrop-blur-[10px] hover:bg-[color-mix(in_srgb,#0c0c0e_86%,transparent)]">
        {all}<ChevronRight size={14} aria-hidden />
      </button>
    </div>
  );
}

/**
 * A picture filling its frame, as the Community's cards draw one: a quiet shimmer until it is here, then fading in; one
 * that cannot be had shows its kind's mark (never the browser's broken picture). `style`: drawn where it says, not filling.
 */
function Picture({ src, cat, className = 'object-cover', style, idle }: { src: string; cat: string; className?: string; style?: React.CSSProperties | null; idle?: string | undefined }) {
  const [state, setState] = React.useState<'loading' | 'here' | 'failed'>('loading');
  if (state === 'failed') return <KindCover cat={cat} />;
  return (
    <>
      {state === 'loading' ? <span aria-hidden data-picture-loading="" className="absolute inset-0 animate-pulse bg-[color-mix(in_srgb,var(--text)_6%,var(--bg-field))]" /> : null}
      <img src={src} alt="" loading="lazy" decoding="async" draggable={false} data-sticker-idle={idle} onLoad={() => setState('here')} onError={() => setState('failed')}
        className={`absolute ${style ? '' : `inset-0 h-full w-full ${className}`} transition-opacity duration-300 ${state === 'here' ? 'opacity-100' : 'opacity-0'}`} style={style ?? undefined} />
    </>
  );
}

/**
 * One of the library's things as its card in the library draws it: a look on its sample picture, a text style in words
 * of the app's language, a sticker whole, a piece of music by its cover (a sound, or music with none, by a waveform of
 * its own), a page by its poster drawn large in `frame` (framedPoster), the rest by its poster.
 */
export function AssetCover({ item, lang, frame, live = false }: { item: LibraryItem; lang: Lang; /** the frame it fills, its width for its height */ frame?: number; /** pointed at: a text animation plays its motion */ live?: boolean }) {
  const TextStyleSample = usePart('library.textSample');
  if (item.kind === 'sound' || (item.kind === 'file' && item.media === 'audio')) {
    return item.cover ? <Picture key={item.cover} src={libraryUrl(item.cover)} cat={item.cat} /> : <SoundCover cat={item.cat === 'music' ? 'music' : 'sound'} seed={item.id} />;
  }
  if (item.kind === 'look') {
    const src = item.sample ? libraryUrl(item.sample) : PLAIN;
    return <Picture key={src} src={src} cat={item.cat} style={item.filter ? { inset: 0, width: '100%', height: '100%', objectFit: 'cover', filter: item.filter } : null} />;
  }
  if (item.kind === 'textstyle' || item.id === TEXT_COMPONENT) return TextStyleSample ? <TextStyleSample lang={lang} vars={item.vars} {...(item.id === TEXT_COMPONENT ? { words: nameOf(item.name, lang) } : {})} /> : null;
  /* a text animation: the words drawn as the text sample draws them (not its poster, the same words in each, blurred at
     320 px), its motion played on them while pointed at */
  if (item.kind === 'textmotion' && TextStyleSample) return <TextStyleSample lang={lang} {...(item.vars ? { moving: item.vars } : {})} playing={live} />;
  const src = posterUrl(item);
  const framed = frame ? framedPoster(item, frame) : null;
  return <Picture key={src} src={src} cat={item.cat} idle={item.idle} style={framed} className={item.cat === 'sticker' ? 'object-contain p-3' : 'object-cover'} />;
}

/** A picture for what has none: its mark on a default app tile (components/AppIcon), on the field's grey. */
export function GradientCover({ Icon }: { hue?: number; Icon: LucideIcon }) {
  return (
    <div aria-hidden className="absolute inset-0 flex items-center justify-center bg-[var(--bg-field)]">
      <AppIcon kind="skill" mark={Icon} size={56} />
    </div>
  );
}

/**
 * The moving picture of a thing that moves, else none: a template's example, a video, an effect's or a transition's
 * preview, and a text's or a sticker's drawn by a page (its motion is what tells one from another: a text animation's
 * poster is the same words for each).
 */
export const movingOf = (item: LibraryItem): string | null => (item.kind === 'file' ? (item.media === 'video' ? libraryUrl(item.id) : null) : item.kind === 'group' ? templatePreviewUrl(item)
  : item.cat === 'effect' || item.cat === 'transition' ? previewUrl(item)
    : (item.cat === 'text' && item.kind === 'page') || (item.cat === 'sticker' && item.kind === 'page' && !item.still && /\/poster\.jpe?g$/.test(item.poster ?? '')) ? previewUrl(item) : null);

/**
 * One of the library's things in a grid: its picture (moving while pointed at, when it moves; a filter, the picture as it
 * was beside it with the filter on), its name and, when someone sent it, whose, or the pack it is from; a tick at its
 * corner once its pack is saved (it is in the person's Library). A click opens its page.
 */
export function AssetTile({ item, lang, onOpen, maker = true, from, saved = false }: {
  item: LibraryItem; lang: Lang; onOpen: () => void;
  /** its maker's name under it (not on its pack's own page) */
  maker?: boolean;
  /** the pack it is from, under its name (a kind's page, where its things come from several) */
  from?: string | undefined;
  /** its pack is saved: in the person's Library */
  saved?: boolean;
}) {
  const t = useT();
  const [near, setNear] = React.useState(false);
  const [still, setStill] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const shape = shapeOf(item.cat);
  const frame = frameOf(shape);
  /* what moves plays while it is pointed at or focused, as stock sites and CapCut's panels preview one. Not every one in
     view at once: those videos held the connections the posters waited on, and a page of tiles stayed grey */
  const moving = near && !still ? movingOf(item) : null;
  const framed = moving ? framedPoster(item, frame) : null;
  const name = nameOf(item.name, lang);
  const away = () => { setNear(false); setPlaying(false); };
  return (
    <div {...opener(onOpen)} data-store-card={name} className="group min-w-0 cursor-pointer outline-none"
      onMouseEnter={() => setNear(true)} onMouseLeave={away} onFocus={() => setNear(true)} onBlur={away}>
      <div className={`relative overflow-hidden rounded-[14px] bg-[var(--bg-field)] ring-1 ring-[var(--border)] transition duration-200 group-hover:-translate-y-0.5 group-hover:shadow-[0_10px_28px_rgba(0,0,0,0.28)] group-hover:ring-[var(--border-strong)] group-focus-visible:ring-[var(--accent)] ${shape === 'sticker' ? 'aspect-square' : shape === 'words' ? 'aspect-[2/1]' : 'aspect-video'}`}>
        <AssetCover item={item} lang={lang} frame={frame} live={near} />
        {moving ? <video key={moving} src={moving} autoPlay muted loop playsInline onPlaying={() => setPlaying(true)} onError={() => setStill(true)}
          className={`absolute ${framed ? '' : 'inset-0 h-full w-full object-cover'} transition-opacity duration-200 ${playing ? 'opacity-100' : 'opacity-0'}`} style={framed ?? undefined} /> : null}
        {/* a filter pointed at: its picture as it was on the left half, the filter on the right, each said */}
        {near && item.kind === 'look' && item.sample && item.filter ? (
          <span aria-hidden data-look-compare="" className="pointer-events-none absolute inset-0">
            <img src={libraryUrl(item.sample)} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" style={{ clipPath: 'inset(0 50% 0 0)' }} />
            <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-white/85 shadow-[0_0_6px_rgba(0,0,0,0.5)]" />
            <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/55 px-1.5 py-px text-[10.5px] font-medium text-white">{t('assetDrawer.lookBefore')}</span>
          </span>
        ) : null}
        {saved ? <span title={t('assetDrawer.stateGot')} data-tile-saved="" className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-black/55 text-white backdrop-blur-[6px]"><Check size={11} strokeWidth={3} aria-hidden /></span> : null}
      </div>
      <div className={`mt-1.5 truncate text-[13px] text-[var(--text)] ${shape === 'sticker' ? 'text-center text-[12px]' : ''}`}>{name}</div>
      {from && shape !== 'sticker' ? <div className="truncate text-[11.5px] text-[var(--text-faint)]">{from}</div>
        : maker && item.by && shape !== 'sticker' ? <div className="flex items-center gap-1 truncate text-[11.5px] text-[var(--text-faint)]">{makerName(item.by)}</div> : null}
    </div>
  );
}

/**
 * A pack among a kind's things: its picture in the kind's shape (square for sounds, music and stickers), its name and
 * how many it holds, whose when someone sent it; its star and its Add on the picture while pointed at.
 */
export function PackTile({ cover, cat, name, count, by, here, newer = false, onOpen, onAdd }: {
  cover: React.ReactNode; cat: string; name: string; count: string; by?: string | undefined; here: boolean;
  /** got, and the Community has a newer version */
  newer?: boolean;
  onOpen: () => void; onAdd: () => void;
}) {
  const t = useT();
  const square = shapeOf(cat) === 'sound' || shapeOf(cat) === 'sticker';
  /* music as an album: its record behind the sleeve, sliding out under the pointer */
  const album = cat === 'music';
  const sleeve = (
    <div className={`relative overflow-hidden rounded-[14px] bg-[var(--bg-field)] shadow-[0_6px_18px_rgba(0,0,0,0.28)] transition duration-200 group-hover:brightness-110 group-focus-visible:ring-2 group-focus-visible:ring-[var(--accent)] ${album ? 'aspect-square h-full' : square ? 'aspect-square' : 'aspect-video'}`}>
      {cover}
      {newer ? <span className="absolute left-2 top-2 rounded-full bg-[var(--text)] px-2 py-0.5 text-[11px] font-semibold text-[var(--dialog-main)]">{t('assetDrawer.packNewer')}</span> : null}
    </div>
  );
  return (
    <div {...opener(onOpen)} data-store-card={name} className="group min-w-0 cursor-pointer outline-none">
      {album ? (
        <div className="relative aspect-[1.18/1]">
          <span aria-hidden className="absolute bottom-[5%] left-[22%] top-[5%] aspect-square rounded-full shadow-[0_6px_18px_rgba(0,0,0,0.4)] transition-transform duration-500 ease-out group-hover:translate-x-[6%] group-hover:rotate-[40deg]"
            style={{ background: 'radial-gradient(circle, #f2f2ee 0 13%, #0b0b0b 13.5% 15%, transparent 15.5%), repeating-radial-gradient(circle, #151515 0 2px, #1d1d1d 2px 3px), #111' }} />
          <div className="relative h-full">{sleeve}</div>
        </div>
      ) : sleeve}
      {/* its name, whose and how many it holds; Get, or said got */}
      <div className="mt-2.5 flex min-w-0 items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold tracking-[-0.01em] text-[var(--text)]">{name}</div>
          <div className="truncate text-[12px] text-[var(--text-faint)]">{[by, count].filter(Boolean).join(' · ')}</div>
        </div>
        <Own className="shrink-0">{here ? <InMark label={t('assetDrawer.stateGot')} /> : <AddButton label={t('assetDrawer.getNamed').replace('{name}', name)} onClick={onAdd} />}</Own>
      </div>
    </div>
  );
}

/** Packs in a grid: albums of music wide enough for their record, sounds and stickers square. */
export const packGrid = (cat: string) => (cat === 'music' ? 'grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-x-5 gap-y-6'
  : shapeOf(cat) === 'sound' || shapeOf(cat) === 'sticker' ? 'grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-4 gap-y-6' : ASSET_GRID.video);

/** A pack's picture when it has none: its kind's mark on a quiet field, in black and white. */
export function KindCover({ cat, seed }: { cat: string; /** a pack's id: sounds and music drawn as its own (SoundCover) */ seed?: string }) {
  if (seed && (cat === 'music' || cat === 'sound')) return <SoundCover cat={cat} seed={seed} />;
  return (
    <div aria-hidden className="absolute inset-0 grid place-items-center text-white/80"
      style={{ background: 'radial-gradient(120% 90% at 30% 20%, #2a2a2a 0%, #141414 55%, #0c0c0c 100%), #111' }}>
      <span className="absolute inset-0 opacity-[0.07]" style={{ backgroundImage: 'repeating-linear-gradient(135deg, #fff 0 1px, transparent 1px 9px)' }} />
      <span className="relative"><KindIcon kind={cat as FeatureKind} size={30} /></span>
    </div>
  );
}

/* the calm backgrounds a pack of sounds is drawn on */
const SOUND_BACKGROUNDS = ['mesh-violet', 'mesh-ocean', 'mesh-rose', 'mesh-sunset', 'mesh-aurora', 'aurora-aurora', 'aurora-violet', 'bokeh-violet', 'bokeh-ocean'] as const;

/** A pack of sounds or music with no picture: a background of its own (by its id) and a waveform across it, its kind's mark at its corner. */
function SoundCover({ cat, seed }: { cat: string; seed: string }) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const at = (h >>> 0) % SOUND_BACKGROUNDS.length;
  const ph = ((h >>> 8) % 628) / 100;
  const bars = Array.from({ length: 56 }, (_, i) => {
    const x = i / 55;
    const env = Math.sin(Math.PI * x) ** 0.6;
    const v = 0.25 + 0.75 * Math.abs(Math.sin(x * 9 + ph) * 0.6 + Math.sin(x * 23 + ph * 2) * 0.3 + Math.sin(x * 51 + ph * 3) * 0.1);
    const height = Math.max(6, 120 * env * v);
    return <rect key={i} x={60 + i * 6.45} y={135 - height / 2} width={3.4} height={height} rx={1.7} />;
  });
  return (
    <div aria-hidden className="absolute inset-0" style={backgroundCss(SOUND_BACKGROUNDS[at]!)}>
      <svg viewBox="0 0 480 270" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full"><g fill="#fff" opacity=".82">{bars}</g></svg>
      <span className="absolute left-3 top-3 grid h-7 w-7 place-items-center rounded-full bg-black/35 text-white backdrop-blur"><KindIcon kind={cat as FeatureKind} size={15} /></span>
    </div>
  );
}

/**
 * A part of a page, as a store page's (library/Store StoreSection): its name, a word under it, and what it holds; `all`:
 * the place showing all of it, a See all at its right.
 */
export function Shelf({ title, note, all, children }: { title: string; note?: string | undefined; all?: () => void; children: React.ReactNode }) {
  const t = useT();
  return (
    <section className="mb-12" data-community-shelf={title}>
      <header className="mb-4 flex items-end gap-4">
        <div className="min-w-0 flex-1">
          <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--text)]">{title}</h3>
          {note ? <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-faint)]">{note}</p> : null}
        </div>
        {all ? (
          <button type="button" onClick={all} className="group flex shrink-0 items-center gap-0.5 pb-0.5 text-[13px] font-medium text-[var(--text-muted)] transition hover:text-[var(--text)]">
            {t('assetDrawer.seeAll')}<ChevronRight size={14} className="transition group-hover:translate-x-0.5" aria-hidden />
          </button>
        ) : null}
      </header>
      {children}
    </section>
  );
}
