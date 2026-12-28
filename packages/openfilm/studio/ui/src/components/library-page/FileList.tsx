/** One's own files as a list, for whoever goes by names and sizes: only the rows in sight are drawn. */
import * as React from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useIsPicked } from '@/lib/library-picked';
import { useTarget } from './desk';
import { Sheet, Small, WaveOf } from './FileCell';
import { BodyContext } from './body';
import { useLaidOut } from './boxed';
import { NameField, useNaming } from './naming';
import { revealCell } from './reveal';
import css from './wall.module.css';
import { useSpaceText } from '@/i18n/library-files';
import { setFileView, useFileView, type FileSort } from './view';
import { bytes, clock, listed } from './words';
import type { ThingOf } from './things';

const ROW = 44;
const AHEAD = 12;

export function FileList({ things }: { things: readonly ThingOf<'file'>[] }) {
  const t = useT();
  const words = useSpaceText();
  const { sort } = useFileView();
  const lang = useLanguage();
  const date = React.useMemo(() => new Intl.DateTimeFormat(lang, { year: 'numeric', month: '2-digit', day: '2-digit' }), [lang]);
  const body = React.useContext(BodyContext);
  const holder = React.useRef<HTMLDivElement>(null);
  const [seen, setSeen] = React.useState<readonly [number, number]>([0, 40]);
  React.useLayoutEffect(() => {
    const scroller = body.current;
    const el = holder.current;
    if (!scroller || !el) return undefined;
    const look = () => {
      const above = scroller.getBoundingClientRect().top - el.getBoundingClientRect().top;
      const from = Math.max(0, Math.floor(above / ROW) - AHEAD);
      const to = Math.ceil((above + scroller.clientHeight) / ROW) + AHEAD;
      setSeen((was) => (was[0] === from && was[1] === to ? was : [from, to]));
    };
    look();
    scroller.addEventListener('scroll', look, { passive: true });
    const watch = new ResizeObserver(look);
    watch.observe(scroller);
    return () => { scroller.removeEventListener('scroll', look); watch.disconnect(); };
  }, [body, things]);
  const wanted = revealCell.use();
  React.useLayoutEffect(() => {
    if (!wanted) return;
    const at = things.findIndex((thing) => thing.key === wanted);
    const scroller = body.current;
    if (at < 0 || !scroller || !holder.current) return;
    revealCell.set(null);
    scroller.scrollTop += holder.current.getBoundingClientRect().top - scroller.getBoundingClientRect().top + at * ROW - 80;
  }, [wanted, things, body]);
  useLaidOut(React.useCallback((box) => {
    const top = holder.current?.getBoundingClientRect().top;
    return top === undefined ? [] : things.slice(Math.max(0, Math.floor((box.top - top) / ROW)), Math.max(0, Math.ceil((box.bottom - top) / ROW))).map((thing) => thing.key);
  }, [things]));
  const head = (label: string, by: FileSort) => {
    const active = by === sort || (by === 'new' && sort === 'old');
    const Arrow = sort === 'old' || sort === 'name' ? ArrowUp : ArrowDown;
    return <button type="button" data-sorted={active || undefined}
      onClick={() => setFileView({ sort: by === 'new' && sort === 'new' ? 'old' : by })}>
      {label}{active && <Arrow size={12} aria-hidden />}
    </button>;
  };
  return (
    <div className={css.list}>
      <div className={css.listHead}>
        <span />{head(t('libraryPage.sort_name'), 'name')}{head(words('date'), 'new')}
        {head(t('libraryPage.length'), 'length')}<span>{t('libraryPage.shape')}</span>
        {head(t('libraryPage.size'), 'size')}<span>{t('libraryPage.films')}</span>
      </div>
      <div ref={holder} style={{ position: 'relative', height: things.length * ROW }} data-laid-out="">
        {things.slice(seen[0], seen[1]).map((thing, i) => <Row format={date} key={thing.key} thing={thing} top={(seen[0] + i) * ROW} />)}
      </div>
    </div>
  );
}

const Row = React.memo(function Row({ thing, top, format }: { format: Intl.DateTimeFormat; thing: ThingOf<'file'>; top: number }) {
  const lang = useLanguage();
  const { list } = useTarget();
  const picked = useIsPicked(thing.key);
  const { file } = thing;
  const box = React.useRef<HTMLDivElement>(null);
  const { naming, name } = useNaming(box, file.name);
  const films = (file.used ?? []).flatMap((id) => list?.find((film) => film.id === id)?.name ?? []);
  return (
    <div ref={box} className={css.listRow} style={{ position: 'absolute', left: 0, right: 0, top }} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable={!naming} aria-pressed={picked} aria-label={file.name}>
      <span className={css.listPicture}>{file.kind === 'audio' ? <WaveOf file={file} bars={24} /> : file.kind === 'other' ? <Sheet name={file.name} file={file} /> : <Small file={file} />}</span>
      {naming ? <NameField naming={naming} wide className={css.naming} /> : <span title={name}>{name}</span>}
      <span>{format.format(file.takenMs)}</span>
      <span>{file.durationMs ? clock(file.durationMs) : ''}</span>
      <span>{file.w && file.h ? `${file.w} × ${file.h}` : ''}</span>
      <span>{bytes(file.size)}</span>
      <span title={listed(films, lang)}>{listed(films, lang)}</span>
    </div>
  );
});
