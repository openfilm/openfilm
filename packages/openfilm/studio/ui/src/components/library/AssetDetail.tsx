/**
 * One of the Community's things, opened on its own (from a pack's page, a maker's page, a search), as Pinterest's and
 * Dribbble's pages of one piece are: a window over the page, the thing large on a dark stage at its left (Stage below),
 * the arrows (and ← →) through the others it was opened
 * among with where it is among them; at its right, what it is and what to do with it: its kind, its name, whose, the
 * way to get it (the Community's unit is the pack: getting it gets its whole pack; got, where it is in the Library),
 * the pack it is in as a card of its own, its details (kind, licence, the credit a film using it gives, its size or
 * length), its tags, and reporting it. Esc, the cross or a press beside the window closes it.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Clapperboard, Flag, Quote, Ruler, Scale, Timer, X } from 'lucide-react';
import { useT, type Language } from '@/i18n';
import { TEXT_COMPONENT, byOpenFilm, libraryBox, makerName, nameOf, pageUrl, posterUrl, type LibraryItem, type LibraryPack } from '@/lib/library';
import { ItemStage } from '../viewer/AssetViewer';
import type { FeatureKind } from '../feature-kinds';
import { KindIcon } from '../feature-kinds';
import { MakerMark } from './CommunityHome';
import { AssetCover, shapeOf } from './CommunityViews';
import { MakerPicture, SideRows } from './WorkPage';
import { ReportButton } from './ReportDialog';
import { packEntry } from '@/lib/community-social';
import { workUrl } from '@/lib/work-links';
import { ShareButton } from '../ShareButton';
import styles from './AssetDetail.module.css';

export function AssetDetail({ items, at, lang, onAt, onClose, packOf, packIn, packCover, onGetPack, onPack, onAuthor, onSeeInLibrary, onUse }: {
  items: readonly LibraryItem[]; at: number; lang: Language; onAt: (at: number) => void; onClose: () => void;
  packOf: (item: LibraryItem) => LibraryPack | undefined; packIn: (pack: LibraryPack) => boolean;
  /** a pack's picture, small */
  packCover: (pack: LibraryPack) => React.ReactNode;
  onGetPack: (pack: LibraryPack) => void; onPack: (pack: LibraryPack) => void;
  onAuthor?: (name: string) => void;
  /** got: where it is in the Library */
  onSeeInLibrary?: (pack: LibraryPack) => void;
  /** opened over a project: its pack used in the film (saved first), the project's Assets opened on it */
  onUse?: (pack: LibraryPack) => void;
}) {
  const t = useT();
  const item = items[Math.min(at, items.length - 1)];
  const step = React.useCallback((by: number) => { if (items.length > 1) onAt((at + by + items.length) % items.length); }, [at, items.length, onAt]);
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); }
      else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); e.stopImmediatePropagation(); step(e.key === 'ArrowLeft' ? -1 : 1); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose, step]);
  const [ground, setGround] = React.useState<Ground>(readGround);
  if (!item) return null;
  const name = nameOf(item.name, lang);
  /* the things it was opened among are of one pack (its page): the strip under it says so */
  const samePack = items.length > 1 && items.every((it) => it.group === item.group);
  const pack = packOf(item);
  const got = pack ? packIn(pack) : false;
  const by = item.by ?? pack?.by;
  const kind = t(`assetDrawer.cat_${item.cat}`);
  const license = item.license ?? pack?.license ?? null;
  /* a length is said for what plays (a sound, music, a video, a template, an effect, a transition, a text's motion), not
     for a sticker or a still picture, whose length is only how long it is put on the timeline at first */
  const plays = item.kind === 'sound' || item.kind === 'group' || item.cat === 'effect' || item.cat === 'transition' || item.kind === 'textmotion'
    || (item.kind === 'file' && item.media !== 'image') || (item.cat === 'text' && item.kind === 'page');
  const length = plays && item.durationMs ? clock(item.durationMs) : null;
  /* its details as every work's page lists them (WorkPage SideRows): an icon, its words, what they mean under them */
  const rows = [
    { key: 'kind', icon: <KindIcon kind={item.cat as FeatureKind} size={16} />, text: kind, note: t('communityAssets.factKind') },
    { key: 'license', icon: Scale, text: license ?? t('assetDrawer.licenseFree'), note: licenseNote(license, t) },
    item.w && item.h ? { key: 'size', icon: Ruler, text: `${item.w} × ${item.h}`, note: t('desktopNavigation.libDimensions') } : null,
    length ? { key: 'length', icon: Timer, text: length, note: t('desktopNavigation.libDuration') } : null,
    item.credit ? { key: 'credit', icon: Quote, text: item.credit, note: t(license === 'CC-BY-4.0' ? 'communityAssets.creditNeeded' : 'communityAssets.creditNote') } : null,
  ];
  /* reported as the pack it is in, what the Community lists (one of OpenFilm's own is not reported from here) */
  const reportOn = pack && pack.by && !byOpenFilm(pack.by) ? packEntry(pack) : null;
  return createPortal(
    <div className={styles.back} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-asset-detail={item.id}>
      <div role="dialog" aria-modal="true" aria-label={name} className={styles.panel}>
        <div className={styles.look}>
          <div className={styles.stage}>
            {items.length > 1 ? <span className={styles.count}>{at + 1} / {items.length}</span> : null}
            {/* a sticker or a text drawn by its page: seen on a dark, a light or no ground (LottieFiles' backgrounds) */}
            {drawnByPage(item) ? (
              <div role="radiogroup" aria-label={t('communityAssets.backdrop')} className={styles.grounds}>
                {GROUNDS.map((g) => (
                  <button key={g} type="button" role="radio" aria-checked={ground === g} title={t(`communityAssets.bg${g[0]!.toUpperCase()}${g.slice(1)}`)} aria-label={t(`communityAssets.bg${g[0]!.toUpperCase()}${g.slice(1)}`)}
                    onClick={() => { setGround(g); keepGround(g); }} data-ground-pick={g}><i data-ground={g} /></button>
                ))}
              </div>
            ) : null}
            <div className={styles.room}><Stage key={item.id} item={item} lang={lang} ground={ground} /></div>
            {items.length > 1 ? <>
              <button type="button" className={`${styles.arrow} ${styles.left}`} aria-label={t('assetDrawer.previous')} onClick={() => step(-1)}><ChevronLeft size={22} aria-hidden /></button>
              <button type="button" className={`${styles.arrow} ${styles.right}`} aria-label={t('assetDrawer.next')} onClick={() => step(1)}><ChevronRight size={22} aria-hidden /></button>
            </> : null}
          </div>
          {items.length > 1 ? <Strip items={items} at={at} lang={lang} onAt={onAt} label={samePack ? t('communityAssets.samePack') : null} /> : null}
        </div>
        <aside className={styles.side}>
          <header className={styles.head}>
            <span className={styles.kind}><KindIcon kind={item.cat as FeatureKind} size={13} />{kind}</span>
            <button type="button" className={styles.close} aria-label={t('works.close')} onClick={onClose}><X size={18} aria-hidden /></button>
          </header>
          <h2 className={styles.title}>{name}</h2>
          {by ? (
            <button type="button" className={styles.maker} disabled={!onAuthor} onClick={() => onAuthor?.(by)}>
              <MakerPicture name={by} size={28} fallback={<MakerMark name={by} size={28} />} /><span>{makerName(by)}</span>
            </button>
          ) : null}
          {pack ? (
            <div className={styles.actions}>
              {onUse ? <button type="button" className={styles.primary} onClick={() => onUse(pack)} data-asset-use=""><Clapperboard size={15} aria-hidden />{t('communityAssets.useInFilm')}</button> : null}
              {got ? (
                <>
                  <span className={styles.got}><Check size={15} aria-hidden />{t('assetDrawer.stateGot')}</span>
                  {onSeeInLibrary ? <button type="button" className={styles.ghost} onClick={() => onSeeInLibrary(pack)}><ArrowUpRight size={14} aria-hidden />{t('desktopNavigation.libSeeInLibrary')}</button> : null}
                </>
              ) : <button type="button" className={onUse ? styles.secondary : styles.primary} onClick={() => onGetPack(pack)} data-asset-get-pack="">{t('assetDrawer.getPack')}</button>}
              {/* its address: its pack's page on openfilm.dev (a thing listed alone is a pack of its own, so the page is its own) */}
              {!pack.retired ? <ShareButton url={workUrl(`pack:${pack.id}`)} title={pack.lone ? name : nameOf(pack.name, lang)} className={styles.shareHere} data="asset" /> : null}
            </div>
          ) : null}
          {pack ? (
            <button type="button" className={styles.pack} onClick={() => onPack(pack)} data-asset-pack={pack.id}>
              <span className={styles.packCover}>{packCover(pack)}</span>
              <span className={styles.packWords}>
                <small>{t('assetDrawer.inPackTitle')}</small>
                <b>{nameOf(pack.name, lang)}</b>
                <span>{t('assetDrawer.countItems').replace('{n}', pack.count.toLocaleString())}</span>
              </span>
              <ChevronRight size={16} aria-hidden className={styles.packGo} />
            </button>
          ) : null}
          <section>
            <h3 className={styles.label}>{t('work.details')}</h3>
            <SideRows rows={rows} />
          </section>
          {item.tags?.length ? (
            <section>
              <h3 className={styles.label}>{t('desktopNavigation.libTags')}</h3>
              <ul className={styles.tags}>{item.tags.slice(0, 16).map((tag) => <li key={tag}>{tag}</li>)}</ul>
            </section>
          ) : null}
          {reportOn ? <ReportButton entry={reportOn} className={styles.report}><Flag size={13} aria-hidden />{t('report.title')}</ReportButton> : null}
        </aside>
      </div>
    </div>,
    document.body,
  );
}

