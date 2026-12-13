/**
 * The cover design's left side: a rail of what can be put on the cover and a panel of the one picked (as CapCut's).
 * Templates: by the kind of film they suit, None first, each card the look's own picture in the cover's shape; a click
 * puts it on, the words already written kept. Text: a title, a subtitle or body words, then the library's word art (a
 * style picked put on the line of words picked, as the text inspector's) or its text templates. Stickers, found by their
 * words. Word art, text templates and stickers are each shown by the parts their packs name (表情, 箭头, 标题…), a
 * part's first two rows and the way to all of it, as an editor's panels are: one grid of 1,670 stickers, the emoji first,
 * hid the designed ones and found nothing (River, 2026-12-09: "templates, words and stickers are all bugs: fix it all and give more kinds").
 * The picture is changed on the right (cover/CoverInspector) and its moment on the strip.
 */
import React from 'react';
import { Ban, Check, ChevronLeft, ChevronRight, Plus, Search, X } from 'lucide-react';
import { useLanguage, useT } from 'openfilm/studio/react';
import { nameOf, posterUrl, type LibraryItem } from 'openfilm/studio';
import { lookPoster, TextStyleSample, type CoverLook, type CoverLooks } from '@openfilm/film/page';
import { type CoverPictureView } from './CoverAi';
import { Segmented } from '../Segmented';

export type CoverTab = 'look' | 'text' | 'sticker';
export const COVER_TABS: readonly CoverTab[] = ['look', 'text', 'sticker'];
/** A line of words put on the cover from the Text tab: a title, a subtitle, body words. */
export type CoverWords = 'title' | 'subtitle' | 'body';
/** The Text tab's two shelves: word art (a line's look) and text templates (words laid out, a page of their own). */
type TextKind = 'art' | 'templates';
/** A pack of the library as far as its parts go (LibraryIndex's packs): its things' group, its name, its 二级. */
export type ShelfPack = { group: string; name: LibraryItem['name']; cats?: readonly string[]; sections?: ReadonlyArray<{ id: string; name: LibraryItem['name']; items: readonly string[] }> };
export type { CoverPictureView };


