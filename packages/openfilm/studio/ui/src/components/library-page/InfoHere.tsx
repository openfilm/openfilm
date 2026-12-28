/**
 * Nothing picked: what the page holds. What the place is called and what one says of it, how much there is; how many of
 * each kind, what waits to be used, the colours its pictures are of, each a way to what is in it; of all one's files, what
 * could be put in order.
 */
import * as React from 'react';
import { ChevronRight, FolderOpen } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useColours, type Colours } from '@/lib/library-colours';
import { conditionWord, TONES, type Condition, type Tone } from '@/lib/library-search';
import type { OwnFile } from '@/lib/library-wall';
import { TIDY, useLibrarySpot } from '@/lib/library-kinds';
import { beginWith } from './begin';
import { useDesk } from './desk';
import { hereCell, type FileKind, type Here } from './here';
import css from './info.module.css';
import { Export } from './InfoActs';
import { Fact, Part, Shade } from './InfoFile';
import { narrowCell, pressCondition } from './narrow';
import { useSorting } from './sorting';
import { goTidy, useTidy } from './tidying';
import { takeWhole } from '@/lib/name-in-place';
import { savedActions } from '@/lib/saved';
import { shelfActions, useLibraryPlaces } from '@/lib/library-places';
import { sayError } from '@/lib/library-undo';
import { spaceLocation } from '@/lib/file-space-scope';
import { useFileSpaces } from '@/lib/file-spaces';
import { useSpaceText } from '@/i18n/library-files';
import { fileThing } from './things';
import { bytes, clock, fillIn, stampOf } from './words';

/** A film is begun with a folder of so many at the most: with more one picks first. */
const MOST = 60;
const KINDS: readonly FileKind[] = ['video', 'image', 'audio', 'other'];
const kindOf = (file: OwnFile): FileKind => (file.kind === 'mg' ? 'other' : file.kind);

export function InfoHere() {
  const { scope } = useFileSpaces();
  const words = useSpaceText();
  const t = useT();
  const here = hereCell.use();
  const name = here?.title || scope.active.name || words('primary');
  return <>
    {here?.onTitle ? <Written key={`name:${here.folder ?? name}`} text={name} says={t('libraryPage.rename')} most={60} onKeep={here.onTitle} /> : <h3 className={css.title}>{name}</h3>}
    {here?.folder ? <FolderNote key={here.folder} path={here.folder} /> : null}
    {here && (here.folder || here.all.length) ? <Told here={here} /> : <p className={`${css.none} ${css.apart}`}>{t('libraryPage.pickToSee')}</p>}
    {here?.folder && here.all.length ? <Export paths={[here.folder]} /> : null}
  </>;
}

/** Words written over where they stand: kept with Enter or as one goes on, left as they were with Esc. `note`: there may be none. */
export function Written({ text: was, says, most, note = false, onKeep, data }: { text: string; says: string; most: number; note?: boolean; onKeep: (text: string) => void; /** what it is found by, where it is not of a folder */ data?: Readonly<Record<`data-${string}`, string>> }) {
  const [text, setText] = React.useState(was);
  const leave = React.useRef(false);
  React.useEffect(() => setText(was), [was]);
  return <textarea className={note ? css.note : `of-rename ${css.name}`} rows={1} value={text} maxLength={most} spellCheck={false} aria-label={says} {...(note ? { placeholder: says } : { 'data-name-field': '', onMouseDown: takeWhole })} {...(data ?? { [note ? 'data-library-folder-note' : 'data-library-folder-name']: '' })}
    onChange={(event) => setText(note ? event.target.value : event.target.value.replace(/[\r\n]+/g, ' '))}
    onBlur={() => { const next = text.trim(); if (leave.current || next === was || (!next && !note)) setText(was); else onKeep(next); leave.current = false; }}
    onKeyDown={(event) => {
      if (event.nativeEvent.isComposing || (event.key !== 'Escape' && (event.key !== 'Enter' || (note && event.shiftKey)))) return;
      event.preventDefault();
      event.stopPropagation();
      leave.current = event.key === 'Escape';
      event.currentTarget.blur();
    }} />;
}
function FolderNote({ path }: { path: string }) {
  const words = useSpaceText();
  const t = useT();
  const { notes } = useLibraryPlaces();
  return <Written note text={notes[path] ?? ''} says={words('folderNote')} most={2000} onKeep={(note) => void shelfActions.note(path, note).then((kept) => { if (!kept) sayError(t('libraryPage.failed')); })} />;
}