/**
 * The thing as large as the stage lets it be. A sticker whose pack is got is drawn by its own page (its files are here),
 * sharp at any size, on a quiet ground as its preview is, as large as reads well, drawing itself in as it opens; the
 * rest that moves or is a picture fills a 16:9 frame (its preview is a film's picture, drawn on one); a sound, a look
 * (before and after) and a text style as the viewer shows them (components/viewer ItemStage).
 */
function Stage({ item, lang, ground }: { item: LibraryItem; lang: Language; ground: Ground }) {
  const [size, setSize] = React.useState<{ w: number; h: number } | null>(null);
  const [drawn, setDrawn] = React.useState(false);
  const seen = React.useRef<ResizeObserver | null>(null);
  const measure = React.useCallback((el: HTMLDivElement | null) => {
    seen.current?.disconnect();
    if (!el) return;
    const read = () => setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    seen.current = new ResizeObserver(read);
    seen.current.observe(el);
  }, []);
  const own = item.kind === 'sound' || (item.kind === 'file' && item.media === 'audio') || item.kind === 'look' || item.kind === 'textstyle' || item.id === TEXT_COMPONENT;
  if (own) return <ItemStage item={item} lang={lang} />;
  /* a sticker or a text drawn by a page is drawn by that page, sharp and moving, its files fetched as it opens (got or not:
     Studio fetches a Community thing's files when they are asked for), its picture held in its place until then */
  if (drawnByPage(item)) {
    const box = size ? libraryBox({ ...item, fit: 0.6, low: false }, size) ?? { x: 0, y: 0, ...size } : null;
    return (
      <div ref={measure} className={`${styles.frame} ${styles.ground}`} data-asset-stage="live" data-ground={ground}>
        {/* its picture at once, where its page will draw it, until the page has drawn (a second or more the first time) */}
        {drawn || !box ? null : <Waiting item={item} box={box} />}
        {box ? <iframe title={nameOf(item.name, lang)} src={pageUrl(item)} tabIndex={-1} onLoad={() => window.setTimeout(() => setDrawn(true), 120)}
          className={`${styles.live} ${drawn ? styles.drawn : ''}`} style={{ left: box.x, top: box.y, width: box.w, height: box.h }} /> : null}
      </div>
    );
  }
  return <div className={`${styles.frame} ${styles.fill}`} data-asset-stage="preview"><ItemStage item={item} lang={lang} /></div>;
}

