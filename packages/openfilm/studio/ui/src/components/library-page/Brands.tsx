/**
 * 品牌: what all of one's films, or a client's, have in common, on one board: the logo, the colors, the fonts, and what
 * is drawn from them, the opening, the ending, the mark in a corner, the captions, the name strap; with the voice that
 * reads them and the music under them. One of the brands is worn by every new film an agent makes. A press on a thing
 * opens what it can be; a press on a color copies it.
 */
import * as React from 'react';
import { ArrowDown, ArrowUp, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { brandInks, contrast, familyOf } from '../../../../../src/brand-pages.mjs';
import { useLanguage, useT } from '@/i18n';
import { fontBy, fontName, useInstalledFonts } from '@/lib/installed-fonts';
import { useBrands, type Brand, type BrandPart, type Letters } from '@/lib/library-brands';
import { setPicked } from '@/lib/library-picked';
import { useLibraryWall } from '@/lib/library-wall';
import { PLAIN } from '@/lib/plain-picture';
import { studioHost } from '@/lib/host';
import { useFileDialog } from '../chat-home/HeldFiles';
import { ContextMenu } from '../ContextMenu';
import { changeBrand, dropBrand, giveBrand, renameBrand } from './brand-acts';
import { BrandCard, Seat } from './BrandCard';
import { InksWindow, MarkWindow, PartWindow } from './BrandEdit';
import { BrandInfo } from './BrandInfo';
import { PICTURES } from './BrandNew';
import { FontPick, weightWords } from './BrandPick';
import { BrandFilm, BrandStage } from './BrandStage';
import { queryCell, useDesk } from './desk';
import { stillOf } from './FileCell';
import { Frame, Section } from './Frame';
import { newBrand } from './new-brand';
import { photosOf } from './own-photos';
import page from './page.module.css';
import { useSeenOn } from './seen-on';
import { useSaid } from './subject-acts';
import { copyColour } from './subject-colours';
import { useNotTwice, useReadyBrand, useReadyBrands } from './subject-ready';
import { kindWord } from '@/i18n/subject-pages';
import { useSubjectView } from './subject-view';
import { useColumn } from './column-here';
import { useSubjectChips } from './subject-chips';
import { showSide, useSide, useSides } from './subject-list';
import { Beginning, CardView } from './Subjects';
import sheet from './subjects.module.css';
import { brandThing, type Thing } from './things';
import { fillIn } from './words';

const NONE: readonly Thing[] = [];
/* the one looked at last, for as long as the window is open */
let last = '';

export function BrandsPage({ at }: { at: string }) {
  const t = useT();
  const brands = useBrands();
  const query = queryCell.use().trim().toLocaleLowerCase();
  const title = t('libraryKinds.brand');
  if (!brands) return <Frame at="brand:" title={title} order={NONE}>{null}</Frame>;
  return <Desk list={brands.list} at={at} query={query} title={title} />;
}

/** One's own as cards, and on the other side the Community's (Subjects), beside a film on one page; one of them opened. */
function Desk({ list, at, query, title }: { list: readonly Brand[]; at: string; query: string; title: string }) {
  const t = useT();
  const lang = useLanguage();
  const { words } = useSaid();
  const desk = useDesk();
  const { size, order } = useSubjectView();
  const column = useColumn();
  const sides = useSides('brand');
  const kinds = useSubjectChips();
  const side = useSide('brand', list.length);
  const picker = useFileDialog(([logo]) => { if (logo) newBrand({ logo }); });
  const madeUp = useReadyBrands();
  const wide = Boolean(desk.tools);
  const whole = Boolean(query) || !wide;
  const own = whole || side === 'mine', ready = whole || side === '';
  const sorted = React.useCallback((all: readonly Brand[]) => { const of = all.filter((brand) => `${brand.name} ${brand.line ?? ''}`.toLocaleLowerCase().includes(query)); return order === 'name' ? of.sort((a, b) => a.name.localeCompare(b.name, lang, { numeric: true })) : of.sort((a, b) => b.created - a.created); }, [query, order, lang]);
  const mine = React.useMemo(() => (own ? sorted(list) : []), [own, sorted, list]);
  const once = useNotTwice(list, side);
  const some = !whole && own && !list.length;
  const others = React.useMemo(() => (ready || some ? sorted(madeUp).filter((one) => !whole || once(one)) : []), [whole, ready, some, sorted, madeUp, once]);
  const things = React.useMemo(() => [...mine, ...others].map(brandThing), [mine, others]);
  const given = useReadyBrand(at);
  const brand = query ? undefined : given ?? list.find(({ id }) => id === at);
  /* back from it one is on the side it is of */
  const sideOfIt = brand && (brand.ready ? '' : 'mine');
  React.useEffect(() => { if (sideOfIt !== undefined) showSide('brand', sideOfIt); }, [sideOfIt]);
  if (brand) {
    if (!brand.ready) last = brand.id;
    const among = brand.ready ? sorted(madeUp) : sorted(list);
    const place = among.findIndex(({ id }) => id === brand.id);
    const step = (by: number, label: string, icon: React.ReactNode) => { const next = among[place + by]; return <button type="button" className={page.icon} aria-label={label} title={label} disabled={!next} onClick={() => next && desk.go({ kind: 'brand', at: next.id })}>{icon}</button>; };
    const named = column.open;
    const back = () => { desk.back(); const thing = brandThing(brand); setPicked({ anchor: thing.key, list: [thing] }); };
    return (
      <Frame at={`brand:${brand.id}`} title={brand.name} back={{ label: t('libraryPage.back'), ...(named ? { listed: true } : { words: title }), onBack: back }} order={NONE}
        tools={named ? undefined : !wide ? brand.ready ? undefined : <Tools brand={brand} /> : <><span style={{ flex: 1 }} />{step(-1, words('before'), <ArrowUp size={16} strokeWidth={1.7} />)}{step(1, words('after'), <ArrowDown size={16} strokeWidth={1.7} />)}</>}>
        <BrandSheet key={brand.id} brand={brand} />
        {/* beside a film there is no column of its own for what is known of it */}
        {wide ? null : <div className={sheet.under}><BrandInfo brand={brand} opened /></div>}
      </Frame>
    );
  }
  const grid = (of: readonly Brand[]) => <div className={sheet.grid} data-of="brand" style={{ '--size': wide ? size : 0.62 } as React.CSSProperties}>{of.map((one) => <BrandCard key={one.id} thing={brandThing(one)} />)}</div>;
  return (
    <Frame at={`brand::${side}`} title={title} order={things} {...(wide ? { listed: true, chips: query ? undefined : sides, chip: side, onChip: (id: string) => showSide('brand', id === 'mine' ? 'mine' : ''), tools: <CardView /> } : { chips: kinds.chips, chip: 'brand', onChip: kinds.onChip })}>
      {query && !things.length ? <p className={sheet.none}>{words('none', { q: query })}</p> : <div data-role-kind="brand">
        {!list.length && !query ? <Beginning art="brand" title={kindWord(lang, 'empty', 'brand')} says={words('say_brand')}>
          <button type="button" className={`${page.button} ${page.full}`} data-library-brand-add="" onClick={() => newBrand()}>{kindWord(lang, 'create', 'brand')}</button>
          <button type="button" className={`${page.button} ${page.soft}`} data-library-brand-logo="" onClick={() => picker.open({ accept: PICTURES, many: false })}>{t('libraryPage.brandFromMark')}</button>
          {picker.input}
        </Beginning> : null}
        {whole && mine.length && others.length ? <Section name={t('homeTools.mine')} /> : null}
        {mine.length ? grid(mine) : null}
        {others.length ? <>{whole || own ? <div data-library-community=""><Section name={words('standing')} /></div> : null}{grid(others)}</> : null}
      </div>}
    </Frame>
  );
}

/** Beside a film: its name, and away with it; what one does with it there is in the bar at its foot. */
function Tools({ brand }: { brand: Brand }) {
  const t = useT();
  const desk = useDesk();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  return <>
    <button ref={trigger} type="button" className={page.icon} aria-label={t('libraryKinds.more')} title={t('libraryKinds.more')} aria-haspopup="menu" aria-expanded={Boolean(at)} data-library-brand-more=""
      onClick={() => { const box = trigger.current!.getBoundingClientRect(); setAt(at ? null : { x: box.right, y: box.bottom + 6 }); }}><MoreHorizontal size={16} strokeWidth={1.8} /></button>
    {at ? <ContextMenu x={at.x} y={at.y} align="end" trigger={trigger} onClose={() => setAt(null)} items={[
      { id: 'rename', icon: <Pencil size={14} />, label: t('libraryPage.rename'), onSelect: () => renameBrand(brand, trigger.current?.closest('[data-film-library]') ?? null) },
      { id: 'line', separator: true },
      { id: 'drop', icon: <Trash2 size={14} />, danger: true, label: fillIn(t('libraryPage.brandDrop'), { name: brand.name }), onSelect: () => void dropBrand(desk, brand) },
    ]} /> : null}
  </>;
}

type Open = BrandPart | 'mark' | 'inks' | 'title' | 'text';
/** The pictures its parts are shown over: one's own, each another; with none, the film's own picture. */
function useGrounds(): (i: number) => string {
  const { files } = useLibraryWall();
  const seen = useSeenOn();
  const own = React.useMemo(() => photosOf(files, 5, ['image', 'video']).map((file) => stillOf(file, 960)), [files]);
  return (i) => (own.length ? own[i % own.length]! : seen ?? PLAIN);
}

/** All there is of it on one sheet: the logo on what it is well seen on, on white and on black; its colors; its letters; and how each part of a film looks in it. */
function BrandSheet({ brand }: { brand: Brand }) {
  const t = useT();
  const { words } = useSaid();
  const [open, setAt] = React.useState<Open | null>(null);
  /* one that is ready-made is only looked at */
  const fixed = Boolean(brand.ready);
  const setOpen = (next: Open | null) => { if (!fixed) setAt(next); };
  const ground = useGrounds();
  const close = () => setOpen(null);
  const change = (next: Parameters<typeof changeBrand>[1]) => void changeBrand(brand, next);
  const parts: readonly [BrandPart, string][] = [['opening', ground(0)], ['ending', ground(1)], ['corner', ground(2)], ['captions', ground(3)], ['strap', ground(4)]];
  const part = parts.find(([one]) => one === open);
  return (
    <div className={sheet.sheet} data-of="brand" data-library-brand={brand.id} data-ready={fixed || undefined}>
      <Marks brand={brand} onOpen={() => setOpen('mark')} />
      <section data-brand-tile="inks"><h5 className={sheet.tooled}>{words('colours')}{brand.inks.length && !fixed ? <button type="button" data-library-brand-inks-edit="" onClick={() => setOpen('inks')}>{t('libraryPage.brandEdit')}</button> : null}</h5>
        {brand.inks.length ? <div className={sheet.inks} data-tall="">{brand.inks.map(({ hex, name }) => (
          <button key={hex} type="button" title={words('copyIt', { hex: hex.toUpperCase() })} data-dark={contrast('#ffffff', hex) >= 3.4 || undefined} style={{ background: hex }} onClick={() => void copyColour(hex)}>{name ? <b>{name}</b> : null}<span>{hex.toUpperCase()}</span></button>
        ))}</div> : <button type="button" className={sheet.gap} data-small="" onClick={() => setOpen('inks')}><Plus size={18} strokeWidth={1.6} aria-label={t('libraryPage.brandInksAdd')} /></button>}
      </section>
      <section data-brand-tile="letters"><h5>{words('letters')}</h5><div className={sheet.type}>
        <button type="button" data-brand-letters="title" onClick={() => setOpen('title')}><span style={{ fontFamily: familyOf(brand.title), fontWeight: brand.title?.weight ?? 700, fontSize: 34 }}>{brand.name}</span><small><Named label={t('libraryPage.brandTitle')} letters={brand.title} /></small></button>
        <button type="button" data-brand-letters="text" onClick={() => setOpen('text')}><span style={{ fontFamily: familyOf(brand.text), fontWeight: brand.text?.weight ?? 400, fontSize: 19 }}>{textOf(brand, t)}</span><small><Named label={t('libraryPage.brandText')} letters={brand.text} /></small></button>
      </div></section>
      <section><h5>{words('inFilms')}</h5><div className={sheet.uses}>{parts.map(([one, on]) => <Part key={one} brand={brand} part={one} on={on} onOpen={() => setOpen(one)} />)}</div></section>
      {part ? <PartWindow brand={brand} part={part[0]} on={part[1]} onClose={close} /> : null}
      {open === 'mark' && brand.mark ? <MarkWindow brand={brand} onClose={close} /> : null}
      {open === 'inks' ? <InksWindow brand={brand} onClose={close} /> : null}
      {open === 'title' ? <FontPick title={t('libraryPage.brandTitlePick')} sample={brand.name} now={brand.title} usual={700} onClose={close} onChoose={(title) => change({ title })} /> : null}
      {open === 'text' ? <FontPick title={t('libraryPage.brandTextPick')} sample={textOf(brand, t)} now={brand.text} usual={400} onClose={close} onChoose={(text) => change({ text })} /> : null}
    </div>
  );
}

/** Its logo, three times: on the ground it goes best on, on white, and on its own darkest. Without one its name stands for it, and is pressed to give it one. */
function Marks({ brand, onOpen }: { brand: Brand; onOpen: () => void }) {
  const t = useT();
  const { words } = useSaid();
  const picker = useFileDialog(([file]) => { if (file) void giveBrand(brand, 'mark', studioHost?.folders?.pathOf(file) ?? ''); });
  const inks = brandInks(brand);
  /* its own darkest, or black where that is what the first one stands on */
  const dark = brand.inks.map(({ hex }) => hex).find((hex) => hex !== inks.seat && contrast('#ffffff', hex) >= 9) ?? '#111113';
  const press = () => (brand.ready ? undefined : brand.mark ? onOpen() : picker.open({ accept: PICTURES, many: false }));
  const says = brand.mark ? words('mark') : t('libraryPage.brandMarkAdd');
  return (
    <div className={sheet.marks} data-brand-tile="mark">
      <button type="button" aria-label={says} title={brand.mark || brand.ready ? undefined : says} onClick={press}><Seat brand={brand} high={56} name={46} /></button>
      <div>
        <button type="button" tabIndex={-1} data-edge="" aria-hidden="true" onClick={press}><Seat brand={brand} high={56} ground="#ffffff" /></button>
        <button type="button" tabIndex={-1} aria-hidden="true" onClick={press}><Seat brand={brand} high={56} ground={dark} /></button>
      </div>
      {picker.input}
    </div>
  );
}
/** What its text font is shown in: its own line, else what captions are tried in. */
const textOf = (brand: Brand, t: (key: string) => string): string => brand.line?.split('\n')[0] || t('libraryPage.captionSample');

/** 标题 · 宋体 粗; and when it is not to be had here, that. */
function Named({ label, letters }: { label: string; letters: Letters | undefined }) {
  const t = useT();
  const lang = useLanguage();
  const fonts = useInstalledFonts();
  if (!letters) return <>{label} · {t('libraryPage.brandFontNone')}</>;
  const font = fonts ? fontBy(fonts, letters.family) : undefined;
  return <>{label} · {font ? fontName(font, lang) : letters.family} {weightWords(letters.weight, t)}{fonts && !font ? <> · <i>{t('libraryPage.brandFontAway')}</i></> : null}</>;
}

function Part({ brand, part, on, onOpen }: { brand: Brand; part: BrandPart; on: string; onOpen: () => void }) {
  const t = useT();
  const [over, setOver] = React.useState(false);
  const film = part === 'opening' || part === 'ending' ? brand.films?.[part] : undefined;
  return (
    <figure data-brand-tile={part}>
      <button type="button" aria-label={t(`libraryPage.brand_${part}`)} onClick={onOpen} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
        {film ? <BrandFilm brand={brand} file={film} plays={over} /> : <BrandStage brand={brand} part={part} on={on} plays={over} near />}
      </button>
      <figcaption>{t(`libraryPage.brand_${part}`)}</figcaption>
    </figure>
  );
}

/** A file of this computer dropped on the page: on the logo another logo, on the opening or the ending one's own; a picture elsewhere is a new brand's logo. */
export function dropOnBrands({ path, video }: { path: string; video: boolean }, at: string, target: Element, brands: readonly Brand[], onNew: () => void): void {
  const brand = brands.find(({ id }) => id === at) ?? brands.find(({ id }) => id === last) ?? brands[0];
  const tile = target.closest<HTMLElement>('[data-brand-tile]')?.dataset.brandTile;
  if (brand && tile === 'mark' && !video) void giveBrand(brand, 'mark', path);
  else if (brand && video && (tile === 'opening' || tile === 'ending')) void giveBrand(brand, tile, path);
  else if (!video) onNew();
}