function Told({ here }: { here: Here }) {
  const t = useT();
  const words = useSpaceText();
  const desk = useDesk();
  const { scope } = useFileSpaces();
  const pressed = narrowCell.use();
  const lang = useLanguage();
  const { all, shown, kind, onKind, narrows, top } = here;
  const { at } = useLibrarySpot();
  const { size, lasts, last } = React.useMemo(() => shown.reduce((sum, file) => ({ size: sum.size + file.size, lasts: sum.lasts + (file.kind === 'video' ? file.durationMs ?? 0 : 0), last: Math.max(sum.last, file.takenMs) }), { size: 0, lasts: 0, last: 0 }), [shown]);
  const kinds = React.useMemo(() => { const of = new Map<FileKind, number>(); for (const file of all) of.set(kindOf(file), (of.get(kindOf(file)) ?? 0) + 1); return KINDS.flatMap((one) => { const n = of.get(one); return n ? [{ id: one, n }] : []; }); }, [all]);
  /* what is only to be looked at is not waiting for anything */
  const idle = React.useMemo(() => (narrows ? all.reduce((n, file) => n + Number(!file.used?.length), 0) : 0), [all, narrows]);
  const waits = idle > 0 && idle < all.length;
  const bar = (id: string, name: string, n: number, on: boolean, onPress?: () => void) => {
    const line = <><span>{name}</span><small>{n.toLocaleString()}</small></>;
    return onPress ? <button key={id} type="button" className={css.bar} aria-pressed={on} data-library-info-kind={id} onClick={onPress}>{line}</button> : <div key={id} className={css.bar} data-library-info-kind={id}>{line}</div>;
  };
  return <>
    <Part name={words('facts')}>
      <dl className={css.kv}>
        <Fact name={words('items')}><span data-library-info-count="">{shown.length.toLocaleString()}</span></Fact>
        <Fact name={words('bytes')}>{bytes(size)}</Fact>
        <Fact name={words('lasts')}>{lasts ? clock(lasts) : ''}</Fact>
        <Fact name={words('newest')}>{last ? stampOf(last) : ''}</Fact>
        {scope.active.location && top ? <Fact name={words('location')} says><button type="button" className={css.kept} title={scope.active.location} aria-label={t('exportTray.reveal')} onClick={() => savedActions.reveal(scope.root)}><span>{spaceLocation(scope.active)}</span><FolderOpen size={13} strokeWidth={1.7} aria-hidden /></button></Fact> : null}
      </dl>
    </Part>
    {kinds.length > 1 || waits ? (
      <Part name={words('kinds')}>
        {kinds.length > 1 ? kinds.map(({ id, n }) => bar(id, t(id === 'image' && !narrows && !here.folder ? 'libraryPage.pictures' : `libraryPage.kind_${id}`), n, kind === id, onKind && (() => onKind(kind === id ? '' : id)))) : null}
        {waits ? bar('unused', t('libraryPage.neverUsed'), idle, pressed.includes('unused'), () => pressCondition('unused', lang)) : null}
      </Part>
    ) : null}
    <Tones files={shown} narrows={narrows} />
    {top && at !== TIDY ? <ToTidy /> : null}
    {!top && narrows && shown.length && shown.length <= MOST ? <button type="button" className={css.make} data-library-info-make="" onClick={() => void beginWith(desk, shown.map(fileThing))}>{t(shown.length > 1 ? 'libraryPage.makeThem' : 'libraryPage.makeIt')}</button> : null}
  </>;
}

/** What the pictures are made of, all together: each colour as it is in them, in the order of the rainbow. */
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
      <div className={css.dots} data-library-info-tones="">
        {tones.map(({ tone, hex, n }) => { const id: Condition = `color:${tone}`; return <Shade key={tone} tone={tone} hex={hex} says={`${conditionWord(id, lang)} ${n.toLocaleString()}`} on={pressed.includes(id)} onPress={narrows ? () => pressCondition(id, lang) : undefined} />; })}
      </div>
    </Part>
  );
}

/** What could be put in order, of all there is: a press goes to its part of 整理. */
function ToTidy() {
  const t = useT();
  const tidy = useTidy();
  const { names, later } = useSorting();
  const rows = ([['lost', tidy.lost.length], ['numbered', names.length + later], ['alike', tidy.alike.length], ['same', tidy.same.length], ['poor', tidy.poor.length]] as const).filter(([, n]) => n > 0);
  /* as it is said on the page it leads to */
  const says = (id: (typeof rows)[number][0], n: number) => fillIn(t(`libraryPage.${id}${n === 1 ? 'One' : 'Many'}`), { n: n.toLocaleString() });
  if (!rows.length) return null;
  return (
    <Part name={t('libraryPage.toTidy')}>
      {rows.map(([id, n]) => <button key={id} type="button" className={css.row} data-library-info-tidy={id} onClick={() => goTidy(id === 'numbered' ? 'name' : id)}><span className={css.text}>{says(id, n)}</span><ChevronRight size={14} strokeWidth={1.8} aria-hidden /></button>)}
    </Part>
  );
}