/** A length as a clock says it: 0:03, 1:42. */
const clock = (ms: number) => { const sec = Math.max(1, Math.round(ms / 1000)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };

/** What a licence lets one do, in a line: every licence the Community takes lets it be used in any work, sold ones too. */
export function licenseNote(license: string | null | undefined, t: (path: string) => string): string {
  return license === 'CC-BY-4.0' ? t('communityAssets.lic_ccby') : license === 'MIT' ? t('communityAssets.lic_mit') : license === 'OFL-1.1' ? t('communityAssets.lic_ofl') : t('work.licenseNote_assets');
}

/**
 * A sticker's picture while its page loads, where the page will draw it (`box`): its own picture fills the box; a poster
 * of its page (the page in its 16:9 frame, on a dark ground) is cut to the box and drawn so that what is on it lands
 * there, its ground giving way to the stage's (lighten), so nothing jumps or changes shade when the page takes over.
 */
function Waiting({ item, box }: { item: LibraryItem; box: { x: number; y: number; w: number; h: number } }) {
  const at = /\/poster\.jpe?g$/.test(item.poster ?? '') ? libraryBox(item, { w: 1600, h: 900 }) : null;
  const place = { left: box.x, top: box.y, width: box.w, height: box.h };
  if (!at) return <img src={posterUrl(item)} alt="" aria-hidden className={styles.waiting} style={{ ...place, objectFit: 'contain' }} />;
  const w = box.w / (at.w / 1600);
  const h = (w * 9) / 16;
  return (
    <span aria-hidden className={styles.waiting} style={{ ...place, overflow: 'hidden', mixBlendMode: 'lighten' }}>
      <img src={posterUrl(item)} alt="" style={{ position: 'absolute', left: -(at.x / 1600) * w, top: -(at.y / 900) * h, width: w, height: h, maxWidth: 'none' }} />
    </span>
  );
}

/** A sticker or a text a page draws (its own page, live on the stage, its ground the person's to choose). */
const drawnByPage = (item: LibraryItem) => item.kind === 'page' && Boolean(item.src) && (item.cat === 'sticker' || item.cat === 'text');

/** The grounds a sticker is seen on: the stage's dark, a light one, none (a checkerboard), kept on this computer. */
type Ground = 'dark' | 'light' | 'clear';
const GROUNDS: readonly Ground[] = ['dark', 'light', 'clear'];
const GROUND_KEY = 'openfilm.assetGround';
function readGround(): Ground {
  try { const g = localStorage.getItem(GROUND_KEY); return g === 'light' || g === 'clear' ? g : 'dark'; } catch { return 'dark'; }
}
function keepGround(g: Ground) { try { localStorage.setItem(GROUND_KEY, g); } catch { /* not kept: dark next time */ } }

/**
 * The things it was opened among, small in a strip under the stage (Flaticon's and Pinterest's "more of these"): the one
 * shown marked and kept in view, a click shows another. A window of them around the one shown, so a pack of 1,587 draws
 * some thirty.
 */
function Strip({ items, at, lang, onAt, label }: { items: readonly LibraryItem[]; at: number; lang: Language; onAt: (at: number) => void; label: string | null }) {
  const here = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => { here.current?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }, [at]);
  const from = Math.max(0, Math.min(at - 15, items.length - 31));
  const shown = items.slice(from, from + 31);
  return (
    <div className={styles.strip} data-asset-strip="">
      {label ? <small>{label}</small> : null}
      {shown.map((it, i) => {
        const n = from + i;
        const wide = shapeOf(it.cat) !== 'sticker';
        return (
          <button key={it.id} ref={n === at ? here : undefined} type="button" aria-current={n === at} aria-label={nameOf(it.name, lang)} title={nameOf(it.name, lang)}
            className={`${styles.thumb} ${wide ? styles.wide : ''}`} onClick={() => onAt(n)}>
            <AssetCover item={it} lang={lang} frame={wide ? 16 / 9 : 1} />
          </button>
        );
      })}
    </div>
  );
}
