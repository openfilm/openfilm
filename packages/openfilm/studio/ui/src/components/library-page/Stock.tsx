/**
 * 免费素材: photos and clips anyone may use in a film, of the open collections and the free sites, looked through as one.
 * The page opens on some chosen by hand (lib/stock-chosen), there at once; a subject goes on from them into what the
 * sites have now, and so does whatever is typed. Nothing is downloaded until it is used, and whose it is and under
 * what is kept with it from then on (stock-take, studio/server/stock.mjs).
 */
import * as React from 'react';
import { Check, Image, LoaderCircle, Maximize2, Star, Video } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { connectService } from '@/studio';
import { useIsPicked } from '@/lib/library-picked';
import type { Asked } from '@/lib/library-search';
import { siteName, useStock, useStockSites, type Stock, type StockAsk, type StockKind } from '@/lib/library-stock';
import { useLibraryWall } from '@/lib/library-wall';
import { shapeOf } from '@/lib/wall-layout';
import type { Chosen } from '@/lib/stock-chosen';
import { cell } from './cell';
import { queryCell, useDesk, useStarred } from './desk';
import { BodyContext } from './body';
import { Blank, Frame } from './Frame';
import page from './page.module.css';
import { partCell, showPart } from './parted';
import { comingCell } from './stock-take';
import { stockThing, type ThingOf } from './things';
import { useWait } from './wait';
import { Waiting } from './Waiting';
import { Wall, type WallPart } from './Wall';
import css from './wall.module.css';
import { clock, fillIn, spaced } from './words';

/** Photos, clips; none: both. For as long as the window is open. */
const kindCell = cell<StockKind | ''>('');

/**
 * The subjects films are made of, as people look for them: what is asked of the sites that search in English, and which
 * have it. The last is films alone, of the two that keep old ones; the Internet Archive has whole ones, and nothing for
 * the others.
 */
const SUBJECTS: readonly { id: string; english: string | Readonly<Record<string, string>>; kind?: StockKind; only?: readonly string[]; without?: readonly string[] }[] = [
  { id: 'city', english: 'city skyline', without: ['internet-archive'] },
  { id: 'nature', english: 'mountains lake', without: ['internet-archive', 'nasa'] },
  { id: 'sea', english: 'ocean waves', without: ['internet-archive', 'nasa'] },
  { id: 'sky', english: 'sunset clouds', without: ['internet-archive'] },
  { id: 'space', english: 'nebula', without: ['internet-archive'] },
  { id: 'fire', english: 'fire flames', without: ['internet-archive', 'nasa'] },
  { id: 'texture', english: 'texture background', without: ['internet-archive', 'nasa'] },
  { id: 'past', kind: 'video', english: { 'wikimedia-commons': 'Lumière film', 'internet-archive': 'amateur film' }, only: ['wikimedia-commons', 'internet-archive'] },
];
/** How many rows of each are on the page as it opens. */
const ROWS = 2;
const stockShape = ({ stock }: ThingOf<'stock'>): number => shapeOf(stock.w, stock.h, stock.service === 'internet-archive' ? 4 / 3 : 16 / 9);

/** Those chosen by hand, by subject, once they are read. */
let chosen: Chosen | null = null;
function useChosen(): Chosen | null {
  const lang = useLanguage();
  const [now, set] = React.useState(chosen?.language === lang ? chosen : null);
  React.useEffect(() => {
    let here = true;
    void import('@/lib/stock-chosen').then(({ chosenIn }) => { chosen = chosenIn(lang); if (here) set(chosen); });
    return () => { here = false; };
  }, [lang]);
  return now;
}
/** What is typed, once one has stopped typing: every asking goes out to several sites. */
function useSettled(words: string): string {
  const [settled, settle] = React.useState(words);
  React.useEffect(() => {
    if (!words) { settle(''); return undefined; }
    const timer = setTimeout(() => settle(words), 600);
    return () => clearTimeout(timer);
  }, [words]);
  return words ? settled : '';
}

type Tile = ThingOf<'stock'>;
const draw = (thing: Tile, width: number) => <StockCell thing={thing} width={width} />;

