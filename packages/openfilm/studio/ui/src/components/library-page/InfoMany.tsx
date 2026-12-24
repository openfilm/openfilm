/** Several picked: all of them as a small wall of their own, each let go of with a press, and what they come to together. */
import * as React from 'react';
import { Folder, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { folderPlace, LOOSE } from '@/lib/library-kinds';
import { letGo } from '@/lib/library-picked';
import { wallRows } from '@/lib/wall-layout';
import { useDesk } from './desk';
import { cellShape, goneShape } from './FileCell';
import css from './info.module.css';
import { Part } from './InfoFile';
import { Picture } from './Picture';
import type { Thing } from './things';
import { bytes, clock, counted, fillIn } from './words';

/** As wide as the card leaves them; about how high a row is, and how many there are of them. */
const WIDE = 260;
const HIGH = 58;
const GAP = 4;
const ROWS = 3;
/** How many folders are named. */
const FOLDERS = 4;
const shapeOf = (thing: Thing): number => (thing.kind === 'file' || thing.kind === 'liked' ? cellShape(thing) : thing.kind === 'gone' ? goneShape(thing) : thing.kind === 'stock' && thing.stock.w && thing.stock.h ? thing.stock.w / thing.stock.h : thing.kind === 'item' && (thing.item.cat === 'music' || thing.item.cat === 'sticker') ? 1 : 16 / 9);

export function InfoMany({ things }: { things: readonly Thing[] }) {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const rows = React.useMemo(() => wallRows(things.map(shapeOf), WIDE, HIGH, GAP).slice(0, ROWS), [things]);
  const drawn = rows.at(-1)?.to ?? 0;
  const files = things.flatMap((thing) => (thing.kind === 'file' || thing.kind === 'liked' ? [thing.file] : []));
  const lasts = files.reduce((sum, file) => sum + (file.durationMs ?? 0), 0);
  const gone = things.flatMap((thing) => (thing.kind === 'gone' ? [thing.gone] : []));
  const size = [...files, ...gone].reduce((sum, one) => sum + one.size, 0);
  const idle = things.filter((thing) => thing.kind === 'file' && !thing.file.used?.length).length;
  const folders = React.useMemo(() => { const of = new Map<string, number>(); for (const { dir } of files) of.set(dir, (of.get(dir) ?? 0) + 1); return [...of].sort((a, b) => b[1] - a[1]); }, [things]);
  const own = things.every((thing) => thing.kind === 'file');
  return <>
    <div className={css.heap}>
      {rows.map((row) => <div key={row.from} style={{ height: row.height }}>
        {things.slice(row.from, row.to).map((thing, i) => {
          const at = row.from + i;
          const says = fillIn(t('libraryPage.letGo'), { name: thing.name });
          const rest = at === drawn - 1 ? things.length - drawn : 0;
          /* the last there is room for stands for the rest too */
          if (rest) return <div key={thing.key} style={{ width: row.widths[i] }}><Picture thing={thing} large /><b>+{(rest + 1).toLocaleString()}</b></div>;
          return <button key={thing.key} type="button" style={{ width: row.widths[i] }} aria-label={says} title={says} data-library-info-one="" onClick={() => letGo(new Set([thing.key]))}><Picture thing={thing} large /><X size={16} strokeWidth={2} aria-hidden /></button>;
        })}
      </div>)}
    </div>
    <h3 className={css.title}>{fillIn(t('libraryPage.pickedN'), { n: things.length.toLocaleString() })}</h3>
    <div className={css.lines}>
      <p>{counted(things, t, lang)}</p>
      {files.length || gone.length ? <p>{[lasts ? fillIn(t('libraryPage.lastsInAll'), { length: clock(lasts) }) : '', bytes(size)].filter(Boolean).join(' · ')}</p> : null}
      {own ? <p>{idle ? fillIn(t(idle === 1 ? 'libraryPage.unused_one' : 'libraryPage.unused_many'), { n: idle.toLocaleString() }) : t('libraryPage.allUsed')}</p> : null}
    </div>
    {own && folders.length ? (
      <Part name={t('libraryPage.folders')}>
        {folders.slice(0, FOLDERS).map(([dir, n]) => <button key={dir} type="button" className={css.row} onClick={() => desk.go({ kind: 'files', at: dir ? folderPlace(dir) : LOOSE })}><Folder size={14} strokeWidth={1.7} aria-hidden /><span className={css.text}>{dir ? dir.split('/').at(-1) : t('libraryKinds.files')}</span><small>{n.toLocaleString()}</small></button>)}
      </Part>
    ) : null}
  </>;
}
