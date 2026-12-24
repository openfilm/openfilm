/**
 * Nothing picked: what the page holds, and each line of it is a way to what is in it. How many of each kind, what waits to
 * be used, the colours its pictures are of; of all one's files, what could be put in order.
 */
import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useColours, type Colours } from '@/lib/library-colours';
import { LOOSE } from '@/lib/library-kinds';
import { conditionWord, TONES, type Condition, type Tone } from '@/lib/library-search';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { useDesk } from './desk';
import { useFolders } from './folders';
import { hereCell, type FileKind, type Here } from './here';
import css from './info.module.css';
import { Part, Shade } from './InfoFile';
import { narrowCell, pressCondition } from './narrow';
import { useSorting } from './sorting';
import { goTidy, useTidy } from './tidying';
import { bytes, clock, fillIn } from './words';

const KINDS: readonly FileKind[] = ['video', 'image', 'audio', 'other'];
const kindOf = (file: OwnFile): FileKind => (file.kind === 'mg' ? 'other' : file.kind);

export function InfoHere() {
  const t = useT();
  const here = hereCell.use();
  return here?.all.length ? <Told here={here} /> : <p className={css.none}>{t('libraryPage.pickToSee')}</p>;
}

function Told({ here }: { here: Here }) {
  const t = useT();
  const lang = useLanguage();
  const pressed = narrowCell.use();
  const { all, shown, kind, onKind, narrows, top } = here;
  const { size, lasts } = React.useMemo(() => shown.reduce((sum, file) => ({ size: sum.size + file.size, lasts: sum.lasts + (file.kind === 'video' ? file.durationMs ?? 0 : 0) }), { size: 0, lasts: 0 }), [shown]);
  const kinds = React.useMemo(() => { const of = new Map<FileKind, number>(); for (const file of all) of.set(kindOf(file), (of.get(kindOf(file)) ?? 0) + 1); return KINDS.flatMap((one) => { const n = of.get(one); return n ? [{ id: one, n }] : []; }); }, [all]);
  /* what is only to be looked at is not waiting for anything */
  const idle = React.useMemo(() => (narrows ? all.reduce((n, file) => n + Number(!file.used?.length), 0) : 0), [all, narrows]);
  const waits = idle > 0 && idle < all.length;
  const most = Math.max(1, ...kinds.map((one) => one.n), waits ? idle : 0);
  const bar = (id: string, name: string, n: number, on: boolean, onPress?: () => void) => {
    const line = <><span>{name}</span><i><b style={{ width: `${(n / most) * 100}%` }} /></i><small>{n.toLocaleString()}</small></>;
    return onPress ? <button key={id} type="button" className={css.bar} aria-pressed={on} data-library-info-kind={id} onClick={onPress}>{line}</button> : <div key={id} className={css.bar} data-library-info-kind={id}>{line}</div>;
  };
  return <>
    <h3 className={css.title} data-library-info-count="">{fillIn(t(shown.length === 1 ? 'libraryPage.inFolder_one' : 'libraryPage.inFolder_many'), { n: shown.length.toLocaleString() })}</h3>
    <div className={css.lines}><p>{[bytes(size), lasts ? fillIn(t('libraryPage.clipsLast'), { length: clock(lasts) }) : ''].filter(Boolean).join(' · ')}</p></div>
    {kinds.length > 1 || waits ? (
      <Part name={t('libraryPage.hereAre')}>
        {kinds.length > 1 ? kinds.map(({ id, n }) => bar(id, t(id === 'image' && !narrows ? 'libraryPage.pictures' : `libraryPage.kind_${id}`), n, kind === id, onKind && (() => onKind(kind === id ? '' : id)))) : null}
        {waits ? bar('unused', t('libraryPage.neverUsed'), idle, pressed.includes('unused'), () => pressCondition('unused', lang)) : null}
      </Part>
    ) : null}
    <Tones files={shown} narrows={narrows} />
    {top ? <ToTidy /> : null}
  </>;
}

/** What the pictures are made of, all together: each colour as it is in them, as wide as there is of it, in the order of the rainbow. */
export function tonesOf(files: readonly OwnFile[], colours: Colours): readonly { tone: Tone; share: number; hex: string; n: number }[] {
  const all = new Map<Tone, { share: number; rgb: [number, number, number]; n: number }>();
  for (const { path } of files) {
    for (const [hex, share, tone] of colours.made(path) ?? []) {
      const one = all.get(tone) ?? { share: 0, rgb: [0, 0, 0], n: 0 };
      one.share += share;
      for (const i of [0, 1, 2] as const) one.rgb[i] += Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) * share;
      all.set(tone, one);
    }
    for (const tone of colours.is(path) ?? []) { const one = all.get(tone as Tone); if (one) one.n += 1; }
  }
  return TONES.flatMap((tone) => { const one = all.get(tone); return one?.n ? [{ tone, share: one.share, n: one.n, hex: `#${one.rgb.map((v) => Math.round(v / one.share).toString(16).padStart(2, '0')).join('')}` }] : []; });
}
function Tones({ files, narrows }: { files: readonly OwnFile[]; narrows?: boolean | undefined }) {
  const t = useT();
  const lang = useLanguage();
  const pressed = narrowCell.use();
  const colours = useColours(true);
  const tones = React.useMemo(() => (colours ? tonesOf(files, colours) : []), [files, colours]);
  if (tones.length < 2 && !tones.some(({ tone }) => pressed.includes(`color:${tone}`))) return null;
  return (
    <Part name={t('libraryPage.colours')}>
      <div className={css.strip} data-library-info-tones="">
        {tones.map(({ tone, share, hex, n }) => { const id: Condition = `color:${tone}`; return <Shade key={tone} tone={tone} hex={hex} share={share} says={`${conditionWord(id, lang)} ${n.toLocaleString()}`} on={pressed.includes(id)} onPress={narrows ? () => pressCondition(id, lang) : undefined} />; })}
      </div>
    </Part>
  );
}

/** What could be put in order, of all there is: a press goes to it, on the page of what is in no folder or at its part of 整理. */
function ToTidy() {
  const t = useT();
  const desk = useDesk();
  const wall = useLibraryWall();
  const folders = useFolders();
  const tidy = useTidy();
  const { names, later } = useSorting();
  const loose = React.useMemo(() => (wall.dirs.length ? wall.files.filter(folders.loose).length : 0), [wall.files, wall.dirs, folders]);
  const rows = ([['loose', loose], ['lost', tidy.lost.length], ['numbered', names.length + later], ['alike', tidy.alike.length], ['same', tidy.same.length], ['poor', tidy.poor.length]] as const).filter(([, n]) => n > 0);
  /* as it is said on the page it leads to */
  const says = (id: (typeof rows)[number][0], n: number) => fillIn(t(`libraryPage.${id}${n === 1 ? 'One' : 'Many'}`), { n: n.toLocaleString() });
  if (!rows.length) return null;
  return (
    <Part name={t('libraryPage.toTidy')}>
      {rows.map(([id, n]) => <button key={id} type="button" className={css.row} data-library-info-tidy={id} onClick={() => { if (id === 'loose') desk.go({ kind: 'files', at: LOOSE }); else goTidy(id === 'numbered' ? 'name' : id); }}><span className={css.text}>{says(id, n)}</span><ChevronRight size={14} strokeWidth={1.8} aria-hidden /></button>)}
    </Part>
  );
}