export function StockPage({ asked }: { asked: Asked }) {
  const t = useT();
  const desk = useDesk();
  const lang = useLanguage();
  const sites = useStockSites();
  const picks = useChosen();
  /* which of them are in one's library already */
  useLibraryWall();
  const pressed = kindCell.use();
  const typing = asked.words.join(' ');
  const typed = useSettled(typing);
  const part = partCell.use().stock ?? '';
  const subject = typing ? undefined : SUBJECTS.find((one) => one.id === part);
  /* clips or photos typed among the words are the same as pressed */
  const kind = subject?.kind ?? (asked.conditions.includes('video') ? 'video' : asked.conditions.includes('photo') ? 'image' : pressed);
  const ask: StockAsk | null = typed ? { words: typed, kind } : subject ? { words: t(`libraryPage.stock_${subject.id}`), english: subject.english, kind, only: subject.only, without: subject.without } : null;
  const look = useStock(ask, lang);
  /* none of them could be reached: asked again by itself once the computer is back on the net */
  const { failed, again } = look;
  React.useEffect(() => {
    if (!failed) return undefined;
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [failed, again]);

  const parts = React.useMemo<WallPart<Tile>[]>(() => {
    const ofKind = (list: readonly Stock[]) => list.filter((one) => !kind || one.kind === kind).map(stockThing);
    if (typing) return [{ id: 'found', things: look.finds.map(stockThing) }];
    if (subject) {
      const first = ofKind(picks?.of[subject.id] ?? []);
      const had = new Set(first.map((thing) => thing.key));
      return [{ id: subject.id, things: [...first, ...look.finds.map(stockThing).filter((thing) => !had.has(thing.key))] }];
    }
    return SUBJECTS.flatMap((one) => {
      const things = ofKind(picks?.of[one.id] ?? []);
      return things.length ? [{ id: one.id, name: t(`libraryPage.stock_${one.id}`), things, rows: ROWS, onMore: () => showPart('stock', one.id) }] : [];
    });
  }, [typing, subject, picks, kind, look.finds, t]);
  const order = React.useMemo(() => parts.flatMap((one) => one.things), [parts]);
  /* asked for, and not one to show yet */
  const waits = Boolean(typing) && (typed !== typing || look.busy) && !look.finds.length;
  const looking = Boolean(ask) && (look.busy || look.more);
  const only = (id: StockKind, Icon: typeof Image) => (
    <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} aria-pressed={kind === id} data-stock-kind={id} onClick={() => kindCell.set(pressed === id ? '' : id)}><Icon size={14} strokeWidth={1.8} />{t(`libraryPage.kind_${id}`)}</button>
  );
  return (
    <Frame at={`stock:${typing ? `find:${typed}` : part}:${kind}`} title={typing ? fillIn(t('libraryPage.quoted'), { words: typing }) : t('libraryKinds.stock')} say={t(typing ? 'libraryPage.stockFound' : 'libraryPage.stockSay')}
      back={typing ? { label: t('libraryKinds.stock'), onBack: () => queryCell.set('') } : { label: t('libraryKinds.files'), onBack: () => desk.go({ kind: 'files', at: '' }) }} order={order}
      chips={typing ? undefined : [{ id: '', label: t('libraryPage.everything') }, ...SUBJECTS.map((one) => ({ id: one.id, label: t(`libraryPage.stock_${one.id}`) }))]} chip={part} onChip={(id) => showPart('stock', id)}
      tools={subject?.kind ? null : <>{only('image', Image)}{only('video', Video)}</>}>
      {waits ? <Waiting now /> : order.length ? <>
        <Wall parts={parts} shape={stockShape} draw={draw} open={looking} />
        {ask ? <More look={look} /> : null}
        {looking ? null : <From sites={sites} />}
      </> : !ask ? null : look.busy ? <Waiting now /> : look.failed
        ? <Blank title={t('libraryPage.stockAway')} actions={<button type="button" className={`${page.button} ${page.soft}`} onClick={look.again}>{t('libraryPage.tryAgain')}</button>}>{t('libraryPage.stockAwayNote')}</Blank>
        : <Blank title={fillIn(t('libraryPage.notFound'), { words: typing || t(`libraryPage.stock_${part || 'city'}`) })} actions={<Connect sites={sites} />}>{t(lang === 'en' ? 'libraryPage.stockOther' : 'libraryPage.stockEnglish')}</Blank>}
    </Frame>
  );
}

/** Stands after the last one: near it, the sites are asked for their next page. */
function More({ look }: { look: { busy: boolean; more: boolean; next: () => void; finds: readonly Stock[] } }) {
  const t = useT();
  const body = React.useContext(BodyContext);
  const mark = React.useRef<HTMLDivElement>(null);
  const { busy, more, next, finds } = look;
  React.useEffect(() => {
    const el = mark.current;
    if (!el || busy || !more) return undefined;
    const watch = new IntersectionObserver(([seen]) => { if (seen?.isIntersecting) next(); }, { root: body.current, rootMargin: '0px 0px 1200px' });
    watch.observe(el);
    return () => watch.disconnect();
  }, [busy, more, next, body, finds.length]);
  return <div ref={mark} className={css.more}>{busy ? <><LoaderCircle size={14} strokeWidth={1.8} />{t('libraryPage.stockMore')}</> : null}</div>;
}