export function CoverAdd({ title, caption, tab, onTab, line, onLine, looks, lookNow, stage, working, disabled, textStyles, textTemplates, stickers, packs, restyle, onLook, onNoLook, onWords, onThing }: {
  /** the window's name and the film's, at its top (as the export center's) */
  title: string;
  caption: string;
  tab: CoverTab;
  onTab: (tab: CoverTab) => void;
  /** the templates' kind picked ('' all) */
  line: string;
  onLine: (line: string) => void;
  looks: CoverLooks | null;
  /** the look the cover has now (its id) */
  lookNow: string | null;
  /** the cover's stage: the cards are its shape */
  stage: { w: number; h: number };
  /** what is being done now (a look's id while it is put on): a spinner on its card, nothing else held */
  working: readonly string[];
  /** the cover is not open yet */
  disabled: boolean;
  /** the library's word art, its text templates and its stickers, and the packs they are in (their parts) */
  textStyles: readonly LibraryItem[];
  textTemplates: readonly LibraryItem[];
  stickers: readonly LibraryItem[];
  packs: readonly ShelfPack[];
  /** a line of words is picked: word art clicked is put on it */
  restyle: boolean;
  onLook: (look: CoverLook) => void;
  onNoLook: () => void;
  onWords: (kind: CoverWords) => void;
  onThing: (item: LibraryItem) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const items = looks?.items ?? [];
  /* the kinds that have a look in them */
  const rail = [{ id: '', name: t('plugin.cut.covers.all') }, ...(looks?.categories ?? []).filter((c) => items.some((l) => l.categories?.includes(c.id))).map((c) => ({ id: c.id, name: nameOf(c.name, language) }))];
  const tabName = t(`plugin.cut.covers.tab_${tab}`);
  const [textKind, setTextKind] = React.useState<TextKind>('art');
  /* the part opened whole (its key: the tab's and its own), and the words stickers are looked for by */
  const [opened, setOpened] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const scroller = React.useRef<HTMLDivElement>(null);
  const place = tab === 'text' ? `text:${textKind}` : tab;
  const open = opened?.startsWith(`${place}|`) ? opened.slice(place.length + 1) : null;
  const openShelf = (id: string | null) => { setOpened(id == null ? null : `${place}|${id}`); scroller.current?.scrollTo({ top: 0 }); };
  const shelves = React.useMemo(() => ({
    art: shelvesOf(textStyles, packs, language),
    templates: shelvesOf(textTemplates, packs, language),
    sticker: shelvesOf(stickers, packs, language),
  }), [textStyles, textTemplates, stickers, packs, language]);
  return (
    <div data-cover-add="" className="flex w-[324px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--dialog-side)]">
        <header className="shrink-0 px-5 pb-3 pt-[18px]">
          <h2 className="truncate text-[17px] font-semibold leading-[22px] tracking-[-0.015em] text-[var(--text)]">{title}</h2>
          <p className="mt-[3px] truncate text-[11.5px] leading-[15px] text-[var(--text-faint)]" title={caption}>{caption}</p>
        </header>
        <div className="shrink-0 px-4 pb-1">
          <Segmented<CoverTab> compact label={title} value={tab} onChange={onTab}
            options={COVER_TABS.map((id) => ({ value: id, label: t(`plugin.cut.covers.tab_${id}`), title: t(`plugin.cut.covers.tab_${id}`), data: { 'data-cover-tab-left': id } }))} />
        </div>
        {tab === 'look' && rail.length > 1 ? (
          <nav className="flex shrink-0 flex-wrap gap-1 px-4 pb-2 pt-3" aria-label={tabName}>
            {rail.map((r) => (
              <button key={r.id} type="button" aria-current={line === r.id ? 'true' : undefined} onClick={() => onLine(r.id)} data-cover-rail={r.id}
                className={`h-[26px] whitespace-nowrap rounded-[7px] px-2.5 text-[12.5px] transition-colors ${line === r.id ? 'bg-[var(--bg-pressed)] font-medium text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
                {r.name}
              </button>
            ))}
          </nav>
        ) : tab === 'sticker' ? (
          <div className="shrink-0 px-4 pb-2 pt-3">
            <label className="flex h-8 items-center gap-2 rounded-[8px] bg-[var(--bg-field)] px-2.5 ring-1 ring-[var(--border)] focus-within:ring-[var(--border-strong)]">
              <Search size={13} className="shrink-0 text-[var(--text-faint)]" />
              <input type="search" value={query} onChange={(e) => { setQuery(e.target.value); scroller.current?.scrollTo({ top: 0 }); }} data-cover-sticker-search=""
                placeholder={t('plugin.cut.covers.findSticker')} aria-label={t('plugin.cut.covers.findSticker')}
                onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); } }}
                className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] [&::-webkit-search-cancel-button]:hidden" />
              {query ? (
                <button type="button" onClick={() => setQuery('')} aria-label={t('plugin.cut.covers.findClear')} className="text-[var(--text-faint)] hover:text-[var(--text)]"><X size={13} /></button>
              ) : null}
            </label>
          </div>
        ) : <div className="h-3 shrink-0" />}
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-5 pt-1 [scrollbar-gutter:stable]">
          {tab === 'look' ? (
            <Looks looks={items} line={line} lookNow={lookNow} stage={stage} working={working} disabled={disabled} onLook={onLook} onNoLook={onNoLook} />
          ) : tab === 'text' ? (
            <>
              <div className="mb-5 flex flex-col gap-2">
                {(['title', 'subtitle', 'body'] as const).map((kind) => (
                  <button key={kind} type="button" data-cover-add-text={kind} disabled={disabled} onClick={() => onWords(kind)}
                    className={`group flex w-full items-center justify-between rounded-[10px] bg-[var(--bg-field)] px-4 text-left text-[var(--text)] ring-1 ring-[var(--border)] transition hover:bg-[var(--bg-hover)] hover:ring-[var(--border-strong)] disabled:opacity-50 ${kind === 'title' ? 'h-14 text-[20px] font-black tracking-[-.02em]' : kind === 'subtitle' ? 'h-12 text-[15px] font-bold' : 'h-10 text-[12.5px]'}`}>
                    {t(`plugin.cut.covers.add_${kind}`)}
                    <Plus size={15} className="text-[var(--text-faint)] opacity-0 transition group-hover:opacity-100" />
                  </button>
                ))}
              </div>
              <Segmented<TextKind> compact label={tabName} value={textKind} onChange={(k) => { setTextKind(k); scroller.current?.scrollTo({ top: 0 }); }}
                options={(['art', 'templates'] as const).map((id) => ({ value: id, label: t(`plugin.cut.covers.text_${id}`), title: t(`plugin.cut.covers.text_${id}`), data: { 'data-cover-text-kind': id } }))} />
              {textKind === 'art' && restyle ? <p data-cover-restyle="" className="mt-2.5 text-[11.5px] leading-[15px] text-[var(--accent)]">{t('plugin.cut.covers.restyleSaid')}</p> : null}
              <div className="mt-3">
                <Shelves shelves={shelves[textKind]} open={open} onOpen={openShelf} disabled={disabled} onAdd={onThing} language={language} tile={textKind === 'art' ? 'art' : 'template'} />
              </div>
            </>
          ) : tab === 'sticker' ? (
            <Shelves shelves={shelves.sticker} open={open} onOpen={openShelf} disabled={disabled} onAdd={onThing} language={language} tile="sticker" query={query} />
          ) : null}
        </div>
    </div>
  );
}

function Heading({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-2.5 mt-1 flex items-center justify-between">
      <span className="text-[12px] font-semibold text-[var(--text-muted)]">{children}</span>
      {aside}
    </div>
  );
}

/**
 * The templates: None first, then each look of the kind picked, as its own picture in the cover's shape. Each card is
 * that one picture from the start, as an editor's template cards are: drawn on the cover's own picture, every card
 * came up as the template's picture and was then drawn again over it as the design opened, the whole column flashing
 * (River, 2026-12-09: "opening the cover flashes and refreshes a lot; Jianying's cover does not"). What a template
 * does to the cover shows on the cover itself, a click away.
 */
function Looks({ looks, line, lookNow, stage, working, disabled, onLook, onNoLook }: {
  looks: readonly CoverLook[]; line: string; lookNow: string | null; stage: { w: number; h: number }; working: readonly string[]; disabled: boolean;
  onLook: (look: CoverLook) => void; onNoLook: () => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const shown = line ? looks.filter((l) => l.categories?.includes(line)) : looks;
  /* two a row, a tall cover's three */
  const tall = stage.h > stage.w;
  const card = (on: boolean, body: React.ReactNode) => (
    <span className={`relative block overflow-hidden rounded-[10px] bg-black transition ${on ? 'shadow-[0_0_0_2px_var(--accent),0_6px_18px_rgb(0_0_0/.35)]' : 'shadow-[0_0_0_1px_var(--border)] group-hover:shadow-[0_0_0_1.5px_var(--text-faint),0_6px_18px_rgb(0_0_0/.35)] group-hover:-translate-y-px'}`}
      style={{ aspectRatio: `${stage.w} / ${stage.h}` }}>
      {body}
      {on ? <span className="absolute right-1.5 top-1.5 z-[8] flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent)] text-black"><Check size={12} strokeWidth={3} /></span> : null}
    </span>
  );
  return (
    <div className={`grid gap-x-2.5 gap-y-3.5 ${tall ? 'grid-cols-3' : 'grid-cols-2'}`} data-cover-looks="">
      <button type="button" data-cover-look="" disabled={disabled} onClick={onNoLook} aria-pressed={lookNow == null}
        className="group flex min-w-0 flex-col gap-1.5 text-left disabled:cursor-default">
        {card(lookNow == null, <span className="absolute inset-0 z-[7] flex items-center justify-center bg-[var(--bg-field)] text-[var(--text-faint)]"><Ban size={20} strokeWidth={1.6} /></span>)}
        <span className="truncate text-[12px] text-[var(--text)]">{t('plugin.cut.covers.lookNone')}</span>
      </button>
      {shown.map((look) => {
        const on = lookNow === look.id;
        return (
          <button key={look.id} type="button" data-cover-look={look.id} disabled={disabled} onClick={() => onLook(look)}
            title={look.about} aria-pressed={on} className="group flex min-w-0 flex-col gap-1.5 text-left disabled:cursor-default">
            {card(on, <>
              <img src={lookPoster(look)} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
              {working.includes(look.id) ? <span className="absolute inset-0 z-[7] flex items-center justify-center bg-black/50"><span className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" /></span> : null}
            </>)}
            <span className={`truncate text-[12px] ${on ? 'font-medium text-[var(--accent)]' : 'text-[var(--text)]'}`}>{nameOf(look.name, lang)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A part of the library shown on a tab: its name and its things, in their pack's order. */
type Shelf = { id: string; name: string; items: LibraryItem[] };

/**
 * The things by the parts their packs name (a pack's 二级), the packs whose things move first (designed stickers before
 * the emoji, which are stills), a thing in no part under its pack's name.
 */
function shelvesOf(items: readonly LibraryItem[], packs: readonly ShelfPack[], language: ReturnType<typeof useLanguage>): Shelf[] {
  const groups = new Map<string, LibraryItem[]>();
  for (const item of items) {
    const list = groups.get(item.group) ?? [];
    list.push(item);
    groups.set(item.group, list);
  }
  const moving = (list: readonly LibraryItem[]) => list.some((i) => !i.still);
  const order = [...groups.entries()].sort(([, a], [, b]) => Number(moving(b)) - Number(moving(a)));
  return order.flatMap(([group, list]) => {
    const cat = list[0]?.cat;
    const pack = packs.find((p) => p.group === group && (!p.cats || !cat || p.cats.includes(cat)));
    const byId = new Map(list.map((i) => [i.id, i]));
    const placed = new Set<string>();
    const parts: Shelf[] = (pack?.sections ?? []).flatMap((sec) => {
      const got = sec.items.flatMap((id) => { const i = byId.get(id); return i && !placed.has(id) ? (placed.add(id), [i]) : []; });
      return got.length ? [{ id: `${group}#${sec.id}`, name: nameOf(sec.name, language), items: got }] : [];
    });
    const rest = list.filter((i) => !placed.has(i.id));
    return rest.length ? [...parts, { id: group, name: pack ? nameOf(pack.name, language) : group, items: rest }] : parts;
  });
}

/** How many of a part show before it is opened whole: two rows. */
const FIRST: Record<Tile, number> = { art: 6, template: 4, sticker: 8 };
type Tile = 'art' | 'template' | 'sticker';

/**
 * The tab's parts, each its first two rows under its name and All to open the rest; one opened, all of it under a way
 * back; words looked for, every thing they find (its name in any language, or its tags).
 */
function Shelves({ shelves, open, onOpen, disabled, onAdd, language, tile, query = '' }: {
  shelves: readonly Shelf[]; open: string | null; onOpen: (id: string | null) => void; disabled: boolean; onAdd: (item: LibraryItem) => void;
  language: ReturnType<typeof useLanguage>; tile: Tile; query?: string;
}) {
  const t = useT();
  const q = query.trim().toLowerCase();
  if (!shelves.length) return <Empty>{t('plugin.cut.covers.nothing')}</Empty>;
  if (q) {
    const seen = new Set<string>();
    const found = shelves.flatMap((s) => s.items).filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return Object.values(item.name).some((n) => n?.toLowerCase().includes(q)) || item.tags?.some((tag) => tag.toLowerCase().includes(q));
    });
    return found.length ? <Things items={found} disabled={disabled} onAdd={onAdd} language={language} tile={tile} />
      : <Empty>{t('plugin.cut.covers.findNothing').replace('{q}', query.trim())}</Empty>;
  }
  const whole = open ? shelves.find((s) => s.id === open) : null;
  if (whole) {
    return (
      <>
        <button type="button" onClick={() => onOpen(null)} data-cover-shelf-back=""
          className="-ml-1 mb-2.5 flex h-7 items-center gap-1 rounded-[7px] pl-0.5 pr-2 text-[12.5px] font-semibold text-[var(--text)] hover:bg-[var(--bg-hover)]">
          <ChevronLeft size={15} className="text-[var(--text-muted)]" />{whole.name}
          <span className="ml-1 font-normal text-[var(--text-faint)]">{whole.items.length}</span>
        </button>
        <Things items={whole.items} disabled={disabled} onAdd={onAdd} language={language} tile={tile} />
      </>
    );
  }
  const first = FIRST[tile];
  return (
    <div className="flex flex-col gap-5">
      {shelves.map((s) => (
        <section key={s.id} data-cover-shelf={s.id}>
          <Heading aside={s.items.length > first ? (
            <button type="button" onClick={() => onOpen(s.id)} data-cover-shelf-all={s.id}
              className="-mr-1 flex h-6 items-center gap-0.5 rounded-[6px] pl-1.5 pr-0.5 text-[11.5px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
              {t('plugin.cut.covers.shelfAll').replace('{n}', String(s.items.length))}<ChevronRight size={13} />
            </button>
          ) : null}>{s.name}</Heading>
          <Things items={s.items.slice(0, first)} disabled={disabled} onAdd={onAdd} language={language} tile={tile} />
        </section>
      ))}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-8 text-center text-[12px] text-[var(--text-faint)]"><Ban size={16} className="mx-auto mb-1.5" />{children}</p>;
}

/** Word art, text templates or stickers of the library, a click putting one on the cover. */
function Things({ items, disabled, onAdd, language, tile }: {
  items: readonly LibraryItem[]; disabled: boolean; onAdd: (item: LibraryItem) => void; language: ReturnType<typeof useLanguage>; tile: Tile;
}) {
  return (
    <div className={`grid gap-2 ${tile === 'sticker' ? 'grid-cols-4' : tile === 'art' ? 'grid-cols-3' : 'grid-cols-2'}`}>
      {items.map((item) => {
        const name = nameOf(item.name, language);
        return (
          <button key={item.id} type="button" disabled={disabled} onClick={() => onAdd(item)} title={name} data-cover-thing={item.id}
            className="group flex min-w-0 flex-col gap-1 text-left disabled:opacity-50">
            <span className={`relative block w-full overflow-hidden rounded-[9px] ring-1 ring-[var(--border)] transition group-hover:ring-[1.5px] group-hover:ring-[var(--accent)] ${tile === 'template' ? 'aspect-[16/10] bg-[#16171a]' : 'aspect-square bg-[var(--bg-field)]'}`}>
              {item.kind === 'textstyle'
                /* a words' style is drawn as the Library draws it: its words in it on a dark card */
                ? <TextStyleSample vars={item.vars} lang={language} />
                : <img src={posterUrl(item)} alt="" loading="lazy" draggable={false} className={`absolute inset-0 h-full w-full ${item.still ? 'object-contain p-2' : 'object-cover'}`} />}
              <span className="absolute right-1 top-1 hidden h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white group-hover:flex"><Plus size={12} /></span>
            </span>
            {tile === 'sticker' ? null : <span className="truncate px-0.5 text-[11px] leading-[14px] text-[var(--text-muted)]">{name}</span>}
          </button>
        );
      })}
    </div>
  );
}
