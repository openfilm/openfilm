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
import { ArrowUpRight, BadgeCheck, Check, ChevronLeft, ChevronRight, Flag, Quote, Ruler, Scale, Timer, X } from 'lucide-react';
import { useT, type Language } from '@/i18n';
import { TEXT_COMPONENT, byOpenFilm, libraryBox, makerName, nameOf, pageUrl, type LibraryItem, type LibraryPack } from '@/lib/library';
import { ItemStage } from '../viewer/AssetViewer';
import type { FeatureKind } from '../feature-kinds';
import { KindIcon } from '../feature-kinds';
import { MakerMark } from './CommunityHome';
import { MakerPicture, SideRows } from './WorkPage';
import { ReportButton } from './ReportDialog';
import { packEntry } from '@/lib/community-social';
import styles from './AssetDetail.module.css';

export function AssetDetail({ items, at, lang, onAt, onClose, packOf, packIn, packCover, onGetPack, onPack, onAuthor, onSeeInLibrary }: {
  items: readonly LibraryItem[]; at: number; lang: Language; onAt: (at: number) => void; onClose: () => void;
  packOf: (item: LibraryItem) => LibraryPack | undefined; packIn: (pack: LibraryPack) => boolean;
  /** a pack's picture, small */
  packCover: (pack: LibraryPack) => React.ReactNode;
  onGetPack: (pack: LibraryPack) => void; onPack: (pack: LibraryPack) => void;
  onAuthor?: (name: string) => void;
  /** got: where it is in the Library */
  onSeeInLibrary?: (pack: LibraryPack) => void;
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
  if (!item) return null;
  const name = nameOf(item.name, lang);
  const pack = packOf(item);
  const got = pack ? packIn(pack) : false;
  const by = item.by ?? pack?.by;
  const kind = t(`assetDrawer.cat_${item.cat}`);
  const license = item.license ?? (pack?.license || t('assetDrawer.licenseFree'));
  const seconds = item.durationMs ? Math.round(item.durationMs / 100) / 10 : null;
  /* its details as every work's page lists them (WorkPage SideRows): an icon, its words, what they mean under them */
  const rows = [
    { key: 'kind', icon: <KindIcon kind={item.cat as FeatureKind} size={16} />, text: kind, ...(pack ? { note: t('assetDrawer.inPackTitle') } : {}) },
    { key: 'license', icon: Scale, text: license, note: t('work.licenseNote_assets') },
    item.w && item.h ? { key: 'size', icon: Ruler, text: `${item.w} × ${item.h}`, note: t('desktopNavigation.libDimensions') } : null,
    seconds ? { key: 'length', icon: Timer, text: `${seconds}s`, note: t('desktopNavigation.libDuration') } : null,
    item.credit ? { key: 'credit', icon: Quote, text: item.credit, note: t('assetDrawer.factCredit') } : null,
  ];
  /* reported as the pack it is in, what the Community lists (one of OpenFilm's own is not reported from here) */
  const reportOn = pack && pack.by && !byOpenFilm(pack.by) ? packEntry(pack) : null;
  return createPortal(
    <div className={styles.back} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-asset-detail={item.id}>
      <div role="dialog" aria-modal="true" aria-label={name} className={styles.panel}>
        <div className={styles.stage}>
          {items.length > 1 ? <span className={styles.count}>{at + 1} / {items.length}</span> : null}
          <div className={styles.room}><Stage key={item.id} item={item} lang={lang} live={got} /></div>
          {items.length > 1 ? <>
            <button type="button" className={`${styles.arrow} ${styles.left}`} aria-label={t('assetDrawer.previous')} onClick={() => step(-1)}><ChevronLeft size={22} aria-hidden /></button>
            <button type="button" className={`${styles.arrow} ${styles.right}`} aria-label={t('assetDrawer.next')} onClick={() => step(1)}><ChevronRight size={22} aria-hidden /></button>
          </> : null}
        </div>
        <aside className={styles.side}>
          <header className={styles.head}>
            <span className={styles.kind}><KindIcon kind={item.cat as FeatureKind} size={13} />{kind}</span>
            <button type="button" className={styles.close} aria-label={t('works.close')} onClick={onClose}><X size={18} aria-hidden /></button>
          </header>
          <h2 className={styles.title}>{name}</h2>
          {by ? (
            <button type="button" className={styles.maker} disabled={!onAuthor} onClick={() => onAuthor?.(by)}>
              <MakerPicture name={by} size={28} fallback={<MakerMark name={by} size={28} />} /><span>{makerName(by)}</span>{byOpenFilm(by) ? <BadgeCheck size={14} strokeWidth={2} className={styles.tick} aria-hidden /> : null}
            </button>
          ) : null}
          {pack ? (
            <div className={styles.actions}>
              {got ? (
                <>
                  <span className={styles.got}><Check size={15} aria-hidden />{t('assetDrawer.stateGot')}</span>
                  {onSeeInLibrary ? <button type="button" className={styles.ghost} onClick={() => onSeeInLibrary(pack)}><ArrowUpRight size={14} aria-hidden />{t('desktopNavigation.libSeeInLibrary')}</button> : null}
                </>
              ) : <button type="button" className={styles.primary} onClick={() => onGetPack(pack)} data-asset-get-pack="">{t('assetDrawer.getPack')}</button>}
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
function Stage({ item, lang, live }: { item: LibraryItem; lang: Language; live: boolean }) {
  const [size, setSize] = React.useState<{ w: number; h: number } | null>(null);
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
  if (live && item.cat === 'sticker' && item.kind === 'page' && item.src) {
    const box = size ? libraryBox({ ...item, fit: 0.6, low: false }, size) ?? { x: 0, y: 0, ...size } : null;
    return (
      <div ref={measure} className={`${styles.frame} ${styles.ground}`} data-asset-stage="live">
        {box ? <iframe title={nameOf(item.name, lang)} src={pageUrl(item)} tabIndex={-1} className={styles.live} style={{ left: box.x, top: box.y, width: box.w, height: box.h }} /> : null}
      </div>
    );
  }
  return <div className={`${styles.frame} ${styles.fill}`} data-asset-stage="preview"><ItemStage item={item} lang={lang} /></div>;
}