/** The sites asked, and those that could be with a key of one's own, which is free. */
function From({ sites }: { sites: ReturnType<typeof useStockSites> }) {
  const t = useT();
  const lang = useLanguage();
  if (!sites) return null;
  return <p className={page.foot}><span>{spaced(fillIn(t('libraryPage.stockFrom'), { sites: joined(sites.filter((site) => site.ready).map((site) => siteName(site, lang)), t) }), lang)}</span><Connect sites={sites} /></p>;
}
const joined = (names: readonly string[], t: (key: string) => string): string => (names.length < 2 ? names.join('') : fillIn(t('libraryPage.and'), { first: names.slice(0, -1).join(t('libraryPage.comma')), last: names.at(-1)! }));
function Connect({ sites }: { sites: ReturnType<typeof useStockSites> }) {
  const t = useT();
  const lang = useLanguage();
  const away = sites?.filter((site) => !site.ready && site.keysUrl) ?? [];
  if (!away.length) return null;
  return <button type="button" className={`${page.button} ${page.soft} ${page.small}`} data-stock-connect="" onClick={() => connectService(away[0]!.id)}>{spaced(fillIn(t('libraryPage.stockConnect'), { sites: joined(away.map((site) => siteName(site, lang)), t) }), lang)}</button>;
}

/** The colours of a picture that is on its way, run into each other: twelve of them, drawn as large as the picture. */
function Tint({ colours }: { colours: string }) {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  React.useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const bytes = atob(colours);
    const picture = context.createImageData(4, 3);
    for (let i = 0; i < 12; i += 1) {
      const colour = (bytes.charCodeAt(i * 2) << 8) | bytes.charCodeAt(i * 2 + 1);
      picture.data.set([((colour >> 11) * 255) / 31, (((colour >> 5) & 63) * 255) / 63, ((colour & 31) * 255) / 31, 255], i * 4);
    }
    context.putImageData(picture, 0, 0);
  }, [colours]);
  return <canvas ref={canvas} width={4} height={3} aria-hidden />;
}

const StockCell = React.memo(function StockCell({ thing, width }: { thing: Tile; width: number }) {
  const t = useT();
  const lang = useLanguage();
  const { chat } = useDesk();
  const { stock } = thing;
  const sites = useStockSites();
  const picked = useIsPicked(thing.key);
  const starred = useStarred(thing);
  const coming = comingCell.use().has(stock.uid);
  const [over, setOver] = React.useState(false);
  const [gone, setGone] = React.useState(false);
  const [here, setHere] = React.useState(false);
  const rests = useWait(over && Boolean(stock.preview), 250);
  const starWords = t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star');
  return (
    <div className={`${css.cell} ${chat ? css.chat : css.studio}`} style={{ width }} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable aria-pressed={picked} aria-label={thing.name}
      onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      <div className={css.in}>
        {stock.tint && !gone ? <Tint colours={stock.tint} /> : null}
        {gone ? null : <img src={stock.thumb} alt="" draggable={false} decoding="async" referrerPolicy="no-referrer" data-waits={here ? undefined : ''} onLoad={() => setHere(true)} onError={() => setGone(true)} />}
        {rests ? <video src={stock.preview} muted autoPlay loop playsInline /> : null}
        {gone ? null : <span className={css.shade} />}
        <span className={`${css.name} ${gone ? css.said : ''}`}><b>{thing.name}</b><small>{siteName(sites?.find((site) => site.id === stock.service), lang)}</small></span>
        {stock.kind === 'video' ? <span className={css.length}>{stock.durationMs ? clock(stock.durationMs) : <Video size={14} strokeWidth={1.8} />}</span> : null}
        {coming ? <span className={css.coming} role="status" aria-label={t('libraryPage.stockComing')}><LoaderCircle size={20} strokeWidth={1.8} /></span> : null}
      </div>
      {chat ? <span className={css.tick}><Check size={14} strokeWidth={2.6} /></span> : null}
      {starred && !(chat && picked) ? <span className={css.starred}><Star size={14} fill="currentColor" strokeWidth={0} /></span> : null}
      <span className={css.acts}>
        <button type="button" className={css.act} data-act="star" data-starred={starred || undefined} aria-label={starWords} title={starWords} tabIndex={-1}><Star size={14} fill={starred ? 'currentColor' : 'none'} strokeWidth={starred ? 0 : 1.8} /></button>
        <button type="button" className={css.act} data-act="enlarge" aria-label={t('libraryPage.enlarge')} title={t('libraryPage.enlarge')} tabIndex={-1}><Maximize2 size={13} strokeWidth={1.9} /></button>
      </span>
    </div>
  );
});

/** What is said of one under its name: where it is from, how large, how long. */
export function stockLine(stock: Stock, sites: ReturnType<typeof useStockSites>, lang: Parameters<typeof siteName>[1]): string {
  return [siteName(sites?.find((site) => site.id === stock.service), lang), stock.w && stock.h ? `${stock.w} × ${stock.h}` : '', stock.durationMs ? clock(stock.durationMs) : ''].filter(Boolean).join(' · ');
}
