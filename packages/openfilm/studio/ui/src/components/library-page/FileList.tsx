/** One's own files as a list, for whoever goes by names and sizes: only the rows in sight are drawn. */
import * as React from 'react';
import { File as FileIcon } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useIsPicked } from '@/lib/library-picked';
import { useTarget } from './desk';
import { Small, WaveOf } from './FileCell';
import { BodyContext } from './body';
import { useLaidOut } from './boxed';
import { revealCell } from './reveal';
import css from './wall.module.css';
import { setFileView, type FileSort } from './view';
import { bytes, clock, listed } from './words';
import type { ThingOf } from './things';

const ROW = 44;
const AHEAD = 12;

export function FileList({ things }: { things: readonly ThingOf<'file'>[] }) {
  const t = useT();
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
  const head = (label: string, sort?: FileSort) => (sort ? <button type="button" onClick={() => setFileView({ sort })}>{label}</button> : <span>{label}</span>);
  return (
    <div className={css.list}>
      <div className={css.listHead}><span />{head(t('libraryPage.sort_name'), 'name')}{head(t('libraryPage.length'), 'length')}{head(t('libraryPage.shape'))}{head(t('libraryPage.size'), 'size')}{head(t('libraryPage.films'))}</div>
      <div ref={holder} style={{ position: 'relative', height: things.length * ROW }} data-laid-out="">
        {things.slice(seen[0], seen[1]).map((thing, i) => <Row key={thing.key} thing={thing} top={(seen[0] + i) * ROW} />)}
      </div>
    </div>
  );
}

const Row = React.memo(function Row({ thing, top }: { thing: ThingOf<'file'>; top: number }) {
  const lang = useLanguage();
  const { list } = useTarget();
  const picked = useIsPicked(thing.key);
  const { file } = thing;
  const films = (file.used ?? []).flatMap((id) => list?.find((film) => film.id === id)?.name ?? []);
  return (
    <div className={css.listRow} style={{ position: 'absolute', left: 0, right: 0, top }} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable aria-pressed={picked} aria-label={file.name}>
      <span className={css.listPicture}>{file.kind === 'audio' ? <WaveOf file={file} bars={24} /> : file.kind === 'other' ? <FileIcon size={16} strokeWidth={1.6} /> : <Small file={file} />}</span>
      <span title={file.name}>{file.name}</span>
      <span>{file.durationMs ? clock(file.durationMs) : ''}</span>
      <span>{file.w && file.h ? `${file.w} × ${file.h}` : ''}</span>
      <span>{bytes(file.size)}</span>
      <span title={listed(films, lang)}>{listed(films, lang)}</span>
    </div>
  );
});
